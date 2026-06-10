/**
 * Phase 11 Step 6 — Queue Monitoring Dashboard
 * 
 * Provides real-time monitoring of retry queues
 * Accessible via admin dashboard at /api/admin/queue-status
 */

const express = require('express');
const retryQueue = require('./retry-queue');
const logger = require('../utils/logger');

const router = express.Router();

/**
 * Middleware: Ensure admin access
 */
function ensureAdmin(req, res, next) {
  // Assuming admin check is already implemented
  if (req.user && req.user.isAdmin) {
    next();
  } else {
    res.status(403).json({ error: 'Unauthorized' });
  }
}

/**
 * GET /api/admin/queue-status - Get all queue statistics
 */
router.get('/queue-status', ensureAdmin, async (req, res) => {
  try {
    const stats = await retryQueue.getQueueStats();
    
    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      queues: stats,
      summary: {
        totalActive: Object.values(stats).reduce((sum, q) => sum + q.active, 0),
        totalWaiting: Object.values(stats).reduce((sum, q) => sum + q.waiting, 0),
        totalFailed: Object.values(stats).reduce((sum, q) => sum + q.failed, 0),
        totalDelayed: Object.values(stats).reduce((sum, q) => sum + q.delayed, 0),
      },
    });
  } catch (err) {
    logger.error('[queue-monitoring] Error getting queue status:', err);
    res.status(500).json({ error: 'Failed to get queue status' });
  }
});

/**
 * GET /api/admin/queue-jobs/:queueName - Get jobs in a specific queue
 */
router.get('/queue-jobs/:queueName', ensureAdmin, async (req, res) => {
  try {
    const { queueName } = req.params;
    const { state = 'all', limit = 20 } = req.query;

    if (!global.retryQueues || !global.retryQueues[queueName]) {
      return res.status(404).json({ error: `Queue not found: ${queueName}` });
    }

    const queue = global.retryQueues[queueName];
    const limitNum = Math.min(parseInt(limit), 100);
    let jobs = [];

    switch (state) {
      case 'active':
        jobs = await queue.getActive(0, limitNum - 1);
        break;
      case 'waiting':
        jobs = await queue.getWaiting(0, limitNum - 1);
        break;
      case 'failed':
        jobs = await queue.getFailed(0, limitNum - 1);
        break;
      case 'delayed':
        jobs = await queue.getDelayed(0, limitNum - 1);
        break;
      case 'all':
      default:
        const [active, waiting, failed, delayed] = await Promise.all([
          queue.getActive(0, limitNum / 4),
          queue.getWaiting(0, limitNum / 4),
          queue.getFailed(0, limitNum / 4),
          queue.getDelayed(0, limitNum / 4),
        ]);
        jobs = [...active, ...waiting, ...failed, ...delayed];
        break;
    }

    const jobsData = jobs.map((job) => ({
      id: job.id,
      name: job.name,
      state: job.getState ? job.getState() : 'unknown',
      progress: job._progress || 0,
      attempts: job.attemptsMade || 0,
      maxAttempts: job.opts?.attempts || 3,
      timestamp: job.timestamp,
      delay: job.delay || 0,
      data: job.data,
      failedReason: job.failedReason || null,
    }));

    res.json({
      success: true,
      queueName,
      state,
      count: jobsData.length,
      jobs: jobsData,
    });
  } catch (err) {
    logger.error('[queue-monitoring] Error getting queue jobs:', err);
    res.status(500).json({ error: 'Failed to get queue jobs' });
  }
});

/**
 * GET /api/admin/queue-job/:jobId - Get details of a specific job
 */
router.get('/queue-job/:jobId', ensureAdmin, async (req, res) => {
  try {
    const { jobId } = req.params;

    if (!global.retryQueues) {
      return res.status(500).json({ error: 'Queues not initialized' });
    }

    // Search across all queues
    let job;
    for (const queue of Object.values(global.retryQueues)) {
      try {
        job = await queue.getJob(jobId);
        if (job) break;
      } catch (e) {
        // Continue searching
      }
    }

    if (!job) {
      return res.status(404).json({ error: `Job not found: ${jobId}` });
    }

    const state = await job.getState();
    const progress = job._progress || 0;

    const jobData = {
      id: job.id,
      name: job.name,
      state,
      progress,
      attempts: job.attemptsMade || 0,
      maxAttempts: job.opts?.attempts || 3,
      timestamp: job.timestamp,
      processedOn: job.processedOn,
      finishedOn: job.finishedOn,
      delay: job.delay || 0,
      data: job.data,
      returnValue: job.returnvalue,
      failedReason: job.failedReason || null,
      stacktrace: job.stacktrace || [],
    };

    res.json({
      success: true,
      job: jobData,
    });
  } catch (err) {
    logger.error('[queue-monitoring] Error getting job details:', err);
    res.status(500).json({ error: 'Failed to get job details' });
  }
});

