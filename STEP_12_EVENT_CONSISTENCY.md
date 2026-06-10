# STEP 12: Event Consistency - Complete Implementation Guide

**Duration:** 14-21 days | **Difficulty:** Advanced | **Criticality:** ESSENTIAL

## Overview

Step 12 implements **event consistency** and **idempotent operations** to prevent:
- ❌ Duplicate payments (race conditions)
- ❌ Lost transactions (Stripe succeeds, DB write fails)
- ❌ Split-brain scenarios (inconsistent state between systems)
- ❌ Replay attacks (same event processed multiple times)

## What Gets Built

### Core Components

#### 1. **Idempotency Manager** (`idempotency-manager.js`)
```
├─ Idempotency Key Tracking
│  ├─ generateIdempotencyKey() - Deterministic hash from operation details
│  ├─ lookupIdempotencyKey() - Check if already processed
│  ├─ recordIdempotencyKeyAttempt() - Mark operation as starting
│  ├─ recordIdempotencyKeySuccess() - Persist successful result
│  └─ recordIdempotencyKeyFailure() - Track retryable failures
│
├─ Distributed Locking (Mutex)
│  ├─ acquireLock() - Prevent concurrent operations
│  ├─ releaseLock() - Clean up lock
│  └─ Lock expiry with auto-cleanup
│
├─ Event Deduplication
│  ├─ recordEventDedup() - Register event in processing
│  ├─ isEventProcessed() - Check if already handled
│  └─ markEventProcessed() - Complete event processing
│
└─ High-Level Wrapper
   └─ executeIdempotent() - Combines all above for simple usage
```

**Database Schema:**
```sql
idempotency_keys
├─ id: TEXT PRIMARY KEY
├─ operationType: TEXT
├─ resourceId: TEXT
├─ requestHash: TEXT (SHA256 of request)
├─ status: TEXT ('pending' → 'successful' | 'failed')
├─ result: TEXT (JSON)
├─ createdAt: TEXT
├─ completedAt: TEXT
├─ expiresAt: TEXT (24-hour TTL)
└─ retryCount: INTEGER

event_deduplication
├─ id: TEXT PRIMARY KEY
├─ eventType: TEXT ('payment_intent.succeeded', etc)
├─ eventId: TEXT (Stripe event ID)
├─ externalId: TEXT (Payment intent ID, etc)
├─ status: TEXT ('processing' → 'processed')
└─ expiresAt: TEXT (24-hour TTL)

operation_locks
├─ id: TEXT PRIMARY KEY
├─ operationType: TEXT
├─ resourceId: TEXT
├─ lockOwner: TEXT
├─ acquiredAt: TEXT
└─ expiresAt: TEXT (auto-cleanup on expiry)
```

#### 2. **Idempotent Webhook Handler v2** (`webhook-handler-v2.js`)
```
payment_intent.succeeded
  ├─ Check event deduplication (prevent replays)
  ├─ Validated metadata & amount
  ├─ Execute with distributed locking
  ├─ Record idempotency key
  └─ Mark event processed

charge.refunded
  ├─ Deduplicate on eventId
  ├─ Record refund transaction
  └─ Track for reconciliation

payout.paid
  ├─ Deduplicate on eventId
  ├─ Update transaction status
  └─ Alert on status change
```

#### 3. **Idempotent Payment Service** (`idempotent-payment-service.js`)
```
createPaymentIntentIdempotent()
  ├─ Check cache first
  ├─ Record attempt
  ├─ Call Stripe with idempotency key
  └─ Persist result

payoutToFreelancerIdempotent()
  ├─ Acquire distributed lock
  ├─ Verify no prior payout
  ├─ Check milestone status
  ├─ Check no active dispute
  ├─ Execute Stripe transfer
  ├─ Record in transaction (atomic)
  ├─ Release lock
  └─ Send notifications

refundPaymentIntentIdempotent()
  ├─ Acquire distributed lock
  ├─ Verify no duplicate refund
  ├─ Execute Stripe refund
  ├─ Record transaction atomically
  └─ Release lock
```

#### 4. **Reconciliation Service** (`reconciliation-service.js`)
Runs every 5 minutes:

