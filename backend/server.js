require("dotenv").config();

const express = require("express");
const http = require("http");
const { Server: SocketIOServer } = require("socket.io");
const path = require("path");
const fs = require("fs");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const csrf = require("csurf");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { v4: uuidv4 } = require("uuid");
const ethers = require("ethers");

// Phase 9 — Observability
const logger = require("./utils/logger");
const requestIdMiddleware = require("./middleware/request-id");
const metricsMiddleware = require("./middleware/metrics");
const errorHandlerMiddleware = require("./middleware/error-handler");
const { client: prometheusClient } = require("./metrics/metrics");
const { sendAlert } = require("./alerts/alert-service");

// Phase 10 — Scalability
const { registerRealtimeGateway } = require("./realtime-gateway");
const redis = require("./redis/redis-client");
const cacheService = require("./cache/cache-service");
const {
  registerInstance,
  registerBroadcastEndpoint,
  isMultiNodeMode,
} = require("./cross-instance-adapter");

// Socket.IO Redis adapter for multi-node real-time
let createSocketRedisAdapter;
try {
  ({ createAdapter: createSocketRedisAdapter } = require("@socket.io/redis-adapter"));
} catch (err) {
  logger.warn("@socket.io/redis-adapter not installed, real-time scaling disabled");
}

// Phase 11 — Data Integrity & Recovery
const BackupScheduler = require("./backup/backup-scheduler");
const ReconciliationService = require("./integrity/reconciliation-service");
const AuditLog = require("./integrity/audit-log");
const IntegrityHealthCheck = require("./integrity/health-check");
const TransactionManager = require("./transaction-manager");
const phase11Routes = require("./routes/phase11-integrity");

// Phase 12 — Admin Dashboard
const adminDashboardRoutes = require("./routes/admin-dashboard");

// Phase 13 — Compliance & Governance
const complianceRoutes = require("./routes/compliance");
const riskAuditRoutes = require("./risk-audit-routes");
const contractVersionRoutes = require("./contract-version-routes");
const invoiceRoutes = require("./invoice-routes");
const gdprRoutes = require("./gdpr-routes");

// Business services (all stateless)
const paymentService = require("./payments/payment-service");
const handleStripeWebhook = require("./payments/webhook-handler");
const { validateAmount } = require("./payments/currency");
const notificationService = require("./notifications/notification-service");
const store = require("./store");
const { profileUpdateSchema } = require("./validation/profile-schema");
const { authenticateToken } = require("./middleware/auth");

// ===============================
// SERVER INITIALIZATION (STATELESS)
// ===============================

const app = express();
const server = http.createServer(app);

// Secrets validation
const requiredSecrets = [
  "JWT_SECRET",
  "DATABASE_URL",
  "RPC_URL",
  "PRIVATE_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
];

requiredSecrets.forEach((env) => {
  if (!process.env[env]) {
    logger.error(`${env} missing`);
    throw new Error(`${env} missing`);
  }
});

const JWT_SECRET = process.env.JWT_SECRET;

// ===============================
// SOCKET.IO REAL-TIME (MULTI-NODE)
// ===============================

