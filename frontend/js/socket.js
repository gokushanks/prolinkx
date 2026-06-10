import { requireAuth } from "./auth-guard.js";

let socket = null;

export function getSocket() {
  if (socket) return socket;

  const token = requireAuth();

  socket = io("http://localhost:5000", {
    auth: { token }
  });

  return socket;
}
