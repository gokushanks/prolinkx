/**
 * Activity Logging Module - Phase 13 Step 8
 * Compliance Event Tracking
 *
 * Logs all compliance events:
 * - KYCStarted
 * - KYCApproved
 * - RiskFlagged
 * - InvoiceGenerated
 * - UserDataDeleted
 */

const db = require("./db");
const crypto = require("crypto");

/**
 * Log an activity event to the activity_logs table
 * @param {string} entityType - Type of entity (USER, KYC, INVOICE, RISK, etc.)
 * @param {string} entityId - ID of the entity
 * @param {string} action - Action performed (KYCStarted, KYCApproved, etc.)
 * @param {object} metadata - Additional metadata about the event
 * @returns {object} Activity log entry
 */
function logActivity(entityType, entityId, action, metadata = {}) {
  if (!entityType || !entityId || !action) {
    throw new Error(
      "entityType, entityId, and action are required for logging"
    );
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO activity_logs (id, entityType, entityId, action, metadata, createdAt)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  stmt.run(id, entityType, entityId, action, JSON.stringify(metadata), createdAt);

  return {
    id,
    entityType,
    entityId,
    action,
    metadata,
    createdAt,
  };
}

/**
 * Log KYC Verification Started
 * @param {string} userId - User ID starting KYC
 * @param {object} details - Additional details
 * @returns {object} Activity log entry
 */
function logKYCStarted(userId, details = {}) {
  const metadata = {
    eventType: "KYC_VERIFICATION_INITIATED",
    userId,
    provider: details.provider || "UNKNOWN",
    documentType: details.documentType || null,
    country: details.country || null,
    ...details,
  };

  return logActivity("KYC", userId, "KYCStarted", metadata);
}

/**
 * Log KYC Approval
 * @param {string} userId - User ID with approved KYC
 * @param {object} details - Verification details
 * @returns {object} Activity log entry
 */
function logKYCApproved(userId, details = {}) {
  const metadata = {
    eventType: "KYC_VERIFICATION_APPROVED",
    userId,
    verificationLevel: details.verificationLevel || "LEVEL_1",
    verificationId: details.verificationId || null,
    verifiedAt: new Date().toISOString(),
    approvedBy: details.approvedBy || "AUTOMATED",
    ...details,
  };

  return logActivity("KYC", userId, "KYCApproved", metadata);
}

/**
 * Log Risk Flag Event
 * @param {string} userId - User ID flagged for risk
 * @param {object} details - Risk details
 * @returns {object} Activity log entry
 */
function logRiskFlagged(userId, details = {}) {
  const metadata = {
    eventType: "USER_RISK_FLAG_RAISED",
    userId,
    riskScore: details.riskScore || 0,
    riskLevel: details.riskLevel || "MEDIUM",
    riskSignals: details.riskSignals || [],
    reason: details.reason || null,
    flaggedBy: details.flaggedBy || "AUTOMATED",
    flaggedAt: new Date().toISOString(),
    ...details,
  };

  return logActivity("RISK", userId, "RiskFlagged", metadata);
}

/**
 * Log Invoice Generation Event
 * @param {string} invoiceId - Invoice ID generated
 * @param {object} details - Invoice details
 * @returns {object} Activity log entry
 */
function logInvoiceGenerated(invoiceId, details = {}) {
  const metadata = {
    eventType: "INVOICE_GENERATED",
    invoiceId,
    contractId: details.contractId || null,
    from: details.from || null,
    to: details.to || null,
    amount: details.amount || 0,
    currency: details.currency || "USD",
    status: details.status || "DRAFT",
    generatedBy: details.generatedBy || "SYSTEM",
    generatedAt: new Date().toISOString(),
    ...details,
  };

  return logActivity("INVOICE", invoiceId, "InvoiceGenerated", metadata);
}

/**
 * Log User Data Deletion Event
 * @param {string} userId - User ID whose data was deleted
 * @param {object} details - Deletion details
 * @returns {object} Activity log entry
 */
function logUserDataDeleted(userId, details = {}) {
  const metadata = {
    eventType: "USER_DATA_DELETED",
    userId,
    deletionType: details.deletionType || "FULL_GDPR_DELETION",
    dataTypes: details.dataTypes || [],
    reason: details.reason || null,
    deletedBy: details.deletedBy || "UNKNOWN",
    deletedAt: new Date().toISOString(),
    gdprRequest: details.gdprRequest || null,
    irreversible: true,
    ...details,
  };

  return logActivity("USER", userId, "UserDataDeleted", metadata);
}

/**
 * Retrieve activity logs for an entity
 * @param {string} entityType - Type of entity
 * @param {string} entityId - Entity ID
 * @param {object} options - Query options
 * @returns {array} Activity logs
 */
function getActivityLogs(entityType, entityId, options = {}) {
  const limit = options.limit || 100;
  const offset = options.offset || 0;

  const stmt = db.prepare(`
    SELECT id, entityType, entityId, action, metadata, createdAt
    FROM activity_logs
    WHERE entityType = ? AND entityId = ?
    ORDER BY createdAt DESC
    LIMIT ? OFFSET ?
  `);

  const logs = stmt.all(entityType, entityId, limit, offset);

  return logs.map((log) => ({
    ...log,
    metadata: JSON.parse(log.metadata || "{}"),
  }));
}

/**
 * Retrieve all activity logs with filters
 * @param {object} filters - Filter criteria
 * @returns {array} Activity logs
 */
function getAllActivityLogs(filters = {}) {
  let query = "SELECT * FROM activity_logs WHERE 1=1";
  const params = [];

  if (filters.entityType) {
    query += " AND entityType = ?";
    params.push(filters.entityType);
  }

  if (filters.action) {
    query += " AND action = ?";
    params.push(filters.action);
  }

  if (filters.startDate) {
    query += " AND createdAt >= ?";
    params.push(filters.startDate);
  }

  if (filters.endDate) {
    query += " AND createdAt <= ?";
    params.push(filters.endDate);
  }

  query += " ORDER BY createdAt DESC";

  if (filters.limit) {
    query += " LIMIT ?";
    params.push(filters.limit);
  }

  if (filters.offset) {
    query += " OFFSET ?";
    params.push(filters.offset);
  }

  const stmt = db.prepare(query);
  const logs = stmt.all(...params);

  return logs.map((log) => ({
    ...log,
    metadata: JSON.parse(log.metadata || "{}"),
  }));
}

/**
 * Get activity summary for an entity
 * @param {string} entityType - Type of entity
 * @param {string} entityId - Entity ID
 * @returns {object} Activity summary
 */
function getActivitySummary(entityType, entityId) {
  const stmt = db.prepare(`
    SELECT action, COUNT(*) as count
    FROM activity_logs
    WHERE entityType = ? AND entityId = ?
    GROUP BY action
    ORDER BY count DESC
  `);

  const actionCounts = stmt.all(entityType, entityId);

  const totalStmt = db.prepare(`
    SELECT COUNT(*) as total, MAX(createdAt) as lastActivity
    FROM activity_logs
    WHERE entityType = ? AND entityId = ?
  `);

  const totalInfo = totalStmt.get(entityType, entityId);

  return {
    entityType,
    entityId,
    totalActivities: totalInfo.total,
    lastActivity: totalInfo.lastActivity,
    actionBreakdown: actionCounts,
  };
}

/**
 * Get compliance event audit trail for a time period
 * @param {object} options - Filter options
 * @returns {array} Audit trail
 */
function getComplianceAuditTrail(options = {}) {
  const complianceActions = [
    "KYCStarted",
    "KYCApproved",
    "RiskFlagged",
    "InvoiceGenerated",
    "UserDataDeleted",
  ];

  let query = `
    SELECT id, entityType, entityId, action, metadata, createdAt
    FROM activity_logs
    WHERE action IN (${complianceActions.map(() => "?").join(",")})
  `;

  const params = [...complianceActions];

  if (options.startDate) {
    query += " AND createdAt >= ?";
    params.push(options.startDate);
  }

  if (options.endDate) {
    query += " AND createdAt <= ?";
    params.push(options.endDate);
  }

  if (options.entityId) {
    query += " AND entityId = ?";
    params.push(options.entityId);
  }

  query += " ORDER BY createdAt DESC";

  if (options.limit) {
    query += " LIMIT ?";
    params.push(options.limit);
  }

  const stmt = db.prepare(query);
  const logs = stmt.all(...params);

  return logs.map((log) => ({
    ...log,
    metadata: JSON.parse(log.metadata || "{}"),
  }));
}

/**
 * Export activity logs as CSV for compliance reporting
 * @param {object} options - Export options
 * @returns {string} CSV data
 */
function exportActivityLogsAsCSV(options = {}) {
  const logs = getComplianceAuditTrail(options);

  if (logs.length === 0) {
    return "id,entityType,entityId,action,createdAt\n";
  }

  const headers = [
    "id",
    "entityType",
    "entityId",
    "action",
    "metadata",
    "createdAt",
  ];
  const csvHeader = headers.join(",") + "\n";

  const csvRows = logs
    .map((log) => {
      const metadata = JSON.stringify(log.metadata).replace(/"/g, '""');
      return [
        log.id,
        log.entityType,
        log.entityId,
        log.action,
        `"${metadata}"`,
        log.createdAt,
      ].join(",");
    })
    .join("\n");

  return csvHeader + csvRows;
}

/**
 * Get compliance event statistics
 * @param {object} options - Filter options
 * @returns {object} Statistics
 */
function getComplianceEventStats(options = {}) {
  const complianceActions = [
    "KYCStarted",
    "KYCApproved",
    "RiskFlagged",
    "InvoiceGenerated",
    "UserDataDeleted",
  ];

  let query = `
    SELECT action, COUNT(*) as count
    FROM activity_logs
    WHERE action IN (${complianceActions.map(() => "?").join(",")})
  `;

  const params = [...complianceActions];

  if (options.startDate) {
    query += " AND createdAt >= ?";
    params.push(options.startDate);
  }

  if (options.endDate) {
    query += " AND createdAt <= ?";
    params.push(options.endDate);
  }

  query += " GROUP BY action ORDER BY count DESC";

  const stmt = db.prepare(query);
  const stats = stmt.all(...params);

  const total = stats.reduce((sum, stat) => sum + stat.count, 0);

  return {
    total,
    byAction: stats,
    period: {
      startDate: options.startDate || "N/A",
      endDate: options.endDate || "N/A",
    },
  };
}

/**
 * Clean up old activity logs (for GDPR/data retention)
 * @param {string} beforeDate - ISO date string
 * @returns {number} Number of deleted logs
 */
function purgeOldActivityLogs(beforeDate) {
  const stmt = db.prepare(`
    DELETE FROM activity_logs
    WHERE createdAt < ?
  `);

  const result = stmt.run(beforeDate);

  return result.changes;
}

module.exports = {
  logActivity,
  logKYCStarted,
  logKYCApproved,
  logRiskFlagged,
  logInvoiceGenerated,
  logUserDataDeleted,
  getActivityLogs,
  getAllActivityLogs,
  getActivitySummary,
  getComplianceAuditTrail,
  exportActivityLogsAsCSV,
  getComplianceEventStats,
  purgeOldActivityLogs,
};
