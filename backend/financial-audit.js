/**
 * Financial Audit Logger
 * 
 * Tracks all financial transactions for compliance and audit purposes
 * Logs: deposits, refunds, payouts, disputes
 * Hooks: payment success, payout, refund, admin override
 */

const db = require('./db');
const crypto = require('crypto');

/**
 * Log a financial transaction for audit purposes
 * 
 * transactionType: DEPOSIT, REFUND, PAYOUT, DISPUTE, ADJUSTMENT
 * action: INITIATED, SUCCESS, FAILED, REVERSED, DISPUTED
 */
function logFinancialTransaction(data) {
  const {
    contractId,
    transactionType,
    amount,
    currency = 'USD',
    userId,
    adminId = null,
    action,
    sourceSystem,
    stripePaymentIntentId,
    txHash,
    status = 'PENDING',
    reason,
    metadata = {},
    ipAddress,
    userAgent
  } = data;
  
  if (!userId || !transactionType || amount === undefined) {
    throw new Error('Missing required financial audit log fields: userId, transactionType, amount');
  }
  
  if (!action) {
    throw new Error('Missing required field: action');
  }
  
  const id = `audit_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  
  db.prepare(`
    INSERT INTO financial_audit_logs (
      id, contractId, transactionType, amount, currency, userId, adminId, action,
      sourceSystem, stripePaymentIntentId, txHash, status, reason, metadata,
      ipAddress, userAgent, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, contractId, transactionType, amount, currency, userId, adminId, action,
    sourceSystem, stripePaymentIntentId, txHash, status, reason, JSON.stringify(metadata),
    ipAddress, userAgent, now
  );
  
  return { id, createdAt: now };
}

/**
 * Hook: Log payment success (deposit)
 */
function logPaymentSuccess(paymentData) {
  const {
    contractId,
    amount,
    currency,
    userId,
    stripePaymentIntentId,
    metadata = {},
    ipAddress,
    userAgent
  } = paymentData;
  
  return logFinancialTransaction({
    contractId,
    transactionType: 'DEPOSIT',
    amount,
    currency,
    userId,
    action: 'SUCCESS',
    sourceSystem: 'STRIPE',
    stripePaymentIntentId,
    status: 'COMPLETED',
    metadata: { ...metadata, paymentMethod: 'CARD', timestamp: new Date().toISOString() },
    ipAddress,
    userAgent,
    reason: 'Customer payment for contract'
  });
}

/**
 * Hook: Log payout completion
 */
function logPayoutSuccess(payoutData) {
  const {
    contractId,
    amount,
    currency,
    userId,
    txHash,
    metadata = {},
    ipAddress,
    userAgent
  } = payoutData;
  
  return logFinancialTransaction({
    contractId,
    transactionType: 'PAYOUT',
    amount,
    currency,
    userId,
    action: 'SUCCESS',
    sourceSystem: 'BANK_TRANSFER',
    txHash,
    status: 'COMPLETED',
    metadata: { ...metadata, payoutMethod: 'BANK_TRANSFER', timestamp: new Date().toISOString() },
    ipAddress,
    userAgent,
    reason: 'Freelancer payout for completed work'
  });
}

/**
 * Hook: Log refund
 */
function logRefund(refundData) {
  const {
    contractId,
    amount,
    currency,
    userId,
    adminId = null,
    stripePaymentIntentId,
    metadata = {},
    ipAddress,
    userAgent
  } = refundData;
  
  return logFinancialTransaction({
    contractId,
    transactionType: 'REFUND',
    amount,
    currency,
    userId,
    adminId,
    action: 'SUCCESS',
    sourceSystem: 'STRIPE',
    stripePaymentIntentId,
    status: 'COMPLETED',
    metadata: { ...metadata, refundReason: metadata.reason || 'Unknown', timestamp: new Date().toISOString() },
    ipAddress,
    userAgent,
    reason: metadata.reason || 'Customer refund processed'
  });
}

/**
 * Hook: Log dispute resolution
 */
