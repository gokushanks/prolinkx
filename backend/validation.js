/**
 * Zod schemas for backend payload validation
 * Ensures all mutating endpoints and socket handlers are strictly validated
 */
const { z } = require('zod');

const statusChangeSchema = z.object({
  outcomeId: z.string().min(1),
  nextStatus: z.string().min(1),
});

const sendMessageSchema = z.object({
  outcomeId: z.string().min(1),
  text: z.string().min(1).max(2000),
});

const shortlistSchema = z.object({
  freelancerId: z.string().min(1),
});

const createContractSchema = z.object({
  outcomeId: z.string().min(1),
  freelancerId: z.string().min(1),
  totalAmount: z.number().int().positive(),
  title: z.string().min(1).optional(),
  description: z.string().optional(),
  currency: z.string().optional(),
  // Blockchain integration: on-chain contract address (populated after deployment)
  contractAddress: z.string().optional(),
  milestones: z.array(
    z.object({
      title: z.string().min(1),
      description: z.string().optional(),
      amount: z.number().int().positive(),
      dueDate: z.string().optional(),
      // Blockchain integration: proof-of-work hash supplied at creation time
      submissionHash: z.string().optional(),
    })
  ).min(1),
});

module.exports = {
  statusChangeSchema,
  sendMessageSchema,
  shortlistSchema,
  createContractSchema,
};