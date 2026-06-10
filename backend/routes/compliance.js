/**
 * Phase 13 — Compliance & Governance Routes
 * 
 * Endpoints for KYC verification, compliance reports, and audit trails
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');
const ComplianceService = require('../services/compliance-service');
const store = require('../store');

const router = express.Router();

// ===============================
// MIDDLEWARE
// ===============================

/**
 * Verify user JWT token from header
 */
const verifyUserToken = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'Token required' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (!decoded.id) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

/**
 * Verify admin token
 */
const verifyAdminToken = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'Token required' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (!decoded.isAdmin && decoded.role !== 'admin' && decoded.role !== 'super-admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }

    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

// ===============================
// KYC VERIFICATION ENDPOINTS
// ===============================

/**
 * POST /api/compliance/kyc/start
 * Initialize KYC verification for the authenticated user
 */
router.post('/kyc/start', verifyUserToken, (req, res) => {
  try {
    const { country, provider } = req.body;
    const userId = req.user.id;

    // Validate required fields
    if (!country) {
      return res.status(400).json({ error: 'Country is required' });
    }

    // Start KYC verification
    const kyc = ComplianceService.startKYCVerification(userId, {
      country,
      provider: provider || 'idverify'
    });

    res.status(200).json({
      success: true,
      kyc,
      message: 'KYC verification started. Please complete the verification process with the provider.',
      redirectUrl: `https://verify.example.com/start?id=${kyc.id}&user=${userId}`
    });

  } catch (err) {
    logger.error('KYC start error:', err.message);

    if (err.message.includes('already exists')) {
      return res.status(409).json({ error: 'KYC profile already exists for this user' });
    }

    if (err.message.includes('User not found')) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.status(500).json({ error: 'Failed to start KYC verification' });
  }
});

/**
 * GET /api/compliance/kyc/status
 * Get KYC verification status for the authenticated user
 */
router.get('/kyc/status', verifyUserToken, (req, res) => {
  try {
    const userId = req.user.id;

    const kycStatus = ComplianceService.getKYCStatus(userId);

    res.json({
      success: true,
      KYC: kycStatus
    });

  } catch (err) {
    logger.error('KYC status check error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve KYC status' });
  }
});

// ===============================
// KYC WEBHOOK ENDPOINT
// ===============================

/**
 * POST /api/compliance/kyc/webhook
 * Handle webhook from KYC provider (idverify, etc.)
 * 
 * Expected payload:
 * {
 *   "verificationId": "ver_123",
 *   "userId": "user_123",
 *   "status": "verified|rejected|pending",
 *   "riskScore": 25,
 *   "country": "US",
 *   "documentType": "passport",
 *   "provider": "idverify",
 *   "timestamp": "2026-04-05T12:00:00Z"
 * }
 */
router.post('/kyc/webhook', (req, res) => {
  try {
    const {
      verificationId,
      userId,
      status,
      riskScore,
      country,
      documentType,
      provider,
      signature
    } = req.body;

    // Validate webhook signature (in production, verify against provider's public key)
    // For now, just log the webhook
    logger.info(`KYC Webhook received: verification=${verificationId}, user=${userId}, status=${status}`);

    // Validate required fields
    if (!verificationId || !userId || !status) {
      return res.status(400).json({ error: 'Missing required webhook fields' });
    }

    // Handle the webhook
    const result = ComplianceService.handleKYCWebhook({
      verificationId,
      userId,
      status,
      riskScore,
      country,
      documentType,
      provider,
      timestamp: new Date().toISOString()
    });

    // Log webhook handling in activity logs
    store.logActivity({
      entityType: 'kyc_profile',
      entityId: result.id,
      action: 'KYCWebhookProcessed',
      metadata: {
        provider,
        previousStatus: result.previousStatus,
        newStatus: result.newStatus,
        riskScore: result.riskScore,
        timestamp: new Date().toISOString()
      }
    });

    res.status(200).json({
      success: true,
      message: 'Webhook processed successfully',
      result
    });

  } catch (err) {
    logger.error('KYC webhook error:', err.message);

    if (err.message.includes('KYC profile not found')) {
      return res.status(404).json({ error: 'User KYC profile not found' });
    }

    res.status(500).json({ error: 'Failed to process KYC webhook' });
  }
});

// ===============================
// COMPLIANCE REPORTING
// ===============================

/**
 * GET /api/compliance/summary
 * Get compliance status summary for dashboard
 */
router.get('/summary', verifyAdminToken, (req, res) => {
  try {
    const summary = ComplianceService.getComplianceSummary();

    res.json({
      success: true,
      summary
    });

  } catch (err) {
    logger.error('Compliance summary error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve compliance summary' });
  }
});

