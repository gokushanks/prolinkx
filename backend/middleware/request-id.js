const { v4: uuidv4 } = require("uuid");

/**
 * Request ID middleware — generates unique ID for tracing
 * Attaches to req.requestId and response header X-Request-Id
 */
module.exports = (req, res, next) => {
  req.requestId = uuidv4();
  res.setHeader("X-Request-Id", req.requestId);
  next();
};
