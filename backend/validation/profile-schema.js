const { z } = require("zod");

const profileUpdateSchema = z.object({
  name: z
    .string()
    .max(200, "name too long (max 200)")
    .optional(),
  bio: z
    .string()
    .max(2000, "bio too long (max 2000)")
    .optional(),
  skills: z
    .array(z.string({ invalid_type_error: "each skill must be a string" }))
    .max(50, "too many skills (max 50)")
    .optional(),
});

module.exports = { profileUpdateSchema };
