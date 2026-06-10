/**
 * Currency validation — ensures all amounts are integer cents.
 * Prevents floating-point errors and enforces sane bounds.
 */
function validateAmount(amount) {
  if (typeof amount !== "number" || !Number.isInteger(amount)) {
    return { valid: false, error: "Amount must be an integer (cents, no decimals)" };
  }
  if (amount <= 0) {
    return { valid: false, error: "Amount must be positive" };
  }
  if (amount > 99999999) { // $999,999.99 max
    return { valid: false, error: "Amount exceeds maximum allowed ($999,999.99)" };
  }
  return { valid: true };
}

module.exports = { validateAmount };
