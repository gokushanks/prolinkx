# STEP 12: Test Execution Guide - Running Tests & Understanding Results

## Quick Start: Run Everything

```bash
# Install dependencies
npm install

# Run all Step 12 tests (unit + integration)
npm run test:step12

# Run load tests (optional, takes longer)
npm run load-test:step12
```

---

## Test Suite Overview

| Test Level | File | Execution Time | What It Tests |
|-----------|------|-----------------|---------------|
| **Unit** | `idempotency.test.js` | 5-10 min | Module functions in isolation |
| **Integration** | `payment-flow.integration.test.js` | 10-15 min | Full payment workflows |
| **Load** | `event-consistency-load.js` | 30-60 min | Concurrent stress scenarios |

---

## Running Tests by Category

### Unit Tests Only

```bash
# Run all unit tests
npm run test:step12:unit

# Run specific test
npm run test:step12:unit -- --match "*Lock*"

# Run with verbose output
npm run test:step12:unit -- --verbose

# Run and watch for changes
npm run test:step12:watch
```

#### Understanding Unit Test Output

```bash
$ npm run test:step12:unit

  generateIdempotencyKey: same input = same key
  ✔ Duration: 2ms

  acquireLock: creates lock for resource
  ✔ Duration: 3ms

  acquireLock: rejects concurrent lock on same resource
  ✔ Duration: 8ms

─────────────────────────────────────────────
  Passed: 14/14
  Total: 23ms
```

#### What Each Section Means

```
✔  = Test passed
✖  = Test failed
⏱  = Test timed out
```

### Integration Tests Only

```bash
# Run all integration tests
npm run test:step12:integration

# Run specific test scenario
npm run test:step12:integration -- --match "*concurrent payout*"

# Run with longer timeout (30 seconds)
npm run test:step12:integration -- --timeout=30s
```

#### Understanding Integration Test Output

```bash
$ npm run test:step12:integration

  concurrent payouts: only one Stripe transfer created
  ✔ Duration: 1234ms
    ├─ Stripe.transfers.create called: 1 time ✓
    ├─ Both payouts returned: same_transfer_id ✓
    └─ Cache hit ratio: 100% ✓

  webhook replay: same event processed once
  ✔ Duration: 456ms
    ├─ Event only recorded once: true ✓
    └─ Replay returned cached result: true ✓

─────────────────────────────────────────────
  Passed: 25/25
  Total: 12s
```

---

## Running Load Tests

### Basic Load Test (Recommended First)

```bash
# Run with default settings (50 VUs for 3.5 minutes)
npm run load-test:step12
```

**Expected to see**:
```
     checks.........................: 99.8% ✓
     data_received..................: 12 MB ■■■■
     data_sent.......................: 8.5 MB ■■■■
     http_req_duration...............: avg=234ms p(95)=456ms
     http_req_failed.................: 0.2%
     idempotency_cache_hits.........: 18234
     lock_contention_errors.........: 234
     payment_duplicates.............: 0 ⭐ (CRITICAL)
```

### Spike Test (Ramp Up/Down)

```bash
# Simulate traffic spike: 10 → 50 → 10 users
npm run load-test:step12:spike
```

**Timeline**:
```
Stage 1 (0-30s):   10 users ramping up
Stage 2 (30-90s):  50 users sustained
Stage 3 (90-120s): Ramp down to 10 users

Expected: System handles spike gracefully
```

### Stress Test (Heavy Load)

```bash
# Heavy stress: 200 concurrent users for 5 minutes
npm run load-test:step12:stress
```

**Warning**: This is very demanding. Only run on:
- Staging environment
- Machine with good resources
- When you can monitor it

### Custom Load Test

```bash
# Run with custom parameters
k6 run \
  --vus 100 \
  --duration 2m \
  --ramp-up 30s \
  backend/payments/__tests__/event-consistency-load.js
```

---

## Test Output Interpretation

### ✅ Successful Test Output

```bash
✔ All tests passing
✔ No console errors
✔ Execution time reasonable
✔ No database lock errors
✔ All assertions passed
```

