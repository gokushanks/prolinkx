const stripe = require('./stripe-client');
const logger = require('../utils/logger');

module.exports = {
  async createPaymentIntent({ amount, currency, metadata }) {
    const pi = await stripe.paymentIntents.create({
      amount,
      currency,
      metadata,
    });
    logger.info({ event: "payment_intent_created", paymentIntentId: pi.id, amount, currency, contractId: metadata.contractId, userId: metadata.userId });
    return pi;
  },
  async refundPaymentIntent({ paymentIntentId }) {
    const refund = await stripe.refunds.create({
      payment_intent: paymentIntentId,
    });
    logger.info({ event: "refund_issued", refundId: refund.id, paymentIntentId, status: refund.status });
    return refund;
  },
  async payoutToFreelancer({ amount, currency, freelancerStripeAccountId }) {
    const transfer = await stripe.transfers.create({
      amount,
      currency,
      destination: freelancerStripeAccountId,
    });
    logger.info({ event: "payout_executed", transferId: transfer.id, amount, currency, destination: freelancerStripeAccountId });
    return transfer;
  },
};
