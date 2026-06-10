/**
 * Phase 11 Step 7 — Dead Letter Queue Handler
 * 
 * Manages failed jobs that have exhausted all retry attempts
 * Stores in database for permanent tracking and manual intervention
 */

const logger = require('../utils/logger');

/**
 * Failed job structure for database storage
 */
class FailedJob {
  constructor(job, error) {
    this.jobId = job.id;
    this.queueName = job.name;
    this.attempts = job.attemptsMade || 0;
    this.maxAttempts = job.opts?.attempts || 3;
    this.failedAt = new Date();
    this.error = error?.message || String(error);
    this.stack = error?.stack || null;
    this.jobData = job.data;
    this.status = 'PENDING_REVIEW';
    this.resolvedAt = null;
    this.resolution = null;
  }
}

/**
 * Move job to dead letter queue after exhausting retry attempts
 * @param {Object} job - BullMQ job
 * @param {Error} error - Error that caused failure
 * @returns {Promise<Object>} Dead letter queue entry
 */
async function moveToDeadLetterQueue(job, error) {
  try {
    const failedJob = new FailedJob(job, error);

    logger.warn('[dead-letter-queue] Job exhausted retries, moving to dead letter queue', {
      jobId: job.id,
      queueName: job.name,
      attempts: job.attemptsMade,
      error: error?.message,
    });

    // Store in database
    if (global.transactionManager) {
      try {
        const result = await global.transactionManager.recordFailedJob(failedJob);
        
        logger.info('[dead-letter-queue] Failed job recorded in database', {
          jobId: job.id,
          recordId: result?.id,
        });

        // Log audit event
        if (global.auditLog) {
          global.auditLog.logEvent({
            eventType: 'JOB_MOVED_TO_DEAD_LETTER',
            entityType: 'DeadLetterQueue',
            entityId: job.id,
            action: 'MOVED',
            details: {
              queueName: job.name,
              attempts: job.attemptsMade,
              error: error?.message,
              recordId: result?.id,
            },
          });
        }

        // Send alert for critical failures
        if (global.alertService) {
          await global.alertService.sendAlert({
            severity: 'HIGH',
            title: 'Job Failed - Manual Review Required',
            message: `Job ${job.id} in queue ${job.name} failed after ${job.attemptsMade} attempts`,
            details: failedJob,
            timestamp: new Date(),
          });
        }

        return result;
      } catch (dbErr) {
        logger.error('[dead-letter-queue] Failed to record job in database:', dbErr);
        
        // Fallback: store in memory with Redis as backup
        if (global.retryQueues && global.retryQueues[job.name]) {
          const queue = global.retryQueues[job.name];
          // Store job data for manual recovery
          await queue.getRedisConnection?.()?.set?.(
            `dlq:${job.id}`,
            JSON.stringify(failedJob),
            'EX',
            86400 * 30 // 30 days retention
          );
        }

        throw dbErr;
      }
    } else {
      logger.warn('[dead-letter-queue] Transaction manager not available, storing in Redis');
      
      // Fallback storage in Redis
      throw new Error('Transaction manager required for dead letter queue storage');
    }
  } catch (err) {
    logger.error('[dead-letter-queue] Error moving job to dead letter queue:', err);
    throw err;
  }
}

/**
 * Get failed jobs from dead letter queue
 * @param {Object} options - Query options
 * @returns {Promise<Array>} Failed jobs
 */
async function getFailedJobs(options = {}) {
  try {
    const { status = 'PENDING_REVIEW', limit = 50, offset = 0 } = options;

    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    const failedJobs = await global.transactionManager.getFailedJobs({
      status,
      limit,
      offset,
    });

    logger.info('[dead-letter-queue] Retrieved failed jobs', {
      count: failedJobs?.length || 0,
      status,
    });

    return failedJobs || [];
  } catch (err) {
    logger.error('[dead-letter-queue] Error retrieving failed jobs:', err);
    throw err;
  }
}

/**
 * Get single failed job by ID
 * @param {string} jobId - Job ID
 * @returns {Promise<Object>} Failed job details
 */
async function getFailedJobById(jobId) {
  try {
    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    const failedJob = await global.transactionManager.getFailedJobById(jobId);

    if (!failedJob) {
      throw new Error(`Failed job not found: ${jobId}`);
    }

    logger.info('[dead-letter-queue] Retrieved failed job', { jobId });

    return failedJob;
  } catch (err) {
    logger.error('[dead-letter-queue] Error retrieving failed job:', err);
    throw err;
  }
}

/**
 * Resolve failed job (manual intervention)
 * @param {string} jobId - Job ID
 * @param {string} resolution - Resolution type (MANUAL_RETRY, REFUND, CANCEL, etc.)
 * @param {string} notes - Resolution notes
 * @returns {Promise<Object>} Updated failed job
 */