```
Phase 1: Retry Failed Webhooks
├─ Get webhooks from failed queue
├─ Apply exponential backoff (30s * 2^retryCount)
├─ Reprocess with state verification
├─ Max 5 retries then alert for manual intervention

Phase 2: Check Orphaned Stripe Transactions
├─ Query Stripe for last 24h succeeded payments
├─ Cross-check against local ledger
└─ Alert if found (fund leak detected)

Phase 3: Verify Escrow Ledger Consistency
├─ Detect duplicate milestone releases
├─ Find refunds without matching deposits
└─ Alert on inconsistencies

Phase 4: Clean Up Expired Records
├─ Delete expired idempotency keys (>24h old)
├─ Delete expired event dedup records
├─ Delete expired operation locks
└─ Prevent table bloat
```

## Implementation Steps

### Step 1: Create Database Schema (Day 1)

```bash
npm run migrate:create -- idempotency-tables
```

File: `migrations/001_create_idempotency_tables.js`

```javascript
module.exports.up = (db) => {
  // Run all CREATE TABLE statements from idempotency-manager.js
};

module.exports.down = (db) => {
  db.exec(`DROP TABLE IF EXISTS idempotency_keys`);
  db.exec(`DROP TABLE IF EXISTS event_deduplication`);
  db.exec(`DROP TABLE IF EXISTS operation_locks`);
};
```

Or manually in db initialization:
```javascript
const idempotencyManager = require('./payments/idempotency-manager');
idempotencyManager.initializeIdempotencyTables();
```

### Step 2: Deploy Idempotency Manager (Days 2-3)

```javascript
// server.js
const idempotencyManager = require('./payments/idempotency-manager');

// On startup
app.listen(PORT, () => {
  idempotencyManager.initializeIdempotencyTables();
  logger.info('Idempotency layer initialized');
});
```

### Step 3: Switch to Idempotent Payment Service (Days 4-7)

Replace in `server.js`:

```javascript
// OLD
const paymentService = require('./payments/payment-service');

// NEW
const paymentService = require('./payments/idempotent-payment-service');
```

Update payout endpoint:

```javascript
// server.js, line 422
app.post("/api/payments/payout", authenticateToken, async (req, res) => {
  try {
    const { amount, contractId, milestoneId, freelancerStripeAccountId } = req.body;
    const userId = req.user.id;

    // ... validation ...

    // NEW: Use idempotent version
    const result = await paymentService.payoutToFreelancerIdempotent({
      amount,
      currency: "usd",
      freelancerStripeAccountId,
      contractId,
      milestoneId,
      userId,
      lockOwnerId: userId // Unique identifier for lock owner
    });

    if (!result.success) {
      if (result.lockContention) {
        return res.status(429).json({ 
          error: 'Payment processing in progress, try again' 
        });
      } else if (result.cached) {
        // Already processed
        return res.json({ 
          transferId: result.result.transferId,
          cached: true 
        });
      } else {
        return res.status(500).json({ error: result.error });
      }
    }

    res.json({ transferId: result.result.transferId });
  } catch (err) {
    logger.error({ error: err.message });
    res.status(500).json({ error: 'Payout failed' });
  }
});
```

### Step 4: Deploy New Webhook Handler (Days 8-10)

Update `server.js`:

```javascript
const handleStripeWebhook = require('./payments/webhook-handler-v2');
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
```

### Step 5: Enable Reconciliation Service (Days 11-13)

```javascript
// server.js
const reconciliationService = require('./payments/reconciliation-service');

app.listen(PORT, () => {
  // ... existing setup ...
  
  // Start reconciliation every 5 minutes
  reconciliationService.startReconciliationService();
  
  // Graceful shutdown
  process.on('SIGTERM', () => {
    reconciliationService.stopReconciliationService();
    server.close();
  });
});

// Add health check endpoint
app.get('/api/health/reconciliation', (req, res) => {
  const stats = reconciliationService.getReconciliationStats();
  res.json(stats);
});
```

### Step 6: Testing & Validation (Days 14-21)

## Testing Scenarios

### Test 1: Duplicate Payment Prevention

