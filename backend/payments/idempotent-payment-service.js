/**
 * STEP 12: Idempotent Payment Service
 * 
 * Wraps all payment operations with idempotency guarantees
 * - createPaymentIntent: idempotent with Stripe
 * - payoutToFreelancer: prevents duplicate transfers
 * - refundPaymentIntent: prevents duplicate refunds
 */

const paymentService = require('./payment-service');
const idempotencyManager = require('./idempotency-manager');
const logger = require('../utils/logger');
const store = require('../store');

/**
 * Create payment intent with idempotency
 * 
 * Stripe handles idempotency automatically via idempotency keys
 * But we track it locally for audit and retry purposes
 */
async function createPaymentIntentIdempotent({
  amount,
  currency = 'usd',
  metadata = {},
  userId,
  contractId
}) {
  const idempotencyKey = idempotencyManager.generateIdempotencyKey(
    'create_payment_intent',
    `contract_${contractId}`,
    { amount, currency, metadata }
  );

  // Check if already created
  const existing = idempotencyManager.lookupIdempotencyKey(idempotencyKey);
  if (existing.isProcessed) {
    logger.info({
      event: 'payment_intent_cached',
      contractId,
      amount,
      cached: true
    });
    return existing.result;
  }

  try {
    // Record attempt
    idempotencyManager.recordIdempotencyKeyAttempt(
      idempotencyKey,
      'create_payment_intent',
      `contract_${contractId}`,
      { amount, currency }
    );

    // Create with Stripe
    const paymentIntent = await paymentService.createPaymentIntent({
      amount,
      currency,
      metadata
    });

    // Record success
    idempotencyManager.recordIdempotencyKeySuccess(idempotencyKey, paymentIntent);

    logger.info({
      event: 'payment_intent_created_idempotent',
      contractId,
      paymentIntentId: paymentIntent.id,
      amount,
      userId
    });

    return paymentIntent;

  } catch (err) {
    idempotencyManager.recordIdempotencyKeyFailure(idempotencyKey, err.message);
    logger.error({
      event: 'payment_intent_creation_failed',
      contractId,
      error: err.message,
      userId
    });
    throw err;
  }
}

/**
 * Payout to freelancer with strong idempotency
 * 
 * Prevents duplicate transfers using:
 * 1. Distributed locking (mutex on resource)
 * 2. Idempotency key tracking
 * 3. Database transaction isolation
 */
async function payoutToFreelancerIdempotent({
  amount,
  currency = 'usd',
  freelancerStripeAccountId,
  contractId,
  milestoneId,
  userId,
  lockOwnerId
}) {
  const resourceId = `payout_${contractId}_milestone_${milestoneId}`;

  return await idempotencyManager.executeIdempotent({
    operationType: 'payout_freelancer',
    resourceId,
    requestData: {
      amount,
      currency,
      freelancerStripeAccountId,
      milestoneId
    },
    lockOwnerId: lockOwnerId || userId,
    ttlSeconds: 60, // Payout can take longer

    operation: async () => {
      // STEP 1: Double-check no prior payout exists
      const existing = store.getPayoutForMilestone(milestoneId);
      if (existing) {
        logger.warn({
          event: 'payout_already_exists',
          milestoneId,
          contractId,
          existingPayoutId: existing.txHash
        });
        throw new Error(`Payout already exists for milestone ${milestoneId}: ${existing.txHash}`);
      }

      // STEP 2: Verify milestone is APPROVED
      const milestone = store.getMilestone(milestoneId);
      if (!milestone || milestone.status !== 'APPROVED') {
        throw new Error(`Milestone ${milestoneId} is not in APPROVED state`);
      }

      // STEP 3: Verify no active dispute
      if (store.hasActiveDispute && store.hasActiveDispute(contractId)) {
        throw new Error(`Active dispute exists on contract ${contractId}`);
      }

      // STEP 4: Execute Stripe transfer
      let transfer;
      try {
        transfer = await paymentService.payoutToFreelancer({
          amount,
          currency,
          freelancerStripeAccountId,
          // Use milestone as idempotency key to Stripe
          idempotencyKey: `payout_${contractId}_${milestoneId}_${amount}`
        });
      } catch (err) {
        logger.error({
          event: 'stripe_payout_failed',
          milestoneId,
          contractId,
          error: err.message,
          userId
        });
        throw new Error(`Stripe payout failed: ${err.message}`);
      }

      // STEP 5: Record in escrow ledger (with transaction isolation)
      try {
        const db = require('../db');
        
        // Use transaction for atomicity
        const result = db.transaction(() => {
          // Record the transfer
          const escrowId = store.recordEscrowDeposit({
            contractId,
            milestoneId,
            amount,
            stripePaymentIntentId: null,
            txRef: transfer.id,
            userId,
            type: 'RELEASE',
            status: 'CONFIRMED'
          });

          // Update milestone status
          store.recordStatusChange(
            contractId,
            'ACTIVE',
            `Milestone ${milestoneId} payout released: ${transfer.id}`,
            userId
          );

          return {
            escrowId,
            transferId: transfer.id
          };
        })();

        logger.info({
          event: 'payout_recorded_idempotent',
          milestoneId,
          contractId,
          transferId: transfer.id,
          amount,
          userId,
          escrowId: result.escrowId
        });

        return {
          transferId: transfer.id,
          amount,
          contractId,
          milestoneId,
          escrowId: result.escrowId
        };

      } catch (dbErr) {
        logger.error({
          event: 'payout_record_failed',
          milestoneId,
          contractId,
          transferId: transfer.id,
          error: dbErr.message,
          userId
        });

        // Stripe transfer succeeded but DB write failed
        // Must alert for manual reconciliation
        if (store.saveFailedWebhook) {
          store.saveFailedWebhook({
            eventId: `manual_payout_${transfer.id}`,
            eventType: 'payout_record_failure',
            payload: {
              transferId: transfer.id,
              contractId,
              milestoneId,
              amount,
              freelancerAccountId: freelancerStripeAccountId
            },
            error: `DB write failed after successful Stripe transfer: ${dbErr.message}`
          });
        }

        throw new Error(`Payout recorded but DB update failed: ${dbErr.message}`);
      }
    }
  });
}

