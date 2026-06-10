// ===============================
// ProlinkX Auth Guard (Central)
// ===============================
// Usage:
// import { requireAuth } from "./auth-guard.js";
// const user = requireAuth(["producer"]);

// -------------------------------
// Decode JWT safely
// -------------------------------
function decodeJWT(token) {
  try {
    const payload = token.split(".")[1];
    return JSON.parse(atob(payload));
  } catch (err) {
    return null;
  }
}

// -------------------------------
// Auto logout on token expiry
// -------------------------------
function enforceExpiry(decoded) {
  if (!decoded?.exp) return;

  const now = Math.floor(Date.now() / 1000);

  if (decoded.exp < now) {
    console.warn("JWT expired — logging out");

    localStorage.removeItem("prolinkx_token");
    localStorage.removeItem("prolinkx_role");
    localStorage.removeItem("prolinkx_wallet");
    sessionStorage.clear();

    window.location.href = "index.html";
  }
}

// -------------------------------
// Main Auth Guard
// -------------------------------
export function requireAuth(allowedRoles = []) {
  const token = localStorage.getItem("prolinkx_token");

  // 1️⃣ No token → redirect
  if (!token) {
    window.location.href = "index.html";
    return null;
  }

  const decoded = decodeJWT(token);

  // 2️⃣ Invalid token
  if (!decoded || !decoded.role) {
    localStorage.removeItem("prolinkx_token");
    window.location.href = "index.html";
    return null;
  }

  // 3️⃣ Expiry enforcement
  enforceExpiry(decoded);

  // 4️⃣ Role-based access check
  if (
    allowedRoles.length > 0 &&
    !allowedRoles.includes(decoded.role)
  ) {
    console.warn("Unauthorized role access:", decoded.role);
    window.location.href = "index.html";
    return null;
  }

  // 5️⃣ Optional: expose role to UI
  const roleBadge = document.getElementById("userRole");
  if (roleBadge) {
    roleBadge.textContent = decoded.role.toUpperCase();
  }

  return decoded;
}
