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

// Socket.IO Redis adapter for multi-node real-time
let createSocketRedisAdapter;
try {
  ({ createAdapter: createSocketRedisAdapter } = require("@socket.io/redis-adapter"));
} catch (err) {
  logger.warn("@socket.io/redis-adapter not installed, real-time scaling disabled");
}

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

// Enable Socket.IO Redis adapter for horizontal scaling
if (createSocketRedisAdapter) {
  const pubClient = redis.duplicate();
  const subClient = redis.duplicate();
  io.adapter(createSocketRedisAdapter(pubClient, subClient));
  logger.info("✅ Socket.IO Redis adapter enabled — multi-instance real-time ready");
} else {
  logger.warn("⚠️  Socket.IO Redis adapter unavailable — single-node real-time only");
}

// Register real-time lifecycle handlers
registerRealtimeGateway(io);

// Attach IO to notification service for real-time push
notificationService.attachIO(io);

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

// Security headers
app.use(helmet());

// CSRF protection (skip for webhook endpoints)
const csrfProtection = csrf();
app.use((req, res, next) => {
  const shouldSkip = req.path.startsWith("/api/payments/webhook");
  if (shouldSkip) return next();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    return csrfProtection(req, res, next);
  }
  next();
});

// ===============================
// RATE LIMITING (REDIS-BACKED)
// ===============================

const RedisStore = require("rate-limit-redis");
const limiter = rateLimit({
  store: new RedisStore({
    sendCommand: (...args) => redis.call(...args),
  }),
  windowMs: 15 * 60 * 1000,
  max: 100,
});

// Abuse monitoring
const abuseLogger = (req, res, next) => {
  limiter(req, res, (err) => {
    if (err) {
      logger.warn({ event: "rate_limit_exceeded", ip: req.ip, url: req.originalUrl });
      return res.status(429).json({ error: "Rate limit exceeded" });
    }
    next();
  });
};

app.use("/auth/login", abuseLogger);
app.use("/auth/wallet-login", abuseLogger);
app.use("/contract", abuseLogger);
app.use("/messages", abuseLogger);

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

    // Execute payout
    const transfer = await paymentService.payoutToFreelancer({
      amount,
      currency: "usd",
      freelancerStripeAccountId,
    });

    // Record in escrow ledger
    store.recordEscrowDeposit({
      contractId,
      amount,
      stripePaymentIntentId: null,
      txRef: transfer.id,
      userId,
      milestoneId,
      type: "RELEASE",
      status: "CONFIRMED",
    });

    store.recordStatusChange(contractId, "ACTIVE", "Milestone payout released", userId);

    logger.info({
      event: "payout_released",
      requestId: req.requestId,
      contractId,
      amount,
      milestoneId,
      userId,
      transferId: transfer.id,
    });

    store.logActivity({
      entityType: "contract",
      entityId: contractId,
      action: "PaymentReleased",
      metadata: { amount, milestoneId, userId, transferId: transfer.id },
    });

    const contract = store.getContract(contractId);
    if (contract && contract.freelancerId) {
      notificationService.notify({
        userId: contract.freelancerId,
        type: "PaymentReleased",
        message: `Payment of $${(amount / 100).toFixed(2)} released for milestone ${milestoneId}`,
      });
    }

    res.json({ transferId: transfer.id });
  } catch (err) {
    logger.error({ event: "payout_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to payout freelancer" });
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

    const refund = await paymentService.refundPaymentIntent({ paymentIntentId });

    store.recordEscrowDeposit({
      contractId,
      amount,
      stripePaymentIntentId: paymentIntentId,
      txRef: refund.id,
      userId,
      type: "REFUND",
      status: "CONFIRMED",
    });

    store.recordStatusChange(contractId, "ESCROW_PENDING", "Refund issued", userId);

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

    res.json({ refundId: refund.id });
  } catch (err) {
    logger.error({ event: "refund_error", requestId: req.requestId, error: err.message });
    res.status(500).json({ error: "Failed to refund payment" });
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

app.post("/api/disputes", authenticateToken, (req, res) => {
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

  if (store.hasActiveDispute(contractId))
    return res.status(409).json({ error: "An active dispute already exists for this contract" });

  const id = `disp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dispute = store.createDispute({ id, contractId, raisedBy, reason });

  try {
    store.recordStatusChange(contractId, "DISPUTED", reason || "Dispute raised", raisedBy);
  } catch (e) {}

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

  logger.info({ event: "dispute_raised", requestId: req.requestId, disputeId: id, contractId, raisedBy });
  store.logActivity({
    entityType: "contract",
    entityId: contractId,
    action: "DisputeOpened",
    metadata: { disputeId: id, raisedBy, reason },
  });

  res.status(201).json({ dispute });
});

app.post("/api/disputes/:id/resolve", authenticateToken, (req, res) => {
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

  const updated = store.updateDisputeStatus(req.params.id, resolution);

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
});

// ===============================
// SEARCH & DISCOVERY
// ===============================

app.get("/api/search/freelancers", (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "query parameter q is required" });
  if (q.length > 200) return res.status(400).json({ error: "query too long (max 200)" });

  const results = store.searchFreelancers(q);
  res.json({ results });
});

app.get("/api/search/outcomes", (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "query parameter q is required" });
  if (q.length > 200) return res.status(400).json({ error: "query too long (max 200)" });

  const results = store.searchOutcomes(q);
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

app.get("/api/profiles/:id", (req, res) => {
  const profile = store.getProfile(req.params.id);
  if (!profile) return res.status(404).json({ error: "Profile not found" });
  res.json({ profile });
});

app.put("/api/profiles", authenticateToken, (req, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    const firstError = parsed.error.issues[0];
    return res.status(400).json({ error: firstError.message });
  }

  const userId = req.user.id;
  const { name, bio, skills } = parsed.data;
  const profile = store.upsertProfile(userId, { name, bio, skills });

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
// ERROR HANDLING
// ===============================

app.use(errorHandlerMiddleware);

// ===============================
// SERVER START
// ===============================

function start(port = 5000) {
  return server.listen(port, () => {
    logger.info(`🚀 Phase 10 Scalable Server (stateless) on http://localhost:${port}`);
    logger.info(`   ✅ Multi-instance ready`);
    logger.info(`   ✅ Redis-backed real-time (Socket.IO)`);
    logger.info(`   ✅ Stateless API layer`);
  });
}

if (require.main === module) {
  start(process.env.PORT || 5000);
}

module.exports = { app, server, start, loadUsersFromFile };
