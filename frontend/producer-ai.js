import { generateHiringInsight } from "./ai-engine.js";

// Mock outcome data (simulating backend/AI input)
const outcomeData = {
  budget: 12000,
  durationWeeks: 4,
  reliability: 82
};

const insight = generateHiringInsight(outcomeData);

// DOM targets
const riskCard = document.querySelector(".ai-card.risk p");
const signalCard = document.querySelector(".ai-card.signal p");

// Update UI dynamically
if (riskCard && signalCard) {
  riskCard.textContent = insight.explanation;
  signalCard.textContent = insight.suggestion;
}
