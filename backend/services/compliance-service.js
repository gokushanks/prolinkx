/**
 * Phase 13 — Compliance & Governance Service
 * 
 * Handles:
 * - KYC verification workflows
 * - Compliance reporting
 * - Audit trail management
 * - Risk assessment
 */

const db = require('../db');
const logger = require('../utils/logger');
const store = require('../store');

class ComplianceService {
  /**
   * Initialize KYC profile for a user
   */
  static startKYCVerification(userId, options = {}) {
    try {
      const kycId = `kyc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();

      // Check if user exists
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!user) {
        throw new Error('User not found');
      }

      // Check if KYC already exists
      const existing = db.prepare('SELECT * FROM kyc_profiles WHERE userId = ?').get(userId);
      if (existing) {
        throw new Error('KYC profile already exists for this user');
      }

      // Create KYC profile
      db.prepare(`
        INSERT INTO kyc_profiles (
          id, userId, status, provider, verificationLevel, 
          country, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        kycId,
        userId,
        'PENDING',
        options.provider || 'verification_provider',
        'LEVEL_1',
        options.country || null,
        now,
        now
      );

      // Log compliance action
      this.logComplianceAction({
        action: 'KYC_STARTED',
        entityType: 'kyc_profile',
        entityId: kycId,
        userId,
        changes: {
          status: 'PENDING',
          provider: options.provider || 'verification_provider'
        },
        reason: 'User initiated KYC verification'
      });

      // Log in activity_logs as well (for dashboard visibility)
      store.logActivity({
        entityType: 'user',
        entityId: userId,
        action: 'KYCStarted',
        metadata: {
          kycProfileId: kycId,
          provider: options.provider || 'verification_provider',
          country: options.country || null,
          timestamp: now
        }
      });

      logger.info(`KYC verification started for user ${userId}: ${kycId}`);

      return {
        id: kycId,
        userId,
        status: 'PENDING',
        provider: options.provider || 'verification_provider',
        verificationLevel: 'LEVEL_1',
        createdAt: now
      };

    } catch (err) {
      logger.error('KYC start error:', err.message);
      throw err;
    }
  }

  /**
   * Get KYC status for a user
   */
  static getKYCStatus(userId) {
    try {
      const kyc = db.prepare(`
        SELECT * FROM kyc_profiles WHERE userId = ?
      `).get(userId);

      if (!kyc) {
        return {
          status: 'NOT_STARTED',
          userId,
          message: 'No KYC profile found'
        };
      }

      return {
        id: kyc.id,
        userId: kyc.userId,
        status: kyc.status,
        provider: kyc.provider,
        verificationLevel: kyc.verificationLevel,
        country: kyc.country,
        riskScore: kyc.riskScore,
        createdAt: kyc.createdAt,
        updatedAt: kyc.updatedAt,
        verifiedAt: kyc.verifiedAt,
        rejectionReason: kyc.rejectionReason
      };
    } catch (err) {
      logger.error('KYC status check error:', err.message);
      throw err;
    }
  }

  /**
   * Handle webhook from KYC provider
   */
  static handleKYCWebhook(webhookData) {
    try {
      const { verificationId, userId, status, riskScore, country, documentType } = webhookData;

      if (!verificationId || !userId || !status) {
        throw new Error('Missing required webhook fields: verificationId, userId, status');
      }

      const now = new Date().toISOString();
      const kyc = db.prepare('SELECT * FROM kyc_profiles WHERE userId = ?').get(userId);

      if (!kyc) {
        throw new Error('KYC profile not found for user');
      }

      // Map provider status to internal status
      const statusMap = {
        'verified': 'VERIFIED',
        'approved': 'VERIFIED',
        'pending': 'PENDING',
        'processing': 'PENDING',
        'rejected': 'REJECTED',
        'failed': 'REJECTED',
        'declined': 'REJECTED'
      };

      const newStatus = statusMap[status?.toLowerCase()] || 'PENDING';
      const previousStatus = kyc.status;

      // Update KYC profile
      const updateData = {
        status: newStatus,
        verificationId,
        country: country || kyc.country,
        documentType: documentType || kyc.documentType,
        riskScore: riskScore || 0,
        updatedAt: now
      };

      if (newStatus === 'VERIFIED') {
        updateData.verifiedAt = now;
        updateData.verificationLevel = this.calculateVerificationLevel(riskScore);
      } else if (newStatus === 'REJECTED') {
        updateData.rejectionReason = webhookData.reason || 'Failed verification';
      }

      // Apply update
      const updateClause = Object.keys(updateData)
        .map(k => `${k} = ?`)
        .join(', ');
      const updateValues = Object.values(updateData);
      updateValues.push(userId);

      db.prepare(`UPDATE kyc_profiles SET ${updateClause} WHERE userId = ?`).run(...updateValues);

      // Log compliance action
      this.logComplianceAction({
        action: 'KYC_UPDATED',
        entityType: 'kyc_profile',
        entityId: kyc.id,
        userId,
        changes: {
          previousStatus,
          newStatus,
          riskScore: riskScore || 0,
          country: country || null
        },
        reason: `Webhook received from verification provider: ${webhookData.provider || 'unknown'}`
      });

      // Log activity for dashboard
      store.logActivity({
        entityType: 'user',
        entityId: userId,
        action: 'KYCUpdated',
        metadata: {
          kycProfileId: kyc.id,
          previousStatus,
          newStatus,
          verificationLevel: updateData.verificationLevel || kyc.verificationLevel,
          riskScore: riskScore || 0,
          timestamp: now
        }
      });

      logger.info(`KYC status updated for user ${userId}: ${previousStatus} → ${newStatus}`);

      return {
        id: kyc.id,
        userId,
        previousStatus,
        newStatus,
        verificationLevel: updateData.verificationLevel || kyc.verificationLevel,
        riskScore: riskScore || 0,
        updatedAt: now
      };

    } catch (err) {
      logger.error('KYC webhook handling error:', err.message);
      throw err;
    }
  }

