/**
 * Invoicing System Tests - Phase 13 Step 5
 * Comprehensive test suite for invoice creation, retrieval, and management
 */

const assert = require("assert");
const jwt = require("jsonwebtoken");
const db = require("../db");
const invoicing = require("../invoicing");

const TEST_USER_ID = "test-user-" + Date.now();
const TEST_PAYER_ID = "payer-" + Date.now();
const TEST_PAYEE_ID = "payee-" + Date.now();
const TEST_CONTRACT_ID = "contract-" + Date.now();

function generateTestToken(userId, role = "user") {
  return jwt.sign(
    { userId, role },
    process.env.JWT_SECRET || "test-secret",
    { expiresIn: "1h" }
  );
}

function createTestInvoice(overrides = {}) {
  return invoicing.createInvoice(
    overrides.contractId || TEST_CONTRACT_ID,
    overrides.payerId || TEST_PAYER_ID,
    overrides.payeeId || overrides.payeeId || TEST_PAYEE_ID,
    overrides.amount || 50000,
    overrides.currency || "USD",
    TEST_USER_ID,
    overrides.metadata || {}
  );
}

function cleanupTestData() {
  try {
    db.prepare(`DELETE FROM invoices WHERE contractId LIKE 'contract-%'`).run();
  } catch (e) {
    // Table might not exist yet
  }
}

