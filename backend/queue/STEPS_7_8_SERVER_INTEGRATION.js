/**
 * Phase 11 Step 7 & 8 — Server Integration (Dead Letter Queue + Reconciliation Status)
 * 
 * Integration examples for:
 * - Dead Letter Queue (Step 7)
 * - Consistency Check Endpoint (Step 8)
 */

// ============================================================================
// STEP 1: Add imports to server.js
// ============================================================================

const deadLetterQueueAdmin = require('./api/admin/dead-letter-queue');
const reconciliationStatus = require('./api/system/reconciliation-status');

// ============================================================================
// STEP 2: Register new admin routes
// ============================================================================

function registerAdminRoutesStep7and8(app) {
  // Dead Letter Queue management endpoints
  app.use('/api/admin', deadLetterQueueAdmin);
  
  logger.info('[server] Dead Letter Queue endpoints registered');
  
  // Available DLQ endpoints:
  // GET  /api/admin/dead-letter-queue/stats
  // GET  /api/admin/dead-letter-queue/jobs
  // GET  /api/admin/dead-letter-queue/job/:jobId
  // POST /api/admin/dead-letter-queue/job/:jobId/resolve
  // POST /api/admin/dead-letter-queue/job/:jobId/retry
  // GET  /api/admin/dead-letter-queue/export
  // POST /api/admin/dead-letter-queue/clean
  // POST /api/admin/dead-letter-queue/bulk-resolve
}

// ============================================================================
// STEP 3: Register reconciliation status endpoints
// ============================================================================

function registerReconciliationEndpoints(app) {
  // System reconciliation status endpoints
  app.use('/api/system', reconciliationStatus);
  
  logger.info('[server] Reconciliation status endpoints registered');
  
  // Available reconciliation endpoints:
  // GET /api/system/reconciliation-status              (all systems)
  // GET /api/system/reconciliation-status/stripe       (stripe only)
  // GET /api/system/reconciliation-status/blockchain   (blockchain only)
  // GET /api/system/reconciliation-status/ledger       (ledger only)
}

// ============================================================================
// STEP 4: Update main server startup
// ============================================================================

async function startServerWithSteps7and8() {
  try {
    // 1. Initialize retry system (Step 6)
    await queueIntegration.initializeRetrySystem();
    queueIntegration.setupGlobalHandlers();
    logger.info('[server] ✓ Retry system initialized');
    
    // 2. Create Express app
    const app = express();
    app.use(express.json());
    
    // 3. Register all admin routes (including DLQ management)
    registerAdminRoutesStep7and8(app);
    
    // 4. Register reconciliation endpoints
    registerReconciliationEndpoints(app);
    
    // 5. Other routes...
    app.use('/api/contracts', contractRoutes);
    
    // 6. Start server
    const server = app.listen(5000);
    logger.info('[server] ✓ Server running on :5000');
    
  } catch (err) {
    logger.error('[server] Failed to start:', err);
    process.exit(1);
  }
}

// ============================================================================
// STEP 5: Database schema for dead_failures table
// ============================================================================

/**
 * SQL schema for storing failed jobs (dead letter queue)
 * 
 * Execute on database:
 */

const FAILED_JOBS_SCHEMA = `
CREATE TABLE IF NOT EXISTS failed_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id VARCHAR(255) NOT NULL UNIQUE,
  queue_name VARCHAR(50) NOT NULL,
  attempts INT NOT NULL,
  max_attempts INT NOT NULL,
  failed_at TIMESTAMP NOT NULL,
  error TEXT,
  stack_trace TEXT,
  job_data JSONB,
  status VARCHAR(50) NOT NULL DEFAULT 'PENDING_REVIEW',
  resolved_at TIMESTAMP,
  resolution VARCHAR(50),
  resolution_notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_failed_jobs_status ON failed_jobs(status);
CREATE INDEX idx_failed_jobs_queue_name ON failed_jobs(queue_name);
CREATE INDEX idx_failed_jobs_failed_at ON failed_jobs(failed_at);
CREATE INDEX idx_failed_jobs_created_at ON failed_jobs(created_at);
`;

// ============================================================================
// STEP 6: API Usage Examples
// ============================================================================

/**
 * DEAD LETTER QUEUE EXAMPLES
 */

// Get DLQ statistics
`
GET /api/admin/dead-letter-queue/stats
Response:
{
  "success": true,
  "stats": {
    "total": 42,
    "pending": 8,
    "resolved": 34,
    "byQueue": {
      "webhooks": 2,
      "payouts": 4,
      "dbWrites": 2,
      "blockchainVerification": 0
    },
    "byResolution": {
      "MANUAL_RETRY": 10,
      "REFUND": 15,
      "INVESTIGATED": 9,
      "CANCEL": 0
    },
    "averageTimeToResolution": 3600000
  }
}
`

