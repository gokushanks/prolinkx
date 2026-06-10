/**
 * Risk Scoring System for Financial Compliance
 * 
 * Calculates user risk scores based on transaction patterns and behavior
 * Tracks risk signals: large transactions, disputes, new account payouts, rapid withdrawals
 */

const db = require('./db');
const crypto = require('crypto');

// Risk scoring weights and thresholds
const RISK_CONFIG = {
  BASE_SCORE: 25,
  LARGE_TRANSACTION_THRESHOLD: 50000, // $50k USD
  LARGE_TRANSACTION_WEIGHT: 15,
  DISPUTE_FREQUENCY_WEIGHT: 20,
  NEW_ACCOUNT_PAYOUT_WEIGHT: 25,
  NEW_ACCOUNT_THRESHOLD_DAYS: 30,
  RAPID_WITHDRAWAL_WEIGHT: 18,
  RAPID_WITHDRAWAL_THRESHOLD: 5, // 5 withdrawals in timeframe
  RAPID_WITHDRAWAL_DAYS: 7,
  
  // Risk level thresholds
  RISK_LEVELS: {
    LOW: { min: 0, max: 30 },
    MEDIUM: { min: 31, max: 60 },
    HIGH: { min: 61, max: 80 },
    CRITICAL: { min: 81, max: 100 }
  }
};

/**
 * Initialize risk profile for new user
 */
