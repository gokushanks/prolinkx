/**
 * Security Enforcement Routes - Phase 13 Step 9
 * Enforcement & AML/CFT API Endpoints
 */

const express = require("express");
const router = express.Router();
const securityEnforcement = require("./security-enforcement");
const auth = require("./middleware/auth");
const adminOnly = require("./middleware/admin-only");

/**
 * POST /api/security/check-payout
 * Check if user can make a payout
 */
router.post("/api/security/check-payout", auth, (req, res) => {
  try {
    const userId = req.user.id;
    const payoutDetails = req.body || {};

    const result = securityEnforcement.checkPayoutSecurity(
      userId,
      payoutDetails
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/security/status/:userId
 * Get comprehensive security status for a user (admin only)
 */
router.get("/api/security/status/:userId", auth, adminOnly, (req, res) => {
  try {
    const { userId } = req.params;

    const kycStatus = securityEnforcement.checkKYCStatus(userId);
    const riskStatus = securityEnforcement.checkRiskStatus(userId);
    const suspensionStatus = securityEnforcement.checkSuspensionStatus(userId);

    const overallAllowed =
      kycStatus.verified && !riskStatus.blocked && !suspensionStatus.suspended;

    res.json({
      success: true,
      data: {
        userId,
        allowed: overallAllowed,
        checks: {
          kyc: kycStatus,
          risk: riskStatus,
          suspension: suspensionStatus,
        },
        timestamp: new Date().toISOString(),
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
 * GET /api/security/blocks/:userId
 * Get payout blocks for a user (admin only)
 */
router.get("/api/security/blocks/:userId", auth, adminOnly, (req, res) => {
  try {
    const { userId } = req.params;
    const limit = parseInt(req.query.limit) || 100;
    const offset = parseInt(req.query.offset) || 0;

    const blocks = securityEnforcement.getPayoutBlocks(userId, {
      limit,
      offset,
    });

    res.json({
      success: true,
      data: {
        userId,
        blocks,
        count: blocks.length,
        pagination: { limit, offset },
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
 * POST /api/security/blocks/:blockId/override
 * Override a payout block (admin only)
 */
router.post("/api/security/blocks/:blockId/override", auth, adminOnly, (req, res) => {
  try {
    const { blockId } = req.params;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        error: "Override reason is required",
      });
    }

    const override = securityEnforcement.overridePayoutBlock(
      blockId,
      req.user.id,
      reason
    );

    res.json({
      success: true,
      data: override,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/security/blocks/:blockId/overrides
 * Get overrides for a block (admin only)
 */
router.get("/api/security/blocks/:blockId/overrides", auth, adminOnly, (req, res) => {
  try {
    const { blockId } = req.params;

    const overrides = securityEnforcement.getBlockOverrides(blockId);

    res.json({
      success: true,
      data: {
        blockId,
        overrides,
        count: overrides.length,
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
 * GET /api/security/enforcement-history
 * Get enforcement history (admin only)
 */
router.get("/api/security/enforcement-history", auth, adminOnly, (req, res) => {
  try {
    const filters = {};

    if (req.query.userId) filters.userId = req.query.userId;
    if (req.query.startDate) filters.startDate = req.query.startDate;
    if (req.query.endDate) filters.endDate = req.query.endDate;
    if (req.query.limit) filters.limit = parseInt(req.query.limit);

    const history = securityEnforcement.getEnforcementHistory(filters);

    res.json({
      success: true,
      data: {
        history,
        count: history.length,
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
 * GET /api/security/enforcement-stats
 * Get enforcement statistics (admin only)
 */
router.get("/api/security/enforcement-stats", auth, adminOnly, (req, res) => {
  try {
    const options = {};

    if (req.query.startDate) options.startDate = req.query.startDate;
    if (req.query.endDate) options.endDate = req.query.endDate;

    const stats = securityEnforcement.getEnforcementStats(options);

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
 * POST /api/security/screening/:userId
 * Record sanctions screening for user (admin only)
 */
router.post("/api/security/screening/:userId", auth, adminOnly, (req, res) => {
  try {
    const { userId } = req.params;
    const screeningDetails = req.body;

    const screening = securityEnforcement.recordScreening(
      userId,
      screeningDetails
    );

    res.json({
      success: true,
      data: screening,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/security/screening/:userId
 * Get screening history for user (admin only)
 */
router.get("/api/security/screening/:userId", auth, adminOnly, (req, res) => {
  try {
    const { userId } = req.params;

    const screening = securityEnforcement.getScreeningHistory(userId);

    res.json({
      success: true,
      data: {
        userId,
        screening,
        count: screening.length,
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
 * POST /api/security/suspend/:userId
 * Suspend a user (admin only)
 */
router.post("/api/security/suspend/:userId", auth, adminOnly, (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        error: "Suspension reason is required",
      });
    }

    const suspension = securityEnforcement.suspendUser(
      userId,
      reason,
      req.user.id
    );

    res.json({
      success: true,
      data: suspension,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * POST /api/security/unsuspend/:userId
 * Unsuspend a user (admin only)
 */
router.post("/api/security/unsuspend/:userId", auth, adminOnly, (req, res) => {
  try {
    const { userId } = req.params;

    const unsuspension = securityEnforcement.unsuspendUser(
      userId,
      req.user.id
    );

    res.json({
      success: true,
      data: unsuspension,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

module.exports = router;