// View pending failed jobs
`
GET /api/admin/dead-letter-queue/jobs?status=PENDING_REVIEW&limit=20
Response:
{
  "success": true,
  "status": "PENDING_REVIEW",
  "count": 8,
  "jobs": [
    {
      "jobId": "job-123",
      "queueName": "payouts",
      "status": "PENDING_REVIEW",
      "attempts": 3,
      "maxAttempts": 3,
      "failedAt": "2024-01-15T10:30:00Z",
      "error": "Stripe API timeout",
      "jobData": { "contractId": "contract-456", "amount": 1000 }
    }
  ]
}
`

// Get single failed job
`
GET /api/admin/dead-letter-queue/job/job-123
Response:
{
  "success": true,
  "job": {
    "jobId": "job-123",
    "queueName": "payouts",
    "status": "PENDING_REVIEW",
    "attempts": 3,
    "error": "Stripe API timeout",
    "stack": "Error: ECONNREFUSED at ...",
    "jobData": { "contractId": "contract-456", "amount": 1000, ... }
  }
}
`

// Resolve a failed job - Manual Retry
`
POST /api/admin/dead-letter-queue/job/job-123/resolve
Body:
{
  "resolution": "MANUAL_RETRY",
  "notes": "Stripe API is now stable, retrying payment"
}
Response:
{
  "success": true,
  "message": "Failed job resolved",
  "job": {
    "jobId": "job-123",
    "status": "RESOLVED",
    "resolution": "MANUAL_RETRY",
    "resolvedAt": "2024-01-15T11:00:00Z"
  }
}
`

// Resolve a failed job - Refund
`
POST /api/admin/dead-letter-queue/job/job-123/resolve
Body:
{
  "resolution": "REFUND",
  "notes": "Customer requested refund due to failed payment"
}
Response:
{
  "success": true,
  "message": "Failed job resolved",
  "job": { ... }
}
`

// Bulk resolve multiple jobs
`
POST /api/admin/dead-letter-queue/bulk-resolve
Body:
{
  "jobIds": ["job-123", "job-124", "job-125"],
  "resolution": "INVESTIGATED",
  "notes": "Investigated and confirmed external API issue resolved"
}
Response:
{
  "success": true,
  "message": "Resolved 3 of 3 jobs",
  "results": {
    "total": 3,
    "successful": 3,
    "failed": 0
  }
}
`

// Export failed jobs as CSV
`
GET /api/admin/dead-letter-queue/export?status=RESOLVED
Response: (CSV file)
Job ID,Queue Name,Status,Attempts,Error,Failed At,Resolution,Resolved At
job-123,payouts,RESOLVED,3,Stripe API timeout,2024-01-15T10:30:00Z,MANUAL_RETRY,2024-01-15T11:00:00Z
job-124,webhooks,RESOLVED,3,Timeout,2024-01-15T10:45:00Z,INVESTIGATED,2024-01-15T11:15:00Z
`

/**
 * RECONCILIATION STATUS EXAMPLES
 */

// Get overall system status
`
GET /api/system/reconciliation-status
Response:
{
  "success": true,
  "timestamp": "2024-01-15T18:30:00Z",
  "overallStatus": "healthy",
  "systems": {
    "stripe": "ok",
    "blockchain": "ok",
    "ledger": "consistent"
  },
  "details": {
    "stripe": {
      "status": "ok",
      "message": "Stripe API responsive",
      "accountId": "acct_123...",
      "charges": { "processed24h": 42 }
    },
    "blockchain": {
      "status": "ok",
      "message": "Blockchain network responsive",
      "network": "ethereum-mainnet",
      "blockNumber": 19184520,
      "gasPrice": "45000000000"
    },
    "ledger": {
      "status": "consistent",
      "message": "Ledger is consistent across all tables",
      "totals": {
        "escrowTransactions": 150,
        "totalEscrowed": 500000,
        "failedJobs": 8
      }
    }
  },
  "duration": { "ms": 1250 }
}
`

// Get Stripe status only
`
GET /api/system/reconciliation-status/stripe
Response:
{
  "success": true,
  "timestamp": "2024-01-15T18:30:00Z",
  "stripe": {
    "status": "ok",
    "message": "Stripe API responsive",
    "accountId": "acct_123...",
    "charges": { "processed24h": 42 }
  }
}
`

// Get Blockchain status only
`
GET /api/system/reconciliation-status/blockchain
Response:
{
  "success": true,
  "timestamp": "2024-01-15T18:30:00Z",
  "blockchain": {
    "status": "ok",
    "message": "Blockchain network responsive",
    "network": "ethereum-mainnet",
    "blockNumber": 19184520,
    "gasPrice": "45000000000"
  }
}
`

// Get Ledger consistency only
`
GET /api/system/reconciliation-status/ledger
Response:
{
  "success": true,
  "timestamp": "2024-01-15T18:30:00Z",
  "ledger": {
    "status": "consistent",
    "message": "Ledger is consistent across all tables",
    "inconsistencies": [],
    "totals": {
      "escrowTransactions": 150,
      "totalEscrowed": 500000,
      "failedJobs": 8
    }
  }
}
`

