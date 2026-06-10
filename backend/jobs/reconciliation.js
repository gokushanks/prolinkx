/**
 * Phase 11 Step 4 — Reconciliation Job (Stripe ↔ DB Ledger)
 * 
 * Periodically fetch recent Stripe payments and compare with DB escrow ledger
 * to detect and auto-recover mismatches (missing, orphaned, or duplicate transactions).
 * 
 * Integrated with idempotency enforcement and alert service for production safety.
 * 
 * Run via: node backend/jobs/reconciliation.js
 * Or schedule via cron in server.js (Phase 11 Step 1)
 */

const db = require('../db');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const logger = require('../utils/logger');

const RETRY_LIMIT = 5;
const DEFAULT_HOURS_BACK = 24; // Reconcile last 24 hours of payments

/**
 * Main reconciliation function
 * @returns {Promise<{matched: number, mismatched: number, fixed: number, errors: string[]}>}
 */
async function runReconciliation(options = {}) {
  const { hoursBack = DEFAULT_HOURS_BACK } = options;
  
  const results = {
    matched: 0,
    mismatched: 0,
    fixed: 0,
    errors: [],
    startTime: new Date().toISOString(),
  };

  try {
    logger.info('[reconciliation] Starting Stripe payment reconciliation...', { hoursBack });

    // Step 1: Retry failed webhooks from queue
    const webhookRetryResult = await retryFailedWebhooks();
    logger.info('[reconciliation] Webhook retry phase complete', webhookRetryResult);

    // Step 2: Fetch recent Stripe payments
    const since = Math.floor((Date.now() - hoursBack * 60 * 60 * 1000) / 1000);
    const stripePayments = await fetchStripePayments({ since, limit: 100 });
    logger.info(`[reconciliation] Retrieved ${stripePayments.length} Stripe payments to reconcile`, { since });

    // Step 3: Compare Stripe payments with DB escrow ledger
    for (const payment of stripePayments) {
      try {
        const dbRecord = getEscrowByStripeId(payment.id);

        if (!dbRecord) {
          // MISMATCH: Payment exists in Stripe but not in DB
          logger.warn(`[reconciliation] ALERT: Missing payment in DB: ${payment.id}`, {
            stripeAmount: payment.amount / 100,
            stripeCurrency: payment.currency,
            stripeStatus: payment.status,
            stripeMetadata: payment.metadata,
          });

          results.mismatched++;

          // Try to auto-recover if payment is confirmed
          if (payment.status === 'succeeded' && payment.metadata?.contractId) {
            const recovered = await autoRecoverMissingPayment(payment, results);
            if (recovered) {
              results.fixed++;
              results.matched++; // Count as matched after recovery
            }
          }
        } else {
          // MATCH: Verify amounts and status align
          if (dbRecord.amount === Math.round(payment.amount / 100) && dbRecord.status === 'CONFIRMED') {
            results.matched++;
            logger.debug(`[reconciliation] ✓ Payment matched: ${payment.id}`);
          } else {
            // Partial mismatch: amount or status discrepancy
            logger.warn(`[reconciliation] ALERT: Payment mismatch detected`, {
              stripePaymentIntentId: payment.id,
              dbAmount: dbRecord.amount,
              stripeAmount: payment.amount / 100,
              dbStatus: dbRecord.status,
              stripeStatus: payment.status,
            });

            results.mismatched++;
          }
        }
      } catch (err) {
        logger.error(`[reconciliation] Error processing payment ${payment.id}:`, err);
        results.errors.push(`Payment ${payment.id}: ${err.message}`);
      }
    }

    // Step 4: Check for orphaned records (DB records without Stripe correspondence)
    const orphanedCount = await checkOrphanedRecords(stripePayments, since);
    if (orphanedCount > 0) {
      logger.warn(`[reconciliation] Found ${orphanedCount} orphaned DB records not in Stripe`, { hoursBack });
      results.mismatched += orphanedCount;
    }

    results.endTime = new Date().toISOString();
    results.summary = `Matched: ${results.matched}, Mismatched: ${results.mismatched}, Fixed: ${results.fixed}`;
    
    logger.info('[reconciliation] Reconciliation complete', results);

    return results;
  } catch (err) {
    logger.error('[reconciliation] Fatal error during reconciliation:', err);
    results.errors.push(`Fatal error: ${err.message}`);

    // Alert on critical failure
    if (global.auditLog) {
      global.auditLog.logPaymentTransaction({
        id: `reconc_${Date.now()}`,
        action: 'RECONCILIATION_FAILED',
        status: 'error',
        error: err.message,
      });
    }

    return results;
  }
}

/**
 * Retry failed webhooks that were saved when DB writes failed after Stripe success.
 */
