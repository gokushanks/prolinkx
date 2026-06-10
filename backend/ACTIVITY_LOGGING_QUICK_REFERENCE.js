/**
 * Activity Logging - Quick Reference Guide
 * Phase 13 Step 8
 * 
 * Copy-paste examples for integrating activity logging into your modules
 */

// ============================================================================
// QUICK START: Import the Module
// ============================================================================

const activityLogging = require("./activity-logging");

// ============================================================================
// LOGGING EVENTS - One-Liners
// ============================================================================

// 1. Log KYC Started
activityLogging.logKYCStarted(userId, {
  provider: "IDENFY",
  documentType: "PASSPORT",
  country: "US"
});

// 2. Log KYC Approved
activityLogging.logKYCApproved(userId, {
  verificationLevel: "LEVEL_1",
  approvedBy: adminId
});

// 3. Log Risk Flagged
activityLogging.logRiskFlagged(userId, {
  riskScore: 75,
  riskLevel: "HIGH",
  riskSignals: ["LARGE_TRANSACTION"],
  reason: "Multiple high-value transactions"
});

// 4. Log Invoice Generated
activityLogging.logInvoiceGenerated(invoiceId, {
  contractId: contractId,
  from: producerId,
  to: freelancerId,
  amount: 10000,
  currency: "USD"
});

// 5. Log User Data Deleted
activityLogging.logUserDataDeleted(userId, {
  deletionType: "FULL_GDPR_DELETION",
  dataTypes: ["PROFILE", "MESSAGES", "TRANSACTIONS"],
  reason: "GDPR request",
  gdprRequest: requestId
});

// ============================================================================
// QUERYING LOGS - One-Liners
// ============================================================================

// Get all logs for an entity
const logs = activityLogging.getActivityLogs("KYC", userId);

// Get summary of activities
const summary = activityLogging.getActivitySummary("KYC", userId);

// Get compliance audit trail
const trail = activityLogging.getComplianceAuditTrail({
  startDate: "2024-01-01T00:00:00Z",
  endDate: "2024-01-31T23:59:59Z"
});

// Get compliance statistics
const stats = activityLogging.getComplianceEventStats({
  startDate: "2024-01-01T00:00:00Z",
  endDate: "2024-01-31T23:59:59Z"
});

// Export as CSV
const csv = activityLogging.exportActivityLogsAsCSV({
  startDate: "2024-01-01T00:00:00Z"
});

// ============================================================================
// INTEGRATION EXAMPLE: KYC Module
// ============================================================================

/*
// In backend/kyc-routes.js

const express = require("express");
const router = express.Router();
const activityLogging = require("./activity-logging");

// Start KYC verification
router.post("/api/kyc/start", auth, async (req, res) => {
  const { userId, provider, documentType, country } = req.body;

  // Start KYC process
  const kycProfile = {
    id: crypto.randomUUID(),
    userId,
    status: "PENDING",
    provider,
    documentType
  };

  // Log the event
  activityLogging.logKYCStarted(userId, {
    provider,
    documentType,
    country
  });

  res.json({success: true, kycProfile});
});

// Approve KYC
router.post("/api/kyc/approve", auth, adminOnly, async (req, res) => {
  const { userId, verificationId } = req.body;

  // Update KYC status
  const approvedProfile = updateKYCProfile(userId, {
    status: "APPROVED",
    verificationId
  });

  // Log the approval
  activityLogging.logKYCApproved(userId, {
    verificationLevel: "LEVEL_1",
    verificationId,
    approvedBy: req.user.id
  });

  res.json({success: true, approvedProfile});
});
*/

// ============================================================================
// INTEGRATION EXAMPLE: Risk Scoring Module
// ============================================================================

/*
// In backend/risk-scoring.js

const activityLogging = require("./activity-logging");

async function scoreUserRisk(userId, transactionAmount) {
  // Calculate risk score based on various factors
  let riskScore = 0;
  const riskSignals = [];

  if (transactionAmount > 100000) {
    riskScore += 30;
    riskSignals.push("LARGE_TRANSACTION");
  }

  if (isUnusualPattern(userId)) {
    riskScore += 25;
    riskSignals.push("UNUSUAL_PATTERN");
  }

  if (isPEP(userId)) {
    riskScore += 45;
    riskSignals.push("PEP_MATCH");
  }

  // Flag if risk is high
  if (riskScore >= 70) {
    activityLogging.logRiskFlagged(userId, {
      riskScore,
      riskLevel: riskScore >= 85 ? "CRITICAL" : "HIGH",
      riskSignals,
      reason: "Automated risk detection system",
      flaggedBy: "AUTOMATED"
    });

    // Send compliance alert
    await sendComplianceAlert(userId, riskScore);
  }

  return riskScore;
}
*/

