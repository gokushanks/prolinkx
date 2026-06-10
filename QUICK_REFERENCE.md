# Phase 13 Quick Reference Guide

## API Endpoints Cheat Sheet

### 1️⃣ User: Start KYC
```http
POST /api/compliance/kyc/start
Authorization: Bearer {userToken}
Content-Type: application/json

{
  "country": "US",
  "documentType": "passport",
  "provider": "idverify"
}

RESPONSE (200 OK):
{
  "success": true,
  "kyc": {
    "id": "kyc_xxx",
    "status": "PENDING",
    "verificationUrl": "https://verify.provider.com/..."
  }
}
```

### 2️⃣ User: Check KYC Status
```http
GET /api/compliance/kyc/status
Authorization: Bearer {userToken}

RESPONSE (200 OK):
{
  "KYC": {
    "status": "PENDING|VERIFIED|REJECTED",
    "country": "US",
    "riskScore": 25,
    "verificationLevel": "LEVEL_3"
  }
}
```

### 3️⃣ Webhook: Receive Verification
```http
POST /api/compliance/kyc/webhook
Content-Type: application/json
X-Webhook-Signature: {signature}

{
  "verificationId": "ver_xxx",
  "userId": "user_123",
  "status": "verified|rejected",
  "riskScore": 25,
  "country": "US",
  "provider": "idverify"
}

RESPONSE (200 OK):
{
  "success": true,
  "result": {
    "newStatus": "VERIFIED",
    "riskScore": 25
  }
}
```

### 4️⃣ Admin: Review KYC
```http
POST /api/compliance/kyc/{userId}/review
Authorization: Bearer {adminToken}
Content-Type: application/json

{
  "decision": "APPROVED|REJECTED",
  "reason": "Documents verified successfully",
  "verificationLevel": "LEVEL_3"
}

RESPONSE (200 OK):
{
  "kyc": {
    "newStatus": "VERIFIED",
    "verificationLevel": "LEVEL_3"
  }
}
```

### 5️⃣ Admin: Compliance Summary
```http
GET /api/compliance/summary
Authorization: Bearer {adminToken}

RESPONSE (200 OK):
{
  "summary": {
    "kyc": {
      "total": 150,
      "verified": 120,
      "pending": 20,
      "rejected": 10
    }
  }
}
```

### 6️⃣ Admin: User List
```http
GET /api/compliance/users?limit=50&offset=0&status=VERIFIED
Authorization: Bearer {adminToken}

RESPONSE (200 OK):
{
  "users": [
    {
      "id": "user_123",
      "email": "user@example.com",
      "kyc": {
        "status": "VERIFIED",
        "riskScore": 25
      }
    }
  ],
  "total": 150
}
```

### 7️⃣ Admin: Audit Trail
```http
GET /api/compliance/audit-log?action=KYC_STARTED&limit=100
Authorization: Bearer {adminToken}

RESPONSE (200 OK):
{
  "auditTrail": [
    {
      "id": 1,
      "userId": "user_123",
      "action": "KYC_STARTED",
      "details": "KYC initiated",
      "timestamp": "2024-01-15T10:30:00Z"
    }
  ],
  "total": 256
}
```

---

## Common JavaScript Examples

### Initiate KYC (Frontend)

```javascript
async function startKYCVerification() {
  const token = localStorage.getItem('token');
  
  try {
    const response = await fetch('/api/compliance/kyc/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        country: 'US',
        provider: 'idverify'
      })
    });

    const data = await response.json();
    
    if (data.success) {
      // Redirect to verification
      window.location.href = data.kyc.verificationUrl;
    } else {
      console.error('KYC start failed:', data.error);
    }
  } catch (error) {
    console.error('Error starting KYC:', error);
  }
}
```

### Check KYC Status (Frontend)

