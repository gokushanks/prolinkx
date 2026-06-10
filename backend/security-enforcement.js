/**
 * Security Enforcement Module - Phase 13 Step 9
 * Compliance & AML/CFT Enforcement
 *
 * Ensures:
 * - KYC required for payouts
 * - High-risk users blocked
 * - Admin override logged
 */

const db = require("./db");
const activityLogging = require("./activity-logging");
const crypto = require("crypto");

// Risk level thresholds
const RISK_THRESHOLDS = {
  LOW: 30,
  MEDIUM: 60,
  HIGH: 80,
  CRITICAL: 95,
};

/**
 * Check if user is KYC verified
 * @param {string} userId - User ID to check
 * @returns {object} KYC verification status
 */
function checkKYCStatus(userId) {
  try {
    const stmt = db.prepare(`
      SELECT id, status, verificationLevel, verifiedAt
      FROM kyc_profiles
      WHERE userId = ?
    `);

    const kycProfile = stmt.get(userId);

    if (!kycProfile) {
      return {
        verified: false,
        status: "NOT_STARTED",
        level: "LEVEL_0",
        reason: "No KYC profile found",
      };
    }

    const isVerified =
      kycProfile.status === "APPROVED" ||
      kycProfile.status === "VERIFIED";

    return {
      verified: isVerified,
      status: kycProfile.status,
      level: kycProfile.verificationLevel || "LEVEL_0",
      verifiedAt: kycProfile.verifiedAt,
      reason: isVerified ? null : `KYC status is ${kycProfile.status}`,
    };
  } catch (error) {
    return {
      verified: false,
      status: "ERROR",
      level: "LEVEL_0",
      reason: `Error checking KYC: ${error.message}`,
    };
  }
}

/**
 * Check if user is flagged for high risk
 * @param {string} userId - User ID to check
 * @returns {object} Risk assessment
 */
function checkRiskStatus(userId) {
  try {
    const stmt = db.prepare(`
      SELECT id, riskScore, riskLevel, lastFlaggedAt
      FROM risk_assessments
      WHERE userId = ?
      ORDER BY lastFlaggedAt DESC
      LIMIT 1
    `);

    const riskAssessment = stmt.get(userId);

    if (!riskAssessment) {
      return {
        flagged: false,
        score: 0,
        level: "LOW",
        reason: null,
        blocked: false,
      };
    }

    const score = riskAssessment.riskScore || 0;
    const blocked = score >= RISK_THRESHOLDS.HIGH;

    let level = "LOW";
    if (score >= RISK_THRESHOLDS.CRITICAL) level = "CRITICAL";
    else if (score >= RISK_THRESHOLDS.HIGH) level = "HIGH";
    else if (score >= RISK_THRESHOLDS.MEDIUM) level = "MEDIUM";

    return {
      flagged: true,
      score,
      level,
      lastFlaggedAt: riskAssessment.lastFlaggedAt,
      reason: blocked
        ? `User flagged as ${level} risk (score: ${score})`
        : null,
      blocked,
    };
  } catch (error) {
    // Default to safe (blocked) if error
    return {
      flagged: true,
      score: 100,
      level: "ERROR",
      reason: `Error checking risk: ${error.message}`,
      blocked: true,
    };
  }
}

/**
 * Check if user is suspended
 * @param {string} userId - User ID to check
 * @returns {object} Suspension status
 */
function checkSuspensionStatus(userId) {
  try {
    const stmt = db.prepare(`
      SELECT id, suspended, suspendedAt, suspendedReason
      FROM users
      WHERE id = ?
    `);

    const user = stmt.get(userId);

    if (!user) {
      return {
        suspended: false,
        reason: null,
      };
    }

    return {
      suspended: user.suspended === 1,
      suspendedAt: user.suspendedAt,
      suspendedReason: user.suspendedReason,
      reason:
        user.suspended === 1
          ? `User suspended: ${user.suspendedReason}`
          : null,
    };
  } catch (error) {
    return {
      suspended: false,
      reason: `Error checking suspension: ${error.message}`,
    };
  }
}

/**
 * Perform comprehensive security check for payout
 * @param {string} userId - User ID requesting payout
 * @param {object} payoutDetails - Payout details (amount, destination)
 * @returns {object} Security check result
 */