// ============================================================================
// INTEGRATION EXAMPLE: Invoicing Module
// ============================================================================

/*
// In backend/invoicing.js

const activityLogging = require("./activity-logging");

async function generateInvoice(contractId, details) {
  const invoiceId = crypto.randomUUID();

  const invoice = {
    id: invoiceId,
    contractId,
    from: details.from,
    to: details.to,
    amount: details.amount,
    currency: details.currency || "USD",
    status: "DRAFT",
    createdAt: new Date().toISOString()
  };

  // Save invoice to database
  saveInvoice(invoice);

  // Log the invoice generation
  activityLogging.logInvoiceGenerated(invoiceId, {
    contractId,
    from: details.from,
    to: details.to,
    amount: details.amount,
    currency: invoice.currency,
    status: "DRAFT",
    generatedBy: details.userId || "SYSTEM"
  });

  return invoice;
}
*/

// ============================================================================
// INTEGRATION EXAMPLE: GDPR Module
// ============================================================================

/*
// In backend/gdpr.js

const activityLogging = require("./activity-logging");

async function processGDPRDeletion(userId, requestId) {
  console.log(`Processing GDPR deletion for user ${userId}`);

  const dataTypesDeleted = [];

  // Delete user profile
  if (await deleteUserProfile(userId)) {
    dataTypesDeleted.push("PROFILE");
  }

  // Delete messages
  if (await deleteUserMessages(userId)) {
    dataTypesDeleted.push("MESSAGES");
  }

  // Delete transactions
  if (await deleteUserTransactions(userId)) {
    dataTypesDeleted.push("TRANSACTIONS");
  }

  // Delete KYC data
  if (await deleteUserKYC(userId)) {
    dataTypesDeleted.push("KYC_DATA");
  }

  // Delete invoices
  if (await deleteUserInvoices(userId)) {
    dataTypesDeleted.push("INVOICES");
  }

  // Log the deletion (THIS SHOULD NOT BE DELETED)
  activityLogging.logUserDataDeleted(userId, {
    deletionType: "FULL_GDPR_DELETION",
    dataTypes: dataTypesDeleted,
    reason: "User GDPR deletion request",
    deletedBy: "GDPR_PROCESS",
    gdprRequest: requestId
  });

  return {
    success: true,
    deletedData: dataTypesDeleted,
    requestId
  };
}
*/

// ============================================================================
// COMPLIANCE DASHBOARD INTEGRATION
// ============================================================================

/*
// In backend/compliance-dashboard.js

const activityLogging = require("./activity-logging");

function getComplianceOverview() {
  const trail = activityLogging.getComplianceAuditTrail({
    limit: 100
  });

  const stats = activityLogging.getComplianceEventStats();

  return {
    timestamp: new Date().toISOString(),
    recentEvents: trail,
    statistics: stats,
    actionCounts: stats.byAction
  };
}
*/

// ============================================================================
// ADMIN ENDPOINTS
// ============================================================================

/*
// In server.js or routes initialization

const activityLoggingRoutes = require("./activity-logging-routes");
app.use(activityLoggingRoutes);

// Available endpoints:
// GET  /api/activity-logs/:entityType/:entityId     - Get entity logs
// GET  /api/compliance/audit-trail                   - Admin: Audit trail
// GET  /api/compliance/event-stats                   - Admin: Statistics
// GET  /api/compliance/logs                          - Admin: All logs
// GET  /api/compliance/logs/export                   - Admin: CSV export
// POST /api/compliance/logs/purge                    - Admin: Delete old logs
// GET  /api/compliance/logs/summary/:entityType/:entityId - Get summary
*/

// ============================================================================
// FRONTEND USAGE: Fetch Activity Logs
// ============================================================================