// ===============================
// AUDIT TRAIL
// ===============================

/**
 * GET /api/compliance/audit-log
 * Get compliance audit trail with filters
 * 
 * Query parameters:
 * - action: Filter by action type (KYC_STARTED, KYC_UPDATED, etc.)
 * - entityType: Filter by entity type (kyc_profile, contract, etc.)
 * - userId: Filter by user ID
 * - adminId: Filter by admin ID
 * - limit: Number of records (default 50)
 * - offset: Pagination offset (default 0)
 */
router.get('/audit-log', verifyAdminToken, (req, res) => {
  try {
    const { action, entityType, userId, adminId, limit = 50, offset = 0 } = req.query;

    const auditTrail = ComplianceService.getAuditTrail({
      action,
      entityType,
      userId,
      adminId,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });

    res.json({
      success: true,
      auditTrail,
      limit: parseInt(limit),
      offset: parseInt(offset),
      timestamp: new Date().toISOString()
    });

  } catch (err) {
    logger.error('Audit trail retrieval error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve audit trail' });
  }
});

// ===============================
// ADMIN COMPLIANCE ACTIONS
// ===============================

/**
 * POST /api/compliance/kyc/:userId/review
 * Admin reviews KYC profile and updates status
 */
router.post('/kyc/:userId/review', verifyAdminToken, (req, res) => {
  try {
    const { userId } = req.params;
    const { decision, reason, verificationLevel } = req.body;
    const adminId = req.admin.id || req.admin.email;

    // Validate decision
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be APPROVED or REJECTED' });
    }

    const db = global.db;
    const kyc = db.prepare('SELECT * FROM kyc_profiles WHERE userId = ?').get(userId);

    if (!kyc) {
      return res.status(404).json({ error: 'KYC profile not found' });
    }

    const now = new Date().toISOString();
    const newStatus = decision === 'APPROVED' ? 'VERIFIED' : 'REJECTED';

    // Update KYC status
    db.prepare(`
      UPDATE kyc_profiles 
      SET status = ?, verificationLevel = ?, updatedAt = ?, 
          rejectionReason = ?, verifiedAt = ?
      WHERE userId = ?
    `).run(
      newStatus,
      decision === 'APPROVED' ? (verificationLevel || 'LEVEL_2') : null,
      now,
      decision === 'REJECTED' ? reason : null,
      decision === 'APPROVED' ? now : null,
      userId
    );

    // Log compliance action
    ComplianceService.logComplianceAction({
      action: 'KYC_REVIEWED',
      entityType: 'kyc_profile',
      entityId: kyc.id,
      adminId,
      changes: {
        previousStatus: kyc.status,
        newStatus,
        decision,
        verificationLevel: decision === 'APPROVED' ? (verificationLevel || 'LEVEL_2') : null
      },
      reason: `Admin review: ${decision} - ${reason || 'No reason provided'}`
    });

    logger.info(`KYC reviewed for user ${userId} by admin ${adminId}: ${decision}`);

    res.json({
      success: true,
      message: `KYC ${decision.toLowerCase()} by admin`,
      kyc: {
        userId,
        previousStatus: kyc.status,
        newStatus,
        verificationLevel: decision === 'APPROVED' ? (verificationLevel || 'LEVEL_2') : null,
        rejectionReason: decision === 'REJECTED' ? reason : null,
        reviewedAt: now,
        reviewedBy: adminId
      }
    });

  } catch (err) {
    logger.error('KYC review error:', err.message);
    res.status(500).json({ error: 'Failed to review KYC profile' });
  }
});

/**
 * GET /api/compliance/users
 * Get list of users with their KYC status
 */
router.get('/users', verifyAdminToken, (req, res) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query;

    const db = global.db;
    let query = `
      SELECT u.id, u.email, u.name, u.role, u.suspended,
             k.id as kycId, k.status as kycStatus, k.verificationLevel, 
             k.country, k.riskScore, k.verifiedAt, k.createdAt
      FROM users u
      LEFT JOIN kyc_profiles k ON u.id = k.userId
    `;

    const params = [];

    if (status) {
      query += ' WHERE k.status = ?';
      params.push(status);
    }

    query += ' ORDER BY u.createdAt DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));

    const users = db.prepare(query).all(...params);

    res.json({
      success: true,
      users,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });

  } catch (err) {
    logger.error('User list retrieval error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve user list' });
  }
});

// ===============================
// HEALTH CHECK
// ===============================

router.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'Compliance routes ready' });
});

module.exports = router;
