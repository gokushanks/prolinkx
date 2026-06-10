const { httpRequestDuration } = require("../metrics/metrics");

module.exports = (req, res, next) => {
  const start = Date.now();

  res.on("finish", () => {
    httpRequestDuration.observe(
      {
        method: req.method,
        route: req.route?.path || req.path,
        status: res.statusCode,
      },
      Date.now() - start
    );
  });

  next();
};
