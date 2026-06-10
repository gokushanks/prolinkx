# STEP 12: Testing & Integration Checklist

## Executive Summary

This checklist guides you through testing Step 12 (Event Consistency) before production deployment.

**Completion Time**: ~8-12 hours  
**Test Files**: 4 new files (1,500+ lines)  
**Test Coverage**: Unit + Integration + Load (3 levels)

---

## Pre-Test Setup ⚙️

- [ ] Database migration complete: `node backend/db/migrate.js --step12`
- [ ] Server dependency installed: `npm install ava sinon`
- [ ] Stripe test keys configured: `STRIPE_SECRET_KEY=sk_test_...` in `.env`
- [ ] Redis running: `redis-cli ping` returns `PONG`
- [ ] Database cleaned: `npm run test:step12 --clean` (optional)

---

## Phase 1: Unit Tests (30-45 minutes) ✓

### 1.1 Idempotency Key Tests
```bash
npm run test:step12:unit -- --match "*generateIdempotencyKey*"
```

**Expected Output**:
```
✔ generateIdempotencyKey: same input = same key
✔ generateIdempotencyKey: different input = different key
✔ recordIdempotencyKeyAttempt: creates pending record
✔ recordIdempotencyKeyAttempt: rejects duplicate
✔ lookupIdempotencyKey: returns not found for missing key
✔ recordIdempotencyKeySuccess: persists result
✔ recordIdempotencyKeyFailure: marks as retryable

Passed: 7/7
```

- [ ] All 7 tests pass
- [ ] No database lock errors
- [ ] Execution time < 5 seconds

### 1.2 Distributed Lock Tests
```bash
npm run test:step12:unit -- --match "*Lock*"
```

**Expected Output**:
```
✔ acquireLock: creates lock for resource
✔ acquireLock: rejects concurrent lock on same resource
✔ releaseLock: removes lock
✔ releaseLock: rejects wrong owner

Passed: 4/4
```

**CRITICAL**: If "rejects concurrent lock" fails, Step 12 cannot prevent duplicate payments!

- [ ] All 4 tests pass
- [ ] Lock contention correctly prevented
- [ ] No false positives

### 1.3 Event Deduplication Tests
```bash
npm run test:step12:unit -- --match "*EventProcessed*"
```

**Expected Output**:
```
✔ recordEventDedup: registers event
✔ isEventProcessed: detects unprocessed events
✔ isEventProcessed: detects processed events
✔ markEventProcessed: persists result

Passed: 4/4
```

- [ ] All 4 tests pass
- [ ] Webhook replays correctly identified
- [ ] Cached results returned

### 1.4 Operation Wrapper Tests
```bash
npm run test:step12:unit -- --match "executeIdempotent*"
```

**Expected Output**:
```
✔ executeIdempotent: executes operation when not cached
✔ executeIdempotent: returns cached result on duplicate
✔ executeIdempotent: reports lock contention
✔ executeIdempotent: handles operation failure

Passed: 4/4
```

- [ ] All 4 tests pass
- [ ] Caching works correctly
- [ ] Lock contention reported properly

### 1.5 Performance Tests
```bash
npm run test:step12:unit -- --match "performance*"
```

**Expected Output**:
```
✔ performance: idempotency key lookup sub-millisecond
✔ performance: lock acquire/release sub-millisecond

Passed: 2/2
Performance:
  - 1000 lookups: 45ms (< 100ms threshold ✓)
  - 100 lock cycles: 234ms (< 500ms threshold ✓)
```

- [ ] All 2 tests pass
- [ ] Lookup time < 100ms for 1000 operations
- [ ] Lock operations < 500ms for 100 cycles

### 1.6 Run All Unit Tests
```bash
npm run test:step12:unit
```

- [ ] All ~25 unit tests pass
- [ ] Total execution time < 30 seconds
- [ ] No console errors
- [ ] Coverage > 90%

---

## Phase 2: Integration Tests (45-60 minutes) ✓

### 2.1 Concurrent Payout Tests
```bash
npm run test:step12:integration -- --match "*concurrent payout*"
```

**Expected Output**:
```
✔ concurrent payouts: only one Stripe transfer created
✔ concurrent payouts: same result returned
✔ concurrent payouts: second request waits for lock

Passed: 3/3
Key Metrics:
  - Stripe.transfers.create callCount: 1 (not 2!)
  - Concurrent execution time: 520ms (not 1000ms sequential)
  - Cache hit ratio: 100%
```

