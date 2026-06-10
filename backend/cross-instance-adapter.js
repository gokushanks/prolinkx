/**
 * Cross-Instance Adapter
 * Enables Socket.IO broadcast across multiple server instances without Redis
 * Uses HTTP-based event forwarding for testing scenarios
 */

const axios = require('axios');
const logger = require('./utils/logger');

// Registry of known server instances
const instances = new Map();

/**
 * Register this server instance so others can reach it
 */
function registerInstance(instanceId, port) {
  instances.set(instanceId, {
    id: instanceId,
    port,
    url: `http://127.0.0.1:${port}`,
    lastHeartbeat: Date.now(),
  });
  logger.info(`✅ Registered instance ${instanceId} at port ${port}`);
}

/**
 * Create a fallback adapter for Socket.IO when Redis isn't available
 */
function createFallbackAdapter() {
  return {
    /**
     * Broadcast a message to a specific room
     */
    broadcast: async (io, room, event, payload) => {
      try {
        // Emit locally to this instance's room
        io.to(room).emit(event, payload);
        logger.info(`📡 Local broadcast to room ${room}: ${event}`);

        // Forward to other instances
        const promises = Array.from(instances.values()).map(instance => {
          return axios
            .post(`${instance.url}/api/internal/broadcast-event`, {
              room,
              event,
              payload,
            })
            .catch(err => {
              logger.warn(`Failed to forward broadcast to ${instance.id}: ${err.message}`);
            });
        });

        await Promise.allSettled(promises);
      } catch (err) {
        logger.error('Error in cross-instance broadcast:', err);
      }
    },

    /**
     * Initialize the adapter for a specific IO instance
     */
    init: (io, config = {}) => {
      // Store reference to IO
      config.io = io;

      // Add custom broadcast method to IO
      const originalEmit = io.to.bind(io);
      io.to = function (room) {
        const roomEmitter = originalEmit(room);
        const originalEmit2 = roomEmitter.emit.bind(roomEmitter);

        roomEmitter.emit = function (event, ...args) {
          // Also forward to other instances
          if (config.isMultiNode) {
            forwardToOtherInstances(room, event, args[0]).catch(() => {});
          }
          return originalEmit2(event, ...args);
        };

        return roomEmitter;
      };

      logger.info('✅ Fallback cross-instance adapter initialized');
    },
  };
}

/**
 * Forward broadcast to other instances
 */
async function forwardToOtherInstances(room, event, payload) {
  const promises = Array.from(instances.values()).map(instance => {
    return axios
      .post(`${instance.url}/api/internal/broadcast-event`, {
        room,
        event,
        payload,
      }, {
        timeout: 2000,
      })
      .catch(() => {
        // Silently fail if instance is down
      });
  });

  return Promise.allSettled(promises);
}

/**
 * Register HTTP endpoint for receiving broadcasts from other instances
 */
function registerBroadcastEndpoint(app, io) {
  app.post('/api/internal/broadcast-event', (req, res) => {
    const { room, event, payload } = req.body;

    if (!room || !event) {
      return res.status(400).json({ error: 'Missing room or event' });
    }

    try {
      // Emit to all clients in the room on this instance
      io.to(room).emit(event, payload);
      logger.info(`📡 Received cross-instance broadcast for room ${room}: ${event}`);
      res.json({ ok: true });
    } catch (err) {
      logger.error('Error processing broadcast:', err);
      res.status(500).json({ error: err.message });
    }
  });
}

/**
 * Detect if we're in multi-node mode (multiple instances on different ports)
 */
function isMultiNodeMode() {
  return instances.size > 1 || process.env.MULTI_INSTANCE === 'true';
}

module.exports = {
  registerInstance,
  createFallbackAdapter,
  registerBroadcastEndpoint,
  isMultiNodeMode,
  getInstances: () => Array.from(instances.values()),
};
