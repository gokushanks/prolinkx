/**
 * Phase 11 Step 6 — Server Integration Example
 * 
 * Shows how to integrate the retry mechanism into server.js
 * Copy-paste relevant sections into your server.js
 */

// ============================================================================
// STEP 1: Add imports at the top of server.js
// ============================================================================

const queueIntegration = require('./queue/queue-integration');
const queueMonitoring = require('./api/admin/queue-monitoring');

// ============================================================================
// STEP 2: Initialize retry system during server startup
// ============================================================================

async function initializeRetrySystem() {
  try {
    logger.info('[server] Initializing retry system...');
    
    // Initialize BullMQ queues
    await queueIntegration.initializeRetrySystem();
    
    // Set up global handlers for automatic retries
    queueIntegration.setupGlobalHandlers();
    
    logger.info('[server] ✓ Retry system initialized successfully');
    
    // Get initial queue status
    const stats = await queueIntegration.getQueueStatus();
    logger.info('[server] Queue stats:', stats);
    
  } catch (err) {
    logger.error('[server] ⚠️  Failed to initialize retry system:', err);
    logger.warn('[server] Continuing without retry capability - some resilience features will be unavailable');
    // Note: Server continues, but without automatic retry capability
  }
}

// ============================================================================
// STEP 3: Register admin monitoring routes
// ============================================================================

function registerAdminRoutes(app) {
  // Register queue monitoring endpoints
  app.use('/api/admin', queueMonitoring);
  
  logger.info('[server] Queue monitoring endpoints registered');
  
  // Available endpoints:
  // GET  /api/admin/queue-status
  // GET  /api/admin/queue-jobs/:queueName
  // GET  /api/admin/queue-job/:jobId
  // POST /api/admin/queue-job/:jobId/retry
  // DELETE /api/admin/queue-job/:jobId
  // POST /api/admin/queue-drain/:queueName
}

// ============================================================================
// STEP 4: Graceful shutdown
// ============================================================================

async function shutdown(signal) {
  logger.info(`[server] Received ${signal}, shutting down gracefully...`);
  
  try {
    // Close HTTP server
    if (httpServer) {
      httpServer.close(() => {
        logger.info('[server] HTTP server closed');
      });
    }
    
    // Close retry system
    await queueIntegration.shutdownRetrySystem();
    
    // Close other connections
    // await database.close();
    // await cache.close();
    
    logger.info('[server] Graceful shutdown complete');
    process.exit(0);
    
  } catch (err) {
    logger.error('[server] Error during shutdown:', err);
    process.exit(1);
  }
}

// ============================================================================
// STEP 5: Main server startup function
// ============================================================================

async function startServer() {
  try {
    // 1. Initialize database
    // await initializeDatabase();
    
    // 2. Initialize cache/Redis
    // await initializeRedis();
    
    // 3. Initialize retry system (IMPORTANT)
    await initializeRetrySystem();
    
    // 4. Create Express app
    const app = express();
    
    // 5. Middleware
    app.use(express.json());
    app.use(cors());
    // ... other middleware
    
    // 6. Routes
    app.use('/api/contracts', contractRoutes);
    // ... other routes
    
    // 7. Admin routes (including queue monitoring)
    registerAdminRoutes(app);
    
    // 8. Start HTTP server
    const PORT = process.env.PORT || 5000;
    const httpServer = app.listen(PORT, () => {
      logger.info(`[server] ✓ Server running on port ${PORT}`);
      logger.info(`[server] ✓ Queue monitoring available at http://localhost:${PORT}/api/admin/queue-status`);
    });
    
    // 9. Handle shutdown signals
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    
    // 10. Global error handlers
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('[server] Unhandled Rejection at:', promise, 'reason:', reason);
    });
    
    process.on('uncaughtException', (err) => {
      logger.error('[server] Uncaught Exception:', err);
      process.exit(1);
    });
    
  } catch (err) {
    logger.error('[server] Fatal error during startup:', err);
    process.exit(1);
  }
}

// ============================================================================
// STEP 6: Health check endpoint (optional but recommended)
// ============================================================================

function setupHealthEndpoint(app) {
  app.get('/health', async (req, res) => {
    try {
      const queueStats = await queueIntegration.getQueueStatus();
      
      const totalFailed = Object.values(queueStats)
        .reduce((sum, q) => sum + q.failed, 0);
      
      const health = {
        status: totalFailed > 20 ? 'degraded' : 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        queues: queueStats,
        totalFailedJobs: totalFailed,
      };
      
      const statusCode = health.status === 'healthy' ? 200 : 503;
      res.status(statusCode).json(health);
      
    } catch (err) {
      logger.error('[server] Health check error:', err);
      res.status(503).json({
        status: 'unhealthy',
        error: err.message,
      });
    }
  });
  
  logger.info('[server] Health endpoint registered at GET /health');
}

// ============================================================================
// STEP 7: Monitoring interval (optional but recommended)
// ============================================================================

