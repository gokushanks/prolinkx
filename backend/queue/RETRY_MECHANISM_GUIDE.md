# Phase 11 Step 6 — Retry Mechanism Implementation Guide

## Overview

The retry mechanism uses **BullMQ** to provide automatic, configurable retries for failed operations:
- **Webhook processing failures**
- **Payout operations**
- **Database write failures**
- **Blockchain verification failures**

### Key Features
- ✅ Exponential backoff (5s initial, multiplier: 2)
- ✅ Configurable retry attempts (default: 3)
- ✅ Dead letter queue for permanent failures
- ✅ Persistence via Redis
- ✅ Comprehensive audit logging
- ✅ Admin monitoring dashboard
- ✅ Manual job retry/removal capability

---

## Installation

### 1. Install Dependencies

```bash
npm install bullmq redis
```

### 2. Environment Variables

Add to `.env`:

```env
# Redis Configuration
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_USERNAME=           # Optional
REDIS_PASSWORD=           # Optional

# Retry Configuration
RETRY_ATTEMPTS=3
RETRY_INITIAL_DELAY=5000  # 5 seconds
RETRY_BACKOFF_MULTIPLIER=2
```

### 3. Update Server Initialization (server.js)

```javascript
const queueIntegration = require('./queue/queue-integration');

// On server startup
async function startServer() {
  // ... existing initialization ...

  // Initialize retry system
  try {
    await queueIntegration.initializeRetrySystem();
    queueIntegration.setupGlobalHandlers();
    logger.info('✓ Retry system initialized');
  } catch (err) {
    logger.error('Failed to initialize retry system:', err);
    // Non-fatal; server continues without retry capability
  }

  // ... rest of startup ...

  // On shutdown
  process.on('SIGTERM', async () => {
    await queueIntegration.shutdownRetrySystem();
    process.exit(0);
  });
}
```

### 4. Register Admin Routes

In your admin routes setup (e.g., `backend/api/admin/index.js`):

```javascript
const queueMonitoring = require('./queue-monitoring');

// Register at /api/admin
router.use('/api/admin', queueMonitoring);
```

---

## Usage Examples

### Automatic Retry (Built-in)

When any critical operation fails, it's automatically queued for retry:

```javascript
// Payout failure → Auto-queued for retry
try {
  await paymentService.payoutToFreelancer({
    contractId: 'contract-123',
    milestoneId: 'milestone-456',
    amount: 1000,
    freelancerStripeAccountId: 'acct_...'
  });
} catch (err) {
  // Automatically queued for retry
  // Will retry up to 3 times with exponential backoff
}
```

### Manual Retry Queuing

For manual control over retries:

```javascript
const queueIntegration = require('./queue/queue-integration');

// Queue a webhook retry
await queueIntegration.addRetryJob('webhooks', {
  payload: webhookData,
  eventId: 'event-123'
});

// Queue a payout retry
await queueIntegration.addRetryJob('payouts', {
  contractId: 'contract-123',
  milestoneId: 'milestone-456',
  amount: 1000,
  freelancerStripeAccountId: 'acct_...'
});

// Queue a DB write retry
await queueIntegration.addRetryJob('dbWrites', {
  operation: 'recordEscrowTransaction',
  params: { /** parameters */ }
});
```

### Monitor Queue Status

```javascript
const stats = await queueIntegration.getQueueStatus();
console.log(stats);
// Output:
// {
//   webhooks: { active: 2, waiting: 5, failed: 1, delayed: 0 },
//   payouts: { active: 1, waiting: 3, failed: 0, delayed: 2 },
//   dbWrites: { active: 0, waiting: 2, failed: 0, delayed: 0 },
//   blockchainVerification: { active: 1, waiting: 0, failed: 0, delayed: 0 }
// }
```

---

## Admin Dashboard Endpoints

### View Queue Statistics

```bash
GET /api/admin/queue-status
```

Response:
```json
{
  "success": true,
  "timestamp": "2024-01-15T18:30:00Z",
  "queues": {
    "webhooks": { "active": 2, "waiting": 5, "failed": 1, "delayed": 0 },
    "payouts": { "active": 1, "waiting": 3, "failed": 0, "delayed": 2 },
    "dbWrites": { "active": 0, "waiting": 2, "failed": 0, "delayed": 0 },
    "blockchainVerification": { "active": 1, "waiting": 0, "failed": 0, "delayed": 0 }
  },
  "summary": {
    "totalActive": 4,
    "totalWaiting": 10,
    "totalFailed": 1,
    "totalDelayed": 2
  }
}
```

### View Jobs in Queue

```bash
GET /api/admin/queue-jobs/webhooks?state=waiting&limit=20
```

States: `active`, `waiting`, `failed`, `delayed`, `all`

### View Job Details

```bash
GET /api/admin/queue-job/job-id-123
```

### Manually Retry a Job

```bash
POST /api/admin/queue-job/job-id-123/retry
```

### Remove a Job

```bash
DELETE /api/admin/queue-job/job-id-123
```

### Drain Entire Queue

```bash
POST /api/admin/queue-drain/webhooks
```

---

## Retry Configuration

### Exponential Backoff Strategy

Default configuration:
- **Initial delay**: 5 seconds
- **Multiplier**: 2
- **Max attempts**: 3

