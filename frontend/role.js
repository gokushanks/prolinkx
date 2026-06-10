// ===============================
// PROLINKX – ROLE PAGE LOGIC (JWT-SAFE)
// ===============================

document.addEventListener("DOMContentLoaded", () => {
  console.log("role.js loaded");

  const roleCards = document.querySelectorAll(".role-card");
  const continueBtn = document.getElementById("continueBtn");
  let selectedRole = null;

  // Guard: only run if role page elements exist
  if (!roleCards.length || !continueBtn) {
    console.warn("Role page elements not found — skipping role.js");
    return;
  }

  // ===============================
  // 🎭 Role card selection
  // ===============================
  roleCards.forEach(card => {
    card.addEventListener("click", () => {
      roleCards.forEach(c => c.classList.remove("active"));
      card.classList.add("active");

      selectedRole = card.dataset.role;

      // Defensive: only allow valid roles
      if (!["freelancer", "producer"].includes(selectedRole)) {
        selectedRole = null;
        return;
      }

      continueBtn.disabled = false;
      continueBtn.classList.add("enabled");
    });
  });

  // Safe Storage Logic
  const getToken = () => {
    try { return localStorage.getItem("prolinkx_token"); }
    catch { return null; }
  };
  const setToken = (t) => {
    try { localStorage.setItem("prolinkx_token", t); }
    catch { alert("Warning: Could not save login session (Browser restricted)"); }
  };

  // ===============================
  // ➡️ Continue → backend role save → NEW JWT
  // ===============================
  continueBtn.addEventListener("click", async () => {
    if (!selectedRole) return;

    const token = getToken();
    if (!token) {
      window.location.href = "index.html";
      return;
    }

    continueBtn.disabled = true;
    continueBtn.textContent = "Saving role...";

    try {
      const res = await fetch("http://localhost:5000/api/set-role", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ role: selectedRole })
      });

      let data;
      try {
        data = await res.json();
      } catch {
        throw new Error("Invalid server response");
      }

      if (!res.ok || !data.token) {
        throw new Error(data.error || "Failed to set role");
      }

      // ✅ Replace old token with new role-bound JWT
      setToken(data.token);

      // Redirect by role
      window.location.href =
        selectedRole === "freelancer"
          ? "freelancer-dashboard.html"
          : "producer-dashboard.html";

    } catch (err) {
      console.error("Role assignment failed:", err);
      alert("Failed to save role. Please try again.");
      continueBtn.disabled = false;
      continueBtn.textContent = "Continue";
    }
  });

});
