// Show loading skeleton, then reveal content
document.addEventListener("DOMContentLoaded", () => {
  const loading = document.getElementById("feasibility-loading");
  const content = document.getElementById("feasibility-content");
  const btn = document.querySelector(".btn-hire");
  if (btn) {
    btn.disabled = true;
    btn.innerText = "Analyzing...";
  }
  setTimeout(() => {
    if (loading) loading.style.display = "none";
    if (content) content.style.display = "block";
    if (btn) {
      btn.disabled = false;
      btn.innerText = "Proceed to Hiring";
    }
  }, 1200);
});
// ===============================
// Outcome Context Loader (centralized)
// ===============================

import { getSocket } from "./js/socket-client.js";
import { requireOutcome } from "./js/outcome-context.js";

const socket = getSocket();
const outcomeId = requireOutcome();
if (outcomeId && socket) {
  socket.emit("join_outcome", { outcomeId });
}
const outcomeData = outcomeId ? JSON.parse(localStorage.getItem(`outcome_${outcomeId}`)) : null;
if (outcomeData) {
  console.log("Running feasibility for:", outcomeData);
  // Status will be updated ONLY from backend via WebSocket
}
// ===============================
// ProlinkX – Feasibility Page Logic
// ===============================

document.addEventListener("DOMContentLoaded", () => {
  console.log("feasibility.js loaded");

  // ===============================
  // 🔐 BASIC AUTH GUARD (SAFE)
  // ===============================
  const token = localStorage.getItem("prolinkx_token");

  if (!token) {
    console.warn("No token found → redirecting to login");
    window.location.replace("index.html");
    return;
  }

  // ===============================
  // 🧠 Decode JWT (lightweight)
  // ===============================
  function decodeJWT(token) {
    try {
      const payload = token.split(".")[1];
      return JSON.parse(atob(payload));
    } catch {
      return null;
    }
  }

  const decoded = decodeJWT(token);

  if (!decoded || decoded.role !== "producer") {
    console.warn("Invalid role → redirecting");
    window.location.replace("index.html");
    return;
  }

  // ===============================
  // 🎯 BUTTON WIRES
  // ===============================

  const editBtn = document.querySelector(".btn-edit");
  const hireBtn = document.querySelector(".btn-hire");
  const backBtn = document.querySelector(".back-btn");

  // ➜ Edit Outcome
  if (editBtn) {
    editBtn.addEventListener("click", () => {
      console.log("Edit Outcome clicked");
      window.location.href = "create-outcome.html";
    });
  }

  // ➜ Proceed to Hiring
  if (hireBtn) {
    hireBtn.addEventListener("click", () => {
      console.log("Proceed to Hiring clicked");
      // Emit hire_initiated event
      const socket = getSocket();
      if (socket) {
        // Disable the button while we wait for backend confirmation
        hireBtn.disabled = true;
        hireBtn.innerText = "Processing...";

        socket.emit("hire_initiated", { outcomeId });

        // Wait for authoritative server confirmation for this outcome
        const onStatus = ({ outcomeId: oid, status }) => {
          if (oid === outcomeId && status === "HIRING_ACTIVE") {
            socket.off('status_updated', onStatus);
            socket.off('status_change_rejected', onRejected);
            window.location.href = "shortlist.html";
          }
        };

        const onRejected = ({ reason }) => {
          socket.off('status_updated', onStatus);
          socket.off('status_change_rejected', onRejected);
          alert('Unable to initiate hiring: ' + reason);
          hireBtn.disabled = false;
          hireBtn.innerText = 'Proceed to Hiring';
        };

        socket.on('status_updated', onStatus);
        socket.on('status_change_rejected', onRejected);

        // Fail-safe timeout: re-enable button after 12s if no response
        setTimeout(() => {
          socket.off('status_updated', onStatus);
          socket.off('status_change_rejected', onRejected);
          hireBtn.disabled = false;
          hireBtn.innerText = 'Proceed to Hiring';
        }, 12000);
      }
    });
  }

  // ➜ Back to Outcome
  if (backBtn) {
    backBtn.addEventListener("click", () => {
      console.log("Back to Outcome clicked");
      window.location.href = "producer-dashboard.html";
    });
  }
});
