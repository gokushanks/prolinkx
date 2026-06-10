/**
 * Contract Versioning Routes
 * API endpoints for contract version history management
 * Phase 13 Step 4
 */

const express = require("express");
const router = express.Router();
const { authenticateToken } = require("./middleware/auth");
const contractVersioning = require("./contract-versioning");

/**
 * GET /api/contracts/:contractId/versions
 * Get all versions of a contract
 * Auth: Required
 */
router.get("/contracts/:contractId/versions", authenticateToken, (req, res) => {
  try {
    const { contractId } = req.params;

    if (!contractId) {
      return res.status(400).json({ error: "contractId is required" });
    }

    const versions = contractVersioning.getContractVersions(contractId);

    res.json({
      success: true,
      contractId,
      totalVersions: versions.length,
      versions,
    });
  } catch (error) {
    console.error("Error fetching contract versions:", error);
    res.status(500).json({
      error: "Failed to fetch contract versions",
      message: error.message,
    });
  }
});

/**
 * GET /api/contracts/:contractId/versions/latest
 * Get the latest version of a contract
 * Auth: Required
 */
router.get("/contracts/:contractId/versions/latest", authenticateToken, (req, res) => {
  try {
    const { contractId } = req.params;

    if (!contractId) {
      return res.status(400).json({ error: "contractId is required" });
    }

    const version = contractVersioning.getLatestContractVersion(contractId);

    if (!version) {
      return res.status(404).json({ error: "No versions found for this contract" });
    }

    res.json({
      success: true,
      contractId,
      version,
    });
  } catch (error) {
    console.error("Error fetching latest version:", error);
    res.status(500).json({
      error: "Failed to fetch latest version",
      message: error.message,
    });
  }
});

/**
 * GET /api/contracts/:contractId/versions/:versionNumber
 * Get a specific version of a contract
 * Auth: Required
 */
router.get(
  "/contracts/:contractId/versions/:versionNumber",
  authenticateToken,
  (req, res) => {
    try {
      const { contractId, versionNumber } = req.params;

      if (!contractId || !versionNumber) {
        return res
          .status(400)
          .json({ error: "contractId and versionNumber are required" });
      }

      const version = contractVersioning.getContractVersion(
        contractId,
        parseInt(versionNumber)
      );

      if (!version) {
        return res.status(404).json({
          error: `Version ${versionNumber} not found for contract ${contractId}`,
        });
      }

      res.json({
        success: true,
        contractId,
        version,
      });
    } catch (error) {
      console.error("Error fetching contract version:", error);
      res.status(500).json({
        error: "Failed to fetch contract version",
        message: error.message,
      });
    }
  }
);

/**
 * GET /api/contracts/:contractId/version-history
 * Get version history with changes between versions
 * Auth: Required
 */
router.get("/contracts/:contractId/version-history", authenticateToken, (req, res) => {
  try {
    const { contractId } = req.params;

    if (!contractId) {
      return res.status(400).json({ error: "contractId is required" });
    }

    const history = contractVersioning.getVersionHistory(contractId);

    res.json({
      success: true,
      contractId,
      totalVersions: history.length,
      history,
    });
  } catch (error) {
    console.error("Error fetching version history:", error);
    res.status(500).json({
      error: "Failed to fetch version history",
      message: error.message,
    });
  }
});

/**
 * POST /api/contracts/:contractId/versions/compare
 * Compare two contract versions
 * Auth: Required
 * Body: { version1: number, version2: number }
 */
router.post(
  "/contracts/:contractId/versions/compare",
  authenticateToken,
  (req, res) => {
    try {
      const { contractId } = req.params;
      const { version1, version2 } = req.body;

      if (!contractId || !version1 || !version2) {
        return res
          .status(400)
          .json({ error: "contractId, version1, and version2 are required" });
      }

      const comparison = contractVersioning.compareVersions(
        contractId,
        version1,
        version2
      );

      res.json({
        success: true,
        comparison,
      });
    } catch (error) {
      console.error("Error comparing versions:", error);
      res.status(500).json({
        error: "Failed to compare versions",
        message: error.message,
      });
    }
  }
);

/**
 * GET /api/contracts/:contractId/version-count
 * Get the version count for a contract
 * Auth: Required
 */
router.get("/contracts/:contractId/version-count", authenticateToken, (req, res) => {
  try {
    const { contractId } = req.params;

    if (!contractId) {
      return res.status(400).json({ error: "contractId is required" });
    }

    const count = contractVersioning.getVersionCount(contractId);

    res.json({
      success: true,
      contractId,
      versionCount: count,
    });
  } catch (error) {
    console.error("Error fetching version count:", error);
    res.status(500).json({
      error: "Failed to fetch version count",
      message: error.message,
    });
  }
});

/**
 * GET /api/admin/contracts-with-versions
 * Get all contracts with version statistics (admin only)
 * Auth: Required
 */
router.get("/admin/contracts-with-versions", authenticateToken, (req, res) => {
  try {
    // Check if user has admin role
    const user = req.user;
    if (!user || user.role !== "admin") {
      return res.status(403).json({ error: "Admin access required" });
    }

    const stats = contractVersioning.getContractsWithVersionStats();

    res.json({
      success: true,
      totalContracts: stats.length,
      stats,
    });
  } catch (error) {
    console.error("Error fetching contracts with versions:", error);
    res.status(500).json({
      error: "Failed to fetch contracts with versions",
      message: error.message,
    });
  }
});

/**
 * DELETE /api/admin/contracts/:contractId/versions
 * Delete all versions of a contract (admin only)
 * Auth: Required, Admin role
 */
router.delete("/admin/contracts/:contractId/versions", authenticateToken, (req, res) => {
  try {
    // Check if user has admin role
    const user = req.user;
    if (!user || user.role !== "admin") {
      return res.status(403).json({ error: "Admin access required" });
    }

    const { contractId } = req.params;

    if (!contractId) {
      return res.status(400).json({ error: "contractId is required" });
    }

    const result = contractVersioning.deleteContractVersions(contractId);

    res.json({
      success: true,
      message: "Contract versions deleted",
      result,
    });
  } catch (error) {
    console.error("Error deleting contract versions:", error);
    res.status(500).json({
      error: "Failed to delete contract versions",
      message: error.message,
    });
  }
});

module.exports = router;
