/**
 * Invoicing System - Phase 13 Step 5
 * Generates invoices on payout and contract completion
 * Maintains immutable invoice records for financial audit trails
 */

const { v4: uuidv4 } = require("uuid");
const db = require("./db");

/**
 * Create a new invoice
 * @param {string} contractId - Contract ID
 * @param {string} payerId - User ID of payer
 * @param {string} payeeId - User ID of payee
 * @param {number} amount - Invoice amount in cents
 * @param {string} currency - Currency code (USD, EUR, GBP, etc)
 * @param {string} createdBy - User ID who created invoice
 * @param {object} metadata - Additional metadata (optional)
 * @returns {object} Created invoice
 */
function createInvoice(
  contractId,
  payerId,
  payeeId,
  amount,
  currency,
  createdBy,
  metadata = {}
) {
  if (!contractId || !payerId || !payeeId || !amount || !currency) {
    throw new Error("Missing required fields for invoice creation");
  }

  if (amount <= 0) {
    throw new Error("Invoice amount must be greater than 0");
  }

  if (payerId === payeeId) {
    throw new Error("Payer and payee cannot be the same");
  }

  const invoiceId = uuidv4();
  const createdAt = new Date().toISOString();

  try {
    const stmt = db.prepare(`
      INSERT INTO invoices (
        id, contractId, payerId, payeeId, amount, currency,
        status, metadata, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      invoiceId,
      contractId,
      payerId,
      payeeId,
      amount,
      currency,
      "PENDING",
      JSON.stringify(metadata),
      createdBy,
      createdAt
    );

    return {
      id: invoiceId,
      contractId,
      payerId,
      payeeId,
      amount,
      currency,
      status: "PENDING",
      metadata,
      createdBy,
      createdAt,
    };
  } catch (error) {
    throw new Error(`Failed to create invoice: ${error.message}`);
  }
}

/**
 * Get all invoices for a user (as payer or payee)
 * @param {string} userId - User ID
 * @param {object} filters - Optional filters
 * @returns {array} Array of invoices
 */
function getInvoices(userId, filters = {}) {
  if (!userId) {
    throw new Error("User ID required");
  }

  try {
    let query = `
      SELECT * FROM invoices
      WHERE payerId = ? OR payeeId = ?
    `;
    const params = [userId, userId];

    if (filters.status) {
      query += ` AND status = ?`;
      params.push(filters.status);
    }

    if (filters.contractId) {
      query += ` AND contractId = ?`;
      params.push(filters.contractId);
    }

    if (filters.currency) {
      query += ` AND currency = ?`;
      params.push(filters.currency);
    }

    query += ` ORDER BY createdAt DESC`;

    const stmt = db.prepare(query);
    const invoices = stmt.all(...params);

    return invoices.map((inv) => ({
      ...inv,
      metadata: inv.metadata ? JSON.parse(inv.metadata) : {},
    }));
  } catch (error) {
    throw new Error(`Failed to fetch invoices: ${error.message}`);
  }
}

/**
 * Get specific invoice by ID
 * @param {string} invoiceId - Invoice ID
 * @returns {object} Invoice details
 */
function getInvoice(invoiceId) {
  if (!invoiceId) {
    throw new Error("Invoice ID required");
  }

  try {
    const stmt = db.prepare(`SELECT * FROM invoices WHERE id = ?`);
    const invoice = stmt.get(invoiceId);

    if (!invoice) {
      return null;
    }

    return {
      ...invoice,
      metadata: invoice.metadata ? JSON.parse(invoice.metadata) : {},
    };
  } catch (error) {
    throw new Error(`Failed to fetch invoice: ${error.message}`);
  }
}

/**
 * Get all invoices for a contract
 * @param {string} contractId - Contract ID
 * @returns {array} Array of invoices
 */
function getInvoicesByContract(contractId) {
  if (!contractId) {
    throw new Error("Contract ID required");
  }

  try {
    const stmt = db.prepare(`
      SELECT * FROM invoices
      WHERE contractId = ?
      ORDER BY createdAt DESC
    `);
    const invoices = stmt.all(contractId);

    return invoices.map((inv) => ({
      ...inv,
      metadata: inv.metadata ? JSON.parse(inv.metadata) : {},
    }));
  } catch (error) {
    throw new Error(`Failed to fetch contract invoices: ${error.message}`);
  }
}

/**
 * Update invoice status
 * @param {string} invoiceId - Invoice ID
 * @param {string} newStatus - New status (PENDING, PAID, CANCELLED)
 * @param {object} metadata - Additional metadata to merge
 * @returns {object} Updated invoice
 */
function updateInvoiceStatus(invoiceId, newStatus, metadata = {}) {
  if (!invoiceId || !newStatus) {
    throw new Error("Invoice ID and status required");
  }

  const validStatuses = ["PENDING", "PAID", "CANCELLED", "OVERDUE"];
  if (!validStatuses.includes(newStatus)) {
    throw new Error(
      `Invalid status. Must be one of: ${validStatuses.join(", ")}`
    );
  }

  try {
    const existing = getInvoice(invoiceId);
    if (!existing) {
      throw new Error("Invoice not found");
    }

    const updatedMetadata = {
      ...existing.metadata,
      ...metadata,
      statusHistory: [
        ...(existing.metadata?.statusHistory || []),
        {
          status: existing.status,
          changedAt: new Date().toISOString(),
        },
      ],
    };

    const stmt = db.prepare(`
      UPDATE invoices
      SET status = ?, metadata = ?, updatedAt = ?
      WHERE id = ?
    `);

    const updatedAt = new Date().toISOString();
    stmt.run(newStatus, JSON.stringify(updatedMetadata), updatedAt, invoiceId);

    return getInvoice(invoiceId);
  } catch (error) {
    throw new Error(`Failed to update invoice status: ${error.message}`);
  }
}

/**
 * Get invoice statistics for a user
 * @param {string} userId - User ID
 * @returns {object} Invoice statistics
 */
function getInvoiceStats(userId) {
  if (!userId) {
    throw new Error("User ID required");
  }

  try {
    // Total amount as payer
    const payerStmt = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM invoices
      WHERE payerId = ?
    `);
    const payerTotal = payerStmt.get(userId).total;

    // Total amount as payee
    const payeeStmt = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM invoices
      WHERE payeeId = ?
    `);
    const payeeTotal = payeeStmt.get(userId).total;

    // Invoices by status
    const statusStmt = db.prepare(`
      SELECT status, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      WHERE payerId = ? OR payeeId = ?
      GROUP BY status
    `);
    const statusBreakdown = statusStmt.all(userId, userId);

    // Invoices by currency
    const currencyStmt = db.prepare(`
      SELECT currency, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      WHERE payerId = ? OR payeeId = ?
      GROUP BY currency
    `);
    const currencyBreakdown = currencyStmt.all(userId, userId);

    return {
      userId,
      totalAsPayer: payerTotal,
      totalAsPayee: payeeTotal,
      netBalance: payeeTotal - payerTotal,
      statusBreakdown: statusBreakdown.reduce((acc, row) => {
        acc[row.status] = { count: row.count, total: row.total };
        return acc;
      }, {}),
      currencyBreakdown: currencyBreakdown.reduce((acc, row) => {
        acc[row.currency] = { count: row.count, total: row.total };
        return acc;
      }, {}),
    };
  } catch (error) {
    throw new Error(`Failed to fetch invoice statistics: ${error.message}`);
  }
}

/**
 * Get invoice count for a user
 * @param {string} userId - User ID
 * @param {object} filters - Optional status filter
 * @returns {number} Count of invoices
 */
function getInvoiceCount(userId, filters = {}) {
  if (!userId) {
    throw new Error("User ID required");
  }

  try {
    let query = `
      SELECT COUNT(*) as count
      FROM invoices
      WHERE (payerId = ? OR payeeId = ?)
    `;
    const params = [userId, userId];

    if (filters.status) {
      query += ` AND status = ?`;
      params.push(filters.status);
    }

    const stmt = db.prepare(query);
    return stmt.get(...params).count;
  } catch (error) {
    throw new Error(`Failed to count invoices: ${error.message}`);
  }
}

/**
 * Get all invoices (admin only)
 * @param {object} filters - Optional filters
 * @returns {array} All invoices in system
 */
function getAllInvoices(filters = {}) {
  try {
    let query = `SELECT * FROM invoices WHERE 1=1`;
    const params = [];

    if (filters.status) {
      query += ` AND status = ?`;
      params.push(filters.status);
    }

    if (filters.contractId) {
      query += ` AND contractId = ?`;
      params.push(filters.contractId);
    }

    if (filters.userId) {
      query += ` AND (payerId = ? OR payeeId = ?)`;
      params.push(filters.userId, filters.userId);
    }

    query += ` ORDER BY createdAt DESC`;

    const stmt = db.prepare(query);
    const invoices = stmt.all(...params);

    return invoices.map((inv) => ({
      ...inv,
      metadata: inv.metadata ? JSON.parse(inv.metadata) : {},
    }));
  } catch (error) {
    throw new Error(`Failed to fetch all invoices: ${error.message}`);
  }
}

/**
 * Get system-wide invoice statistics (admin)
 * @returns {object} System statistics
 */
function getSystemInvoiceStats() {
  try {
    // Total invoices and revenue
    const totalStmt = db.prepare(`
      SELECT
        COUNT(*) as totalInvoices,
        COALESCE(SUM(amount), 0) as totalAmount,
        COUNT(DISTINCT contractId) as totalContracts
      FROM invoices
    `);
    const totals = totalStmt.get();

    // Status breakdown
    const statusStmt = db.prepare(`
      SELECT status, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      GROUP BY status
    `);
    const statusBreakdown = statusStmt.all();

    // Currency breakdown
    const currencyStmt = db.prepare(`
      SELECT currency, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      GROUP BY currency
    `);
    const currencyBreakdown = currencyStmt.all();

    // Daily invoice count (last 30 days)
    const dailyStmt = db.prepare(`
      SELECT DATE(createdAt) as date, COUNT(*) as count, SUM(amount) as total
      FROM invoices
      WHERE createdAt >= datetime('now', '-30 days')
      GROUP BY DATE(createdAt)
      ORDER BY date DESC
    `);
    const dailyStats = dailyStmt.all();

    return {
      totalInvoices: totals.totalInvoices,
      totalAmount: totals.totalAmount,
      totalContracts: totals.totalContracts,
      statusBreakdown: statusBreakdown.reduce((acc, row) => {
        acc[row.status] = { count: row.count, total: row.total };
        return acc;
      }, {}),
      currencyBreakdown: currencyBreakdown.reduce((acc, row) => {
        acc[row.currency] = { count: row.count, total: row.total };
        return acc;
      }, {}),
      last30Days: {
        dailyStats,
        averagePerDay: totalInvoices.totalInvoices / 30,
      },
    };
  } catch (error) {
    throw new Error(
      `Failed to fetch system invoice statistics: ${error.message}`
    );
  }
}

module.exports = {
  createInvoice,
  getInvoices,
  getInvoice,
  getInvoicesByContract,
  updateInvoiceStatus,
  getInvoiceStats,
  getInvoiceCount,
  getAllInvoices,
  getSystemInvoiceStats,
};
