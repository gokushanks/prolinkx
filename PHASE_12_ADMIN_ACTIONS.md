# Phase 12 — Admin Action Layer Implementation

**Complete Phase 12: Admin Dashboard with Action Endpoints**

## Overview

Phase 12 implements the admin action layer for the ProlinkX platform, enabling admins to:
- Override contracts (force complete, refund, unlock)
- Resolve disputes with different resolutions
- Suspend/unsuspend users
- Track all admin actions in audit logs

## Implementation Summary

### 1. Database Schema

**Users Table** (NEW)
```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  role TEXT DEFAULT 'user',
  suspended INTEGER DEFAULT 0,
  suspendedAt TEXT,
  suspendedReason TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
```

### 2. Admin Routes - Action Endpoints

#### A. Contract Override Endpoint
**POST `/api/admin/contracts/:id/override`**

```json
{
  "action": "FORCE_COMPLETE|FORCE_REFUND|UNLOCK_CONTRACT"
}
```

**Response:**
```json
{
  "success": true,
  "contract": {
    "id": "contract-123",
    "previousStatus": "active",
    "newStatus": "completed",
    "action": "FORCE_COMPLETE",
    "adminEmail": "admin@prolinkx.com",
    "timestamp": "2026-04-05T12:00:00Z"
  }
}
```

**Features:**
- Validates admin JWT token
- Ensures contract exists
- Records state transition in contract_history table
- Logs action in activity_logs with AdminOverride action
- Metadata includes: adminId, adminEmail, overrideAction, previousStatus, newStatus, contractProducerId, contractFreelancerId

#### B. Dispute Resolution Endpoint
**POST `/api/admin/disputes/:id/resolve`**

```json
{
  "resolution": "REFUND|RELEASE|SPLIT",
  "comment": "Optional resolution comment"
}
```

**Response:**
```json
{
  "success": true,
  "dispute": {
    "id": "dispute-123",
    "contractId": "contract-123",
    "previousStatus": "pending",
    "newStatus": "resolved",
    "resolution": "REFUND",
    "comment": "Valid evidence provided",
    "adminEmail": "admin@prolinkx.com",
    "timestamp": "2026-04-05T12:00:00Z"
  }
}
```

**Features:**
- Validates resolution type
- Updates dispute status to "resolved"
- Updates related contract status based on resolution:
  - REFUND: sets contract to "refunded"
  - RELEASE: sets contract to "completed"
  - SPLIT: keeps contract status for further processing
- Sends notifications to both producer and freelancer
- Logs action as DisputeResolved in activity logs

#### C. User Suspension Endpoint
**POST `/api/admin/users/:id/suspend`**

```json
{
  "reason": "Violation of terms of service"
}
```

**Response:**
```json
{
  "success": true,
  "user": {
    "id": "user-123",
    "email": "user@example.com",
    "name": "John Doe",
    "suspended": true,
    "suspendedAt": "2026-04-05T12:00:00Z",
    "suspendedReason": "Violation of terms of service",
    "cancelledContracts": 2,
    "adminEmail": "admin@prolinkx.com"
  }
}
```

**Features:**
- Requires suspension reason (validation)
- Updates users table: suspended=1, suspendedAt, suspendedReason
- Cascades cancellation to all active contracts for the user
- Logs UserSuspended action
- Cancels associated contracts and logs cancellation reason

#### D. User Unsuspension Endpoint
**POST `/api/admin/users/:id/unsuspend`**

```json
{}
```

**Response:**
```json
{
  "success": true,
  "user": {
    "id": "user-123",
    "email": "user@example.com",
    "name": "John Doe",
    "suspended": false,
    "unsuspendedAt": "2026-04-05T12:00:00Z",
    "previouslySuspendedReason": "Violation of terms of service",
    "adminEmail": "admin@prolinkx.com"
  }
}
```

**Features:**
- Clears suspension: suspended=0, suspendedAt=NULL, suspendedReason=NULL
- Logs UserUnsuspended action
- Returns previous suspension reason for record

#### E. Audit Logs Query Endpoint
**GET `/api/admin/audit-logs?limit=50&offset=0&action=UserSuspended&entityType=contract`**

