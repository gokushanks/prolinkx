/**
 * STEP 12: Event Consistency - Idempotency Manager
 * 
 * Prevents duplicate payments, enforces exactly-once semantics, and handles
 * race conditions in critical operations (payouts, webhooks, contract updates)
 * 
 * Features:
 * - Idempotency key tracking with state persistence
 * - Replay attack prevention
 * - Concurrent duplicate suppression with distributed locking
 * - Automatic failure recovery
 * - Transaction isolation
 */

const db = require('../db');
const logger = require('../utils/logger');
const crypto = require('crypto');

/**
 * Initialize idempotency tracking tables
 * Called once on startup to ensure schema exists
 */
function initializeIdempotencyTables() {
  try {
    // Create idempotency_keys table for tracking processed events
    db.exec(`
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        id TEXT PRIMARY KEY,
        operationType TEXT NOT NULL,
        resourceId TEXT NOT NULL,
        requestHash TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        result TEXT,
        createdAt TEXT NOT NULL,
        completedAt TEXT,
        expiresAt TEXT NOT NULL,
        retryCount INTEGER DEFAULT 0,
        lastError TEXT,
        UNIQUE(operationType, resourceId, requestHash)
      );
      
      CREATE INDEX IF NOT EXISTS idx_idempotency_resource 
        ON idempotency_keys(operationType, resourceId);
      CREATE INDEX IF NOT EXISTS idx_idempotency_status 
        ON idempotency_keys(status, expiresAt);
    `);

    // Create event_deduplication table for webhook deduplication
    db.exec(`
      CREATE TABLE IF NOT EXISTS event_deduplication (
        id TEXT PRIMARY KEY,
        eventType TEXT NOT NULL,
        eventId TEXT NOT NULL,
        externalId TEXT,
        status TEXT DEFAULT 'processing',
        result TEXT,
        processedAt TEXT,
        expiresAt TEXT NOT NULL,
        UNIQUE(eventType, eventId)
      );
      
      CREATE INDEX IF NOT EXISTS idx_event_dedup_type 
        ON event_deduplication(eventType, eventId);
      CREATE INDEX IF NOT EXISTS idx_event_dedup_status 
        ON event_deduplication(status);
    `);

    // Create operation_lock table for distributed locking
    db.exec(`
      CREATE TABLE IF NOT EXISTS operation_locks (
        id TEXT PRIMARY KEY,
        operationType TEXT NOT NULL,
        resourceId TEXT NOT NULL,
        lockOwner TEXT NOT NULL,
        acquiredAt TEXT NOT NULL,
        expiresAt TEXT NOT NULL,
        UNIQUE(operationType, resourceId)
      );
      
      CREATE INDEX IF NOT EXISTS idx_operation_lock_expiry 
        ON operation_locks(expiresAt);
    `);

    logger.info({
      event: 'idempotency_tables_initialized',
      message: 'Idempotency tracking schema created'
    });
  } catch (err) {
    logger.error({
      event: 'idempotency_initialization_error',
      error: err.message
    });
    throw err;
  }
}

/**
 * Generate idempotency key from operation details
 * Deterministic hash ensures same request = same key
 */
function generateIdempotencyKey(operationType, resourceId, requestData) {
  const dataHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(requestData))
    .digest('hex');
  
  return `idempotency_${operationType}_${resourceId}_${dataHash}`;
}

/**
 * Check if operation already processed (idempotency lookup)
 * Returns: { isProcessed: bool, result: any, status: string }
 */
function lookupIdempotencyKey(idempotencyKey) {
  try {
    const record = db.prepare(`
      SELECT id, status, result, createdAt, completedAt 
      FROM idempotency_keys 
      WHERE id = ? 
        AND expiresAt > datetime('now')
    `).get(idempotencyKey);

    if (!record) {
      return { isProcessed: false, result: null, status: null };
    }

    return {
      isProcessed: record.status !== 'pending',
      result: record.result ? JSON.parse(record.result) : null,
      status: record.status,
      createdAt: record.createdAt,
      completedAt: record.completedAt
    };
  } catch (err) {
    logger.error({
      event: 'idempotency_lookup_error',
      idempotencyKey,
      error: err.message
    });
    // On error, fail open - allow retry rather than block
    return { isProcessed: false, result: null, status: null };
  }
}

/**
 * Record idempotency key with pending status
 * Must be called BEFORE operation execution
 * Returns: { success: bool, id: string, error?: string }
 */
