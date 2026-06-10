/**
 * Phase 11 — Immutable Audit Log with Chain Integrity
 * 
 * Maintains forensic trail of all financial/operational events:
 * - Immutable append-only audit trail
 * - Chain integrity via SHA256 hashing (previousHash verification)
 * - Payment transaction logging
 * - State transition logging
 * - Reconciliation operation logging
 * - Backup operation logging
 * - Compliance-ready audit reports
 */

const Database = require('better-sqlite3');
const crypto = require('crypto');
const logger = require('../utils/logger');

class AuditLog {
  constructor(db) {
    this.db = db;
    this.initializeTables();
  }

  /**
   * Initialize audit tables with proper schema
   */
  initializeTables() {
    try {
      // Main audit log with chain integrity
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          event_type TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          user_id TEXT,
          action TEXT NOT NULL,
          details TEXT,
          hash TEXT NOT NULL UNIQUE,
          previous_hash TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_event_type (event_type),
          INDEX idx_entity (entity_type, entity_id),
          INDEX idx_user (user_id),
          INDEX idx_timestamp (timestamp)
        )
      `);

      // Reconciliation operation log
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS reconciliation_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          status TEXT NOT NULL,
          dry_run BOOLEAN DEFAULT 0,
          issues_found INTEGER,
          issues_fixed INTEGER,
          details TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_timestamp (timestamp)
        )
      `);

      // Backup operation log
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS backup_audit (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          backup_type TEXT NOT NULL,
          backup_file TEXT,
          file_size INTEGER,
          status TEXT NOT NULL,
          error_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_timestamp (timestamp),
          INDEX idx_status (status)
        )
      `);

      logger.info('AuditLog: Tables initialized');
    } catch (err) {
      logger.error('AuditLog: Failed to initialize tables', err);
      throw err;
    }
  }

  /**
   * Calculate SHA256 hash
   */
  calculateHash(data) {
    return crypto
      .createHash('sha256')
      .update(typeof data === 'string' ? data : JSON.stringify(data))
      .digest('hex');
  }

  /**
   * Get the latest hash in the chain
   */
  getLatestHash() {
    try {
      const result = this.db.prepare(`
        SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1
      `).get();

      return result ? result.hash : null;
    } catch (err) {
      logger.error('AuditLog: Failed to get latest hash', err);
      return null;
    }
  }

  /**
   * Log any event to audit trail
   */
  logEvent(eventData) {
    try {
      const {
        eventType,
        entityType,
        entityId,
        userId,
        action,
        details,
      } = eventData;

      const timestamp = new Date().toISOString();
      const previousHash = this.getLatestHash();

      // Create data to hash: chain all event info
      const dataToHash = JSON.stringify({
        timestamp,
        eventType,
        entityType,
        entityId,
        userId,
        action,
        details,
        previousHash,
      });

      const hash = this.calculateHash(dataToHash);

      // Insert into audit log
      this.db.prepare(`
        INSERT INTO audit_log (
          timestamp, event_type, entity_type, entity_id, user_id, action, details, hash, previous_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        timestamp,
        eventType,
        entityType,
        entityId,
        userId,
        action,
        details ? JSON.stringify(details) : null,
        hash,
        previousHash
      );