function checkPayoutSecurity(userId, payoutDetails = {}) {
  const checks = {};
  const blockedReasons = [];
  let blocked = false;

  // Check KYC
  checks.kyc = checkKYCStatus(userId);
  if (!checks.kyc.verified) {
    blocked = true;
    blockedReasons.push(`KYC not verified: ${checks.kyc.reason}`);
  }

  // Check Risk
  checks.risk = checkRiskStatus(userId);
  if (checks.risk.blocked) {
    blocked = true;
    blockedReasons.push(checks.risk.reason);
  }

  // Check Suspension
  checks.suspension = checkSuspensionStatus(userId);
  if (checks.suspension.suspended) {
    blocked = true;
    blockedReasons.push(checks.suspension.reason);
  }

  return {
    allowed: !blocked,
    blocked,
    blockedReasons,
    checks,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Block a payout with enforcement logging
 * @param {string} userId - User ID
 * @param {object} payoutDetails - Payout details
 * @param {string} reason - Reason for block
 * @returns {object} Block record
 */
function blockPayout(userId, payoutDetails = {}, reason = "Security violation") {
  const id = crypto.randomUUID();

  try {
    const stmt = db.prepare(`
      INSERT INTO payout_blocks (id, userId, amount, reason, metadata, createdAt)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const now = new Date().toISOString();
    const metadata = JSON.stringify({
      ...payoutDetails,
      reason,
      timestamp: now,
    });

    stmt.run(
      id,
      userId,
      payoutDetails.amount || 0,
      reason,
      metadata,
      now
    );

    // Log enforcement action
    activityLogging.logActivity("PAYOUT", userId, "PayoutBlocked", {
      blockedAmount: payoutDetails.amount || 0,
      reason,
      enforcer: "SYSTEM",
    });

    return {
      id,
      userId,
      amount: payoutDetails.amount || 0,
      reason,
      createdAt: now,
      blocked: true,
    };
  } catch (error) {
    console.error(`Error blocking payout: ${error.message}`);
    throw error;
  }
}

/**
 * Override a payout block (admin action)
 * @param {string} payoutBlockId - ID of the payout block to override
 * @param {string} adminId - Admin user ID performing override
 * @param {string} reason - Reason for override
 * @returns {object} Override record
 */
function overridePayoutBlock(payoutBlockId, adminId, reason = "Admin override") {
  try {
    // Get the block record
    const blockStmt = db.prepare(`
      SELECT id, userId, amount, reason as blockReason
      FROM payout_blocks
      WHERE id = ?
    `);

    const block = blockStmt.get(payoutBlockId);

    if (!block) {
      throw new Error(`Payout block not found: ${payoutBlockId}`);
    }

    // Create override record
    const overrideId = crypto.randomUUID();
    const now = new Date().toISOString();

    const overrideStmt = db.prepare(`
      INSERT INTO payout_overrides (id, blockId, adminId, reason, createdAt)
      VALUES (?, ?, ?, ?, ?)
    `);

    overrideStmt.run(overrideId, payoutBlockId, adminId, reason, now);

    // Log the override
    activityLogging.logActivity("PAYOUT", block.userId, "PayoutBlockOverride", {
      blockId: payoutBlockId,
      originalReason: block.blockReason,
      overrideReason: reason,
      overriddenBy: adminId,
      amount: block.amount,
    });

    return {
      id: overrideId,
      blockId: payoutBlockId,
      userId: block.userId,
      adminId,
      reason,
      createdAt: now,
      overridden: true,
    };
  } catch (error) {
    console.error(`Error overriding payout block: ${error.message}`);
    throw error;
  }
}

/**
 * Get payout blocks for a user
 * @param {string} userId - User ID
 * @param {object} options - Query options
 * @returns {array} Payout blocks
 */
function getPayoutBlocks(userId, options = {}) {
  try {
    const limit = options.limit || 100;
    const offset = options.offset || 0;

    const stmt = db.prepare(`
      SELECT id, userId, amount, reason, metadata, createdAt
      FROM payout_blocks
      WHERE userId = ?
      ORDER BY createdAt DESC
      LIMIT ? OFFSET ?
    `);

    const blocks = stmt.all(userId, limit, offset);

    return blocks.map((block) => ({
      ...block,
      metadata: JSON.parse(block.metadata || "{}"),
    }));
  } catch (error) {
    console.error(`Error getting payout blocks: ${error.message}`);
    throw error;
  }
}

/**
 * Get overrides for a block
 * @param {string} blockId - Block ID
 * @returns {array} Overrides
 */
function getBlockOverrides(blockId) {
  try {
    const stmt = db.prepare(`
      SELECT id, blockId, adminId, reason, createdAt
      FROM payout_overrides
      WHERE blockId = ?
      ORDER BY createdAt DESC
    `);

    return stmt.all(blockId);
  } catch (error) {
    console.error(`Error getting overrides: ${error.message}`);
    throw error;
  }
}

/**
 * Get all enforcement violations (blocks and appeals)
 * @param {object} filters - Filter options
 * @returns {array} Enforcement records
 */
function getEnforcementHistory(filters = {}) {
  try {
    let query = `
      SELECT id, userId, amount, reason, 'BLOCK' as type, createdAt
      FROM payout_blocks
      WHERE 1=1
    `;
    const params = [];

    if (filters.userId) {
      query += " AND userId = ?";
      params.push(filters.userId);
    }

    if (filters.startDate) {
      query += " AND createdAt >= ?";
      params.push(filters.startDate);
    }

    if (filters.endDate) {
      query += " AND createdAt <= ?";
      params.push(filters.endDate);
    }

    query += " ORDER BY createdAt DESC";

    if (filters.limit) {
      query += " LIMIT ?";
      params.push(filters.limit);
    }

    const stmt = db.prepare(query);
    return stmt.all(...params);
  } catch (error) {
    console.error(`Error getting enforcement history: ${error.message}`);
    throw error;
  }
}

/**
 * Get enforcement statistics
 * @param {object} options - Filter options
 * @returns {object} Statistics
 */
function getEnforcementStats(options = {}) {
  try {
    // Total blocks
    let blockQuery = "SELECT COUNT(*) as total FROM payout_blocks WHERE 1=1";
    const blockParams = [];

    if (options.startDate) {
      blockQuery += " AND createdAt >= ?";
      blockParams.push(options.startDate);
    }

    if (options.endDate) {
      blockQuery += " AND createdAt <= ?";
      blockParams.push(options.endDate);
    }

    const blockStmt = db.prepare(blockQuery);
    const blockCount = blockStmt.get(...blockParams);

    // Blocks by reason
    let reasonQuery = `
      SELECT reason, COUNT(*) as count
      FROM payout_blocks
      WHERE 1=1
    `;
    const reasonParams = [];

    if (options.startDate) {
      reasonQuery += " AND createdAt >= ?";
      reasonParams.push(options.startDate);
    }

    if (options.endDate) {
      reasonQuery += " AND createdAt <= ?";
      reasonParams.push(options.endDate);
    }

    reasonQuery += " GROUP BY reason ORDER BY count DESC";

    const reasonStmt = db.prepare(reasonQuery);
    const blocksByReason = reasonStmt.all(...reasonParams);

    // Total overrides
    const overrideStmt = db.prepare(
      "SELECT COUNT(*) as total FROM payout_overrides"
    );
    const overrideCount = overrideStmt.get();

    // Total blocked amount
    let amountQuery =
      "SELECT COALESCE(SUM(amount), 0) as total FROM payout_blocks WHERE 1=1";
    const amountParams = [];

    if (options.startDate) {
      amountQuery += " AND createdAt >= ?";
      amountParams.push(options.startDate);
    }

    if (options.endDate) {
      amountQuery += " AND createdAt <= ?";
      amountParams.push(options.endDate);
    }

    const amountStmt = db.prepare(amountQuery);
    const blockedAmount = amountStmt.get(...amountParams);

    return {
      totalBlocks: blockCount.total,
      totalOverrides: overrideCount.total,
      totalBlockedAmount: blockedAmount.total,
      blocksByReason,
      period: {
        startDate: options.startDate || "N/A",
        endDate: options.endDate || "N/A",
      },
    };
  } catch (error) {
    console.error(`Error getting enforcement stats: ${error.message}`);
    throw error;
  }
}

/**
 * Create OFAC/Sanctions screening record
 * @param {string} userId - User ID screened
 * @param {object} screeningDetails - Screening results
 * @returns {object} Screening record
 */
function recordScreening(userId, screeningDetails = {}) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    const stmt = db.prepare(`
      INSERT INTO sanctions_screening (id, userId, status, metadata, createdAt)
      VALUES (?, ?, ?, ?, ?)
    `);

    const metadata = JSON.stringify({
      ...screeningDetails,
      timestamp: now,
    });

    const status = screeningDetails.matched ? "MATCHED" : "CLEAR";

    stmt.run(id, userId, status, metadata, now);

    if (screeningDetails.matched) {
      // Log sanctions match
      activityLogging.logActivity("SANCTIONS", userId, "SanctionsMatch", {
        screeningId: id,
        ...screeningDetails,
      });

      // Block payout automatically
      blockPayout(userId, { amount: 0 }, `Sanctions match: ${screeningDetails.reason}`);
    }

    return {
      id,
      userId,
      status,
      ...screeningDetails,
      createdAt: now,
    };
  } catch (error) {
    console.error(`Error recording screening: ${error.message}`);
    throw error;
  }
}

/**
 * Get screening history for user
 * @param {string} userId - User ID
 * @returns {array} Screening records
 */
function getScreeningHistory(userId) {
  try {
    const stmt = db.prepare(`
      SELECT id, userId, status, metadata, createdAt
      FROM sanctions_screening
      WHERE userId = ?
      ORDER BY createdAt DESC
    `);

    const records = stmt.all(userId);

    return records.map((record) => ({
      ...record,
      metadata: JSON.parse(record.metadata || "{}"),
    }));
  } catch (error) {
    console.error(`Error getting screening history: ${error.message}`);
    throw error;
  }
}

/**
 * Suspend a user (admin action)
 * @param {string} userId - User ID to suspend
 * @param {string} reason - Reason for suspension
 * @param {string} adminId - Admin ID performing suspension
 * @returns {object} Suspension record
 */
function suspendUser(userId, reason, adminId = "SYSTEM") {
  try {
    const now = new Date().toISOString();

    const stmt = db.prepare(`
      UPDATE users
      SET suspended = 1, suspendedAt = ?, suspendedReason = ?, updatedAt = ?
      WHERE id = ?
    `);

    stmt.run(now, reason, now, userId);

    // Log suspension
    activityLogging.logActivity("USER", userId, "UserSuspended", {
      reason,
      suspendedBy: adminId,
      suspendedAt: now,
    });

    // Block any pending payouts
    blockPayout(userId, { amount: 0 }, `User suspended: ${reason}`);

    return {
      userId,
      suspended: true,
      reason,
      suspendedAt: now,
      suspendedBy: adminId,
    };
  } catch (error) {
    console.error(`Error suspending user: ${error.message}`);
    throw error;
  }
}

/**
 * Unsuspend a user (admin action)
 * @param {string} userId - User ID to unsuspend
 * @param {string} adminId - Admin ID performing action
 * @returns {object} Result
 */
function unsuspendUser(userId, adminId = "SYSTEM") {
  try {
    const now = new Date().toISOString();

    const stmt = db.prepare(`
      UPDATE users
      SET suspended = 0, suspendedAt = NULL, suspendedReason = NULL, updatedAt = ?
      WHERE id = ?
    `);

    stmt.run(now, userId);

    // Log unsuspension
    activityLogging.logActivity("USER", userId, "UserUnsuspended", {
      unsuspendedBy: adminId,
      unsuspendedAt: now,
    });

    return {
      userId,
      suspended: false,
      unsuspendedAt: now,
      unsuspendedBy: adminId,
    };
  } catch (error) {
    console.error(`Error unsuspending user: ${error.message}`);
    throw error;
  }
}

module.exports = {
  // Status checks
  checkKYCStatus,
  checkRiskStatus,
  checkSuspensionStatus,
  checkPayoutSecurity,

  // Enforcement actions
  blockPayout,
  overridePayoutBlock,
  getPayoutBlocks,
  getBlockOverrides,

  // Reporting
  getEnforcementHistory,
  getEnforcementStats,

  // Sanctions
  recordScreening,
  getScreeningHistory,

  // User suspension
  suspendUser,
  unsuspendUser,

  // Constants
  RISK_THRESHOLDS,
};
