/**
 * Invoice Routes - Phase 13 Step 5
 * REST API for invoice management and retrieval
 */

const express = require("express");
const router = express.Router();
const invoicing = require("./invoicing");
const { authenticateToken } = require("./middleware/auth");

/**
 * GET /api/invoices
 * Get all invoices for the authenticated user (as payer or payee)
 */
router.get("/invoices", authenticateToken, (req, res) => {
  try {
    const { status, contractId, currency } = req.query;
    const filters = {};

    if (status) {
      const validStatuses = ["PENDING", "PAID", "CANCELLED", "OVERDUE"];
      if (!validStatuses.includes(status.toUpperCase())) {
        return res.status(400).json({
          error: "Invalid status filter",
          validValues: validStatuses,
        });
      }
      filters.status = status.toUpperCase();
    }

    if (contractId) filters.contractId = contractId;
    if (currency) filters.currency = currency.toUpperCase();

    const invoices = invoicing.getInvoices(req.user.userId, filters);
    const count = invoicing.getInvoiceCount(req.user.userId, filters);

    res.json({
      success: true,
      data: invoices,
      meta: {
        count,
        filters,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * GET /api/invoices/:id
 * Get a specific invoice by ID
 */
router.get("/invoices/:id", authenticateToken, (req, res) => {
  try {
    const invoice = invoicing.getInvoice(req.params.id);

    if (!invoice) {
      return res.status(404).json({ error: "Invoice not found" });
    }

    // Check authorization: user must be payer or payee
    if (invoice.payerId !== req.user.userId && invoice.payeeId !== req.user.userId) {
      return res.status(403).json({
        error: "Unauthorized to view this invoice",
      });
    }

    res.json({
      success: true,
      data: invoice,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/invoices/contract/:contractId
 * Get all invoices for a specific contract
 */
router.get("/invoices/contract/:contractId", authenticateToken, (req, res) => {
  try {
    const invoices = invoicing.getInvoicesByContract(req.params.contractId);

    res.json({
      success: true,
      data: invoices,
      meta: {
        count: invoices.length,
        contractId: req.params.contractId,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/invoices/stats
 * Get invoice statistics for the authenticated user
 */
router.get("/invoices/stats", authenticateToken, (req, res) => {
  try {
    const stats = invoicing.getInvoiceStats(req.user.userId);

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * ADMIN ENDPOINTS
 */

/**
 * GET /api/admin/invoices
 * Get all invoices in the system (admin only)
 */
router.get("/admin/invoices", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const { status, contractId, userId } = req.query;
    const filters = {};

    if (status) filters.status = status.toUpperCase();
    if (contractId) filters.contractId = contractId;
    if (userId) filters.userId = userId;

    const invoices = invoicing.getAllInvoices(filters);

    res.json({
      success: true,
      data: invoices,
      meta: {
        count: invoices.length,
        filters,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/admin/invoices/system-stats
 * Get system-wide invoice statistics (admin only)
 */
router.get("/admin/invoices/system-stats", authenticateToken, (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Unauthorized. Admin access required.",
      });
    }

    const stats = invoicing.getSystemInvoiceStats();

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * INTERNAL ENDPOINTS (for system integration)
 * These should be called by internal services, not exposed directly
 */

/**
 * POST /api/internal/invoices
 * Create a new invoice (called by contract/payout services)
 * @internal
 */
router.post("/internal/invoices", authenticateToken, (req, res) => {
  try {
    const { contractId, payerId, payeeId, amount, currency, metadata } =
      req.body;

    if (!contractId || !payerId || !payeeId || !amount || !currency) {
      return res.status(400).json({
        error: "Missing required fields",
        required: [
          "contractId",
          "payerId",
          "payeeId",
          "amount",
          "currency",
        ],
      });
    }

    const invoice = invoicing.createInvoice(
      contractId,
      payerId,
      payeeId,
      amount,
      currency,
      req.user.userId,
      metadata
    );

    res.status(201).json({
      success: true,
      data: invoice,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * PUT /api/internal/invoices/:id/status
 * Update invoice status (called by payment processing)
 * @internal
 */
router.put("/internal/invoices/:id/status", authenticateToken, (req, res) => {
  try {
    const { status, metadata } = req.body;

    if (!status) {
      return res.status(400).json({ error: "Status field required" });
    }

    const invoice = invoicing.updateInvoiceStatus(
      req.params.id,
      status,
      metadata
    );

    res.json({
      success: true,
      data: invoice,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
