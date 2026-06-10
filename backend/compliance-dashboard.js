/**
 * Compliance Dashboard Service - Phase 13 Step 7
 * Aggregates KYC, risk, audit, and invoice data for admin oversight
 */

const db = require("./db");

/**
 * Get KYC (Know Your Customer) overview and status
 * @param {object} filters - Optional filters
 * @returns {object} KYC aggregated data
 */
function getKYCOverview(filters = {}) {
  try {
    // Get KYC statistics
    const kycStatsStmt = db.prepare(`
      SELECT
        status,
        COUNT(*) as count,
        COUNT(CASE WHEN verifiedAt IS NOT NULL THEN 1 END) as verified,
        COUNT(CASE WHEN rejectedAt IS NOT NULL THEN 1 END) as rejected
      FROM kyc_verifications
      GROUP BY status
    `);
    const kycStats = kycStatsStmt.all();

    // Get total users
    const userCountStmt = db.prepare(`SELECT COUNT(*) as count FROM users`);
    const totalUsers = userCountStmt.get().count;

    // Get verified users percentage
    const verifiedStmt = db.prepare(`
      SELECT COUNT(*) as count FROM users u
      WHERE EXISTS (
        SELECT 1 FROM kyc_verifications k 
        WHERE k.userId = u.id AND k.status = 'APPROVED'
      )
    `);
    const verifiedUsers = verifiedStmt.get().count;

    // Get pending KYC reviews
    const pendingStmt = db.prepare(`
      SELECT id, userId, submittedAt, documentType
      FROM kyc_verifications
      WHERE status = 'PENDING'
      ORDER BY submittedAt ASC
      LIMIT 10
    `);
    const pendingReviews = pendingStmt.all();

    // Get recent rejections
    const rejectedStmt = db.prepare(`
      SELECT id, userId, rejectedAt, rejectionReason
      FROM kyc_verifications
      WHERE status = 'REJECTED'
      ORDER BY rejectedAt DESC
      LIMIT 10
    `);
    const recentRejections = rejectedStmt.all();

    // Get pending user count by rejection reason
    const rejectionReasonsStmt = db.prepare(`
      SELECT rejectionReason, COUNT(*) as count
      FROM kyc_verifications
      WHERE status = 'REJECTED'
      GROUP BY rejectionReason
      ORDER BY count DESC
    `);
    const rejectionReasons = rejectionReasonsStmt.all();

    // Time-to-verification stats
    const avgVerificationStmt = db.prepare(`
      SELECT
        AVG(CASE 
          WHEN verifiedAt IS NOT NULL 
          THEN (julianday(verifiedAt) - julianday(submittedAt)) 
          ELSE NULL 
        END) as avgDaysToVerify,
        MIN(julianday(verifiedAt) - julianday(submittedAt)) as minDays,
        MAX(julianday(verifiedAt) - julianday(submittedAt)) as maxDays
      FROM kyc_verifications
      WHERE verifiedAt IS NOT NULL
    `);
    const verificationTiming = avgVerificationStmt.get();

    return {
      timestamp: new Date().toISOString(),
      summary: {
        totalUsers,
        verifiedUsers,
        verificationPercentage: totalUsers > 0 ? ((verifiedUsers / totalUsers) * 100).toFixed(2) : 0,
        pendingCount: pendingReviews.length,
      },
      statusBreakdown: kycStats.reduce((acc, row) => {
        acc[row.status] = {
          count: row.count,
          verified: row.verified,
          rejected: row.rejected,
        };
        return acc;
      }, {}),
      verificationTiming: {
        averageDaysToVerify: verificationTiming.avgDaysToVerify?.toFixed(2) || 0,
        minimumDays: verificationTiming.minDays?.toFixed(2) || 0,
        maximumDays: verificationTiming.maxDays?.toFixed(2) || 0,
      },
      pending: pendingReviews,
      recentRejections,
      rejectionReasons,
    };
  } catch (error) {
    throw new Error(`Failed to fetch KYC overview: ${error.message}`);
  }
}

/**
 * Get risk scoring overview
 * @returns {object} Risk aggregated data
 */
