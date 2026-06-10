const logger = require("../utils/logger");

/**
 * Background Job Queue (BullMQ)
 * Retry failed webhooks, failed payouts, reconciliation tasks
 * Note: Queue initialization is deferred until needed to support test environments
 */

let webhookQueue, payoutQueue, reconciliationQueue;
let webhookWorker, payoutWorker, reconciliationWorker;

function initializeQueues() {
  if (webhookQueue) return; // Already initialized

  try {
    const { Queue, Worker } = require("bullmq");
    const redis = require("../redis/redis-client");

    webhookQueue = new Queue("webhooks", { connection: redis });
    payoutQueue = new Queue("payouts", { connection: redis });
    reconciliationQueue = new Queue("reconciliation", { connection: redis });

    // Webhook job processor
    webhookWorker = new Worker(
      "webhooks",
      async (job) => {
        logger.info({
          event: "webhook_job_processing",
          jobId: job.id,
          attempt: job.attemptsMade + 1,
        });

        // Simulate webhook delivery (would retry actual delivery here)
        if (Math.random() > 0.7 && job.attemptsMade < 2) {
          throw new Error("Webhook delivery failed");
        }

        logger.info({ event: "webhook_job_completed", jobId: job.id });
        return { success: true };
      },
      {
        connection: redis,
        concurrency: 5,
      }
    );

    // Payout job processor
    payoutWorker = new Worker(
      "payouts",
      async (job) => {
        logger.info({
          event: "payout_job_processing",
          jobId: job.id,
          contractId: job.data.contractId,
          attempt: job.attemptsMade + 1,
        });

        // Payout retry logic here
        logger.info({ event: "payout_job_completed", jobId: job.id });
        return { success: true };
      },
      {
        connection: redis,
        concurrency: 3,
      }
    );

    // Reconciliation job processor
    reconciliationWorker = new Worker(
      "reconciliation",
      async (job) => {
        logger.info({ event: "reconciliation_job_started", jobId: job.id });
        // Reconciliation logic here
        logger.info({ event: "reconciliation_job_completed", jobId: job.id });
        return { success: true };
      },
      {
        connection: redis,
        concurrency: 1,
      }
    );

    // Event handlers for dead letter queue
    const { sendAlert } = require("../alerts/alert-service");
    webhookWorker.on("failed", async (job, err) => {
      logger.error({
        event: "webhook_job_failed",
        jobId: job?.id,
        error: err.message,
        attempts: job?.attemptsMade || 0,
      });

      if ((job?.attemptsMade || 0) >= 3) {
        await sendAlert(
          `Webhook job ${job?.id} moved to dead letter after 3 attempts`,
          "error",
          { jobData: job?.data }
        );
      }
    });

    payoutWorker.on("failed", async (job, err) => {
      logger.error({
        event: "payout_job_failed",
        jobId: job?.id,
        error: err.message,
        attempts: job?.attemptsMade || 0,
      });

      if ((job?.attemptsMade || 0) >= 3) {
        await sendAlert(
          `Payout job ${job?.id} for contract ${job?.data?.contractId} failed after 3 attempts`,
          "critical",
          { jobData: job?.data }
        );
      }
    });
  } catch (err) {
    logger.warn({
      event: "queue_initialization_deferred",
      error: err.message,
      message: "Background job queues will be initialized when needed",
    });
  }
}

module.exports = {
  initializeQueues,
  getWebhookQueue: () => (initializeQueues(), webhookQueue),
  getPayoutQueue: () => (initializeQueues(), payoutQueue),
  getReconciliationQueue: () => (initializeQueues(), reconciliationQueue),
  webhookQueue: () => webhookQueue,
  payoutQueue: () => payoutQueue,
  reconciliationQueue: () => reconciliationQueue,
  webhookWorker: () => webhookWorker,
  payoutWorker: () => payoutWorker,
  reconciliationWorker: () => reconciliationWorker,
};
