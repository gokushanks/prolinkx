const jwt = require("jsonwebtoken");
const logger = require("../utils/logger");

/**
 * Authenticate token and extract user info
 */
function authenticateToken(req, res, next) {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    logger.warn({ event: "auth_failure", ip: req.ip, error: err.message });
    return res.status(403).json({ error: "Invalid or expired token" });
  }
}

/**
 * Require admin role
 * Must be used after authenticateToken
 */
function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }

  // Check if user has admin role (super-admin or admin)
  const isAdmin = req.user.role === 'super-admin' || req.user.isAdmin === true;

  if (!isAdmin) {
    logger.warn({
      event: "unauthorized_admin_access",
      userId: req.user.id,
      ip: req.ip,
      path: req.originalUrl
    });
    return res.status(403).json({ error: "Admin access required" });
  }

  next();
}

/**
 * Require KYC verification
 * User must have completed KYC verification
 */
function requireKYCVerification(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const db = require("../db");
  const kyc = db.prepare(`
    SELECT status FROM kyc_profiles WHERE userId = ?
  `).get(req.user.id);

  if (!kyc || kyc.status !== 'VERIFIED') {
    return res.status(403).json({
      error: "KYC verification required",
      kycStatus: kyc?.status || 'NOT_STARTED'
    });
  }

  next();
}

/**
 * Check user risk level
 * Can restrict features based on risk score
 */
function checkRiskLevel(maxRiskLevel = 'HIGH') {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const db = require("../db");
    const riskProfile = db.prepare(`
      SELECT riskLevel FROM risk_scores WHERE userId = ?
    `).get(req.user.id);

    if (!riskProfile) {
      // Initialize risk profile if not exists
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO risk_scores (userId, score, riskLevel, flags, lastScoreUpdate, createdAt, updatedAt)
        VALUES (?, 25, 'LOW', '[]', ?, ?, ?)
      `).run(req.user.id, now, now, now);
      return next();
    }

    const riskLevels = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
    const userRiskValue = riskLevels[riskProfile.riskLevel] || 0;
    const maxRiskValue = riskLevels[maxRiskLevel] || 2;

    if (userRiskValue > maxRiskValue) {
      return res.status(403).json({
        error: `Risk level too high for this operation`,
        userRiskLevel: riskProfile.riskLevel,
        requiredMaxLevel: maxRiskLevel
      });
    }

    next();
  };
}

/**
 * Log compliance action
 */
function logComplianceAction(req, res, next) {
  // Attach logging function to request
  req.logComplianceAction = (action, entityType, entityId, details) => {
    const db = require("../db");
    const id = `audit_${require('crypto').randomBytes(8).toString('hex')}`;
    
    db.prepare(`
      INSERT INTO compliance_audit (
        id, action, entityType, entityId, userId, changes, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, action, entityType, entityId, req.user?.id,
      JSON.stringify(details || {}), new Date().toISOString()
    );
  };

  next();
}

/**
 * Verify admin action
 * Logs administrative actions for audit trail
 */
function requireAdminWithAudit(req, res, next) {
  // First authenticate and require admin
  authenticateToken(req, res, () => {
    requireAdmin(req, res, () => {
      logComplianceAction(req, res, next);
    });
  });
}

module.exports = {
  authenticateToken,
  requireAdmin,
  requireKYCVerification,
  checkRiskLevel,
  logComplianceAction,
  requireAdminWithAudit
};
