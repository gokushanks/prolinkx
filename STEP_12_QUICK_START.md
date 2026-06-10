# STEP 12: Event Consistency - Quick Start Guide

## 5-Minute Setup

### 1. Initialize Tables

```javascript
// In your server startup (before app.listen)
const idempotencyManager = require('./payments/idempotency-manager');
idempotencyManager.initializeIdempotencyTables();
console.log('✓ Idempotency tables created');
```

### 2. Start Reconciliation Service

```javascript
// In server.js, after app.listen()
const reconciliationService = require('./payments/reconciliation-service');
reconciliationService.startReconciliationService();
console.log('✓ Reconciliation service running');
```

### 3. Use Idempotent Payment Service

```javascript
// Replace: require('./payments/payment-service')
const paymentService = require('./payments/idempotent-payment-service');

// Use exactly same methods, but now with idempotency:
const result = await paymentService.payoutToFreelancerIdempotent({
  amount: 10000,
  currency: 'usd',
  freelancerStripeAccountId: 'acct_xyz',
  contractId: 'contract_123',
  milestoneId: 'milestone_456',
  userId: 'user_789',
  lockOwnerId: 'user_789' // Unique owner ID for lock
});

if (result.success) {
  console.log('Payment:', result.result.transferId);
  console.log('Cached?:', result.cached); // true = was already processed
} else {
  if (result.lockContention) {
    // Another request is processing same payment - retry in 2 seconds
    res.status(429).json({ error: 'Processing, try again' });
  } else if (result.retryable) {
    // Transient error - can retry
    res.status(503).json({ error: 'Try again shortly' });
  } else {
    // Fatal error
    res.status(400).json({ error: result.error });
  }
}
```

### 4. Update Webhook Handler

```javascript
const handleStripeWebhook = require('./payments/webhook-handler-v2');
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
```

## Testing Duplicate Prevention

```bash
# Test: Send same payment 3 times concurrently
for i in {1..3}; do
  curl -X POST http://localhost:5000/api/payments/payout \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
      "amount": 5000,
      "contractId": "contract_abc",
      "milestoneId": "milestone_xyz",
      "freelancerStripeAccountId": "acct_123"
    }' &
done; wait

# Expected output:
# Request 1: {"transferId": "tr_123456"}
# Request 2: {"transferId": "tr_123456", "cached": true}
# Request 3: {"transferId": "tr_123456", "cached": true}
# 
# Only ONE transfer created in Stripe!
```

## Testing Webhook Replay Protection

```bash
# Simulate: Replay same webhook 3 times

WEBHOOK_PAYLOAD='{
  "id": "evt_test123",
  "type": "payment_intent.succeeded",
  "data": {
    "object": {
      "id": "pi_12345",
      "amount": 10000,
      "currency": "usd",
      "metadata": {
        "contractId": "contract_abc",
        "userId": "user_123"
      }
    }
  }
}'

# Send 3 times
for i in {1..3}; do
  curl -X POST http://localhost:5000/api/payments/webhook \
    -H "Stripe-Signature: $SIGNATURE" \
    --data-binary "$WEBHOOK_PAYLOAD" &
done; wait

# Check database: Only ONE escrow_transactions record for payment_intent.succeeded
sqlite3 prolinkx.db "
  SELECT COUNT(*) FROM event_deduplication WHERE eventType = 'payment_intent.succeeded'
" # Expected: 1

sqlite3 prolinkx.db "
  SELECT COUNT(*) FROM escrow_transactions WHERE stripePaymentIntentId = 'pi_12345'
" # Expected: 1
```

## Checking System Health

```bash
# Get reconciliation status
curl http://localhost:5000/api/health/reconciliation

# Expected response:
# {
#   "failedWebhooks": 0,
#   "pendingOperations": 0,
#   "duplicatePayments": 0,
#   "lastRunAt": "2024-01-15T10:45:00Z"
# }

# Monitor logs
tail -f prolinkx.log | grep -E "(reconciliation|idempotent|lock)"
```

## Troubleshooting

### Issue: "Resource is locked by another operation"

**Cause:** Two concurrent payout requests on same milestone

**Fix:** Legitimate - system working correctly. Client should retry with backoff.

```bash
# Check lock status
sqlite3 prolinkx.db "SELECT * FROM operation_locks"

# If stuck, force cleanup (use admin only):
sqlite3 prolinkx.db "DELETE FROM operation_locks WHERE expiresAt < datetime('now')"
```

### Issue: "Operation already in progress"

**Cause:** Duplicate request received before first completed

**Fix:** System is preventing duplicate. Check if idempotency key is correct.

```javascript
const idempotencyManager = require('./payments/idempotency-manager');
const key = idempotencyManager.generateIdempotencyKey(
  'payout_freelancer',
  'payout_contract_123_milestone_456',
  { amount: 5000 }
);
console.log('Key:', key);

const existing = idempotencyManager.lookupIdempotencyKey(key);
console.log('Existing:', existing);
```