// ============================================================================
// STEP 7: Transaction Manager Implementation Reference
// ============================================================================

/**
 * Your TransactionManager must implement these methods for DLQ to work:
 */

class TransactionManagerReference {
  // Record a failed job to the database
  async recordFailedJob(failedJob) {
    // Store in failed_jobs table
    // Return { id: record_id }
  }

  // Retrieve failed jobs with filtering
  async getFailedJobs(options) {
    // Query failed_jobs table
    // Filter by status, limit, offset
    // Return array of job records
  }

  // Get single failed job by ID
  async getFailedJobById(jobId) {
    // Query failed_jobs table WHERE job_id = jobId
    // Return job record or null
  }

  // Update failed job status/resolution
  async updateFailedJob(jobId, updates) {
    // Update failed_jobs table SET ...
    // Return updated job record
  }

  // Get DLQ statistics
  async getFailedJobsStats() {
    // Return {
    //   total: count,
    //   pending: count,
    //   resolved: count,
    //   byQueue: { webhooks: 2, ... },
    //   byResolution: { MANUAL_RETRY: 10, ... },
    //   averageTimeToResolution: ms
    // }
  }

  // Delete old resolved jobs
  async deleteFailedJobs(criteria) {
    // DELETE FROM failed_jobs WHERE status = 'RESOLVED' AND resolved_at < cutoffDate
    // Return count of deleted rows
  }

  // Health check
  async healthCheck() {
    // Return { connected: true }
  }

  // Verify ledger consistency
  async verifyLedgerConsistency() {
    // Check consistency of all tables
    // Return {
    //   isConsistent: true/false,
    //   inconsistencies: [ { table: '...', issue: '...' } ],
    //   totals: { ... }
    // }
  }
}

// ============================================================================
// STEP 8: Monitoring Integration
// ============================================================================

/**
 * Setup periodic monitoring of DLQ and reconciliation status
 */

function setupContinuousMonitoring() {
  // Monitor DLQ every 5 minutes
  setInterval(async () => {
    try {
      const stats = await deadLetterQueue.getDeadLetterQueueStats();
      
      if (stats.pending > 10) {
        logger.warn('[monitoring] High pending failed jobs:', stats.pending);
        // Send alert
      }
    } catch (err) {
      logger.error('[monitoring] Error checking DLQ stats:', err);
    }
  }, 5 * 60 * 1000);

  // Check system reconciliation every 10 minutes
  setInterval(async () => {
    try {
      const response = await fetch('http://localhost:5000/api/system/reconciliation-status');
      const data = await response.json();
      
      if (data.overallStatus !== 'healthy') {
        logger.warn('[monitoring] System not healthy:', data.overallStatus);
        // Send alert
        if (data.systems.stripe !== 'ok') {
          logger.error('[monitoring] Stripe issue detected');
        }
        if (data.systems.blockchain !== 'ok') {
          logger.error('[monitoring] Blockchain issue detected');
        }
        if (data.systems.ledger !== 'consistent') {
          logger.error('[monitoring] Ledger inconsistency detected');
        }
      }
    } catch (err) {
      logger.error('[monitoring] Error checking reconciliation status:', err);
    }
  }, 10 * 60 * 1000);

  logger.info('[server] Continuous monitoring started');
}

// ============================================================================
// EXPORTS
// ============================================================================

module.exports = {
  registerAdminRoutesStep7and8,
  registerReconciliationEndpoints,
  startServerWithSteps7and8,
  setupContinuousMonitoring,
  FAILED_JOBS_SCHEMA,
};

/**
 * ============================================================================
 * QUICK START CHECKLIST FOR STEPS 7 & 8
 * ============================================================================
 * 
 * [ ] 1. Create failed_jobs table in database
 *        Execute FAILED_JOBS_SCHEMA SQL
 * 
 * [ ] 2. Copy new files
 *        - backend/queue/dead-letter-queue.js
 *        - backend/api/admin/dead-letter-queue.js
 *        - backend/api/system/reconciliation-status.js
 * 
 * [ ] 3. Update server.js
 *        - Add imports for deadLetterQueueAdmin & reconciliationStatus
 *        - Call registerAdminRoutesStep7and8(app)
 *        - Call registerReconciliationEndpoints(app)
 * 
 * [ ] 4. Verify TransactionManager has required methods
 *        - recordFailedJob
 *        - getFailedJobs
 *        - updateFailedJob
 *        - verifyLedgerConsistency
 * 
 * [ ] 5. Test endpoints
 *        GET http://localhost:5000/api/system/reconciliation-status
 *        GET http://localhost:5000/api/admin/dead-letter-queue/stats
 * 
 * [ ] 6. Setup monitoring
 *        - Monitor DLQ stats
 *        - Alert on system degradation
 * 
 * [ ] 7. Create admin dashboard
 *        - View failed jobs
 *        - Resolve failed jobs
 *        - Export for analysis
 * 
 * ============================================================================
 */