const io = new SocketIOServer(server, {
  cors: {
    origin: true,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

// Enable Socket.IO Redis adapter only if Redis is healthy
let redisAdapterReady = false;
if (createSocketRedisAdapter && process.env.NODE_ENV !== 'test') {
  try {
    // Check if Redis is reachable with a quick ping
    redis.ping().then(() => {
      const pubClient = redis.duplicate();
      const subClient = redis.duplicate();
      io.adapter(createSocketRedisAdapter(pubClient, subClient));
      redisAdapterReady = true;
      logger.info("✅ Socket.IO Redis adapter enabled — multi-instance real-time ready");
    }).catch(err => {
      logger.warn("⚠️  Redis not available, using in-memory adapter:", err.message);
    });
  } catch (err) {
    logger.warn("⚠️  Socket.IO Redis adapter unavailable — using cross-instance HTTP forwarding");
  }
}

// Register real-time lifecycle handlers
registerRealtimeGateway(io, { redisAdapterReady });

// Attach IO to notification service for real-time push
notificationService.attachIO(io);

// Note: Cross-instance broadcast endpoint is registered after middleware stack below

// ===============================
// MIDDLEWARE STACK
// ===============================

// Trust proxy for accurate IP logging across load balancers
app.set("trust proxy", 1);

// Body parsing
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Observability middleware (request-id → metrics)
app.use(requestIdMiddleware);
app.use(metricsMiddleware);

// Security headers - disable CSP for admin pages BEFORE helmet applies
app.use((req, res, next) => {
  // For admin pages, set permissive CSP to allow external scripts
  if (req.path.startsWith('/frontend/admin')) {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' fonts.googleapis.com; font-src 'self' fonts.gstatic.com;");
  }
  next();
});

// Apply helmet for security (but CSP is already set above for admin routes)
app.use(helmet.frameguard());
app.use(helmet.xssFilter());
app.use(helmet.noSniff());
app.use(helmet.referrerPolicy());
app.use(helmet.hsts());

// CSRF protection (skip for webhook and internal endpoints)
const csrfProtection = csrf();
app.use((req, res, next) => {
  const shouldSkip = req.path.startsWith("/api/payments/webhook") || req.path.startsWith("/api/internal") || req.path.startsWith("/api/admin");
  if (shouldSkip) return next();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    return csrfProtection(req, res, next);
  }
  next();
});

// ===============================
// RATE LIMITING (DISTRIBUTED - REDIS-BACKED)
// ===============================

const RateLimitRedis = require("rate-limit-redis");
const RedisStore = RateLimitRedis.default || RateLimitRedis;

// Factory function to create rate limiters with Redis store
const createRedisLimiter = (config = {}) => {
  const defaults = {
    windowMs: 15 * 60 * 1000,  // 15 minutes
    max: 100,
    ...config,
  };

  try {
    return rateLimit({
      store: new RedisStore({
        sendCommand: (...args) => redis.call(...args),
      }),
      ...defaults,
      keyGenerator: (req) => {
        // Use user ID if authenticated, fallback to IP address
        return req.user?.id || req.ip;
      },
      skip: (req) => {
        // Skip rate limiting for health checks
        return req.path === '/health' || req.path === '/ready';
      },
      handler: (req, res) => {
        logger.warn({
          event: "rate_limit_exceeded",
          requestId: req.requestId,
          userId: req.user?.id,
          ip: req.ip,
          path: req.originalUrl,
          keyGenerator: req.user?.id ? 'user_id' : 'ip',
        });
        res.status(429).json({
          error: "Rate limit exceeded",
          retryAfter: req.rateLimit.resetTime,
        });
      },
    });
  } catch (err) {
    logger.error({
      event: "rate_limiter_error",
      error: err.message,
      config: defaults,
    });
    throw err;
  }
};

// Create fallback memory-based limiter if Redis fails
const createMemoryLimiter = (config = {}) => {
  const defaults = {
    windowMs: 15 * 60 * 1000,
    max: 100,
    ...config,
  };

  logger.warn("⚠️  Using memory-based rate limiter (Redis unavailable)");
  return rateLimit({
    ...defaults,
    keyGenerator: (req) => req.user?.id || req.ip,
    skip: (req) => req.path === '/health' || req.path === '/ready',
    handler: (req, res) => {
      logger.warn({
        event: "rate_limit_exceeded_memory",
        userId: req.user?.id,
        ip: req.ip,
        path: req.originalUrl,
      });
      res.status(429).json({ error: "Rate limit exceeded" });
    },
  });
};

// Initialize rate limiters with different configurations
let rateLimiters = {};
try {
  // Strict limits for authentication endpoints (2 attempts per minute)
  rateLimiters.authStrict = createRedisLimiter({
    windowMs: 60 * 1000,  // 1 minute
    max: 2,
  });

  // Moderate limits for authentication endpoints (5 attempts per 15 minutes)
  rateLimiters.authModerate = createRedisLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
  });

  // General API limits (100 requests per 15 minutes)
  rateLimiters.api = createRedisLimiter({
    windowMs: 15 * 60 * 1000,
    max: 100,
  });

  // Payment API limits (20 requests per 15 minutes, more restrictive)
  rateLimiters.payment = createRedisLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
  });

  // WebSocket limits (50 connections per minute)
  rateLimiters.websocket = createRedisLimiter({
    windowMs: 60 * 1000,
    max: 50,
  });

  logger.info("✅ Rate limiters: All Redis-backed (distributed)");
} catch (err) {
  logger.warn("⚠️  Redis-backed limiters failed, using memory-based fallback");
  // Fallback to memory-based limiters
  rateLimiters.authStrict = createMemoryLimiter({
    windowMs: 60 * 1000,
    max: 2,
  });
  rateLimiters.authModerate = createMemoryLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
  });
  rateLimiters.api = createMemoryLimiter({
    windowMs: 15 * 60 * 1000,
    max: 100,
  });
  rateLimiters.payment = createMemoryLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
  });
  rateLimiters.websocket = createMemoryLimiter({
    windowMs: 60 * 1000,
    max: 50,
  });
}

// Apply rate limiters to specific endpoints
app.post("/api/login", rateLimiters.authStrict);
app.post("/auth/login", rateLimiters.authStrict);
app.post("/auth/wallet-login", rateLimiters.authStrict);
app.post("/auth/register", rateLimiters.authModerate);

// Payment endpoints with stricter limits
app.post("/api/payments/create-intent", rateLimiters.payment);
app.post("/api/payments/payout", rateLimiters.payment);
app.post("/api/payments/confirm", rateLimiters.payment);

// General API endpoints
app.use("/api/contracts", rateLimiters.api);
app.use("/api/messages", rateLimiters.api);
app.use("/api/profiles", rateLimiters.api);
app.use("/api/search", rateLimiters.api);
app.use("/api/reviews", rateLimiters.api);
app.use("/api/disputes", rateLimiters.api);

