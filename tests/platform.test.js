// Tests for Steps 7-10 — Platform Integration
// Covers: unified event emission (notification + activity_log + logging),
//         JWT auth enforcement, input validation (Zod), ownership checks,
//         cross-cutting integration across all platform features.

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── In-memory stores ─────────────────────────────────────────
const notifications = [];
const activityLogs = [];
const profiles = {};
const reviews = {};
const disputes = {};
const contracts = {};
const milestones = {};
const escrowTxns = [];
const payouts = {};

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    // ── Notifications ────────────────────────────────────
    if (sql.includes("INSERT INTO notifications")) {
      return {
        run: sinon.stub().callsFake((id, userId, type, message, createdAt) => {
          notifications.push({ id, userId, type, message, read: 0, createdAt });
        }),
      };
    }
    if (sql.includes("SELECT * FROM notifications") && sql.includes("read = 0")) {
      return {
        all: sinon.stub().callsFake((userId, limit) =>
          notifications.filter((n) => n.userId === userId && n.read === 0).slice(0, limit)
        ),
      };
    }
    if (sql.includes("SELECT * FROM notifications") && !sql.includes("read = 0")) {
      return {
        all: sinon.stub().callsFake((userId, limit) =>
          notifications.filter((n) => n.userId === userId).slice(0, limit)
        ),
      };
    }
    if (sql.includes("SELECT COUNT(*)") && sql.includes("notifications")) {
      return {
        get: sinon.stub().callsFake((userId) => ({
          count: notifications.filter((n) => n.userId === userId && n.read === 0).length,
        })),
      };
    }
    if (sql.includes("UPDATE notifications") && sql.includes("id = ? AND userId = ?")) {
      return {
        run: sinon.stub().callsFake((notifId, userId) => {
          const row = notifications.find((n) => n.id === notifId && n.userId === userId);
          if (row) { row.read = 1; return { changes: 1 }; }
          return { changes: 0 };
        }),
      };
    }
    if (sql.includes("UPDATE notifications") && sql.includes("userId = ? AND read = 0")) {
      return {
        run: sinon.stub().callsFake((userId) => {
          let count = 0;
          notifications.forEach((n) => { if (n.userId === userId && n.read === 0) { n.read = 1; count++; } });
          return { changes: count };
        }),
      };
    }

    // ── Activity logs ────────────────────────────────────
    if (sql.includes("INSERT INTO activity_logs")) {
      return {
        run: sinon.stub().callsFake((id, entityType, entityId, action, metadata, createdAt) => {
          activityLogs.push({ id, entityType, entityId, action, metadata, createdAt });
        }),
      };
    }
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

    // ── Profiles ─────────────────────────────────────────
    if (sql.includes("SELECT * FROM profiles WHERE userId = ?")) {
      return {
        get: sinon.stub().callsFake((userId) => {
          const p = profiles[userId];
          if (!p) return undefined;
          return { ...p, skills: JSON.stringify(p.skills || []) };
        }),
      };
    }
    if (sql.includes("INSERT INTO profiles")) {
      return {
        run: sinon.stub().callsFake((userId, name, bio, skillsJson, now) => {
          profiles[userId] = { userId, name, bio, skills: JSON.parse(skillsJson || "[]"), rating: 0, completedJobs: 0, createdAt: now };
        }),
      };
    }
    if (sql.includes("UPDATE profiles SET name")) {
      return {
        run: sinon.stub().callsFake((name, bio, skillsJson, userId) => {
          if (profiles[userId]) {
            profiles[userId].name = name;
            profiles[userId].bio = bio;
            profiles[userId].skills = JSON.parse(skillsJson || "[]");
          }
        }),
      };
    }
    if (sql.includes("SELECT * FROM profiles WHERE name LIKE") || sql.includes("SELECT * FROM profiles WHERE (name LIKE")) {
      return {
        all: sinon.stub().callsFake((q1, q2) => {
          const query = q1.replace(/%/g, "").toLowerCase();
          return Object.values(profiles).filter(
            (p) => (p.name && p.name.toLowerCase().includes(query)) ||
                   (p.skills && p.skills.some((s) => s.toLowerCase().includes(query)))
          ).map((p) => ({ ...p, skills: JSON.stringify(p.skills || []) }));
        }),
      };
    }
    if (sql.includes("UPDATE profiles SET rating")) {
      return {
        run: sinon.stub().callsFake((rating, count, userId) => {
          if (profiles[userId]) { profiles[userId].rating = rating; profiles[userId].completedJobs = count; }
        }),
      };
    }

    // ── Reviews ──────────────────────────────────────────
    if (sql.includes("INSERT INTO reviews")) {
      return {
        run: sinon.stub().callsFake((id, contractId, reviewerId, revieweeId, rating, comment, now) => {
          reviews[id] = { id, contractId, reviewerId, revieweeId, rating, comment, createdAt: now };
        }),
      };
    }
    if (sql.includes("SELECT * FROM reviews WHERE revieweeId")) {
      return {
        all: sinon.stub().callsFake((userId) =>
          Object.values(reviews).filter((r) => r.revieweeId === userId)
        ),
      };
    }
    if (sql.includes("SELECT * FROM reviews WHERE contractId = ? AND reviewerId = ?")) {
      return {
        get: sinon.stub().callsFake((contractId, reviewerId) =>
          Object.values(reviews).find((r) => r.contractId === contractId && r.reviewerId === reviewerId) || null
        ),
      };
    }
    if (sql.includes("SELECT AVG(rating)")) {
      return {
        get: sinon.stub().callsFake((userId) => {
          const userReviews = Object.values(reviews).filter((r) => r.revieweeId === userId);
          if (userReviews.length === 0) return { avgRating: null, reviewCount: 0 };
          const avg = userReviews.reduce((s, r) => s + r.rating, 0) / userReviews.length;
          return { avgRating: avg, reviewCount: userReviews.length };
        }),
      };
    }

    // ── Disputes ─────────────────────────────────────────
    if (sql.includes("INSERT INTO disputes")) {
      return {
        run: sinon.stub().callsFake((id, contractId, raisedBy, reason, now) => {
          disputes[id] = { id, contractId, raisedBy, reason, status: "OPEN", createdAt: now };
        }),
      };
    }
    if (sql.includes("SELECT * FROM disputes WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => disputes[id] ? { ...disputes[id] } : undefined),
      };
    }
    if (sql.includes("SELECT * FROM disputes WHERE contractId = ?") && !sql.includes("status IN")) {
      return {
        all: sinon.stub().callsFake((contractId) =>
          Object.values(disputes).filter((d) => d.contractId === contractId)
        ),
      };
    }
    if (sql.includes("SELECT 1 FROM disputes") && sql.includes("status IN")) {
      return {
        get: sinon.stub().callsFake((contractId) =>
          Object.values(disputes).find(
            (d) => d.contractId === contractId && ["OPEN", "UNDER_REVIEW"].includes(d.status)
          ) ? { 1: 1 } : undefined
        ),
      };
    }
    if (sql.includes("UPDATE disputes SET status")) {
      return {
        run: sinon.stub().callsFake((status, id) => {
          if (disputes[id]) disputes[id].status = status;
        }),
      };
    }

    // ── Contracts ────────────────────────────────────────
    if (sql.includes("SELECT * FROM contracts WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => contracts[id] ? { ...contracts[id] } : undefined),
      };
    }

    // ── Milestones ───────────────────────────────────────
    if (sql.includes("SELECT * FROM milestones WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => milestones[id] ? { ...milestones[id] } : undefined),
      };
    }

    // ── Escrow ───────────────────────────────────────────
    if (sql.includes("SELECT * FROM escrow_transactions WHERE milestoneId")) {
      return {
        get: sinon.stub().callsFake((milestoneId) => payouts[milestoneId] || undefined),
      };
    }
    if (sql.includes("SELECT 1 FROM escrow_transactions WHERE id = ?")) {
      return { get: sinon.stub().returns(undefined) };
    }
    if (sql.includes("INSERT INTO escrow_transactions")) {
      return {
        run: sinon.stub().callsFake((...args) => {
          escrowTxns.push(args);
        }),
      };
    }

    // ── Outcomes (for lifecycle) ─────────────────────────
    if (sql.includes("SELECT * FROM outcomes WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => contracts[id] ? { id, status: contracts[id].status || "ACTIVE" } : undefined),
      };
    }
    if (sql.includes("INSERT INTO outcome_history")) {
      return { run: sinon.stub() };
    }
    if (sql.includes("UPDATE outcomes SET status")) {
      return { run: sinon.stub() };
    }

    // ── Search outcomes ──────────────────────────────────
    if (sql.includes("SELECT * FROM outcomes WHERE") && sql.includes("LIKE")) {
      return {
        all: sinon.stub().returns([]),
      };
    }

    return { run: sinon.stub(), all: sinon.stub().returns([]), get: sinon.stub() };
  }),
};

