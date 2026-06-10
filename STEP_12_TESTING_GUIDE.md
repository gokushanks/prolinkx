# STEP 12: Event Consistency - Comprehensive Testing Guide

## Overview

This guide documents the complete test suite for Step 12 (Event Consistency layer). Tests are organized into three levels:
1. **Unit Tests** - Individual component functionality
2. **Integration Tests** - Payment workflow scenarios  
3. **Load Tests** - Concurrent stress scenarios

---

## Quick Start

### Run All Step 12 Tests
```bash
npm run test:step12
```

### Run Unit Tests Only
```bash
npm run test:step12:unit
```

### Run Integration Tests Only
```bash
npm run test:step12:integration
```

### Run Load Tests
```bash
npm run load-test:step12
```

### Watch Mode (Auto-rerun on file changes)
```bash
npm run test:step12:watch
```

---

## Unit Tests (idempotency.test.js)

### What They Test
- Idempotency key generation (determinism, uniqueness)
- Lock acquisition and release (single + concurrent)
- Event deduplication (replay detection)
- High-level operation wrapper
- Caching behavior

### Test Suites

#### IDEMPOTENCY KEY TESTS (8 tests)
```bash
npm run test:step12:unit -- --match "*generateIdempotencyKey*"
```

| Test | Purpose | What It Checks |
|------|---------|-----------------|
| `same input = same key` | Determinism | SHA256 hash produces identical key for identical input |
| `different input = different key` | Uniqueness | Different data produces different idempotency keys |
| `recordIdempotencyKeyAttempt: creates pending record` | Record Creation | Pending status set on first attempt |
| `recordIdempotencyKeyAttempt: rejects duplicate` | Duplicate Detection | UNIQUE constraint prevents re-insertion |
| `lookupIdempotencyKey: returns not found` | Cache Miss | Missing key returns null |
| `recordIdempotencyKeySuccess: persists result` | Success Persistence | Result JSON stored and retrievable |
| `recordIdempotencyKeyFailure: marks as retryable` | Failure Tracking | Failed status allows retry logic |

#### DISTRIBUTED LOCKING TESTS (4 tests)
```bash
npm run test:step12:unit -- --match "*Lock*"
```

| Test | Purpose | What It Checks |
|------|---------|-----------------|
| `acquireLock: creates lock for resource` | Lock Creation | Lock successfully acquired |
| `acquireLock: rejects concurrent lock` | **CRITICAL** | Second owner cannot hold lock on same resource |
| `releaseLock: removes lock` | Lock Release | Lock successfully deleted |
| `releaseLock: rejects wrong owner` | Ownership | Only lock owner can release |

#### EVENT DEDUPLICATION TESTS (4 tests)
```bash
npm run test:step12:unit -- --match "*EventProcessed*"
```

| Test | Purpose | What It Checks |
|------|---------|-----------------|
| `recordEventDedup: registers event` | Event Registration | Event ID tracked |
| `isEventProcessed: detects unprocessed events` | Unprocessed Check | New events return `isProcessed=false` |
| `isEventProcessed: detects processed events` | Processed Check | Marked events return `isProcessed=true` |
| `markEventProcessed: persists result` | Result Persistence | Result JSON stored for quick replay response |

#### OPERATION WRAPPER TESTS (4 tests)
```bash
npm run test:step12:unit -- --match "executeIdempotent*"
```

| Test | Purpose | What It Checks |
|------|---------|-----------------|
| `executeIdempotent: executes operation when not cached` | Fresh Execution | Operation called, result stored |
| `executeIdempotent: returns cached result on duplicate` | **CRITICAL** | Duplicate request returns cached result without calling operation |
| `executeIdempotent: reports lock contention` | Lock Failure | Returns `lockContention=true` when lock held by other owner |
| `executeIdempotent: handles operation failure` | Error Handling | Marks as failed, allows retry |

#### PERFORMANCE TESTS (2 tests)
```bash
npm run test:step12:unit -- --match "performance*"
```

| Test | Purpose | Threshold |
|------|---------|-----------|
| `idempotency key lookup sub-millisecond` | Lookup Speed | 1000 lookups < 100ms |
| `lock acquire/release sub-millisecond` | Lock Speed | 100 lock cycles < 500ms |

### Running Specific Test Groups
```bash
# Lock tests only
npm run test:step12:unit -- --match "*Lock*"

# Caching tests only
npm run test:step12:unit -- --match "*cached*"

# Performance tests only
npm run test:step12:unit -- --match "performance*"
```

### Understanding Test Output
```
✔ generateIdempotencyKey: same input = same key
  Duration: 2ms
  
✖ acquireLock: rejects concurrent lock on same resource
  Assertion error: Lock should have been rejected
  Expected: false
  Got: true
```

