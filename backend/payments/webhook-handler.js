const stripe = require('./stripe-client');

const store = require("../store");
const logger = require("../utils/logger");
let notificationService;
try { notificationService = require("../notifications/notification-service"); } catch (e) { notificationService = null; }

module.exports = async function handleStripeWebhook(req, res) {
  const sig = req.headers["stripe-signature"];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    logger.warn({ event: "stripe_webhook_invalid", error: err.message });
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === "payment_intent.succeeded") {
    const pi = event.data.object;
    const { contractId, userId, eventId } = pi.metadata || {};
    if (!contractId || !userId) {
      logger.warn({ event: "stripe_webhook_missing_metadata", paymentIntentId: pi.id });
      return res.status(400).json({ error: "Missing contractId or userId in metadata" });
    }
    // Security controls
    // 1. Amount validation
    const contract = store.getContract ? store.getContract(contractId) : null;
    if (!contract) {
      logger.warn({ event: "stripe_webhook_invalid_contract", contractId });
      return res.status(400).json({ error: "Invalid contractId" });
    }
    if (Number(pi.amount) !== Number(contract.totalAmount)) {
      logger.warn({ event: "stripe_webhook_amount_mismatch", contractId, expected: contract.totalAmount, actual: pi.amount });
      return res.status(400).json({ error: "Amount mismatch" });
    }
    // 2. Ownership validation
    if (String(userId) !== String(contract.producerId)) {
      logger.warn({ event: "stripe_webhook_owner_mismatch", contractId, expected: contract.producerId, actual: userId });
      return res.status(403).json({ error: "Ownership mismatch" });
    }
    // 3. Replay attack protection (idempotency already enforced in ledger + DB unique index)
    // Idempotency key
    const idempotencyKey = `${contractId}-${eventId || pi.id}`;
    // Record escrow transaction in ledger (idempotent) with partial failure protection
    try {
      store.recordEscrowDeposit({
        contractId,
        amount: pi.amount,
        stripePaymentIntentId: pi.id,
        txRef: null,
        userId,
        eventId,
      });
      // Update contract state (idempotent)
      store.recordStatusChange(contractId, "ESCROW_FUNDED", "Deposit confirmed via Stripe", userId);
    } catch (dbErr) {
      // Stripe succeeded but DB write failed — save to retry queue for reconciliation
      logger.error({ event: "escrow_db_write_failed", contractId, paymentIntentId: pi.id, error: dbErr.message });
      if (store.saveFailedWebhook) {
        store.saveFailedWebhook({
          eventId: eventId || pi.id,
          eventType: event.type,
          payload: event,
          error: dbErr.message,
        });
      }
      // Return 200 to Stripe so it doesn't endlessly retry; reconciliation job will fix
      return res.status(200).json({ received: true, warning: "DB write deferred to reconciliation" });
    }
    logger.info({ event: "escrow_deposit_confirmed", contractId, userId, paymentIntentId: pi.id, amount: pi.amount, idempotencyKey });
    // Notify freelancer that escrow has been funded
    if (notificationService && contract.freelancerId) {
      try {
        notificationService.notify({
          userId: contract.freelancerId,
          type: "PaymentReleased",
          message: `Escrow of $${(pi.amount / 100).toFixed(2)} funded for contract ${contractId}`,
        });
      } catch (notifErr) {
        logger.warn({ event: "notification_failed", error: notifErr.message });
      }
    }
    return res.json({ received: true });
  }

  // Ignore other event types
  res.json({ received: true });
};
