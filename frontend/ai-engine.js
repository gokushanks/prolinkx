// ===============================
// PROLINKX – AI DECISION ENGINE
// ===============================

// Market benchmarks (mock intelligence)
const MARKET = {
  avgBudgetPerWeek: 3000,
  safeDeliveryRate: 90
};

// Generate AI insight for producers
export function generateHiringInsight(input) {
  const { budget, durationWeeks, reliability } = input;

  let risk = "low";
  let explanation = "";
  let suggestion = "";

  const weeklyBudget = budget / durationWeeks;

  if (weeklyBudget < MARKET.avgBudgetPerWeek * 0.85) {
    risk = "medium";
    explanation =
      "Budget is below market average for the required skill depth.";
    suggestion =
      "Consider increasing budget or extending the delivery timeline.";
  }

  if (reliability < MARKET.safeDeliveryRate) {
    risk = "high";
    explanation =
      "Freelancer reliability score indicates a higher probability of delivery delays.";
    suggestion =
      "Shortlist freelancers with stronger on-chain delivery history.";
  }

  return {
    risk,
    explanation,
    suggestion
  };
}