/**
 * POST /api/admin/queue-job/:jobId/retry - Manually retry a failed job
 */
router.post('/queue-job/:jobId/retry', ensureAdmin, async (req, res) => {
  try {
    const { jobId } = req.params;

    if (!global.retryQueues) {
      return res.status(500).json({ error: 'Queues not initialized' });
    }

    // Search across all queues
    let job;
    let queueName;
    for (const [name, queue] of Object.entries(global.retryQueues)) {
      try {
        job = await queue.getJob(jobId);
        if (job) {
          queueName = name;
          break;
        }
      } catch (e) {
        // Continue searching
      }
    }

    if (!job) {
      return res.status(404).json({ error: `Job not found: ${jobId}` });
    }

    // Retry the job
    await job.retry();

    logger.info('[queue-monitoring] Job manually retried', { jobId, queueName });

    if (global.auditLog) {
      global.auditLog.logEvent({
        eventType: 'JOB_MANUALLY_RETRIED',
        entityType: 'RetryQueue',
        entityId: jobId,
        action: 'RETRIED',
        details: { queueName },
      });
    }

    res.json({
      success: true,
      message: 'Job queued for retry',
      jobId,
    });
  } catch (err) {
    logger.error('[queue-monitoring] Error retrying job:', err);
    res.status(500).json({ error: 'Failed to retry job' });
  }
});

/**
 * DELETE /api/admin/queue-job/:jobId - Remove a job from queue
 */
router.delete('/queue-job/:jobId', ensureAdmin, async (req, res) => {
  try {
    const { jobId } = req.params;

    if (!global.retryQueues) {
      return res.status(500).json({ error: 'Queues not initialized' });
    }

    // Search across all queues
    let job;
    let queueName;
    for (const [name, queue] of Object.entries(global.retryQueues)) {
      try {
        job = await queue.getJob(jobId);
        if (job) {
          queueName = name;
          break;
        }
      } catch (e) {
        // Continue searching
      }
    }

    if (!job) {
      return res.status(404).json({ error: `Job not found: ${jobId}` });
    }

    await job.remove();

    logger.info('[queue-monitoring] Job removed from queue', { jobId, queueName });

    if (global.auditLog) {
      global.auditLog.logEvent({
        eventType: 'JOB_REMOVED',
        entityType: 'RetryQueue',
        entityId: jobId,
        action: 'REMOVED',
        details: { queueName },
      });
    }

    res.json({
      success: true,
      message: 'Job removed from queue',
      jobId,
    });
  } catch (err) {
    logger.error('[queue-monitoring] Error removing job:', err);
    res.status(500).json({ error: 'Failed to remove job' });
  }
});

/**
 * POST /api/admin/queue-drain/:queueName - Drain all jobs from a queue
 */
router.post('/queue-drain/:queueName', ensureAdmin, async (req, res) => {
  try {
    const { queueName } = req.params;

    if (!global.retryQueues || !global.retryQueues[queueName]) {
      return res.status(404).json({ error: `Queue not found: ${queueName}` });
    }

    const queue = global.retryQueues[queueName];
    await queue.drain();

    logger.info('[queue-monitoring] Queue drained', { queueName });

    if (global.auditLog) {
      global.auditLog.logEvent({
        eventType: 'QUEUE_DRAINED',
        entityType: 'RetryQueue',
        entityId: queueName,
        action: 'DRAINED',
        details: { queueName },
      });
    }

    res.json({
      success: true,
      message: `Queue ${queueName} has been drained`,
    });
  } catch (err) {
    logger.error('[queue-monitoring] Error draining queue:', err);
    res.status(500).json({ error: 'Failed to drain queue' });
  }
});

module.exports = router;