### Issue: Failed webhooks not retrying

**Cause:** Reconciliation service may be disabled or crashed

**Fix:**

```bash
# Check if running
ps aux | grep node | grep -i reconciliation

# Check failed webhooks
sqlite3 prolinkx.db "
  SELECT * FROM failed_webhooks 
  WHERE processedAt IS NULL 
  ORDER BY createdAt DESC LIMIT 10
"

# Manual trigger reconciliation (development only)
# POST to your admin endpoint or...
const reconciliation = require('./payments/reconciliation-service');
await reconciliation.performReconciliation();
```

### Issue: Memory growing (old idempotency keys)

**Cause:** Records not being cleaned up

**Fix:**

```bash
# Manual cleanup
sqlite3 prolinkx.db "
  DELETE FROM idempotency_keys 
  WHERE expiresAt < datetime('now') 
  AND (status = 'successful' OR status = 'failed')
"

# Check table size
sqlite3 prolinkx.db "
  SELECT 
    page_count * page_size as size_bytes
  FROM pragma_page_count(), pragma_page_size()
"

# Enable auto-cleanup in code
// Should run every 5 minutes with reconciliation - verify it's happening
```

## Advanced: Custom Idempotent Operation

```javascript
const idempotencyManager = require('./payments/idempotency-manager');

// Wrap any critical operation
async function myCustomPaymentLogic(userId, contractId) {
  const result = await idempotencyManager.executeIdempotent({
    operationType: 'custom_payment_logic',
    resourceId: `contract_${contractId}`,
    requestData: { userId, contractId },
    lockOwnerId: userId,
    
    operation: async () => {
      // Your code here - will be deduplicated automatically
      const payment = await stripe.paymentIntents.create({
        amount: 10000,
        currency: 'usd'
      });
      
      // Record in database
      store.recordPayment(payment);
      
      return { paymentId: payment.id };
    }
  });

  if (result.success) {
    console.log('Payment result:', result.result);
    console.log('Was cached?', result.cached);
  } else {
    console.error('Failed:', result.error);
  }
}
```

## Performance Tuning

### For High-Throughput Systems (>1000 payments/min)

```javascript
// server.js
const idempotencyManager = require('./payments/idempotency-manager');
idempotencyManager.LOCK_TTL_SECONDS = 15; // Reduce from 30 for faster recovery
idempotencyManager.RECONCILIATION_INTERVAL_MS = 2 * 60 * 1000; // 2 min from 5

// Increase connection pool for lock contention
db.configure({
  busyTimeout: 5000, // 5 second timeout for DB locks
  memory: true // Use in-memory journal for speed
});
```

### For Low-Volume Systems (<10 payments/min)

```javascript
// server.js
idempotencyManager.RECONCILIATION_INTERVAL_MS = 15 * 60 * 1000; // 15 min from 5
// Less overhead on reconciliation
```

## Monitoring Dashboard

Create a simple monitoring page:

```html
<!-- public/monitoring/payment-consistency.html -->
<html>
<head>
  <title>Payment Consistency Monitor</title>
</head>
<body>
  <h1>Payment Consistency Status</h1>
  <pre id="stats"></pre>
  <script>
    setInterval(async () => {
      const resp = await fetch('/api/health/reconciliation');
      const data = await resp.json();
      document.getElementById('stats').textContent = JSON.stringify(data, null, 2);
    }, 5000);
  </script>
</body>
</html>
```

## Database Queries for Debugging

```sql
-- See all pending operations
SELECT * FROM idempotency_keys WHERE status = 'pending';

-- Find duplicate payments
SELECT milestoneId, COUNT(*) as releases
FROM escrow_transactions
WHERE type = 'RELEASE' AND status = 'CONFIRMED'
GROUP BY milestoneId HAVING COUNT(*) > 1;

-- Check webhook processing
SELECT eventType, COUNT(*) as count, MAX(processedAt) as lastProcessed
FROM event_deduplication
GROUP BY eventType;

-- See failed webhooks
SELECT id, eventId, errorCount, lastError
FROM failed_webhooks
WHERE processedAt IS NULL
ORDER BY createdAt DESC LIMIT 20;

-- Find old locks (potential deadlocks)
SELECT *
FROM operation_locks
WHERE expiresAt < datetime('now');
```

## Deployment Checklist

- [ ] Code reviewed by payment engineer
- [ ] All tests passing locally
- [ ] Database migration tested on staging
- [ ] Reconciliation service verified on staging
- [ ] Load test: 100+ concurrent payments without duplicates
- [ ] Webhook replay protection confirmed
- [ ] Monitoring dashboard deployed
- [ ] On-call team trained on alerts
- [ ] Rollback procedure documented
- [ ] Deploy to production during low-traffic window

## Support Contacts

- **Payment Issues:** payment-team@prolinkx.dev
- **Database Locks:** infrastructure-team@prolinkx.dev
- **Customer Escalations:** support@prolinkx.dev (CC payment-team)
