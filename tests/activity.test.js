// Tests for Phase 8, Step 6 — Activity Timeline
// Covers: logActivity, getActivityForEntity, metadata serialization, ordering

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── In-memory data ───────────────────────────────────────────
const activityLogs = [];

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    // INSERT activity_logs
    if (sql.includes("INSERT INTO activity_logs")) {
      return {
        run: sinon.stub().callsFake((id, entityType, entityId, action, metadata, createdAt) => {
          activityLogs.push({ id, entityType, entityId, action, metadata, createdAt });
        }),
      };
    }
    // SELECT activity_logs by entity
    if (sql.includes("SELECT * FROM activity_logs")) {
      return {
        all: sinon.stub().callsFake((entityType, entityId) =>
          activityLogs
            .filter((l) => l.entityType === entityType && l.entityId === entityId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 100)
        ),
      };
    }
    return { run: sinon.stub(), all: sinon.stub().returns([]), get: sinon.stub() };
  }),
};

// ── Load store with mocked DB ────────────────────────────────
const store = proxyquire("../backend/store", {
  "./db": dbMock,
  "./lifecycle": { isValidTransition: () => true },
});

// ── Tests ────────────────────────────────────────────────────
describe("Activity Timeline", function () {
  beforeEach(() => {
    activityLogs.length = 0;
    sinon.resetHistory();
  });

  // 1. Log an activity event
  it("should log an activity event", () => {
    const result = store.logActivity({
      entityType: "contract",
      entityId: "c1",
      action: "ContractCreated",
      metadata: { producerId: "p1" },
    });
    expect(result).to.have.property("id").that.is.a("string");
    expect(result.entityType).to.equal("contract");
    expect(result.entityId).to.equal("c1");
    expect(result.action).to.equal("ContractCreated");
    expect(result.metadata).to.deep.equal({ producerId: "p1" });
    expect(result).to.have.property("createdAt");
    expect(activityLogs).to.have.length(1);
  });

  // 2. Activity id starts with act_
  it("should generate an id starting with act_", () => {
    const result = store.logActivity({
      entityType: "contract",
      entityId: "c1",
      action: "MilestoneApproved",
    });
    expect(result.id).to.match(/^act_/);
  });

  // 3. Metadata defaults to empty object when omitted
  it("should default metadata to empty object", () => {
    const result = store.logActivity({
      entityType: "contract",
      entityId: "c1",
      action: "PaymentReleased",
    });
    expect(result.metadata).to.deep.equal({});
  });

  // 4. Metadata is serialized as JSON string in storage
  it("should serialize metadata as JSON for storage", () => {
    store.logActivity({
      entityType: "contract",
      entityId: "c1",
      action: "ReviewSubmitted",
      metadata: { rating: 5, reviewerId: "r1" },
    });
    expect(activityLogs[0].metadata).to.be.a("string");
    const parsed = JSON.parse(activityLogs[0].metadata);
    expect(parsed.rating).to.equal(5);
    expect(parsed.reviewerId).to.equal("r1");
  });

  // 5. Retrieve activity for entity
  it("should retrieve activity logs for a given entity", () => {
    store.logActivity({ entityType: "contract", entityId: "c1", action: "ContractCreated" });
    store.logActivity({ entityType: "contract", entityId: "c1", action: "MilestoneApproved" });
    store.logActivity({ entityType: "contract", entityId: "c2", action: "ContractCreated" });

    const logs = store.getActivityForEntity("contract", "c1");
    expect(logs).to.have.length(2);
    logs.forEach((l) => expect(l.entityId).to.equal("c1"));
  });

  // 6. Activity logs ordered newest first
  it("should return logs ordered by createdAt descending", () => {
    store.logActivity({ entityType: "contract", entityId: "c1", action: "First" });
    store.logActivity({ entityType: "contract", entityId: "c1", action: "Second" });

    const logs = store.getActivityForEntity("contract", "c1");
    expect(logs.length).to.equal(2);
    expect(logs[0].createdAt >= logs[1].createdAt).to.be.true;
  });

  // 7. Empty results for unknown entity
  it("should return empty array for unknown entity", () => {
    const logs = store.getActivityForEntity("contract", "nonexistent");
    expect(logs).to.be.an("array").that.is.empty;
  });

  // 8. Metadata is deserialized on retrieval
  it("should deserialize metadata JSON on retrieval", () => {
    store.logActivity({
      entityType: "contract",
      entityId: "c1",
      action: "DisputeOpened",
      metadata: { reason: "quality" },
    });
    const logs = store.getActivityForEntity("contract", "c1");
    expect(logs[0].metadata).to.deep.equal({ reason: "quality" });
  });

  // 9. Multiple event types logged to same entity
  it("should support all example event types", () => {
    const events = [
      "ContractCreated",
      "MilestoneApproved",
      "PaymentReleased",
      "ReviewSubmitted",
      "DisputeOpened",
    ];
    events.forEach((action) => {
      store.logActivity({ entityType: "contract", entityId: "c1", action });
    });
    const logs = store.getActivityForEntity("contract", "c1");
    expect(logs).to.have.length(5);
    const actions = logs.map((l) => l.action);
    events.forEach((e) => expect(actions).to.include(e));
  });

  // 10. Different entityType filtering
  it("should filter by entityType", () => {
    store.logActivity({ entityType: "contract", entityId: "c1", action: "ContractCreated" });
    store.logActivity({ entityType: "milestone", entityId: "c1", action: "MilestoneApproved" });

    const contractLogs = store.getActivityForEntity("contract", "c1");
    expect(contractLogs).to.have.length(1);
    expect(contractLogs[0].action).to.equal("ContractCreated");

    const milestoneLogs = store.getActivityForEntity("milestone", "c1");
    expect(milestoneLogs).to.have.length(1);
    expect(milestoneLogs[0].action).to.equal("MilestoneApproved");
  });
});