async function resolveFailedJob(jobId, resolution, notes = '') {
  try {
    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    const failedJob = await global.transactionManager.updateFailedJob(jobId, {
      status: 'RESOLVED',
      resolution,
      resolvedAt: new Date(),
      notes,
    });

    logger.info('[dead-letter-queue] Failed job resolved', {
      jobId,
      resolution,
    });

    // Log audit event
    if (global.auditLog) {
      global.auditLog.logEvent({
        eventType: 'FAILED_JOB_RESOLVED',
        entityType: 'DeadLetterQueue',
        entityId: jobId,
        action: 'RESOLVED',
        details: {
          resolution,
          notes,
        },
      });
    }

    // Handle specific resolutions
    if (resolution === 'MANUAL_RETRY') {
      const originalJob = failedJob.jobData;
      const queueName = failedJob.queueName;

      if (global.retryQueues?.[queueName]) {
        const queue = global.retryQueues[queueName];
        const newJob = await queue.add(queueName, originalJob, {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        });

        logger.info('[dead-letter-queue] Job re-queued for manual retry', {
          originalJobId: jobId,
          newJobId: newJob.id,
        });
      }
    } else if (resolution === 'REFUND') {
      // Trigger refund process
      if (global.paymentService?.processRefund) {
        try {
          const { contractId, amount } = failedJob.jobData;
          if (contractId && amount) {
            await global.paymentService.processRefund({
              contractId,
              amount,
              reason: `Refund for failed job: ${jobId}`,
            });
            logger.info('[dead-letter-queue] Refund initiated', { jobId, amount });
          }
        } catch (refundErr) {
          logger.error('[dead-letter-queue] Refund process failed:', refundErr);
        }
      }
    }

    return failedJob;
  } catch (err) {
    logger.error('[dead-letter-queue] Error resolving failed job:', err);
    throw err;
  }
}

/**
 * Get dead letter queue statistics
 * @returns {Promise<Object>} DLQ statistics
 */
async function getDeadLetterQueueStats() {
  try {
    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    const stats = await global.transactionManager.getFailedJobsStats();

    logger.info('[dead-letter-queue] Retrieved DLQ statistics', stats);

    return {
      total: stats?.total || 0,
      pending: stats?.pending || 0,
      resolved: stats?.resolved || 0,
      byQueue: stats?.byQueue || {},
      byResolution: stats?.byResolution || {},
      averageTimeToResolution: stats?.averageTimeToResolution || null,
    };
  } catch (err) {
    logger.error('[dead-letter-queue] Error getting DLQ statistics:', err);
    return {
      total: 0,
      pending: 0,
      resolved: 0,
      byQueue: {},
      byResolution: {},
      error: err.message,
    };
  }
}

/**
 * Clean resolved failed jobs older than retention period
 * @param {number} daysOld - Delete jobs older than this many days
 * @returns {Promise<number>} Number of jobs deleted
 */
async function cleanResolvedJobs(daysOld = 90) {
  try {
    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    const cutoffDate = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);
    const count = await global.transactionManager.deleteFailedJobs({
      status: 'RESOLVED',
      resolvedBefore: cutoffDate,
    });

    logger.info('[dead-letter-queue] Cleaned resolved jobs', {
      daysOld,
      deleted: count,
    });

    return count;
  } catch (err) {
    logger.error('[dead-letter-queue] Error cleaning resolved jobs:', err);
    throw err;
  }
}

/**
 * Export failed jobs for analysis
 * @param {Object} options - Export options
 * @returns {Promise<string>} CSV data
 */
async function exportFailedJobs(options = {}) {
  try {
    const { status, startDate, endDate } = options;

    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    const failedJobs = await global.transactionManager.getFailedJobs({
      status,
      startDate,
      endDate,
      limit: 10000, // Export up to 10k records
    });

    // Convert to CSV
    const headers = [
      'Job ID',
      'Queue Name',
      'Status',
      'Attempts',
      'Error',
      'Failed At',
      'Resolution',
      'Resolved At',
    ];

    const rows = failedJobs.map((job) => [
      job.jobId,
      job.queueName,
      job.status,
      job.attempts,
      job.error?.replace(/"/g, '""') || '', // Escape quotes
      new Date(job.failedAt).toISOString(),
      job.resolution || '',
      job.resolvedAt ? new Date(job.resolvedAt).toISOString() : '',
    ]);

    const csv = [
      headers.join(','),
      ...rows.map((row) =>
        row
          .map((cell) => (typeof cell === 'string' && cell.includes(',') ? `"${cell}"` : cell))
          .join(',')
      ),
    ].join('\n');

    logger.info('[dead-letter-queue] Exported failed jobs', {
      count: failedJobs.length,
    });

    return csv;
  } catch (err) {
    logger.error('[dead-letter-queue] Error exporting failed jobs:', err);
    throw err;
  }
}

module.exports = {
  moveToDeadLetterQueue,
  getFailedJobs,
  getFailedJobById,
  resolveFailedJob,
  getDeadLetterQueueStats,
  cleanResolvedJobs,
  exportFailedJobs,
  FailedJob,
};
