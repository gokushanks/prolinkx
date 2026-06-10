// import { getToken } from "./auth-guard.js";
import { requireOutcome, updateOutcomeStatus } from "./outcome-context.js";

const BACKEND_URL = (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : 'http://localhost:5000';

let socket = null;
const joinedOutcomes = new Set();

export function getSocket() {
  if (socket) return socket;

  const token = localStorage.getItem("prolinkx_token");
  console.log("socket-client init ->", BACKEND_URL);
  if (!token) {
    console.warn("socket-client: no token in localStorage");
    return null;
  }

  socket = io(BACKEND_URL, {
    auth: { token },
    transports: ["websocket", "polling"],
  });

  socket.on("connect", () => {
    console.log("🔌 WebSocket connected:", socket.id, "handshake:", socket.handshake ? socket.handshake.auth : null);

    const outcomeId = requireOutcome();
    if (outcomeId && !joinedOutcomes.has(outcomeId)) {
      socket.emit("join_outcome", { outcomeId });
      console.log("🧩 auto-join outcome room:", outcomeId);
    }
  });

  socket.on("disconnect", () => {
    console.log("❌ WebSocket disconnected", { id: socket.id, connected: socket.connected });
  });

  socket.on("connect_error", (err) => {
    console.error("WebSocket error:", err && err.message ? err.message : err);
    try { console.debug('connect_error full:', err); } catch(e){}
  });

  socket.on("status_updated", ({ status }) => {
    console.log("📡 Status updated from backend:", status);
    updateOutcomeStatus(status);
    console.log("UI should now reflect new status");
  });

  socket.on('joined_outcome', ({ outcomeId }) => {
    console.log('🔔 received joined_outcome ack for', outcomeId);
    joinedOutcomes.add(outcomeId);
  });

  socket.on("status_change_rejected", ({ reason }) => {
    console.error("❌ Status change rejected:", reason);
    alert("Status change not allowed: " + reason);
  });

  return socket;
}

export function joinOutcome(outcomeId, timeout = 5000) {
  const s = getSocket();
  if (!s) return Promise.reject(new Error('No socket'));
  if (joinedOutcomes.has(outcomeId)) return Promise.resolve();

  return new Promise((resolve, reject) => {
    let done = false;
    const onAck = ({ outcomeId: ackId }) => {
      if (ackId === outcomeId) {
        done = true;
        joinedOutcomes.add(outcomeId);
        s.off('joined_outcome', onAck);
        resolve();
      }
    };

    s.on('joined_outcome', onAck);
    s.emit('join_outcome', { outcomeId });

    setTimeout(() => {
      if (!done) {
        s.off('joined_outcome', onAck);
        reject(new Error('join timeout'));
      }
    }, timeout);
  });
}

export function requestStatusChange(outcomeId, nextStatus) {
  const s = getSocket();
  if (!s) {
    console.warn('requestStatusChange: no socket');
    return false;
  }
  if (!joinedOutcomes.has(outcomeId)) {
    console.warn('❌ tried to emit before join', outcomeId);
    return false;
  }

  s.emit('request_status_change', { outcomeId, nextStatus });
  return true;
}