```bash
# Simulate: Same payment request sent twice concurrently
concurrent_requests=5
for i in {1..$concurrent_requests}; do
  curl -X POST http://localhost:5000/api/payments/payout \
    -H "Authorization: Bearer $TOKEN" \
    -d '{
      "amount": 10000,
      "contractId": "contract_123",
      "milestoneId": "milestone_111",
      "freelancerStripeAccountId": "acct_xyz"
    }' &
done; wait

# Expected: First request succeeds, others return 429 or cached result
```

### Test 2: Stripe Succeeds, DB Fails

```bash
# Manually test reconciliation:
1. Create payment intent
2. Inject DB error during recordEscrowDeposit()
3. Verify webhooks saved to failed_webhooks table
4. Wait for reconciliation job (5 minutes)
5. Verify payment recorded after reconciliation
```

### Test 3: Webhook Replay Attack

```bash
# Resend same webhook event 3 times
STRIPE_EVENT_ID="evt_12345"

for i in {1..3}; do
  # Reconstruct webhook with same event.id
  curl -X POST http://localhost:5000/api/payments/webhook \
    -H "Stripe-Signature: $SIGNATURE" \
    --data-binary @webhook_payload.json
done

# Expected:
# - First: Processed successfully
# - Second & Third: Deduplicated, return cached result
```

### Test 4: Orphaned Transaction Detection

```bash
# Manually create transaction in Stripe, delete from DB
stripe_pi_id="pi_test123"

# Create via API (recorded in Stripe)
# Manually delete from escrow_transactions
# Wait for reconciliation
# Check logs for "orphaned_stripe_transaction_found"
```

### Test 5: Lock Contention

```bash
# Simulate concurrent payout operations on same contract
loadtest \
  --rps 10 \
  --concurrency 5 \
  --method POST \
  --headers 'Authorization: Bearer TOKEN' \
  --body '{...payout_request...}' \
  http://localhost:5000/api/payments/payout

# Monitor logs:
# - Lock acquisition/release
# - Cache hits on subsequent requests
# - No duplicate transfers to Stripe
```

### Test 6: Reconciliation Job

```javascript
// Manually trigger reconciliation
const reconciliationService = require('./payments/reconciliation-service');
await reconciliationService.performReconciliation();

// Check stats
const stats = reconciliationService.getReconciliationStats();
console.log(stats);
// Expected:
// {
//   failedWebhooks: 0,
//   pendingOperations: 0,
//   duplicatePayments: 0,
//   lastRunAt: "2024-01-15T10:30:00Z"
// }
```

## Integration Checklist

- [ ] Database schema created with all 3 tables
- [ ] Idempotency manager initialized on startup
- [ ] Webhook handler uses event dedup (no replays)
- [ ] Payment service uses idempotent operations
- [ ] Payout endpoint uses distributed locking
- [ ] Reconciliation service running every 5 minutes
- [ ] Manual intervention alerts configured
- [ ] Concurrency tests passing (no duplicate transfers)
- [ ] Webhook replay tests passing
- [ ] Orphaned transaction detection working
- [ ] All unit tests passing
- [ ] Integration tests with Stripe sandbox passing

## Monitoring & Alerts

### Key Metrics to Track

```javascript
// In monitoring/metrics.js
metrics.counter('payments.idempotent.cache_hit', tags);
metrics.counter('payments.idempotent.cache_miss', tags);
metrics.histogram('payments.lock_wait_time', waiting_ms);
metrics.counter('payments.lock_timeout', tags);
metrics.counter('reconciliation.failed_webhook_retry', tags);
metrics.counter('reconciliation.orphaned_transaction_found', tags);
metrics.gauge('idempotency_keys.table_size', row_count);
metrics.gauge('failed_webhooks.queue_length', count);
```

### Recommended Alerts

| Alert | Condition | Action |
|-------|-----------|--------|
| High Lock Contention | >5 lock timeouts/min | Review concurrent load |
| Orphaned Payments | Any found | Manual reconciliation + audit |
| Reconciliation Failures | >3 consecutive failures | Page on-call engineer |
| Webhook Queue Buildup | >50 unprocessed | Check Stripe connectivity |
| Duplicate Releases | Any detected | Investigate milestone logic |

## Configuration

### Environment Variables

