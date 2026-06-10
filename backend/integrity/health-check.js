/**
 * Phase 11 — Data Integrity Health Monitor
 * 
 * Continuous monitoring of system health:
 * - Database structural integrity
 * - Backup status and freshness
 * - Audit log chain integrity
 * - Data consistency checks
 * - Recovery readiness assessment
 */

const cron = require('node-cron');
const Database = require('better-sqlite3');
const logger = require('../utils/logger');
const fs = require('fs');
const path = require('path');

class IntegrityHealthCheck {
  constructor(db, options = {}) {
    this.db = db;
    this.config = {
      BACKUP_DIR: options.backupDir || path.join(__dirname, '../../backups'),
      CHECK_SCHEDULE: options.checkSchedule || '0 * * * *', // Every hour
      BACKUP_ALERT_THRESHOLD_HOURS: options.backupAlertThreshold || 28,
      ...options,
    };

    this.status = {
      lastCheck: null,
      health: {},
      alerts: [],
    };

    this.task = null;
  }

  /**
   * Start health check scheduler
   */
  start() {
    try {
      logger.info('IntegrityHealthCheck: Starting health check scheduler...');

      this.task = cron.schedule(
        this.config.CHECK_SCHEDULE,
        () => this.performHealthCheck(),
        { name: 'IntegrityHealthCheck' }
      );

      // Run first check immediately
      this.performHealthCheck();

      logger.info('✅ IntegrityHealthCheck: Health check scheduler started');
    } catch (err) {
      logger.error('IntegrityHealthCheck: Failed to start health check', err);
    }
  }

  /**
   * Stop health check scheduler
   */
  stop() {
    try {
      if (this.task) {
        this.task.stop();
        logger.info('✅ IntegrityHealthCheck: Health check stopped');
      }
    } catch (err) {
      logger.error('IntegrityHealthCheck: Error stopping health check', err);
    }
  }

  /**
   * Perform comprehensive health check
   */
  performHealthCheck() {
    try {
      const checkResults = {
        timestamp: new Date().toISOString(),
        database: this.checkDatabaseHealth(),
        backups: this.checkBackupHealth(),
        auditLog: this.checkAuditLogHealth(),
        dataConsistency: this.checkDataConsistency(),
        recovery: this.checkRecoveryReadiness(),
      };

      this.status.lastCheck = checkResults;

      // Generate alerts
      this.generateAlerts(checkResults);

      logger.info('IntegrityHealthCheck: Health check completed', {
        dbHealthy: checkResults.database.healthy,
        backupHealthy: checkResults.backups.healthy,
        auditHealthy: checkResults.auditLog.healthy,
        dataHealthy: checkResults.dataConsistency.healthy,
        recoveryReady: checkResults.recovery.ready,
      });

      return checkResults;
    } catch (err) {
      logger.error('IntegrityHealthCheck: Health check failed', err);
      this.status.lastCheck = {
        timestamp: new Date().toISOString(),
        error: err.message,
      };
    }
  }

  /**
   * Check database structural health
   */
  checkDatabaseHealth() {
    try {
      // Integrity check
      const integrityCheck = this.db.prepare('PRAGMA integrity_check').get();
      const healthy = integrityCheck.integrity_check === 'ok';

      // Table count
      const tableCount = this.db.prepare(
        `SELECT COUNT(*) as count FROM sqlite_master WHERE type='table'`
      ).get().count;

      // Foreign key violations
      const fkErrors = this.db.prepare('PRAGMA foreign_key_check').all();

      // Database size
      const dbStats = fs.statSync(this.config.DB_PATH || './prolinkx.db');
      const dbSizeMB = (dbStats.size / 1024 / 1024).toFixed(2);

      return {
        healthy,
        tableCount,
        foreignKeyErrors: fkErrors.length,
        dbSizeMB: parseFloat(dbSizeMB),
        integrityStatus: integrityCheck.integrity_check,
      };
    } catch (err) {
      logger.error('IntegrityHealthCheck: Database health check failed', err);
      return {
        healthy: false,
        error: err.message,
      };
    }
  }

