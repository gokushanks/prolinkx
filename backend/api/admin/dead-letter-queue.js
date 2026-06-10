/**
 * Phase 11 Step 7 — Dead Letter Queue Admin Endpoints
 * 
 * Admin dashboard API for managing failed jobs in dead letter queue:
 * - View failed jobs
 * - Resolve failed jobs
 * - Manual retry from dead letter
 * - Export failed jobs
 * - View DLQ statistics
 */

const express = require('express');
const deadLetterQueue = require('../../queue/dead-letter-queue');
const logger = require('../utils/logger');

const router = express.Router();

/**
 * Middleware: Ensure admin access
 */
function ensureAdmin(req, res, next) {
  if (req.user && req.user.isAdmin) {
    next();
  } else {
    res.status(403).json({ error: 'Unauthorized' });
  }
}

/**
 * GET /api/admin/dead-letter-queue/stats
 * Get dead letter queue statistics
 */
router.get('/dead-letter-queue/stats', ensureAdmin, async (req, res) => {
  try {
    const stats = await deadLetterQueue.getDeadLetterQueueStats();
    
    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      stats,
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error getting DLQ stats:', err);
    res.status(500).json({ error: 'Failed to get DLQ statistics' });
  }
});

/**
 * GET /api/admin/dead-letter-queue/jobs
 * Get failed jobs from dead letter queue
 * 
 * Query params:
 * - status: PENDING_REVIEW, RESOLVED (default: PENDING_REVIEW)
 * - limit: 1-100 (default: 20)
 * - offset: pagination offset (default: 0)
 */
