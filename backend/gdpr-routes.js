/**
 * GDPR / Data Governance Routes - Phase 13 Step 6
 * REST API for user data export and deletion with regulatory compliance
 */

const express = require("express");
const router = express.Router();
const gdpr = require("./gdpr");
const { authenticateToken } = require("./middleware/auth");

/**
 * GET /api/user/export
 * Export all user data in JSON format
 * Includes: contracts, payments, messages, disputes
 */
router.get("/user/export", authenticateToken, (req, res) => {
  try {
    const exportedData = gdpr.exportUserData(req.user.userId);

    // Set headers for file download
    res.setHeader("Content-Type", "application/json");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="user-data-export-${exportedData.exportId}.json"`
    );

    // Return the export with data
    res.json(exportedData);
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/user/export/preview
 * Get a preview of export without downloading full data
 * Shows counts and summary only
 */
router.get("/user/export/preview", authenticateToken, (req, res) => {
  try {
    const fullExport = gdpr.exportUserData(req.user.userId);

    res.json({
      success: true,
      data: {
        exportId: fullExport.exportId,
        exportedAt: fullExport.exportedAt,
        summary: fullExport.summary,
        user: {
          id: fullExport.user.id,
          email: "[REDACTED]",
          createdAt: fullExport.user.createdAt,
        },
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/user/export-history
 * Get history of user data exports
 */
router.get("/user/export-history", authenticateToken, (req, res) => {
  try {
    const history = gdpr.getExportHistory(req.user.userId);

    res.json({
      success: true,
      data: history,
      meta: {
        count: history.length,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * DELETE /api/user/delete
 * Request account deletion and data anonymization
 * WARNING: This action is irreversible
 * Preserves financial records according to GDPR/regulatory requirements
 */
router.delete("/user/delete", authenticateToken, (req, res) => {
  try {
    const { confirmDeletion, reason } = req.body;

    if (confirmDeletion !== true) {
      return res.status(400).json({
        error:
          'Deletion requires explicit confirmation. Set "confirmDeletion": true',
      });
    }

    // Log deletion request
    console.log(
      `[GDPR] User deletion requested for ${req.user.userId}. Reason: ${reason || "Not provided"}`
    );

    const deletionResult = gdpr.deleteUserData(req.user.userId, {
      preserveFinancialRecords: true, // Always preserve per regulations
    });

    res.json({
      success: true,
      message:
        "Your account and associated data have been deleted according to GDPR regulations",
      data: deletionResult,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/user/deletion-history
 * Get history of user data deletions
 */
router.get("/user/deletion-history", authenticateToken, (req, res) => {
  try {
    const history = gdpr.getDeletionHistory(req.user.userId);

    res.json({
      success: true,
      data: history,
      meta: {
        count: history.length,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * ADMIN ENDPOINTS
 */

/**
 * GET /api/admin/gdpr/compliance-stats
 * Get GDPR compliance statistics (admin only)
 */
router.get("/admin/gdpr/compliance-stats", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const stats = gdpr.getComplianceStats();

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/gdpr/exports
 * Get all user data export requests (admin only)
 */
router.get("/admin/gdpr/exports", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const stmt = require("./db").prepare(`
      SELECT * FROM gdpr_exports
      ORDER BY exportedAt DESC
      LIMIT 100
    `);
    const exports = stmt.all();

    res.json({
      success: true,
      data: exports,
      meta: {
        count: exports.length,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/gdpr/deletions
 * Get all user data deletion requests (admin only)
 */
router.get("/admin/gdpr/deletions", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const stmt = require("./db").prepare(`
      SELECT * FROM gdpr_deletions
      ORDER BY deletedAt DESC
      LIMIT 100
    `);
    const deletions = stmt.all();

    res.json({
      success: true,
      data: deletions,
      meta: {
        count: deletions.length,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/gdpr/user/:userId/exports
 * Get all exports for a specific user (admin only)
 */
router.get("/admin/gdpr/user/:userId/exports", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const stmt = require("./db").prepare(`
      SELECT * FROM gdpr_exports
      WHERE userId = ?
      ORDER BY exportedAt DESC
    `);
    const exports = stmt.all(req.params.userId);

    res.json({
      success: true,
      data: exports,
      meta: {
        userId: req.params.userId,
        count: exports.length,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/gdpr/user/:userId/deletions
 * Get all deletions for a specific user (admin only)
 */
router.get("/admin/gdpr/user/:userId/deletions", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const stmt = require("./db").prepare(`
      SELECT * FROM gdpr_deletions
      WHERE userId = ?
      ORDER BY deletedAt DESC
    `);
    const deletions = stmt.all(req.params.userId);

    res.json({
      success: true,
      data: deletions,
      meta: {
        userId: req.params.userId,
        count: deletions.length,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

module.exports = router;