function initializeRiskProfile(userId) {
  const now = new Date().toISOString();
  const id = `risk_${crypto.randomBytes(8).toString('hex')}`;
  
  db.prepare(`
    INSERT OR IGNORE INTO risk_scores (
      userId, score, riskLevel, flags, lastScoreUpdate, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, RISK_CONFIG.BASE_SCORE, 'LOW', '[]', now, now, now);
  
  return { userId, score: RISK_CONFIG.BASE_SCORE, riskLevel: 'LOW', flags: [] };
}

/**
 * Calculate risk score for a user
 * 
 * Returns: { score, riskLevel, flags, breakdown }
 */
function calculateRiskScore(userId) {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  
  let score = RISK_CONFIG.BASE_SCORE;
  const flags = [];
  const breakdown = {};
  
  // Signal 1: Large Transactions
  const largeTransactions = db.prepare(`
    SELECT COUNT(*) as count
    FROM financial_audit_logs
    WHERE userId = ? 
      AND transactionType IN ('DEPOSIT', 'PAYOUT')
      AND amount >= ?
      AND createdAt >= ?
  `).get(userId, RISK_CONFIG.LARGE_TRANSACTION_THRESHOLD, thirtyDaysAgo);
  
  if (largeTransactions && largeTransactions.count > 0) {
    const impact = Math.min(largeTransactions.count * RISK_CONFIG.LARGE_TRANSACTION_WEIGHT, 30);
    score += impact;
    breakdown.largeTransactions = {
      count: largeTransactions.count,
      impact: impact
    };
    flags.push({
      type: 'LARGE_TRANSACTION',
      count: largeTransactions.count,
      severity: largeTransactions.count > 3 ? 'HIGH' : 'MEDIUM',
      timestamp: now.toISOString()
    });
  }
  
  // Signal 2: Dispute Frequency
  const disputes = db.prepare(`
    SELECT COUNT(*) as count
    FROM disputes d
    JOIN contracts c ON d.contractId = c.id
    WHERE (c.producerId = ? OR c.freelancerId = ?)
      AND d.createdAt >= ?
  `).get(userId, userId, thirtyDaysAgo);
  
  if (disputes && disputes.count > 0) {
    const disputeRatio = disputes.count / 10; // Normalize by typical contract count
    const impact = Math.min(disputeRatio * RISK_CONFIG.DISPUTE_FREQUENCY_WEIGHT, 30);
    score += impact;
    breakdown.disputeFrequency = {
      count: disputes.count,
      impact: impact
    };
    flags.push({
      type: 'DISPUTE_FREQUENCY',
      count: disputes.count,
      severity: disputes.count > 2 ? 'HIGH' : 'MEDIUM',
      timestamp: now.toISOString()
    });
  }
  
  // Signal 3: New Account with Payouts
  const userCreatedAt = db.prepare(`
    SELECT createdAt FROM users WHERE id = ?
  `).get(userId);
  
  if (userCreatedAt) {
    const accountAgeMs = now.getTime() - new Date(userCreatedAt.createdAt).getTime();
    const accountAgeDays = accountAgeMs / (24 * 60 * 60 * 1000);
    
    if (accountAgeDays < RISK_CONFIG.NEW_ACCOUNT_THRESHOLD_DAYS) {
      const payouts = db.prepare(`
        SELECT COUNT(*) as count
        FROM financial_audit_logs
        WHERE userId = ? 
          AND transactionType = 'PAYOUT'
      `).get(userId);
      
      if (payouts && payouts.count > 0) {
        const impact = RISK_CONFIG.NEW_ACCOUNT_PAYOUT_WEIGHT;
        score += impact;
        breakdown.newAccountPayouts = {
          accountAgeDays: Math.round(accountAgeDays),
          payoutCount: payouts.count,
          impact: impact
        };
        flags.push({
          type: 'NEW_ACCOUNT_PAYOUT',
          accountAgeDays: Math.round(accountAgeDays),
          payoutCount: payouts.count,
          severity: 'HIGH',
          timestamp: now.toISOString()
        });
      }
    }
  }
  
  // Signal 4: Rapid Withdrawals
  const rapidWithdrawals = db.prepare(`
    SELECT COUNT(*) as count
    FROM financial_audit_logs
    WHERE userId = ? 
      AND transactionType = 'PAYOUT'
      AND createdAt >= ?
  `).get(userId, sevenDaysAgo);
  
  if (rapidWithdrawals && rapidWithdrawals.count >= RISK_CONFIG.RAPID_WITHDRAWAL_THRESHOLD) {
    const impact = RISK_CONFIG.RAPID_WITHDRAWAL_WEIGHT;
    score += impact;
    breakdown.rapidWithdrawals = {
      count: rapidWithdrawals.count,
      timeframeDays: 7,
      impact: impact
    };
    flags.push({
      type: 'RAPID_WITHDRAWAL',
      count: rapidWithdrawals.count,
      severity: rapidWithdrawals.count > 7 ? 'CRITICAL' : 'HIGH',
      timestamp: now.toISOString()
    });
  }
  
  // Cap score at 100
  score = Math.min(score, 100);
  
  // Determine risk level
  let riskLevel = 'LOW';
  for (const [level, range] of Object.entries(RISK_CONFIG.RISK_LEVELS)) {
    if (score >= range.min && score <= range.max) {
      riskLevel = level;
      break;
    }
  }
  
  return { score, riskLevel, flags, breakdown };
}

/**
 * Update risk score for a user
 */
function updateRiskScore(userId) {
  const { score, riskLevel, flags } = calculateRiskScore(userId);
  const now = new Date().toISOString();
  const nextReviewDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  
  db.prepare(`
    UPDATE risk_scores
    SET score = ?, riskLevel = ?, flags = ?, lastScoreUpdate = ?, nextReviewDate = ?, updatedAt = ?
    WHERE userId = ?
  `).run(score, riskLevel, JSON.stringify(flags), now, nextReviewDate, now, userId);
  
  return { score, riskLevel, flags };
}

/**
 * Get current risk profile for a user
 */
function getRiskProfile(userId) {
  const profile = db.prepare(`
    SELECT * FROM risk_scores WHERE userId = ?
  `).get(userId);
  
  if (!profile) {
    return initializeRiskProfile(userId);
  }
  
  return {
    userId: profile.userId,
    score: profile.score,
    riskLevel: profile.riskLevel,
    flags: JSON.parse(profile.flags || '[]'),
    largeTransactionCount: profile.largeTransactionCount,
    disputeFrequency: profile.disputeFrequency,
    newAccountPayoutAge: profile.newAccountPayoutAge,
    rapidWithdrawalCount: profile.rapidWithdrawalCount,
    lastScoreUpdate: profile.lastScoreUpdate,
    nextReviewDate: profile.nextReviewDate,
    reviewedBy: profile.reviewedBy,
    reviewNotes: profile.reviewNotes,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt
  };
}

/**
 * Get all users with high-risk scores (for admin dashboard)
 */
function getHighRiskUsers(riskLevel = 'HIGH', limit = 100) {
  const users = db.prepare(`
    SELECT rs.*, u.email, u.name, u.role
    FROM risk_scores rs
    JOIN users u ON rs.userId = u.id
    WHERE rs.riskLevel = ?
    ORDER BY rs.score DESC
    LIMIT ?
  `).all(riskLevel, limit);
  
  return users.map(user => ({
    ...user,
    flags: JSON.parse(user.flags || '[]')
  }));
}

/**
 * Get all users by risk level with pagination
 */
function getUsersByRiskProfile(options = {}) {
  const { riskLevel, limit = 50, offset = 0, orderBy = 'score DESC' } = options;
  
  let query = `
    SELECT rs.*, u.email, u.name, u.role, u.suspended
    FROM risk_scores rs
    JOIN users u ON rs.userId = u.id
  `;
  
  const params = [];
  
  if (riskLevel) {
    query += ` WHERE rs.riskLevel = ?`;
    params.push(riskLevel);
  }
  
  query += ` ORDER BY rs.${orderBy} LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  
  const results = db.prepare(query).all(...params);
  
  // Get total count
  let countQuery = `SELECT COUNT(*) as count FROM risk_scores rs`;
  if (riskLevel) {
    countQuery += ` WHERE rs.riskLevel = ?`;
  }
  
  const countParams = riskLevel ? [riskLevel] : [];
  const countResult = db.prepare(countQuery).get(...countParams);
  
  return {
    users: results.map(user => ({
      ...user,
      flags: JSON.parse(user.flags || '[]')
    })),
    total: countResult.count,
    limit,
    offset
  };
}

/**
 * Manual risk profile review by admin
 */
function reviewRiskProfile(userId, adminId, decision, notes) {
  const now = new Date().toISOString();
  const nextReviewDate = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(); // 60 days
  
  // Update risk score with admin review
  db.prepare(`
    UPDATE risk_scores
    SET reviewedBy = ?, reviewNotes = ?, nextReviewDate = ?, updatedAt = ?
    WHERE userId = ?
  `).run(adminId, notes, nextReviewDate, now, userId);
  
  // Log the review action
  const auditId = `audit_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(`
    INSERT INTO compliance_audit (
      id, action, entityType, entityId, adminId, reason, status, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(auditId, 'RISK_REVIEW', 'USER', userId, adminId, notes, decision, now);
  
  return getRiskProfile(userId);
}

/**
 * Flag a user for manual review due to risk score change
 */
function flagUserForReview(userId, reason) {
  const now = new Date().toISOString();
  const nextReviewDate = now; // Immediate review required
  
  db.prepare(`
    UPDATE risk_scores
    SET nextReviewDate = ?, updatedAt = ?
    WHERE userId = ?
  `).run(nextReviewDate, now, userId);
  
  // Log flag action
  const auditId = `audit_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(`
    INSERT INTO compliance_audit (
      id, action, entityType, entityId, reason, status, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(auditId, 'RISK_FLAG', 'USER', userId, reason, 'PENDING', now);
}

/**
 * Get risk statistics for dashboard
 */
function getRiskStatistics() {
  const stats = {
    totalUsers: db.prepare('SELECT COUNT(*) as count FROM risk_scores').get().count,
    byRiskLevel: {},
    averageScore: db.prepare('SELECT AVG(score) as avg FROM risk_scores').get().avg || 0,
    highestScore: db.prepare('SELECT MAX(score) as max FROM risk_scores').get().max || 0,
    usersNeedingReview: db.prepare(`
      SELECT COUNT(*) as count FROM risk_scores 
      WHERE nextReviewDate <= datetime('now')
    `).get().count
  };
  
  // Count by risk level
  for (const level of ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) {
    stats.byRiskLevel[level] = db.prepare(`
      SELECT COUNT(*) as count FROM risk_scores WHERE riskLevel = ?
    `).get(level).count;
  }
  
  return stats;
}

module.exports = {
  RISK_CONFIG,
  initializeRiskProfile,
  calculateRiskScore,
  updateRiskScore,
  getRiskProfile,
  getHighRiskUsers,
  getUsersByRiskProfile,
  reviewRiskProfile,
  flagUserForReview,
  getRiskStatistics
};