router.get('/dead-letter-queue/jobs', ensureAdmin, async (req, res) => {
  try {
    const { status = 'PENDING_REVIEW', limit = 20, offset = 0 } = req.query;

    const limitNum = Math.min(Math.max(1, parseInt(limit)), 100);
    const offsetNum = Math.max(0, parseInt(offset));

    const failedJobs = await deadLetterQueue.getFailedJobs({
      status,
      limit: limitNum,
      offset: offsetNum,
    });

    res.json({
      success: true,
      status,
      limit: limitNum,
      offset: offsetNum,
      count: failedJobs?.length || 0,
      jobs: failedJobs || [],
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error getting failed jobs:', err);
    res.status(500).json({ error: 'Failed to get failed jobs' });
  }
});

/**
 * GET /api/admin/dead-letter-queue/job/:jobId
 * Get details of a specific failed job
 */
router.get('/dead-letter-queue/job/:jobId', ensureAdmin, async (req, res) => {
  try {
    const { jobId } = req.params;

    const failedJob = await deadLetterQueue.getFailedJobById(jobId);

    res.json({
      success: true,
      job: failedJob,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error getting failed job:', err);
    
    if (err.message.includes('not found')) {
      res.status(404).json({ error: 'Failed job not found' });
    } else {
      res.status(500).json({ error: 'Failed to get failed job' });
    }
  }
});

/**
 * POST /api/admin/dead-letter-queue/job/:jobId/resolve
 * Resolve a failed job
 * 
 * Body:
 * {
 *   "resolution": "MANUAL_RETRY" | "REFUND" | "CANCEL" | "INVESTIGATED",
 *   "notes": "Resolution notes"
 * }
 */
router.post('/dead-letter-queue/job/:jobId/resolve', ensureAdmin, async (req, res) => {
  try {
    const { jobId } = req.params;
    const { resolution, notes = '' } = req.body;

    if (!resolution) {
      return res.status(400).json({ error: 'Resolution type required' });
    }

    const validResolutions = [
      'MANUAL_RETRY',
      'REFUND',
      'CANCEL',
      'INVESTIGATED',
      'PARTIAL_REFUND',
    ];

    if (!validResolutions.includes(resolution)) {
      return res.status(400).json({
        error: `Invalid resolution type. Must be one of: ${validResolutions.join(', ')}`,
      });
    }

    const resolvedJob = await deadLetterQueue.resolveFailedJob(jobId, resolution, notes);

    logger.info('[dead-letter-admin] Failed job resolved', {
      jobId,
      resolution,
      adminUser: req.user?.id,
    });

    res.json({
      success: true,
      message: 'Failed job resolved',
      job: resolvedJob,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error resolving failed job:', err);
    res.status(500).json({ error: 'Failed to resolve job' });
  }
});

/**
 * POST /api/admin/dead-letter-queue/job/:jobId/retry
 * Manually retry a failed job from dead letter queue
 */
router.post('/dead-letter-queue/job/:jobId/retry', ensureAdmin, async (req, res) => {
  try {
    const { jobId } = req.params;

    // Get the failed job
    const failedJob = await deadLetterQueue.getFailedJobById(jobId);

    if (!failedJob) {
      return res.status(404).json({ error: 'Failed job not found' });
    }

    // Resolve with MANUAL_RETRY
    const resolvedJob = await deadLetterQueue.resolveFailedJob(
      jobId,
      'MANUAL_RETRY',
      `Manual retry initiated by ${req.user?.email}`
    );

    logger.info('[dead-letter-admin] Failed job re-queued for retry', {
      jobId,
      queueName: failedJob.queueName,
      adminUser: req.user?.id,
    });

    res.json({
      success: true,
      message: 'Job re-queued for retry',
      job: resolvedJob,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error retrying failed job:', err);
    res.status(500).json({ error: 'Failed to retry job' });
  }
});

/**
 * GET /api/admin/dead-letter-queue/export
 * Export failed jobs as CSV
 * 
 * Query params:
 * - status: PENDING_REVIEW, RESOLVED
 * - startDate: ISO date string
 * - endDate: ISO date string
 */
router.get('/dead-letter-queue/export', ensureAdmin, async (req, res) => {
  try {
    const { status, startDate, endDate } = req.query;

    const csv = await deadLetterQueue.exportFailedJobs({
      status,
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
    });

    // Set response headers for CSV download
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="dead-letter-queue-${new Date().toISOString()}.csv"`
    );

    res.send(csv);
  } catch (err) {
    logger.error('[dead-letter-admin] Error exporting failed jobs:', err);
    res.status(500).json({ error: 'Failed to export jobs' });
  }
});

/**
 * POST /api/admin/dead-letter-queue/clean
 * Clean resolved failed jobs older than retention period
 * 
 * Body:
 * {
 *   "daysOld": 90 (default)
 * }
 */
router.post('/dead-letter-queue/clean', ensureAdmin, async (req, res) => {
  try {
    const { daysOld = 90 } = req.body;

    if (daysOld < 1 || daysOld > 365) {
      return res.status(400).json({
        error: 'daysOld must be between 1 and 365',
      });
    }

    const deleted = await deadLetterQueue.cleanResolvedJobs(daysOld);

    logger.info('[dead-letter-admin] Cleaned resolved jobs', {
      daysOld,
      deleted,
      adminUser: req.user?.id,
    });

    res.json({
      success: true,
      message: `Deleted ${deleted} resolved jobs older than ${daysOld} days`,
      deleted,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error cleaning resolved jobs:', err);
    res.status(500).json({ error: 'Failed to clean resolved jobs' });
  }
});

/**
 * POST /api/admin/dead-letter-queue/bulk-resolve
 * Bulk resolve multiple failed jobs
 * 
 * Body:
 * {
 *   "jobIds": ["job-1", "job-2", ...],
 *   "resolution": "INVESTIGATED",
 *   "notes": "Bulk resolution notes"
 * }
 */
router.post('/dead-letter-queue/bulk-resolve', ensureAdmin, async (req, res) => {
  try {
    const { jobIds = [], resolution, notes = '' } = req.body;

    if (!Array.isArray(jobIds) || jobIds.length === 0) {
      return res.status(400).json({ error: 'jobIds array required' });
    }

    if (!resolution) {
      return res.status(400).json({ error: 'Resolution type required' });
    }

    const validResolutions = [
      'MANUAL_RETRY',
      'REFUND',
      'CANCEL',
      'INVESTIGATED',
      'PARTIAL_REFUND',
    ];

    if (!validResolutions.includes(resolution)) {
      return res.status(400).json({
        error: `Invalid resolution type. Must be one of: ${validResolutions.join(', ')}`,
      });
    }

    // Resolve jobs in parallel
    const results = await Promise.allSettled(
      jobIds.map((jobId) =>
        deadLetterQueue.resolveFailedJob(jobId, resolution, notes)
      )
    );

    const successful = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;

    logger.info('[dead-letter-admin] Bulk resolved failed jobs', {
      total: jobIds.length,
      successful,
      failed,
      resolution,
      adminUser: req.user?.id,
    });

    res.json({
      success: true,
      message: `Resolved ${successful} of ${jobIds.length} jobs`,
      results: {
        total: jobIds.length,
        successful,
        failed,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[dead-letter-admin] Error bulk resolving failed jobs:', err);
    res.status(500).json({ error: 'Failed to bulk resolve jobs' });
  }
});

module.exports = router;
