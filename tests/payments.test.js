// Integration tests for payment system
// Covers: payment intent, webhook, escrow ledger, payout, refund, duplicate webhook
// Stripe API is fully mocked via proxyquire

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── Stripe mock ──────────────────────────────────────────────
const stripeMock = {
  paymentIntents: {
    create: sinon.stub(),
  },
  refunds: {
    create: sinon.stub(),
  },
  transfers: {
    create: sinon.stub(),
  },
  webhooks: {
    constructEvent: sinon.stub(),
  },
};

// ── Store mock ───────────────────────────────────────────────
const escrowLedger = [];
const processedEvents = new Set();
let contracts = {};

const storeMock = {
  recordEscrowDeposit: sinon.spy(function (opts) {
    const key = `${opts.contractId}-${opts.eventId || opts.stripePaymentIntentId || opts.txRef}`;
    if (processedEvents.has(key)) return key;
    processedEvents.add(key);
    escrowLedger.push({ ...opts, id: key });
    return key;
  }),
  recordStatusChange: sinon.spy(),
  getContract: sinon.stub(),
  saveFailedWebhook: sinon.spy(),
  getUnprocessedWebhooks: sinon.stub().returns([]),
  markWebhookProcessed: sinon.spy(),
  incrementWebhookRetry: sinon.spy(),
};

// ── Logger mock (silent in tests) ────────────────────────────
const loggerMock = {
  info: sinon.stub(),
  warn: sinon.stub(),
  error: sinon.stub(),
};

// ── Load modules with mocked dependencies ────────────────────
const paymentService = proxyquire("../backend/payments/payment-service", {
  "./stripe-client": stripeMock,
});

const handleStripeWebhook = proxyquire("../backend/payments/webhook-handler", {
  "./stripe-client": stripeMock,
  "../store": storeMock,
  "../utils/logger": loggerMock,
});

