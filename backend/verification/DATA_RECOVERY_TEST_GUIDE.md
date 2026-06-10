# Phase 11 Step 10 — Data Recovery Test Framework
## Production-Grade Resilience Validation

### 📋 Overview

Data recovery testing validates system resilience by simulating real-world failure scenarios. This ensures ProlinkX can recover cleanly from:

- **Database crashes** during critical operations
- **Webhook duplications** that could corrupt state
- **Partial transactions** interrupted mid-way
- **Connection pool exhaustion** under heavy load
- **Ledger inconsistencies** after system restart
- **Blockchain state corruption** and recovery

---

## 🧪 Test Categories

### Test 1: Database Crash During Payout

**Scenario**: Database connection lost mid-transaction

**What it tests**:
1. Transaction creation with database connection
2. Simulated connection loss
3. State recovery from incomplete transaction
4. Audit log preservation during crash

**Expected behavior**:
- Transaction record exists after crash
- Transaction in `PENDING` or `CREATED` state
- Full audit logs exist for recovery
- System can cleanly retry operation

**How it works**:
```javascript
const simulator = new DataRecoverySimulator();
await simulator.testDatabaseCrashDuringPayout();
// Result: {
//   status: 'PASSED',
//   transactionId: 'txn-xxx',
//   recoveredState: 'PENDING',
//   auditLogsFound: 3
// }
```

---

### Test 2: Webhook Duplication

**Scenario**: Payment processor sends same webhook twice

**What it tests**:
1. First webhook processing
2. Identical webhook duplication
3. Idempotency check (only 1 transaction created)
4. Webhook event deduplication

**Expected behavior**:
- Both webhook calls succeed
- Only one transaction created
- System uses external event ID for deduplication
- No duplicate charges or ledger entries

**How it works**:
```javascript
const simulator = new DataRecoverySimulator();
await simulator.testWebhookDuplication();
// Result: {
//   status: 'PASSED',
//   webhookEventId: 'evt-xxx',
//   transactionsCreated: 1,  // NOT 2!
//   idempotent: true
// }
```

---

### Test 3: Partial Transaction Recovery

**Scenario**: Payout initiated but Stripe call fails mid-way

**What it tests**:
1. Transaction initiated successfully
2. Operation fails at specific step
3. Transaction left in recoverable state
4. System can retry from failure point

**Expected behavior**:
- Transaction created even though operation failed
- Transaction state is `FAILED`, `PENDING`, or `ERROR` (not corrupted)
- Original transaction data preserved
- Retry mechanism can recover transaction

**How it works**:
```javascript
const simulator = new DataRecoverySimulator();
await simulator.testPartialTransaction();
// Result: {
//   status: 'PASSED',
//   transactionId: 'txn-xxx',
//   recoveredState: 'FAILED',
//   canRetry: true
// }
```

---

### Test 4: Connection Pool Exhaustion

**Scenario**: Database connection pool depleted under load

**What it tests**:
1. Massive concurrent query load (50+ queries)
2. Connection pool handling
3. Graceful degradation
4. Automatic recovery after wait

**Expected behavior**:
- Some queries succeed, some timeout gracefully
- No connection pool deadlock
- System recovers after brief delay
- Subsequent queries work normally

**How it works**:
```javascript
const simulator = new DataRecoverySimulator();
await simulator.testConnectionPoolRecovery();
// Result: {
//   status: 'PASSED',
//   successfulQueries: 47,
//   failedQueries: 3,       // Graceful failures only
//   recoveredAfterWait: true
// }
```

---

### Test 5: Ledger Consistency After Crash

**Scenario**: System restart - verify financial ledger stays consistent

**What it tests**:
1. Ledger state before crash
2. Simulated system restart/connection loss
3. Ledger state after restart
4. Consistency verification (counts match across tables)

**Expected behavior**:
- Ledger state identical before and after
- No zombie transactions
- All contracts have matching transaction counts
- Escrow balances correct

**How it works**:
```javascript
const simulator = new DataRecoverySimulator();
await simulator.testLedgerConsistencyAfterCrash();
// Result: {
//   status: 'PASSED',
//   initialConsistent: true,
//   afterCrashConsistent: true,
//   ledgerMatch: true
// }
```

---

