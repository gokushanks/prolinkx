/**
 * Phase 11 Step 6 — Retry Mechanism (BullMQ)
 * 
 * Centralized retry job queue for:
 * - Failed webhook processing
 * - Failed payout operations
 * - Failed database writes
 * - Failed blockchain verification
 * 
 * Features:
 * - Exponential backoff (5s initial, configurable multiplier)
 * - 3 retry attempts per failed operation
 * - Dead letter queue for permanent failures
 * - Persistence via Redis
 * - Audit logging
 */

const { Queue, Worker } = require('bullmq');
const redis = require('redis');
const logger = require('../utils/logger');
const deadLetterQueue = require('./dead-letter-queue');

/**
 * Create Redis connection (reuse from server if available)
 */
function getRedisConnection() {
  try {
    // Prefer global redis instance if available
    if (global.redis) {
      return global.redis;
    }

    // Otherwise create new connection
    const redisClient = redis.createClient({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379'),
      username: process.env.REDIS_USERNAME || undefined,
      password: process.env.REDIS_PASSWORD || undefined,
    });

    redisClient.on('error', (err) => {
      logger.error('[retry-queue] Redis connection error:', err);
    });

    return redisClient;
  } catch (err) {
    logger.error('[retry-queue] Failed to create Redis connection:', err);
    throw err;
  }
}

/**
 * Initialize retry queues
 */
function initializeQueues(options = {}) {
  const redisConnection = getRedisConnection();

  const queueConfig = {
    connection: redisConnection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 5000, // 5 seconds initial delay
      },
      removeOnComplete: true,
      removeOnFail: false,
    },
  };

  // Create queues for different job types
  const queues = {
    webhooks: new Queue('webhook-retries', queueConfig),
    payouts: new Queue('payout-retries', queueConfig),
    dbWrites: new Queue('db-write-retries', queueConfig),
    blockchainVerification: new Queue('blockchain-retries', queueConfig),
  };

  // Attach global reference for server integration
  global.retryQueues = queues;

  logger.info('[retry-queue] All queues initialized');

  return queues;
}

/**
 * Register job processors (workers)
 */