```bash
# .env
RECONCILIATION_INTERVAL_MS=300000        # 5 minutes
MAX_RETRY_ATTEMPTS=5
RETRY_BASE_DELAY_MS=30000               # 30 seconds
IDEMPOTENCY_KEY_TTL_HOURS=24
LOCK_TTL_SECONDS=30
```

### Tuning

| Parameter | Default | Notes |
|-----------|---------|-------|
| Reconciliation interval | 5 min | Decrease for tighter consistency, increase to reduce overhead |
| Lock TTL | 30 sec | Must be > longest operation duration |
| Key expiry | 24 hours | Balance consistency vs table size |
| Max retries | 5 | More retries = higher latency before manual alert |

## Failure Modes & Recovery

### Scenario: Stripe Transfer Fails After DB Write

```
1. payoutToFreelancerIdempotent() acquires lock
2. DB records RELEASE transaction
3. Stripe transfer fails with network error
4. recordIdempotencyKeyFailure() called
5. Lock released
6. Next retry finds idempotency key in 'failed' status
7. Retries Stripe transfer using same key (Stripe deduplicates)
8. Eventually succeeds
```

### Scenario: Webhook Lost Mid-Processing

```
1. Stripe sends event
2. webhook-handler-v2 receives
3. executeIdempotent() acquires lock
4. Process crashes before recordIdempotencyKeySuccess()
5. Lock expires after 30 seconds
6. Stripe retries same event
7. second attempt finds idempotency key in 'pending'
8. Reacquires lock, completes operation
9. Eventually consistent
```

### Scenario: Database Connection Lost

```
1. executeIdempotent() attempts DB write
2. Connection timeout
3. recordIdempotencyKeyFailure() saves error
4. Reconciliation job detects 'failed' entries
5. Applies exponential backoff
6. Retries when DB is healthy
7. Automatic recovery
```

## Performance Impact

### Additional Latency

- Idempotency key lookup: ~1-2ms
- Lock acquire/release: ~2-3ms
- Total overhead: ~5-10ms per payment operation

### Storage Impact

- Per operation: ~500 bytes
- 10,000 daily payments = 5MB per day
- 180 days retention = 900MB

### CPU Impact

- Minimal (<1% in normal operations)
- Reconciliation job: <5% for 5 minutes, then idle

## Maintenance

### Weekly

```bash
# Check reconciliation stats
curl http://localhost:5000/api/health/reconciliation

# Expected response should show 0 failures/duplicates
```

### Monthly

```bash
# Archive old records (>30 days)
sqlite3 prolinkx.db "
  DELETE FROM idempotency_keys 
    WHERE completedAt < datetime('now', '-30 days')
"

# Verify no orphaned transactions
sqlite3 prolinkx.db "
  SELECT COUNT(*) FROM escrow_transactions 
    WHERE status = 'pending' AND createdAt < datetime('now', '-1 day')
"
```

## Rollback Plan

If Step 12 proves unstable:

```javascript
// server.js
// Comment out:
// const paymentService = require('./payments/idempotent-payment-service');
// Use original service:
const paymentService = require('./payments/payment-service');

// Comment out:
// reconciliationService.startReconciliationService();

// Revert webhook handler:
// const handleStripeWebhook = require('./payments/webhook-handler-v2');
const handleStripeWebhook = require('./payments/webhook-handler');

// Data is safe - idempotency tables can be left in place
// No data migration needed for rollback
```

## Success Criteria

✅ **Step 12 Complete When:**

1. **Zero duplicate payments** in 24-hour load test
2. **Webhook replays handled correctly** - same event processed once
3. **Orphaned transactions detected** - test inject Stripe-only payment
4. **Lock contention managed** - timeouts <5% under load
5. **Reconciliation working** - 5-minute cycle completes successfully
6. **All tests passing** - unit, integration, and load tests
7. **Monitoring in place** - metrics and alerts configured
8. **Documentation complete** - runbooks for support team

## Next Steps (Step 13)

After Step 12, the system is ready for:
- **Step 13:** Contract State Machine (formal state transitions)
- **Step 14:** Dispute Resolution (arbitration workflow)
- **Step 15:** Production Hardening (final security audit)