```javascript
async function getKYCStatus() {
  const token = localStorage.getItem('token');
  
  const response = await fetch('/api/compliance/kyc/status', {
    headers: {
      'Authorization': `Bearer ${token}`
    }
  });

  const data = await response.json();
  return data.KYC;
  // { status: 'VERIFIED', country: 'US', riskScore: 25, ... }
}
```

### Process Webhook (Backend)

```javascript
app.post('/api/compliance/kyc/webhook', async (req, res) => {
  const { userId, status, riskScore, verificationId } = req.body;

  // Verify webhook signature
  const signature = req.headers['x-webhook-signature'];
  if (!verifySignature(req.body, signature)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }

  // Update KYC status
  db.prepare(`
    UPDATE kyc_verifications
    SET status = ?, riskScore = ?, verificationId = ?, lastUpdatedAt = ?
    WHERE userId = ?
  `).run(status.toUpperCase(), riskScore, verificationId, new Date().toISOString(), userId);

  // Log action
  logAuditTrail(userId, `KYC_${status.toUpperCase()}`, 'Webhook processed');

  res.json({ success: true });
});
```

### Require KYC Middleware

```javascript
async function requireKYC(req, res, next) {
  const kyc = db.prepare(
    'SELECT status FROM kyc_verifications WHERE userId = ?'
  ).get(req.user.id);

  if (!kyc || kyc.status !== 'VERIFIED') {
    return res.status(403).json({
      error: 'KYC verification required',
      status: kyc?.status || 'NOT_STARTED'
    });
  }

  next();
}

// Use in protected routes
app.post('/api/projects/create', requireKYC, createProject);
```

---

## Status Codes Quick Reference

| Code | Meaning | Action |
|------|---------|--------|
| 200 | Success | Continue |
| 400 | Bad request | Check parameters |
| 401 | Unauthorized | Provide token |
| 403 | Forbidden | Check permissions |
| 404 | Not found | Verify user/KYC exists |
| 409 | Conflict | KYC already exists |
| 500 | Server error | Check logs |

---

## Database Queries

### Insert KYC Record
```sql
INSERT INTO kyc_verifications 
  (id, userId, country, status, provider, lastUpdatedAt)
VALUES 
  ('kyc_xxx', 'user_123', 'US', 'PENDING', 'idverify', datetime('now'))
```

### Update KYC Status
```sql
UPDATE kyc_verifications
SET status = 'VERIFIED', 
    riskScore = 25,
    verificationLevel = 'LEVEL_3',
    verifiedAt = datetime('now')
WHERE userId = 'user_123'
```

### Get User's KYC
```sql
SELECT * FROM kyc_verifications WHERE userId = 'user_123'
```

### Get Verification Levels Distribution
```sql
SELECT verificationLevel, COUNT(*) as count
FROM kyc_verifications
WHERE status = 'VERIFIED'
GROUP BY verificationLevel
```

### Log Audit Event
```sql
INSERT INTO compliance_audit_log 
  (userId, action, details, ipAddress, userAgent)
VALUES 
  ('user_123', 'KYC_VERIFIED', 'Auto-verified by webhook', '192.168.1.1', 'Mozilla/5.0...')
```

---

## Common Error Messages

| Error | Cause | Solution |
|-------|-------|----------|
| `KYC verification required` | User not verified | Call `/kyc/start` endpoint |
| `User already has active KYC` | Duplicate request | User can only have 1 active KYC |
| `Invalid signature` | Webhook tampered | Verify `KYC_WEBHOOK_SECRET` |
| `Access denied` | Not admin | Use admin token for admin endpoints |
| `Database locked` | Concurrent access | Restart server |
| `Missing country` | Bad request | Provide `country` parameter |

---

## Testing Commands

```bash
# Run all tests
npm test -- backend/test/compliance.test.js

# Run specific test (if using grep)
npm test -- backend/test/compliance.test.js --grep "KYC Start"

# Run with verbose output
npm test -- backend/test/compliance.test.js --verbose

# Run with coverage
npm test -- backend/test/compliance.test.js --coverage
```

---

## Environment Variables