**CRITICAL VALIDATION**:
- [ ] Stripe called exactly **once** (not twice for concurrent requests)
- [ ] Both requests return same `transferId`
- [ ] No duplicate money transfers possible
- [ ] Second request completes within 2 seconds

### 2.2 Webhook Replay Tests
```bash
npm run test:step12:integration -- --match "*webhook replay*"
```

**Expected Output**:
```
✔ webhook replay: same event processed once
✔ webhook replay: third replay gets same result

Passed: 2/2
Key Metrics:
  - Events processed: 1 (not 3 for 3 replays!)
  - Replay detection: 100%
  - Cache effectiveness: 100%
```

**CRITICAL VALIDATION**:
- [ ] Same webhook processed exactly **once** (not 3x)
- [ ] Stripe webhooks won't create duplicate records
- [ ] Replays return cached result

### 2.3 Split-Brain Recovery Tests
```bash
npm run test:step12:integration -- --match "*split-brain*"
```

**Expected Output**:
```
✔ split-brain: Stripe succeeds, DB write fails, reconciliation fixes
✔ split-brain: orphaned Stripe transaction detected by reconciliation

Passed: 2/2
Key Metrics:
  - Operation marked for retry: true
  - Reconciliation detects orphan: true
  - Self-healing within 5 minutes: expected
```

- [ ] Payout marked as failed when DB disconnects
- [ ] Operation recorded in idempotency manager
- [ ] Orphaned transactions detected by reconciliation
- [ ] Eventually consistent recovery functioning

### 2.4 Refund Idempotency Tests
```bash
npm run test:step12:integration -- --match "*concurrent refund*"
```

**Expected Output**:
```
✔ concurrent refunds: only one Stripe refund created
✔ concurrent refunds: both get same refund ID

Passed: 2/2
```

- [ ] Refund Stripe API called exactly once
- [ ] Both requests return same `refundId`
- [ ] No duplicate refunds

### 2.5 Edge Cases & Load Tests
```bash
npm run test:step12:integration -- --match "*edge case*"
```

- [ ] Very large amounts handled correctly
- [ ] Rapid-fire requests generate unique keys
- [ ] Transaction isolation verified

### 2.6 Run All Integration Tests
```bash
npm run test:step12:integration
```

- [ ] All ~25 integration tests pass
- [ ] Total execution time < 60 seconds
- [ ] No database lock errors
- [ ] All critical validations passed

---

## Phase 3: Load Tests (1-2 hours) ⚡

### 3.1 Basic Load Test (50 concurrent users)
```bash
npm run load-test:step12
```

**Expected Output**:
```
     checks.........................: 99.8% ✓ 45234 ✗ 89
     http_req_duration...............: avg=234ms p(95)=456ms p(99)=782ms
     http_req_failed.................: 0.2%
     
     idempotency_cache_hits.........: 18234
     lock_contention_errors.........: 234 (0.5%)
     payment_duplicates.............: 0 ⭐ MUST BE 0
```

**CRITICAL THRESHOLDS**:
- [ ] `payment_duplicates`: **MUST be 0** (non-negotiable)
- [ ] `http_req_duration p(95)`: < 500ms ✓
- [ ] `http_req_failed`: < 0.1% ✓
- [ ] `lock_contention_errors`: < 2% ✓
- [ ] `idempotency_cache_hits`: > 50% ✓

### 3.2 Spike Test (10 → 50 → 10 users)
```bash
npm run load-test:step12:spike
```

**What it tests**: System behavior when traffic suddenly increases/decreases

**Expected metrics**:
```
     Stage 1 (10 VUs, 30s)
       - http_req_duration avg: 150ms
       - cache_hits: 5000
     
     Stage 2 (50 VUs, 60s)
       - http_req_duration avg: 234ms (acceptable increase)
       - cache_hits: 18000
       - lock_contention: < 2%
     
     Stage 3 (down to 10 VUs, 30s)
       - http_req_duration avg: 140ms (back to normal)
```

- [ ] Spike doesn't cause cascading failures
- [ ] Error rate stays within threshold
- [ ] System recovers on downspike

### 3.3 Stress Test (200 concurrent users)
```bash
npm run load-test:step12:stress
```

**What it tests**: System behavior under extreme load