function startQueueMonitoring() {
  const MONITOR_INTERVAL = 60000; // Check every 60 seconds
  
  setInterval(async () => {
    try {
      const stats = await queueIntegration.getQueueStatus();
      
      const totalFailed = Object.values(stats)
        .reduce((sum, q) => sum + q.failed, 0);
      
      const totalWaiting = Object.values(stats)
        .reduce((sum, q) => sum + q.waiting, 0);
      
      const totalActive = Object.values(stats)
        .reduce((sum, q) => sum + q.active, 0);
      
      // Log metrics
      logger.info('[server] Queue metrics:', {
        active: totalActive,
        waiting: totalWaiting,
        failed: totalFailed,
        stats,
      });
      
      // Alert on high failure count
      if (totalFailed > 20) {
        logger.error('[server] ⚠️  HIGH FAILED QUEUE COUNT:', totalFailed);
        // TODO: Send alert notification to ops team
      }
      
      // Alert on high waiting count
      if (totalWaiting > 100) {
        logger.warn('[server] ⚠️  HIGH WAITING QUEUE COUNT:', totalWaiting);
        // TODO: Consider scaling investigation
      }
      
    } catch (err) {
      logger.error('[server] Error during queue monitoring:', err);
    }
  }, MONITOR_INTERVAL);
  
  logger.info('[server] Queue monitoring started (interval: 60s)');
}

// ============================================================================
// STEP 8: Example usage in your request handlers
// ============================================================================

// When handling webhook events:
app.post('/api/webhooks/events', async (req, res) => {
  try {
    const { eventType, payload } = req.body;
    
    // Process webhook
    // If it fails, it will automatically be queued for retry
    // (thanks to setupGlobalHandlers)
    
    res.json({ success: true });
    
  } catch (err) {
    logger.error('Webhook processing failed:', err);
    // Error is automatically queued for retry
    res.status(500).json({ error: err.message });
  }
});

// When processing payouts:
app.post('/api/contracts/:contractId/payout', async (req, res) => {
  try {
    const { contractId } = req.params;
    
    // Process payout
    // If it fails, it will automatically be queued for retry
    const result = await paymentService.payoutToFreelancer({
      contractId,
      milestoneId: req.body.milestoneId,
      amount: req.body.amount,
      freelancerStripeAccountId: req.body.freelancerStripeAccountId,
    });
    
    res.json({ success: true, transferId: result.id });
    
  } catch (err) {
    logger.error('Payout failed:', err);
    // Error is automatically queued for retry
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// STEP 9: Complete Example - Full Server Startup
// ============================================================================

/*
// In your main server.js file, your startup might look like:

const express = require('express');
const cors = require('cors');
const logger = require('./utils/logger');
const queueIntegration = require('./queue/queue-integration');
const queueMonitoring = require('./api/admin/queue-monitoring');

async function start() {
  try {
    // Initialize retry system FIRST
    logger.info('Initializing retry system...');
    await queueIntegration.initializeRetrySystem();
    queueIntegration.setupGlobalHandlers();
    logger.info('✓ Retry system ready');
    
    // Create app
    const app = express();
    app.use(express.json());
    app.use(cors());
    
    // Register admin routes (includes queue monitoring)
    app.use('/api/admin', queueMonitoring);
    
    // Health check
    app.get('/health', async (req, res) => {
      const stats = await queueIntegration.getQueueStatus();
      res.json({ status: 'ok', queues: stats });
    });
    
    // Your routes
    app.use('/api/contracts', contractRoutes);
    // ... other routes
    
    // Start server
    const server = app.listen(5000, () => {
      logger.info('✓ Server running on :5000');
    });
    
    // Graceful shutdown
    const shutdown = async () => {
      logger.info('Shutting down...');
      server.close();
      await queueIntegration.shutdownRetrySystem();
      process.exit(0);
    };
    
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    
  } catch (err) {
    logger.error('Failed to start:', err);
    process.exit(1);
  }
}

start();
*/

// ============================================================================
// EXPORTS
// ============================================================================

module.exports = {
  startServer,
  initializeRetrySystem,
  registerAdminRoutes,
  setupHealthEndpoint,
  startQueueMonitoring,
  shutdown,
};

/**
 * ============================================================================
 * QUICK START CHECKLIST
 * ============================================================================
 * 
 * [ ] 1. Install dependencies
 *        npm install bullmq redis
 * 
 * [ ] 2. Update .env with Redis config
 *        REDIS_HOST=localhost
 *        REDIS_PORT=6379
 * 
 * [ ] 3. Copy files to backend
 *        - backend/queue/retry-queue.js
 *        - backend/queue/queue-integration.js
 *        - backend/api/admin/queue-monitoring.js
 * 
 * [ ] 4. Update server.js initialization (see STEP 2)
 *        await queueIntegration.initializeRetrySystem();
 *        queueIntegration.setupGlobalHandlers();
 * 
 * [ ] 5. Register admin routes (see STEP 3)
 *        app.use('/api/admin', queueMonitoring);
 * 
 * [ ] 6. Add shutdown handler (see STEP 4)
 *        await queueIntegration.shutdownRetrySystem();
 * 
 * [ ] 7. Test manually
 *        curl http://localhost:5000/api/admin/queue-status
 * 
 * [ ] 8. Monitor in production
 *        - Watch /api/admin/queue-status regularly
 *        - Set up alerts for high failed counts
 * 
 * ============================================================================
 */