describe("Invoicing System - Phase 13 Step 5", () => {
  before(() => {
    cleanupTestData();
  });

  after(() => {
    cleanupTestData();
  });

  describe("Invoice Creation", () => {
    it("Test 1: Should create a new invoice with valid data", () => {
      const invoice = createTestInvoice();

      assert.ok(invoice.id, "Invoice ID should be generated");
      assert.strictEqual(invoice.contractId, TEST_CONTRACT_ID);
      assert.strictEqual(invoice.payerId, TEST_PAYER_ID);
      assert.strictEqual(invoice.payeeId, TEST_PAYEE_ID);
      assert.strictEqual(invoice.amount, 50000);
      assert.strictEqual(invoice.currency, "USD");
      assert.strictEqual(invoice.status, "PENDING");
      assert.ok(invoice.createdAt, "Creation timestamp should exist");
    });

    it("Test 2: Should reject invoice without required fields", () => {
      assert.throws(
        () => invoicing.createInvoice("", "payer", "payee", 100, "USD"),
        /Missing required fields/
      );

      assert.throws(
        () =>
          invoicing.createInvoice(TEST_CONTRACT_ID, null, TEST_PAYEE_ID, 100, "USD"),
        /Missing required fields/
      );
    });

    it("Test 3: Should reject invoice with invalid amount", () => {
      assert.throws(
        () =>
          invoicing.createInvoice(
            TEST_CONTRACT_ID,
            TEST_PAYER_ID,
            TEST_PAYEE_ID,
            0,
            "USD"
          ),
        /must be greater than 0/
      );

      assert.throws(
        () =>
          invoicing.createInvoice(
            TEST_CONTRACT_ID,
            TEST_PAYER_ID,
            TEST_PAYEE_ID,
            -100,
            "USD"
          ),
        /must be greater than 0/
      );
    });

    it("Test 4: Should reject invoice where payer equals payee", () => {
      assert.throws(
        () =>
          invoicing.createInvoice(
            TEST_CONTRACT_ID,
            TEST_PAYER_ID,
            TEST_PAYER_ID,
            100,
            "USD"
          ),
        /Payer and payee cannot be the same/
      );
    });

    it("Test 5: Should create invoices with different currencies", () => {
      const usdInvoice = createTestInvoice({ currency: "USD" });
      const eurInvoice = createTestInvoice({
        payeeId: "payee-eur",
        currency: "EUR",
      });
      const gbpInvoice = createTestInvoice({
        payeeId: "payee-gbp",
        currency: "GBP",
      });

      assert.strictEqual(usdInvoice.currency, "USD");
      assert.strictEqual(eurInvoice.currency, "EUR");
      assert.strictEqual(gbpInvoice.currency, "GBP");
    });
  });

  describe("Invoice Retrieval", () => {
    before(() => {
      cleanupTestData();
      createTestInvoice({
        payerId: TEST_PAYER_ID,
        payeeId: TEST_PAYEE_ID,
      });
      createTestInvoice({
        payerId: TEST_PAYER_ID,
        payeeId: TEST_PAYEE_ID,
        amount: 75000,
      });
    });

    it("Test 6: Should retrieve invoice by ID", () => {
      const created = createTestInvoice();
      const retrieved = invoicing.getInvoice(created.id);

      assert.ok(retrieved, "Invoice should be retrieved");
      assert.strictEqual(retrieved.id, created.id);
      assert.strictEqual(retrieved.amount, created.amount);
    });

    it("Test 7: Should return null for non-existent invoice", () => {
      const result = invoicing.getInvoice("non-existent-id");
      assert.strictEqual(result, null);
    });

    it("Test 8: Should get all invoices for a user", () => {
      const invoices = invoicing.getInvoices(TEST_PAYER_ID);

      assert.ok(Array.isArray(invoices), "Should return array");
      assert.ok(invoices.length > 0, "Should have invoices");
    });

    it("Test 9: Should filter invoices by status", () => {
      createTestInvoice();
      const pending = invoicing.getInvoices(TEST_PAYER_ID, { status: "PENDING" });

      assert.ok(pending.length > 0, "Should have pending invoices");
      pending.forEach((inv) => {
        assert.strictEqual(
          inv.status,
          "PENDING",
          "All should be PENDING status"
        );
      });
    });

    it("Test 10: Should filter invoices by contract", () => {
      const invoices = invoicing.getInvoices(TEST_PAYER_ID, {
        contractId: TEST_CONTRACT_ID,
      });

      assert.ok(invoices.length > 0, "Should have contract invoices");
      invoices.forEach((inv) => {
        assert.strictEqual(
          inv.contractId,
          TEST_CONTRACT_ID,
          "All should match contract"
        );
      });
    });
  });

  describe("Invoice Status Management", () => {
    let testInvoice;

    before(() => {
      cleanupTestData();
      testInvoice = createTestInvoice();
    });

    it("Test 11: Should update invoice status to PAID", () => {
      const updated = invoicing.updateInvoiceStatus(testInvoice.id, "PAID");

      assert.strictEqual(updated.status, "PAID");
      assert.ok(
        updated.metadata.statusHistory,
        "Should track status history"
      );
    });

    it("Test 12: Should track status history", () => {
      const updated = invoicing.updateInvoiceStatus(testInvoice.id, "OVERDUE");

      assert.ok(updated.metadata.statusHistory, "Should have history");
      assert.ok(
        updated.metadata.statusHistory.length >= 1,
        "Should record transitions"
      );
    });

    it("Test 13: Should reject invalid status", () => {
      assert.throws(
        () => invoicing.updateInvoiceStatus(testInvoice.id, "INVALID_STATUS"),
        /Invalid status/
      );
    });
  });

  describe("Invoice Queries", () => {
    before(() => {
      cleanupTestData();
      for (let i = 0; i < 5; i++) {
        createTestInvoice({
          payerId: TEST_PAYER_ID,
          payeeId: TEST_PAYEE_ID,
          amount: 10000 * (i + 1),
        });
      }
    });

    it("Test 14: Should get invoices by contract", () => {
      const invoices = invoicing.getInvoicesByContract(TEST_CONTRACT_ID);

      assert.ok(invoices.length > 0, "Should have invoices");
      invoices.forEach((inv) => {
        assert.strictEqual(inv.contractId, TEST_CONTRACT_ID);
      });
    });

    it("Test 15: Should count invoices for user", () => {
      const count = invoicing.getInvoiceCount(TEST_PAYER_ID);

      assert.ok(count > 0, "Should have invoice count");
      assert.strictEqual(typeof count, "number");
    });

    it("Test 16: Should filter count by status", () => {
      const total = invoicing.getInvoiceCount(TEST_PAYER_ID);
      const pending = invoicing.getInvoiceCount(TEST_PAYER_ID, {
        status: "PENDING",
      });

      assert.ok(total >= pending, "Total should be >= filtered");
    });
  });

  describe("Invoice Statistics", () => {
    before(() => {
      cleanupTestData();
      createTestInvoice({
        payerId: TEST_PAYER_ID,
        payeeId: TEST_PAYEE_ID,
        amount: 50000,
      });
      createTestInvoice({
        payerId: TEST_PAYEE_ID,
        payeeId: TEST_PAYER_ID,
        amount: 30000,
      });
    });

    it("Test 17: Should calculate invoice statistics", () => {
      const stats = invoicing.getInvoiceStats(TEST_PAYER_ID);

      assert.strictEqual(
        typeof stats.totalAsPayer,
        "number",
        "Total as payer"
      );
      assert.strictEqual(
        typeof stats.totalAsPayee,
        "number",
        "Total as payee"
      );
      assert.strictEqual(typeof stats.netBalance, "number", "Net balance");
      assert.ok(stats.statusBreakdown, "Should have status breakdown");
      assert.ok(stats.currencyBreakdown, "Should have currency breakdown");
    });

    it("Test 18: Should track status breakdown", () => {
      const stats = invoicing.getInvoiceStats(TEST_PAYER_ID);

      assert.ok(stats.statusBreakdown["PENDING"], "Should track pending");
      assert.ok(
        stats.statusBreakdown["PENDING"].count >= 0,
        "Count should exist"
      );
    });

    it("Test 19: Should calculate net balance correctly", () => {
      const stats = invoicing.getInvoiceStats(TEST_PAYER_ID);

      assert.strictEqual(
        stats.netBalance,
        stats.totalAsPayee - stats.totalAsPayer,
        "Balance calculation"
      );
    });
  });

  describe("Admin Functions", () => {
    before(() => {
      cleanupTestData();
      createTestInvoice({
        payerId: TEST_PAYER_ID,
        payeeId: TEST_PAYEE_ID,
      });
      createTestInvoice({
        payerId: "other-payer",
        payeeId: "other-payee",
        amount: 100000,
      });
    });

    it("Test 20: Should get all invoices (admin)", () => {
      const invoices = invoicing.getAllInvoices();

      assert.ok(Array.isArray(invoices), "Should return array");
      assert.ok(invoices.length >= 2, "Should have multiple invoices");
    });

    it("Test 21: Should filter admin invoices by status", () => {
      const pending = invoicing.getAllInvoices({ status: "PENDING" });

      assert.ok(pending.length > 0, "Should have pending");
      pending.forEach((inv) => {
        assert.strictEqual(inv.status, "PENDING");
      });
    });

    it("Test 22: Should get system invoice statistics", () => {
      const stats = invoicing.getSystemInvoiceStats();

      assert.ok(stats.totalInvoices > 0, "Should have total count");
      assert.ok(stats.totalAmount >= 0, "Should have total amount");
      assert.ok(stats.statusBreakdown, "Should have status breakdown");
      assert.ok(stats.currencyBreakdown, "Should have currency breakdown");
    });

    it("Test 23: Should track daily statistics", () => {
      const stats = invoicing.getSystemInvoiceStats();

      assert.ok(stats.last30Days, "Should have 30-day stats");
      assert.ok(
        Array.isArray(stats.last30Days.dailyStats),
        "Should have daily stats"
      );
    });
  });

  describe("Metadata and Immutability", () => {
    it("Test 24: Should preserve metadata on creation", () => {
      const metadata = {
        reason: "contract-completion",
        source: "automated",
      };

      const invoice = createTestInvoice({ metadata });

      assert.deepStrictEqual(invoice.metadata, metadata);
    });

    it("Test 25: Should handle large payload invoices", () => {
      const largeMetadata = {
        description: "x".repeat(10000),
        tags: Array(100).fill("test"),
        nested: {
          deep: {
            data: "value",
          },
        },
      };

      const invoice = createTestInvoice({
        payeeId: "payee-large",
        metadata: largeMetadata,
      });

      assert.ok(invoice.id, "Should create with large metadata");
      const retrieved = invoicing.getInvoice(invoice.id);
      assert.deepStrictEqual(retrieved.metadata, largeMetadata);
    });
  });
});
