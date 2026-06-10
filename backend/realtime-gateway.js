const jwt = require("jsonwebtoken");
const JWT_SECRET = process.env.JWT_SECRET;
// Socket authentication middleware
function registerSocketAuth(io) {
  io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) {
      return next(new Error("Unauthorized: No token provided"));
    }
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      socket.user = decoded;
      next();
    } catch {
      next(new Error("Unauthorized: Invalid token"));
    }
  });
}
// ========================================
// ProlinkX – Real-time Authority Gateway
// Backend WebSocket lifecycle enforcement
// ========================================

const { getOutcome, recordStatusChange } = require("./store.js");
const { isValidTransition } = require("./lifecycle.js");
const notificationService = require("./notifications/notification-service");
const logger = require("./utils/logger");

/**
 * Register real-time socket handlers
 * This is the SINGLE authority for lifecycle transitions
 */
function registerRealtimeGateway(io, config = {}) {
  registerSocketAuth(io);
  // Attach io to notification service for real-time push
  notificationService.attachIO(io);
  
  // Store config for cross-instance communication
  io.redisAdapterReady = config.redisAdapterReady || false;

  io.on("connection", (socket) => {
    logger.info("🔌 Socket connected:", socket.id, "handshake:", socket.handshake ? socket.handshake.auth : null);

    // Join user-specific room for receiving notifications
    if (socket.user && socket.user.id) {
      socket.join(socket.user.id);
      logger.info(`📌 Socket ${socket.id} joined user room ${socket.user.id}`);
    }

    // ------------------------------------
    // Join outcome-specific room
    // ------------------------------------
    socket.on("join_outcome", ({ outcomeId }) => {
      if (!outcomeId) return;
      logger.info(`🔐 [socket ${socket.id}] join_outcome -> ${outcomeId}`);
      socket.join(outcomeId);
      logger.info(`📌 Socket ${socket.id} joined outcome ${outcomeId}`);
      // Acknowledge join to client so they know the room join completed
      try {
        socket.emit('joined_outcome', { outcomeId });
        logger.info(`↩️ Sent joined_outcome ack to ${socket.id} for ${outcomeId}`);
      } catch (err) {
        logger.warn('Failed to emit joined_outcome ack', err);
      }
    });

    // ------------------------------------
    // Request lifecycle transition (ASK)
    // ------------------------------------
    socket.on("request_status_change", ({ outcomeId, nextStatus, userId }) => {
      logger.info(`🔔 [socket ${socket.id}] request_status_change -> outcome=${outcomeId} nextStatus=${nextStatus} userId=${userId}`);
      const outcome = getOutcome(outcomeId);

      // ❌ Outcome must exist
      if (!outcome) {
        socket.emit("status_change_rejected", {
          reason: "Outcome not found",
        });
        return;
      }

      // Resolve actor identity: prefer authenticated socket user
      const actorId = (socket.user && socket.user.id) || userId;

      // ❌ Ownership enforcement (use actorId)
      if (outcome.ownerId !== actorId) {
        socket.emit("status_change_rejected", {
          reason: "You are not authorized to change this outcome",
        });
        return;
      }

      // ❌ Lifecycle rule enforcement
      if (!isValidTransition(outcome.status, nextStatus)) {
        socket.emit("status_change_rejected", {
          reason: `Invalid transition from ${outcome.status} → ${nextStatus}`,
        });
        return;
      }

      // ✅ Persist authoritative change + audit
      const updated = recordStatusChange(
        outcomeId,
        nextStatus,
        `Approved by backend (${actorId})`
      );

      logger.info(`✅ Outcome ${outcomeId} transitioned: ${outcome.status} → ${nextStatus}`);

      logger.info(`📣 Broadcasting status_updated to room ${outcomeId} -> ${updated.status}`);

      // ✅ Broadcast truth to all listeners
      io.to(outcomeId).emit("status_updated", {
        outcomeId,
        status: updated.status,
      });
      
      // If Redis adapter isn't ready, also forward to other instances via HTTP
      if (!io.redisAdapterReady) {
        try {
          const axios = require('axios');
          const { getInstances } = require('./cross-instance-adapter');
          const instances = getInstances();
          
          // Forward to other instances asynchronously
          instances.forEach(instance => {
            axios.post(`${instance.url}/api/internal/broadcast-event`, {
              room: outcomeId,
              event: 'status_updated',
              payload: { outcomeId, status: updated.status },
            }).catch(() => {
              // Silently fail if instance is down
            });
          });
        } catch (err) {
          logger.warn('Error forwarding cross-instance broadcast:', err.message);
        }
      }
      
      logger.info(`📣 Broadcast complete for ${outcomeId}`);

      // Trigger notifications for relevant lifecycle events
      if (nextStatus === "CONTRACT_CREATED" && outcome.hiredFreelancerId) {
        notificationService.notify({
          userId: outcome.hiredFreelancerId,
          type: "ContractCreated",
          message: `A contract has been created for "${outcome.title || outcomeId}"`,
        });
      }
      if (nextStatus === "DISPUTED") {
        // Notify both parties
        if (outcome.hiredFreelancerId) {
          notificationService.notify({
            userId: outcome.hiredFreelancerId,
            type: "DisputeOpened",
            message: `A dispute has been opened on "${outcome.title || outcomeId}"`,
          });
        }
        notificationService.notify({
          userId: outcome.ownerId,
          type: "DisputeOpened",
          message: `A dispute has been opened on "${outcome.title || outcomeId}"`,
        });
      }
    });

    // ------------------------------------
    // Hire initiation (producer-only)
    // Enforce role-based authority for hiring
    // ------------------------------------
    socket.on("hire_initiated", ({ outcomeId }) => {
      logger.info(`🔔 [socket ${socket.id}] hire_initiated -> outcome=${outcomeId}`);

      try {
        const outcome = getOutcome(outcomeId);
        if (!outcome) {
          socket.emit("status_change_rejected", { reason: "Outcome not found" });
          return;
        }

        // Role must be producer
        if (!socket.user || socket.user.role !== "producer") {
          socket.emit("status_change_rejected", { reason: "Only producers can initiate hiring" });
          return;
        }

        // Actor identity (prefer authenticated socket user)
        const actorId = (socket.user && (socket.user.id || socket.user.email));

        // Owner enforcement when available
        if (outcome.ownerId && actorId && outcome.ownerId !== actorId) {
          socket.emit("status_change_rejected", { reason: "You are not authorized to change this outcome" });
          return;
        }

        const desiredNext = "HIRING_ACTIVE";
        if (!isValidTransition(outcome.status, desiredNext)) {
          socket.emit("status_change_rejected", { reason: `Invalid transition from ${outcome.status} → ${desiredNext}` });
          return;
        }

        const updated = recordStatusChange(outcomeId, desiredNext, `Hiring initiated by backend (${actorId})`);

        io.to(outcomeId).emit("status_updated", { outcomeId, status: updated.status });
        
        // If Redis adapter isn't ready, also forward to other instances via HTTP
        if (!io.redisAdapterReady) {
          try {
            const axios = require('axios');
            const { getInstances } = require('./cross-instance-adapter');
            const instances = getInstances();
            
            instances.forEach(instance => {
              axios.post(`${instance.url}/api/internal/broadcast-event`, {
                room: outcomeId,
                event: 'status_updated',
                payload: { outcomeId, status: updated.status },
              }).catch(() => {
                // Silently fail if instance is down
              });
            });
          } catch (err) {
            logger.warn('Error forwarding cross-instance broadcast:', err.message);
          }
        }
        
        logger.info(`📢 hire_initiated processed for ${outcomeId} -> ${updated.status}`);
      } catch (err) {
        logger.error('Error handling hire_initiated', err);
        socket.emit('status_change_rejected', { reason: 'Internal error' });
      }
    });

    socket.on("disconnect", () => {
      logger.info("❌ Socket disconnected:", socket.id);
    });
  });
}

module.exports = {
  registerRealtimeGateway,
};