### Test 6: Blockchain State Recovery

**Scenario**: Verify on-chain transactions can be recovered after restart

**What it tests**:
1. Retrieves recent blockchain transactions
2. Verifies each can be looked up on-chain
3. Ensures blockchain state accessible after restart
4. Validates transaction hashes persist

**Expected behavior**:
- All transactions have blockchain hashes
- Hashes can be looked up on-chain
- Transaction details retrieve successfully
- No missing or orphaned blockchain records

**How it works**:
```javascript
const simulator = new DataRecoverySimulator();
await simulator.testBlockchainStateRecovery();
// Result: {
//   status: 'PASSED',
//   transactionsVerified: 5,
//   allRecoverable: true
// }
```

---

## 🚀 Usage Guide

### Running Individual Tests

```bash
# Test database crash recovery
POST /api/admin/recovery-tests/run/database-crash
Headers: X-Admin-Key: <admin-key>

# Response:
{
  "test": "database-crash",
  "result": {
    "status": "PASSED",
    "transactionId": "txn-123",
    "recoveredState": "PENDING",
    "auditLogsFound": 3
  }
}
```

### Available Tests

```
POST /api/admin/recovery-tests/run/:testName

testName values:
- database-crash
- webhook-duplication
- partial-transaction
- connection-pool
- ledger-consistency
- blockchain-state
```

### Running Full Test Suite

```bash
POST /api/admin/recovery-tests/run-all
Headers: X-Admin-Key: <admin-key>

# Response:
{
  "suite": "full-recovery-tests",
  "report": {
    "timestamp": "2024-01-15T10:30:00Z",
    "summary": {
      "totalTests": 6,
      "passed": 6,
      "failed": 0,
      "status": "ALL_PASSED"
    },
    "statistics": {
      "testsRun": 6,
      "testsPassed": 6,
      "testsFailed": 0,
      "failuresSimulated": 6,
      "recoveredSuccessfully": 6
    },
    "results": [
      {
        "name": "Database Crash During Payout",
        "status": "PASSED",
        "details": { ... }
      },
      ...
    ]
  }
}
```

### Simulating Specific Scenarios

#### Simulate Database Crash

```bash
POST /api/admin/recovery-tests/simulate-crash
Headers: X-Admin-Key: <admin-key>
Body: {
  "contractId": "contract-123"  // optional
}

# Response:
{
  "test": "simulate-crash",
  "status": "PASSED",
  "stateBeforeCrash": { ... },
  "stateAfterRecovery": { ... },
  "consistent": true
}
```

#### Simulate Webhook Duplication

```bash
POST /api/admin/recovery-tests/webhook-duplicate
Headers: X-Admin-Key: <admin-key>
Body: {
  "webhookEventId": "evt_1234567890",
  "payload": {
    "type": "payment.succeeded",
    "data": {
      "transactionId": "txn-123",
      "amount": 1000
    }
  }
}

# Response:
{
  "test": "webhook-duplication",
  "firstAttempt": { ... },
  "secondAttempt": { ... },
  "idempotent": true,
  "status": "PASSED"
}
```

#### Simulate Partial Transaction

```bash
POST /api/admin/recovery-tests/partial-transaction
Headers: X-Admin-Key: <admin-key>
Body: {
  "contractId": "contract-123",
  "amount": 2000,
  "failAtStep": 2  // 1=creation, 2=ledger, 3=payment
}

# Response:
{
  "test": "partial-transaction",
  "transactionId": "txn-456",
  "failurePoint": "Injected failure at ledger recording",
  "recoveredState": "INITIATED",
  "recoverable": true,
  "canRetry": true
}
```

### Checking Test Status

```bash
GET /api/admin/recovery-tests/status
Headers: X-Admin-Key: <admin-key>

# Response:
{
  "system": "recovery-test",
  "available": true,
  "tests": [
    "database-crash",
    "webhook-duplication",
    "partial-transaction",
    "connection-pool",
    "ledger-consistency",
    "blockchain-state"
  ]
}
```

---

## 🔧 Integration Guide

### 1. Add to Server

```javascript
// backend/server.js
const recoveryTestsRouter = require('./api/admin/recovery-tests');

app.use('/api/admin', recoveryTestsRouter);
```

### 2. Environment Setup