function logDisputeResolution(disputeData) {
  const {
    contractId,
    amount,
    currency,
    userId,
    adminId,
    resolution,
    reason,
    metadata = {},
    ipAddress,
    userAgent
  } = disputeData;
  
  return logFinancialTransaction({
    contractId,
    transactionType: 'DISPUTE',
    amount,
    currency,
    userId,
    adminId,
    action: 'RESOLVED',
    sourceSystem: 'DISPUTE_SYSTEM',
    status: 'COMPLETED',
    metadata: { ...metadata, resolution, timestamp: new Date().toISOString() },
    ipAddress,
    userAgent,
    reason: reason || `Dispute resolved with decision: ${resolution}`
  });
}

/**
 * Hook: Log admin override/adjustment
 */
function logAdminOverride(overrideData) {
  const {
    contractId,
    amount,
    currency,
    userId,
    adminId,
    overrideType,
    reason,
    metadata = {},
    ipAddress,
    userAgent
  } = overrideData;
  
  return logFinancialTransaction({
    contractId,
    transactionType: 'ADJUSTMENT',
    amount,
    currency,
    userId,
    adminId,
    action: 'APPLIED',
    sourceSystem: 'ADMIN_PANEL',
    status: 'COMPLETED',
    metadata: { ...metadata, overrideType, approvedBy: adminId, timestamp: new Date().toISOString() },
    ipAddress,
    userAgent,
    reason: reason || `Admin override: ${overrideType}`
  });
}

/**
 * Get audit logs for a specific contract
 */
function getAuditLogsByContract(contractId, options = {}) {
  const { limit = 100, offset = 0 } = options;
  
  const logs = db.prepare(`
    SELECT * FROM financial_audit_logs
    WHERE contractId = ?
    ORDER BY createdAt DESC
    LIMIT ? OFFSET ?
  `).all(contractId, limit, offset);
  
  const countResult = db.prepare(`
    SELECT COUNT(*) as count FROM financial_audit_logs WHERE contractId = ?
  `).get(contractId);
  
  return {
    logs: logs.map(log => ({
      ...log,
      metadata: JSON.parse(log.metadata || '{}')
    })),
    total: countResult.count,
    limit,
    offset
  };
}

/**
 * Get audit logs for a specific user
 */
function getAuditLogsByUser(userId, options = {}) {
  const { limit = 100, offset = 0, transactionType = null } = options;
  
  let query = 'SELECT * FROM financial_audit_logs WHERE userId = ?';
  const params = [userId];
  
  if (transactionType) {
    query += ' AND transactionType = ?';
    params.push(transactionType);
  }
  
  query += ' ORDER BY createdAt DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);
  
  const logs = db.prepare(query).all(...params);
  
  let countQuery = 'SELECT COUNT(*) as count FROM financial_audit_logs WHERE userId = ?';
  const countParams = [userId];
  
  if (transactionType) {
    countQuery += ' AND transactionType = ?';
    countParams.push(transactionType);
  }
  
  const countResult = db.prepare(countQuery).get(...countParams);
  
  return {
    logs: logs.map(log => ({
      ...log,
      metadata: JSON.parse(log.metadata || '{}')
    })),
    total: countResult.count,
    limit,
    offset
  };
}

/**
 * Get all audit logs with filters (admin only)
 */
