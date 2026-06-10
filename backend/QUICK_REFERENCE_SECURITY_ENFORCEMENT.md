# Phase 13 Quick Reference Card

**Short version for developers**

---

## Phase 13 Step 9: Security Enforcement - TL;DR

### Three Rules Enforced:
1. **KYC Required** - Users must be verified to make payouts
2. **Risk Blocked** - Risk score ≥ 80 blocks payouts automatically  
3. **Admin Logged** - Every override must be approved with reason

---

## How to Use

### Check Before Payout
```javascript
const check = securityEnforcement.checkPayoutSecurity(userId, {amount});
if (!check.allowed) {
  return res.json({allowed: false, reasons: check.blockedReasons});
}
// Process payout
```

### Override (Admin Only)
```javascript
securityEnforcement.overridePayoutBlock(blockId, adminId, "reason here");
// Automatically logged with admin ID
```

### Suspend User
```javascript
securityEnforcement.suspendUser(userId, "reason", adminId);
// All payouts blocked automatically
```

---

## 10 Core Functions

```javascript
// Read-only checks
checkKYCStatus(userId)       → {verified, status, level}
checkRiskStatus(userId)      → {blocked, score, level}
checkSuspensionStatus(userId) → {suspended, reason}
checkPayoutSecurity(userId, {amount}) → {allowed, blockedReasons}

// Actions
blockPayout(userId, {amount}, reason)
overridePayoutBlock(blockId, adminId, reason)
suspendUser(userId, reason, adminId)
unsuspendUser(userId, adminId)

// Reporting
getEnforcementHistory(filters)
getEnforcementStats()
```

---

## API Endpoints (Quick)

```
POST   /api/security/check-payout          (user: check eligibility)
GET    /api/security/status/:userId        (admin: full status)
GET    /api/security/blocks/:userId        (admin: list blocks)
POST   /api/security/blocks/:blockId/override (admin: override)
GET    /api/security/enforcement-history   (admin: all actions)
GET    /api/security/enforcement-stats     (admin: metrics)
POST   /api/security/screening/:userId     (admin: OFAC check)
POST   /api/security/suspend/:userId       (admin: freeze account)
POST   /api/security/unsuspend/:userId     (admin: restore account)
```

---

## Risk Scores (Key Numbers)

| Score | Action |
|-------|--------|
| 0-30 | ✅ OK |
| 30-60 | ⚠️ Monitor |
| 60-80 | 🟡 High |
| 80+ | ❌ **BLOCKED** |
| 95+ | 🔒 **SUSPENDED** |

---

## Common Tasks

**Task 1: Check if user can pay out**
```javascript
const ok = securityEnforcement.checkPayoutSecurity(userId);
if (!ok.allowed) blockPayout();
```

**Task 2: Get enforcement history for dashboard**
```javascript
const history = securityEnforcement.getEnforcementHistory({limit: 50});
```

**Task 3: Approve exception**
```javascript
securityEnforcement.overridePayoutBlock(blockId, adminId, "Verification received");
```

**Task 4: Ban user**
```javascript
securityEnforcement.suspendUser(userId, "Sanctions match", adminId);
```

---

## Database Tables

3 new tables in db.js:
- `payout_blocks` - Blocked payouts
- `payout_overrides` - Admin approvals (logged with admin ID)
- `sanctions_screening` - OFAC checks

---

## Testing

**Run tests:**
```bash
npm test backend/test/security-enforcement.test.js
# Expected: 48/48 passing ✅
```

**Test coverage:**
- KYC checks (5 tests)
- Risk checks (5 tests)
- Blocking logic (4 tests)
- Override approval (4 tests)
- Reporting (9 tests)
- And more...

---

## Integration Checklist

- [ ] Add DB tables (payout_blocks, payout_overrides, sanctions_screening)
- [ ] Register routes in server.js
- [ ] Call `checkPayoutSecurity()` before payouts
- [ ] Call `recordScreening()` during onboarding
- [ ] Call `suspendUser()` for policy violations
- [ ] Display enforcement stats on admin dashboard

---

## Log Every Override

This is CRITICAL:
```javascript
// ❌ WRONG
blockPayout(userId, amount, reason);

// ✅ RIGHT (if approving exception)
overridePayoutBlock(blockId, req.user.id, "reason for exception");
// Admin ID automatically logged
```

---

## Key Insight

**All rules are enforced automatically:**
- ✅ No KYC verification → automatically blocked
- ✅ Risk score ≥ 80 → automatically blocked  
- ✅ User suspended → automatically blocked
- ⚠️ Override = exception, must be logged

---

## Support Functions

```javascript
getPayoutBlocks(userId)      // List blocks for user
getBlockOverrides(blockId)   // See who approved it
recordScreening(userId, {})  // OFAC/sanctions check
getScreeningHistory(userId)  // See past screening
```

---

**Phase:** 13 | **Step:** 9 | **Status:** ✅ Ready  
See PHASE_13_STEP_9_SECURITY_ENFORCEMENT.md for full details.