---

## Integration Tests (payment-flow.integration.test.js)

### What They Test
- Concurrent payout requests (multiple users trying to pay same milestone)
- Webhook replay attacks (same event delivered 3x)
- Split-brain recovery (Stripe succeeds, DB fails)
- Refund idempotency
- Edge cases (large amounts, rapid-fire requests)

### Test Suites

#### CONCURRENT PAYOUT TESTS (3 tests)
```bash
npm run test:step12:integration -- --match "*concurrent payout*"
```

**Test 1: Only One Stripe Transfer**
- Setup: Two concurrent payout requests to same milestone
- Expected: Stripe `transfers.create()` called exactly once
- Verification: Second request gets cached result
- **Critical for**: Preventing duplicate money transfers

```javascript
// Simulated scenario
const payout1 = payoutToFreelancer(contractId, milestoneId, userId);
const payout2 = payoutToFreelancer(contractId, milestoneId, userId);

// Assert: stripe.transfers.create.callCount === 1
```

**Test 2: Same Result Returned**
- Setup: Concurrent payouts to same milestone
- Expected: Both return identical Stripe transfer ID
- Verification: `payout1.result.transferId === payout2.result.transferId`

**Test 3: Second Request Waits for Lock**
- Setup: First request delayed 500ms (simulating Stripe latency)
- Expected: Total time < 600ms (not 1000ms for sequential)
- Verification: Concurrent execution confirmed

#### WEBHOOK REPLAY TESTS (2 tests)
```bash
npm run test:step12:integration -- --match "*webhook replay*"
```

**Test 1: Same Event Processed Once**
- Setup: Same webhook event delivered 3x
- Expected: Escrow deposit recorded only once
- Verification: Event marked as processed after first delivery

**Test 2: Third Replay Gets Same Result**
- Setup: One webhook delivered 3x with 100ms intervals
- Expected: All 3 deliveries return identical result
- Verification: Cached response on retries

#### SPLIT-BRAIN RECOVERY TESTS (2 tests)
```bash
npm run test:step12:integration -- --match "*split-brain*"
```

**Test 1: Stripe Succeeds, DB Fails, Reconciliation Fixes**
- Setup: Mock Stripe success but DB write failure
- Expected: 
  - Payout operation fails (DB error)
  - Operation recorded in idempotency manager
  - Reconciliation service will retry
- Verification: Failed webhook added to queue

**Test 2: Orphaned Transaction Detection**
- Setup: Stripe returns transfer not in DB
- Expected: Reconciliation detects orphaned transaction
- Verification: Alert generated for manual review
- **Critical for**: Eventually consistent recovery

#### REFUND IDEMPOTENCY TESTS (2 tests)
```bash
npm run test:step12:integration -- --match "*concurrent refund*"
```

**Test 1: Only One Stripe Refund**
- Setup: Two concurrent refund requests
- Expected: Stripe `refunds.create()` called once
- Verification: Second gets cached result

**Test 2: Both Get Same Refund ID**
- Setup: Identical refund requests
- Expected: Both return same refund ID
- Verification: No duplicate refunds created

#### EDGE CASE TESTS (2 tests)
```bash
npm run test:step12:integration -- --match "*edge case*"
```

| Test | Scenario | Expected |
|------|----------|----------|
| Operation expires and retries allowed | 1-second TTL, then lookup after expiry | `isExpired=true`, can retry |
| Transaction with very large amount | $9,999,999.99 transfer | Succeeds or rejected with clear error |

#### TRANSACTION ISOLATION TEST (1 test)
```bash
npm run test:step12:integration -- --match "*transaction isolation*"
```

- Setup: Two concurrent database transactions
- Expected: Both complete successfully without conflicts
- Verification: No serialization errors

#### PERFORMANCE LOAD TESTS (2 tests)
```bash
npm run test:step12:integration -- --match "load*"
```

| Test | Operations | Threshold |
|------|-----------|-----------|
| 50 concurrent idempotent ops | Create 50 unique operations concurrently | < 2 seconds total, all succeed |
| 1000 idempotency key lookups | Rapid sequential lookups | < 200ms |

### Running Full Integration Suite
```bash
npm run test:step12:integration
```

### Expected Output
```
✔ concurrent payouts: only one Stripe transfer created (1234ms)
✔ concurrent payouts: same result returned (456ms) 
✔ concurrent payouts: second request waits for lock (523ms)
✔ webhook replay: same event processed once (234ms)
✔ split-brain: Stripe succeeds, DB write fails, reconciliation fixes (567ms)
...
Passed: 25/25
```

---

## Load Tests (event-consistency-load.js)

### What They Test
- 10-50 concurrent virtual users
- Idempotency cache hit ratio
- Lock contention rate under load
- Payment latency with concurrent operations
- Webhook throughput