function getRiskOverview() {
  try {
    // Get risk level distribution
    const riskDistStmt = db.prepare(`
      SELECT riskLevel, COUNT(*) as count
      FROM risk_scores
      GROUP BY riskLevel
      ORDER BY CASE 
        WHEN riskLevel = 'CRITICAL' THEN 1
        WHEN riskLevel = 'HIGH' THEN 2
        WHEN riskLevel = 'MEDIUM' THEN 3
        WHEN riskLevel = 'LOW' THEN 4
      END
    `);
    const riskDistribution = riskDistStmt.all();

    // Get critical/high risk users
    const criticalUsersStmt = db.prepare(`
      SELECT userId, riskLevel, riskScore, flaggedReason, flaggedAt
      FROM risk_scores
      WHERE riskLevel IN ('CRITICAL', 'HIGH')
      ORDER BY riskScore DESC
      LIMIT 20
    `);
    const criticalUsers = criticalUsersStmt.all();

    // Get risk signal breakdown
    const signalsStmt = db.prepare(`
      SELECT
        COUNT(CASE WHEN largeTransactions = 1 THEN 1 END) as largeTransactions,
        COUNT(CASE WHEN disputeHistory = 1 THEN 1 END) as disputeHistory,
        COUNT(CASE WHEN newAccountPayout = 1 THEN 1 END) as newAccountPayout,
        COUNT(CASE WHEN rapidWithdrawals = 1 THEN 1 END) as rapidWithdrawals
      FROM risk_scores
    `);
    const signals = signalsStmt.get();

    // Average risk score
    const avgStmt = db.prepare(`
      SELECT
        AVG(riskScore) as avgScore,
        MIN(riskScore) as minScore,
        MAX(riskScore) as maxScore
      FROM risk_scores
    `);
    const scores = avgStmt.get();

    // Risk trend (last 30 days)
    const trendStmt = db.prepare(`
      SELECT DATE(flaggedAt) as date, COUNT(*) as flagCount, AVG(riskScore) as avgScore
      FROM risk_scores
      WHERE flaggedAt >= datetime('now', '-30 days')
      GROUP BY DATE(flaggedAt)
      ORDER BY date DESC
    `);
    const riskTrend = trendStmt.all();

    return {
      timestamp: new Date().toISOString(),
      summary: {
        totalScored: Object.values(signals).reduce((a, b) => a + b, 0),
        criticalCount: criticalUsers.filter((u) => u.riskLevel === "CRITICAL").length,
        highCount: criticalUsers.filter((u) => u.riskLevel === "HIGH").length,
      },
      distribution: riskDistribution.reduce((acc, row) => {
        acc[row.riskLevel] = row.count;
        return acc;
      }, {}),
      averageScore: scores.avgScore?.toFixed(2) || 0,
      scoreRange: {
        min: scores.minScore || 0,
        max: scores.maxScore || 0,
      },
      riskSignals: signals,
      criticalUsers,
      last30DaysTrend: riskTrend,
    };
  } catch (error) {
    throw new Error(`Failed to fetch risk overview: ${error.message}`);
  }
}

/**
 * Get financial audit overview
 * @returns {object} Audit aggregated data
 */
function getAuditOverview() {
  try {
    // Get transaction type breakdown
    const txTypeStmt = db.prepare(`
      SELECT transactionType, COUNT(*) as count, SUM(amount) as total
      FROM financial_audit_logs
      GROUP BY transactionType
      ORDER BY total DESC
    `);
    const transactionTypes = txTypeStmt.all();

    // Get action breakdown
    const actionStmt = db.prepare(`
      SELECT action, COUNT(*) as count
      FROM financial_audit_logs
      GROUP BY action
      ORDER BY count DESC
    `);
    const actions = actionStmt.all();

    // Get status breakdown
    const statusStmt = db.prepare(`
      SELECT status, COUNT(*) as count, SUM(amount) as total
      FROM financial_audit_logs
      GROUP BY status
    `);
    const statuses = statusStmt.all();

    // Total audit entries
    const totalStmt = db.prepare(`
      SELECT
        COUNT(*) as totalEntries,
        SUM(amount) as totalAmount,
        COUNT(DISTINCT userId) as uniqueUsers,
        COUNT(DISTINCT contractId) as uniqueContracts
      FROM financial_audit_logs
    `);
    const totals = totalStmt.get();

    // Suspicious activities (failed transactions, etc)
    const suspiciousStmt = db.prepare(`
      SELECT id, userId, contractId, transactionType, action, amount, status, createdAt
      FROM financial_audit_logs
      WHERE status = 'FAILED' OR status = 'PENDING'
      ORDER BY createdAt DESC
      LIMIT 15
    `);
    const suspiciousActivities = suspiciousStmt.all();

    // Daily audit trend
    const trendStmt = db.prepare(`
      SELECT DATE(createdAt) as date, COUNT(*) as entries, SUM(amount) as total
      FROM financial_audit_logs
      WHERE createdAt >= datetime('now', '-30 days')
      GROUP BY DATE(createdAt)
      ORDER BY date DESC
    `);
    const auditTrend = trendStmt.all();

    // Top users by transaction volume
    const topUsersStmt = db.prepare(`
      SELECT userId, COUNT(*) as txCount, SUM(amount) as totalAmount
      FROM financial_audit_logs
      GROUP BY userId
      ORDER BY totalAmount DESC
      LIMIT 10
    `);
    const topUsers = topUsersStmt.all();

    return {
      timestamp: new Date().toISOString(),
      summary: {
        totalEntries: totals.totalEntries,
        totalAmount: totals.totalAmount || 0,
        uniqueUsers: totals.uniqueUsers,
        uniqueContracts: totals.uniqueContracts,
      },
      transactionTypes: transactionTypes.map((t) => ({
        type: t.transactionType,
        count: t.count,
        total: t.total || 0,
      })),
      actions: actions.map((a) => ({ action: a.action, count: a.count })),
      statusBreakdown: statuses.reduce((acc, row) => {
        acc[row.status] = { count: row.count, total: row.total || 0 };
        return acc;
      }, {}),
      suspiciousActivities,
      last30DaysTrend: auditTrend,
      topUsers,
    };
  } catch (error) {
    throw new Error(`Failed to fetch audit overview: ${error.message}`);
  }
}

