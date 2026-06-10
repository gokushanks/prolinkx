# Phase 11 Step 11 — Monitoring Hooks
## Real-Time Alert System for System Health Issues

---

## 📋 Overview

Monitoring Hooks provides real-time visibility into system health by watching for critical issues:

- **Missing Ledger Entries**: Transactions without corresponding ledger records
- **Mismatched Amounts**: Amount inconsistencies between transaction, ledger, and audit logs
- **Duplicate TX Hashes**: Blockchain transaction hash duplicates
- **Failed Reconciliation**: System health check failures (Stripe, blockchain, ledger)
- **Orphaned Transactions**: Transactions without contracts or ledger entries

---

## 🧪 Five Critical Checks

### Check 1: Missing Ledger Entries

**What It Monitors**: Every transaction must have a ledger entry

```javascript
const result = await monitoringHooks.checkMissingLedgerEntries(transactionManager);
// Result: { status: 'OK|ALERT', missingCount: 0|N }
```

**Alert Triggered When**: Any transaction lacks ledger entry

**Example Alert**:
```json
{
  "type": "MISSING_LEDGER_ENTRIES",
  "severity": "CRITICAL",
  "count": 3,
  "message": "3 transactions missing ledger entries",
  "transactions": [
    {
      "transactionId": "txn-123",
      "amount": 1000,
      "status": "PENDING",
      "createdAt": "2024-01-15T10:00:00Z"
    }
  ]
}
```

---

### Check 2: Mismatched Amounts

**What It Monitors**: Amounts consistent across transaction, ledger, and audit logs

```javascript
const result = await monitoringHooks.checkMismatchedAmounts(transactionManager);
// Result: { status: 'OK|ALERT', mismatchCount: 0|N }
```

**Alert Triggered When**: Amounts differ between systems

**Example Alert**:
```json
{
  "type": "MISMATCHED_AMOUNTS",
  "severity": "HIGH",
  "count": 1,
  "message": "1 transaction with amount inconsistency",
  "details": {
    "transactionId": "txn-456",
    "transactionAmount": 1000,
    "ledgerAmount": 900,
    "difference": 100
  }
}
```

---

### Check 3: Duplicate Transaction Hashes

**What It Monitors**: Each blockchain transaction hash is unique

```javascript
const result = await monitoringHooks.checkDuplicateTxHashes(transactionManager);
// Result: { status: 'OK|ALERT', duplicateCount: 0|N }
```

**Alert Triggered When**: Same txHash appears multiple times

**Example Alert**:
```json
{
  "type": "DUPLICATE_TX_HASHES",
  "severity": "CRITICAL",
  "message": "Found 2 duplicate blockchain transaction hashes",
  "duplicates": [
    {
      "txHash": "0xabc123...",
      "transactions": ["txn-789", "txn-790"],
      "count": 2
    }
  ]
}
```

---

### Check 4: Failed Reconciliation

**What It Monitors**: System health across Stripe, blockchain, and ledger

```javascript
const result = await monitoringHooks.checkReconciliationHealth(reconciliationStatus);
// Result: { 
//   status: 'OK|ALERT',
//   systems: { stripe: 'OK|FAILED', blockchain: 'OK|FAILED', ledger: 'OK|FAILED' }
// }
```

**Alert Triggered When**: Any system fails health check

**Example Alert**:
```json
{
  "type": "RECONCILIATION_FAILED",
  "severity": "CRITICAL",
  "message": "Reconciliation check failed for 2 system(s)",
  "details": {
    "stripe": "OK",
    "blockchain": "FAILED",
    "ledger": "FAILED",
    "failedSystems": 2
  }
}
```

---

### Check 5: Orphaned Transactions

**What It Monitors**: Transactions have contracts and ledger entries

```javascript
const result = await monitoringHooks.checkOrphanedTransactions(transactionManager);
// Result: { status: 'OK|ALERT', orphanedCount: 0|N }
```

**Alert Triggered When**: 5+ orphaned transactions detected

**Example Alert**:
```json
{
  "type": "ORPHANED_TRANSACTIONS",
  "severity": "HIGH",
  "count": 7,
  "message": "Found 7 orphaned transactions",
  "details": [
    {
      "transactionId": "txn-999",
      "contractId": "contract-missing",
      "reason": "Contract not found"
    }
  ]
}
```

---

## 🔌 Admin Endpoints

### Run All Checks