```bash
# .env
ADMIN_KEY=your-secure-admin-key
```

### 3. Required Global Objects

The tests expect these to be available globally:

```javascript
// Must be set before running tests
global.transactionManager = require('./managers/transaction-manager');
global.paymentService = require('./services/payment-service');
global.webhookHandler = require('./handlers/webhook-handler');
global.blockchainReconciliation = require('./blockchain/reconciliation');
global.cache = require('./cache/redis-cache');
```

---

## 📊 Test Results Interpretation

### PASSED Status

All assertions passed, recovery mechanism works:
```json
{
  "status": "PASSED",
  "details": {
    "recovered": true,
    "recoveredState": "valid-state"
  }
}
```

### FAILED Status

Recovery failed, system issue detected:
```json
{
  "status": "FAILED",
  "error": "Cannot recover transaction",
  "details": {}
}
```

### SKIPPED Status

Test not applicable (e.g., no blockchain transactions):
```json
{
  "status": "SKIPPED",
  "details": {
    "reason": "No blockchain transactions found"
  }
}
```

---

## 🎯 Production Checklist

Before deploying to production, verify:

- [ ] All 6 tests pass consistently
- [ ] Average test suite runtime < 30 seconds
- [ ] No partial transaction orphans detected
- [ ] Webhook deduplication working correctly
- [ ] Ledger consistency verified
- [ ] Blockchain state recoverable
- [ ] Connection pool handling graceful
- [ ] Audit logs complete for all operations

---

## 🛠️ Debugging Failed Tests

### Database Crash Test Fails

```
Error: Transaction lost after crash
↓
Verify: TransactionManager saves to DB before returning
Action: Ensure async/await is proper in transaction creation
```

### Webhook Duplication Test Fails

```
Error: Expected 1 transaction, found 2
↓
Verify: Webhook deduplication using eventId
Action: Check webhook handler's idempotency logic
```

### Partial Transaction Test Fails

```
Error: Transaction in invalid state UNKNOWN
↓
Verify: FailedJob recovery sets proper status
Action: Check transaction state after failure injection
```

### Ledger Consistency Test Fails

```
Error: Ledger inconsistency detected after crash
↓
Verify: All tables have proper foreign keys
Action: Run database consistency check, possibly need data repair
```

---

## 📈 Performance Expectations

| Test | Expected Runtime | Pass Rate |
|------|-----------------|-----------|
| Database Crash | < 2 seconds | 95%+ |
| Webhook Duplication | < 1 second | 98%+ |
| Partial Transaction | < 3 seconds | 90%+ |
| Connection Pool | < 5 seconds | 85%+ |
| Ledger Consistency | < 2 seconds | 95%+ |
| Blockchain State | < 4 seconds | 80%+ |
| **Full Suite** | **< 15 seconds** | **90%+** |

---

## 🔄 Continuous Testing

### Recommended Schedule

```
Development: After every significant change
Staging: Every deployment
Production: Weekly + on-demand after incidents
```

### Automated Testing Script

```javascript
// Run daily in production
schedule.scheduleJob('0 2 * * *', async () => {
  const simulator = new DataRecoverySimulator();
  const report = await simulator.runAllTests();
  
  if (report.summary.failed > 0) {
    sendAlert('Recovery tests failed', report);
  } else {
    logSuccess('Daily recovery tests passed', report);
  }
});
```

---

## 📝 Related Documentation

- **Retry Mechanism**: `backend/queue/RETRY_MECHANISM_GUIDE.md`
- **Dead Letter Queue**: See `backend/queue/dead-letter-queue.js`
- **Audit Trail**: See `backend/verification/audit-trail-verifier.js`
- **Reconciliation**: See `backend/api/system/reconciliation-status.js`

---

## ✅ Implementation Success

Step 10 (Data Recovery Test) provides:
1. **6 comprehensive test scenarios** covering real failure modes
2. **Automated resilience validation** for production confidence
3. **Admin endpoints** for manual testing and debugging
4. **Detailed reporting** with statistics and recovery verification

This completes Phase 11's journey from operational resilience (retries/DLQ) → system monitoring (reconciliation) → validation (audit verification + recovery testing).

**ProlinkX is now production-ready with enterprise-grade failure recovery.** ✨
