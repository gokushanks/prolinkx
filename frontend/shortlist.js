// Show loading skeleton, then reveal content
document.addEventListener("DOMContentLoaded", () => {
    const loading = document.getElementById("shortlist-loading");
    const content = document.getElementById("shortlist-content");
    setTimeout(() => {
        if (loading) loading.style.display = "none";
        if (content) content.style.display = "block";
    }, 1000);
});
// ===============================
// SHORTLIST PAGE LOGIC
// ===============================

import { getSocket } from "./js/socket-client.js";
import { requireOutcome } from "./js/outcome-context.js";

const socket = getSocket();
const outcomeId = requireOutcome();
if (outcomeId) {
    socket.emit("join_outcome", { outcomeId });
}

// ---- AUTH CHECK (reuse your existing logic) ----
const token = localStorage.getItem("prolinkx_token");

if (!token) {
    window.location.href = "index.html";
}

function decodeJWT(token) {
    try {
        return JSON.parse(atob(token.split(".")[1]));
    } catch {
        return null;
    }
}

const decoded = decodeJWT(token);

if (!decoded || decoded.role !== "producer") {
    localStorage.removeItem("prolinkx_token");
    window.location.href = "index.html";
}

// ---- INVITE TO HIRE ----
document.querySelectorAll(".btn-primary").forEach(btn => {
    btn.addEventListener("click", () => {
        // Request backend to update status
        socket.emit("request_status_change", {
            outcomeId,
            nextStatus: "SHORTLISTED"
        });
        console.log("Requested SHORTLISTED status for:", outcomeId);
    });
});

// ---- VIEW PROFILE (placeholder) ----
document.querySelectorAll(".btn-outline").forEach(btn => {
    btn.addEventListener("click", () => {
        alert("Profile view coming next phase");
    });
});

// ---- ADD TO COMPARE ----
document.querySelectorAll(".btn-text").forEach(btn => {
    btn.addEventListener("click", () => {
        btn.textContent = "Added ✓";
        btn.style.color = "#10b981";
    });
});

// ---- SIGN OUT ----
document.querySelector(".sign-out").addEventListener("click", () => {
    localStorage.clear();
    window.location.href = "index.html";
});