  /**
   * Check backup status and freshness
   */
  checkBackupHealth() {
    try {
      if (!fs.existsSync(this.config.BACKUP_DIR)) {
        return {
          healthy: false,
          backupCount: 0,
          warning: 'Backup directory not found',
        };
      }

      const files = fs.readdirSync(this.config.BACKUP_DIR)
        .filter(f => f.startsWith('backup_') && (f.endsWith('.db') || f.endsWith('.db.gz')))
        .map(f => {
          const filepath = path.join(this.config.BACKUP_DIR, f);
          const stat = fs.statSync(filepath);
          return {
            name: f,
            size: stat.size,
            modified: stat.mtime.getTime(),
          };
        })
        .sort((a, b) => b.modified - a.modified);

      if (files.length === 0) {
        return {
          healthy: false,
          backupCount: 0,
          warning: 'No backups found',
        };
      }

      const latestBackup = files[0];
      const ageHours = (Date.now() - latestBackup.modified) / (1000 * 60 * 60);
      const alertThreshold = this.config.BACKUP_ALERT_THRESHOLD_HOURS;

      const healthy = ageHours < alertThreshold;
      const totalSizeMB = (files.reduce((sum, f) => sum + f.size, 0) / 1024 / 1024).toFixed(2);

      return {
        healthy,
        backupCount: files.length,
        latestBackup: latestBackup.name,
        latestBackupAgeHours: parseFloat(ageHours.toFixed(2)),
        totalBackupSizeMB: parseFloat(totalSizeMB),
        warning: healthy ? null : `Latest backup is ${ageHours.toFixed(2)} hours old (threshold: ${alertThreshold}h)`,
      };
    } catch (err) {
      logger.error('IntegrityHealthCheck: Backup health check failed', err);
      return {
        healthy: false,
        error: err.message,
      };
    }
  }

  /**
   * Check audit log chain integrity
   */
  checkAuditLogHealth() {
    try {
      // Check if audit_log table exists
      const tableExists = this.db.prepare(`
        SELECT COUNT(*) as count FROM sqlite_master 
        WHERE type='table' AND name='audit_log'
      `).get().count > 0;

      if (!tableExists) {
        return {
          healthy: false,
          recordCount: 0,
          warning: 'Audit log table not found',
        };
      }

      // Get record count
      const recordCount = this.db.prepare(
        'SELECT COUNT(*) as count FROM audit_log'
      ).get().count;

      // Check recent activity (last 24 hours)
      const recentCount = this.db.prepare(`
        SELECT COUNT(*) as count FROM audit_log 
        WHERE timestamp > datetime('now', '-24 hours')
      `).get().count;

      // Check for chain integrity issues
      let chainHealthy = true;
      try {
        const records = this.db.prepare(`
          SELECT id, hash, previous_hash FROM audit_log ORDER BY id ASC
        `).all();

        let previousHash = null;
        for (const record of records) {
          if (record.previous_hash !== previousHash) {
            chainHealthy = false;
            break;
          }
          previousHash = record.hash;
        }
      } catch (e) {
        chainHealthy = false;
      }

      return {
        healthy: chainHealthy,
        recordCount,
        recentActivityCount: recentCount,
        chainIntegrity: chainHealthy,
      };
    } catch (err) {
      logger.error('IntegrityHealthCheck: Audit log health check failed', err);
      return {
        healthy: false,
        error: err.message,
      };
    }
  }

  /**
   * Check data consistency
   */
  checkDataConsistency() {
    try {
      const issues = [];

      // Check for orphaned records
      const orphanedMilestones = this.db.prepare(
        'SELECT COUNT(*) as count FROM milestones WHERE contract_id NOT IN (SELECT id FROM contracts)'
      ).get().count;

      if (orphanedMilestones > 0) {
        issues.push(`${orphanedMilestones} orphaned milestones found`);
      }

      // Check for duplicate escrow records
      const duplicateEscrow = this.db.prepare(`
        SELECT COUNT(*) as count FROM (
          SELECT contract_id FROM escrow 
          WHERE status = 'active' 
          GROUP BY contract_id HAVING COUNT(*) > 1
        )
      `).get().count;

      if (duplicateEscrow > 0) {
        issues.push(`${duplicateEscrow} contracts with duplicate escrow records`);
      }

      // Check for duplicate stripe payment intents
      const duplicatePayments = this.db.prepare(`
        SELECT COUNT(*) as count FROM (
          SELECT stripe_payment_intent_id FROM stripe_payments 
          WHERE status IN ('succeeded', 'processing')
          GROUP BY stripe_payment_intent_id HAVING COUNT(*) > 1
        )
      `).get().count;

      if (duplicatePayments > 0) {
        issues.push(`${duplicatePayments} duplicate stripe payment intents`);
      }

      // Check for stale pending payments
      const stalePayments = this.db.prepare(`
        SELECT COUNT(*) as count FROM stripe_payments 
        WHERE status = 'pending' 
        AND created_at < datetime('now', '-60 days')
      `).get().count;

      if (stalePayments > 0) {
        issues.push(`${stalePayments} stale pending payments (>60 days)`);
      }

      return {
        healthy: issues.length === 0,
        issuesFound: issues.length,
        issues,
      };
    } catch (err) {
      logger.error('IntegrityHealthCheck: Data consistency check failed', err);
      return {
        healthy: false,
        error: err.message,
      };
    }
  }