/**
 * Refund with idempotency
 * 
 * Prevents duplicate refunds using:
 * 1. Distributed locking
 * 2. Idempotency tracking
 */
async function refundPaymentIntentIdempotent({
  paymentIntentId,
  amount,
  contractId,
  userId,
  lockOwnerId
}) {
  const resourceId = `refund_${contractId}_${paymentIntentId}`;

  return await idempotencyManager.executeIdempotent({
    operationType: 'refund_payment',
    resourceId,
    requestData: {
      paymentIntentId,
      amount
    },
    lockOwnerId: lockOwnerId || userId,
    ttlSeconds: 45,

    operation: async () => {
      // STEP 1: Check no refund already exists
      const existingRefund = store.recordEscrowDeposit ? null : null; // TODO: add check function
      
      // STEP 2: Execute Stripe refund
      let refund;
      try {
        refund = await paymentService.refundPaymentIntent({
          paymentIntentId,
          amount: amount || undefined,
          idempotencyKey: `refund_${contractId}_${paymentIntentId}_${amount || 'full'}`
        });
      } catch (err) {
        logger.error({
          event: 'stripe_refund_failed',
          paymentIntentId,
          contractId,
          error: err.message,
          userId
        });
        throw new Error(`Stripe refund failed: ${err.message}`);
      }

      // STEP 3: Record in ledger with transaction isolation
      try {
        const db = require('../db');
        
        const result = db.transaction(() => {
          const escrowId = store.recordEscrowDeposit({
            contractId,
            amount: refund.amount,
            stripePaymentIntentId: paymentIntentId,
            txRef: refund.id,
            userId,
            type: 'REFUND',
            status: 'CONFIRMED'
          });

          store.recordStatusChange(
            contractId,
            'ESCROW_PENDING',
            `Refund issued: ${refund.id}`,
            userId
          );

          return { escrowId };
        })();

        logger.info({
          event: 'refund_recorded_idempotent',
          paymentIntentId,
          contractId,
          refundId: refund.id,
          amount: refund.amount,
          userId,
          escrowId: result.escrowId
        });

        return {
          refundId: refund.id,
          amount: refund.amount,
          contractId,
          paymentIntentId,
          escrowId: result.escrowId
        };

      } catch (dbErr) {
        logger.error({
          event: 'refund_record_failed',
          paymentIntentId,
          contractId,
          refundId: refund.id,
          error: dbErr.message
        });

        // Stripe refund succeeded but DB write failed
        if (store.saveFailedWebhook) {
          store.saveFailedWebhook({
            eventId: `manual_refund_${refund.id}`,
            eventType: 'refund_record_failure',
            payload: {
              refundId: refund.id,
              contractId,
              paymentIntentId,
              amount: refund.amount
            },
            error: `DB write failed after successful Stripe refund: ${dbErr.message}`
          });
        }

        throw new Error(`Refund recorded but DB update failed: ${dbErr.message}`);
      }
    }
  });
}

module.exports = {
  // Idempotent versions (recommended for production)
  createPaymentIntentIdempotent,
  payoutToFreelancerIdempotent,
  refundPaymentIntentIdempotent,

  // Re-export original service for compatibility
  ...paymentService
};