// ── Tests ────────────────────────────────────────────────────
describe("Payments Integration", function () {
  beforeEach(() => {
    sinon.resetHistory();
    escrowLedger.length = 0;
    processedEvents.clear();
    contracts = {};

    // Default Stripe stubs
    stripeMock.paymentIntents.create.resolves({
      id: "pi_test_123",
      client_secret: "secret_test_123",
    });
    stripeMock.transfers.create.resolves({
      id: "tr_test_123",
      status: "paid",
    });
    stripeMock.refunds.create.resolves({
      id: "re_test_123",
      status: "succeeded",
    });
    stripeMock.webhooks.constructEvent.callsFake((body) => body);

    // Default contract for ownership/amount checks
    storeMock.getContract.returns({
      id: "c1",
      totalAmount: 5000,
      producerId: "user1",
    });
  });

  // ──────────────────────────────────────────────────────────
  // 1. Payment Intent Creation
  // ──────────────────────────────────────────────────────────
  it("should create a payment intent via Stripe", async () => {
    const result = await paymentService.createPaymentIntent({
      amount: 5000,
      currency: "usd",
      metadata: { contractId: "c1", userId: "user1" },
    });

    expect(result.id).to.equal("pi_test_123");
    expect(result.client_secret).to.equal("secret_test_123");
    expect(stripeMock.paymentIntents.create.calledOnce).to.be.true;

    const callArgs = stripeMock.paymentIntents.create.firstCall.args[0];
    expect(callArgs.amount).to.equal(5000);
    expect(callArgs.currency).to.equal("usd");
    expect(callArgs.metadata.contractId).to.equal("c1");
  });

  // ──────────────────────────────────────────────────────────
  // 2. Webhook Success Handling
  // ──────────────────────────────────────────────────────────
  it("should handle webhook payment_intent.succeeded and call store", async () => {
    const event = {
      id: "evt_001",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_test_123",
          amount: 5000,
          metadata: { contractId: "c1", userId: "user1", eventId: "evt_001" },
        },
      },
    };
    const req = { headers: { "stripe-signature": "sig_valid" }, body: event };
    const res = { status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() };

    await handleStripeWebhook(req, res);

    expect(res.json.calledOnce).to.be.true;
    expect(res.json.firstCall.args[0]).to.deep.equal({ received: true });
  });

  // ──────────────────────────────────────────────────────────
  // 3. Escrow Ledger Update
  // ──────────────────────────────────────────────────────────
  it("should record escrow deposit in the ledger on webhook success", async () => {
    const event = {
      id: "evt_002",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_test_456",
          amount: 5000,
          metadata: { contractId: "c1", userId: "user1", eventId: "evt_002" },
        },
      },
    };
    const req = { headers: { "stripe-signature": "sig_valid" }, body: event };
    const res = { status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() };

    await handleStripeWebhook(req, res);

    expect(storeMock.recordEscrowDeposit.calledOnce).to.be.true;
    const depositArgs = storeMock.recordEscrowDeposit.firstCall.args[0];
    expect(depositArgs.contractId).to.equal("c1");
    expect(depositArgs.amount).to.equal(5000);
    expect(depositArgs.stripePaymentIntentId).to.equal("pi_test_456");

    expect(storeMock.recordStatusChange.calledOnce).to.be.true;
    expect(storeMock.recordStatusChange.firstCall.args[1]).to.equal("ESCROW_FUNDED");
  });

  // ──────────────────────────────────────────────────────────
  // 4. Payout Execution
  // ──────────────────────────────────────────────────────────
  it("should execute payout to freelancer via Stripe Connect", async () => {
    const result = await paymentService.payoutToFreelancer({
      amount: 3000,
      currency: "usd",
      freelancerStripeAccountId: "acct_freelancer1",
    });

    expect(result.id).to.equal("tr_test_123");
    expect(stripeMock.transfers.create.calledOnce).to.be.true;

    const callArgs = stripeMock.transfers.create.firstCall.args[0];
    expect(callArgs.amount).to.equal(3000);
    expect(callArgs.destination).to.equal("acct_freelancer1");
  });

  // ──────────────────────────────────────────────────────────
  // 5. Refund Flow
  // ──────────────────────────────────────────────────────────
  it("should process refund via Stripe", async () => {
    const result = await paymentService.refundPaymentIntent({
      paymentIntentId: "pi_test_123",
    });

    expect(result.id).to.equal("re_test_123");
    expect(result.status).to.equal("succeeded");
    expect(stripeMock.refunds.create.calledOnce).to.be.true;

    const callArgs = stripeMock.refunds.create.firstCall.args[0];
    expect(callArgs.payment_intent).to.equal("pi_test_123");
  });

  // ──────────────────────────────────────────────────────────
  // 6. Duplicate Webhook Protection
  // ──────────────────────────────────────────────────────────
  it("should not double-record escrow on duplicate webhook", async () => {
    const event = {
      id: "evt_dup",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_test_789",
          amount: 5000,
          metadata: { contractId: "c1", userId: "user1", eventId: "evt_dup" },
        },
      },
    };
    const makeRes = () => ({ status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() });

    // First call
    await handleStripeWebhook(
      { headers: { "stripe-signature": "sig_valid" }, body: event },
      makeRes()
    );
    // Second call (duplicate)
    await handleStripeWebhook(
      { headers: { "stripe-signature": "sig_valid" }, body: event },
      makeRes()
    );

    // recordEscrowDeposit called twice but the spy's internal ledger only records once
    expect(escrowLedger.length).to.equal(1);
    expect(processedEvents.has("c1-evt_dup")).to.be.true;
  });

  // ──────────────────────────────────────────────────────────
  // 7. Webhook rejects invalid signature
  // ──────────────────────────────────────────────────────────
  it("should reject webhook with invalid signature", async () => {
    stripeMock.webhooks.constructEvent.throws(new Error("Invalid signature"));

    const req = { headers: { "stripe-signature": "bad_sig" }, body: {} };
    const res = { status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() };

    await handleStripeWebhook(req, res);

    expect(res.status.calledWith(400)).to.be.true;
    expect(res.send.calledOnce).to.be.true;
  });

  // ──────────────────────────────────────────────────────────
  // 8. Webhook rejects amount mismatch
  // ──────────────────────────────────────────────────────────
  it("should reject webhook when amount does not match contract", async () => {
    const event = {
      id: "evt_mismatch",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_mismatch",
          amount: 9999,
          metadata: { contractId: "c1", userId: "user1" },
        },
      },
    };
    const req = { headers: { "stripe-signature": "sig_valid" }, body: event };
    const res = { status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() };

    await handleStripeWebhook(req, res);

    expect(res.status.calledWith(400)).to.be.true;
    expect(res.json.firstCall.args[0].error).to.equal("Amount mismatch");
  });

  // ──────────────────────────────────────────────────────────
  // 9. Webhook rejects ownership mismatch
  // ──────────────────────────────────────────────────────────
  it("should reject webhook when userId does not match contract owner", async () => {
    const event = {
      id: "evt_owner",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_owner",
          amount: 5000,
          metadata: { contractId: "c1", userId: "intruder" },
        },
      },
    };
    const req = { headers: { "stripe-signature": "sig_valid" }, body: event };
    const res = { status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() };

    await handleStripeWebhook(req, res);

    expect(res.status.calledWith(403)).to.be.true;
    expect(res.json.firstCall.args[0].error).to.equal("Ownership mismatch");
  });

  // ──────────────────────────────────────────────────────────
  // 10. Partial Failure — DB write fails after Stripe success
  // ──────────────────────────────────────────────────────────
  it("should save to retry queue when DB write fails after Stripe success", async () => {
    // Make recordEscrowDeposit throw to simulate DB failure
    storeMock.recordEscrowDeposit = sinon.stub().throws(new Error("SQLITE_BUSY"));

    const event = {
      id: "evt_dbfail",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_dbfail",
          amount: 5000,
          metadata: { contractId: "c1", userId: "user1", eventId: "evt_dbfail" },
        },
      },
    };
    const req = { headers: { "stripe-signature": "sig_valid" }, body: event };
    const res = { status: sinon.stub().returnsThis(), json: sinon.stub(), send: sinon.stub() };

    await handleStripeWebhook(req, res);

    // Should still return 200 to Stripe (prevents infinite Stripe retries)
    expect(res.status.calledWith(200)).to.be.true;
    expect(res.json.firstCall.args[0].warning).to.equal("DB write deferred to reconciliation");
    // Should have saved to retry queue
    expect(storeMock.saveFailedWebhook.calledOnce).to.be.true;
    const savedArgs = storeMock.saveFailedWebhook.firstCall.args[0];
    expect(savedArgs.eventId).to.equal("evt_dbfail");
    expect(savedArgs.error).to.equal("SQLITE_BUSY");
  });
});

