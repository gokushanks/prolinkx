import { getSocket } from "./js/socket.js";
import { requireOutcome, updateOutcomeStatus } from "./js/outcome-context.js";

const socket = getSocket();
const outcomeId = requireOutcome();

const sendBtn = document.getElementById("sendBtn");
const input = document.getElementById("messageInput");
const messageList = document.getElementById("messageList");

let canSend = false;

async function hydrateOutcomeForMessages() {
  if (!outcomeId) return;
  const token = localStorage.getItem('prolinkx_token');
  try {
    const res = await fetch(`/api/outcomes/${encodeURIComponent(outcomeId)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) throw new Error('Failed to fetch outcome');
    const outcome = await res.json();

    // Chat allowed only when HIRING_ACTIVE
    const myId = (() => {
      try { return JSON.parse(localStorage.getItem('prolinkx_user') || 'null')?.id || localStorage.getItem('prolinkx_user_id'); } catch { return localStorage.getItem('prolinkx_user_id'); }
    })();

    const role = (() => { try { return JSON.parse(localStorage.getItem('prolinkx_user') || 'null')?.role || localStorage.getItem('prolinkx_user_role'); } catch { return localStorage.getItem('prolinkx_user_role'); } })();

    if (role === 'admin') canSend = true;
    else if (role === 'producer') canSend = outcome.ownerId === myId;
    else if (role === 'freelancer') {
      const shortlisted = Array.isArray(outcome.shortlisted) ? outcome.shortlisted : [];
      const hired = outcome.hiredFreelancerId;
      canSend = outcome.status === 'HIRING_ACTIVE' && (shortlisted.includes(myId) || myId === hired);
    } else {
      canSend = false;
    }

    updateOutcomeStatus(outcome.status);

    if (!canSend) {
      if (sendBtn) sendBtn.disabled = true;
      if (input) input.disabled = true;
      showLockedNotice();
    } else {
      if (sendBtn) sendBtn.disabled = false;
      if (input) input.disabled = false;
      hideLockedNotice();
    }
  } catch (err) {
    console.warn('hydrateOutcomeForMessages error', err.message);
  }
}

function showLockedNotice() {
  const el = document.getElementById('chatLockedNotice');
  if (el) el.style.display = 'block';
}

function hideLockedNotice() {
  const el = document.getElementById('chatLockedNotice');
  if (el) el.style.display = 'none';
}

if (socket && outcomeId) {
  socket.emit('join_outcome', { outcomeId });

  socket.on('joined_outcome', () => {
    hydrateOutcomeForMessages();
  });

  socket.on('new_message', (msg) => {
    renderMessage(msg);
  });

  // initial message history hydration (server authoritative)
  (async () => {
    const token = localStorage.getItem('prolinkx_token');
    try {
      const res = await fetch(`/api/outcomes/${encodeURIComponent(outcomeId)}/messages`, { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
      if (res.ok) {
        const list = await res.json();
        list.forEach(m => renderMessage(m));
      }
    } catch (e) { console.warn('Failed to load message history', e.message); }
  })();

  socket.on('send_message_rejected', ({ reason }) => {
    // show inline rejection UX
    const toast = document.getElementById('messageError');
    if (toast) {
      toast.textContent = reason;
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, 4000);
    } else {
      alert('Message rejected: ' + reason);
    }
  });

  socket.on('send_message_ok', ({ id }) => {
    // optimistic confirmation handled by server broadcast; clear input
    if (input) input.value = '';
  });
}

if (sendBtn && input) {
  sendBtn.addEventListener('click', () => {
    if (!input.value.trim()) return;
    if (!canSend) {
      // quick client-side UX
      const toast = document.getElementById('messageError');
      if (toast) {
        toast.textContent = 'You cannot send messages at this time.';
        toast.style.display = 'block';
        setTimeout(() => { toast.style.display = 'none'; }, 3000);
      }
      return;
    }
    socket.emit('send_message', {
      outcomeId,
      text: input.value.trim()
    });
  });
}

function getMessages() {
  return JSON.parse(localStorage.getItem(MESSAGE_STORE_KEY)) || [];
}
