/**
 * Phase 11 — Automated Backup Scheduler
 * 
 * Orchestrates database backups via cron:
 * - Full backups: Daily at 2 AM
 * - Incremental backups: Every hour
 * - Health checks: Every 6 hours
 * - Automatic retention cleanup
 * - Failure alerts and monitoring
 */

const cron = require('node-cron');
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const logger = require('../utils/logger');

class BackupScheduler {
  constructor(options = {}) {
    this.config = {
      BACKUP_DIR: options.backupDir || path.join(__dirname, '../../backups'),
      DB_PATH: options.dbPath || path.join(__dirname, '../../prolinkx.db'),
      FULL_BACKUP_SCHEDULE: options.fullBackupSchedule || '0 2 * * *', // 2 AM daily
      INCREMENTAL_SCHEDULE: options.incrementalSchedule || '0 * * * *', // Hourly
      HEALTH_CHECK_SCHEDULE: options.healthCheckSchedule || '0 */6 * * *', // Every 6 hours
      RETENTION_DAYS: options.retentionDays || 30,
      ...options,
    };

    this.tasks = {};
    this.status = {
      lastFullBackup: null,
      lastIncrementalBackup: null,
      lastHealthCheck: null,
      failureCount: 0,
      lastError: null,
    };

    this.ensureBackupDir();
  }

  /**
   * Ensure backup directory exists
   */
  ensureBackupDir() {
    if (!fs.existsSync(this.config.BACKUP_DIR)) {
      fs.mkdirSync(this.config.BACKUP_DIR, { recursive: true });
      logger.info(`BackupScheduler: Created backup directory: ${this.config.BACKUP_DIR}`);
    }
  }

  /**
   * Start all scheduled backup tasks
   */
  start() {
    try {
      logger.info('BackupScheduler: Starting backup scheduler...');

      // Full backup task
      this.tasks.fullBackup = cron.schedule(
        this.config.FULL_BACKUP_SCHEDULE,
        () => this.performFullBackup(),
        { name: 'BackupScheduler-FullBackup' }
      );
      logger.info(`BackupScheduler: Full backup scheduled: ${this.config.FULL_BACKUP_SCHEDULE}`);

      // Incremental backup task
      this.tasks.incrementalBackup = cron.schedule(
        this.config.INCREMENTAL_SCHEDULE,
        () => this.performIncrementalBackup(),
        { name: 'BackupScheduler-Incremental' }
      );
      logger.info(`BackupScheduler: Incremental backup scheduled: ${this.config.INCREMENTAL_SCHEDULE}`);

      // Health check task
      this.tasks.healthCheck = cron.schedule(
        this.config.HEALTH_CHECK_SCHEDULE,
        () => this.performHealthCheck(),
        { name: 'BackupScheduler-HealthCheck' }
      );
      logger.info(`BackupScheduler: Health check scheduled: ${this.config.HEALTH_CHECK_SCHEDULE}`);

      logger.info('✅ BackupScheduler: All tasks started');
      this.status.started = true;
    } catch (err) {
      logger.error('BackupScheduler: Failed to start scheduler', err);
      this.status.lastError = err.message;
      this.status.failureCount++;
    }
  }

  /**
   * Stop all scheduled tasks
   */
  stop() {
    try {
      logger.info('BackupScheduler: Stopping all backup tasks...');
      
      Object.values(this.tasks).forEach(task => {
        if (task) task.stop();
      });

      logger.info('✅ BackupScheduler: All tasks stopped');
      this.status.started = false;
    } catch (err) {
      logger.error('BackupScheduler: Error stopping tasks', err);
    }
  }

  /**
   * Perform full database backup
   */
  performFullBackup() {
    const timestamp = new Date().toISOString();
    try {
      logger.info('BackupScheduler: Starting full backup...');

      // Use backup script
      const backupScript = path.join(__dirname, '../../scripts/backup-db.js');
      const result = execSync(`node "${backupScript}" full`, {
        encoding: 'utf8',
        timeout: 300000, // 5 minutes
      });

      logger.info('BackupScheduler: Full backup completed', { timestamp });
      this.status.lastFullBackup = {
        timestamp,
        status: 'success',
      };

      this.status.failureCount = 0;

      // Cleanup old backups
      this.cleanupOldBackups();

      return true;
    } catch (err) {
      logger.error('BackupScheduler: Full backup failed', err);
      this.status.lastFullBackup = {
        timestamp,
        status: 'failed',
        error: err.message,
      };
      this.status.failureCount++;
      this.status.lastError = err.message;

      // Alert on repeated failures
      if (this.status.failureCount > 3) {
        logger.error('BackupScheduler: CRITICAL - Backup failures exceeded threshold', {
          failureCount: this.status.failureCount,
        });
      }

      return false;
    }
  }

