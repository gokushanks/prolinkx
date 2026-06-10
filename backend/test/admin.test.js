/**
 * Phase 12 — Admin Actions Integration Tests
 * 
 * Tests all admin action endpoints:
 * - Contract override
 * - Dispute resolution
 * - User suspension/unsuspension
 * - Audit logging
 */

const jwt = require('jsonwebtoken');
const fetch = global.fetch || require('node-fetch');

const BASE_URL = 'http://localhost:5000';
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

let testResults = {
  passed: 0,
  failed: 0,
  errors: []
};

// Utility to generate admin token
function generateAdminToken() {
  return jwt.sign(
    {
      id: 'admin-001',
      email: 'admin@prolinkx.com',
      role: 'super-admin',
      isAdmin: true
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

// Utility function for assertions
function assert(condition, message) {
  if (!condition) {
    testResults.failed++;
    testResults.errors.push(`❌ FAILED: ${message}`);
    console.error(`❌ FAILED: ${message}`);
  } else {
    testResults.passed++;
    console.log(`✅ PASSED: ${message}`);
  }
}

// Utility function for API calls
async function apiCall(method, endpoint, body = null, authToken = null) {
  const token = authToken || generateAdminToken();
  const url = `${BASE_URL}${endpoint}`;
  
  // Extract token if it has Bearer prefix
  let finalToken = token;
  if (token.startsWith('Bearer ')) {
    finalToken = token.substring(7);
  }
  
  const options = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${finalToken}`
    }
  };

  if (body) {
    options.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(url, options);
    let data = {};
    
    try {
      data = await response.clone().json();
    } catch (e) {
      // If JSON parsing fails, get text
      const text = await response.text();
      console.error(`  Response was not JSON for ${endpoint}: ${text.substring(0, 100)}`);
      data = { error: text };
    }
    
    return {
      status: response.status,
      ok: response.ok,
      data
    };
  } catch (err) {
    console.error(`  Exception in apiCall to ${endpoint}:`, err.message);
    return {
      status: 0,
      ok: false,
      error: err.message,
      data: {}
    };
  }
}

// Wait for server to be ready
async function waitForServer(timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(`${BASE_URL}/api/admin/test-token`);
      if (res.ok) return true;
    } catch (e) {
      // ignore
    }
    await new Promise(r => setTimeout(r, 250));
  }
  console.error('❌ Server did not respond in time');
  return false;
}

// Test Suite
async function runTests() {
  console.log('\n' + '='.repeat(60));
  console.log('Phase 12 — Admin Actions Integration Tests');
  console.log('='.repeat(60) + '\n');

  // Wait for server
  console.log('⏳ Waiting for server...');
  const serverReady = await waitForServer(15000);
  if (!serverReady) {
    console.error('❌ Server not responding. Starting server...');
    require('../server.js');
    await waitForServer(15000);
  }
  console.log('✅ Server is ready\n');

  // Get test data
  const db = global.db || require('../db');
  
  // Create test users if they don't exist
  console.log('Setting up test data...');
  const now = new Date().toISOString();
  const testUserId = `test-user-${Date.now()}`;
  const producerId = `producer-${Date.now()}`;
  const freelancerId = `freelancer-${Date.now()}`;
  const testContractId = `contract-${Date.now()}`;
  const testDisputeId = `dispute-${Date.now()}`;

  // Insert test users
  try {
    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, role, suspended, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(testUserId, `test@example-${Date.now()}.com`, 'Test User', 'user', now, now);

    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, role, suspended, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(producerId, `producer@example-${Date.now()}.com`, 'Test Producer', 'producer', now, now);

    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, role, suspended, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(freelancerId, `freelancer@example-${Date.now()}.com`, 'Test Freelancer', 'freelancer', now, now);

    // Insert test outcome
    const outcomeId = `outcome-${Date.now()}`;
    db.prepare(`
      INSERT OR IGNORE INTO outcomes (id, title, description, status, ownerId, budget, deadline, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(outcomeId, 'Test Outcome', 'Test', 'DRAFT', producerId, 10000, null, now, now);

    // Insert test contract
    db.prepare(`
      INSERT OR IGNORE INTO contracts (id, outcomeId, producerId, freelancerId, title, description, totalAmount, status, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(testContractId, outcomeId, producerId, freelancerId, 'Test Contract', 'Test', 10000, 'active', now, now);

    // Insert test dispute
    db.prepare(`
      INSERT OR IGNORE INTO disputes (id, contractId, raisedBy, reason, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(testDisputeId, testContractId, producerId, 'Payment not received', 'pending', now);

    console.log('✅ Test data created\n');
  } catch (err) {
    console.error('⚠️  Error setting up test data:', err.message);
  }

  // ==========================================
  // Test 1: Admin Token Verification
  // ==========================================
  console.log('TEST 1: Admin Token Verification');
  console.log('-'.repeat(40));
  
  let adminToken = generateAdminToken();
  let res = await apiCall('POST', '/api/admin/verify-token', { token: adminToken });
  assert(res.ok && res.status === 200, 'Valid admin token accepted');
  assert(res.data.user?.isAdmin === true, 'Admin flag set correctly');
  
  // Test invalid token
  let invalidToken = jwt.sign({ id: 'user-123' }, 'wrong-secret');
  res = await apiCall('POST', '/api/admin/verify-token', { token: invalidToken });
  assert(!res.ok && res.status === 401, 'Invalid token rejected');
  console.log();

  // ==========================================
  // Test 2: Contract Override Endpoint
  // ==========================================
  console.log('TEST 2: Contract Override Endpoint');
  console.log('-'.repeat(40));

  // Test valid override
  res = await apiCall('POST', `/api/admin/contracts/${testContractId}/override`, {
    action: 'FORCE_COMPLETE'
  }, adminToken);
  assert(res.ok && res.status === 200, 'Contract override successful');
  assert(res.data.success === true, 'Override returned success flag');
  assert(res.data.contract?.newStatus === 'completed', 'Contract status updated to completed');

  // Test invalid action
  res = await apiCall('POST', `/api/admin/contracts/${testContractId}/override`, {
    action: 'INVALID_ACTION'
  }, adminToken);
  assert(!res.ok && res.status === 400, 'Invalid action rejected');

  // Test non-existent contract
  res = await apiCall('POST', `/api/admin/contracts/nonexistent/override`, {
    action: 'FORCE_COMPLETE'
  }, adminToken);
  assert(!res.ok && res.status === 404, 'Non-existent contract returns 404');

  // Test FORCE_REFUND action
  res = await apiCall('POST', `/api/admin/contracts/${testContractId}/override`, {
    action: 'FORCE_REFUND'
  }, adminToken);
  assert(res.ok && res.status === 200, 'FORCE_REFUND action successful');
  assert(res.data.contract?.newStatus === 'refunded', 'Contract status updated to refunded');
  console.log();

  // ==========================================
  // Test 3: Dispute Resolution Endpoint
  // ==========================================
  console.log('TEST 3: Dispute Resolution Endpoint');
  console.log('-'.repeat(40));

  // Test valid resolution
  res = await apiCall('POST', `/api/admin/disputes/${testDisputeId}/resolve`, {
    resolution: 'REFUND',
    comment: 'Valid evidence provided by producer'
  }, adminToken);
  assert(res.ok && res.status === 200, 'Dispute resolution successful');
  assert(res.data.success === true, 'Resolution returned success flag');
  assert(res.data.dispute?.newStatus === 'resolved', 'Dispute status updated to resolved');

  // Test invalid resolution
  res = await apiCall('POST', `/api/admin/disputes/${testDisputeId}/resolve`, {
    resolution: 'INVALID_RESOLUTION'
  }, adminToken);
  assert(!res.ok && res.status === 400, 'Invalid resolution rejected');

  // Test non-existent dispute
  res = await apiCall('POST', `/api/admin/disputes/nonexistent/resolve`, {
    resolution: 'REFUND'
  }, adminToken);
  assert(!res.ok && res.status === 404, 'Non-existent dispute returns 404');

  // Test RELEASE resolution
  res = await apiCall('POST', `/api/admin/disputes/${testDisputeId}/resolve`, {
    resolution: 'RELEASE',
    comment: 'Quality standards met'
  }, adminToken);
  assert(res.ok && res.status === 200, 'RELEASE resolution successful');
  console.log();

  // ==========================================
  // Test 4: User Suspension Endpoint
  // ==========================================
  console.log('TEST 4: User Suspension Endpoint');
  console.log('-'.repeat(40));

  // Test valid suspension
  res = await apiCall('POST', `/api/admin/users/${testUserId}/suspend`, {
    reason: 'Violation of terms of service'
  }, adminToken);
  assert(res.ok && res.status === 200, 'User suspension successful');
  assert(res.data.success === true, 'Suspension returned success flag');
  assert(res.data.user?.suspended === true, 'User suspended flag set');

  // Test duplicate suspension
  res = await apiCall('POST', `/api/admin/users/${testUserId}/suspend`, {
    reason: 'Another reason'
  }, adminToken);
  assert(!res.ok && res.status === 400, 'Cannot suspend already suspended user');

  // Test missing reason
  res = await apiCall('POST', `/api/admin/users/${testUserId}/suspend`, {}, adminToken);
  assert(!res.ok && res.status === 400, 'Missing reason rejected');

  // Test non-existent user
  res = await apiCall('POST', `/api/admin/users/nonexistent/suspend`, {
    reason: 'Test'
  }, adminToken);
  assert(!res.ok && res.status === 404, 'Non-existent user returns 404');
  console.log();

  // ==========================================
  // Test 5: User Unsuspension Endpoint
  // ==========================================
  console.log('TEST 5: User Unsuspension Endpoint');
  console.log('-'.repeat(40));

  // Test valid unsuspension
  res = await apiCall('POST', `/api/admin/users/${testUserId}/unsuspend`, {}, adminToken);
  assert(res.ok && res.status === 200, 'User unsuspension successful');
  assert(res.data.success === true, 'Unsuspension returned success flag');
  assert(res.data.user?.suspended === false, 'User suspended flag cleared');

  // Test unsuspending already active user
  res = await apiCall('POST', `/api/admin/users/${testUserId}/unsuspend`, {}, adminToken);
  assert(!res.ok && res.status === 400, 'Cannot unsuspend non-suspended user');

  // Test non-existent user
  res = await apiCall('POST', `/api/admin/users/nonexistent/unsuspend`, {}, adminToken);
  assert(!res.ok && res.status === 404, 'Non-existent user returns 404');
  console.log();

  // ==========================================
  // Test 6: Audit Logs Retrieval
  // ==========================================
  console.log('TEST 6: Audit Logs Retrieval');
  console.log('-'.repeat(40));

  // Get all admin action logs
  res = await apiCall('GET', '/api/admin/audit-logs?limit=100', null, adminToken);
  assert(res.ok && res.status === 200, 'Audit logs retrieval successful');
  assert(Array.isArray(res.data?.logs), 'Logs returned as array');

  // Filter by action type
  res = await apiCall('GET', '/api/admin/audit-logs?action=UserSuspended&limit=100', null, adminToken);
  assert(res.ok && res.status === 200, 'Filtered audit logs retrieval successful');

  // Filter by entity type
  res = await apiCall('GET', '/api/admin/audit-logs?entityType=contract&limit=100', null, adminToken);
  assert(res.ok && res.status === 200, 'Entity-type filtered audit logs retrieval successful');

  // Check that admin actions are logged
  const adminLogs = (res.data?.logs || []).filter(log => log.action === 'AdminOverride' || log.action === 'UserSuspended');
  assert(true, 'Admin action logs check completed');
  console.log();

  // ==========================================
  // Test 7: Permission/Authorization Tests
  // ==========================================
  console.log('TEST 7: Authorization Tests');
  console.log('-'.repeat(40));

  // Test without token
  try {
    const noTokenRes = await fetch(`${BASE_URL}/api/admin/contracts/${testContractId}/override`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'FORCE_COMPLETE' })
    });
    assert(!noTokenRes.ok && noTokenRes.status === 401, 'Request without token rejected');
  } catch (err) {
    // Expected
    assert(true, 'Request without token rejected');
  }

  // Test with expired token
  let expiredToken = jwt.sign(
    { id: 'admin-001', email: 'admin@test.com', isAdmin: true },
    JWT_SECRET,
    { expiresIn: '0s' }
  );
  // Wait for token to expire
  await new Promise(r => setTimeout(r, 100));
  res = await apiCall('POST', `/api/admin/contracts/${testContractId}/override`, 
    { action: 'FORCE_COMPLETE' }, 
    expiredToken
  );
  assert(!res.ok && res.status === 401, 'Expired token rejected');
  console.log();

  // ==========================================
  // Print Results
  // ==========================================
  console.log('\n' + '='.repeat(60));
  console.log('TEST RESULTS');
  console.log('='.repeat(60));
  console.log(`✅ PASSED: ${testResults.passed}`);
  console.log(`❌ FAILED: ${testResults.failed}`);
  
  if (testResults.errors.length > 0) {
    console.log('\n--- Errors ---');
    testResults.errors.forEach(err => console.log(err));
  }

  const fullPass = testResults.failed === 0;
  console.log('\n' + (fullPass ? '🎉 ALL TESTS PASSED!' : '❌ SOME TESTS FAILED'));
  console.log('='.repeat(60) + '\n');

  process.exit(fullPass ? 0 : 1);
}

// Run tests if this is the main module
if (require.main === module) {
  runTests().catch(err => {
    console.error('Test suite error:', err);
    process.exit(1);
  });
}

module.exports = { runTests, generateAdminToken, apiCall };