Timeline for failed operation:
1. **Attempt 1**: Fails immediately
2. **Delay**: ~5 seconds
3. **Attempt 2**: Fails
4. **Delay**: ~10 seconds
5. **Attempt 3**: Fails
6. **Action**: Logged to dead letter queue for manual review

### Customize Per Queue

```javascript
// In queue-integration.js, modify queue config:
const customConfig = {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 5,  // More attempts for critical operations
    backoff: {
      type: 'exponential',
      delay: 10000,  // Longer initial delay
    },
  },
};
```

---

## Error Logging & Audit

All queue operations are automatically logged in the audit system:

```javascript
// Event types logged:
'JOB_QUEUED'                      // Job added to queue
'WEBHOOK_RETRY_SUCCESS'           // Webhook retry succeeded
'WEBHOOK_PERMANENTLY_FAILED'      // Webhook exhausted retries
'PAYOUT_RETRY_SUCCESS'            // Payout retry succeeded
'PAYOUT_PERMANENTLY_FAILED'       // Payout exhausted retries
'DB_WRITE_RETRY_SUCCESS'          // DB write retry succeeded
'DB_WRITE_PERMANENTLY_FAILED'     // DB write exhausted retries
'BLOCKCHAIN_VERIFICATION_RETRY_SUCCESS'
'BLOCKCHAIN_VERIFICATION_FAILED'
'JOB_MANUALLY_RETRIED'            // Admin manual retry
'JOB_REMOVED'                     // Admin job removal
'QUEUE_DRAINED'                   // Admin queue drain
```

---

## Monitoring & Alerting

### Key Metrics to Monitor

1. **Failed Queue Backlog**
   - If `total_failed_jobs > 10`, investigate
   - Check for systemic issues

2. **Retry Success Rate**
   - Track `successful_retries / total_jobs`
   - Monitor for degradation

3. **Queue Processing Time**
   - Monitor latency from queue entry to completion
   - Alert if > 30 minutes

### Sample Monitoring Query

```javascript
async function monitorQueueHealth() {
  const stats = await queueIntegration.getQueueStatus();
  
  const totalFailed = Object.values(stats).reduce((sum, q) => sum + q.failed, 0);
  const totalActive = Object.values(stats).reduce((sum, q) => sum + q.active, 0);
  
  if (totalFailed > 20) {
    logger.error(`⚠️  High failed queue count: ${totalFailed}`);
    // Send alert notification
  }
  
  if (totalActive > 50) {
    logger.warn(`⚠️  High active job count: ${totalActive}`);
    // Monitor for growth
  }
}
```

---

## Testing Retry Mechanism

### Unit Test Example

```javascript
describe('Retry Mechanism', () => {
  it('should retry failed webhook processing', async () => {
    // Simulate webhook failure
    const jobData = {
      payload: { eventId: '123' },
      eventId: '123'
    };
    
    // Add to retry queue
    const job = await queueIntegration.addRetryJob('webhooks', jobData);
    expect(job).toBeDefined();
    expect(job.id).toBeDefined();
  });

  it('should track retry attempts', async () => {
    const stats = await queueIntegration.getQueueStatus();
    expect(stats.webhooks.waiting).toBeGreaterThan(0);
  });
});
```

---

## Troubleshooting

### Issue: Jobs Not Being Processed

**Solution**:
1. Verify Redis is running: `redis-cli ping`
2. Check Redis connection in logs
3. Verify workers are registered: `await queueIntegration.getQueueStatus()`

### Issue: High Memory Usage

**Solution**:
1. Set `removeOnComplete: true` in queue config
2. Clean failed jobs: `await queue.clean(24 * 60 * 60 * 1000, 'failed')`
3. Monitor active job count

### Issue: Permanent Failures Not Being Handled

**Solution**:
1. Check audit logs for `PERMANENTLY_FAILED` events
2. Implement fallback notification system
3. Set up alert for dead letter queue items

---

## Production Checklist

- [ ] Redis is running with persistence enabled
- [ ] Retry system initialized on server startup
- [ ] Global handlers are set up for auto-retry
- [ ] Admin monitoring routes registered
- [ ] Monitoring for failed queue backlog
- [ ] AlertNotifications configured for dead letter items
- [ ] Audit logging verified
- [ ] Queue drain endpoint secured with admin auth
- [ ] Graceful shutdown handler in place
- [ ] Backup strategy for Redis data

---

## Performance Tuning

### Queue Concurrency Limits

Current defaults (in `retry-queue.js`):
```javascript
webhooks: concurrency: 5           // Can process 5 webhooks in parallel
payouts: concurrency: 3            // Limit to prevent payment API throttling
dbWrites: concurrency: 5           // Can process 5 DB writes in parallel
blockchain: concurrency: 2         // Limit to prevent RPC throttling
```

Adjust based on:
- External API rate limits
- Database connection pool size
- Memory available

### Recommended Settings

```javascript
// High-volume production (large team)
webhooks: { concurrency: 10 },
payouts: { concurrency: 5 },
dbWrites: { concurrency: 10 },

// Low-volume production (small team)
webhooks: { concurrency: 2 },
payouts: { concurrency: 1 },
dbWrites: { concurrency: 2 },
```

---

## Next Steps

1. ✅ Deploy retry mechanism to staging
2. ✅ Load test with simulated failures
3. ✅ Monitor for 48 hours
4. ✅ Deploy to production
5. ✅ Set up alerts and dashboards
6. ✅ Train team on monitoring endpoints
