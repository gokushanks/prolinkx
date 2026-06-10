/**
 * Activity Logging Routes - Phase 13 Step 8
 * Compliance Event Logging Endpoints
 */

const express = require("express");
const router = express.Router();
const activityLogging = require("./activity-logging");
const auth = require("./middleware/auth");
const adminOnly = require("./middleware/admin-only");

/**
 * GET /api/activity-logs/:entityType/:entityId
 * Get activity logs for an entity
 */
router.get("/api/activity-logs/:entityType/:entityId", auth, (req, res) => {
  try {
    const { entityType, entityId } = req.params;
    const limit = parseInt(req.query.limit) || 100;
    const offset = parseInt(req.query.offset) || 0;

    const logs = activityLogging.getActivityLogs(entityType, entityId, {
      limit,
      offset,
    });

    const summary = activityLogging.getActivitySummary(entityType, entityId);

    res.json({
      success: true,
      data: {
        logs,
        summary,
        pagination: {
          limit,
          offset,
          total: summary.totalActivities,
        },
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/compliance/audit-trail
 * Get compliance event audit trail (admin only)
 */
router.get("/api/compliance/audit-trail", auth, adminOnly, (req, res) => {
  try {
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;
    const limit = parseInt(req.query.limit) || 500;
    const entityId = req.query.entityId;

    const logs = activityLogging.getComplianceAuditTrail({
      startDate,
      endDate,
      limit,
      entityId,
    });

    res.json({
      success: true,
      data: {
        auditTrail: logs,
        count: logs.length,
        filters: {
          startDate: startDate || "N/A",
          endDate: endDate || "N/A",
          entityId: entityId || "N/A",
        },
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/compliance/event-stats
 * Get compliance event statistics (admin only)
 */
router.get("/api/compliance/event-stats", auth, adminOnly, (req, res) => {
  try {
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;

    const stats = activityLogging.getComplianceEventStats({
      startDate,
      endDate,
    });

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/compliance/logs
 * Get all activity logs with filters (admin only)
 */
router.get("/api/compliance/logs", auth, adminOnly, (req, res) => {
  try {
    const filters = {};

    if (req.query.entityType) {
      filters.entityType = req.query.entityType;
    }

    if (req.query.action) {
      filters.action = req.query.action;
    }

    if (req.query.startDate) {
      filters.startDate = req.query.startDate;
    }

    if (req.query.endDate) {
      filters.endDate = req.query.endDate;
    }

    filters.limit = parseInt(req.query.limit) || 200;
    filters.offset = parseInt(req.query.offset) || 0;

    const logs = activityLogging.getAllActivityLogs(filters);

    res.json({
      success: true,
      data: {
        logs,
        count: logs.length,
        filters,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/compliance/logs/export
 * Export compliance logs as CSV (admin only)
 */
router.get("/api/compliance/logs/export", auth, adminOnly, (req, res) => {
  try {
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;
    const entityId = req.query.entityId;

    const csv = activityLogging.exportActivityLogsAsCSV({
      startDate,
      endDate,
      entityId,
    });

    res.setHeader("Content-Type", "text/csv");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="compliance-logs-${Date.now()}.csv"`
    );
    res.send(csv);
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * POST /api/compliance/logs/purge
 * Purge old activity logs (admin only, requires confirmation)
 */
router.post("/api/compliance/logs/purge", auth, adminOnly, (req, res) => {
  try {
    const { beforeDate, confirmDelete } = req.body;

    if (!beforeDate) {
      return res.status(400).json({
        success: false,
        error: "beforeDate is required",
      });
    }

    if (!confirmDelete) {
      return res.status(400).json({
        success: false,
        error: "Deletion must be confirmed",
      });
    }

    const deletedCount = activityLogging.purgeOldActivityLogs(beforeDate);

    res.json({
      success: true,
      data: {
        deletedCount,
        beforeDate,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/compliance/logs/summary/:entityType/:entityId
 * Get activity summary for an entity
 */
router.get(
  "/api/compliance/logs/summary/:entityType/:entityId",
  auth,
  (req, res) => {
    try {
      const { entityType, entityId } = req.params;

      const summary = activityLogging.getActivitySummary(
        entityType,
        entityId
      );

      res.json({
        success: true,
        data: summary,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  }
);

module.exports = router;
