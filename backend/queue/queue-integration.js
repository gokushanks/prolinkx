/**
 * Phase 11 Step 6 — Queue Integration with Server
 * 
 * Integrates BullMQ retry queues with main server
 * Enables automatic retries for failed operations
 */

const retryQueue = require('./retry-queue');
const logger = require('../utils/logger');

/**
 * Initialize all queues on server startup
 */
function initializeRetrySystem() {
  try {
    logger.info('[queue-integration] Initializing retry system...');
    
    // Initialize queues
    const queues = retryQueue.initializeQueues();
    
    // Register workers
    const workers = retryQueue.registerWorkers();
    
    logger.info('[queue-integration] Retry system initialized successfully');
    
    return { queues, workers };
  } catch (err) {
    logger.error('[queue-integration] Failed to initialize retry system:', err);
    throw err;
  }
}

/**
 * Graceful shutdown of queues
 */
async function shutdownRetrySystem() {
  try {
    logger.info('[queue-integration] Shutting down retry system...');
    await retryQueue.closeQueues();
    logger.info('[queue-integration] Retry system shut down successfully');
  } catch (err) {
    logger.error('[queue-integration] Error during retry system shutdown:', err);
  }
}

/**
 * Setup global handlers for failed operations to auto-queue retries
 */
function setupGlobalHandlers() {
  // Store original functions for fallback
  global._originalWebhookHandler = global.webhookHandler;
  global._originalPaymentService = global.paymentService;
  global._originalTransactionManager = global.transactionManager;

  /**
   * Wrap payment service to auto-retry on failure
   */
  if (global.paymentService) {
    const originalPayoutToFreelancer = global.paymentService.payoutToFreelancer;

    global.paymentService.payoutToFreelancer = async function(params) {
      try {
        return await originalPayoutToFreelancer.call(this, params);
      } catch (err) {
        logger.warn('[queue-integration] Payout failed, queuing for retry:', err.message);

        try {
          await retryQueue.addRetryJob('payouts', {
            contractId: params.contractId,
            milestoneId: params.milestoneId,
            amount: params.amount,
            freelancerStripeAccountId: params.freelancerStripeAccountId,
          });
        } catch (queueErr) {
          logger.error('[queue-integration] Failed to queue payout retry:', queueErr);
        }

        throw err; // Re-throw original error
      }
    };
  }

  /**
   * Wrap transaction manager to auto-retry on failure
   */
  if (global.transactionManager) {
    const originalRecordEscrowTransaction = global.transactionManager.recordEscrowTransaction;
    const originalProcessPayout = global.transactionManager.processPayout;
    const originalProcessRefund = global.transactionManager.processRefund;

    global.transactionManager.recordEscrowTransaction = async function(params) {
      try {
        return await originalRecordEscrowTransaction.call(this, params);
      } catch (err) {
        logger.warn('[queue-integration] Escrow transaction failed, queuing for retry:', err.message);

        try {
          await retryQueue.addRetryJob('dbWrites', {
            operation: 'recordEscrowTransaction',
            params,
          });
        } catch (queueErr) {
          logger.error('[queue-integration] Failed to queue escrow transaction retry:', queueErr);
        }

        throw err;
      }
    };

    global.transactionManager.processPayout = async function(params) {
      try {
        return await originalProcessPayout.call(this, params);
      } catch (err) {
        logger.warn('[queue-integration] Payout processing failed, queuing for retry:', err.message);

        try {
          await retryQueue.addRetryJob('dbWrites', {
            operation: 'processPayout',
            params,
          });
        } catch (queueErr) {
          logger.error('[queue-integration] Failed to queue payout processing retry:', queueErr);
        }

        throw err;
      }
    };

    global.transactionManager.processRefund = async function(params) {
      try {
        return await originalProcessRefund.call(this, params);
      } catch (err) {
        logger.warn('[queue-integration] Refund processing failed, queuing for retry:', err.message);

        try {
          await retryQueue.addRetryJob('dbWrites', {
            operation: 'processRefund',
            params,
          });
        } catch (queueErr) {
          logger.error('[queue-integration] Failed to queue refund processing retry:', queueErr);
        }

        throw err;
      }
    };
  }

  logger.info('[queue-integration] Global handlers set up for auto-retry');
}

/**
 * Get current queue statistics for monitoring
 */
async function getQueueStatus() {
  try {
    const stats = await retryQueue.getQueueStats();
    logger.info('[queue-integration] Queue statistics:', stats);
    return stats;
  } catch (err) {
    logger.error('[queue-integration] Error getting queue stats:', err);
    return null;
  }
}

module.exports = {
  initializeRetrySystem,
  shutdownRetrySystem,
  setupGlobalHandlers,
  getQueueStatus,
  addRetryJob: retryQueue.addRetryJob,
};