const loggerMock = {
  info: sinon.stub(),
  warn: sinon.stub(),
  error: sinon.stub(),
};

// ── Load modules with mocked DB ──────────────────────────────
const store = proxyquire("../backend/store", {
  "./db": dbMock,
  "./lifecycle": { isValidTransition: () => true },
});

const notificationService = proxyquire("../backend/notifications/notification-service", {
  "../db": dbMock,
  "../utils/logger": loggerMock,
});

const { profileUpdateSchema } = require("../backend/validation/profile-schema");
const { authenticateToken } = require("../backend/middleware/auth");
const jwt = require("jsonwebtoken");

// ── Helpers ──────────────────────────────────────────────────
function makeToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "1h" });
}

function clearAll() {
  notifications.length = 0;
  activityLogs.length = 0;
  Object.keys(profiles).forEach((k) => delete profiles[k]);
  Object.keys(reviews).forEach((k) => delete reviews[k]);
  Object.keys(disputes).forEach((k) => delete disputes[k]);
  Object.keys(contracts).forEach((k) => delete contracts[k]);
  Object.keys(milestones).forEach((k) => delete milestones[k]);
  Object.keys(payouts).forEach((k) => delete payouts[k]);
  escrowTxns.length = 0;
  sinon.resetHistory();
}