function registerWorkers(options = {}) {
  const redisConnection = getRedisConnection();

  // Webhook retry worker
  const webhookWorker = new Worker(
    'webhook-retries',
    async (job) => {
      logger.info('[retry-queue] Processing webhook retry', { jobId: job.id, attempt: job.attemptsMade });
      
      try {
        const { payload, eventId } = job.data;
        
        // Re-attempt webhook processing
        if (global.webhookHandler) {
          await global.webhookHandler(payload);
        } else {
          logger.warn('[retry-queue] Webhook handler not available');
        }

        logger.info('[retry-queue] Webhook retry succeeded', { jobId: job.id, eventId });
        
        if (global.auditLog) {
          global.auditLog.logEvent({
            eventType: 'WEBHOOK_RETRY_SUCCESS',
            entityType: 'WebhookQueue',
            entityId: eventId,
            action: 'RETRIED',
            details: { jobId: job.id, attempt: job.attemptsMade },
          });
        }

        return { success: true, eventId };
      } catch (err) {
        logger.error('[retry-queue] Webhook retry failed:', err);
        
        if (job.attemptsMade >= job.opts.attempts) {
          // Permanent failure - move to dead letter queue
          logger.error('[retry-queue] Webhook permanently failed after retries', {
            jobId: job.id,
            eventId: job.data.eventId,
            attempts: job.attemptsMade,
            error: err.message,
          });

          try {
            await deadLetterQueue.moveToDeadLetterQueue(job, err);
          } catch (dlqErr) {
            logger.error('[retry-queue] Failed to move webhook job to DLQ:', dlqErr);
          }
        }

        throw err;
      }
    },
    { connection: redisConnection, concurrency: 5 }
  );

  // Payout retry worker
  const payoutWorker = new Worker(
    'payout-retries',
    async (job) => {
      logger.info('[retry-queue] Processing payout retry', { jobId: job.id, attempt: job.attemptsMade });

      try {
        const { contractId, milestoneId, amount, freelancrStripeAccountId } = job.data;
        
        // Re-attempt payout
        if (global.paymentService) {
          const result = await global.paymentService.payoutToFreelancer({
            contractId,
            milestoneId,
            amount,
            freelancerStripeAccountId,
          });

          logger.info('[retry-queue] Payout retry succeeded', { jobId: job.id, contractId, transferId: result.id });

          if (global.auditLog) {
            global.auditLog.logEvent({
              eventType: 'PAYOUT_RETRY_SUCCESS',
              entityType: 'PayoutQueue',
              entityId: contractId,
              action: 'RETRIED',
              details: { jobId: job.id, milestoneId, transferId: result.id },
            });
          }

          return { success: true, contractId, transferId: result.id };
        } else {
          throw new Error('Payment service not available');
        }
      } catch (err) {
        logger.error('[retry-queue] Payout retry failed:', err);

        if (job.attemptsMade >= job.opts.attempts) {
          logger.error('[retry-queue] Payout permanently failed after retries', {
            jobId: job.id,
            contractId: job.data.contractId,
            attempts: job.attemptsMade,
            error: err.message,
          });

          try {
            await deadLetterQueue.moveToDeadLetterQueue(job, err);
          } catch (dlqErr) {
            logger.error('[retry-queue] Failed to move payout job to DLQ:', dlqErr);
          }
        }

        throw err;
      }
    },
    { connection: redisConnection, concurrency: 3 }
  );

  // DB write retry worker
  const dbWriteWorker = new Worker(
    'db-write-retries',
    async (job) => {
      logger.info('[retry-queue] Processing DB write retry', { jobId: job.id, attempt: job.attemptsMade });

      try {
        const { operation, params } = job.data;

        // Re-attempt DB operation based on operation type
        if (global.transactionManager) {
          let result;

          switch (operation) {
            case 'recordEscrowTransaction':
              result = await global.transactionManager.recordEscrowTransaction(params);
              break;
            case 'processPayout':
              result = await global.transactionManager.processPayout(params);
              break;
            case 'processRefund':
              result = await global.transactionManager.processRefund(params);
              break;
            default:
              throw new Error(`Unknown operation: ${operation}`);
          }

          logger.info('[retry-queue] DB write retry succeeded', { jobId: job.id, operation });

          if (global.auditLog) {
            global.auditLog.logEvent({
              eventType: 'DB_WRITE_RETRY_SUCCESS',
              entityType: 'DBWriteQueue',
              entityId: operation,
              action: 'RETRIED',
              details: { jobId: job.id, operation },
            });
          }

          return { success: true, operation, result };
        } else {
          throw new Error('Transaction manager not available');
        }
      } catch (err) {
        logger.error('[retry-queue] DB write retry failed:', err);

        if (job.attemptsMade >= job.opts.attempts) {
          logger.error('[retry-queue] DB write permanently failed after retries', {
            jobId: job.id,
            operation: job.data.operation,
            attempts: job.attemptsMade,
            error: err.message,
          });

          try {
            await deadLetterQueue.moveToDeadLetterQueue(job, err);
          } catch (dlqErr) {
            logger.error('[retry-queue] Failed to move DB write job to DLQ:', dlqErr);
          }
        }

        throw err;
      }
    },
    { connection: redisConnection, concurrency: 5 }
  );

  // Blockchain verification retry worker
  const blockchainWorker = new Worker(
    'blockchain-retries',
    async (job) => {
      logger.info('[retry-queue] Processing blockchain verification retry', { jobId: job.id, attempt: job.attemptsMade });

      try {
        const { txHash, contractId } = job.data;

        // Re-attempt blockchain verification
        const blockchainReconciliation = require('./blockchain-reconciliation');
        const details = await blockchainReconciliation.getTransactionDetails(
          blockchainReconciliation.getProvider?.() || require('ethers').getDefaultProvider(),
          txHash
        );

        if (!details || details.status !== 'SUCCESS') {
          throw new Error(`Transaction not confirmed on blockchain: ${txHash}`);
        }

        logger.info('[retry-queue] Blockchain verification retry succeeded', { jobId: job.id, txHash });

        if (global.auditLog) {
          global.auditLog.logEvent({
            eventType: 'BLOCKCHAIN_VERIFICATION_RETRY_SUCCESS',
            entityType: 'BlockchainQueue',
            entityId: contractId,
            action: 'VERIFIED',
            details: { jobId: job.id, txHash },
          });
        }

        return { success: true, contractId, txHash, details };
      } catch (err) {
        logger.error('[retry-queue] Blockchain verification retry failed:', err);

        if (job.attemptsMade >= job.opts.attempts) {
          logger.error('[retry-queue] Blockchain verification permanently failed after retries', {
            jobId: job.id,
            txHash: job.data.txHash,
            attempts: job.attemptsMade,
            error: err.message,
          });

          try {
            await deadLetterQueue.moveToDeadLetterQueue(job, err);
          } catch (dlqErr) {
            logger.error('[retry-queue] Failed to move blockchain job to DLQ:', dlqErr);
          }
        }

        throw err;
      }
    },
    { connection: redisConnection, concurrency: 2 }
  );

  // Event handlers for all workers
  const workers = [
    { name: 'webhooks', worker: webhookWorker },
    { name: 'payouts', worker: payoutWorker },
    { name: 'dbWrites', worker: dbWriteWorker },
    { name: 'blockchain', worker: blockchainWorker },
  ];

  workers.forEach(({ name, worker }) => {
    worker.on('completed', (job) => {
      logger.info(`[retry-queue] ${name} job completed:`, { jobId: job.id });
    });

    worker.on('failed', (job, err) => {
      logger.error(`[retry-queue] ${name} job failed:`, { jobId: job?.id, error: err.message, attempts: job?.attemptsMade });
    });

    worker.on('error', (err) => {
      logger.error(`[retry-queue] ${name} worker error:`, err);
    });
  });

  logger.info('[retry-queue] All workers registered');

  return { webhookWorker, payoutWorker, dbWriteWorker, blockchainWorker };
}