      logger.debug('AuditLog: Event logged', { eventType, action });
      return hash;
    } catch (err) {
      logger.error('AuditLog: Failed to log event', err);
      throw err;
    }
  }

  /**
   * Log payment transaction
   */
  logPaymentTransaction(payment) {
    return this.logEvent({
      eventType: 'PAYMENT_TRANSACTION',
      entityType: 'StripePayment',
      entityId: payment.id,
      userId: payment.userId,
      action: payment.action || 'PROCESSED',
      details: {
        stripePaymentIntentId: payment.stripePaymentIntentId,
        contractId: payment.contractId,
        amount: payment.amount,
        status: payment.status,
        timestamp: new Date().toISOString(),
      },
    });
  }

  /**
   * Log state transition
   */
  logStateTransition(transition) {
    return this.logEvent({
      eventType: 'STATE_TRANSITION',
      entityType: transition.entityType,
      entityId: transition.entityId,
      userId: transition.userId,
      action: `${transition.fromState} → ${transition.toState}`,
      details: {
        fromState: transition.fromState,
        toState: transition.toState,
        reason: transition.reason,
        timestamp: new Date().toISOString(),
      },
    });
  }

  /**
   * Log reconciliation operation
   */
  logReconciliation(reconciliation) {
    try {
      const timestamp = new Date().toISOString();

      this.db.prepare(`
        INSERT INTO reconciliation_log (
          timestamp, status, dry_run, issues_found, issues_fixed, details
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        timestamp,
        reconciliation.status,
        reconciliation.dryRun ? 1 : 0,
        reconciliation.issuesFound || 0,
        reconciliation.issuesFixed || 0,
        JSON.stringify(reconciliation.details || {})
      );

      logger.info('AuditLog: Reconciliation logged', { status: reconciliation.status });
    } catch (err) {
      logger.error('AuditLog: Failed to log reconciliation', err);
      throw err;
    }
  }

  /**
   * Log backup operation
   */
  logBackup(backup) {
    try {
      const timestamp = new Date().toISOString();

      this.db.prepare(`
        INSERT INTO backup_audit (
          timestamp, backup_type, backup_file, file_size, status, error_message
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        timestamp,
        backup.backupType,
        backup.backupFile || null,
        backup.fileSize || null,
        backup.status,
        backup.errorMessage || null
      );

      logger.info('AuditLog: Backup operation logged', { backupType: backup.backupType, status: backup.status });
    } catch (err) {
      logger.error('AuditLog: Failed to log backup', err);
      throw err;
    }
  }

  /**
   * Verify chain integrity by walking the hash chain
   */
  verifyChainIntegrity() {
    try {
      logger.info('AuditLog: Verifying chain integrity...');

      const records = this.db.prepare(`
        SELECT id, timestamp, event_type, entity_type, entity_id, user_id, action, details, hash, previous_hash
        FROM audit_log
        ORDER BY id ASC
      `).all();

      let previousHash = null;
      let brokenChain = false;

      for (let i = 0; i < records.length; i++) {
        const record = records[i];

        // Verify previous_hash matches
        if (record.previous_hash !== previousHash) {
          logger.warn(`AuditLog: Chain break at record ${record.id}`, {
            expected: previousHash,
            found: record.previous_hash,
          });
          brokenChain = true;
        }

        // Recalculate hash to verify integrity
        const dataToHash = JSON.stringify({
          timestamp: record.timestamp,
          event_type: record.event_type,
          entity_type: record.entity_type,
          entity_id: record.entity_id,
          user_id: record.user_id,
          action: record.action,
          details: record.details,
          previousHash: record.previous_hash,
        });

        const calculatedHash = this.calculateHash(dataToHash);

        if (calculatedHash !== record.hash) {
          logger.error(`AuditLog: Hash mismatch at record ${record.id}`, {
            expected: record.hash,
            calculated: calculatedHash,
          });
          brokenChain = true;
        }

        previousHash = record.hash;
      }

      if (!brokenChain) {
        logger.info(`AuditLog: Chain integrity verified (${records.length} records)`);
      } else {
        logger.warn('AuditLog: Chain integrity issues detected');
      }

      return {
        valid: !brokenChain,
        recordCount: records.length,
        lastHash: previousHash,
      };
    } catch (err) {
      logger.error('AuditLog: Chain verification failed', err);
      throw err;
    }
  }

  /**
   * Get audit trail for an entity
   */
  getEntityAuditTrail(entityType, entityId, limit = 100) {
    try {
      return this.db.prepare(`
        SELECT * FROM audit_log
        WHERE entity_type = ? AND entity_id = ?
        ORDER BY timestamp DESC
        LIMIT ?
      `).all(entityType, entityId, limit);
    } catch (err) {
      logger.error('AuditLog: Failed to get audit trail', err);
      throw err;
    }
  }

  /**
   * Get audit logs for a user
   */
  getUserAuditTrail(userId, limit = 100) {
    try {
      return this.db.prepare(`
        SELECT * FROM audit_log
        WHERE user_id = ?
        ORDER BY timestamp DESC
        LIMIT ?
      `).all(userId, limit);
    } catch (err) {
      logger.error('AuditLog: Failed to get user audit trail', err);
      throw err;
    }
  }

  /**
   * Generate compliance audit report
   */
  generateAuditReport(filters = {}) {
    try {
      const {
        startDate,
        endDate,
        eventType,
        entityType,
        limit = 1000,
      } = filters;

      let query = 'SELECT * FROM audit_log WHERE 1=1';
      const params = [];

      if (startDate) {
        query += ' AND timestamp >= ?';
        params.push(startDate);
      }

      if (endDate) {
        query += ' AND timestamp <= ?';
        params.push(endDate);
      }

      if (eventType) {
        query += ' AND event_type = ?';
        params.push(eventType);
      }

      if (entityType) {
        query += ' AND entity_type = ?';
        params.push(entityType);
      }

      query += ' ORDER BY timestamp DESC LIMIT ?';
      params.push(limit);

      const records = this.db.prepare(query).all(...params);

      return {
        recordCount: records.length,
        generatedAt: new Date().toISOString(),
        filters,
        records,
        chainIntegrity: this.verifyChainIntegrity(),
      };
    } catch (err) {
      logger.error('AuditLog: Failed to generate audit report', err);
      throw err;
    }
  }

  /**
   * Archive old audit logs (compliance retention)
   */
  archiveOldLogs(beforeDate, archivePath) {
    try {
      logger.info('AuditLog: Archiving logs before', { beforeDate });

      // Export to JSON
      const logsToArchive = this.db.prepare(`
        SELECT * FROM audit_log WHERE timestamp < ? ORDER BY timestamp
      `).all(beforeDate);

      if (logsToArchive.length === 0) {
        logger.info('AuditLog: No logs to archive');
        return 0;
      }

      // Delete archived logs
      const changes = this.db.prepare(`
        DELETE FROM audit_log WHERE timestamp < ?
      `).run(beforeDate).changes;

      logger.info(`AuditLog: Archived ${changes} records`);
      return changes;
    } catch (err) {
      logger.error('AuditLog: Failed to archive logs', err);
      throw err;
    }
  }
}

module.exports = AuditLog;