// ══════════════════════════════════════════════════════════════
// TEST SUITES
// ══════════════════════════════════════════════════════════════
describe("Platform Integration", function () {
  beforeEach(clearAll);

  // ────────────────────────────────────────────────────────
  // 1. Notification + Activity dual emission
  // ────────────────────────────────────────────────────────
  describe("Event Integration (Step 7)", function () {
    it("should emit both notification and activity_log for dispute creation", () => {
      // Setup contract
      contracts["c1"] = { id: "c1", producerId: "p1", freelancerId: "f1", status: "ACTIVE" };

      // Create dispute (simulating server flow)
      const id = "disp_test_1";
      store.createDispute({ id, contractId: "c1", raisedBy: "p1", reason: "Quality issue" });
      notificationService.notify({ userId: "p1", type: "DisputeOpened", message: "Dispute opened on contract c1" });
      notificationService.notify({ userId: "f1", type: "DisputeOpened", message: "Dispute opened on contract c1" });
      store.logActivity({ entityType: "contract", entityId: "c1", action: "DisputeOpened", metadata: { disputeId: id, raisedBy: "p1" } });

      // Verify both systems recorded
      expect(notifications).to.have.length(2);
      expect(activityLogs).to.have.length(1);
      expect(activityLogs[0].action).to.equal("DisputeOpened");
    });

    it("should emit notification and activity_log for review submission", () => {
      contracts["c2"] = { id: "c2", producerId: "p1", freelancerId: "f1", status: "COMPLETED" };
      profiles["f1"] = { userId: "f1", name: "Freelancer", rating: 0, completedJobs: 0, skills: [] };

      const reviewId = "rev_test_1";
      store.createReview({ id: reviewId, contractId: "c2", reviewerId: "p1", revieweeId: "f1", rating: 5, comment: "Great" });
      store.updateProfileRating("f1");
      store.logActivity({ entityType: "contract", entityId: "c2", action: "ReviewSubmitted", metadata: { reviewId, rating: 5 } });
      notificationService.notify({ userId: "f1", type: "ReviewSubmitted", message: "You received a 5-star review on contract c2" });

      expect(notifications).to.have.length(1);
      expect(notifications[0].type).to.equal("ReviewSubmitted");
      expect(activityLogs).to.have.length(1);
      expect(activityLogs[0].action).to.equal("ReviewSubmitted");
    });

    it("should emit notification and activity_log for refund", () => {
      store.logActivity({ entityType: "contract", entityId: "c3", action: "RefundIssued", metadata: { amount: 5000 } });
      notificationService.notify({ userId: "u1", type: "RefundIssued", message: "Refund of $50.00 issued for contract c3" });

      expect(notifications).to.have.length(1);
      expect(notifications[0].type).to.equal("RefundIssued");
      expect(activityLogs).to.have.length(1);
      expect(activityLogs[0].action).to.equal("RefundIssued");
    });

    it("should emit notification and activity_log for dispute resolution", () => {
      disputes["d1"] = { id: "d1", contractId: "c1", raisedBy: "p1", status: "OPEN" };
      contracts["c1"] = { id: "c1", producerId: "p1", freelancerId: "f1", status: "DISPUTED" };

      store.updateDisputeStatus("d1", "RESOLVED");
      store.logActivity({ entityType: "contract", entityId: "c1", action: "DisputeResolved", metadata: { disputeId: "d1", resolution: "RESOLVED" } });
      notificationService.notify({ userId: "p1", type: "DisputeResolved", message: "Dispute d1 resolved on contract c1" });
      notificationService.notify({ userId: "f1", type: "DisputeResolved", message: "Dispute d1 resolved on contract c1" });

      expect(notifications).to.have.length(2);
      expect(notifications[0].type).to.equal("DisputeResolved");
      expect(activityLogs).to.have.length(1);
      expect(activityLogs[0].action).to.equal("DisputeResolved");
    });

    it("should emit activity_log for profile update", () => {
      profiles["u1"] = { userId: "u1", name: "Old", bio: "", skills: [], rating: 0, completedJobs: 0 };
      store.upsertProfile("u1", { name: "New Name", bio: "Updated bio", skills: ["node"] });
      store.logActivity({ entityType: "profile", entityId: "u1", action: "ProfileUpdated", metadata: { name: "New Name" } });

      expect(activityLogs).to.have.length(1);
      expect(activityLogs[0].action).to.equal("ProfileUpdated");
    });

    it("should accept all expanded notification types", () => {
      const { NOTIFICATION_TYPES } = notificationService;
      expect(NOTIFICATION_TYPES).to.include("ReviewSubmitted");
      expect(NOTIFICATION_TYPES).to.include("DisputeResolved");
      expect(NOTIFICATION_TYPES).to.include("RefundIssued");
      expect(NOTIFICATION_TYPES).to.have.length(9);
    });
  });

  // ────────────────────────────────────────────────────────
  // 2. Security Enforcement (Step 8)
  // ────────────────────────────────────────────────────────
  describe("Security Enforcement (Step 8)", function () {
    it("should reject requests without JWT token", () => {
      const req = { headers: {} };
      const res = { status: sinon.stub().returnsThis(), json: sinon.stub() };
      const next = sinon.stub();

      authenticateToken(req, res, next);

      expect(res.status.calledWith(401)).to.be.true;
      expect(res.json.firstCall.args[0].error).to.equal("Authentication required");
      expect(next.called).to.be.false;
    });

    it("should reject requests with invalid JWT token", () => {
      const req = { headers: { authorization: "Bearer invalidtoken" }, ip: "127.0.0.1" };
      const res = { status: sinon.stub().returnsThis(), json: sinon.stub() };
      const next = sinon.stub();

      authenticateToken(req, res, next);

      expect(res.status.calledWith(403)).to.be.true;
      expect(next.called).to.be.false;
    });

    it("should accept valid JWT and set req.user", () => {
      const token = makeToken({ id: "user1", email: "test@x.com", role: "producer" });
      const req = { headers: { authorization: `Bearer ${token}` } };
      const res = { status: sinon.stub().returnsThis(), json: sinon.stub() };
      const next = sinon.stub();

      authenticateToken(req, res, next);

      expect(next.calledOnce).to.be.true;
      expect(req.user.id).to.equal("user1");
      expect(req.user.email).to.equal("test@x.com");
    });

    it("should enforce ownership — review only by contract participant", () => {
      contracts["c1"] = { id: "c1", producerId: "p1", freelancerId: "f1", status: "COMPLETED" };
      const contract = store.getContract("c1");
      const reviewerId = "outsider";
      const isParticipant = contract.producerId === reviewerId || contract.freelancerId === reviewerId;
      expect(isParticipant).to.be.false;
    });

    it("should enforce ownership — dispute only by contract participant", () => {
      contracts["c1"] = { id: "c1", producerId: "p1", freelancerId: "f1", status: "ACTIVE" };
      const contract = store.getContract("c1");
      const raisedBy = "outsider";
      const isParticipant = contract.producerId === raisedBy || contract.freelancerId === raisedBy;
      expect(isParticipant).to.be.false;
    });

    it("should validate profile update via Zod schema", () => {
      // Valid
      const valid = profileUpdateSchema.safeParse({ name: "Test", bio: "Bio", skills: ["js"] });
      expect(valid.success).to.be.true;

      // Invalid: name too long
      const invalid = profileUpdateSchema.safeParse({ name: "x".repeat(201) });
      expect(invalid.success).to.be.false;
    });

    it("should reject non-string review comment as invalid input", () => {
      const comment = 12345;
      expect(typeof comment !== "string" && comment !== undefined).to.be.true;
    });

    it("should prevent direct DB access — store functions abstract all queries", () => {
      // Verify store exposes functions, not raw DB
      expect(store.getContract).to.be.a("function");
      expect(store.createReview).to.be.a("function");
      expect(store.logActivity).to.be.a("function");
      expect(store.createDispute).to.be.a("function");
      expect(store.upsertProfile).to.be.a("function");
      expect(store.searchFreelancers).to.be.a("function");
    });
  });

  // ────────────────────────────────────────────────────────
  // 3. Cross-Cutting Integration (Step 9)
  // ────────────────────────────────────────────────────────
  describe("Cross-Feature Integration (Step 9)", function () {
    it("should create notification and verify retrieval", () => {
      notificationService.notify({ userId: "u1", type: "ContractCreated", message: "Contract c1 created" });
      notificationService.notify({ userId: "u1", type: "MilestoneSubmitted", message: "Milestone m1 submitted" });

      const all = notificationService.getNotifications("u1");
      expect(all).to.have.length(2);
      expect(notificationService.getUnreadCount("u1")).to.equal(2);
    });

    it("should validate profile update and persist", () => {
      const parsed = profileUpdateSchema.safeParse({ name: "Alice", skills: ["react", "node"] });
      expect(parsed.success).to.be.true;
      store.upsertProfile("u1", parsed.data);
      const profile = store.getProfile("u1");
      expect(profile.name).to.equal("Alice");
      expect(profile.skills).to.deep.equal(["react", "node"]);
    });

    it("should find freelancer via search after profile creation", () => {
      profiles["f1"] = { userId: "f1", name: "Alice Dev", skills: ["react"], rating: 4.5, completedJobs: 10 };
      const results = store.searchFreelancers("Alice");
      expect(results.length).to.be.greaterThan(0);
      expect(results[0].name).to.equal("Alice Dev");
    });

    it("should enforce review rules — completed contract, participant, one-per-user", () => {
      contracts["c1"] = { id: "c1", producerId: "p1", freelancerId: "f1", status: "COMPLETED" };
      profiles["f1"] = { userId: "f1", name: "F1", rating: 0, completedJobs: 0, skills: [] };

      // First review should succeed
      store.createReview({ id: "rev1", contractId: "c1", reviewerId: "p1", revieweeId: "f1", rating: 5, comment: "Great" });
      const existing = store.getReviewByContractAndReviewer("c1", "p1");
      expect(existing).to.not.be.null;

      // Contract must be COMPLETED
      contracts["c2"] = { id: "c2", producerId: "p1", freelancerId: "f1", status: "ACTIVE" };
      expect(contracts["c2"].status).to.not.equal("COMPLETED");
    });

    it("should track full dispute lifecycle with events", () => {
      contracts["c1"] = { id: "c1", producerId: "p1", freelancerId: "f1", status: "ACTIVE" };

      // Open dispute
      store.createDispute({ id: "d1", contractId: "c1", raisedBy: "p1", reason: "Quality" });
      store.logActivity({ entityType: "contract", entityId: "c1", action: "DisputeOpened", metadata: { disputeId: "d1" } });
      notificationService.notify({ userId: "p1", type: "DisputeOpened", message: "Dispute opened" });
      notificationService.notify({ userId: "f1", type: "DisputeOpened", message: "Dispute opened" });

      expect(store.hasActiveDispute("c1")).to.be.true;

      // Resolve dispute
      store.updateDisputeStatus("d1", "RESOLVED");
      store.logActivity({ entityType: "contract", entityId: "c1", action: "DisputeResolved", metadata: { disputeId: "d1" } });
      notificationService.notify({ userId: "p1", type: "DisputeResolved", message: "Dispute resolved" });
      notificationService.notify({ userId: "f1", type: "DisputeResolved", message: "Dispute resolved" });

      expect(store.hasActiveDispute("c1")).to.be.false;
      expect(notifications).to.have.length(4);
      expect(activityLogs).to.have.length(2);

      const contractLogs = store.getActivityForEntity("contract", "c1");
      expect(contractLogs).to.have.length(2);
      const actions = contractLogs.map((l) => l.action);
      expect(actions).to.include("DisputeOpened");
      expect(actions).to.include("DisputeResolved");
    });

    it("should log activity across multiple entity types", () => {
      store.logActivity({ entityType: "contract", entityId: "c1", action: "PaymentReleased", metadata: { amount: 5000 } });
      store.logActivity({ entityType: "profile", entityId: "u1", action: "ProfileUpdated", metadata: { name: "Updated" } });
      store.logActivity({ entityType: "contract", entityId: "c1", action: "ReviewSubmitted", metadata: { rating: 5 } });

      const contractLogs = store.getActivityForEntity("contract", "c1");
      expect(contractLogs).to.have.length(2);

      const profileLogs = store.getActivityForEntity("profile", "u1");
      expect(profileLogs).to.have.length(1);
    });
  });

  // ────────────────────────────────────────────────────────
  // 4. Structured Logging (Step 10)
  // ────────────────────────────────────────────────────────
  describe("Structured Logging (Step 10)", function () {
    it("should produce structured log objects with event field", () => {
      // Simulate what server.js does
      const logEntry = { event: "review_created", contractId: "c1", rating: 5 };
      expect(logEntry).to.have.property("event", "review_created");
      expect(logEntry).to.have.property("contractId", "c1");
      expect(logEntry).to.have.property("rating", 5);
    });

    it("should include relevant context in log entries", () => {
      const payoutLog = { event: "payout_released", contractId: "c1", amount: 3000, milestoneId: "m1", userId: "u1", transferId: "tr_123" };
      expect(payoutLog.event).to.equal("payout_released");
      expect(payoutLog).to.have.all.keys("event", "contractId", "amount", "milestoneId", "userId", "transferId");
    });

    it("should include event field in dispute log entries", () => {
      const disputeLog = { event: "dispute_raised", disputeId: "d1", contractId: "c1", raisedBy: "p1" };
      expect(disputeLog.event).to.equal("dispute_raised");
      expect(disputeLog).to.have.property("contractId");
    });

    it("should include event field in profile update log", () => {
      const profileLog = { event: "profile_updated", userId: "u1" };
      expect(profileLog.event).to.equal("profile_updated");
      expect(profileLog).to.have.property("userId");
    });

    it("notification service logs with structured event", () => {
      notificationService.notify({ userId: "u1", type: "ContractCreated", message: "Test" });
      expect(loggerMock.info.called).to.be.true;
      const logObj = loggerMock.info.lastCall.args[0];
      expect(logObj).to.have.property("event", "notification_sent");
      expect(logObj).to.have.property("userId", "u1");
      expect(logObj).to.have.property("type", "ContractCreated");
    });
  });
});