  /**
   * Perform incremental backup (transaction log)
   */
  performIncrementalBackup() {
    const timestamp = new Date().toISOString();
    try {
      // Use backup script for incremental
      const backupScript = path.join(__dirname, '../../scripts/backup-db.js');
      const result = execSync(`node "${backupScript}" incremental`, {
        encoding: 'utf8',
        timeout: 60000, // 1 minute
      });

      logger.debug('BackupScheduler: Incremental backup completed', { timestamp });
      this.status.lastIncrementalBackup = {
        timestamp,
        status: 'success',
      };

      return true;
    } catch (err) {
      logger.warn('BackupScheduler: Incremental backup failed', err);
      this.status.lastIncrementalBackup = {
        timestamp,
        status: 'failed',
        error: err.message,
      };

      return false;
    }
  }

  /**
   * Perform health check on backups and DB
   */
  performHealthCheck() {
    const timestamp = new Date().toISOString();
    try {
      const health = {
        timestamp,
        database: this.checkDatabaseHealth(),
        backups: this.checkBackupHealth(),
      };

      logger.debug('BackupScheduler: Health check completed', health);
      this.status.lastHealthCheck = health;

      // Check for alerts
      if (!health.database.ok) {
        logger.warn('BackupScheduler: Database health check failed', health.database);
      }

      if (!health.backups.ok) {
        logger.warn('BackupScheduler: Backup health check failed', health.backups);
      }

      return health;
    } catch (err) {
      logger.error('BackupScheduler: Health check failed', err);
      this.status.lastHealthCheck = {
        timestamp,
        status: 'failed',
        error: err.message,
      };

      return null;
    }
  }

  /**
   * Check database health
   */
  checkDatabaseHealth() {
    try {
      const db = new Database(this.config.DB_PATH);

      // Integrity check
      const integrityCheck = db.prepare('PRAGMA integrity_check').get();
      const isHealthy = integrityCheck.integrity_check === 'ok';

      // Get table count
      const tableCount = db.prepare(
        `SELECT COUNT(*) as count FROM sqlite_master WHERE type='table'`
      ).get().count;

      // Check for foreign key errors
      const fkErrors = db.prepare('PRAGMA foreign_key_check').all().length;

      db.close();

      return {
        ok: isHealthy && fkErrors === 0,
        healthy: isHealthy,
        tableCount,
        foreignKeyErrors: fkErrors,
      };
    } catch (err) {
      logger.error('BackupScheduler: Database health check error', err);
      return {
        ok: false,
        error: err.message,
      };
    }
  }

  /**
   * Check backup health
   */
  checkBackupHealth() {
    try {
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
          ok: false,
          backupCount: 0,
          warning: 'No backups found',
        };
      }

      const latestBackup = files[0];
      const age = (Date.now() - latestBackup.modified) / (1000 * 60 * 60); // Hours
      const alertThreshold = 28; // hours

      return {
        ok: age < alertThreshold,
        backupCount: files.length,
        latestBackup: latestBackup.name,
        latestBackupAgeHours: age.toFixed(2),
        totalSize: (files.reduce((sum, f) => sum + f.size, 0) / 1024 / 1024).toFixed(2),
        warning: age > alertThreshold ? `Latest backup is ${age.toFixed(2)} hours old` : null,
      };
    } catch (err) {
      logger.error('BackupScheduler: Backup health check error', err);
      return {
        ok: false,
        error: err.message,
      };
    }
  }

  /**
   * Clean up old backups based on retention policy
   */
  cleanupOldBackups() {
    try {
      const files = fs.readdirSync(this.config.BACKUP_DIR);
      const now = Date.now();
      const retentionMs = this.config.RETENTION_DAYS * 24 * 60 * 60 * 1000;

      let deletedCount = 0;
      for (const file of files) {
        const filepath = path.join(this.config.BACKUP_DIR, file);
        const stat = fs.statSync(filepath);
        const age = now - stat.mtime.getTime();

        if (age > retentionMs) {
          fs.unlinkSync(filepath);
          deletedCount++;
          logger.debug('BackupScheduler: Deleted old backup', { file, ageHours: (age / (1000 * 60 * 60)).toFixed(2) });
        }
      }

      if (deletedCount > 0) {
        logger.info(`BackupScheduler: Cleanup removed ${deletedCount} old backups`);
      }
    } catch (err) {
      logger.warn('BackupScheduler: Cleanup failed', err);
    }
  }

  /**
   * Get current scheduler status
   */
  getStatus() {
    return {
      ...this.status,
      config: {
        fullBackupSchedule: this.config.FULL_BACKUP_SCHEDULE,
        incrementalSchedule: this.config.INCREMENTAL_SCHEDULE,
        healthCheckSchedule: this.config.HEALTH_CHECK_SCHEDULE,
        retentionDays: this.config.RETENTION_DAYS,
      },
    };
  }

  /**
   * Manually trigger full backup
   */
  async triggerFullBackup() {
    logger.info('BackupScheduler: Manual full backup triggered');
    return this.performFullBackup();
  }

  /**
   * Manually trigger health check
   */
  async triggerHealthCheck() {
    logger.info('BackupScheduler: Manual health check triggered');
    return this.performHealthCheck();
  }
}

module.exports = BackupScheduler;