function getAuditLogs(options = {}) {
  const {
    limit = 100,
    offset = 0,
    transactionType = null,
    userId = null,
    action = null,
    dateFrom = null,
    dateTo = null,
    orderBy = 'createdAt DESC'
  } = options;
  
  let query = 'SELECT * FROM financial_audit_logs WHERE 1=1';
  const params = [];
  
  if (transactionType) {
    query += ' AND transactionType = ?';
    params.push(transactionType);
  }
  if (userId) {
    query += ' AND userId = ?';
    params.push(userId);
  }
  if (action) {
    query += ' AND action = ?';
    params.push(action);
  }
  if (dateFrom) {
    query += ' AND createdAt >= ?';
    params.push(dateFrom);
  }
  if (dateTo) {
    query += ' AND createdAt <= ?';
    params.push(dateTo);
  }
  
  query += ` ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  
  const logs = db.prepare(query).all(...params);
  
  // Get count
  let countQuery = 'SELECT COUNT(*) as count FROM financial_audit_logs WHERE 1=1';
  const countParams = [];
  
  if (transactionType) {
    countQuery += ' AND transactionType = ?';
    countParams.push(transactionType);
  }
  if (userId) {
    countQuery += ' AND userId = ?';
    countParams.push(userId);
  }
  if (action) {
    countQuery += ' AND action = ?';
    countParams.push(action);
  }
  if (dateFrom) {
    countQuery += ' AND createdAt >= ?';
    countParams.push(dateFrom);
  }
  if (dateTo) {
    countQuery += ' AND createdAt <= ?';
    countParams.push(dateTo);
  }
  
  const countResult = db.prepare(countQuery).get(...countParams);
  
  return {
    logs: logs.map(log => ({
      ...log,
      metadata: JSON.parse(log.metadata || '{}')
    })),
    total: countResult.count,
    limit,
    offset
  };
}

/**
 * Get financial statistics for dashboard
 */
function getFinancialStatistics(options = {}) {
  const { dateFrom = null, dateTo = null } = options;
  
  let dateFilter = '';
  const params = [];
  
  if (dateFrom) {
    dateFilter += ' AND createdAt >= ?';
    params.push(dateFrom);
  }
  if (dateTo) {
    dateFilter += ' AND createdAt <= ?';
    params.push(dateTo);
  }
  
  // Total by transaction type
  const byType = db.prepare(`
    SELECT transactionType, COUNT(*) as count, SUM(amount) as total
    FROM financial_audit_logs
    WHERE 1=1 ${dateFilter}
    GROUP BY transactionType
  `).all(...params);
  
  // Total deposits, payouts, refunds
  const totals = db.prepare(`
    SELECT 
      transactionType,
      SUM(amount) as total,
      COUNT(*) as count
    FROM financial_audit_logs
    WHERE 1=1 ${dateFilter}
    GROUP BY transactionType
  `).all(...params);
  
  // Failed transactions
  const failed = db.prepare(`
    SELECT COUNT(*) as count, SUM(amount) as total
    FROM financial_audit_logs
    WHERE status = 'FAILED' ${dateFilter}
  `).all(...params);
  
  // Today's activity
  const today = new Date().toISOString().split('T')[0];
  const todayActivity = db.prepare(`
    SELECT 
      transactionType,
      COUNT(*) as count,
      SUM(amount) as total
    FROM financial_audit_logs
    WHERE DATE(createdAt) = ?
    GROUP BY transactionType
  `).all(today);
  
  return {
    byType: byType.reduce((acc, row) => {
      acc[row.transactionType] = { count: row.count, total: row.total };
      return acc;
    }, {}),
    totals: totals.reduce((acc, row) => {
      acc[row.transactionType] = { count: row.count, total: row.total };
      return acc;
    }, {}),
    failedTransactions: failed[0] || { count: 0, total: 0 },
    todayActivity: todayActivity.reduce((acc, row) => {
      acc[row.transactionType] = { count: row.count, total: row.total };
      return acc;
    }, {})
  };
}

/**
 * Verify transaction consistency
 * Checks that all escrow_transactions have corresponding audit logs
 */
function verifyAuditConsistency() {
  const missingAudits = db.prepare(`
    SELECT et.id, et.contractId, et.type, et.amount
    FROM escrow_transactions et
    WHERE NOT EXISTS (
      SELECT 1 FROM financial_audit_logs
      WHERE (stripePaymentIntentId = et.stripePaymentIntentId
        OR txHash = et.txHash)
        AND et.id IS NOT NULL
    )
  `).all();
  
  return {
    consistent: missingAudits.length === 0,
    missingAuditsCount: missingAudits.length,
    missingAudits
  };
}

module.exports = {
  logFinancialTransaction,
  logPaymentSuccess,
  logPayoutSuccess,
  logRefund,
  logDisputeResolution,
  logAdminOverride,
  getAuditLogsByContract,
  getAuditLogsByUser,
  getAuditLogs,
  getFinancialStatistics,
  verifyAuditConsistency
};
