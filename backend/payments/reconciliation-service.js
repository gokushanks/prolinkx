/**
 * STEP 12: Reconciliation Service
 * 
 * Automatically processes failed/retry queue events
 * Ensures eventual consistency for split-brain scenarios where:
 * - Stripe confirms transaction but DB write fails
 * - Webhook arrives but processing crashes
 * - Network partitions during critical operations
 * 
 * Runs periodically and:
 * 1. Identifies orphaned transactions
 * 2. Retries failed webhooks with exponential backoff
 * 3. Reconciles Stripe vs local state
 * 4. Sends alerts for manual intervention
 */

const logger = require('../utils/logger');
const store = require('../store');
const db = require('../db');
const stripe = require('./stripe-client');
const idempotencyManager = require('./idempotency-manager');

// Interval for reconciliation job (in milliseconds)
const RECONCILIATION_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

// Max retries before manual intervention required
const MAX_RETRY_ATTEMPTS = 5;

// Exponential backoff: wait = baseWait * (2 ^ retryCount)
const RETRY_BASE_DELAY_MS = 30 * 1000; // 30 seconds

let reconciliationTimer = null;

/**
 * Start the reconciliation service
 * Should be called on server startup
 */
function startReconciliationService() {
  if (reconciliationTimer) {
    logger.warn({ event: 'reconciliation_already_active' });
    return;
  }

  logger.info({
    event: 'reconciliation_service_started',
    interval: RECONCILIATION_INTERVAL_MS
  });

  // Run immediately, then on interval
  performReconciliation().catch(err => {
    logger.error({
      event: 'reconciliation_error',
      error: err.message
    });
  });

  reconciliationTimer = setInterval(() => {
    performReconciliation().catch(err => {
      logger.error({
        event: 'reconciliation_error',
        error: err.message
      });
    });
  }, RECONCILIATION_INTERVAL_MS);

  // Allow graceful cleanup
  if (reconciliationTimer.unref) {
    reconciliationTimer.unref();
  }
}

/**
 * Stop the reconciliation service
 */
function stopReconciliationService() {
  if (reconciliationTimer) {
    clearInterval(reconciliationTimer);
    reconciliationTimer = null;
    logger.info({ event: 'reconciliation_service_stopped' });
  }
}

/**
 * Main reconciliation logic
 */
async function performReconciliation() {
  logger.debug({ event: 'reconciliation_cycle_started' });

  try {
    // PHASE 1: Retry failed webhooks
    await reconcileFailedWebhooks();

    // PHASE 2: Check for orphaned Stripe transactions
    await reconcileOrphanedTransactions();

    // PHASE 3: Verify escrow ledger consistency
    await reconcileEscrowLedger();

    // PHASE 4: Clean up expired idempotency keys
    await cleanupExpiredIdempotencyKeys();

    logger.debug({ event: 'reconciliation_cycle_completed' });

  } catch (err) {
    logger.error({
      event: 'reconciliation_critical_error',
      error: err.message,
      stack: err.stack
    });
  }
}

/**
 * PHASE 1: Retry failed webhooks from the queue
 */
async function reconcileFailedWebhooks() {
  try {
    const failedWebhooks = store.getUnprocessedWebhooks ? 
      store.getUnprocessedWebhooks() : 
      [];

    if (failedWebhooks.length === 0) {
      logger.debug({ event: 'no_failed_webhooks' });
      return;
    }

    logger.info({
      event: 'reconciling_failed_webhooks',
      count: failedWebhooks.length
    });

    for (const webhook of failedWebhooks) {
      await retryFailedWebhook(webhook);
    }

  } catch (err) {
    logger.error({
      event: 'failed_webhook_reconciliation_error',
      error: err.message
    });
  }
}

/**
 * Retry a single failed webhook with backoff
 */
async function retryFailedWebhook(webhook) {
  try {
    // Check retry limit
    if (webhook.retryCount >= MAX_RETRY_ATTEMPTS) {
      logger.warn({
        event: 'webhook_max_retries_exceeded',
        webhookId: webhook.id,
        eventId: webhook.eventId,
        retryCount: webhook.retryCount
      });

      // Alert for manual intervention
      notifyManualIntervention({
        type: 'webhook_max_retries',
        webhookId: webhook.id,
        eventId: webhook.eventId,
        error: webhook.error
      });

      return;
    }

    // Calculate backoff delay
    const delayMs = RETRY_BASE_DELAY_MS * Math.pow(2, webhook.retryCount);
    const timeSinceCreated = Date.now() - new Date(webhook.createdAt).getTime();

    if (timeSinceCreated < delayMs) {
      logger.debug({
        event: 'webhook_retry_backoff_active',
        eventId: webhook.eventId,
        nextRetryIn: delayMs - timeSinceCreated
      });
      return;
    }

    logger.info({
      event: 'webhook_retry_attempt',
      eventId: webhook.eventId,
      retryCount: webhook.retryCount
    });

    // Reconstruct and reprocess webhook
    const payload = typeof webhook.payload === 'string' ?
      JSON.parse(webhook.payload) :
      webhook.payload;

    const eventType = webhook.eventType;

    // Reprocess based on event type
    let success = false;
    if (eventType === 'payment_intent.succeeded') {
      success = await retryPaymentIntentWebhook(payload);
    } else if (eventType === 'charge.refunded') {
      success = await retryChargeRefundedWebhook(payload);
    } else if (eventType === 'payout.paid') {
      success = await retryPayoutPaidWebhook(payload);
    }

    if (success) {
      // Mark as processed
      store.markWebhookProcessed(webhook.id);
      logger.info({
        event: 'webhook_retry_succeeded',
        eventId: webhook.eventId
      });
    } else {
      // Increment retry count and try next time
      store.incrementWebhookRetry(webhook.id);
    }

  } catch (err) {
    logger.error({
      event: 'webhook_retry_error',
      webhookId: webhook.id,
      eventId: webhook.eventId,
      error: err.message
    });

    store.incrementWebhookRetry(webhook.id);
  }
}

