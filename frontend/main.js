// ===============================
// ProlinkX - Core Logic
// ===============================

document.addEventListener("DOMContentLoaded", () => {
  console.log("ProlinkX app initialized");

  const API_BASE = "http://localhost:5000/api";

  // JWT Decoder
  const decodeJWT = (token) => {
    try {
      return JSON.parse(atob(token.split(".")[1]));
    } catch {
      return null;
    }
  };

  // Safe Storage Helper
  const safeStorage = {
    setItem: (key, val) => {
      try { localStorage.setItem(key, val); }
      catch (e) { alert("Browser prevented saving login data. Please enable LocalStorage/Cookies."); }
    },
    getItem: (key) => {
      try { return localStorage.getItem(key); }
      catch (e) { return null; }
    }
  };

  // ===============================
  // LOGIN LOGIC
  // ===============================
  const loginForm = document.getElementById("loginForm");
  const loginBtn = document.getElementById("loginBtn");
  const loginStatus = document.getElementById("status");

  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value.trim();

      if (!email || !password) {
        showStatus(loginStatus, "Please fill in all fields", "error");
        return;
      }

      setLoading(loginBtn, true, "Signing in...");
      showStatus(loginStatus, "Authenticating...", "neutral");

      try {
        const res = await fetch(`${API_BASE}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password })
        });

        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || "Login failed");
        }

        // Success
        safeStorage.setItem("prolinkx_token", data.token);
        showStatus(loginStatus, "Login successful! Redirecting...", "success");

        // Redirect logic
        const decoded = decodeJWT(data.token);
        setTimeout(() => {
          if (!decoded?.role) window.location.href = "role.html";
          else if (decoded.role === "freelancer") window.location.href = "freelancer-dashboard.html";
          else if (decoded.role === "producer") window.location.href = "producer-dashboard.html";
          else window.location.href = "index.html";
        }, 1000);

      } catch (err) {
        console.error("Login Error:", err);
        // Distinguish network error
        const msg = err.message === "Failed to fetch" ? "Server unreachable. Is it running?" : err.message;
        showStatus(loginStatus, msg, "error");
      } finally {
        setLoading(loginBtn, false, "Sign in");
      }
    });
  }

  // ===============================
  // SIGNUP LOGIC
  // ===============================
  const signupForm = document.getElementById("signupForm");
  const signupBtn = document.getElementById("signupBtn");
  const signupStatus = document.getElementById("signupStatus");

  if (signupForm) {
    signupForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const email = document.getElementById("signupEmail").value.trim();
      const password = document.getElementById("signupPassword").value.trim();

      if (!email || !password) {
        showStatus(signupStatus, "Please fill in all fields", "error");
        return;
      }

      setLoading(signupBtn, true, "Creating Account...");
      showStatus(signupStatus, "Registering...", "neutral");

      try {
        const res = await fetch(`${API_BASE}/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password })
        });

        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || "Signup failed");
        }

        // Success
        safeStorage.setItem("prolinkx_token", data.token);
        showStatus(signupStatus, "Account created! Redirecting...", "success");

        setTimeout(() => {
          window.location.href = "role.html";
        }, 1000);

      } catch (err) {
        console.error("Signup Error:", err);
        const msg = err.message === "Failed to fetch" ? "Server unreachable. Is it running?" : err.message;
        showStatus(signupStatus, msg, "error");
      } finally {
        setLoading(signupBtn, false, "Sign up");
      }
    });
  }

  // ===============================
  // UTILITIES
  // ===============================
  function setLoading(btn, isLoading, text) {
    if (btn) {
      btn.disabled = isLoading;
      btn.textContent = text;
    }
  }

  function showStatus(el, msg, type) {
    if (!el) return;
    el.textContent = msg;
    if (type === "error") el.style.color = "#ff6b6b";
    else if (type === "success") el.style.color = "#4cd137";
    else el.style.color = "#888";
  }

  // Wallet Logic (Optional)
  const walletBtn = document.getElementById("walletBtn");
  if (walletBtn) {
    walletBtn.addEventListener("click", async () => {
      if (!window.ethereum) {
        alert("MetaMask not found!");
        return;
      }
      try {
        const accounts = await ethereum.request({ method: "eth_requestAccounts" });
        safeStorage.setItem("prolinkx_wallet", accounts[0]);
        window.location.href = "role.html";
      } catch (err) {
        console.error(err);
      }
    });
  }
});
