const { z } = require("zod");

const createContractSchema = z.object({
  outcomeId: z.string(),
  freelancerId: z.string(),
  totalAmount: z.number().positive(),
});

module.exports = {
  createContractSchema,
};
