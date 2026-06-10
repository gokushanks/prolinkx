/**
 * Phase 11 — Admin API Routes for Data Integrity Management
 * 
 * Endpoints for backup, restore, reconciliation, and audit operations:
 * - POST /backup/trigger - Execute backup
 * - GET /backup/list - List backups
 * - POST /backup/restore - Validate backup
 * - POST /backup/restore-confirm - Execute restore
 * - POST /reconciliation/run - Run reconciliation
 * - GET /audit-log - Get audit trail
 * - GET /audit-log/verify - Verify chain integrity
 * - GET /audit-log/report - Generate compliance report
 * - GET /health - System health status
 * - GET /health/detailed - Detailed health report
 */

const express = require('express');
const logger = require('../utils/logger');
const fs = require('fs');
const path = require('path');

const router = express.Router();

/**
 * Middleware to require admin role
 */
function requireAdmin(req, res, next) {
  const isAdmin = req.user && req.user.role === 'admin';
  
  if (!isAdmin) {
    logger.warn('Phase11: Unauthorized access attempt', {
      endpoint: req.path,
      userId: req.user?.id,
    });
    return res.status(403).json({ error: 'Admin access required' });
  }

  next();
}

/**
 * POST /phase11/backup/trigger
 * Manually trigger a backup
 */