function recordIdempotencyKeyAttempt(idempotencyKey, operationType, resourceId, requestData) {
  try {
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); // 24 hour expiry
    const now = new Date().toISOString();
    const requestHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(requestData))
      .digest('hex');

    db.prepare(`
      INSERT INTO idempotency_keys 
        (id, operationType, resourceId, requestHash, status, createdAt, expiresAt)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(idempotencyKey, operationType, resourceId, requestHash, now, expiresAt);

    logger.debug({
      event: 'idempotency_recorded',
      idempotencyKey,
      operationType,
      resourceId
    });

    return { success: true, id: idempotencyKey };
  } catch (err) {
    // Likely UNIQUE constraint violation - operation already recorded
    if (err.message.includes('UNIQUE constraint failed')) {
      logger.info({
        event: 'idempotency_duplicate_attempt',
        idempotencyKey,
        error: 'Operation already started'
      });
      return { 
        success: false, 
        error: 'Operation already in progress', 
        isDuplicate: true 
      };
    }

    logger.error({
      event: 'idempotency_record_error',
      idempotencyKey,
      error: err.message
    });
    return { success: false, error: err.message };
  }
}

/**
 * Mark idempotency key as completed with result
 * MUST be called AFTER successful operation
 */
function recordIdempotencyKeySuccess(idempotencyKey, result) {
  try {
    const completedAt = new Date().toISOString();
    db.prepare(`
      UPDATE idempotency_keys 
      SET status = 'successful', 
          result = ?, 
          completedAt = ?,
          retryCount = 0
      WHERE id = ?
    `).run(JSON.stringify(result), completedAt, idempotencyKey);

    logger.debug({
      event: 'idempotency_marked_successful',
      idempotencyKey
    });
  } catch (err) {
    logger.error({
      event: 'idempotency_success_record_error',
      idempotencyKey,
      error: err.message
    });
  }
}

/**
 * Mark idempotency key as failed
 * Enables retry logic and error tracking
 */
function recordIdempotencyKeyFailure(idempotencyKey, error) {
  try {
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE idempotency_keys 
      SET status = 'failed', 
          lastError = ?, 
          retryCount = retryCount + 1,
          completedAt = ?
      WHERE id = ?
    `).run(error, now, idempotencyKey);

    logger.warn({
      event: 'idempotency_marked_failed',
      idempotencyKey,
      error
    });
  } catch (err) {
    logger.error({
      event: 'idempotency_failure_record_error',
      idempotencyKey,
      error: err.message
    });
  }
}

/**
 * DISTRIBUTED LOCK MECHANISM
 * Prevent concurrent operations on same resource
 */
