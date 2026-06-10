// ===============================
// OUTCOME FEASIBILITY AI
// ===============================

document.addEventListener("DOMContentLoaded", () => {
  // HTML uses `analyze-btn` (kebab-case) so select that
  const analyzeBtn = document.getElementById("analyze-btn");
  const resultsContainer = document.getElementById("ai-results-container");

  // Create or reuse a feedback element inside the results container
  let feedback = document.getElementById("aiFeedback");
  if (!feedback && resultsContainer) {
    feedback = document.createElement("p");
    feedback.id = "aiFeedback";
    feedback.style.color = "var(--text-dim)";
    feedback.style.marginTop = "12px";
    resultsContainer.appendChild(feedback);
  }

  if (!analyzeBtn) {
    console.error("Analyze button missing");
    return;
  }

  if (!resultsContainer) {
    console.error("AI results container missing");
    return;
  }

  analyzeBtn.addEventListener("click", () => {
    const budget = Number(document.getElementById("budget")?.value);
    const timeline = Number(document.getElementById("timeline")?.value);

    if (!budget || !timeline) {
      feedback.textContent = "⚠️ Please enter budget and timeline.";
      return;
    }

    let message = "✅ Outcome looks feasible with current inputs.";

    if (budget < timeline * 200) {
      message =
        "⚠️ Budget is low for the selected timeline. Consider increasing budget or extending duration.";
    }

    if (timeline < 7) {
      message =
        "⚠️ Timeline is aggressive. Historical data shows higher failure risk under 7 days.";
    }

    feedback.textContent = message;

    // If the outcome is feasible, navigate to the Feasibility page after a short delay
    if (message.startsWith("✅")) {
      setTimeout(() => {
        window.location.href = "feasibility.html";
      }, 700);
    }
  });
});
