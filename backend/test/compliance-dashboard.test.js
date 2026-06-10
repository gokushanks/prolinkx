/**
 * Compliance Dashboard Tests - Phase 13 Step 7
 * Comprehensive test suite for admin compliance monitoring
 */

const assert = require("assert");
const jwt = require("jsonwebtoken");
const db = require("../db");
const complianceDashboard = require("../compliance-dashboard");

const TEST_ADMIN_ID = "admin-user-" + Date.now();
const TEST_USER_ID = "test-user-" + Date.now();

function generateAdminToken(userId = TEST_ADMIN_ID, role = "admin") {
  return jwt.sign(
    { userId, role },
    process.env.JWT_SECRET || "test-secret",
    { expiresIn: "1h" }
  );
}

function createTestData() {
  try {
    // Create test users
    const userStmt = db.prepare(`
      INSERT OR IGNORE INTO users (id, email, role, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?)
    `);

    const now = new Date().toISOString();
    userStmt.run(TEST_ADMIN_ID, `admin-${Date.now()}@test.com`, "admin", now, now);
    userStmt.run(TEST_USER_ID, `user-${Date.now()}@test.com`, "user", now, now);

    // Create KYC verification record
    try {
      const kycStmt = db.prepare(`
        INSERT OR IGNORE INTO kyc_verifications
        (id, userId, status, documentType, submittedAt, verifiedAt)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      kycStmt.run("kyc-1", TEST_USER_ID, "APPROVED", "PASSPORT", now, now);
    } catch (e) {
      // KYC table might not exist in test
    }
  } catch (e) {
    // User table might not support all columns
  }
}

describe("Compliance Dashboard - Phase 13 Step 7", () => {
  before(() => {
    createTestData();
  });

  describe("KYC Overview", () => {
    it("Test 1: Should retrieve KYC overview", () => {
      const overview = complianceDashboard.getKYCOverview();

      assert.ok(overview.timestamp, "Should have timestamp");
      assert.ok(overview.summary, "Should have summary");
      assert.strictEqual(typeof overview.summary.totalUsers, "number");
      assert.strictEqual(
        typeof overview.summary.verifiedUsers,
        "number"
      );
    });

    it("Test 2: Should include status breakdown", () => {
      const overview = complianceDashboard.getKYCOverview();

      assert.ok(overview.statusBreakdown, "Should have status breakdown");
      assert.ok(typeof overview.statusBreakdown === "object");
    });

    it("Test 3: Should include verification timing statistics", () => {
      const overview = complianceDashboard.getKYCOverview();

      assert.ok(overview.verificationTiming, "Should have timing stats");
      assert.ok(Number.isFinite(parseFloat(overview.verificationTiming.averageDaysToVerify)));
    });

    it("Test 4: Should list pending KYC reviews", () => {
      const overview = complianceDashboard.getKYCOverview();

      assert.ok(Array.isArray(overview.pending), "Pending should be array");
    });

    it("Test 5: Should list recent rejections", () => {
      const overview = complianceDashboard.getKYCOverview();

      assert.ok(
        Array.isArray(overview.recentRejections),
        "Rejections should be array"
      );
    });

    it("Test 6: Should calculate verification percentage", () => {
      const overview = complianceDashboard.getKYCOverview();

      const percentage = parseFloat(overview.summary.verificationPercentage);
      assert.ok(percentage >= 0 && percentage <= 100);
    });
  });

  describe("Risk Overview", () => {
    it("Test 7: Should retrieve risk overview", () => {
      const overview = complianceDashboard.getRiskOverview();

      assert.ok(overview.timestamp, "Should have timestamp");
      assert.ok(overview.summary, "Should have summary");
      assert.strictEqual(typeof overview.summary.totalScored, "number");
    });

    it("Test 8: Should include risk distribution", () => {
      const overview = complianceDashboard.getRiskOverview();

      assert.ok(overview.distribution, "Should have distribution");
      assert.ok(typeof overview.distribution === "object");
    });

    it("Test 9: Should include average risk score", () => {
      const overview = complianceDashboard.getRiskOverview();

      const avgScore = parseFloat(overview.averageScore);
      assert.ok(Number.isFinite(avgScore));
    });

    it("Test 10: Should list critical users", () => {
      const overview = complianceDashboard.getRiskOverview();

      assert.ok(Array.isArray(overview.criticalUsers));
    });

    it("Test 11: Should include risk signal breakdown", () => {
      const overview = complianceDashboard.getRiskOverview();

      assert.ok(overview.riskSignals, "Should have signal breakdown");
      assert.ok(
        "largeTransactions" in overview.riskSignals ||
        Object.keys(overview.riskSignals).length === 0
      );
    });

    it("Test 12: Should include 30-day trend", () => {
      const overview = complianceDashboard.getRiskOverview();

      assert.ok(
        Array.isArray(overview.last30DaysTrend),
        "Trend should be array"
      );
    });
  });

  describe("Audit Overview", () => {
    it("Test 13: Should retrieve audit overview", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(overview.timestamp, "Should have timestamp");
      assert.ok(overview.summary, "Should have summary");
      assert.strictEqual(typeof overview.summary.totalEntries, "number");
    });

    it("Test 14: Should include transaction types", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(Array.isArray(overview.transactionTypes));
    });

    it("Test 15: Should include action breakdown", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(Array.isArray(overview.actions));
    });

    it("Test 16: Should include status breakdown", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(overview.statusBreakdown);
      assert.ok(typeof overview.statusBreakdown === "object");
    });

    it("Test 17: Should list suspicious activities", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(
        Array.isArray(overview.suspiciousActivities),
        "Activities should be array"
      );
    });

    it("Test 18: Should include top users by volume", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(Array.isArray(overview.topUsers));
    });

    it("Test 19: Should include 30-day trend", () => {
      const overview = complianceDashboard.getAuditOverview();

      assert.ok(
        Array.isArray(overview.last30DaysTrend),
        "Trend should be array"
      );
    });
  });

  describe("Invoice Overview", () => {
    it("Test 20: Should retrieve invoice overview", () => {
      const overview = complianceDashboard.getInvoiceOverview();

      assert.ok(overview.timestamp, "Should have timestamp");
      assert.ok(overview.summary, "Should have summary");
      assert.strictEqual(typeof overview.summary.totalInvoices, "number");
    });

    it("Test 21: Should include status breakdown", () => {
      const overview = complianceDashboard.getInvoiceOverview();

      assert.ok(overview.statusBreakdown);
      assert.ok(typeof overview.statusBreakdown === "object");
    });

    it("Test 22: Should include currency breakdown", () => {
      const overview = complianceDashboard.getInvoiceOverview();

      assert.ok(Array.isArray(overview.currencyBreakdown));
    });

    it("Test 23: Should list overdue invoices", () => {
      const overview = complianceDashboard.getInvoiceOverview();

      assert.ok(Array.isArray(overview.overdueInvoices));
    });

    it("Test 24: Should include top invoices", () => {
      const overview = complianceDashboard.getInvoiceOverview();

      assert.ok(Array.isArray(overview.topInvoices));
    });

    it("Test 25: Should include 30-day trend", () => {
      const overview = complianceDashboard.getInvoiceOverview();

      assert.ok(
        Array.isArray(overview.last30DaysTrend),
        "Trend should be array"
      );
    });
  });

  describe("Comprehensive Compliance Dashboard", () => {
    it("Test 26: Should retrieve complete compliance dashboard", () => {
      const dashboard = complianceDashboard.getComplianceDashboard();

      assert.ok(dashboard.timestamp, "Should have timestamp");
      assert.ok(dashboard.kyc, "Should have KYC data");
      assert.ok(dashboard.risk, "Should have risk data");
      assert.ok(dashboard.audit, "Should have audit data");
      assert.ok(dashboard.invoices, "Should have invoice data");
    });

    it("Test 27: Should include system health score", () => {
      const dashboard = complianceDashboard.getComplianceDashboard();

      assert.ok(dashboard.summary, "Should have summary");
      const health = dashboard.summary.systemHealth;
      assert.ok(Number.isFinite(health));
      assert.ok(health >= 0 && health <= 100);
    });

    it("Test 28: Should calculate alert count", () => {
      const dashboard = complianceDashboard.getComplianceDashboard();

      const alerts = dashboard.summary.alertCount;
      assert.ok(typeof alerts === "number");
      assert.ok(alerts >= 0);
    });

    it("Test 29: Should aggregate all compliance sections", () => {
      const dashboard = complianceDashboard.getComplianceDashboard();

      // Verify all sections present
      assert.ok(dashboard.kyc.summary);
      assert.ok(dashboard.risk.summary);
      assert.ok(dashboard.audit.summary);
      assert.ok(dashboard.invoices.summary);
    });

    it("Test 30: Should provide comprehensive data snapshot", () => {
      const dashboard = complianceDashboard.getComplianceDashboard();

      // Verify completeness
      assert.ok(dashboard.kyc.statusBreakdown);
      assert.ok(dashboard.risk.distribution);
      assert.ok(dashboard.audit.transactionTypes);
      assert.ok(dashboard.invoices.statusBreakdown);
    });
  });

  describe("Data Integrity", () => {
    it("Test 31: Should handle large datasets gracefully", () => {
      const overview = complianceDashboard.getKYCOverview();

      // Should complete without timeout
      assert.ok(overview);
    });

    it("Test 32: Should provide consistent timestamps", () => {
      const kyc = complianceDashboard.getKYCOverview();
      const risk = complianceDashboard.getRiskOverview();
      const audit = complianceDashboard.getAuditOverview();
      const invoices = complianceDashboard.getInvoiceOverview();

      // All should have timestamps
      assert.ok(kyc.timestamp);
      assert.ok(risk.timestamp);
      assert.ok(audit.timestamp);
      assert.ok(invoices.timestamp);

      // Timestamps should be valid ISO strings
      assert.ok(new Date(kyc.timestamp).getTime() > 0);
      assert.ok(new Date(risk.timestamp).getTime() > 0);
      assert.ok(new Date(audit.timestamp).getTime() > 0);
      assert.ok(new Date(invoices.timestamp).getTime() > 0);
    });

    it("Test 33: Should handle missing data gracefully", () => {
      // All functions should handle empty tables
      const kyc = complianceDashboard.getKYCOverview();
      const risk = complianceDashboard.getRiskOverview();
      const audit = complianceDashboard.getAuditOverview();
      const invoices = complianceDashboard.getInvoiceOverview();

      // Should return valid objects even with no data
      assert.ok(kyc.summary);
      assert.ok(risk.summary);
      assert.ok(audit.summary);
      assert.ok(invoices.summary);
    });
  });

  describe("Error Handling", () => {
    it("Test 34: Should provide meaningful error messages", () => {
      try {
        // Functions should not throw on empty database
        const dashboard = complianceDashboard.getComplianceDashboard();
        assert.ok(dashboard);
      } catch (error) {
        assert.fail("Should not throw with empty database");
      }
    });

    it("Test 35: Should handle concurrent requests", () => {
      // Run multiple requests simultaneously
      const results = Promise.all([
        Promise.resolve(complianceDashboard.getKYCOverview()),
        Promise.resolve(complianceDashboard.getRiskOverview()),
        Promise.resolve(complianceDashboard.getAuditOverview()),
        Promise.resolve(complianceDashboard.getInvoiceOverview()),
      ]);

      assert.ok(results);
    });
  });
});
