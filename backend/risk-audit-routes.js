/**
 * Financial Risk & Audit Management API
 * 
 * Endpoints for:
 * - Risk score calculation and management
 * - Financial transaction auditing
 * - Compliance reporting
 * - Admin dashboard data
 */

const express = require('express');
const router = express.Router();
const db = require('./db');
const crypto = require('crypto');

// Risk Scoring
const riskScoring = require('./risk-scoring');

// Financial Audit Logging
const financialAudit = require('./financial-audit');

// Middleware for authentication and authorization
const { authenticateToken, requireAdmin } = require('./compliance-middleware');

// ============================================
// RISK MANAGEMENT ENDPOINTS
// ============================================

/**
 * GET /api/admin/risk/users
 * Get all users with risk profiles (admin only)
 */
router.get('/admin/risk/users', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { riskLevel, limit = 50, offset = 0, orderBy = 'score DESC' } = req.query;
    
    const result = riskScoring.getUsersByRiskProfile({
      riskLevel: riskLevel || undefined,
      limit: Math.min(parseInt(limit) || 50, 500),
      offset: parseInt(offset) || 0,
      orderBy
    });
    
    return res.json({
      success: true,
      users: result.users,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching risk users:', error);
    return res.status(500).json({
      error: 'Failed to fetch risk profiles',
      message: error.message
    });
  }
});

/**
 * GET /api/admin/risk/users/:userId
 * Get specific user's risk profile (admin only)
 */
router.get('/admin/risk/users/:userId', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { userId } = req.params;
    
    const profile = riskScoring.getRiskProfile(userId);
    
    if (!profile) {
      return res.status(404).json({
        error: 'User not found',
        userId
      });
    }
    
    return res.json({
      success: true,
      profile,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching risk profile:', error);
    return res.status(500).json({
      error: 'Failed to fetch risk profile',
      message: error.message
    });
  }
});

/**
 * POST /api/admin/risk/users/:userId/recalculate
 * Force recalculation of risk score (admin only)
 */
router.post('/admin/risk/users/:userId/recalculate', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { userId } = req.params;
    
    // Verify user exists
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({
        error: 'User not found',
        userId
      });
    }
    
    const result = riskScoring.updateRiskScore(userId);
    
    // Log the recalculation
    const auditId = `audit_${crypto.randomBytes(8).toString('hex')}`;
    db.prepare(`
      INSERT INTO compliance_audit (
        id, action, entityType, entityId, adminId, reason, status, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      auditId, 'RISK_RECALCULATED', 'USER', userId, req.user.id,
      `Risk score recalculated. New score: ${result.score}`, 'COMPLETED',
      new Date().toISOString()
    );
    
    return res.json({
      success: true,
      result,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error recalculating risk score:', error);
    return res.status(500).json({
      error: 'Failed to recalculate risk score',
      message: error.message
    });
  }
});

/**
 * POST /api/admin/risk/users/:userId/review
 * Manual admin review of user risk profile (admin only)
 */
router.post('/admin/risk/users/:userId/review', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { userId } = req.params;
    const { decision, notes } = req.body;
    
    if (!decision || !['APPROVED', 'FLAGGED', 'SUSPENDED'].includes(decision)) {
      return res.status(400).json({
        error: 'Invalid decision. Must be: APPROVED, FLAGGED, or SUSPENDED'
      });
    }
    
    // Verify user exists
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({
        error: 'User not found',
        userId
      });
    }
    
    // Apply decision if suspension needed
    if (decision === 'SUSPENDED') {
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE users
        SET suspended = 1, suspendedAt = ?, suspendedReason = ?
        WHERE id = ?
      `).run(now, notes || 'High risk profile', userId);
    }
    
    // Review the profile
    const profile = riskScoring.reviewRiskProfile(userId, req.user.id, decision, notes);
    
    return res.json({
      success: true,
      profile,
      decision,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error reviewing risk profile:', error);
    return res.status(500).json({
      error: 'Failed to review risk profile',
      message: error.message
    });
  }
});

/**
 * GET /api/admin/risk/statistics
 * Get risk statistics for dashboard (admin only)
 */