**Response:**
```json
{
  "logs": [
    {
      "id": "act_123_abc456",
      "entityType": "contract",
      "entityId": "contract-123",
      "action": "AdminOverride",
      "metadata": {
        "adminId": "admin-001",
        "adminEmail": "admin@prolinkx.com",
        "overrideAction": "FORCE_COMPLETE",
        "previousStatus": "active",
        "newStatus": "completed",
        "contractProducerId": "prod-123",
        "contractFreelancerId": "freelancer-123",
        "timestamp": "2026-04-05T12:00:00Z"
      },
      "createdAt": "2026-04-05T12:00:00Z"
    }
  ],
  "limit": 50,
  "offset": 0,
  "timestamp": "2026-04-05T12:00:00Z"
}
```

**Supported Actions:**
- AdminOverride
- DisputeResolved
- UserSuspended
- UserUnsuspended
- ContractCancelled

### 3. Audit Logging System

Every admin action is logged with:
- **entityType**: Type of entity (contract, dispute, user, notification)
- **entityId**: ID of the affected entity
- **action**: Type of action (AdminOverride, DisputeResolved, UserSuspended, UserUnsuspended, ContractCancelled)
- **metadata**: JSON object with detailed information
  - Admin information (ID, email)
  - Action-specific details (resolution type, suspension reason, etc.)
  - Related entities (contract IDs, user IDs)
  - Timestamps

### 4. Authentication

**Token Format:**
```json
{
  "id": "admin-001",
  "email": "admin@prolinkx.com",
  "role": "super-admin",
  "isAdmin": true
}
```

**Middleware: verifyAdminToken**
- Extracts JWT from Authorization header (`Bearer <token>`)
- Verifies token signature
- Checks for admin role (isAdmin=true, role='admin', or role='super-admin')
- Attaches decoded token to req.admin

### 5. Error Handling

All endpoints return appropriate HTTP status codes:

| Scenario | Status | Response |
|----------|--------|----------|
| Valid request | 200 | JSON success response |
| Missing token | 401 | `{ "error": "Token required" }` |
| Invalid token | 401 | `{ "error": "Invalid token" }` |
| Insufficient permissions | 403 | `{ "error": "Admin access required" }` |
| Invalid action/resolution | 400 | `{ "error": "Invalid action..." }` |
| Entity not found | 404 | `{ "error": "Contract not found" }` |
| Duplicate action | 400 | `{ "error": "Cannot suspend already suspended user" }` |
| Server error | 500 | Express error page |

### 6. Integration Tests

**File:** `backend/test/admin.test.js`

**Tests Coverage:**

1. **Admin Token Verification**
   - Valid token acceptance
   - Admin flag verification
   - Invalid token rejection

2. **Contract Override Actions**
   - FORCE_COMPLETE action
   - FORCE_REFUND action
   - UNLOCK_CONTRACT action
   - Invalid action rejection
   - Non-existent contract handling

3. **Dispute Resolution**
   - REFUND resolution
   - RELEASE resolution
   - SPLIT resolution
   - Invalid resolution rejection
   - Non-existent dispute handling

4. **User Suspension**
   - Successful suspension
   - Duplicate suspension prevention
   - Missing reason validation
   - Non-existent user handling

5. **User Unsuspension**
   - Successful unsuspension
   - Cannot unsuspend non-suspended user
   - Non-existent user handling

6. **Audit Logs**
   - Log retrieval
   - Filter by action type
   - Filter by entity type
   - Pagination support

7. **Authorization**
   - Request without token rejection
   - Expired token rejection

**Run Tests:**
```bash
node backend/test/admin.test.js
```

### 7. API Examples

**Override Contract:**
```bash
curl -X POST http://localhost:5000/api/admin/contracts/contract-123/override \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin-token>" \
  -d '{"action": "FORCE_COMPLETE"}'
```

**Resolve Dispute:**
```bash
curl -X POST http://localhost:5000/api/admin/disputes/dispute-123/resolve \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin-token>" \
  -d '{"resolution": "REFUND", "comment": "Freelancer did not deliver"}'
```