/**
 * Add job to retry queue
 * @param {string} queueName - Queue name (webhooks, payouts, dbWrites, blockchainVerification)
 * @param {Object} jobData - Job data
 * @param {Object} options - BullMQ options
 */
async function addRetryJob(queueName, jobData, options = {}) {
  try {
    if (!global.retryQueues) {
      logger.warn('[retry-queue] Queues not initialized, cannot add job');
      return null;
    }

    const queue = global.retryQueues[queueName];
    if (!queue) {
      throw new Error(`Unknown queue: ${queueName}`);
    }

    const job = await queue.add(queueName, jobData, {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 5000,
      },
      ...options,
    });

    logger.info(`[retry-queue] Job added to ${queueName}:`, { jobId: job.id, data: jobData });

    if (global.auditLog) {
      global.auditLog.logEvent({
        eventType: 'JOB_QUEUED',
        entityType: 'RetryQueue',
        entityId: queueName,
        action: 'QUEUED',
        details: { jobId: job.id, queueName },
      });
    }

    return job;
  } catch (err) {
    logger.error(`[retry-queue] Error adding job to ${queueName}:`, err);
    throw err;
  }
}

/**
 * Get queue statistics
 */
async function getQueueStats() {
  try {
    if (!global.retryQueues) {
      throw new Error('Queues not initialized');
    }

    const stats = {};
    for (const [name, queue] of Object.entries(global.retryQueues)) {
      stats[name] = {
        active: await queue.getActiveCount(),
        waiting: await queue.getWaitingCount(),
        failed: await queue.getFailedCount(),
        delayed: await queue.getDelayedCount(),
      };
    }

    return stats;
  } catch (err) {
    logger.error('[retry-queue] Error getting queue stats:', err);
    throw err;
  }
}

/**
 * Clean up queues on shutdown
 */
async function closeQueues() {
  try {
    if (!global.retryQueues) return;

    for (const queue of Object.values(global.retryQueues)) {
      await queue.close();
    }

    logger.info('[retry-queue] All queues closed');
  } catch (err) {
    logger.error('[retry-queue] Error closing queues:', err);
  }
}

module.exports = {
  initializeQueues,
  registerWorkers,
  addRetryJob,
  getQueueStats,
  closeQueues,
};