```bash
POST /api/admin/monitoring/run-checks
Headers: X-Admin-Key: <key>

Response: {
  "operation": "run-all-checks",
  "result": {
    "timestamp": "2024-01-15T10:30:00Z",
    "totalAlerts": 2,
    "criticalAlerts": 1,
    "highAlerts": 1,
    "checks": {
      "ledgerIntegrity": { "status": "OK", "missingCount": 0 },
      "amountConsistency": { "status": "ALERT", "mismatchCount": 1 },
      "txHashDuplicates": { "status": "OK", "duplicateCount": 0 },
      "reconciliationHealth": { "status": "OK", "systems": {...} }
    }
  }
}
```

### Run Specific Check

```bash
POST /api/admin/monitoring/check/ledger
POST /api/admin/monitoring/check/amounts
POST /api/admin/monitoring/check/hashes
POST /api/admin/monitoring/check/reconciliation
POST /api/admin/monitoring/check/orphaned

Headers: X-Admin-Key: <key>
```

### View Alerts

```bash
GET /api/admin/monitoring/alerts?severity=CRITICAL&type=MISSING_LEDGER_ENTRIES
Headers: X-Admin-Key: <key>

Response: {
  "count": 3,
  "alerts": [
    {
      "timestamp": "2024-01-15T10:30:00Z",
      "type": "MISSING_LEDGER_ENTRIES",
      "severity": "CRITICAL",
      "message": "..."
    }
  ],
  "filters": { "severity": "CRITICAL" }
}
```

### Export Alerts as CSV

```bash
GET /api/admin/monitoring/alerts/export?severity=HIGH
Headers: X-Admin-Key: <key>

Response: (CSV file)
timestamp,type,severity,message
2024-01-15T10:30:00Z,MISSING_LEDGER_ENTRIES,CRITICAL,"3 transactions missing ledger entries"
```

### View Monitoring Dashboard

```bash
GET /api/admin/monitoring/dashboard
Headers: X-Admin-Key: <key>

Response: {
  "dashboard": {
    "overallHealth": "HEALTHY|DEGRADED",
    "alertSummary": {
      "critical": 0,
      "high": 2,
      "total": 2
    },
    "checks": {...},
    "recentAlerts": [...]
  }
}
```

### Clear Alerts

```bash
POST /api/admin/monitoring/alerts/clear
Headers: X-Admin-Key: <key>

Response: { "message": "Alerts cleared" }
```

---

## ⚙️ Configuration

### Alert Thresholds

```javascript
// backend/monitoring/monitoring-hooks.js
this.alertThresholds = {
  missingLedgerEntries: 1,      // Alert if 1+ missing
  mismatchedAmounts: 1,          // Alert if 1+ mismatches
  duplicateTxHashes: 1,          // Alert if any duplicates
  failedReconciliation: 1,       // Alert if failed
  orphanedTransactions: 5,       // Alert if 5+ orphaned
};
```

Customize thresholds based on your SLA:

```javascript
const hooks = new MonitoringHooks();
hooks.alertThresholds.orphanedTransactions = 10; // More lenient
```

---

## 🔧 Integration Setup

### 1. Add to server.js

```javascript
// backend/server.js
const monitoringRouter = require('./api/admin/monitoring');
const { MonitoringHooks } = require('./monitoring/monitoring-hooks');

app.use('/api/admin', monitoringRouter);

// Set global reference
global.monitoringHooks = new MonitoringHooks();
global.reconciliationStatus = reconciliationStatus;
```

### 2. Scheduled Monitoring

```javascript
// backend/utils/scheduled-monitoring.js
const schedule = require('node-schedule');
const { MonitoringHooks } = require('../monitoring/monitoring-hooks');

// Run monitoring checks every 5 minutes
schedule.scheduleJob('*/5 * * * *', async () => {
  const hooks = new MonitoringHooks();
  const status = await hooks.runAllChecks(
    global.transactionManager,
    global.reconciliationStatus
  );

  // Log results
  if (status.criticalAlerts > 0) {
    alertOps('Critical monitoring alerts', status);
  }
});
```

### 3. Notification Handlers

Implement custom notification logic:

```javascript
// backend/monitoring/monitoring-hooks.js
sendNotification(alert) {
  // Send to Slack
  if (alert.severity === 'CRITICAL') {
    slack.sendMessage({
      channel: '#alerts',
      text: `🚨 ${alert.type}: ${alert.message}`,
    });
  }

  // Send email for high severity
  if (alert.severity === 'HIGH') {
    email.send({
      to: 'ops@prolinkx.com',
      subject: `System Alert: ${alert.type}`,
      body: JSON.stringify(alert, null, 2),
    });
  }

  // Create PagerDuty incident for critical
  if (alert.severity === 'CRITICAL') {
    pagerduty.createIncident({
      title: alert.message,
      urgency: 'high',
    });
  }
}
```

