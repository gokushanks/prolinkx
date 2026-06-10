// ===============================
// ProlinkX – Outcome Context
// Single source of truth for outcome identity and lifecycle state
// ===============================

const OUTCOME_KEY = "active_outcome";
const STATUS_KEY = "active_outcome_status";

export const OutcomeStatus = {
  CREATED: "CREATED",
  FEASIBLE: "FEASIBLE",
  SHORTLISTED: "SHORTLISTED",
  HIRED: "HIRED",
  ACTIVE: "ACTIVE",
  COMPLETED: "COMPLETED",
};

export function setActiveOutcome(outcomeId, status = OutcomeStatus.CREATED) {
  if (!outcomeId) {
    console.warn("Attempted to set empty outcomeId");
    return;
  }
  localStorage.setItem(OUTCOME_KEY, outcomeId);
  localStorage.setItem(STATUS_KEY, status);
}

export function getActiveOutcome() {
  return localStorage.getItem(OUTCOME_KEY);
}

export function getOutcomeStatus() {
  return localStorage.getItem(STATUS_KEY);
}

// ⚠️ DO NOT CALL DIRECTLY FROM UI
// Only updated via backend WebSocket events
export function updateOutcomeStatus(status) {
  localStorage.setItem(STATUS_KEY, status);
}

export function requireOutcome() {
  const outcomeId = localStorage.getItem(OUTCOME_KEY);
  if (!outcomeId) {
    console.warn("No active outcome found – redirecting to dashboard");
    window.location.href = "producer-dashboard.html";
    return null;
  }
  return outcomeId;
}

/**
 * Optional helper (future)
 * Clears outcome when flow is finished
 */
export function clearActiveOutcome() {
  localStorage.removeItem("active_outcome");
}

