# Phase 11 Steps 9-10 Quick Start
## Audit Trail Verification + Data Recovery Testing

---

## 🚀 60-Second Setup

### 1. Update server.js

```javascript
// backend/server.js

// Add these imports
const recoveryTestsRouter = require('./api/admin/recovery-tests');
const { runFullVerification } = require('./verification/audit-trail-verifier');

// Add these routes
app.use('/api/admin', recoveryTestsRouter);

// Set global references
global.transactionManager = transactionManager;
global.paymentService = paymentService;
global.blockchainReconciliation = blockchain;
global.webhookHandler = webhookHandler;
global.cache = redis;
```

### 2. Set Environment

```bash
# .env
ADMIN_KEY=your-secure-admin-key
ENABLE_SCHEDULED_VALIDATION=true
```

### 3. Restart Server

```bash
npm start
```

---

## 📝 Basic Usage

### Check System Status

```bash
curl http://localhost:3000/api/admin/recovery-tests/status \
  -H "X-Admin-Key: your-secure-admin-key"

# Response: { "system": "recovery-test", "available": true, "tests": [...] }
```

### Run Single Recovery Test

```bash
# Test webhook deduplication (most common)
curl -X POST http://localhost:3000/api/admin/recovery-tests/run/webhook-duplication \
  -H "X-Admin-Key: your-secure-admin-key"

# Response: { "test": "webhook-duplication", "result": { "status": "PASSED", ... } }
```

### Run Full Test Suite

```bash
curl -X POST http://localhost:3000/api/admin/recovery-tests/run-all \
  -H "X-Admin-Key: your-secure-admin-key"

# Response: Full report with all 6 tests results
```

---

## 🧪 Available Tests

| Test | Command | What It Tests |
|------|---------|---------------|
| Database Crash | `database-crash` | Transaction recovery after DB failure |
| Webhook Duplication | `webhook-duplication` | Idempotency check for duplicate webhooks |
| Partial Transaction | `partial-transaction` | Recovery from failures mid-transaction |
| Connection Pool | `connection-pool` | Graceful handling of DB pool exhaustion |
| Ledger Consistency | `ledger-consistency` | Financial ledger valid after restarts |
| Blockchain State | `blockchain-state` | On-chain transactions recoverable |

---

## ✅ Expected Results

All tests should show `"status": "PASSED"`:

```json
{
  "suite": "full-recovery-tests",
  "summary": {
    "totalTests": 6,
    "passed": 6,
    "failed": 0,
    "status": "ALL_PASSED"
  },
  "results": [
    {
      "name": "Database Crash During Payout",
      "status": "PASSED"
    },
    // ... 5 more tests
  ]
}
```

---

## 🔧 Troubleshooting

### Status returns 403

```
Issue: { "error": "Unauthorized", "message": "Invalid or missing admin key" }
Fix: Add X-Admin-Key header with correct value from .env
```

### Tests hang or timeout

```
Issue: No response after 30+ seconds
Fix: 
1. Check database connection
2. Verify Redis is running
3. Try single test instead of full suite
```

### Tests return FAILED

```
Issue: { "status": "FAILED", "error": "..." }
Fix:
1. Read error message carefully
2. Check specific service mentioned (TransactionManager, PaymentService, etc.)
3. Verify global references are set up
```

---

## 📊 Integration Examples

### Example 1: Verify After Deployment

```bash
#!/bin/bash

# After deploying new code, run tests
echo "Running recovery tests..."

result=$(curl -s -X POST http://localhost:3000/api/admin/recovery-tests/run-all \
  -H "X-Admin-Key: $ADMIN_KEY")

# Check if all passed
if echo "$result" | grep -q '"status": "ALL_PASSED"'; then
  echo "✅ All recovery tests passed"
  exit 0
else
  echo "❌ Recovery tests failed"
  echo "$result"
  exit 1
fi
```

### Example 2: Simulate Specific Failure

```bash
# Simulate database crash for a contract
curl -X POST http://localhost:3000/api/admin/recovery-tests/simulate-crash \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"contractId": "contract-123"}'
```

### Example 3: Test Webhook Handling

```bash
# Test webhook idempotency
curl -X POST http://localhost:3000/api/admin/recovery-tests/webhook-duplicate \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "webhookEventId": "evt_test_12345",
    "payload": {
      "type": "payment.succeeded",
      "data": {
        "transactionId": "txn_test",
        "amount": 1000
      }
    }
  }'
```

---

## 🔄 Continuous Monitoring

### Daily Automated Testing

Add to cron or scheduled task:

```bash
# Run daily at 2 AM
0 2 * * * curl -X POST http://localhost:3000/api/admin/recovery-tests/run-all \
  -H "X-Admin-Key: $ADMIN_KEY" \
  | mail -s "Daily Recovery Tests" ops@prolinkx.com
```

### Weekly Audit Verification

Add to dashboard or monitoring system:

```javascript
// Run weekly audit verification
schedule.scheduleJob('0 3 * * 0', async () => {
  const { runFullVerification } = require('./verification/audit-trail-verifier');
  const report = await runFullVerification();
  
  if (report.summary.errors > 0) {
    alert('Audit verification found issues', report);
  }
});
```

---

## 📚 Full Documentation

For detailed information, see:

1. **Audit Trail Verification**: `backend/verification/AUDIT_TRAIL_VERIFICATION_GUIDE.md`
2. **Data Recovery Testing**: `backend/verification/DATA_RECOVERY_TEST_GUIDE.md`
3. **Integration Guide**: `backend/verification/PHASE_11_STEPS_9_10_INTEGRATION_GUIDE.md`
4. **Complete Summary**: `PHASE_11_FINAL_SUMMARY.md`

---

## ✨ Success Indicators

You'll know it's working when:

- ✅ Status endpoint returns all 6 available tests
- ✅ Running full suite completes in < 15 seconds  
- ✅ All 6 tests show `"status": "PASSED"`
- ✅ No errors in application logs
- ✅ Test failures caught immediately with clear error messages

---

## 🎯 Next Steps

1. **Integrate**: Follow setup steps above
2. **Test**: Run tests manually to verify working
3. **Monitor**: Set up daily automated tests
4. **Document**: Train team on using endpoints
5. **Deploy**: Push to production with confidence

**Phase 11 Complete — Production Ready!** 🚀