---

## 📊 Usage Examples

### Example 1: Monitor System Hourly

```bash
# Run all checks
curl -X POST http://localhost:3000/api/admin/monitoring/run-checks \
  -H "X-Admin-Key: your-admin-key"

# Check results
curl http://localhost:3000/api/admin/monitoring/dashboard \
  -H "X-Admin-Key: your-admin-key"
```

### Example 2: Alert on Critical Issues Only

```bash
# Get only critical alerts
curl "http://localhost:3000/api/admin/monitoring/alerts?severity=CRITICAL" \
  -H "X-Admin-Key: your-admin-key"

# If critical alerts exist, trigger incident
if [ $(curl ... | jq '.count') -gt 0 ]; then
  send_pagerduty_alert
fi
```

### Example 3: Daily Alert Report

```bash
# Export all alerts from past 24 hours
curl "http://localhost:3000/api/admin/monitoring/alerts/export" \
  -H "X-Admin-Key: your-admin-key" \
  > alerts-$(date +%Y-%m-%d).csv

# Email report
mail -s "Daily Monitoring Report" ops@prolinkx.com < alerts-*.csv
```

---

## 🎯 Alert Response Procedures

### When CRITICAL Alert Triggers

```
1. ⏰ Receive alert in Slack/PagerDuty (instant)
2. 🔍 Check dashboard for details
3. 👀 Investigate root cause
4. 🔧 Take corrective action
5. ✅ Clear alerts once fixed
6. 📝 Document incident
```

### When HIGH Alert Triggers

```
1. 📧 Email notification to ops team
2. 📌 Check during next monitoring interval
3. 🔍 Investigate if widespread
4. 📊 Escalate to CRITICAL if needed
5. 📝 Track trend over time
```

---

## 🐛 Troubleshooting

### Alerts Not Triggering

```
Issue: Configured alert but not firing
Check:
1. Verify alert threshold is low enough
2. Ensure monitoring checks are running
3. Check if services are initialized globally
4. Review logs for check errors
```

### Too Many Alerts

```
Issue: Alert spam from false positives
Fix:
1. Adjust alertThresholds higher
2. Fix underlying data issues
3. Disable non-critical checks temporarily
4. Review root causes and fix data
```

### Reconciliation Checks Failing

```
Issue: reconciliation always fails
Check:
1. Verify Stripe API key configured
2. Verify blockchain RPC responding
3. Run manual health checks
4. Check database connection
```

---

## 📈 Monitoring Best Practices

### 1. Regular Check Scheduling

```bash
# Every 5 minutes - quick checks
*/5 * * * * curl -X POST /api/admin/monitoring/check/ledger

# Every hour - full suite
0 * * * * curl -X POST /api/admin/monitoring/run-checks

# Daily - deep analysis
0 2 * * * curl -X POST /api/admin/monitoring/run-checks
```

### 2. Alert Tuning

- Start with conservative thresholds (alert on 1st issue)
- Gradually increase as you verify no false positives
- Keep critical checks very strict
- Relax non-critical checks as data stabilizes

### 3. Notification Escalation

```
CRITICAL → PagerDuty (instant page)
         → Slack #alerts (red alert)
         → Email ops@

HIGH     → Slack #alerts (yellow alert)
         → Email ops@

MEDIUM   → Slack #monitoring (info)
         → Log to system
```

---

## ✅ Production Checklist

- [ ] All monitoring endpoints accessible
- [ ] Admin authentication working
- [ ] Scheduled checks configured
- [ ] Alert thresholds tuned
- [ ] Notification handlers working
- [ ] Dashboard accessible
- [ ] Team trained on alert procedures
- [ ] Runbook prepared for each alert type
- [ ] Historical alerts searchable
- [ ] Monitoring system monitored (meta-monitoring)

---

## API Quick Reference

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/monitoring/status` | GET | System status |
| `/monitoring/run-checks` | POST | Run all checks |
| `/monitoring/check/:type` | POST | Run specific check |
| `/monitoring/alerts` | GET | View alerts |
| `/monitoring/alerts/export` | GET | Export as CSV |
| `/monitoring/alerts/clear` | POST | Clear alerts |
| `/monitoring/dashboard` | GET | View dashboard |

All endpoints require `X-Admin-Key` header.

---

**Step 11 Complete: Real-time monitoring with intelligent alerting ensures issues are detected and addressed immediately.** 🎯