router.get('/admin/risk/statistics', authenticateToken, requireAdmin, (req, res) => {
  try {
    const stats = riskScoring.getRiskStatistics();
    
    return res.json({
      success: true,
      statistics: stats,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching risk statistics:', error);
    return res.status(500).json({
      error: 'Failed to fetch risk statistics',
      message: error.message
    });
  }
});

// ============================================
// FINANCIAL AUDIT ENDPOINTS
// ============================================

/**
 * GET /api/admin/audit/logs
 * Get all financial audit logs (admin only)
 */
router.get('/admin/audit/logs', authenticateToken, requireAdmin, (req, res) => {
  try {
    const {
      limit = 100,
      offset = 0,
      transactionType,
      userId,
      action,
      dateFrom,
      dateTo
    } = req.query;
    
    const result = financialAudit.getAuditLogs({
      limit: Math.min(parseInt(limit) || 100, 1000),
      offset: parseInt(offset) || 0,
      transactionType,
      userId,
      action,
      dateFrom,
      dateTo
    });
    
    return res.json({
      success: true,
      logs: result.logs,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching audit logs:', error);
    return res.status(500).json({
      error: 'Failed to fetch audit logs',
      message: error.message
    });
  }
});

/**
 * GET /api/audit/logs/user
 * Get audit logs for authenticated user
 */
router.get('/audit/logs/user', authenticateToken, (req, res) => {
  try {
    const { limit = 50, offset = 0, transactionType } = req.query;
    
    const result = financialAudit.getAuditLogsByUser(req.user.id, {
      limit: Math.min(parseInt(limit) || 50, 500),
      offset: parseInt(offset) || 0,
      transactionType
    });
    
    return res.json({
      success: true,
      logs: result.logs,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching user audit logs:', error);
    return res.status(500).json({
      error: 'Failed to fetch audit logs',
      message: error.message
    });
  }
});

/**
 * GET /api/audit/logs/contract/:contractId
 * Get audit logs for specific contract
 */
router.get('/audit/logs/contract/:contractId', authenticateToken, (req, res) => {
  try {
    const { contractId } = req.params;
    const { limit = 50, offset = 0 } = req.query;
    
    // Verify user has access to this contract
    const contract = db.prepare(`
      SELECT * FROM contracts WHERE id = ?
    `).get(contractId);
    
    if (!contract) {
      return res.status(404).json({
        error: 'Contract not found'
      });
    }
    
    // Check authorization
    if (contract.producerId !== req.user.id && contract.freelancerId !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({
        error: 'Access denied to this contract'
      });
    }
    
    const result = financialAudit.getAuditLogsByContract(contractId, {
      limit: Math.min(parseInt(limit) || 50, 500),
      offset: parseInt(offset) || 0
    });
    
    return res.json({
      success: true,
      logs: result.logs,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching contract audit logs:', error);
    return res.status(500).json({
      error: 'Failed to fetch audit logs',
      message: error.message
    });
  }
});

/**
 * GET /api/admin/audit/statistics
 * Get financial transaction statistics (admin only)
 */
router.get('/admin/audit/statistics', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { dateFrom, dateTo } = req.query;
    
    const stats = financialAudit.getFinancialStatistics({
      dateFrom,
      dateTo
    });
    
    return res.json({
      success: true,
      statistics: stats,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching audit statistics:', error);
    return res.status(500).json({
      error: 'Failed to fetch statistics',
      message: error.message
    });
  }
});

/**
 * POST /api/admin/audit/consistency-check
 * Verify audit log consistency (admin only)
 */
router.post('/admin/audit/consistency-check', authenticateToken, requireAdmin, (req, res) => {
  try {
    const result = financialAudit.verifyAuditConsistency();
    
    return res.json({
      success: true,
      consistent: result.consistent,
      missingAuditsCount: result.missingAuditsCount,
      missingAudits: result.missingAudits.slice(0, 10), // Limit to first 10
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error checking audit consistency:', error);
    return res.status(500).json({
      error: 'Failed to check consistency',
      message: error.message
    });
  }
});

// ============================================
// UTILITY ENDPOINTS
// ============================================

/**
 * POST /api/admin/audit/log-transaction
 * Utility endpoint for manual transaction logging (admin only)
 */
router.post('/admin/audit/log-transaction', authenticateToken, requireAdmin, (req, res) => {
  try {
    const {
      contractId,
      transactionType,
      amount,
      currency,
      userId,
      action,
      sourceSystem,
      reason
    } = req.body;
    
    if (!userId || !transactionType || amount === undefined || !action) {
      return res.status(400).json({
        error: 'Missing required fields: userId, transactionType, amount, action'
      });
    }
    
    const result = financialAudit.logFinancialTransaction({
      contractId,
      transactionType,
      amount,
      currency: currency || 'USD',
      userId,
      adminId: req.user.id,
      action,
      sourceSystem: sourceSystem || 'ADMIN_PANEL',
      status: 'COMPLETED',
      reason,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });
    
    return res.json({
      success: true,
      logId: result.id,
      timestamp: result.createdAt
    });
  } catch (error) {
    console.error('Error logging transaction:', error);
    return res.status(500).json({
      error: 'Failed to log transaction',
      message: error.message
    });
  }
});

/**
 * GET /api/risk/profile
 * Get authenticated user's own risk profile
 */
router.get('/risk/profile', authenticateToken, (req, res) => {
  try {
    const profile = riskScoring.getRiskProfile(req.user.id);
    
    return res.json({
      success: true,
      profile,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching risk profile:', error);
    return res.status(500).json({
      error: 'Failed to fetch risk profile',
      message: error.message
    });
  }
});

module.exports = router;
