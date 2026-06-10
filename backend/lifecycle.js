// ===============================
// ProlinkX – Finite State Machine
// Lifecycle state definitions & transition rules
// ===============================

/**
 * All possible states in the outcome lifecycle
 * This is the single source of truth for state names
 */
const Lifecycle = {
  DRAFT: "DRAFT",
  FEASIBILITY_RUNNING: "FEASIBILITY_RUNNING",
  FEASIBLE: "FEASIBLE",
  SHORTLIST_READY: "SHORTLIST_READY",
  HIRING_ACTIVE: "HIRING_ACTIVE",
  CONTRACT_CREATED: "CONTRACT_CREATED",
  CONTRACT_SIGNED: "CONTRACT_SIGNED",
  ESCROW_PENDING: "ESCROW_PENDING",
  ESCROW_FUNDED: "ESCROW_FUNDED",
  PAYMENT_RELEASED: "PAYMENT_RELEASED",
  REFUND_ISSUED: "REFUND_ISSUED",
  ACTIVE: "ACTIVE",
  COMPLETED: "COMPLETED",
  DISPUTED: "DISPUTED",
};

/**
 * Finite State Machine: Allowed transitions
 * Maps current state → array of allowed next states
 *
 * This enforces business logic:
 * - Can't skip steps (DRAFT → FEASIBLE not allowed)
 * - Can't go backward (FEASIBLE → DRAFT not allowed)
 * - Only explicit paths permitted
 *
 * Phase 3 contract/escrow states:
 * HIRING_ACTIVE → CONTRACT_CREATED → CONTRACT_SIGNED → ESCROW_PENDING → ESCROW_FUNDED → ACTIVE
 * ACTIVE → COMPLETED | DISPUTED
 */
const allowedTransitions = {
  DRAFT: ["FEASIBILITY_RUNNING"],
  FEASIBILITY_RUNNING: ["FEASIBLE"],
  FEASIBLE: ["SHORTLIST_READY"],
  SHORTLIST_READY: ["HIRING_ACTIVE"],
  HIRING_ACTIVE: ["CONTRACT_CREATED"],
  CONTRACT_CREATED: ["CONTRACT_SIGNED"],
  CONTRACT_SIGNED: ["ESCROW_PENDING", "ESCROW_FUNDED"],
  ESCROW_PENDING: ["ESCROW_FUNDED", "REFUND_ISSUED"],
  ESCROW_FUNDED: ["PAYMENT_RELEASED", "REFUND_ISSUED"],
  PAYMENT_RELEASED: ["ACTIVE"],
  REFUND_ISSUED: [],
  ACTIVE: ["COMPLETED", "DISPUTED"],
  COMPLETED: [],
  DISPUTED: [],
};

/**
 * Validator: Check if transition is allowed
 * @param {string} current - Current lifecycle state
 * @param {string} next - Proposed next state
 * @returns {boolean} true if transition is valid
 * 
 * Usage in backend socket handler:
 * if (!isValidTransition(currentStatus, newStatus)) {
 *   socket.emit("status_change_rejected", { reason: "Invalid transition" });
 *   return;
 * }
 */
function isValidTransition(current, next) {
  if (!current || !next) return false;
  return allowedTransitions[current] && allowedTransitions[current].includes(next);
}

/**
 * Get allowed next states for current state
 * Useful for UI to show only valid actions
 * @param {string} current - Current lifecycle state
 * @returns {array} Array of allowed next states
 */
function getAllowedNextStates(current) {
  return allowedTransitions[current] || [];
}

/**
 * Check if state is terminal (no more transitions allowed)
 * @param {string} state - Lifecycle state
 * @returns {boolean} true if state is terminal
 */
function isTerminalState(state) {
  return Array.isArray(allowedTransitions[state]) && allowedTransitions[state].length === 0;
}

module.exports = {
  Lifecycle,
  allowedTransitions,
  isValidTransition,
  getAllowedNextStates,
  isTerminalState,
};
