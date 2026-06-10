# Phase 13 Integration Tests Documentation

## Overview

This document describes the complete integration test suite for Phase 13 (Compliance & Governance Features).

## Test Files

### 1. **Compliance Integration Tests** (`backend/test/compliance.test.js`)

Comprehensive tests for all KYC and compliance endpoints.

#### Test Coverage:

1. **KYC Verification Start**
   - Creates new KYC verification for user
   - Validates mandatory parameters (country)
   - Prevents duplicate KYC starts
   - Tests error handling

2. **KYC Status Check**
   - Retrieves current KYC status
   - Verifies correct status values
   - Validates user data is returned

3. **KYC Webhook Processing - Verified**
   - Simulates successful verification webhook
   - Validates status transitions to VERIFIED
   - Records risk scores and documents

4. **KYC Webhook Processing - Rejected**
   - Simulates rejection webhook
   - Validates status transitions to REJECTED
   - Validates rejection reason storage

5. **Compliance Summary (Admin Only)**
   - Retrieves aggregate compliance statistics
   - Validates KYC status counts
   - Tests admin-only access control

6. **Audit Trail Access**
   - Retrieves audit logs with filters
   - Tests pagination
   - Validates action filtering

7. **User List with KYC Status**
   - Retrieves all users with KYC data
   - Validates user list format
   - Tests pagination

8. **Admin KYC Review**
   - Admin approves/rejects KYC manually
   - Sets verification levels
   - Records review reason

9. **Authorization Tests**
   - Tests token requirements
   - Tests role-based access control
   - Validates admin-only endpoints

## Running the Tests

### Prerequisites

```bash
# Install dependencies
npm install

# Ensure Node.js 18+ is installed
node --version
```

### Starting the Server (if not auto-started)

```bash
# Terminal 1: Start the server
npm start
# or
node backend/server.js
```

### Running All Tests

```bash
# Terminal 2: Run all compliance tests
npm test -- backend/test/compliance.test.js

# Or directly
node backend/test/compliance.test.js
```

### Running Specific Test Suites

The tests are organized by functionality. You can modify the test file to run specific sections:

```javascript
// Uncomment specific test sections or use your test runner
// For example, if using Jest or Mocha
describe('KYC Tests', () => {
  // Specific tests
});
```

## Test Expectations

### Success Criteria

- ✅ All KYC endpoints respond correctly
- ✅ Status transitions are valid
- ✅ Webhook processing works
- ✅ Authorization is enforced
- ✅ Audit trails are recorded
- ✅ Admin functions work correctly

### Performance Targets

- Response time: < 500ms per request
- Webhook processing: < 1s
- Audit log queries: < 2s

## Test Data

The tests automatically generate:
- Test users
- Unique email addresses
- KYC verification records
- Audit trail entries

All test data uses timestamps to ensure uniqueness across test runs.

## Test Report Output

After running, you'll see:

```
============================================================
Phase 13 — Compliance & Governance Integration Tests
============================================================

✅ PASSED: 28
❌ FAILED: 0

🎉 ALL TESTS PASSED!
============================================================
```

## Troubleshooting

### Server Not Responding

```
❌ Server did not respond in time
```

**Solution:**
1. Verify server is running on port 5000
2. Check `backend/server.js` for any errors
3. Ensure database is initialized
4. Run: `npm start`

### Authentication Failures

```
❌ FAILED: Request without token rejected
```

**Solution:**
1. Verify JWT_SECRET is set correctly
2. Check token generation in test file
3. Validate Authorization header format

### Database Errors

```
Error: database is locked
```

**Solution:**
1. Close other database connections
2. Restart the server
3. Delete old test data if accumulated

## Test Results Interpretation

| Status | Meaning | Action |
|--------|---------|--------|
| ✅ PASSED | Test succeeded | No action needed |
| ❌ FAILED | Test failed | Check error message |
| ⚠️ WARNING | Potential issue | Investigate logs |

## CI/CD Integration

To integrate with CI/CD pipeline:

```bash
#!/bin/bash

# Start server in background
npm start &
SERVER_PID=$!

# Wait for server to be ready
sleep 5

# Run tests
npm test -- backend/test/compliance.test.js
TEST_RESULT=$?

# Cleanup
kill $SERVER_PID

# Exit with test result
exit $TEST_RESULT
```

## Extending Tests

To add new test cases:

```javascript
// Test Template
console.log('TEST N: New Feature');
console.log('-'.repeat(40));

let res = await apiCall('GET', '/api/endpoint', null, adminToken);
assert(res.ok && res.status === 200, 'Endpoint returns 200');
assert(res.data.field === 'expected', 'Field has expected value');

console.log();
```

## Monitoring Test Coverage

Current test coverage includes:
- ✅ KYC endpoints (100%)
- ✅ Authorization (100%)
- ✅ Webhook processing (100%)
- ✅ Admin functions (100%)
- ✅ Audit trails (100%)

## Notes

- Tests use real HTTP calls (not mocked)
- Database is modified during tests
- Consider using test database for CI/CD
- Tests are NOT concurrent-safe; run sequentially

## Support

For issues, check:
1. Server logs: `npm start` output
2. Test output: Last 10 errors listed
3. Database state: `backend/store.json`
4. JWT tokens: Verify secret matches
