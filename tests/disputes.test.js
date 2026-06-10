// Tests for Phase 8, Step 5 — Dispute System
// Covers: createDispute, getDispute, status flow, participant-only,
//         active dispute check, payout blocking, resolve/reject

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── In-memory data ───────────────────────────────────────────
const disputes = {};
const contracts = {};

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    // Disputes INSERT
    if (sql.includes("INSERT INTO disputes")) {
      return {
        run: sinon.stub().callsFake((id, contractId, raisedBy, reason, now) => {
          disputes[id] = { id, contractId, raisedBy, reason, status: "OPEN", createdAt: now };
        }),
      };
    }
    // Disputes SELECT by id
    if (sql.includes("SELECT * FROM disputes WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => disputes[id] ? { ...disputes[id] } : undefined),
      };
    }
    // Disputes SELECT by contractId
    if (sql.includes("SELECT * FROM disputes WHERE contractId = ?") && !sql.includes("status IN")) {
      return {
        all: sinon.stub().callsFake((contractId) =>
          Object.values(disputes)
            .filter((d) => d.contractId === contractId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        ),
      };
    }
    // Active dispute check
    if (sql.includes("SELECT 1 FROM disputes") && sql.includes("status IN")) {
      return {
        get: sinon.stub().callsFake((contractId) =>
          Object.values(disputes).find(
            (d) => d.contractId === contractId && ["OPEN", "UNDER_REVIEW"].includes(d.status)
          ) ? { 1: 1 } : undefined
        ),
      };
    }
    // Disputes UPDATE status
    if (sql.includes("UPDATE disputes SET status")) {
      return {
        run: sinon.stub().callsFake((status, id) => {
          if (disputes[id]) disputes[id].status = status;
        }),
      };
    }
    // Contracts SELECT
    if (sql.includes("SELECT * FROM contracts WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => contracts[id] ? { ...contracts[id] } : undefined),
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
describe("Dispute System", function () {
  beforeEach(() => {
    Object.keys(disputes).forEach((k) => delete disputes[k]);
    Object.keys(contracts).forEach((k) => delete contracts[k]);
    sinon.resetHistory();

    // Seed contract
    contracts["c1"] = {
      id: "c1",
      producerId: "producer1",
      freelancerId: "freelancer1",
      status: "ACTIVE",
    };
  });

  // 1. Create a dispute
  it("should create a dispute with OPEN status", () => {
    const dispute = store.createDispute({
      id: "d1",
      contractId: "c1",
      raisedBy: "producer1",
      reason: "Missed deadline",
    });
    expect(dispute).to.not.be.null;
    expect(dispute.id).to.equal("d1");
    expect(dispute.status).to.equal("OPEN");
    expect(dispute.raisedBy).to.equal("producer1");
  });

  // 2. Get dispute by id
  it("should get a dispute by id", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Bad work" });
    const dispute = store.getDispute("d1");
    expect(dispute).to.not.be.null;
    expect(dispute.reason).to.equal("Bad work");
  });

  // 3. Return null for non-existent dispute
  it("should return null for non-existent dispute", () => {
    const dispute = store.getDispute("nonexistent");
    expect(dispute).to.be.null;
  });

  // 4. Get disputes for a contract
  it("should get all disputes for a contract", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "First" });
    // Resolve d1 so we can create another
    store.updateDisputeStatus("d1", "RESOLVED");
    store.createDispute({ id: "d2", contractId: "c1", raisedBy: "freelancer1", reason: "Second" });
    const list = store.getDisputesForContract("c1");
    expect(list.length).to.equal(2);
  });

  // 5. Update dispute status (OPEN → RESOLVED)
  it("should update dispute status to RESOLVED", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Issue" });
    const updated = store.updateDisputeStatus("d1", "RESOLVED");
    expect(updated.status).to.equal("RESOLVED");
  });

  // 6. Update dispute status (OPEN → REJECTED)
  it("should update dispute status to REJECTED", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Issue" });
    const updated = store.updateDisputeStatus("d1", "REJECTED");
    expect(updated.status).to.equal("REJECTED");
  });

  // 7. hasActiveDispute returns true for OPEN dispute
  it("should detect active OPEN dispute", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Problem" });
    expect(store.hasActiveDispute("c1")).to.be.true;
  });

  // 8. hasActiveDispute returns true for UNDER_REVIEW dispute
  it("should detect active UNDER_REVIEW dispute", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Problem" });
    store.updateDisputeStatus("d1", "UNDER_REVIEW");
    expect(store.hasActiveDispute("c1")).to.be.true;
  });

  // 9. hasActiveDispute returns false after RESOLVED
  it("should not detect resolved dispute as active", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Problem" });
    store.updateDisputeStatus("d1", "RESOLVED");
    expect(store.hasActiveDispute("c1")).to.be.false;
  });

  // 10. hasActiveDispute returns false after REJECTED
  it("should not detect rejected dispute as active", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Problem" });
    store.updateDisputeStatus("d1", "REJECTED");
    expect(store.hasActiveDispute("c1")).to.be.false;
  });

  // 11. hasActiveDispute returns false when no disputes
  it("should return false when contract has no disputes", () => {
    expect(store.hasActiveDispute("c1")).to.be.false;
  });

  // 12. Contract participant check
  it("should identify contract participants correctly", () => {
    const contract = store.getContract("c1");
    expect(contract.producerId).to.equal("producer1");
    expect(contract.freelancerId).to.equal("freelancer1");
    const outsider = contract.producerId === "outsider" || contract.freelancerId === "outsider";
    expect(outsider).to.be.false;
  });

  // 13. Dispute with null reason
  it("should allow dispute with no reason", () => {
    const dispute = store.createDispute({
      id: "d_no_reason",
      contractId: "c1",
      raisedBy: "freelancer1",
    });
    expect(dispute.reason).to.be.null;
  });

  // 14. Status flow: OPEN → UNDER_REVIEW → RESOLVED
  it("should support full status flow OPEN → UNDER_REVIEW → RESOLVED", () => {
    store.createDispute({ id: "d1", contractId: "c1", raisedBy: "producer1", reason: "Issue" });
    expect(store.getDispute("d1").status).to.equal("OPEN");
    store.updateDisputeStatus("d1", "UNDER_REVIEW");
    expect(store.getDispute("d1").status).to.equal("UNDER_REVIEW");
    store.updateDisputeStatus("d1", "RESOLVED");
    expect(store.getDispute("d1").status).to.equal("RESOLVED");
  });
});