### Test Scenarios

#### 1. Concurrent Payouts
- **VUs**: 50 concurrent
- **Operations**: Each VU makes 2 payout requests (first + retry)
- **Measures**: 
  - First request latency
  - Retry latency (should be faster due to cache)
  - Cache hit ratio
- **Pass Criteria**: 
  - p95 latency < 500ms
  - Cache hits > 50%

#### 2. Webhook Replays
- **VUs**: 50 concurrent
- **Operations**: Each VU sends same webhook 3x
- **Measures**:
  - Initial event latency
  - Replay latency (should be sub-100ms due to cache)
- **Pass Criteria**:
  - Replays 50% faster than initial
  - p99 latency < 1000ms

#### 3. Concurrent Refunds
- **VUs**: 50 concurrent
- **Operations**: Each VU makes 2 refund requests (first + retry)
- **Measures**:
  - Refund creation latency
  - Cache effectiveness
- **Pass Criteria**:
  - Refund success rate > 99%
  - Duplicates = 0

#### 4. Lock Contention
- **VUs**: 50 concurrent
- **Operations**: All VUs try payout on **same** milestone
- **Measures**:
  - Lock contention frequency
  - Wait times
- **Pass Criteria**:
  - Lock contention < 5%
  - No failures (429 handled gracefully)

#### 5. Cache Effectiveness
- **VUs**: 50 concurrent
- **Operations**: Each VU runs same operation 10 times
- **Measures**:
  - Cache hit ratio
  - Speedup factor
- **Pass Criteria**:
  - Cache hit ratio > 50%
  - Subsequent calls 50%+ faster

### Running Load Tests

```bash
# Basic load test (50 VUs, 4 minutes)
npm run load-test:step12

# Spike test (ramp to 50, hold, ramp down)
npm run load-test:step12:spike

# Stress test (200 VUs, 5 minutes)
npm run load-test:step12:stress
```

### Load Test Output

```
     checks.........................: 99.8% ✓ 45234 ✗ 89
     data_received..................: 12 MB ■■■■ 1.2MB/s
     data_sent.......................: 8.5 MB ■■■■ 850KB/s
     http_req_duration...............: avg=234ms p(95)=456ms p(99)=782ms
     http_req_failed.................: 0.2% ✓ 50 ✗ 24950
     
     idempotency_cache_hits.........: 18234 (cache hits on retries)
     lock_contention_errors.........: 234 (0.5% of requests)
     payment_duplicates.............: 0 (!!!CRITICAL - must be 0)
```

### Interpreting Load Test Results

| Metric | Good | Warning | Bad |
|--------|------|---------|-----|
| `http_req_duration p(95)` | < 500ms | 500-1000ms | > 1000ms |
| `http_req_failed` | < 0.1% | 0.1-1% | > 1% |
| `lock_contention_errors` | < 2% | 2-5% | > 5% |
| `payment_duplicates` | 0 | **Any > 0 is CRITICAL** | Any > 0 |
| `idempotency_cache_hits` | > 50% | 25-50% | < 25% |

---

## Test Database Setup

### Initialize Test Database
```bash
# Automatically done on first test run, but can be manual:
node backend/db/migrate.js --test
```

### Database Schema for Tests
The tests use 3 new tables:

```sql
-- Idempotency key tracking
CREATE TABLE idempotency_keys (
  id TEXT PRIMARY KEY,
  operationType TEXT NOT NULL,
  resourceId TEXT NOT NULL,
  requestHash TEXT NOT NULL,
  status TEXT DEFAULT 'pending',  -- pending, successful, failed
  result TEXT,  -- JSON
  createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
  completedAt DATETIME,
  expiresAt DATETIME,  -- 24-hour TTL
  retryCount INTEGER DEFAULT 0,
  lastError TEXT,
  UNIQUE(operationType, resourceId)
);

-- Stripe event deduplication
CREATE TABLE event_deduplication (
  id TEXT PRIMARY KEY,
  eventType TEXT NOT NULL,
  eventId TEXT NOT NULL,
  externalId TEXT,
  status TEXT DEFAULT 'processing',  -- processing, processed
  result TEXT,  -- JSON
  processedAt DATETIME,
  expiresAt DATETIME,  -- 24-hour TTL
  UNIQUE(eventType, eventId)
);

-- Distributed lock table
CREATE TABLE operation_locks (
  id TEXT PRIMARY KEY,
  operationType TEXT NOT NULL,
  resourceId TEXT NOT NULL,
  lockOwner TEXT NOT NULL,
  acquiredAt DATETIME DEFAULT CURRENT_TIMESTAMP,
  expiresAt DATETIME,
  UNIQUE(operationType, resourceId)
);
```