**Suspend User:**
```bash
curl -X POST http://localhost:5000/api/admin/users/user-123/suspend \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin-token>" \
  -d '{"reason": "Violation of terms of service"}'
```

**Get Audit Logs:**
```bash
curl -X GET "http://localhost:5000/api/admin/audit-logs?action=UserSuspended&limit=100" \
  -H "Authorization: Bearer <admin-token>"
```

### 8. Files Modified/Created

**New Files:**
- `backend/routes/admin-dashboard.js` - All admin routes (updated with action endpoints)
- `backend/test/admin.test.js` - Comprehensive integration tests

**Modified Files:**
- `backend/db.js` - Added users table and indexes
- `backend/server.js` - Already mounting admin routes (no changes needed)
- `backend/store.js` - Already exports logActivity (no changes needed)

### 9. Database Relationships

```
  admin (JWT token) 
    |
    ├─→ contracts (override)
    │     └─→ contract_history (log state change)
    │     └─→ activity_logs (log action)
    │
    ├─→ disputes (resolve)
    │     └─→ activity_logs (log resolution)
    │
    └─→ users (suspend/unsuspend)
          ├─→ user.suspended flag
          ├─→ activity_logs (log action)
          └─→ contracts (cascade cancellation)
```

### 10. Validation Rules

| Action | Requirement | Error Response |
|--------|-------------|-----------------|
| Contract Override | Contract must exist | 404 |
| Contract Override | Valid action required | 400 |
| Dispute Resolve | Dispute must exist | 404 |
| Dispute Resolve | Valid resolution required | 400 |
| User Suspend | User must exist | 404 |
| User Suspend | Reason required | 400 |
| User Suspend | User not already suspended | 400 |
| User Unsuspend | User must exist | 404 |
| User Unsuspend | User must be suspended | 400 |

### 11. Audit Trail Features

**Tracked Actions:**
- AdminOverride - When admin forces contract state change
- DisputeResolved - When admin resolves a dispute
- UserSuspended - When admin suspends a user
- UserUnsuspended - When admin unsuspends a user
- ContractCancelled - When contracts are cascade-cancelled due to user suspension

**Metadata Tracking:**
- Who (admin ID and email)
- What (action type and specific action)
- When (timestamp)
- Where (entity type and ID)
- Why (reason for suspension, resolution comment, etc.)
- Impact (related entities affected, previous/new status)

### 12. Security Features

✅ **Implemented:**
- JWT token verification
- Admin role verification (isAdmin or role='admin'/'super-admin')
- Token expiration checking
- Authorization header validation
- Type validation for actions/resolutions
- SQL injection prevention (using parameterized queries)
- Error message sanitization
- Audit trail for all admin actions

## Completion Status

- ✅ Contract Override Endpoint (FORCE_COMPLETE, FORCE_REFUND, UNLOCK_CONTRACT)
- ✅ Dispute Resolution Endpoint (REFUND, RELEASE, SPLIT)
- ✅ User Suspension Endpoints (suspend & unsuspend)
- ✅ Admin Audit Logging (activity_logs table)
- ✅ Integration Tests (backend/test/admin.test.js)
- ✅ Users Table (backend/db.js)
- ✅ Authentication Middleware (verifyAdminToken)
- ✅ Error Handling & Validation
- ✅ API Documentation

## Next Steps

To use Phase 12 Admin Actions:

1. **Generate Test Token:**
   ```bash
   curl http://localhost:5000/api/admin/test-token
   ```

2. **Use Token in Admin Actions:**
   ```bash
   curl -X POST http://localhost:5000/api/admin/contracts/{id}/override \
     -H "Authorization: Bearer <token>" \
     -d '{"action":"FORCE_COMPLETE"}'
   ```

3. **Monitor Admin Activities:**
   ```bash
   curl "http://localhost:5000/api/admin/audit-logs?action=AdminOverride" \
     -H "Authorization: Bearer <admin-token>"
   ```

## Phase 12 Complete! 🎉

All admin action endpoints are implemented, tested, and ready for production use.