/**
 * Get invoice overview (from Step 5)
 * @returns {object} Invoice aggregated data
 */
function getInvoiceOverview() {
  try {
    // Get invoice stats by status
    const statusStmt = db.prepare(`
      SELECT status, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      GROUP BY status
    `);
    const statusBreakdown = statusStmt.all();

    // Total invoices
    const totalStmt = db.prepare(`
      SELECT
        COUNT(*) as totalInvoices,
        SUM(amount) as totalAmount,
        COUNT(DISTINCT contractId) as totalContracts,
        COUNT(DISTINCT payerId) as totalPayers
      FROM invoices
    `);
    const totals = totalStmt.get();

    // Currency breakdown
    const currencyStmt = db.prepare(`
      SELECT currency, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      GROUP BY currency
    `);
    const currencies = currencyStmt.all();

    // Overdue invoices
    const overdueStmt = db.prepare(`
      SELECT id, contractId, payerId, payeeId, amount, currency, createdAt
      FROM invoices
      WHERE status = 'OVERDUE'
      ORDER BY createdAt ASC
      LIMIT 10
    `);
    const overdueInvoices = overdueStmt.all();

    // Daily invoice trend
    const trendStmt = db.prepare(`
      SELECT DATE(createdAt) as date, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      WHERE createdAt >= datetime('now', '-30 days')
      GROUP BY DATE(createdAt)
      ORDER BY date DESC
    `);
    const invoiceTrend = trendStmt.all();

    // Top invoices
    const topStmt = db.prepare(`
      SELECT id, contractId, amount, currency, status, createdAt
      FROM invoices
      ORDER BY amount DESC
      LIMIT 10
    `);
    const topInvoices = topStmt.all();

    return {
      timestamp: new Date().toISOString(),
      summary: {
        totalInvoices: totals.totalInvoices,
        totalAmount: totals.totalAmount || 0,
        totalContracts: totals.totalContracts,
        totalPayers: totals.totalPayers,
      },
      statusBreakdown: statusBreakdown.reduce((acc, row) => {
        acc[row.status] = { count: row.count, total: row.total || 0 };
        return acc;
      }, {}),
      currencyBreakdown: currencies.map((c) => ({
        currency: c.currency,
        count: c.count,
        total: c.total || 0,
      })),
      overdueInvoices,
      last30DaysTrend: invoiceTrend,
      topInvoices,
    };
  } catch (error) {
    throw new Error(`Failed to fetch invoice overview: ${error.message}`);
  }
}

/**
 * Get comprehensive compliance dashboard (all systems)
 * @returns {object} Complete compliance overview
 */
function getComplianceDashboard() {
  try {
    const kycOverview = getKYCOverview();
    const riskOverview = getRiskOverview();
    const auditOverview = getAuditOverview();
    const invoiceOverview = getInvoiceOverview();

    return {
      timestamp: new Date().toISOString(),
      kyc: kycOverview,
      risk: riskOverview,
      audit: auditOverview,
      invoices: invoiceOverview,
      summary: {
        systemHealth: calculateSystemHealth(
          kycOverview,
          riskOverview,
          auditOverview
        ),
        alertCount: calculateAlerts(kycOverview, riskOverview, auditOverview),
      },
    };
  } catch (error) {
    throw new Error(`Failed to fetch compliance dashboard: ${error.message}`);
  }
}

/**
 * Calculate system health score (0-100)
 */
function calculateSystemHealth(kycOverview, riskOverview, auditOverview) {
  let score = 100;

  // KYC factor
  const kycVerificationPercentage =
    parseFloat(kycOverview.summary.verificationPercentage) || 0;
  if (kycVerificationPercentage < 80) score -= 20;
  else if (kycVerificationPercentage < 95) score -= 10;

  // Risk factor
  const criticalCount = riskOverview.summary.criticalCount || 0;
  const highCount = riskOverview.summary.highCount || 0;
  if (criticalCount > 5) score -= 15;
  else if (criticalCount > 0) score -= 10;
  if (highCount > 20) score -= 10;
  else if (highCount > 10) score -= 5;

  // Audit factor
  const suspiciousCount = auditOverview.suspiciousActivities?.length || 0;
  if (suspiciousCount > 20) score -= 15;
  else if (suspiciousCount > 10) score -= 10;

  return Math.max(0, score);
}

/**
 * Calculate number of alerts/issues
 */
function calculateAlerts(kycOverview, riskOverview, auditOverview) {
  let alertCount = 0;

  // KYC alerts
  alertCount += kycOverview.summary.pendingCount;
  alertCount += kycOverview.recentRejections?.length || 0;

  // Risk alerts
  alertCount += riskOverview.summary.criticalCount;

  // Audit alerts
  alertCount += auditOverview.suspiciousActivities?.length || 0;

  return alertCount;
}

module.exports = {
  getKYCOverview,
  getRiskOverview,
  getAuditOverview,
  getInvoiceOverview,
  getComplianceDashboard,
};