/**
 * Retry payment_intent.succeeded webhook
 */
async function retryPaymentIntentWebhook(payload) {
  try {
    const pi = payload.object || payload;
    const { contractId, userId } = pi.metadata || {};

    if (!contractId || !userId) {
      logger.warn({ event: 'webhook_retry_missing_metadata' });
      return false;
    }

    const contract = store.getContract(contractId);
    if (!contract) {
      logger.warn({ event: 'webhook_retry_contract_not_found', contractId });
      return false;
    }

    // Check if already recorded
    const idempotencyKey = idempotencyManager.generateIdempotencyKey(
      'process_stripe_payment',
      `contract_${contractId}`,
      { paymentIntentId: pi.id }
    );

    const existing = idempotencyManager.lookupIdempotencyKey(idempotencyKey);
    if (existing.isProcessed) {
      logger.debug({ event: 'webhook_retry_already_processed', contractId });
      return true;
    }

    // Record escrow deposit
    store.recordEscrowDeposit({
      contractId,
      amount: pi.amount,
      stripePaymentIntentId: pi.id,
      type: 'DEPOSIT',
      status: 'CONFIRMED'
    });

    store.recordStatusChange(
      contractId,
      'ESCROW_FUNDED',
      'Deposit confirmed via retry reconciliation',
      userId
    );

    idempotencyManager.recordIdempotencyKeySuccess(idempotencyKey, {
      paymentIntentId: pi.id,
      amount: pi.amount
    });

    return true;

  } catch (err) {
    logger.error({
      event: 'payment_intent_retry_error',
      error: err.message
    });
    return false;
  }
}

/**
 * Retry charge.refunded webhook
 */
async function retryChargeRefundedWebhook(payload) {
  try {
    const charge = payload.object || payload;

    if (!charge.metadata || !charge.metadata.contractId) {
      return false;
    }

    const existing = db.prepare(`
      SELECT 1 FROM escrow_transactions 
      WHERE txHash = ? AND type = 'REFUND'
    `).get(charge.id);

    if (existing) {
      return true; // Already recorded
    }

    store.recordEscrowDeposit({
      contractId: charge.metadata.contractId,
      amount: charge.amount_refunded || 0,
      stripePaymentIntentId: charge.payment_intent,
      txRef: charge.id,
      type: 'REFUND',
      status: 'CONFIRMED'
    });

    return true;

  } catch (err) {
    logger.error({ event: 'charge_refunded_retry_error', error: err.message });
    return false;
  }
}

/**
 * Retry payout.paid webhook
 */
async function retryPayoutPaidWebhook(payload) {
  try {
    const payout = payload.object || payload;

    if (!payout.metadata || !payout.metadata.contractId) {
      return false;
    }

    const existing = db.prepare(`
      SELECT 1 FROM escrow_transactions 
      WHERE txHash = ? AND type = 'RELEASE'
    `).get(payout.id);

    if (existing) {
      // Just update status if needed
      db.prepare(`
        UPDATE escrow_transactions 
        SET status = 'PAYOUT_CONFIRMED'
        WHERE txHash = ? AND type = 'RELEASE'
      `).run(payout.id);
      return true;
    }

    return true;

  } catch (err) {
    logger.error({ event: 'payout_paid_retry_error', error: err.message });
    return false;
  }
}

/**
 * PHASE 2: Check for orphaned Stripe transactions
 * Find transactions in Stripe but not recorded locally
 */
async function reconcileOrphanedTransactions() {
  try {
    // Get recent payment intents from Stripe
    const paymentIntents = await stripe.paymentIntents.list({
      limit: 100,
      created: {
        gte: Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000)
      }
    });

    for (const pi of paymentIntents.data) {
      if (pi.status !== 'succeeded') continue;

      const { contractId, userId } = pi.metadata || {};
      if (!contractId || !userId) continue;

      // Check if recorded locally
      const recorded = db.prepare(`
        SELECT 1 FROM escrow_transactions 
        WHERE stripePaymentIntentId = ?
      `).get(pi.id);

      if (!recorded) {
        logger.warn({
          event: 'orphaned_stripe_transaction_found',
          paymentIntentId: pi.id,
          contractId,
          amount: pi.amount
        });

        // Mark for manual review
        notifyManualIntervention({
          type: 'orphaned_stripe_transaction',
          paymentIntentId: pi.id,
          contractId,
          amount: pi.amount
        });
      }
    }

  } catch (err) {
    logger.error({
      event: 'orphaned_transaction_check_error',
      error: err.message
    });
  }
}