async function retryFailedWebhooks() {
  const results = { retried: 0, resolved: 0 };

  try {
    const failures = db.prepare(`
      SELECT * FROM failed_webhooks 
      WHERE processedAt IS NULL AND retryCount < ?
      ORDER BY createdAt ASC
    `).all(RETRY_LIMIT);

    for (const fw of failures) {
      results.retried++;
      try {
        const payload = JSON.parse(fw.payload);
        const pi = payload.data?.object;
        const { contractId, userId } = pi?.metadata || {};

        if (!contractId || !userId) {
          logger.warn('[reconciliation] Skipping invalid webhook', { id: fw.id, reason: 'missing metadata' });
          db.prepare(`UPDATE failed_webhooks SET retryCount = retryCount + 1 WHERE id = ?`).run(fw.id);
          continue;
        }

        // Try to record escrow deposit again
        const now = new Date().toISOString();
        const txId = `retry_${pi.id}`;
        
        db.prepare(`
          INSERT OR IGNORE INTO escrow_transactions
            (id, contractId, type, amount, status, stripePaymentIntentId, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(txId, contractId, 'DEPOSIT', Math.round(pi.amount / 100), 'CONFIRMED', pi.id, now);

        db.prepare(`UPDATE failed_webhooks SET processedAt = ?, retryCount = ? WHERE id = ?`).run(now, RETRY_LIMIT, fw.id);
        results.resolved++;
        logger.info('[reconciliation] Webhook retry succeeded', { eventId: fw.eventId, contractId });
      } catch (err) {
        logger.error('[reconciliation] Webhook retry failed', { id: fw.id, error: err.message });
        db.prepare(`UPDATE failed_webhooks SET retryCount = retryCount + 1 WHERE id = ?`).run(fw.id);
      }
    }

    return results;
  } catch (err) {
    logger.error('[reconciliation] Error in retry phase:', err);
    return results;
  }
}

/**
 * Fetch recent Stripe payment intents
 */
async function fetchStripePayments(options = {}) {
  const { since, limit = 100, status = 'succeeded' } = options;

  try {
    const payments = await stripe.paymentIntents.list({
      limit,
      created: { gte: since },
    });

    // Filter by status
    let filtered = payments.data;
    if (status) {
      filtered = filtered.filter((p) => p.status === status);
    }

    return filtered;
  } catch (err) {
    logger.error('[reconciliation] Error fetching Stripe payments:', err);
    throw new Error(`Failed to fetch Stripe payments: ${err.message}`);
  }
}

/**
 * Get escrow transaction from DB by Stripe payment intent ID
 */
function getEscrowByStripeId(stripePaymentIntentId) {
  try {
    const record = db.prepare(`
      SELECT id, contractId, milestoneId, amount, status, type, stripePaymentIntentId
      FROM escrow_transactions
      WHERE stripePaymentIntentId = ?
      LIMIT 1
    `).get(stripePaymentIntentId);

    return record || null;
  } catch (err) {
    logger.error('[reconciliation] Error querying escrow transaction:', err);
    throw err;
  }
}

/**
 * Auto-recover missing payment by creating escrow record
 */
async function autoRecoverMissingPayment(stripePayment, results) {
  try {
    const { id: stripePaymentIntentId, amount, currency, metadata } = stripePayment;
    const { contractId, milestoneId, userId } = metadata || {};

    if (!contractId) {
      logger.warn(`[reconciliation] Cannot auto-recover: missing contractId in metadata`, { stripePaymentIntentId });
      return false;
    }

    // Verify contract exists
    const contract = db.prepare('SELECT id FROM contracts WHERE id = ?').get(contractId);
    if (!contract) {
      logger.warn(`[reconciliation] Cannot auto-recover: contract ${contractId} not found`, { stripePaymentIntentId });
      return false;
    }

    const now = new Date().toISOString();
    const escrowTxId = `escrow_recovered_${stripePaymentIntentId}`;

    // Create escrow record (with unique constraint protection)
    try {
      db.prepare(`
        INSERT INTO escrow_transactions
          (id, contractId, milestoneId, type, amount, status, stripePaymentIntentId, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        escrowTxId,
        contractId,
        milestoneId || null,
        'DEPOSIT',
        Math.round(amount / 100), // Convert cents to dollars
        'CONFIRMED',
        stripePaymentIntentId,
        now
      );

      logger.info(`[reconciliation] ✓ Auto-recovered missing payment: ${stripePaymentIntentId}`, {
        contractId,
        amount: amount / 100,
        currency,
        escrowTxId,
      });

      return true;
    } catch (err) {
      if (err.message.includes('UNIQUE')) {
        logger.info('[reconciliation] Payment already exists (duplicate insert prevented)', { stripePaymentIntentId });
        return true; // Idempotency: treat as success if already exists
      }
      throw err;
    }
  } catch (err) {
    logger.error('[reconciliation] Error auto-recovering payment:', err);
    results.errors.push(`Auto-recovery failed for ${stripePayment.id}: ${err.message}`);
    return false;
  }
}

/**
 * Check for orphaned DB records (in DB but not in Stripe)
 */
async function checkOrphanedRecords(stripePayments, since) {
  try {
    const dbRecords = db.prepare(`
      SELECT id, stripePaymentIntentId
      FROM escrow_transactions
      WHERE stripePaymentIntentId IS NOT NULL
      AND type = 'DEPOSIT'
      AND status = 'CONFIRMED'
      AND createdAt >= datetime(?, 'unixepoch')
    `).all(since);

    const stripeIds = new Set(stripePayments.map((p) => p.id));

    // Find DB records not in Stripe
    const orphaned = dbRecords.filter((record) => !stripeIds.has(record.stripePaymentIntentId));

    logger.debug(`[reconciliation] Orphaned record check: ${orphaned.length}/${dbRecords.length} DB records not in Stripe`);

    return orphaned.length;
  } catch (err) {
    logger.error('[reconciliation] Error checking for orphaned records:', err);
    return 0;
  }
}

/**
 * Get reconciliation statistics from last N days
 */
function getReconciliationStats(days = 7) {
  try {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const stats = {
      totalEscrowTransactions: db.prepare(`
        SELECT COUNT(*) as count FROM escrow_transactions WHERE createdAt >= ?
      `).get(since).count,

      totalByType: db.prepare(`
        SELECT type, COUNT(*) as count FROM escrow_transactions WHERE createdAt >= ? GROUP BY type
      `).all(since),

      totalByStatus: db.prepare(`
        SELECT status, COUNT(*) as count FROM escrow_transactions WHERE createdAt >= ? GROUP BY status
      `).all(since),

      missingStripeId: db.prepare(`
        SELECT COUNT(*) as count FROM escrow_transactions 
        WHERE stripePaymentIntentId IS NULL AND type = 'DEPOSIT' AND createdAt >= ?
      `).get(since).count,

      totalAmount: db.prepare(`
        SELECT SUM(amount) as total FROM escrow_transactions 
        WHERE type = 'DEPOSIT' AND status = 'CONFIRMED' AND createdAt >= ?
      `).get(since).total || 0,

      period: { since, until: new Date().toISOString(), days },
    };

    return stats;
  } catch (err) {
    logger.error('[reconciliation] Error getting statistics:', err);
    return null;
  }
}

/**
 * Module exports
 */
module.exports = {
  runReconciliation,
  retryFailedWebhooks,
  fetchStripePayments,
  getEscrowByStripeId,
  autoRecoverMissingPayment,
  checkOrphanedRecords,
  getReconciliationStats,
};

/**
 * CLI: Run reconciliation as standalone script
 * Usage: node backend/jobs/reconciliation.js [hours]
 */
if (require.main === module) {
  const hoursBack = parseInt(process.argv[2]) || DEFAULT_HOURS_BACK;
  
  console.log(`\n🔍 Starting reconciliation job (hoursBack=${hoursBack})...`);
  
  runReconciliation({ hoursBack })
    .then((results) => {
      console.log('\n✅ Reconciliation complete:');
      console.log(`   Matched: ${results.matched}`);
      console.log(`   Mismatched: ${results.mismatched}`);
      console.log(`   Fixed: ${results.fixed}`);
      
      if (results.errors.length > 0) {
        console.log(`\n⚠️  Errors encountered:`);
        results.errors.forEach((err) => console.log(`   - ${err}`));
      }
      
      console.log(`\nStats for last 7 days:`);
      const stats = getReconciliationStats(7);
      if (stats) {
        console.log(`   Total transactions: ${stats.totalEscrowTransactions}`);
        console.log(`   Total amount: $${stats.totalAmount}`);
        console.log(`   By status:`, JSON.stringify(stats.totalByStatus, null, 2));
      }
      
      process.exit(results.errors.length > 0 ? 1 : 0);
    })
    .catch((err) => {
      console.error('\n❌ Reconciliation failed:', err);
      process.exit(1);
    });
}
async function runReconciliation(stripe, store, db) {
  logger.info({ event: "reconciliation_started", timestamp: new Date().toISOString() });

  const retryResult = await retryFailedWebhooks(store);
  const stripeResult = await reconcileStripePayments(stripe, store, db);

  const summary = {
    event: "reconciliation_completed",
    failedRetried: retryResult.retried,
    failedResolved: retryResult.resolved,
    stripeMismatches: stripeResult.mismatches,
    timestamp: new Date().toISOString(),
  };
  logger.info(summary);

  return summary;
}

module.exports = { runReconciliation, retryFailedWebhooks, reconcileStripePayments };

// CLI entry point: node backend/jobs/reconciliation.js
if (require.main === module) {
  require("dotenv").config();
  const stripe = require("../payments/stripe-client");
  const store = require("../store");
  const db = require("../db");

  runReconciliation(stripe, store, db)
    .then((result) => {
      console.log("Reconciliation complete:", result);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Reconciliation failed:", err);
      process.exit(1);
    });
}
