// Tests for Phase 8 — Notification System
// Covers: notify, getNotifications, markRead, markAllRead, unread count,
//         socket emission, type validation, duplicate safety

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── In-memory DB mock ────────────────────────────────────────
const rows = [];
let idCounter = 0;

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    if (sql.includes("INSERT INTO notifications")) {
      return {
        run: sinon.stub().callsFake((...args) => {
          // SQL: INSERT (id, userId, type, message, read, createdAt) VALUES (?, ?, ?, ?, 0, ?)
          // The 0 is a literal — args are (id, userId, type, message, createdAt)
          rows.push({
            id: args[0],
            userId: args[1],
            type: args[2],
            message: args[3],
            read: 0,
            createdAt: args[4],
          });
        }),
      };
    }
    if (sql.includes("SELECT * FROM notifications") && sql.includes("read = 0")) {
      return {
        all: sinon.stub().callsFake((userId, limit) =>
          rows.filter((r) => r.userId === userId && r.read === 0).slice(0, limit)
        ),
      };
    }
    if (sql.includes("SELECT * FROM notifications")) {
      return {
        all: sinon.stub().callsFake((userId, limit) =>
          rows.filter((r) => r.userId === userId).slice(0, limit)
        ),
      };
    }
    if (sql.includes("SELECT COUNT(*)")) {
      return {
        get: sinon.stub().callsFake((userId) => ({
          count: rows.filter((r) => r.userId === userId && r.read === 0).length,
        })),
      };
    }
    if (sql.includes("UPDATE notifications") && sql.includes("id = ? AND userId = ?")) {
      return {
        run: sinon.stub().callsFake((notifId, userId) => {
          const row = rows.find((r) => r.id === notifId && r.userId === userId);
          if (row) {
            row.read = 1;
            return { changes: 1 };
          }
          return { changes: 0 };
        }),
      };
    }
    if (sql.includes("UPDATE notifications") && sql.includes("userId = ? AND read = 0")) {
      return {
        run: sinon.stub().callsFake((userId) => {
          let count = 0;
          rows.forEach((r) => {
            if (r.userId === userId && r.read === 0) {
              r.read = 1;
              count++;
            }
          });
          return { changes: count };
        }),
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

// ── Load notification service with mocked DB ─────────────────
const notificationService = proxyquire(
  "../backend/notifications/notification-service",
  {
    "../db": dbMock,
    "../utils/logger": loggerMock,
  }
);

// ── Tests ────────────────────────────────────────────────────
describe("Notification System", function () {
  beforeEach(() => {
    rows.length = 0;
    sinon.resetHistory();
  });

  // 1. Create notification
  it("should create and persist a notification", () => {
    const result = notificationService.notify({
      userId: "user1",
      type: "ContractCreated",
      message: "A contract has been created",
    });

    expect(result.id).to.match(/^notif_/);
    expect(result.userId).to.equal("user1");
    expect(result.type).to.equal("ContractCreated");
    expect(result.read).to.equal(false);
    expect(rows.length).to.equal(1);
  });

  // 2. Reject invalid notification type
  it("should reject invalid notification type", () => {
    expect(() =>
      notificationService.notify({
        userId: "user1",
        type: "InvalidType",
        message: "test",
      })
    ).to.throw("Invalid notification type");
  });

  // 3. Reject missing fields
  it("should reject missing required fields", () => {
    expect(() => notificationService.notify({ userId: "user1", type: "ContractCreated" })).to.throw();
    expect(() => notificationService.notify({ type: "ContractCreated", message: "test" })).to.throw();
    expect(() => notificationService.notify({ userId: "user1", message: "test" })).to.throw();
  });

  // 4. Get notifications for user
  it("should get notifications for a user", () => {
    notificationService.notify({ userId: "user1", type: "ContractCreated", message: "c1" });
    notificationService.notify({ userId: "user1", type: "MilestoneSubmitted", message: "m1" });
    notificationService.notify({ userId: "user2", type: "ContractCreated", message: "c2" });

    const user1Notifs = notificationService.getNotifications("user1");
    expect(user1Notifs.length).to.equal(2);

    const user2Notifs = notificationService.getNotifications("user2");
    expect(user2Notifs.length).to.equal(1);
  });

  // 5. Get unread only
  it("should filter unread-only notifications", () => {
    notificationService.notify({ userId: "user1", type: "ContractCreated", message: "c1" });
    notificationService.notify({ userId: "user1", type: "MilestoneApproved", message: "m1" });

    // Mark first as read
    rows[0].read = 1;

    const unread = notificationService.getNotifications("user1", { unreadOnly: true });
    expect(unread.length).to.equal(1);
    expect(unread[0].type).to.equal("MilestoneApproved");
  });

  // 6. Mark single notification as read
  it("should mark a single notification as read", () => {
    notificationService.notify({ userId: "user1", type: "ContractCreated", message: "c1" });
    const notifId = rows[0].id;

    const success = notificationService.markRead(notifId, "user1");
    expect(success).to.be.true;
    expect(rows[0].read).to.equal(1);
  });

  // 7. Mark read fails for wrong user
  it("should not mark notification read for wrong user", () => {
    notificationService.notify({ userId: "user1", type: "ContractCreated", message: "c1" });
    const notifId = rows[0].id;

    const success = notificationService.markRead(notifId, "user2");
    expect(success).to.be.false;
  });

  // 8. Mark all read
  it("should mark all notifications as read for a user", () => {
    notificationService.notify({ userId: "user1", type: "ContractCreated", message: "c1" });
    notificationService.notify({ userId: "user1", type: "MilestoneSubmitted", message: "m1" });

    const count = notificationService.markAllRead("user1");
    expect(count).to.equal(2);
    expect(rows.every((r) => r.read === 1)).to.be.true;
  });

  // 9. Unread count
  it("should return correct unread count", () => {
    notificationService.notify({ userId: "user1", type: "ContractCreated", message: "c1" });
    notificationService.notify({ userId: "user1", type: "MilestoneApproved", message: "m1" });
    notificationService.notify({ userId: "user1", type: "PaymentReleased", message: "p1" });
    rows[0].read = 1; // mark first as read

    const count = notificationService.getUnreadCount("user1");
    expect(count).to.equal(2);
  });

  // 10. Socket emission on notify
  it("should emit notification via socket when io is attached", () => {
    const emitStub = sinon.stub();
    const mockIo = { to: sinon.stub().returns({ emit: emitStub }) };
    notificationService.attachIO(mockIo);

    notificationService.notify({
      userId: "user1",
      type: "MessageReceived",
      message: "New message received",
    });

    expect(mockIo.to.calledWith("user1")).to.be.true;
    expect(emitStub.calledOnce).to.be.true;
    const [eventName, payload] = emitStub.firstCall.args;
    expect(eventName).to.equal("notification");
    expect(payload.type).to.equal("MessageReceived");
    expect(payload.userId).to.equal("user1");

    // Cleanup
    notificationService.attachIO(null);
  });

  // 11. All valid notification types are accepted
  it("should accept all valid notification types", () => {
    const types = [
      "ContractCreated",
      "MilestoneSubmitted",
      "MilestoneApproved",
      "PaymentReleased",
      "MessageReceived",
      "DisputeOpened",
    ];

    types.forEach((type) => {
      const result = notificationService.notify({
        userId: "user1",
        type,
        message: `Test ${type}`,
      });
      expect(result.type).to.equal(type);
    });

    expect(rows.length).to.equal(6);
  });
});