Example:
```
Passed: 25/25 ✓
Skipped: 0
Failed: 0
Total Time: 12.3s
```

### ⚠️ Warning Signs (Not Failures Yet)

```bash
⏱ Test slower than expected
  → May indicate system under load
  → Acceptable if latency < threshold

⚠️ Lock contention: 2-5%
  → Some requests hitting locks
  → Acceptable rate
  → Consider increasing lock TTL if > 10%

⚠️ Cache hit ratio: 25-50%
  → Lower than optimal but working
  → Consider debugging request deduplication
  → Should be > 50% for good performance
```

### ❌ Critical Failures (STOP Everything)

```bash
✖ Payment duplicates > 0
  → DO NOT DEPLOY
  → Idempotency layer broken
  → Fix before proceeding

✖ Unit test failing
  → Core functionality broken
  → Fix before integration tests

✖ Stripe called > 1x for duplicate request
  → Locking mechanism failed
  → Prevents concurrent payment protection
  → DO NOT DEPLOY
```

---

## Detailed Test Run Examples

### Example 1: Running Unit Test for Locks

```bash
$ npm run test:step12:unit -- --match "*Lock*"

  acquireLock: creates lock for resource
  ✔ Lock acquired for resource_12345
  Duration: 3ms

  acquireLock: rejects concurrent lock on same resource
  ✔ Owner1 acquired lock
  ✔ Owner2 correctly rejected (would create duplicate)
  Duration: 8ms

  releaseLock: removes lock
  ✔ Lock released
  ✔ Can reacquire after release
  Duration: 5ms

  releaseLock: rejects wrong owner
  ✔ Owner2 cannot release Owner1's lock
  Duration: 4ms

─────────────────────────────────────────────
Passed: 4/4 ✓
These tests verify: Distributed locking prevents duplicate operations
```

### Example 2: Running Integration Test for Concurrent Payouts

```bash
$ npm run test:step12:integration -- --match "*concurrent payout*"

  concurrent payouts: only one Stripe transfer created
  ✔ Duration: 1254ms
  
  Details:
    VU 1: POST /api/payments/payout → 201 (transfer tr_abc123)
    VU 2: POST /api/payments/payout → 200 CACHED (transfer tr_abc123)
    
  Assertions:
    ✔ Stripe API called 1 time (not 2)
    ✔ Both responses have same transferId
    ✔ Second response 10x faster (cached)
    
  Safety Check:
    ✔ No duplicate transfers in Stripe account
    ✔ No duplicate records in database

  concurrent payouts: same result returned
  ✔ Duration: 456ms
    ✔ payout1.result.transferId === payout2.result.transferId

  concurrent payouts: second request waits for lock
  ✔ Duration: 523ms
    ✔ Timeout: 600ms (Request 1: 500ms + Request 2: 100ms ≠ 1000ms serial)

─────────────────────────────────────────────
Passed: 3/3 ✓
Critical Validation: NO DUPLICATE MONEY TRANSFERS POSSIBLE ✓
```

### Example 3: Running Load Test

```bash
$ npm run load-test:step12

k6 v0.50.0 (commit abc1234, built)
     data_received..................: 12 MB  ■■■■■■■■■■■
     data_sent.......................: 8.5 MB ■■■■■■■■
     http_req_blocked................: avg=1ms    min=0       max=5ms      p(95)=2ms    p(99)=4ms
     http_req_connecting.............: avg=2ms    min=0       max=8ms      p(95)=3ms    p(99)=5ms
     http_req_duration...............: avg=234ms  min=45ms    max=856ms    p(95)=456ms  p(99)=782ms
     http_req_failed.................: 0.2%    ✓ 45234 ✗ 89
     http_req_receiving.............: avg=12ms   min=2ms     max=89ms     p(95)=24ms   p(99)=45ms
     http_req_sending...............: avg=3ms    min=1ms     max=12ms     p(95)=5ms    p(99)=8ms
     http_req_tls_handshake.........: avg=0ms    min=0       max=0ms      p(95)=0ms    p(99)=0ms
     http_req_waiting...............: avg=219ms  min=32ms    max=845ms    p(95)=432ms  p(99)=756ms
     http_requests...................: 45323   1342.4/s
     iteration_duration..............: avg=2.3s   min=1.2s    max=8.9s     p(95)=3.2s   p(99)=5.1s
     
     idempotency_cache_hits.........: 18234 (cache hits detected)
     lock_contention_errors.........: 234 (0.5% - acceptable)
     payment_duplicates.............: 0 ⭐ (CRITICAL: MUST BE ZERO)

───────────────────────────────────────────────────────────────────
Legend:
  ✓ = Pass criteria met
  ✗ = Failed
  p(95) = 95th percentile (95% of requests faster than this)
  p(99) = 99th percentile (99% of requests faster than this)
```