### Cleanup Test Data
Tests automatically clean up after themselves, but to manually clean:

```bash
# Delete test records older than 1 day
node -e "
const db = require('./backend/db');
db.prepare('DELETE FROM idempotency_keys WHERE createdAt < datetime(\"now\", \"-1 day\")').run();
db.prepare('DELETE FROM event_deduplication WHERE createdAt < datetime(\"now\", \"-1 day\")').run();
db.prepare('DELETE FROM operation_locks WHERE acquiredAt < datetime(\"now\", \"-1 hour\")').run();
"
```

---

## Troubleshooting Tests

### Issue: "Database is locked"
**Cause**: Previous test didn't close database connection
**Solution**:
```bash
# Restart server
npm run dev

# Or kill locked process
lsof -i :3000
kill -9 <PID>
```

### Issue: "Lock contention too high"
**Cause**: System too slow for concurrent tests
**Solution**:
```bash
# Run with fewer VUs
k6 run --vus 10 backend/payments/__tests__/event-consistency-load.js

# Or increase lock timeout in idempotency-manager.js:
// Change from 30s to 60s
const LOCK_TTL = 60;
```

### Issue: "Cache hit ratio low"
**Cause**: Requests using different request IDs
**Solution**: Verify idempotency key is deterministic:
```bash
npm run test:step12:unit -- --match "same input = same key"
```

### Issue: "Payment duplicates detected!"
**Cause**: **CRITICAL** - Idempotency layer failing
**Solution**:
1. Check operation wrapper: `executeIdempotent()` must acquire lock BEFORE operation
2. Check lock release: Must use `releaseLock()` after operation
3. Check database: Ensure UNIQUE constraint on (operationType, resourceId)

---

## Test Fixtures & Utilities

### Using Test Utilities

```javascript
// Create test contract
const { contractId, milestoneId } = TestFixtures.createTestContract(
  'contract_123',
  'milestone_456',
  'ACTIVE'
);

// Generate consistent test data
const payoutData = TestHelpers.generatePayoutData({
  amount: 10000,
  contractId
});

// Verify no duplicates
PaymentAssertions.verifyNoDuplicates(stripe.transfers.create, 1);

// Measure latency
const { result, latency } = await TestHelpers.measureLatency(
  () => executePayment(payoutData),
  'payment execution'
);

console.log(`Payment completed in ${latency}ms`);
```

### Available Test Utilities

| Utility | Purpose | Usage |
|---------|---------|-------|
| `TestFixtures.createTestContract()` | Create test data | `createTestContract(id, milestoneId)` |
| `TestHelpers.generatePayoutData()` | Generate consistent test data | `generatePayoutData({ amount: 5000 })` |
| `TestHelpers.generateWebhookPayload()` | Create webhook test data | `generateWebhookPayload('payment_intent.succeeded')` |
| `TestHelpers.waitFor()` | Wait for condition | `waitFor(() => isProcessed, 5000)` |
| `TestHelpers.runConcurrent()` | Run concurrent operations | `runConcurrent((i) => operation(i), 10)` |
| `PaymentAssertions.verifyNoDuplicates()` | Assert no Stripe duplicates | `verifyNoDuplicates(stub, 1)` |

---

## CI/CD Integration

### GitHub Actions Example
```yaml
name: Step 12 Tests

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '18'
      
      - run: npm ci
      - run: npm run test:step12:unit
      - run: npm run test:step12:integration
      - run: npm run load-test:step12 --timeout=600000
```

---

## Performance Benchmarks

### Expected Performance (Single Server)

| Operation | Latency | Throughput |
|-----------|---------|-----------|
| Idempotency key lookup | < 1ms | > 10k/sec |
| Lock acquire | 1-5ms | 1-5k/sec |
| Payout (first time) | 100-300ms | 3-10/sec |
| Payout (cached) | 10-50ms | 20-100/sec |
| Webhook (first time) | 50-150ms | 7-20/sec |
| Webhook (cached/replay) | 5-30ms | 30-200/sec |

### Load Test Targets

| Metric | Target | Absolute Max |
|--------|--------|--------------|
| Concurrent users | 50 | 100 |
| Payout success rate | > 99.5% | Must not drop below 99% |
| Payment duplicates | 0 | **MUST be 0** |
| Error rate | < 0.1% | < 1% |
| p95 latency | < 500ms | < 1000ms |

---

## Next Steps

1. **Run all tests**: `npm run test:step12`
2. **Fix any failures**: Check troubleshooting section above
3. **Review coverage**: Run tests with coverage reporter
4. **Load test**: `npm run load-test:step12` with production-like data
5. **Production deployment**: Follow STEP_12_QUICK_START.md deployment checklist