// ── Currency Validation Tests ────────────────────────────────
const { validateAmount } = require("../backend/payments/currency");

describe("Currency Validation", function () {
  it("should accept valid integer amount in cents", () => {
    expect(validateAmount(5000).valid).to.be.true;
    expect(validateAmount(1).valid).to.be.true;
    expect(validateAmount(99999999).valid).to.be.true;
  });

  it("should reject floating point amounts", () => {
    const result = validateAmount(50.99);
    expect(result.valid).to.be.false;
    expect(result.error).to.include("integer");
  });

  it("should reject zero and negative amounts", () => {
    expect(validateAmount(0).valid).to.be.false;
    expect(validateAmount(-100).valid).to.be.false;
  });

  it("should reject amounts exceeding max ($999,999.99)", () => {
    const result = validateAmount(100000000);
    expect(result.valid).to.be.false;
    expect(result.error).to.include("maximum");
  });

  it("should reject non-number types", () => {
    expect(validateAmount("5000").valid).to.be.false;
    expect(validateAmount(null).valid).to.be.false;
    expect(validateAmount(undefined).valid).to.be.false;
  });
});

// ── Reconciliation Tests ─────────────────────────────────────
const { retryFailedWebhooks, reconcileStripePayments } = proxyquire("../backend/jobs/reconciliation", {
  "../utils/logger": loggerMock,
});

describe("Reconciliation Job", function () {
  beforeEach(() => {
    sinon.resetHistory();
    escrowLedger.length = 0;
    processedEvents.clear();
  });

  it("should retry failed webhooks and resolve them", async () => {
    const retryStoreMock = {
      getUnprocessedWebhooks: sinon.stub().returns([
        {
          id: 1,
          eventId: "evt_retry1",
          eventType: "payment_intent.succeeded",
          payload: JSON.stringify({
            type: "payment_intent.succeeded",
            data: {
              object: {
                id: "pi_retry1",
                amount: 5000,
                metadata: { contractId: "c1", userId: "user1", eventId: "evt_retry1" },
              },
            },
          }),
          error: "SQLITE_BUSY",
          retryCount: 0,
        },
      ]),
      recordEscrowDeposit: sinon.spy(),
      markWebhookProcessed: sinon.spy(),
      incrementWebhookRetry: sinon.spy(),
    };

    const result = await retryFailedWebhooks(retryStoreMock);

    expect(result.retried).to.equal(1);
    expect(result.resolved).to.equal(1);
    expect(retryStoreMock.recordEscrowDeposit.calledOnce).to.be.true;
    expect(retryStoreMock.markWebhookProcessed.calledOnce).to.be.true;
  });

  it("should detect Stripe payments missing from DB", async () => {
    const mockStripe = {
      paymentIntents: {
        list: sinon.stub().resolves({
          data: [
            { id: "pi_missing", status: "succeeded", amount: 5000, metadata: { contractId: "c1" } },
            { id: "pi_existing", status: "succeeded", amount: 3000, metadata: { contractId: "c2" } },
            { id: "pi_pending", status: "requires_payment_method", amount: 1000, metadata: {} },
          ],
        }),
      },
    };
    const mockDb = {
      prepare: sinon.stub().returns({
        get: sinon.stub()
          .onFirstCall().returns(null) // pi_missing → not in DB
          .onSecondCall().returns({ id: 1 }), // pi_existing → in DB
      }),
    };

    const result = await reconcileStripePayments(mockStripe, {}, mockDb, 24);

    expect(result.mismatches).to.equal(1);
    // pending status is skipped
    expect(mockDb.prepare().get.calledTwice).to.be.true;
  });
});