**Interpretation**:
- ✅ `http_req_duration p(95)=456ms` - Good (< 500ms target)
- ✅ `http_req_failed: 0.2%` - Good (< 1% acceptable)
- ✅ `payment_duplicates: 0` - EXCELLENT (non-negotiable)
- ✅ `idempotency_cache_hits: 18234` - Good (shows caching working)

---

## Debugging Failed Tests

### Issue: "Lock contention test failed"

**Test Output**:
```bash
✖ acquireLock: rejects concurrent lock on same resource
  Assertion error: Lock should have been rejected
  Expected: false
  Got: true

  Details:
  Lock owner 1: ACQUIRED
  Lock owner 2: ACQUIRED (should have failed!)
```

**Troubleshooting Steps**:
```bash
# 1. Check idempotency-manager.js
cat backend/payments/idempotency-manager.js | grep -A 10 "acquireLock"

# 2. Verify UNIQUE constraint exists on operation_locks table
sqlite3 backend/store.db ".schema operation_locks"

# Expected output should show:
# UNIQUE(operationType, resourceId)

# 3. If constraint missing:
sqlite3 backend/store.db << 'EOF'
DROP TABLE operation_locks;
CREATE TABLE operation_locks (
  id TEXT PRIMARY KEY,
  operationType TEXT NOT NULL,
  resourceId TEXT NOT NULL,
  lockOwner TEXT NOT NULL,
  acquiredAt DATETIME DEFAULT CURRENT_TIMESTAMP,
  expiresAt DATETIME,
  UNIQUE(operationType, resourceId)
);
EOF

# 4. Rerun test
npm run test:step12:unit -- --match "*Lock*"
```

### Issue: "Payment duplicates detected in load test"

**Load Test Output**:
```bash
     payment_duplicates.............: 5 ❌ (Should be 0!)
```

**CRITICAL - DO NOT DEPLOY**

**Troubleshooting Steps**:
```bash
# 1. Check if Stripe transfers table has duplicates
sqlite3 backend/store.db \
  "SELECT contractId, milestoneId, COUNT(*) FROM escrow_transactions 
   GROUP BY contractId, milestoneId HAVING COUNT(*) > 1;"

# 2. If duplicates found, identify which operation failed
sqlite3 backend/store.db \
  "SELECT * FROM idempotency_keys 
   WHERE resourceId='payout_contract_X_milestone_Y' 
   ORDER BY createdAt DESC LIMIT 5;"

# 3. Check lock table
sqlite3 backend/store.db \
  "SELECT * FROM operation_locks WHERE resourceId LIKE '%mission%';"

# 4. Review payment-flow.integration.test.js concurrent test
less backend/payments/__tests__/payment-flow.integration.test.js

# 5. Fix in idempotent-payment-service.js - ensure:
#    a. Lock acquired BEFORE Stripe call
#    b. Lock released AFTER database write
#    c. Transaction wrapper used correctly

# 6. Rerun load test
npm run load-test:step12 --timeout=600000
```

### Issue: "Database is locked - error"

**Test Output**:
```bash
Error: database is locked
  at Database.exec (/node_modules/better-sqlite3/build/Release/better_sqlite3.node)
  at Test.t (idempotency.test.js:123)
```

**Troubleshooting Steps**:
```bash
# 1. Close any open database connections
npm run dev  # Stop server if running

# 2. Kill any locked process on port 3000
lsof -i :3000
kill -9 <PID>

# 3. Clean test database
rm -f backend/store.db

# 4. Reinitialize database
node backend/db/migrate.js --step12

# 5. Rerun test
npm run test:step12:unit
```

