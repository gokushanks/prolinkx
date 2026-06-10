// ===============================
// 🎨 UI ENHANCEMENTS
// ===============================
import { getOutcomeStatus, getActiveOutcome } from "./outcome-context.js";
import { setActiveOutcome, OutcomeStatus } from "./outcome-context.js";
import { getSocket, joinOutcome, requestStatusChange } from "./socket-client.js";

// ===============================
// Helper Functions
// ===============================
function show(action) {
  const el = document.querySelector(`[data-action="${action}"]`);
  if (el) el.style.display = "inline-block";
}

function hideAllActions() {
  document.querySelectorAll("[data-action]").forEach(btn => {
    btn.style.display = "none";
  });
}

function rerenderDashboard() {
  hideAllActions();
  const status = getOutcomeStatus();
  console.log("Dashboard status:", status);

  let outcomeData = null;
  try { outcomeData = JSON.parse(localStorage.getItem('active_outcome_data') || 'null'); } catch(e) { outcomeData = null; }
  const meId = localStorage.getItem('prolinkx_user_id') || (() => { try { return JSON.parse(localStorage.getItem('prolinkx_user')||'null')?.id } catch { return null }})();
  const myRole = localStorage.getItem('prolinkx_user_role') || (() => { try { return JSON.parse(localStorage.getItem('prolinkx_user')||'null')?.role } catch { return null }})();

  // Map backend lifecycle and legacy values to UI actions
  if (status === "CREATED" || status === "DRAFT") {
    show("run-feasibility");
  }

  if (status === "FEASIBILITY_RUNNING") {
    // still processing; optionally show a disabled action
    // show("run-feasibility");
  }

  if (status === "FEASIBLE") {
    show("view-feasibility");
    show("open-shortlist");
  }

  if (status === "SHORTLIST_READY" || status === "SHORTLISTED") {
    show("open-shortlist");
    // once shortlisted by backend, show messages
    if (status === "SHORTLISTED") show("open-messages");
  }

  if (status === "HIRING_ACTIVE" || status === "HIRED") {
    // Show contract-tools to producer (owner), admin, or hired freelancer
    if (outcomeData) {
      const owner = outcomeData.ownerId;
      const hired = outcomeData.hiredFreelancerId;
      if (myRole === 'admin' || (myRole === 'producer' && meId === owner) || (myRole === 'freelancer' && meId === hired)) {
        show("contract-active");
      }
    } else {
      // fallback: show to producers
      if (myRole === 'producer' || myRole === 'admin') show('contract-active');
    }
  }

  if (status === "CONTRACT_SIGNED") {
    show("manage-outcome");
  }

  // animate progress bars (existing behavior)
  document.querySelectorAll(".progress-fill").forEach(bar => {
    const target = bar.style.width;
    bar.style.width = "0%";
    setTimeout(() => {
      bar.style.width = target;
    }, 300);
  });

  // hover effects
  document.querySelectorAll(".outcome-card").forEach(card => {
    card.addEventListener("mouseenter", () => {
      card.style.borderColor = "rgba(34, 211, 238, 0.3)";
    });
    card.addEventListener("mouseleave", () => {
      card.style.borderColor = "#242428";
    });
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  // initial render (will be updated after authoritative read)
  rerenderDashboard();

  // Hydrate outcome from backend before joining socket
  const outcomeId = getActiveOutcome();
  const socket = getSocket();
  const token = localStorage.getItem('prolinkx_token');
  let joined = false;

  if (outcomeId) {
    try {
      const res = await fetch(`/api/outcomes/${encodeURIComponent(outcomeId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (res.ok) {
          const outcome = await res.json();
          // store authoritative outcome data for UI use
          try { localStorage.setItem('active_outcome_data', JSON.stringify(outcome)); } catch(e){}
          // Update the single-source-of-truth status for UI
          setActiveOutcome(outcome.id, outcome.status);
          // Trigger UI refresh with authoritative status
          rerenderDashboard();
        } else {
        console.warn('Failed to hydrate outcome from backend', res.status);
      }
    } catch (err) {
      console.warn('Error hydrating outcome', err.message);
    }
  }

  // Now join socket after authoritative hydration
  if (socket && outcomeId) {
    try {
      await joinOutcome(outcomeId);
      console.log('Joined outcome via socket-client helper:', outcomeId);
      joined = true;
    } catch (err) {
      console.warn('Failed to join outcome before wiring listeners', err.message);
    }

    socket.on("status_updated", ({ status }) => {
      console.log("Received status_updated:", status);
      rerenderDashboard();
    });

    socket.on("status_change_rejected", ({ reason }) => {
      console.warn("Status change rejected:", reason);
      alert("Status change rejected: " + reason);
    });
  }

  // Button handlers: request backend to change status
  document.querySelectorAll("[data-action]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      const action = btn.getAttribute("data-action");
      const outcomeIdLocal = getActiveOutcome();
      if (!socket || !outcomeIdLocal) return;

      const map = {
        "run-feasibility": "FEASIBILITY_RUNNING",
        "view-feasibility": "FEASIBLE",
        "open-shortlist": "SHORTLIST_READY",
        "open-messages": "SHORTLIST_READY",
        "contract-active": "HIRING_ACTIVE",
        "manage-outcome": "CONTRACT_SIGNED",
      };

      const nextStatus = map[action];

      // Ensure we've joined the room before requesting a change
      if (!joined) {
        console.log('Waiting for joined_outcome ack before emitting request_status_change');
        await new Promise(resolve => {
          socket.once('joined_outcome', () => resolve());
        });
      }

        // Ensure we've joined the room before requesting a change via helper
        const ok = requestStatusChange(outcomeIdLocal, nextStatus);
        console.log("Requested status change via helper:", { outcomeId: outcomeIdLocal, nextStatus, userId, ok });
    });
  });
});