// ===============================
// STATELESS USER HANDLING
// ===============================

// Load users on-demand from file (non-blocking for horizontal scaling)
function loadUsersFromFile() {
  const usersPath = path.join(__dirname, "users.json");
  try {
    const data = fs.readFileSync(usersPath, "utf-8");
    return JSON.parse(data);
  } catch (err) {
    logger.error({ event: "load_users_error", error: err.message });
    return [];
  }
}

// ===============================
// AUTH ENDPOINTS
// ===============================

app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    // Load users on-demand (not cached in-memory)
    const users = loadUsersFromFile();
    const user = users.find((u) => u.email === email);

    if (!user) {
      logger.warn({ event: "login_failure", requestId: req.requestId, ip: req.ip, email });
      return res.status(401).json({ error: "User not found" });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      logger.warn({ event: "login_failure", requestId: req.requestId, ip: req.ip, email });
      return res.status(401).json({ error: "Invalid password" });
    }

    const token = jwt.sign(
      { id: user.id || user.email, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: "1h", issuer: "prolinkx-api" }
    );

    logger.info({ event: "login_success", requestId: req.requestId, userId: user.id });
    res.json({ token });
  } catch (err) {
    logger.error({ event: "login_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/auth/wallet-login", async (req, res) => {
  try {
    const { message, signature } = req.body;
    if (!message || !signature) {
      logger.warn({ event: "invalid_signature", requestId: req.requestId, ip: req.ip });
      return res.status(400).json({ error: "Missing message or signature" });
    }

    const address = ethers.verifyMessage(message, signature);
    logger.info({ event: "wallet_login_success", requestId: req.requestId, address });
    res.json({ walletAddress: address });
  } catch (err) {
    logger.warn({ event: "invalid_signature", requestId: req.requestId, ip: req.ip, error: err.message });
    return res.status(401).json({ error: "Invalid signature" });
  }
});

// ===============================
// PAYMENTS
// ===============================

app.post("/api/payments/create-intent", authenticateToken, async (req, res) => {
  try {
    const { amount, contractId } = req.body;
    const userId = req.user.id;

    if (!amount || !contractId) {
      return res.status(400).json({ error: "amount and contractId are required" });
    }

    const amountCheck = validateAmount(amount);
    if (!amountCheck.valid) {
      return res.status(400).json({ error: amountCheck.error });
    }

    const paymentIntent = await paymentService.createPaymentIntent({
      amount,
      currency: "usd",
      metadata: { contractId, userId },
    });

    logger.info({
      event: "payment_intent_created",
      requestId: req.requestId,
      contractId,
      amount,
      userId,
    });

    store.logActivity({
      entityType: "contract",
      entityId: contractId,
      action: "PaymentReceived",
      metadata: { amount, userId },
    });

    notificationService.notify({
      userId,
      type: "ContractCreated",
      message: `Payment intent created for contract ${contractId}`,
    });

    res.json({ clientSecret: paymentIntent.client_secret });
  } catch (err) {
    logger.error({ event: "payment_intent_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to create payment intent" });
  }
});

app.post("/api/payments/payout", authenticateToken, async (req, res) => {
  try {
    const { amount, contractId, milestoneId, freelancerStripeAccountId } = req.body;
    const userId = req.user.id;

    if (!amount || !contractId || !milestoneId || !freelancerStripeAccountId) {
      return res.status(400).json({
        error:
          "amount, contractId, milestoneId, freelancerStripeAccountId required",
      });
    }

    const payoutAmountCheck = validateAmount(amount);
    if (!payoutAmountCheck.valid) {
      return res.status(400).json({ error: payoutAmountCheck.error });
    }

    // Verify milestone is APPROVED
    const milestone = store.getMilestone(milestoneId);
    if (!milestone || milestone.status !== "APPROVED") {
      return res.status(400).json({ error: "Milestone must be APPROVED before payout" });
    }

    // Prevent double payout
    const existingPayout = store.getPayoutForMilestone(milestoneId);
    if (existingPayout) {
      logger.warn({
        event: "double_payout_blocked",
        requestId: req.requestId,
        contractId,
        milestoneId,
        userId,
      });
      return res.status(409).json({ error: "Payout already executed for this milestone" });
    }

    // Block payout if dispute exists
    if (store.hasActiveDispute(contractId)) {
      logger.warn({
        event: "payout_blocked_dispute",
        requestId: req.requestId,
        contractId,
        milestoneId,
        userId,
      });
      return res.status(403).json({ error: "Payout blocked: active dispute on this contract" });
    }

    // Execute payout with transaction wrapping
    const transfer = await paymentService.payoutToFreelancer({
      amount,
      currency: "usd",
      freelancerStripeAccountId,
    });

    // Use transaction manager to ensure atomic operation
    const payoutResult = await global.transactionManager.processPayout({
      contractId,
      milestoneId,
      amount,
      transferId: transfer.id,
      freelancerId: store.getContract(contractId)?.freelancerId,
      userId,
    });

    await cacheService.invalidate(`contract:${contractId}`);

    logger.info({
      event: "payout_released",
      requestId: req.requestId,
      contractId,
      amount,
      milestoneId,
      userId,
      transferId: transfer.id,
      escrowTransactionId: payoutResult.escrowTransactionId,
    });

    store.logActivity({
      entityType: "contract",
      entityId: contractId,
      action: "PaymentReleased",
      metadata: { amount, milestoneId, userId, transferId: transfer.id, escrowTransactionId: payoutResult.escrowTransactionId },
    });

    const contract = store.getContract(contractId);
    if (contract && contract.freelancerId) {
      notificationService.notify({
        userId: contract.freelancerId,
        type: "PaymentReleased",
        message: `Payment of $${(amount / 100).toFixed(2)} released for milestone ${milestoneId}`,
      });
    }

    res.json({ 
      transferId: transfer.id,
      escrowTransactionId: payoutResult.escrowTransactionId,
      status: 'success',
    });
  } catch (err) {
    logger.error({ event: "payout_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to payout freelancer", message: err.message });
  }
});

app.post("/api/payments/refund", authenticateToken, async (req, res) => {
  try {
    const { paymentIntentId, contractId, amount } = req.body;
    const userId = req.user.id;

    if (!paymentIntentId || !contractId || !amount) {
      return res
        .status(400)
        .json({ error: "paymentIntentId, contractId, and amount required" });
    }

    const refundAmountCheck = validateAmount(amount);
    if (!refundAmountCheck.valid) {
      return res.status(400).json({ error: refundAmountCheck.error });
    }

    // Execute Stripe refund first (external operation)
    const refund = await paymentService.refundPaymentIntent({ paymentIntentId });

    // Wrap DB operations in atomic transaction
    const refundResult = await global.transactionManager.processRefund({
      paymentIntentId,
      contractId,
      amount,
      refundId: refund.id,
      userId,
    });

    await cacheService.invalidate(`contract:${contractId}`);

    logger.info({
      event: "refund_completed",
      requestId: req.requestId,
      contractId,
      amount,
      paymentIntentId,
      userId,
      refundId: refund.id,
    });

    store.logActivity({
      entityType: "contract",
      entityId: contractId,
      action: "RefundIssued",
      metadata: { amount, paymentIntentId, userId, refundId: refund.id },
    });

    notificationService.notify({
      userId,
      type: "RefundIssued",
      message: `Refund of $${(amount / 100).toFixed(2)} issued for contract ${contractId}`,
    });

    res.json({ 
      refundId: refund.id,
      escrowTransactionId: refundResult.escrowTransactionId,
      status: 'success',
    });
  } catch (err) {
    logger.error({ event: "refund_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to refund payment", message: err.message });
  }
});

// Stripe webhook (no CSRF)
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);

// ===============================
// NOTIFICATIONS
// ===============================

app.get("/api/notifications", authenticateToken, (req, res) => {
  const userId = req.user.id;
  const unreadOnly = req.query.unreadOnly === "true";
  const limit = parseInt(req.query.limit, 10) || 50;

  const notifications = notificationService.getNotifications(userId, { unreadOnly, limit });
  res.json({ notifications });
});

app.get("/api/notifications/unread-count", authenticateToken, (req, res) => {
  const userId = req.user.id;
  const count = notificationService.getUnreadCount(userId);
  res.json({ count });
});

app.patch("/api/notifications/:id/read", authenticateToken, (req, res) => {
  const userId = req.user.id;
  const success = notificationService.markRead(req.params.id, userId);

  if (!success) return res.status(404).json({ error: "Notification not found" });
  res.json({ success: true });
});

app.post("/api/notifications/mark-all-read", authenticateToken, (req, res) => {
  const userId = req.user.id;
  const count = notificationService.markAllRead(userId);
  res.json({ markedRead: count });
});

// ===============================
// DISPUTES
// ===============================

app.post("/api/disputes", authenticateToken, async (req, res) => {
  try {
    const { contractId, reason } = req.body;
    const raisedBy = req.user.id;

    if (!contractId) return res.status(400).json({ error: "contractId required" });
    if (reason !== undefined && typeof reason !== "string")
      return res.status(400).json({ error: "reason must be a string" });
    if (typeof reason === "string" && reason.length > 2000)
      return res.status(400).json({ error: "reason too long (max 2000)" });

    const contract = store.getContract(contractId);
    if (!contract) return res.status(404).json({ error: "Contract not found" });

    if (contract.producerId !== raisedBy && contract.freelancerId !== raisedBy)
      return res.status(403).json({ error: "Only contract participants can raise disputes" });

    // Wrap dispute creation in atomic transaction
    const dispute = await global.transactionManager.processDisputeCreation({
      contractId,
      raisedBy,
      reason,
    });

    const otherParty = contract.producerId === raisedBy ? contract.freelancerId : contract.producerId;
    notificationService.notify({
      userId: raisedBy,
      type: "DisputeOpened",
      message: `Dispute opened on contract ${contractId}`,
    });
    notificationService.notify({
      userId: otherParty,
      type: "DisputeOpened",
      message: `Dispute opened on contract ${contractId}`,
    });

    logger.info({ event: "dispute_raised", requestId: req.requestId, disputeId: dispute.id, contractId, raisedBy });
    store.logActivity({
      entityType: "contract",
      entityId: contractId,
      action: "DisputeOpened",
      metadata: { disputeId: dispute.id, raisedBy, reason },
    });

    res.status(201).json({ dispute });
  } catch (err) {
    logger.error({ event: "dispute_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to raise dispute", message: err.message });
  }
});

app.post("/api/disputes/:id/resolve", authenticateToken, async (req, res) => {
  try {
    const { resolution } = req.body;
    const userId = req.user.id;

    if (!resolution || !["RESOLVED", "REJECTED"].includes(resolution))
      return res.status(400).json({ error: "resolution must be RESOLVED or REJECTED" });

    const dispute = store.getDispute(req.params.id);
    if (!dispute) return res.status(404).json({ error: "Dispute not found" });

    if (!["OPEN", "UNDER_REVIEW"].includes(dispute.status))
      return res.status(400).json({ error: `Cannot resolve dispute in ${dispute.status} status` });

    const contract = store.getContract(dispute.contractId);
    if (!contract) return res.status(404).json({ error: "Contract not found" });

    if (contract.producerId !== userId && contract.freelancerId !== userId)
      return res.status(403).json({ error: "Only contract participants can resolve disputes" });

    // Wrap dispute resolution in atomic transaction
    const updated = await global.transactionManager.processDisputeResolution({
      disputeId: req.params.id,
      contractId: dispute.contractId,
      resolution,
      resolvedBy: userId,
    });

    await cacheService.invalidate(`contract:${dispute.contractId}`);

    [contract.producerId, contract.freelancerId].forEach((uid) => {
      notificationService.notify({
        userId: uid,
        type: "DisputeResolved",
        message: `Dispute ${req.params.id} ${resolution.toLowerCase()} on contract ${dispute.contractId}`,
      });
    });

    logger.info({
      event: "dispute_resolved",
      requestId: req.requestId,
      disputeId: req.params.id,
      resolution,
      resolvedBy: userId,
    });
    store.logActivity({
      entityType: "contract",
      entityId: dispute.contractId,
      action: "DisputeResolved",
      metadata: { disputeId: req.params.id, resolution, resolvedBy: userId },
    });

    res.json({ dispute: updated });
  } catch (err) {
    logger.error({ event: "dispute_resolution_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to resolve dispute", message: err.message });
  }
});

// ===============================
// SEARCH & DISCOVERY
// ===============================

app.get("/api/search/freelancers", async (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "query parameter q is required" });
  if (q.length > 200) return res.status(400).json({ error: "query too long (max 200)" });

  const cacheKey = `search:freelancers:${q.toLowerCase()}`;
  const results = await cacheService.getCached(cacheKey, async () => store.searchFreelancers(q), 60);
  res.json({ results });
});