**Expected behavior**:
- Request latency increases (acceptable)
- Error rate may increase but must stay < 1%
- **Payment duplicates MUST stay 0**

**Acceptable results**:
```
     http_req_duration p(95): < 1000ms
     http_req_failed: < 1%
     payment_duplicates: 0 ⭐
     lock_contention: < 5%
```

- [ ] Stress handled gracefully
- [ ] No payment duplicates under stress
- [ ] System doesn't crash

### 3.4 Load Test Interpretation

| Metric | Value | Status | Action |
|--------|-------|--------|--------|
| `payment_duplicates` | 0 | ✅ PASS | Proceed |
| `payment_duplicates` | > 0 | ❌ FAIL | STOP - Fix idempotency layer |
| `http_req_failed` | 0.05% | ✅ PASS | Proceed |
| `http_req_failed` | > 1% | ⚠️ WARNING | Investigate errors |
| `lock_contention_errors` | 0.5% | ✅ PASS | Proceed |
| `lock_contention_errors` | > 5% | ⚠️ WARNING | May need longer lock TTL |
| `idempotency_cache_hits` | 65% | ✅ PASS | Proceed |
| `idempotency_cache_hits` | < 25% | ⚠️ WARNING | Investigate cache miss rate |

---

## Phase 4: Validation & Monitoring (30-45 minutes) 📊

### 4.1 Health Check Endpoint
```bash
curl http://localhost:3000/api/health/reconciliation
```

**Expected response**:
```json
{
  "status": "healthy",
  "failedWebhooks": 0,
  "pendingOperations": 0,
  "duplicatePayments": 0,
  "lastReconciliation": "2024-01-15T10:30:00Z",
  "uptime": 3600000
}
```

- [ ] Endpoint responds with 200 status
- [ ] All metrics initialized
- [ ] No failed webhooks pending

### 4.2 Database Schema Validation
```bash
sqlite3 backend/store.db ".schema idempotency_keys"
sqlite3 backend/store.db ".schema event_deduplication"
sqlite3 backend/store.db ".schema operation_locks"
```

**Expected**:
```sql
CREATE TABLE idempotency_keys (
  ...
  UNIQUE(operationType, resourceId)  ⭐ Must have UNIQUE constraint
)
```

- [ ] All 3 tables exist
- [ ] UNIQUE constraints in place
- [ ] Indices created for performance

### 4.3 Server Startup with Reconciliation
```bash
npm run dev
```

**Expected log output**:
```
[14:30:00] Server listening on port 3000
[14:30:00] Idempotency system initialized
[14:30:00] Event deduplication ready
[14:30:00] Reconciliation service started (5-minute interval)
[14:30:00] Health check endpoint registered
```

- [ ] Server starts without errors
- [ ] Reconciliation service running
- [ ] No database errors in logs
- [ ] Health endpoint accessible

### 4.4 Monitoring Dashboard (Optional)
If you've set up monitoring dashboard:
```bash
curl http://localhost:3000/api/dashboard/reconciliation
```

- [ ] Dashboard loads
- [ ] Real-time metrics updating
- [ ] Payment duplicate counter at 0

---

## Phase 5: Deployment Readiness Checklist 🚀

### 5.1 Code Quality
- [ ] All tests passing (unit + integration + load)
- [ ] No console warnings/errors
- [ ] Code coverage > 90%
- [ ] No hardcoded test data in production code

### 5.2 Database
- [ ] Migration script tested on staging
- [ ] Backup taken before migration
- [ ] Indices verified for performance
- [ ] No missing foreign keys

### 5.3 Configuration
- [ ] Lock TTL values appropriate (30-60s)
- [ ] Reconciliation interval set (5 minutes)
- [ ] Max retry attempts set (5)
- [ ] All environment variables configured

### 5.4 Error Handling
- [ ] Network timeouts handled
- [ ] Database errors trigger reconciliation
- [ ] Stripe API errors logged
- [ ] User sees appropriate error messages

### 5.5 Monitoring & Alerts
- [ ] Health endpoint monitored
- [ ] Payment duplicate counter monitored (alert if > 0)
- [ ] Failed webhooks monitored (alert if increasing)
- [ ] Lock contention monitored
- [ ] PagerDuty/Sentry integration ready

### 5.6 Documentation
- [ ] STEP_12_TESTING_GUIDE.md reviewed
- [ ] STEP_12_QUICK_START.md reviewed
- [ ] STEP_12_EVENT_CONSISTENCY.md reviewed
- [ ] Team trained on new monitoring

