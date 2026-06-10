// ===============================
// DASHBOARD AUTH + ROLE LOGIC
// ===============================

// ===============================
// 🔥 FORCE LOGOUT (DEFINE FIRST)
// ===============================
function forceLogout(reason) {
  console.warn("Logout:", reason);

  localStorage.removeItem("prolinkx_token");
  localStorage.removeItem("prolinkx_wallet");
  localStorage.removeItem("prolinkx_role");
  sessionStorage.clear();

  window.location.href = "index.html";
}

// ===============================
// 🔐 Get token
// ===============================
const token = localStorage.getItem("prolinkx_token");

if (!token) {
  forceLogout("No token found");
}

// ===============================
// 🧠 Decode JWT (SAFE)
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

// ❌ Invalid token structure
if (!decoded || !decoded.exp || !decoded.role) {
  forceLogout("Invalid token");
}
// ===============================
// 🚪 LOGOUT BUTTON
// ===============================
const logoutBtn = document.getElementById("logoutBtn");

if (logoutBtn) {
  logoutBtn.addEventListener("click", () => {
    const ok = confirm("Sign out of ProlinkX?");
    if (ok) forceLogout("User logout");
  });
}

// ===============================
// 🎨 UI ENHANCEMENTS
// ===============================
import { setActiveOutcome, OutcomeStatus } from "./js/outcome-context.js";
import "./js/dashboard-ui.js";

document.addEventListener("DOMContentLoaded", () => {
  // Progress bar animation
  document.querySelectorAll(".progress-fill").forEach(bar => {
    const target = bar.style.width;
    bar.style.width = "0%";
    setTimeout(() => {
      bar.style.width = target;
    }, 300);
  });

  // Hover effect
  document.querySelectorAll(".outcome-card").forEach(card => {
    card.addEventListener("mouseenter", () => {
      card.style.borderColor = "rgba(34, 211, 238, 0.3)";
    });
    card.addEventListener("mouseleave", () => {
      card.style.borderColor = "#242428";
    });
  });

  // Outcome card click: set active outcome and go to feasibility
  document.querySelectorAll(".outcome-card .view-link").forEach((link, idx) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      // For demo: use idx as outcomeId, in real app use actual id from data
      const outcomeId = `demo${idx+1}`;
      setActiveOutcome(outcomeId, OutcomeStatus.CREATED);
      window.location.href = "feasibility.html";
    });
  });
});
