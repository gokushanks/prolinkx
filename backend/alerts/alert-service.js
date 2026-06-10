const axios = require("axios");

async function sendAlert(message) {
  if (!process.env.ALERT_WEBHOOK_URL) return;

  await axios.post(process.env.ALERT_WEBHOOK_URL, {
    text: message,
  });
}

module.exports = { sendAlert };
