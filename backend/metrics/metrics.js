const client = require("prom-client");

const httpRequestDuration = new client.Histogram({
  name: "http_request_duration_ms",
  help: "Request duration",
  labelNames: ["method", "route", "status"],
});

module.exports = { client, httpRequestDuration };