### Issue: "Memory limit exceeded during load test"

**Test Output**:
```bash
FATAL: Out of memory: The process has reached 1024 MB memory limit
```

**Troubleshooting Steps**:
```bash
# 1. Reduce test scale
npm run load-test:step12 -- --vus 10 --duration 1m

# 2. Or increase Node memory limit
NODE_OPTIONS="--max-old-space-size=2048" npm run load-test:step12

# 3. Monitor during test
# In another terminal:
watch -n 1 'ps aux | grep node | grep -v grep'

# 4. Check for memory leaks in code
# Look for: listeners not removed, timers not cleared, circular references
```

---

## Test Environment Variables

### Standard Environment

```bash
# .env file (create for testing)
STRIPE_SECRET_KEY=sk_test_123456...
STRIPE_PUBLIC_KEY=pk_test_123456...
REDIS_URL=redis://localhost:6379
DATABASE_URL=./backend/store.db
NODE_ENV=test
```

### Load Test Environment

```bash
# Load test specific
BASE_URL=http://localhost:3000
STRIPE_ENABLED=true
LOG_LEVEL=warn  # Reduce logging during load test
```

---

## Continuous Integration Setup

### GitHub Actions Workflow

Create `.github/workflows/step12-tests.yml`:

```yaml
name: Step 12 Tests

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main, develop]

jobs:
  unit-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '18'
      
      - run: npm ci
      - run: npm run test:step12:unit

  integration-tests:
    runs-on: ubuntu-latest
    services:
      redis:
        image: redis
        options: >-
          --health-cmd "redis-cli ping"
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
    
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
      - run: npm ci
      - run: npm run test:step12:integration

  load-tests:
    # Optional - usually not in CI due to time/resources
    # runs-on: ubuntu-latest
    # steps:
    #   - run: npm run load-test:step12
```

---

## Monitoring Tests During Development

### Watch Mode (Best for Development)

```bash
# Auto-rerun tests on file changes
npm run test:step12:watch

# Now edit payment-service.js in your editor
# Tests will rerun automatically whenever you save
```

### Real-time Monitoring

```bash
# Terminal 1: Run server
npm run dev

# Terminal 2: Run tests in watch mode
npm run test:step12:watch

# Terminal 3: Monitor metrics (optional)
watch -n 1 'curl -s http://localhost:3000/api/health/reconciliation | jq'
```

---

## Performance Benchmarking

### Baseline Measurements

Run these to establish baseline performance:

```bash
# Measure single operation
npm run test:step12:unit -- --match "performance*"
# Output: 1000 lookups should be < 100ms

# Measure concurrent operations
npm run test:step12:integration -- --match "*load*"
# Output: 50 concurrent ops should be < 2s

# Load test baseline
npm run load-test:step12
# Output: Record p95 latency, cache hit ratio
```

### Comparing Performance (Before/After Changes)

```bash
# Before optimization
git stash
npm run load-test:step12 > baseline.txt

# After optimization
git stash pop
npm run load-test:step12 > current.txt

# Compare
diff baseline.txt current.txt
```

---

## Test Report Summary

After running all tests, you should have:

1. **Unit Test Report** (5-10 min)
   - 14/14 passing
   - Coverage: > 90%
   - Execution time: < 10s

2. **Integration Test Report** (10-15 min)
   - 25/25 passing
   - No database errors
   - Payment duplicates: 0

3. **Load Test Report** (30-60 min)
   - p95 latency: 456ms (< 500ms ✓)
   - Error rate: 0.2% (< 1% ✓)
   - Payment duplicates: 0 ✓
   - Cache hit ratio: 65% (> 50% ✓)

**All tests passing = Ready for production deployment**

---

## Next Steps

1. ✅ Run `npm run test:step12` locally
2. ✅ Fix any failing tests
3. ✅ Review STEP_12_TESTING_CHECKLIST.md
4. ✅ Deploy to staging
5. ✅ Monitor for 24 hours
6. ✅ Deploy to production with confidence