router.post('/backup/trigger', requireAdmin, (req, res) => {
  try {
    const { backupType = 'full' } = req.body;

    logger.info('Phase11: Manual backup triggered', {
      backupType,
      userId: req.user.id,
    });

    if (!global.backupScheduler) {
      return res.status(503).json({ error: 'Backup scheduler not initialized' });
    }

    let result;
    if (backupType === 'full') {
      result = global.backupScheduler.performFullBackup();
    } else if (backupType === 'incremental') {
      result = global.backupScheduler.performIncrementalBackup();
    } else {
      return res.status(400).json({ error: 'Invalid backup type. Use "full" or "incremental".' });
    }

    res.json({
      status: 'triggered',
      backupType,
      result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Phase11: Backup trigger failed', err);
    res.status(500).json({ error: 'Backup failed', message: err.message });
  }
});

/**
 * GET /phase11/backup/list
 * List all available backups
 */
router.get('/backup/list', requireAdmin, (req, res) => {
  try {
    const backupDir = path.join(__dirname, '../../backups');

    if (!fs.existsSync(backupDir)) {
      return res.json({ backups: [] });
    }

    const files = fs.readdirSync(backupDir)
      .filter(f => f.startsWith('backup_') && (f.endsWith('.db') || f.endsWith('.db.gz')))
      .map(f => {
        const filepath = path.join(backupDir, f);
        const stat = fs.statSync(filepath);
        return {
          filename: f,
          size: stat.size,
          sizeHuman: (stat.size / 1024 / 1024).toFixed(2) + 'MB',
          modified: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.modified) - new Date(a.modified));

    res.json({
      backups: files,
      count: files.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Phase11: Failed to list backups', err);
    res.status(500).json({ error: 'Failed to list backups', message: err.message });
  }
});

/**
 * POST /phase11/backup/restore
 * Validate backup before restore
 */
router.post('/backup/restore', requireAdmin, (req, res) => {
  try {
    const { filename } = req.body;

    if (!filename) {
      return res.status(400).json({ error: 'filename required' });
    }

    const backupPath = path.join(__dirname, '../../backups', filename);

    if (!fs.existsSync(backupPath)) {
      return res.status(404).json({ error: 'Backup file not found' });
    }

    // Validate backup
    const Database = require('better-sqlite3');
    let testDb;

    try {
      // If compressed, we can't easily validate - just check file exists
      if (filename.endsWith('.gz')) {
        return res.json({
          valid: true,
          filename,
          warning: 'Compressed backup - will be decompressed during restore',
          message: 'Backup file appears valid. Call /backup/restore-confirm to proceed.',
        });
      }

      testDb = new Database(backupPath);
      testDb.prepare('SELECT 1').get();

      const tables = testDb.prepare(`
        SELECT name FROM sqlite_master WHERE type='table'
      `).all();

      testDb.close();

      res.json({
        valid: true,
        filename,
        tableCount: tables.length,
        message: 'Backup file appears valid. Call /backup/restore-confirm to proceed.',
      });
    } catch (err) {
      if (testDb) testDb.close();
      
      logger.error('Phase11: Backup validation failed', err);
      res.status(400).json({
        valid: false,
        filename,
        error: 'Backup file validation failed',
        message: err.message,
      });
    }
  } catch (err) {
    logger.error('Phase11: Backup restore validation failed', err);
    res.status(500).json({ error: 'Validation failed', message: err.message });
  }
});

/**
 * POST /phase11/backup/restore-confirm
 * Execute restore (requires confirmation token)
 */
router.post('/backup/restore-confirm', requireAdmin, (req, res) => {
  try {
    const { filename, confirmToken } = req.body;

    if (!filename || confirmToken !== 'I_UNDERSTAND_RESTORE') {
      return res.status(400).json({
        error: 'Confirmation token required',
        message: 'Provide confirmToken: "I_UNDERSTAND_RESTORE"',
      });
    }

    logger.warn('Phase11: Restore operation initiated', {
      filename,
      userId: req.user.id,
    });

    const backupScript = path.join(__dirname, '../../scripts/restore-db.js');
    const { execSync } = require('child_process');

    try {
      const result = execSync(
        `node "${backupScript}" "${filename}"`,
        {
          encoding: 'utf8',
          cwd: path.join(__dirname, '../../'),
          timeout: 300000, // 5 minutes
        }
      );

      logger.info('Phase11: Restore completed successfully', { filename });

      res.json({
        status: 'completed',
        filename,
        message: 'Database restored successfully. Please restart the application.',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      logger.error('Phase11: Restore failed', err);
      res.status(500).json({
        error: 'Restore failed',
        message: err.message,
      });
    }
  } catch (err) {
    logger.error('Phase11: Restore confirm failed', err);
    res.status(500).json({ error: 'Restore failed', message: err.message });
  }
});

/**
 * POST /phase11/reconciliation/run
 * Run reconciliation (dry-run or auto-fix)
 */
router.post('/reconciliation/run', requireAdmin, (req, res) => {
  try {
    const { dryRun = true, autoFix = false } = req.body;

    logger.info('Phase11: Reconciliation started', {
      dryRun,
      autoFix,
      userId: req.user.id,
    });

    if (!global.db) {
      return res.status(503).json({ error: 'Database not available' });
    }

    // Require explicit confirmation for auto-fix
    if (autoFix && !dryRun && req.body.confirmAutoFix !== 'YES_FIX_ISSUES') {
      return res.status(400).json({
        error: 'Auto-fix confirmation required',
        message: 'Provide confirmAutoFix: "YES_FIX_ISSUES"',
        recommendation: 'First run with dryRun: true to see what would be fixed',
      });
    }

    const ReconciliationService = require('../integrity/reconciliation-service');
    const reconciliation = new ReconciliationService(global.db);
    const results = reconciliation.run({ dryRun, autoFix });

    // Log reconciliation
    if (global.auditLog) {
      global.auditLog.logReconciliation({
        status: 'completed',
        dryRun,
        issuesFound: results.issues.length,
        issuesFixed: results.fixed.length,
        details: results.summary,
      });
    }

    res.json({
      status: 'completed',
      dryRun,
      autoFix,
      results,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Phase11: Reconciliation failed', err);
    res.status(500).json({ error: 'Reconciliation failed', message: err.message });
  }
});

/**
 * GET /phase11/audit-log
 * Get audit trail for an entity or user
 */
router.get('/audit-log', requireAdmin, (req, res) => {
  try {
    const { entityType, entityId, userId, limit = 100 } = req.query;

    if (!global.auditLog) {
      return res.status(503).json({ error: 'Audit log not initialized' });
    }

    let results;

    if (entityType && entityId) {
      results = global.auditLog.getEntityAuditTrail(entityType, entityId, parseInt(limit));
    } else if (userId) {
      results = global.auditLog.getUserAuditTrail(userId, parseInt(limit));
    } else {
      return res.status(400).json({
        error: 'Query parameters required',
        message: 'Provide either (entityType + entityId) or userId',
      });
    }

    res.json({
      results,
      count: results.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Phase11: Failed to retrieve audit log', err);
    res.status(500).json({ error: 'Failed to retrieve audit log', message: err.message });
  }
});

/**
 * GET /phase11/audit-log/verify
 * Verify audit log chain integrity
 */
router.get('/audit-log/verify', requireAdmin, (req, res) => {
  try {
    if (!global.auditLog) {
      return res.status(503).json({ error: 'Audit log not initialized' });
    }

    const verification = global.auditLog.verifyChainIntegrity();

    res.json({
      chainIntegrity: verification,
      status: verification.valid ? 'valid' : 'compromised',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Phase11: Failed to verify chain integrity', err);
    res.status(500).json({ error: 'Verification failed', message: err.message });
  }
});

/**
 * GET /phase11/audit-log/report
 * Generate compliance audit report
 */
router.get('/audit-log/report', requireAdmin, (req, res) => {
  try {
    const { startDate, endDate, eventType, entityType, limit = 1000 } = req.query;

    if (!global.auditLog) {
      return res.status(503).json({ error: 'Audit log not initialized' });
    }

    const report = global.auditLog.generateAuditReport({
      startDate,
      endDate,
      eventType,
      entityType,
      limit: parseInt(limit),
    });

    res.json(report);
  } catch (err) {
    logger.error('Phase11: Failed to generate audit report', err);
    res.status(500).json({ error: 'Report generation failed', message: err.message });
  }
});

/**
 * GET /phase11/health
 * Get current system health status
 */
router.get('/health', requireAdmin, (req, res) => {
  try {
    if (!global.healthCheck) {
      return res.status(503).json({ error: 'Health check not initialized' });
    }

    const status = global.healthCheck.getStatus();

    res.json({
      status,
      healthy: !status.alerts.some(a => a.severity === 'CRITICAL'),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Phase11: Failed to get health status', err);
    res.status(500).json({ error: 'Failed to get health status', message: err.message });
  }
});

/**
 * GET /phase11/health/detailed
 * Get detailed health report
 */
router.get('/health/detailed', requireAdmin, (req, res) => {
  try {
    if (!global.healthCheck) {
      return res.status(503).json({ error: 'Health check not initialized' });
    }

    const report = global.healthCheck.getDetailedReport();

    res.json(report);
  } catch (err) {
    logger.error('Phase11: Failed to get detailed health report', err);
    res.status(500).json({ error: 'Failed to get health report', message: err.message });
  }
});

module.exports = router;