  /**
   * Calculate verification level based on risk score
   */
  static calculateVerificationLevel(riskScore) {
    if (riskScore === undefined || riskScore === null) {
      return 'LEVEL_2'; // Default to LEVEL_2
    }

    if (riskScore < 20) return 'LEVEL_3'; // Very low risk
    if (riskScore < 40) return 'LEVEL_2'; // Low risk
    if (riskScore < 60) return 'LEVEL_1'; // Medium risk
    return 'LEVEL_0'; // High risk
  }

  /**
   * Log compliance action to audit trail
   */
  static logComplianceAction({
    action,
    entityType,
    entityId,
    userId = null,
    adminId = null,
    changes = {},
    reason = null,
    status = null,
    ipAddress = null,
    userAgent = null
  }) {
    try {
      const auditId = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO compliance_audit (
          id, action, entityType, entityId, userId, adminId, 
          changes, reason, status, ipAddress, userAgent, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        auditId,
        action,
        entityType,
        entityId,
        userId,
        adminId,
        JSON.stringify(changes),
        reason,
        status,
        ipAddress,
        userAgent,
        now
      );

      logger.debug(`Compliance audit logged: ${action} on ${entityType}/${entityId}`);

      return auditId;

    } catch (err) {
      logger.error('Compliance audit logging error:', err.message);
      // Don't throw - audit failure shouldn't break the main operation
    }
  }

  /**
   * Generate compliance report
   */
  static generateComplianceReport({
    reportType,
    entityType,
    entityId,
    description = null,
    createdBy = null
  }) {
    try {
      const reportId = `report_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO compliance_reports (
          id, reportType, entityType, entityId, status,
          description, createdBy, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reportId,
        reportType,
        entityType,
        entityId,
        'PENDING',
        description,
        createdBy,
        now,
        now
      );

      logger.info(`Compliance report created: ${reportType} for ${entityType}/${entityId}`);

      return {
        id: reportId,
        reportType,
        entityType,
        entityId,
        status: 'PENDING',
        createdAt: now
      };

    } catch (err) {
      logger.error('Compliance report generation error:', err.message);
      throw err;
    }
  }

  /**
   * Get compliance audit trail
   */
  static getAuditTrail(filters = {}) {
    try {
      const { action, entityType, entityId, userId, adminId, limit = 50, offset = 0 } = filters;

      let query = 'SELECT * FROM compliance_audit WHERE 1=1';
      const params = [];

      if (action) {
        query += ' AND action = ?';
        params.push(action);
      }
      if (entityType) {
        query += ' AND entityType = ?';
        params.push(entityType);
      }
      if (entityId) {
        query += ' AND entityId = ?';
        params.push(entityId);
      }
      if (userId) {
        query += ' AND userId = ?';
        params.push(userId);
      }
      if (adminId) {
        query += ' AND adminId = ?';
        params.push(adminId);
      }

      query += ' ORDER BY createdAt DESC LIMIT ? OFFSET ?';
      params.push(limit, offset);

      const audit = db.prepare(query).all(...params);

      // Parse JSON changes
      return audit.map(a => ({
        ...a,
        changes: typeof a.changes === 'string' ? JSON.parse(a.changes) : a.changes
      }));

    } catch (err) {
      logger.error('Audit trail retrieval error:', err.message);
      throw err;
    }
  }

  /**
   * Get compliance status summary
   */
  static getComplianceSummary() {
    try {
      const kycStats = db.prepare(`
        SELECT status, COUNT(*) as count FROM kyc_profiles GROUP BY status
      `).all();

      const verifiedCount = db.prepare(`
        SELECT COUNT(*) as count FROM kyc_profiles WHERE status = 'VERIFIED'
      `).get().count;

      const pendingCount = db.prepare(`
        SELECT COUNT(*) as count FROM kyc_profiles WHERE status = 'PENDING'
      `).get().count;

      const rejectedCount = db.prepare(`
        SELECT COUNT(*) as count FROM kyc_profiles WHERE status = 'REJECTED'
      `).get().count;

      const recentAudit = db.prepare(`
        SELECT COUNT(*) as count FROM compliance_audit 
        WHERE datetime(createdAt) > datetime('now', '-24 hours')
      `).get().count;

      return {
        kyc: {
          stats: kycStats.reduce((acc, s) => ({ ...acc, [s.status]: s.count }), {}),
          verified: verifiedCount,
          pending: pendingCount,
          rejected: rejectedCount
        },
        audit: {
          recentActions24h: recentAudit
        },
        timestamp: new Date().toISOString()
      };

    } catch (err) {
      logger.error('Compliance summary error:', err.message);
      throw err;
    }
  }
}

module.exports = ComplianceService;