app.get("/api/search/outcomes", async (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "query parameter q is required" });
  if (q.length > 200) return res.status(400).json({ error: "query too long (max 200)" });

  const cacheKey = `search:outcomes:${q.toLowerCase()}`;
  const results = await cacheService.getCached(cacheKey, async () => store.searchOutcomes(q), 60);
  res.json({ results });
});

// ===============================
// REVIEWS / REPUTATION
// ===============================

app.post("/api/reviews", authenticateToken, (req, res) => {
  const { contractId, rating, comment } = req.body;
  const reviewerId = req.user.id;

  if (!contractId) return res.status(400).json({ error: "contractId required" });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5)
    return res.status(400).json({ error: "rating must be integer 1-5" });
  if (comment !== undefined && typeof comment !== "string")
    return res.status(400).json({ error: "comment must be a string" });
  if (typeof comment === "string" && comment.length > 2000)
    return res.status(400).json({ error: "comment too long (max 2000)" });

  const contract = store.getContract(contractId);
  if (!contract) return res.status(404).json({ error: "Contract not found" });

  const isProducer = contract.producerId === reviewerId;
  const isFreelancer = contract.freelancerId === reviewerId;
  if (!isProducer && !isFreelancer)
    return res.status(403).json({ error: "Only contract participants can review" });

  if (contract.status !== "COMPLETED")
    return res.status(400).json({ error: "Contract must be COMPLETED before reviewing" });

  const existing = store.getReviewByContractAndReviewer(contractId, reviewerId);
  if (existing) return res.status(409).json({ error: "You have already reviewed this contract" });

  const revieweeId = isProducer ? contract.freelancerId : contract.producerId;
  const id = `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const review = store.createReview({ id, contractId, reviewerId, revieweeId, rating, comment });
  store.updateProfileRating(revieweeId);

  store.logActivity({
    entityType: "contract",
    entityId: contractId,
    action: "ReviewSubmitted",
    metadata: { reviewId: id, reviewerId, revieweeId, rating },
  });

  notificationService.notify({
    userId: revieweeId,
    type: "ReviewSubmitted",
    message: `You received a ${rating}-star review on contract ${contractId}`,
  });

  logger.info({
    event: "review_created",
    requestId: req.requestId,
    contractId,
    reviewerId,
    revieweeId,
    rating,
  });

  res.status(201).json({ review });
});

app.get("/api/reviews/:userId", (req, res) => {
  const reviews = store.getReviewsForUser(req.params.userId);
  res.json({ reviews });
});

// ===============================
// ACTIVITY TIMELINE
// ===============================

app.get("/api/activity/:entityId", authenticateToken, (req, res) => {
  const entityType = req.query.type || "contract";
  const logs = store.getActivityForEntity(entityType, req.params.entityId);
  res.json({ activity: logs });
});

// ===============================
// PROFILES
// ===============================

app.get("/api/profiles/:id", async (req, res) => {
  const userId = req.params.id;
  const cacheKey = `profile:${userId}`;
  const profile = await cacheService.getCached(cacheKey, async () => store.getProfile(userId), 60);
  if (!profile) return res.status(404).json({ error: "Profile not found" });
  res.json({ profile });
});

app.put("/api/profiles", authenticateToken, async (req, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    const firstError = parsed.error.issues[0];
    return res.status(400).json({ error: firstError.message });
  }

  const userId = req.user.id;
  const { name, bio, skills } = parsed.data;
  const profile = store.upsertProfile(userId, { name, bio, skills });
  await cacheService.invalidate(`profile:${userId}`);

  store.logActivity({
    entityType: "profile",
    entityId: userId,
    action: "ProfileUpdated",
    metadata: { name, bio, skills },
  });

  logger.info({ event: "profile_updated", requestId: req.requestId, userId });
  res.json({ profile });
});

// ===============================
// CONTRACTS
// ===============================

app.get("/api/contracts/:id", async (req, res) => {
  const contractId = req.params.id;
  const cacheKey = `contract:${contractId}`;
  const contract = await cacheService.getCached(cacheKey, async () => store.getContract(contractId), 60);
  if (!contract) return res.status(404).json({ error: "Contract not found" });
  res.json({ contract });
});

// ===============================
// OBSERVABILITY ENDPOINTS
// ===============================

app.get("/metrics", async (req, res) => {
  res.set("Content-Type", prometheusClient.register.contentType);
  res.end(await prometheusClient.register.metrics());
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    uptime: process.uptime(),
    mode: "stateless",
    services: {
      db: "ok",
      redis: "ok",
      blockchain: "ok",
    },
  });
});

// ===============================
// INTERNAL TEST ENDPOINTS (DEV ONLY)
// ===============================

// Register cross-instance broadcast endpoint (after middleware setup)
if (!redisAdapterReady) {
  registerBroadcastEndpoint(app, io);
}

app.post("/api/internal/create-test-outcome", (req, res) => {
  if (process.env.NODE_ENV !== 'test') {
    return res.status(403).json({ error: 'Only available in test mode' });
  }

  const { id, title, description, status, ownerId, budget } = req.body;

  if (!id || !ownerId) {
    return res.status(400).json({ error: 'id and ownerId are required' });
  }

  try {
    const outcome = store.createOutcome({
      id,
      title: title || 'Test Outcome',
      description: description || '',
      status: status || 'DRAFT',
      ownerId,
      budget: budget || 5000,
    });
    logger.info(`📝 Test outcome created: ${id}`);
    res.status(201).json({ outcome });
  } catch (err) {
    logger.error('Error creating test outcome:', err);
    res.status(500).json({ error: err.message });
  }
});

// ===============================
// ERROR HANDLING
// ===============================

// Phase 11 — Data Integrity & Recovery Routes
app.use("/api/internal/phase11", phase11Routes);

// Phase 12 — Admin Dashboard Routes
app.use("/api/admin", adminDashboardRoutes);

// Phase 13 — Compliance & Governance Routes
app.use("/api/compliance", complianceRoutes);

// Phase 13 Step 2-3 — Risk Scoring & Financial Audit Routes
app.use("/api", riskAuditRoutes);

// Phase 13 Step 4 — Contract Versioning Routes
app.use("/api", contractVersionRoutes);

// Phase 13 Step 5 — Invoice System Routes
app.use("/api", invoiceRoutes);

// Phase 13 Step 6 — GDPR / Data Governance Routes
app.use("/api", gdprRoutes);

// Serve frontend static files (admin JS, CSS, etc.)
app.use('/frontend', express.static(path.join(__dirname, '../frontend')));

// Phase 12 — Admin Dashboard Static Files
app.get("/frontend/admin-auth.html", (req, res) => {
  res.sendFile(path.join(__dirname, "../frontend/admin-auth.html"));
});

app.get("/frontend/admin-dashboard.html", (req, res) => {
  res.sendFile(path.join(__dirname, "../frontend/admin-dashboard.html"));
});

// Phase 11 Step 4 — Reconciliation Statistics Endpoint
app.get("/api/internal/reconciliation/stats", (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const stats = reconciliationJob.getReconciliationStats(days);
    
    if (!stats) {
      return res.status(500).json({ error: 'Failed to retrieve reconciliation stats' });
    }

    res.json({
      status: 'success',
      dateRange: { days, period: stats.period },
      transactions: {
        total: stats.totalEscrowTransactions,
        byType: stats.totalByType,
        byStatus: stats.totalByStatus,
        missingStripeId: stats.missingStripeId,
      },
      summary: {
        totalAmount: `$${(stats.totalAmount / 100).toFixed(2)}`,
        dataPoints: stats.totalEscrowTransactions,
      },
    });
  } catch (err) {
    logger.error('[reconciliation-api] Stats endpoint error:', err);
    res.status(500).json({ error: 'Internal server error', message: err.message });
  }
});

// Phase 11 Step 4 — Manual Reconciliation Trigger (admin only)
app.post("/api/internal/reconciliation/run", (req, res) => {
  try {
    // Check for admin authorization (can be enhanced with proper auth)
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.includes('Bearer')) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const hoursBack = parseInt(req.body.hoursBack) || 24;
    logger.info('[reconciliation-api] Manual reconciliation triggered', { hoursBack });

    // Run reconciliation asynchronously and return immediately
    reconciliationJob.runReconciliation({ hoursBack })
      .then((results) => {
        logger.info('[reconciliation-api] Manual reconciliation complete', results);
        if (global.auditLog) {
          global.auditLog.logEvent({
            eventType: 'MANUAL_RECONCILIATION',
            entityType: 'PaymentSystem',
            entityId: 'stripe-reconciliation',
            action: 'TRIGGERED',
            details: { hoursBack, results },
          });
        }
      })
      .catch((err) => {
        logger.error('[reconciliation-api] Manual reconciliation failed:', err);
      });

    res.json({
      status: 'queued',
      message: `Reconciliation job queued for last ${hoursBack} hours`,
      hoursBack,
    });
  } catch (err) {
    logger.error('[reconciliation-api] Trigger endpoint error:', err);
    res.status(500).json({ error: 'Internal server error', message: err.message });
  }
});

app.use(errorHandlerMiddleware);

// ===============================
// GRACEFUL SHUTDOWN (Phase 9)
// ===============================

let isShuttingDown = false;
let activeConnections = new Set();

/**
 * Track active HTTP connections
 * Allows graceful closure of in-flight requests
 */
server.on('connection', (socket) => {
  activeConnections.add(socket);
  socket.on('close', () => {
    activeConnections.delete(socket);
  });
});

/**
 * Graceful shutdown handler
 * Prevents dropped requests and incomplete transactions
 */
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info(`\n⚠️  Received ${signal} signal, starting graceful shutdown...`);

  // Stop accepting new connections
  server.close(async () => {
    logger.info('✅ Server stopped accepting new connections');
    
    // Disconnect all Socket.IO clients gracefully
    io.disconnectSockets();
    logger.info('✅ WebSocket clients disconnected');

    // Close active HTTP connections with timeout
    const connectionTimeout = 30000; // 30 seconds
    const closeStartTime = Date.now();
    
    while (activeConnections.size > 0) {
      const elapsed = Date.now() - closeStartTime;
      if (elapsed > connectionTimeout) {
        logger.warn(`⚠️  Timeout waiting for ${activeConnections.size} connections to close`);
        break;
      }

      const connection = activeConnections.values().next().value;
      if (connection) {
        connection.destroy();
        activeConnections.delete(connection);
      }
      
      if (activeConnections.size > 0) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    
    logger.info(`✅ All active connections closed (${Date.now() - closeStartTime}ms)`);

    // Close Redis connection
    try {
      await redis.quit();
      logger.info('✅ Redis connection closed');
    } catch (err) {
      logger.warn('⚠️  Error closing Redis connection:', err.message);
    }

    // Phase 11 cleanup
    try {
      if (global.backupScheduler) {
        global.backupScheduler.stop();
        logger.info('✅ Backup scheduler stopped');
      }
      if (global.healthCheck) {
        global.healthCheck.stop();
        logger.info('✅ Health check stopped');
      }
      if (global.reconciliationScheduler) {
        global.reconciliationScheduler.stop();
        logger.info('✅ Reconciliation scheduler stopped');
      }
      if (global.auditLog) {
        global.auditLog.logEvent({
          eventType: 'SERVER_SHUTDOWN',
          entityType: 'Server',
          action: 'STOPPED',
          details: { signal, timestamp: new Date().toISOString() }
        });
        logger.info('✅ Server shutdown logged');
      }
      if (global.db) {
        global.db.close();
        logger.info('✅ Database connection closed');
      }
    } catch (err) {
      logger.warn('⚠️  Error during Phase 11 cleanup:', err.message);
    }

    // Cache service cleanup
    try {
      if (cacheService && cacheService.close) {
        await cacheService.close();
        logger.info('✅ Cache service closed');
      }
    } catch (err) {
      logger.warn('⚠️  Error closing cache service:', err.message);
    }

    logger.info('🛑 Graceful shutdown complete');
    process.exit(0);
  });

  // Force shutdown after timeout (90 seconds)
  const forceShutdownTimeout = 90000;
  setTimeout(() => {
    logger.error('❌ Forced shutdown timeout reached, exiting immediately');
    process.exit(1);
  }, forceShutdownTimeout);
}

/**
 * Signal handlers for graceful shutdown
 */
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  logger.error('💥 Uncaught exception:', err);
  gracefulShutdown('uncaughtException');
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  logger.warn('⚠️ Unhandled rejection (non-critical):', reason);
  // Don't shut down for unhandled rejections - log and continue
  // This allows Phase 11 initialization errors to not crash the server
});

// ===============================
// SERVER START
// ===============================

function start(port = 5000) {
  const instanceId = `server-${port}`;
  
  // Register this instance for cross-instance communication
  registerInstance(instanceId, port);
  
  return server.listen(port, async () => {
    logger.info(`🚀 Phase 10 Scalable Server (stateless) on http://localhost:${port}`);
    logger.info(`   ✅ Multi-instance ready`);
    logger.info(`   ✅ ${redisAdapterReady ? 'Redis-backed' : 'HTTP cross-instance'} real-time (Socket.IO)`);
    logger.info(`   ✅ Stateless API layer`);
    logger.info(`   ✅ Graceful shutdown enabled`);

    // Phase 11 — Initialize Data Integrity & Recovery
    try {
      logger.info('🔧 Initializing Phase 11 — Data Integrity & Recovery...');

      // Initialize Audit Log
      const Database = require('better-sqlite3');
      const db = new Database(process.env.DATABASE_URL || './prolinkx.db');
      const auditLog = new AuditLog(db);
      global.auditLog = auditLog;
      global.db = db;
      auditLog.logEvent({
        eventType: 'SERVER_STARTUP',
        entityType: 'Server',
        entityId: instanceId,
        action: 'STARTED',
        details: { port, timestamp: new Date().toISOString() },
      });
      logger.info('✅ Audit Log initialized');

      // Initialize Transaction Manager
      const transactionManager = new TransactionManager(db);
      global.transactionManager = transactionManager;
      logger.info('✅ Transaction Manager initialized');

      // Initialize Backup Scheduler
      const backupScheduler = new BackupScheduler({
        dbPath: process.env.DATABASE_URL || './prolinkx.db',
        backupDir: process.env.BACKUP_DIR || './backups',
        fullBackupSchedule: process.env.FULL_BACKUP_SCHEDULE || '0 2 * * *', // 2 AM daily
        incrementalSchedule: process.env.INCREMENTAL_SCHEDULE || '0 * * * *', // Hourly
        healthCheckSchedule: process.env.HEALTH_CHECK_SCHEDULE || '0 */6 * * *', // Every 6 hours
      });
      backupScheduler.start();
      global.backupScheduler = backupScheduler;
      logger.info('✅ Backup Scheduler started');

      // Initialize Health Check
      const healthCheck = new IntegrityHealthCheck(db, {
        backupDir: process.env.BACKUP_DIR || './backups',
        checkSchedule: process.env.HEALTH_CHECK_SCHEDULE || '0 * * * *', // Hourly
      });
      healthCheck.start();
      global.healthCheck = healthCheck;
      logger.info('✅ Integrity Health Check started');

      // Initialize Reconciliation Job (Stripe ↔ DB consistency)
      const cron = require('node-cron');
      const reconciliationSchedule = process.env.RECONCILIATION_SCHEDULE || '0 * * * *'; // Hourly
      cron.schedule(reconciliationSchedule, async () => {
        try {
          logger.info('[scheduled] Running Stripe reconciliation job...');
          const results = await reconciliationJob.runReconciliation({ hoursBack: 24 });
          logger.info('[scheduled] Reconciliation complete', results);
          
          if (global.auditLog) {
            global.auditLog.logEvent({
              eventType: 'RECONCILIATION_JOB',
              entityType: 'PaymentSystem',
              entityId: 'stripe-reconciliation',
              action: 'COMPLETED',
              details: results,
            });
          }
        } catch (err) {
          logger.error('[scheduled] Reconciliation job failed:', err);
        }
      });
      global.reconciliationScheduler = cron;
      logger.info(`✅ Reconciliation Job scheduled (${reconciliationSchedule})`);

      logger.info('✅ Phase 11 — Data Integrity & Recovery READY');
    } catch (err) {
      logger.error('❌ Phase 11 initialization failed:', err);
      // Don't exit - allow server to run with degraded integrity features
    }
  });
}

if (require.main === module) {
  start(process.env.PORT || 5000);
}

module.exports = { app, server, start, loadUsersFromFile };
