/**
 * STEP 12: Idempotent Webhook Handler
 * 
 * Ensures idempotent processing of Stripe webhooks
 * - Event deduplication prevents duplicate processing
 * - Transaction isolation via database locks
 * - Automatic retry and reconciliation
 */

const stripe = require('./stripe-client');
const store = require("../store");
const logger = require("../utils/logger");
const idempotencyManager = require('./idempotency-manager');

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

  // Process different event types with idempotency
  if (event.type === "payment_intent.succeeded") {
    return handlePaymentIntentSucceeded(event, res);
  } else if (event.type === "charge.refunded") {
    return handleChargeRefunded(event, res);
  } else if (event.type === "payout.paid") {
    return handlePayoutPaid(event, res);
  }

  // Acknowledge receipt of unhandled event types
  logger.debug({ event: "unhandled_webhook_type", type: event.type });
  res.json({ received: true });
};

/**
 * Handle payment_intent.succeeded with idempotency
 */
async function handlePaymentIntentSucceeded(event, res) {
  const eventId = event.id;
  const pi = event.data.object;
  const { contractId, userId, eventId: metadataEventId } = pi.metadata || {};

  // STEP 1: Check if event already processed (event deduplication)
  const isDuplicate = idempotencyManager.isEventProcessed('payment_intent.succeeded', eventId);
  if (isDuplicate.isProcessed) {
    logger.info({
      event: "stripe_webhook_duplicate",
      eventId,
      status: "already_processed"
    });
    // Return 200 to Stripe immediately - we've handled it
    return res.json({ received: true, cached: true });
  }

  // STEP 2: Validate webhook contents
  if (!contractId || !userId) {
    logger.warn({
      event: "stripe_webhook_missing_metadata",
      paymentIntentId: pi.id,
      eventId
    });
    return res.status(400).json({ error: "Missing contractId or userId in metadata" });
  }

  // Security validations
  const contract = store.getContract ? store.getContract(contractId) : null;
  if (!contract) {
    logger.warn({ event: "stripe_webhook_invalid_contract", contractId, eventId });
    return res.status(400).json({ error: "Invalid contractId" });
  }

  if (Number(pi.amount) !== Number(contract.totalAmount)) {
    logger.warn({
      event: "stripe_webhook_amount_mismatch",
      contractId,
      expected: contract.totalAmount,
      actual: pi.amount,
      eventId
    });
    return res.status(400).json({ error: "Amount mismatch" });
  }

  if (String(userId) !== String(contract.producerId)) {
    logger.warn({
      event: "stripe_webhook_owner_mismatch",
      contractId,
      expected: contract.producerId,
      actual: userId,
      eventId
    });
    return res.status(403).json({ error: "Ownership mismatch" });
  }

  // STEP 3: Mark event as processing
  const dedupResult = idempotencyManager.recordEventDedup(
    'payment_intent.succeeded',
    eventId,
    pi.id
  );

  if (!dedupResult.success) {
    logger.error({
      event: "stripe_event_dedup_record_failed",
      eventId,
      error: dedupResult.error
    });
    // Return 200 so Stripe doesn't retry; reconciliation will fix if needed
    return res.json({ received: true, warning: "Event tracking deferred" });
  }

  // STEP 4: Execute with idempotency using distributed locking
  try {
    const result = await idempotencyManager.executeIdempotent({
      operationType: 'process_stripe_payment',
      resourceId: `contract_${contractId}`,
      requestData: {
        paymentIntentId: pi.id,
        amount: pi.amount,
        currency: pi.currency
      },
      lockOwnerId: `webhook_${eventId}`,
      operation: async () => {
        // Record escrow transaction
        const escrowId = store.recordEscrowDeposit({
          contractId,
          amount: pi.amount,
          stripePaymentIntentId: pi.id,
          txRef: null,
          userId,
          eventId: metadataEventId,
          type: 'DEPOSIT',
          status: 'CONFIRMED'
        });

        // Update contract state (idempotent via store implementation)
        store.recordStatusChange(
          contractId,
          "ESCROW_FUNDED",
          "Deposit confirmed via Stripe webhook",
          userId
        );

        return {
          escrowId,
          paymentIntentId: pi.id,
          amount: pi.amount,
          contractId
        };
      },
      ttlSeconds: 30
    });

    if (!result.success) {
      logger.error({
        event: "idempotent_payment_processing_failed",
        eventId,
        contractId,
        error: result.error
      });

      // Still mark event as processed to prevent Stripe retries
      idempotencyManager.markEventProcessed(
        'payment_intent.succeeded',
        eventId,
        { error: result.error, retryable: result.retryable }
      );

      // Save to retry queue if retryable
      if (result.retryable && store.saveFailedWebhook) {
        store.saveFailedWebhook({
          eventId,
          eventType: 'payment_intent.succeeded',
          payload: { object: pi, metadata: { contractId, userId } },
          error: result.error
        });
      }

      return res.status(200).json({
        received: true,
        warning: "Processing deferred to reconciliation",
        error: result.error
      });
    }

    // STEP 5: Send notifications
    if (notificationService && contract.freelancerId) {
      try {
        notificationService.notify({
          userId: contract.freelancerId,
          type: "EscrowFunded",
          message: `Escrow of $${(pi.amount / 100).toFixed(2)} funded for contract ${contractId}`,
          metadata: { contractId, eventId, amount: pi.amount }
        });
      } catch (notifErr) {
        logger.warn({
          event: "notification_failed",
          error: notifErr.message,
          eventId
        });
      }
    }

    // STEP 6: Mark event as completed
    idempotencyManager.markEventProcessed(
      'payment_intent.succeeded',
      eventId,
      result.result
    );

    logger.info({
      event: "payment_intent_webhook_succeeded",
      eventId,
      contractId,
      amount: pi.amount,
      cached: result.cached
    });

    return res.json({
      received: true,
      eventId,
      cached: result.cached
    });

  } catch (err) {
    logger.error({
      event: "payment_intent_webhook_error",
      eventId,
      contractId,
      error: err.message
    });

    // Mark as processed with error
    idempotencyManager.markEventProcessed(
      'payment_intent.succeeded',
      eventId,
      { error: err.message }
    );

    // Return 200 to acknowledge receipt (Stripe won't retry)
    return res.status(200).json({
      received: true,
      warning: "Error during processing, check logs"
    });
  }
}