---

## Phase 6: Production Deployment (2-4 hours) 🌍

### 6.1 Staged Rollout (Day 1)
```bash
# 1. Deploy to Dev (already tested)
npm run deploy:dev

# 2. Deploy to Staging
npm run deploy:staging
npm run test:step12 --env=staging

# 3. Load test staging
npm run load-test:step12:stress --baseUrl=staging.example.com
```

- [ ] Dev deployment successful
- [ ] Staging tests passing
- [ ] Staging load tests successful
- [ ] No payment duplicates detected

### 6.2 Canary Rollout (Day 2-3)
```bash
# Deploy to 25% of production
npm run deploy:prod --canary=0.25

# Monitor for 2 hours
npm run monitor:payments --duration=2h

# If successful, expand to 50%
npm run deploy:prod --canary=0.50
```

- [ ] 25% canary deployment successful
- [ ] No errors in 2-hour monitoring window
- [ ] Payment metrics normal
- [ ] Expand to 50% if healthy

### 6.3 Full Production Rollout (Day 4)
```bash
# Deploy to 100%
npm run deploy:prod --canary=1.0

# Monitor for 24 hours
npm run monitor:payments --duration=24h
```

- [ ] Full production deployment
- [ ] 24-hour monitoring shows no issues
- [ ] Payment duplicate counter: 0
- [ ] Error rates normal

### 6.4 Rollback Plan (If Issues Found)
```bash
# If payment duplicates detected:
npm run deploy:prod --target=previous --rollback=true

# Verify rollback
curl http://api.example.com/health/reconciliation
```

- [ ] Rollback executed in < 5 minutes
- [ ] System returns to previous state
- [ ] All payments consistent
- [ ] Investigation initiated

---

## Test Execution Summary

### Command Quick Reference
```bash
# Run all tests (recommended)
npm run test:step12

# Individual test suites
npm run test:step12:unit          # Unit tests (5 min)
npm run test:step12:integration   # Integration tests (10 min)

# Load tests
npm run load-test:step12          # Basic (3 min)
npm run load-test:step12:spike    # Spike (3 min)
npm run load-test:step12:stress   # Stress (5 min)

# Watch mode (for development)
npm run test:step12:watch
```

### Expected Total Test Time
- **Unit Tests**: 5-10 minutes
- **Integration Tests**: 10-15 minutes
- **Load Tests**: 30-60 minutes
- **Total with monitoring**: 2-3 hours

---

## Success Criteria (Must-Pass)

❌ **STOP deployment if any of these fail**:
- [ ] Payment duplicates counter > 0
- [ ] Any unit test fails
- [ ] Any critical integration test fails
- [ ] Stripe API called > 1x for duplicate requests
- [ ] Database migration fails
- [ ] Server won't start with new schema

✅ **Safe to deploy if all of these pass**:
- [ ] All unit tests passing
- [ ] All integration tests passing
- [ ] Load test: no duplicates, error rate < 0.1%
- [ ] Health endpoint returning 200
- [ ] Reconciliation service running
- [ ] Database schema verified
- [ ] Monitoring alerts configured

---

## Next Steps After Deployment

1. **Hour 1-2**: Active monitoring, ready to rollback
2. **Day 1**: Verify no payment issues, check error logs
3. **Week 1**: Monitor payment metrics, validate eventual consistency
4. **Week 2**: Review reconciliation stats, optimize if needed
5. **Month 1**: Full validation of no duplicate payments across all transactions

---

## Support & Troubleshooting

**Lock contention too high?** → Increase lock TTL in idempotency-manager.js  
**Cache hit ratio low?** → Verify idempotency keys are deterministic  
**Payment duplicates detected?** → STOP - Don't deploy, fix idempotency wrapper  
**Database locked?** → Restart server: `npm run dev`  
**Tests timing out?** → Check Redis connection, increase timeout  

See **STEP_12_TESTING_GUIDE.md** for detailed troubleshooting.

---

## Final Checklist

- [ ] All tests passing (unit, integration, load)
- [ ] Metrics validated (no duplicates, latency OK)
- [ ] Monitoring configured
- [ ] Database migrated
- [ ] Team trained
- [ ] Rollback plan documented
- [ ] Ready for production deployment

**Status**: ⏳ Ready for Testing Phase 1 (Unit Tests)