/*
// In frontend JavaScript

// Get activity logs for a user
async function getUserActivityLogs(userId) {
  const response = await fetch(
    `/api/activity-logs/USER/${userId}?limit=50`
  );
  const data = await response.json();
  return data.data.logs;
}

// Get compliance audit trail (admin)
async function getComplianceTrail(startDate, endDate) {
  const response = await fetch(
    `/api/compliance/audit-trail?` +
    `startDate=${startDate}&endDate=${endDate}`
  );
  const data = await response.json();
  return data.data.auditTrail;
}

// Export compliance logs as CSV
async function exportLogs() {
  window.location.href = 
    `/api/compliance/logs/export?` +
    `startDate=2024-01-01T00:00:00Z&` +
    `endDate=2024-12-31T23:59:59Z`;
}
*/

// ============================================================================
// COMMON PATTERNS
// ============================================================================

// Pattern 1: Log before operation (to ensure logging even if operation fails)
/*
function updateUserKYC(userId, profileData) {
  activityLogging.logKYCStarted(userId, profileData);
  
  try {
    const result = processKYCUpdate(profileData);
    return result;
  } catch (error) {
    // Logging already happened
    throw error;
  }
}
*/

// Pattern 2: Log after successful operation (recommended)
/*
async function approveUserKYC(userId, verificationId, adminId) {
  try {
    const result = await updateUserKYCStatus(userId, "APPROVED");
    
    // Log only after success
    activityLogging.logKYCApproved(userId, {
      verificationId,
      approvedBy: adminId
    });
    
    return {success: true, result};
  } catch (error) {
    // Event not logged if operation fails
    throw error;
  }
}
*/

// Pattern 3: Log with error context
/*
async function flagUserForRisk(userId, analysis) {
  const riskLog = activityLogging.logRiskFlagged(userId, {
    riskScore: analysis.score,
    riskLevel: analysis.level,
    riskSignals: analysis.signals,
    reason: `Detected: ${analysis.signals.join(", ")}`,
    flaggedBy: "AUTOMATED"
  });

  // Send alert with log reference
  await sendComplianceAlert({
    userId,
    logId: riskLog.id,
    riskScore: analysis.score
  });
}
*/

// ============================================================================
// TROUBLESHOOTING
// ============================================================================

// Q: My logs aren't showing up
// A: Check that:
//    1. You're calling logXXX() functions
//    2. The activity_logs table exists in database
//    3. No errors in function response
//    4. You're queryingcorrect entityType/entityId

// Q: How do I retrieve logs?
// A: Use getActivityLogs() or getComplianceAuditTrail()
//    const logs = activityLogging.getActivityLogs("KYC", userId);

// Q: Can I modify activity logs?
// A: No. Activity logs are append-only for audit compliance.
//    Only purgeOldActivityLogs() can delete old logs per policy.

// Q: What's the difference between KYCStarted and KYCApproved?
// A: KYCStarted = User initiated verification
//    KYCApproved = Verification passed/approved by system

// Q: How do I export logs?
// A: Use exportActivityLogsAsCSV() or /api/compliance/logs/export endpoint

// ============================================================================
// METADATA FIELD REFERENCE
// ============================================================================

/*
KYCStarted:
  - eventType: "KYC_VERIFICATION_INITIATED"
  - userId, provider, documentType, country

KYCApproved:
  - eventType: "KYC_VERIFICATION_APPROVED"
  - userId, verificationLevel, verificationId, approvedBy, verifiedAt

RiskFlagged:
  - eventType: "USER_RISK_FLAG_RAISED"
  - userId, riskScore, riskLevel, riskSignals[], reason, flaggedBy, flaggedAt

InvoiceGenerated:
  - eventType: "INVOICE_GENERATED"
  - invoiceId, contractId, from, to, amount, currency, status, generatedBy, generatedAt

UserDataDeleted:
  - eventType: "USER_DATA_DELETED"
  - userId, deletionType, dataTypes[], reason, deletedBy, deletedAt, gdprRequest, irreversible
*/

// ============================================================================
// BEST PRACTICES CHECKLIST
// ============================================================================

/*
✅ Always use logXXX() functions, not raw database inserts
✅ Include complete metadata with every log
✅ Use consistent action names (KYCStarted, not kyc_started)
✅ Include who triggered the action (userId, adminId)
✅ Include timestamps from the event, if available
✅ Log AFTER successful operations (for critical updates)
✅ Log BEFORE for operations that might fail (for safety)
✅ Never delete activity logs except via purgeOldActivityLogs()
✅ Use admin-only middleware for log retrieval endpoints
✅ Export logs regularly for compliance reporting
✅ Review log retention policies with legal team
✅ Test logging integration thoroughly before production
*/

// ============================================================================

module.exports = {};