```bash
# Required for production
KYC_PROVIDER=idverify
KYC_API_KEY=your_key
KYC_API_SECRET=your_secret
KYC_WEBHOOK_SECRET=your_webhook_secret
JWT_SECRET=your_jwt_secret
ENCRYPTION_KEY=your_encryption_key

# Optional
PORT=5000
NODE_ENV=production
DB_PATH=./backend/store.json
LOG_LEVEL=info
```

---

## Verification Levels Explained

| Level | Description | Use Case |
|-------|-------------|----------|
| LEVEL_1 | Email verified | Basic users |
| LEVEL_2 | Document scan | Enhanced security |
| LEVEL_3 | Full KYC + Biometric | High-value transactions |

---

## Risk Score Interpretation

| Score | Status | Action |
|-------|--------|--------|
| 0-30 | ✅ Low Risk | Approve immediately |
| 31-70 | ⚠️ Medium Risk | Schedule review |
| 71-85 | 🚨 High Risk | Manual review required |
| 86-100 | 🔴 Critical Risk | Suspend and investigate |

---

## KYC Status Flow

```
START: User initiates KYC
  ↓
PENDING: Awaiting verification
  ├─→ Via Webhook → VERIFIED ✅
  ├─→ Via Webhook → REJECTED ❌
  └─→ Admin Action → MANUAL_REVIEW
  ↓
VERIFIED: User can use platform
REJECTED: User must retry or contact support
```

---

## Webhook Signature Verification (Node.js)

```javascript
const crypto = require('crypto');

function verifyWebhookSignature(payload, signature) {
  const secret = process.env.KYC_WEBHOOK_SECRET;
  const hash = crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify(payload))
    .digest('hex');
  
  return hash === signature;
}
```

---

## Common Usage Patterns

### Pattern 1: Watch for KYC Completion
```javascript
setInterval(async () => {
  const kyc = await getKYCStatus();
  if (kyc.status === 'VERIFIED') {
    alert('Identity verified! You can now create projects.');
    clearInterval(this);
  }
}, 2000); // Check every 2 seconds
```

### Pattern 2: Require KYC Before Action
```javascript
async function createProject(projectData) {
  const kyc = await getKYCStatus();
  
  if (kyc.status !== 'VERIFIED') {
    redirect('/kyc');
    return;
  }
  
  // Create project
}
```

### Pattern 3: Admin Monitoring
```javascript
async function monitorCompliance() {
  const summary = await fetch('/api/compliance/summary', {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  }).then(r => r.json());
  
  console.log(`Verified: ${summary.summary.kyc.verified}`);
  console.log(`Pending: ${summary.summary.kyc.pending}`);
  console.log(`High Risk: ${summary.summary.compliance.highRiskUsers}`);
}
```

---

## Troubleshooting Checklist

- [ ] Server running on port 5000?
- [ ] Database initialized?
- [ ] JWT token valid?
- [ ] Admin token for admin endpoints?
- [ ] Webhook secret configured?
- [ ] Third-party provider credentials valid?
- [ ] IP whitelisted for webhooks?
- [ ] No race conditions (sequential requests)?

---

## Performance Tips

1. **Cache KYC Status** - Don't check on every page load
2. **Batch Admin Queries** - Use limit/offset for large result sets
3. **Archive Old Logs** - Keep audit trail lean: `npm run compliance:archive-logs`
4. **Monitor Risk Scores** - Set alerts for score > 70

---

## Quick Start (5 Minutes)

```bash
# 1. Install dependencies
npm install

# 2. Initialize database
node backend/db.js

# 3. Start server
npm start

# 4. Open new terminal
cd prolinkX

# 5. Run tests
npm test -- backend/test/compliance.test.js

# 6. Check results
# Should see: ✅ PASSED: 28, ❌ FAILED: 0
```

---

**Last Updated**: January 2024  
**Status**: ✅ Production Ready  
**Bookmark this page for quick reference!**