/**
 * Handle charge.refunded event
 * Tracks refund processing for reconciliation
 */
async function handleChargeRefunded(event, res) {
  const eventId = event.id;
  const charge = event.data.object;

  // Check for duplicate
  const isDuplicate = idempotencyManager.isEventProcessed('charge.refunded', eventId);
  if (isDuplicate.isProcessed) {
    logger.info({
      event: "charge_refunded_webhook_duplicate",
      eventId,
      chargeId: charge.id
    });
    return res.json({ received: true, cached: true });
  }

  try {
    idempotencyManager.recordEventDedup('charge.refunded', eventId, charge.id);

    // Record refund in ledger for tracking
    if (charge.metadata && charge.metadata.contractId) {
      store.recordEscrowDeposit({
        contractId: charge.metadata.contractId,
        amount: charge.amount_refunded || 0,
        stripePaymentIntentId: charge.payment_intent,
        txRef: charge.id,
        userId: charge.metadata.userId,
        type: 'REFUND',
        status: 'CONFIRMED'
      });

      logger.info({
        event: "refund_webhook_processed",
        eventId,
        chargeId: charge.id,
        contractId: charge.metadata.contractId,
        refundAmount: charge.amount_refunded
      });
    }

    idempotencyManager.markEventProcessed('charge.refunded', eventId);
    return res.json({ received: true });

  } catch (err) {
    logger.error({
      event: "refund_webhook_error",
      eventId,
      error: err.message
    });

    if (store.saveFailedWebhook) {
      store.saveFailedWebhook({
        eventId,
        eventType: 'charge.refunded',
        payload: event,
        error: err.message
      });
    }

    idempotencyManager.markEventProcessed('charge.refunded', eventId, { error: err.message });
    return res.status(200).json({ received: true, warning: "Error logged" });
  }
}

/**
 * Handle payout.paid event
 * Confirms freelancer payout completion
 */
async function handlePayoutPaid(event, res) {
  const eventId = event.id;
  const payout = event.data.object;

  // Check for duplicate
  const isDuplicate = idempotencyManager.isEventProcessed('payout.paid', eventId);
  if (isDuplicate.isProcessed) {
    logger.info({
      event: "payout_paid_webhook_duplicate",
      eventId,
      payoutId: payout.id
    });
    return res.json({ received: true, cached: true });
  }

  try {
    idempotencyManager.recordEventDedup('payout.paid', eventId, payout.id);

    // If payout metadata includes contractId, record it
    if (payout.metadata && payout.metadata.contractId) {
      // Update transaction status to PAYOUT_CONFIRMED
      const db = require('../db');
      db.prepare(`
        UPDATE escrow_transactions 
        SET status = 'PAYOUT_CONFIRMED'
        WHERE txHash = ? AND type = 'RELEASE'
      `).run(payout.id);

      logger.info({
        event: "payout_paid_webhook_processed",
        eventId,
        payoutId: payout.id,
        contractId: payout.metadata.contractId,
        amount: payout.amount
      });
    }

    idempotencyManager.markEventProcessed('payout.paid', eventId);
    return res.json({ received: true });

  } catch (err) {
    logger.error({
      event: "payout_paid_webhook_error",
      eventId,
      error: err.message
    });

    if (store.saveFailedWebhook) {
      store.saveFailedWebhook({
        eventId,
        eventType: 'payout.paid',
        payload: event,
        error: err.message
      });
    }

    idempotencyManager.markEventProcessed('payout.paid', eventId, { error: err.message });
    return res.status(200).json({ received: true, warning: "Error logged" });
  }
}