/**
 * PHASE 3: Verify escrow ledger consistency
 * Check for:
 * - Double payments on same milestone
 * - Status inconsistencies
 * - Missing counterpart transactions
 */
async function reconcileEscrowLedger() {
  try {
    // Check for duplicate payments on same milestone
    const duplicates = db.prepare(`
      SELECT milestoneId, COUNT(*) as count, SUM(amount) as totalAmount
      FROM escrow_transactions
      WHERE type = 'RELEASE' AND status = 'CONFIRMED'
      GROUP BY milestoneId
      HAVING count > 1
    `).all();

    for (const dup of duplicates) {
      logger.error({
        event: 'duplicate_milestone_release_detected',
        milestoneId: dup.milestoneId,
        releaseCount: dup.count,
        totalReleased: dup.totalAmount
      });

      notifyManualIntervention({
        type: 'duplicate_milestone_release',
        milestoneId: dup.milestoneId,
        releaseCount: dup.count,
        totalAmount: dup.totalAmount
      });
    }

    // Check for refunds without matching deposits
    const orphanRefunds = db.prepare(`
      SELECT DISTINCT r.contractId, r.stripePaymentIntentId
      FROM escrow_transactions r
      WHERE r.type = 'REFUND'
        AND r.status = 'CONFIRMED'
        AND r.stripePaymentIntentId NOT IN (
          SELECT stripePaymentIntentId 
          FROM escrow_transactions d
          WHERE d.type = 'DEPOSIT' AND d.status = 'CONFIRMED'
        )
    `).all();

    for (const refund of orphanRefunds) {
      logger.warn({
        event: 'refund_without_deposit',
        contractId: refund.contractId,
        paymentIntentId: refund.stripePaymentIntentId
      });
    }

  } catch (err) {
    logger.error({
      event: 'escrow_ledger_check_error',
      error: err.message
    });
  }
}

/**
 * PHASE 4: Clean up expired idempotency keys
 * Removes old entries to prevent table bloat
 */
async function cleanupExpiredIdempotencyKeys() {
  try {
    db.prepare(`
      DELETE FROM idempotency_keys 
      WHERE expiresAt < datetime('now')
        AND (status = 'successful' OR status = 'failed')
    `).run();

    db.prepare(`
      DELETE FROM event_deduplication 
      WHERE expiresAt < datetime('now')
    `).run();

    db.prepare(`
      DELETE FROM operation_locks 
      WHERE expiresAt < datetime('now')
    `).run();

    logger.debug({ event: 'expired_records_cleaned' });

  } catch (err) {
    logger.error({
      event: 'idempotency_cleanup_error',
      error: err.message
    });
  }
}

/**
 * Notify operators of issues requiring manual intervention
 */
function notifyManualIntervention(issue) {
  try {
    logger.error({
      event: 'MANUAL_INTERVENTION_REQUIRED',
      issue: issue.type,
      details: issue,
      timestamp: new Date().toISOString()
    });

    // TODO: Integrate with alerting system (e.g., Sentry, PagerDuty)
    // Example:
    // if (global.alertingService) {
    //   global.alertingService.alert({
    //     severity: 'critical',
    //     title: `Manual intervention required: ${issue.type}`,
    //     message: JSON.stringify(issue)
    //   });
    // }

  } catch (err) {
    logger.error({
      event: 'notification_error',
      error: err.message
    });
  }
}

/**
 * Get reconciliation stats
 */
function getReconciliationStats() {
  try {
    const failedWebhooks = db.prepare(`
      SELECT COUNT(*) as count FROM failed_webhooks 
      WHERE processedAt IS NULL
    `).get();

    const pendingOperations = db.prepare(`
      SELECT COUNT(*) as count FROM idempotency_keys 
      WHERE status = 'pending' AND expiresAt > datetime('now')
    `).get();

    const duplicatePayments = db.prepare(`
      SELECT COUNT(*) as count FROM escrow_transactions 
      WHERE type = 'RELEASE' 
      GROUP BY milestoneId 
      HAVING COUNT(*) > 1
    `).all();

    return {
      failedWebhooks: failedWebhooks.count,
      pendingOperations: pendingOperations.count,
      duplicatePayments: duplicatePayments.length,
      lastRunAt: new Date().toISOString()
    };

  } catch (err) {
    logger.error({
      event: 'stats_retrieval_error',
      error: err.message
    });
    return null;
  }
}

module.exports = {
  startReconciliationService,
  stopReconciliationService,
  performReconciliation,
  getReconciliationStats
};