  /**
   * Check if system is ready for recovery
   */
  checkRecoveryReadiness() {
    try {
      const checks = {
        hasBackups: false,
        recentBackup: false,
        databaseHealthy: false,
        auditLogHealthy: false,
      };

      // Check backups exist
      if (fs.existsSync(this.config.BACKUP_DIR)) {
        const files = fs.readdirSync(this.config.BACKUP_DIR)
          .filter(f => f.startsWith('backup_'));
        checks.hasBackups = files.length > 0;

        // Check if recent backup (< 28 hours)
        if (files.length > 0) {
          const latest = files
            .map(f => fs.statSync(path.join(this.config.BACKUP_DIR, f)))
            .sort((a, b) => b.mtime - a.mtime)[0];
          const ageHours = (Date.now() - latest.mtime) / (1000 * 60 * 60);
          checks.recentBackup = ageHours < 28;
        }
      }

      // Check database health
      const dbHealth = this.checkDatabaseHealth();
      checks.databaseHealthy = dbHealth.healthy !== false;

      // Check audit log
      const auditHealth = this.checkAuditLogHealth();
      checks.auditLogHealthy = auditHealth.healthy !== false;

      const ready = checks.hasBackups && checks.databaseHealthy && checks.auditLogHealthy;

      return {
        ready,
        ...checks,
      };
    } catch (err) {
      logger.error('IntegrityHealthCheck: Recovery readiness check failed', err);
      return {
        ready: false,
        error: err.message,
      };
    }
  }

  /**
   * Generate alerts based on health check results
   */
  generateAlerts(checkResults) {
    this.status.alerts = [];

    // Database alerts
    if (!checkResults.database.healthy) {
      this.status.alerts.push({
        severity: 'CRITICAL',
        component: 'DATABASE',
        message: 'Database integrity check failed',
        timestamp: new Date().toISOString(),
      });
    }

    if (checkResults.database.foreignKeyErrors > 0) {
      this.status.alerts.push({
        severity: 'WARNING',
        component: 'DATABASE',
        message: `${checkResults.database.foreignKeyErrors} foreign key violations detected`,
        timestamp: new Date().toISOString(),
      });
    }

    // Backup alerts
    if (!checkResults.backups.healthy && checkResults.backups.warning) {
      this.status.alerts.push({
        severity: 'WARNING',
        component: 'BACKUPS',
        message: checkResults.backups.warning,
        timestamp: new Date().toISOString(),
      });
    }

    // Data consistency alerts
    if (checkResults.dataConsistency.issuesFound > 0) {
      this.status.alerts.push({
        severity: 'WARNING',
        component: 'DATA_CONSISTENCY',
        message: `${checkResults.dataConsistency.issuesFound} data consistency issues found`,
        details: checkResults.dataConsistency.issues,
        timestamp: new Date().toISOString(),
      });
    }

    // Recovery readiness alerts
    if (!checkResults.recovery.ready) {
      this.status.alerts.push({
        severity: 'CRITICAL',
        component: 'RECOVERY',
        message: 'System is not ready for recovery',
        details: checkResults.recovery,
        timestamp: new Date().toISOString(),
      });
    }

    if (this.status.alerts.length > 0) {
      logger.warn('IntegrityHealthCheck: Alerts generated', {
        alertCount: this.status.alerts.length,
      });
    }
  }

  /**
   * Get current health status
   */
  getStatus() {
    return this.status;
  }

  /**
   * Get detailed health report
   */
  getDetailedReport() {
    if (!this.status.lastCheck) {
      return {
        message: 'No health check has been performed yet',
      };
    }

    return {
      timestamp: new Date().toISOString(),
      lastCheckTime: this.status.lastCheck.timestamp,
      health: this.status.lastCheck,
      alerts: this.status.alerts,
      overall: {
        healthy: !this.status.alerts.some(a => a.severity === 'CRITICAL'),
        alertCount: this.status.alerts.length,
      },
    };
  }
}

module.exports = IntegrityHealthCheck;
