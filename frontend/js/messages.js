// ===============================
// ProlinkX – Messages Page Logic
// Outcome-scoped, MVP-safe
// ===============================

import { requireOutcome, getOutcomeStatus, OutcomeStatus } from "./outcome-context.js";


// -------------------------------
// Outcome Context
// -------------------------------
import { getSocket } from "./socket-client.js";

const outcomeId = requireOutcome();
const MESSAGE_STORE_KEY = `messages_${outcomeId}`;

// Enterprise-grade permission gating
const status = getOutcomeStatus();
if (status !== OutcomeStatus.HIRED && status !== OutcomeStatus.ACTIVE) {
  disableMessagingUI();
}

function disableMessagingUI() {
  const input = document.querySelector('.input-wrapper input');
  const sendBtn = document.querySelector('.send-btn');
  if (input) {
    input.disabled = true;
    input.placeholder = "Messaging unlocks after hiring is initiated";
  }
  if (sendBtn) {
    sendBtn.style.opacity = "0.4";
    sendBtn.style.pointerEvents = "none";
  }
}

const socket = getSocket();
if (socket) {
  // Listen to outcome-level events
  socket.on("contract_status", (data) => {
    console.log("📢 Contract update:", data);
  });
}

function getMessages() {
  return JSON.parse(localStorage.getItem(MESSAGE_STORE_KEY)) || [];
}

function saveMessage(message) {
  const messages = getMessages();
  messages.push(message);
  localStorage.setItem(MESSAGE_STORE_KEY, JSON.stringify(messages));
}

document.addEventListener("DOMContentLoaded", () => {
  // =====================================================
  // 1️⃣ Sidebar Chat Switching + Header Sync
  // =====================================================
  const chatItems = document.querySelectorAll(".chat-item");
  const headerName = document.getElementById("activeUserName");
  const headerRole = document.getElementById("activeUserRole");
  const verifiedBadge = document.querySelector(".verified-badge");

  chatItems.forEach(item => {
    item.addEventListener("click", () => {
      document.querySelector(".chat-item.active")?.classList.remove("active");
      item.classList.add("active");

      const name = item.querySelector(".chat-name")?.innerText || "Freelancer";

      if (headerName) headerName.textContent = name;
      if (verifiedBadge) verifiedBadge.style.display = "inline-block";

      console.info("Switched to chat:", name);
    });
  });

  // =====================================================
  // 2️⃣ Search Freelancers (Sidebar Filter)
  // =====================================================
  const searchInput = document.querySelector(".search-bar");

  searchInput?.addEventListener("input", () => {
    const query = searchInput.value.toLowerCase();
    chatItems.forEach(item => {
      const name = item.querySelector(".chat-name")?.innerText.toLowerCase() || "";
      item.style.display = name.includes(query) ? "flex" : "none";
    });
  });

  // =====================================================
  // 3️⃣ Message Send (UI + localStorage)
  // =====================================================
  const input = document.querySelector(".input-wrapper input");
  const sendBtn = document.querySelector(".send-btn");
  const messagesContainer = document.querySelector(".messages-container");

  function appendMessage(text) {
    const message = {
      outcomeId,
      sender: "producer",
      text,
      timestamp: Date.now()
    };

    saveMessage(message);

    const msgEl = document.createElement("div");
    msgEl.className = "message sent";
    msgEl.innerHTML = `
      ${text}
      <span class="m-time">Just now</span>
    `;
    messagesContainer.appendChild(msgEl);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  sendBtn?.addEventListener("click", () => {
    if (!input.value.trim()) return;
    appendMessage(input.value.trim());
    input.value = "";
  });

  input?.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendBtn.click();
    }
  });

  // =====================================================
  // 4️⃣ Hiring Gate (Professional Lock)
  // =====================================================
  const contractActive = localStorage.getItem("contract_active") === "true";

  if (!contractActive && input && sendBtn) {
    input.disabled = true;
    input.placeholder = "Messaging unlocks after hiring contract is initiated";
    sendBtn.style.opacity = "0.4";
    sendBtn.style.pointerEvents = "none";
  }

  // =====================================================
  // 5️⃣ Sign Out (Temporary MVP Hook)
  // =====================================================
  const signOutBtn = document.querySelector(".sign-out, .fa-right-from-bracket");

  signOutBtn?.addEventListener("click", () => {
    localStorage.clear();
    sessionStorage.clear();
    window.location.href = "index.html";
  });

  console.info("Messages scoped to outcome:", outcomeId);
});