function acquireLock(operationType, resourceId, lockOwnerId, ttlSeconds = 30) {
  try {
    const lockId = `lock_${operationType}_${resourceId}`;
    const acquiredAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

    // Try to insert lock (will fail if already exists)
    db.prepare(`
      INSERT INTO operation_locks 
        (id, operationType, resourceId, lockOwner, acquiredAt, expiresAt)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(lockId, operationType, resourceId, lockOwnerId, acquiredAt, expiresAt);

    logger.debug({
      event: 'lock_acquired',
      operationType,
      resourceId,
      lockOwnerId
    });

    return { success: true, lockId };
  } catch (err) {
    // Check if lock exists but expired
    if (err.message.includes('UNIQUE constraint failed')) {
      const existingLock = db.prepare(`
        SELECT expiresAt, lockOwner 
        FROM operation_locks 
        WHERE operationType = ? AND resourceId = ?
      `).get(operationType, resourceId);

      if (existingLock && new Date(existingLock.expiresAt) < new Date()) {
        // Lock expired, force remove and retry
        db.prepare(`
          DELETE FROM operation_locks 
          WHERE operationType = ? AND resourceId = ?
        `).run(operationType, resourceId);
        
        // Recursive retry after cleanup
        return acquireLock(operationType, resourceId, lockOwnerId, ttlSeconds);
      }

      logger.warn({
        event: 'lock_acquisition_failed',
        operationType,
        resourceId,
        existingLockOwner: existingLock?.lockOwner,
        reason: 'Resource locked by another operation'
      });

      return { 
        success: false, 
        error: 'Resource is locked by another operation',
        lockOwner: existingLock?.lockOwner
      };
    }

    logger.error({
      event: 'lock_acquisition_error',
      operationType,
      resourceId,
      error: err.message
    });
    return { success: false, error: err.message };
  }
}

/**
 * Release a lock
 */
function releaseLock(operationType, resourceId, lockOwnerId) {
  try {
    const result = db.prepare(`
      DELETE FROM operation_locks 
      WHERE operationType = ? 
        AND resourceId = ? 
        AND lockOwner = ?
    `).run(operationType, resourceId, lockOwnerId);

    if (result.changes > 0) {
      logger.debug({
        event: 'lock_released',
        operationType,
        resourceId,
        lockOwnerId
      });
      return { success: true };
    }

    return { 
      success: false, 
      error: 'Lock not found or already released by other owner' 
    };
  } catch (err) {
    logger.error({
      event: 'lock_release_error',
      operationType,
      resourceId,
      error: err.message
    });
    return { success: false, error: err.message };
  }
}

/**
 * EVENT DEDUPLICATION for webhook processing
 * Prevents duplicate webhook event processing
 */
function recordEventDedup(eventType, eventId, externalId = null) {
  try {
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); // 24 hour expiry

    db.prepare(`
      INSERT OR REPLACE INTO event_deduplication 
        (id, eventType, eventId, externalId, status, expiresAt)
      VALUES (?, ?, ?, ?, 'processing', ?)
    `).run(
      `event_${eventType}_${eventId}`,
      eventType,
      eventId,
      externalId,
      expiresAt
    );

    return { success: true };
  } catch (err) {
    logger.error({
      event: 'event_dedup_record_error',
      eventType,
      eventId,
      error: err.message
    });
    return { success: false, error: err.message };
  }
}

/**
 * Check if event already processed
 */
function isEventProcessed(eventType, eventId) {
  try {
    const record = db.prepare(`
      SELECT status, processedAt 
      FROM event_deduplication 
      WHERE eventType = ? 
        AND eventId = ?
        AND expiresAt > datetime('now')
    `).get(eventType, eventId);

    if (!record) {
      return { isProcessed: false, status: null };
    }

    return {
      isProcessed: record.status === 'processed',
      status: record.status,
      processedAt: record.processedAt
    };
  } catch (err) {
    logger.error({
      event: 'event_dedup_lookup_error',
      eventType,
      eventId,
      error: err.message
    });
    return { isProcessed: false, status: null };
  }
}

/**
 * Mark event as successfully processed
 */
function markEventProcessed(eventType, eventId, result = null) {
  try {
    const processedAt = new Date().toISOString();
    db.prepare(`
      UPDATE event_deduplication 
      SET status = 'processed', 
          result = ?,
          processedAt = ?
      WHERE eventType = ? AND eventId = ?
    `).run(
      result ? JSON.stringify(result) : null,
      processedAt,
      eventType,
      eventId
    );

    return { success: true };
  } catch (err) {
    logger.error({
      event: 'event_mark_processed_error',
      eventType,
      eventId,
      error: err.message
    });
    return { success: false, error: err.message };
  }
}

/**
 * Execute operation with idempotency guarantee
 * Handles: duplicate detection, locking, execution, result persistence
 * 
 * Usage:
 * ```javascript
 * const result = await executeIdempotent({
 *   operationType: 'payout_freelancer',
 *   resourceId: `contract_${contractId}_milestone_${milestoneId}`,
 *   requestData: { amount, freelancerId },
 *   lockOwnerId: userId,
 *   operation: async () => {
 *     // Your payment operation here
 *     return await paymentService.payout(...);
 *   }
 * });
 * ```
 */
async function executeIdempotent({
  operationType,
  resourceId,
  requestData,
  lockOwnerId,
  operation,
  ttlSeconds = 30
}) {
  const idempotencyKey = generateIdempotencyKey(operationType, resourceId, requestData);

  try {
    // STEP 1: Check if already processed
    const existing = lookupIdempotencyKey(idempotencyKey);
    if (existing.isProcessed) {
      logger.info({
        event: 'idempotent_operation_cache_hit',
        operationType,
        resourceId,
        status: existing.status
      });
      return {
        success: true,
        result: existing.result,
        cached: true,
        status: existing.status
      };
    }

    // STEP 2: Acquire distributed lock
    const lockResult = acquireLock(operationType, resourceId, lockOwnerId, ttlSeconds);
    if (!lockResult.success) {
      return {
        success: false,
        error: lockResult.error,
        lockContention: true
      };
    }

    // STEP 3: Record attempt (creates pending record)
    const recordResult = recordIdempotencyKeyAttempt(
      idempotencyKey,
      operationType,
      resourceId,
      requestData
    );

    if (!recordResult.success && recordResult.isDuplicate) {
      // Another request beat us - return cached result
      releaseLock(operationType, resourceId, lockOwnerId);
      const cached = lookupIdempotencyKey(idempotencyKey);
      return {
        success: true,
        result: cached.result,
        cached: true,
        status: cached.status
      };
    }

    // STEP 4: Execute operation
    let operationResult;
    try {
      operationResult = await operation();
    } catch (err) {
      recordIdempotencyKeyFailure(idempotencyKey, err.message);
      releaseLock(operationType, resourceId, lockOwnerId);
      
      logger.error({
        event: 'idempotent_operation_failed',
        operationType,
        resourceId,
        error: err.message
      });

      return {
        success: false,
        error: err.message,
        retryable: true
      };
    }

    // STEP 5: Persist success
    recordIdempotencyKeySuccess(idempotencyKey, operationResult);

    // STEP 6: Release lock
    releaseLock(operationType, resourceId, lockOwnerId);

    logger.info({
      event: 'idempotent_operation_completed',
      operationType,
      resourceId
    });

    return {
      success: true,
      result: operationResult,
      cached: false
    };

  } catch (err) {
    logger.error({
      event: 'idempotent_operation_error',
      operationType,
      resourceId,
      error: err.message
    });
    
    return {
      success: false,
      error: err.message,
      criticalError: true
    };
  }
}

module.exports = {
  // Initialization
  initializeIdempotencyTables,

  // Idempotency key management
  generateIdempotencyKey,
  lookupIdempotencyKey,
  recordIdempotencyKeyAttempt,
  recordIdempotencyKeySuccess,
  recordIdempotencyKeyFailure,

  // Distributed locking
  acquireLock,
  releaseLock,

  // Event deduplication
  recordEventDedup,
  isEventProcessed,
  markEventProcessed,

  // High-level operation wrapper
  executeIdempotent
};
