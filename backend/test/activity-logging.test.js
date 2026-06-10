/**
 * Activity Logging Tests - Phase 13 Step 8
 * Comprehensive test suite for compliance event tracking
 */

const assert = require("assert");
const db = require("../db");
const activityLogging = require("../activity-logging");

const TEST_USER_ID = "test-user-" + Date.now();
const TEST_INVOICE_ID = "test-invoice-" + Date.now();

describe("Activity Logging - Phase 13 Step 8", () => {
  before(() => {
    // Create test user
    try {
      const userStmt = db.prepare(`
        INSERT OR IGNORE INTO users (id, email, role, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?)
      `);
      const now = new Date().toISOString();
      userStmt.run(TEST_USER_ID, `test-${Date.now()}@test.com`, "user", now, now);
    } catch (e) {
      // User might already exist
    }
  });

  describe("KYC Logging", () => {
    it("Test 1: Should log KYC start event", () => {
      const log = activityLogging.logKYCStarted(TEST_USER_ID, {
        provider: "IDENFY",
        documentType: "PASSPORT",
        country: "US",
      });

      assert.ok(log.id, "Should have ID");
      assert.strictEqual(log.entityType, "KYC");
      assert.strictEqual(log.entityId, TEST_USER_ID);
      assert.strictEqual(log.action, "KYCStarted");
      assert.strictEqual(log.metadata.eventType, "KYC_VERIFICATION_INITIATED");
      assert.strictEqual(log.metadata.provider, "IDENFY");
    });

    it("Test 2: Should log KYC approval event", () => {
      const log = activityLogging.logKYCApproved(TEST_USER_ID, {
        verificationLevel: "LEVEL_1",
        verificationId: "id-123",
        approvedBy: "ADMIN_USER",
      });

      assert.ok(log.id, "Should have ID");
      assert.strictEqual(log.entityType, "KYC");
      assert.strictEqual(log.action, "KYCApproved");
      assert.strictEqual(log.metadata.eventType, "KYC_VERIFICATION_APPROVED");
      assert.strictEqual(log.metadata.verificationLevel, "LEVEL_1");
      assert.ok(log.metadata.verifiedAt, "Should have verified timestamp");
    });

    it("Test 3: Should retrieve KYC logs for user", () => {
      const logs = activityLogging.getActivityLogs("KYC", TEST_USER_ID);

      assert.ok(Array.isArray(logs), "Should return array");
      assert.ok(logs.length > 0, "Should have at least one log");
      assert.ok(logs.some((l) => l.action === "KYCStarted"));
      assert.ok(logs.some((l) => l.action === "KYCApproved"));
    });

    it("Test 4: Should parse metadata correctly", () => {
      const logs = activityLogging.getActivityLogs("KYC", TEST_USER_ID);

      logs.forEach((log) => {
        assert.ok(typeof log.metadata === "object");
        assert.ok(log.metadata.eventType);
      });
    });
  });

  describe("Risk Logging", () => {
    it("Test 5: Should log risk flag event", () => {
      const log = activityLogging.logRiskFlagged(TEST_USER_ID, {
        riskScore: 75,
        riskLevel: "HIGH",
        riskSignals: [
          "LARGE_TRANSACTION",
          "SUSPICIOUS_PATTERN",
        ],
        reason: "Multiple high-value transactions in short time",
      });

      assert.ok(log.id, "Should have ID");
      assert.strictEqual(log.entityType, "RISK");
      assert.strictEqual(log.action, "RiskFlagged");
      assert.strictEqual(log.metadata.eventType, "USER_RISK_FLAG_RAISED");
      assert.strictEqual(log.metadata.riskScore, 75);
      assert.strictEqual(log.metadata.riskLevel, "HIGH");
      assert.ok(Array.isArray(log.metadata.riskSignals));
    });

    it("Test 6: Should retrieve risk logs for user", () => {
      const logs = activityLogging.getActivityLogs("RISK", TEST_USER_ID);

      assert.ok(Array.isArray(logs));
      const riskLogs = logs.filter((l) => l.action === "RiskFlagged");
      assert.ok(riskLogs.length > 0, "Should have risk flags");
    });

    it("Test 7: Should include timestamp in risk logs", () => {
      const logs = activityLogging.getActivityLogs("RISK", TEST_USER_ID);

      logs.forEach((log) => {
        assert.ok(log.metadata.flaggedAt, "Should have flag timestamp");
        assert.ok(new Date(log.metadata.flaggedAt).getTime() > 0);
      });
    });
  });

  describe("Invoice Logging", () => {
    it("Test 8: Should log invoice generation event", () => {
      const log = activityLogging.logInvoiceGenerated(TEST_INVOICE_ID, {
        contractId: "contract-123",
        from: TEST_USER_ID,
        to: "recipient-456",
        amount: 10000,
        currency: "USD",
        status: "DRAFT",
      });

      assert.ok(log.id, "Should have ID");
      assert.strictEqual(log.entityType, "INVOICE");
      assert.strictEqual(log.entityId, TEST_INVOICE_ID);
      assert.strictEqual(log.action, "InvoiceGenerated");
      assert.strictEqual(log.metadata.eventType, "INVOICE_GENERATED");
      assert.strictEqual(log.metadata.amount, 10000);
      assert.strictEqual(log.metadata.currency, "USD");
    });

    it("Test 9: Should retrieve invoice logs", () => {
      const logs = activityLogging.getActivityLogs("INVOICE", TEST_INVOICE_ID);

      assert.ok(Array.isArray(logs));
      assert.ok(logs.length > 0);
      assert.ok(logs.some((l) => l.action === "InvoiceGenerated"));
    });

    it("Test 10: Should include generation timestamp", () => {
      const logs = activityLogging.getActivityLogs("INVOICE", TEST_INVOICE_ID);

      logs.forEach((log) => {
        assert.ok(log.metadata.generatedAt);
        assert.ok(new Date(log.metadata.generatedAt).getTime() > 0);
      });
    });
  });

  describe("User Data Deletion Logging", () => {
    it("Test 11: Should log user data deletion event", () => {
      const deleteUserId = "delete-user-" + Date.now();

      const log = activityLogging.logUserDataDeleted(deleteUserId, {
        deletionType: "FULL_GDPR_DELETION",
        dataTypes: ["PROFILE", "TRANSACTIONS", "MESSAGES", "KYC_DATA"],
        reason: "User GDPR deletion request",
        gdprRequest: "gdpr-req-123",
      });

      assert.ok(log.id, "Should have ID");
      assert.strictEqual(log.entityType, "USER");
      assert.strictEqual(log.action, "UserDataDeleted");
      assert.strictEqual(
        log.metadata.eventType,
        "USER_DATA_DELETED"
      );
      assert.strictEqual(log.metadata.deletionType, "FULL_GDPR_DELETION");
      assert.ok(Array.isArray(log.metadata.dataTypes));
      assert.ok(log.metadata.irreversible === true);
    });

    it("Test 12: Should retrieve deletion logs", () => {
      const deleteUserId = "another-delete-user-" + Date.now();
      activityLogging.logUserDataDeleted(deleteUserId, {
        reason: "Test deletion",
      });

      const logs = activityLogging.getActivityLogs("USER", deleteUserId);

      assert.ok(Array.isArray(logs));
      assert.ok(logs.some((l) => l.action === "UserDataDeleted"));
    });

    it("Test 13: Should mark deletion as irreversible", () => {
      const deleteUserId = "irreversible-user-" + Date.now();
      activityLogging.logUserDataDeleted(deleteUserId, {
        reason: "Test",
      });

      const logs = activityLogging.getActivityLogs("USER", deleteUserId);
      const deletionLog = logs.find((l) => l.action === "UserDataDeleted");

      assert.ok(deletionLog.metadata.irreversible === true);
    });
  });

  describe("Activity Summaries", () => {
    it("Test 14: Should generate activity summary", () => {
      const summary = activityLogging.getActivitySummary("KYC", TEST_USER_ID);

      assert.ok(summary.entityType === "KYC");
      assert.ok(summary.entityId === TEST_USER_ID);
      assert.ok(typeof summary.totalActivities === "number");
      assert.ok(summary.lastActivity);
      assert.ok(Array.isArray(summary.actionBreakdown));
    });

    it("Test 15: Should show action breakdown", () => {
      const summary = activityLogging.getActivitySummary("KYC", TEST_USER_ID);

      summary.actionBreakdown.forEach((item) => {
        assert.ok(item.action);
        assert.ok(typeof item.count === "number");
      });
    });

    it("Test 16: Should include last activity timestamp", () => {
      const summary = activityLogging.getActivitySummary("KYC", TEST_USER_ID);

      assert.ok(new Date(summary.lastActivity).getTime() > 0);
    });
  });

  describe("Compliance Audit Trail", () => {
    it("Test 17: Should retrieve compliance audit trail", () => {
      const logs = activityLogging.getComplianceAuditTrail({
        limit: 100,
      });

      assert.ok(Array.isArray(logs));
      logs.forEach((log) => {
        assert.ok(
          [
            "KYCStarted",
            "KYCApproved",
            "RiskFlagged",
            "InvoiceGenerated",
            "UserDataDeleted",
          ].includes(log.action)
        );
      });
    });

    it("Test 18: Should filter audit trail by date range", () => {
      const now = new Date();
      const startDate = new Date(now.getTime() - 86400000).toISOString(); // 24 hours ago
      const endDate = new Date(now.getTime() + 86400000).toISOString(); // 24 hours from now

      const logs = activityLogging.getComplianceAuditTrail({
        startDate,
        endDate,
      });

      assert.ok(Array.isArray(logs));
      logs.forEach((log) => {
        assert.ok(log.createdAt >= startDate && log.createdAt <= endDate);
      });
    });

    it("Test 19: Should filter audit trail by entity ID", () => {
      const logs = activityLogging.getComplianceAuditTrail({
        entityId: TEST_USER_ID,
      });

      assert.ok(Array.isArray(logs));
      logs.forEach((log) => {
        assert.ok(log.entityId === TEST_USER_ID);
      });
    });

    it("Test 20: Should support pagination", () => {
      const page1 = activityLogging.getComplianceAuditTrail({ limit: 10 });

      assert.ok(page1.length <= 10);
    });
  });

  describe("Compliance Event Statistics", () => {
    it("Test 21: Should calculate event statistics", () => {
      const stats = activityLogging.getComplianceEventStats();

      assert.ok(typeof stats.total === "number");
      assert.ok(Array.isArray(stats.byAction));
      assert.ok(stats.period);
    });

    it("Test 22: Should include count by action", () => {
      const stats = activityLogging.getComplianceEventStats();

      stats.byAction.forEach((item) => {
        assert.ok(item.action);
        assert.ok(typeof item.count === "number");
        assert.ok(item.count > 0);
      });
    });

    it("Test 23: Should filter stats by date range", () => {
      const now = new Date();
      const startDate = new Date(now.getTime() - 86400000).toISOString();
      const endDate = new Date(now.getTime() + 86400000).toISOString();

      const stats = activityLogging.getComplianceEventStats({
        startDate,
        endDate,
      });

      assert.ok(stats.total >= 0);
      assert.ok(stats.period.startDate === startDate);
      assert.ok(stats.period.endDate === endDate);
    });
  });

  describe("CSV Export", () => {
    it("Test 24: Should export logs as CSV", () => {
      const csv = activityLogging.exportActivityLogsAsCSV();

      assert.ok(typeof csv === "string");
      assert.ok(csv.includes("id,entityType,entityId,action,metadata,createdAt"));
    });

    it("Test 25: Should include proper CSV formatting", () => {
      const csv = activityLogging.exportActivityLogsAsCSV();

      const lines = csv.split("\n");
      assert.ok(lines.length > 1); // Header + at least some data
      assert.ok(lines[0].includes("id,"));
    });

    it("Test 26: Should escape quotes in metadata", () => {
      const csv = activityLogging.exportActivityLogsAsCSV();

      assert.ok(csv.includes('"'));
    });
  });

  describe("All Activity Logs Query", () => {
    it("Test 27: Should retrieve all activity logs", () => {
      const logs = activityLogging.getAllActivityLogs();

      assert.ok(Array.isArray(logs));
      assert.ok(logs.length > 0);
    });

    it("Test 28: Should filter by entity type", () => {
      const logs = activityLogging.getAllActivityLogs({
        entityType: "KYC",
      });

      assert.ok(Array.isArray(logs));
      logs.forEach((log) => {
        assert.strictEqual(log.entityType, "KYC");
      });
    });

    it("Test 29: Should filter by action", () => {
      const logs = activityLogging.getAllActivityLogs({
        action: "KYCStarted",
      });

      assert.ok(Array.isArray(logs));
      logs.forEach((log) => {
        assert.strictEqual(log.action, "KYCStarted");
      });
    });

    it("Test 30: Should support limit and offset", () => {
      const page1 = activityLogging.getAllActivityLogs({ limit: 5 });
      const page2 = activityLogging.getAllActivityLogs({
        limit: 5,
        offset: 5,
      });

      assert.ok(page1.length <= 5);
      assert.ok(page2.length <= 5);
    });
  });

  describe("Data Integrity", () => {
    it("Test 31: Should require entityType for logging", () => {
      assert.throws(() => {
        activityLogging.logActivity(null, "entity-1", "TEST_ACTION");
      });
    });

    it("Test 32: Should require entityId for logging", () => {
      assert.throws(() => {
        activityLogging.logActivity("TEST", null, "TEST_ACTION");
      });
    });

    it("Test 33: Should require action for logging", () => {
      assert.throws(() => {
        activityLogging.logActivity("TEST", "entity-1", null);
      });
    });

    it("Test 34: Should parse timestamps correctly", () => {
      const logs = activityLogging.getAllActivityLogs({ limit: 10 });

      logs.forEach((log) => {
        assert.ok(new Date(log.createdAt).getTime() > 0);
      });
    });

    it("Test 35: Should maintain metadata structure", () => {
      const logs = activityLogging.getAllActivityLogs({ limit: 10 });

      logs.forEach((log) => {
        assert.ok(typeof log.metadata === "object");
        assert.ok(log.id);
        assert.ok(log.entityType);
        assert.ok(log.entityId);
        assert.ok(log.action);
      });
    });
  });

  describe("Event Consistency", () => {
    it("Test 36: Should maintain event order", () => {
      const logs = activityLogging.getActivityLogs("KYC", TEST_USER_ID);

      for (let i = 1; i < logs.length; i++) {
        const prev = new Date(logs[i - 1].createdAt);
        const curr = new Date(logs[i].createdAt);
        assert.ok(prev >= curr, "Logs should be in descending time order");
      }
    });

    it("Test 37: Should have consistent event types", () => {
      const complianceEvents = [
        "KYCStarted",
        "KYCApproved",
        "RiskFlagged",
        "InvoiceGenerated",
        "UserDataDeleted",
      ];

      const logs = activityLogging.getComplianceAuditTrail();

      logs.forEach((log) => {
        assert.ok(complianceEvents.includes(log.action));
      });
    });

    it("Test 38: Should provide complete event context", () => {
      const logs = activityLogging.getComplianceAuditTrail({ limit: 1 });

      if (logs.length > 0) {
        const log = logs[0];
        assert.ok(log.id);
        assert.ok(log.entityType);
        assert.ok(log.entityId);
        assert.ok(log.action);
        assert.ok(log.createdAt);
        assert.ok(log.metadata.eventType);
      }
    });
  });
});
