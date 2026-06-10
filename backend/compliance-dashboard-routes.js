/**
 * Compliance Dashboard Routes - Phase 13 Step 7
 * Admin endpoints for KYC, risk, audit, and invoice monitoring
 */

const express = require("express");
const router = express.Router();
const complianceDashboard = require("./compliance-dashboard");
const { authenticateToken } = require("./middleware/auth");

/**
 * GET /api/admin/kyc
 * KYC verification overview and status
 * Admin only
 */
router.get("/admin/kyc", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const kycData = complianceDashboard.getKYCOverview();

    res.json({
      success: true,
      data: kycData,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/risk
 * Risk scoring and fraud detection overview
 * Admin only
 */
router.get("/admin/risk", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const riskData = complianceDashboard.getRiskOverview();

    res.json({
      success: true,
      data: riskData,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/audit
 * Financial audit log overview and suspicious activity
 * Admin only
 */
router.get("/admin/audit", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const auditData = complianceDashboard.getAuditOverview();

    res.json({
      success: true,
      data: auditData,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/invoices
 * Invoice tracking and overdue payment overview
 * Admin only
 */
router.get("/admin/invoices", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const invoiceData = complianceDashboard.getInvoiceOverview();

    res.json({
      success: true,
      data: invoiceData,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/admin/compliance
 * Comprehensive compliance dashboard (all systems combined)
 * Admin only
 */
router.get("/admin/compliance", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const dashboardData = complianceDashboard.getComplianceDashboard();

    res.json({
      success: true,
      data: dashboardData,
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

module.exports = router;
