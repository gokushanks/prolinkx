/**
 * Phase 13 — Compliance & Governance Integration Tests
 * 
 * Tests for KYC verification, compliance reporting, and audit trails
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

// Utility to generate user token
function generateUserToken(userId = 'user-test-001') {
  return jwt.sign(
    {
      id: userId,
      email: `${userId}@example.com`,
      role: 'user'
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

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
async function apiCall(method, endpoint, body = null, token = null) {
  const url = `${BASE_URL}${endpoint}`;

  let finalToken = token;
  if (token && token.startsWith('Bearer ')) {
    finalToken = token.substring(7);
  }

  const options = {
    method,
    headers: {
      'Content-Type': 'application/json'
    }
  };

  if (finalToken) {
    options.headers.Authorization = `Bearer ${finalToken}`;
  }

  if (body) {
    options.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(url, options);
    let data = {};

    try {
      data = await response.clone().json();
    } catch (e) {
      // If JSON parsing fails, data remains empty
      console.log(`  Note: Non-JSON response for ${endpoint}`);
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
      const res = await fetch(`${BASE_URL}/api/compliance/health`);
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
  console.log('Phase 13 — Compliance & Governance Integration Tests');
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

  // Set up test data
  console.log('Setting up test data...');
  const db = global.db || require('../db');
  const now = new Date().toISOString();
  const testUserId = `user-test-${Date.now()}`;
  const testUserEmail = `test-${Date.now()}@example.com`;

  // Create test user if it doesn't exist
  try {
    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, role, suspended, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(testUserId, testUserEmail, 'Test Compliance User', 'user', now, now);
    console.log('✅ Test data created\n');
  } catch (err) {
    console.error('⚠️  Error setting up test data:', err.message);
  }

  const userToken = generateUserToken(testUserId);
  const adminToken = generateAdminToken();

  // ==========================================
  // Test 1: KYC Start
  // ==========================================
  console.log('TEST 1: KYC Verification Start');
  console.log('-'.repeat(40));

  let res = await apiCall('POST', '/api/compliance/kyc/start', {
    country: 'US',
    provider: 'idverify'
  }, userToken);
  assert(res.ok && res.status === 200, 'KYC start successful');
  assert(res.data.success === true, 'KYC start returned success flag');
  assert(res.data.kyc?.status === 'PENDING', 'KYC status is PENDING');
  assert(res.data.kyc?.country === 'US', 'Country stored correctly');

  const kycId = res.data.kyc?.id;

  // Try to start KYC again - should fail
  res = await apiCall('POST', '/api/compliance/kyc/start', {
    country: 'US'
  }, userToken);
  assert(!res.ok && res.status === 409, 'Cannot start duplicate KYC for same user');

  // Missing country
  res = await apiCall('POST', '/api/compliance/kyc/start', {
    provider: 'idverify'
  }, userToken);
  assert(!res.ok && res.status === 400, 'Missing country is rejected');

  console.log();

  // ==========================================
  // Test 2: KYC Status
  // ==========================================
  console.log('TEST 2: KYC Status Check');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/compliance/kyc/status', null, userToken);
  assert(res.ok && res.status === 200, 'KYC status retrieval successful');
  assert(res.data.KYC?.status === 'PENDING', 'Status correctly shows PENDING');
  assert(res.data.KYC?.country === 'US', 'Country correctly returned');
  console.log();

  // ==========================================
  // Test 3: KYC Webhook - Verified
  // ==========================================
  console.log('TEST 3: KYC Webhook Processing - Verified');
  console.log('-'.repeat(40));

  res = await apiCall('POST', '/api/compliance/kyc/webhook', {
    verificationId: `ver_${Date.now()}`,
    userId: testUserId,
    status: 'verified',
    riskScore: 25,
    country: 'US',
    documentType: 'passport',
    provider: 'idverify',
    timestamp: now
  });
  assert(res.ok && res.status === 200, 'Webhook processed successfully');
  assert(res.data.success === true, 'Webhook returned success flag');
  assert(res.data.result?.newStatus === 'VERIFIED', 'Status updated to VERIFIED');
  assert(res.data.result?.riskScore === 25, 'Risk score recorded');
  console.log();

  // ==========================================
  // Test 4: KYC Webhook - Rejected
  // ==========================================
  console.log('TEST 4: KYC Webhook Processing - Rejected');
  console.log('-'.repeat(40));

  const testUserId2 = `user-test-reject-${Date.now()}`;
  db.prepare(`
    INSERT INTO users (id, email, name, role, suspended, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `).run(testUserId2, `reject-${Date.now()}@example.com`, 'Reject Test', 'user', now, now);

  const userToken2 = generateUserToken(testUserId2);

  // Start KYC
  res = await apiCall('POST', '/api/compliance/kyc/start', {
    country: 'US'
  }, userToken2);
  assert(res.ok, 'KYC started for second user');

  // Simulate rejected webhook
  res = await apiCall('POST', '/api/compliance/kyc/webhook', {
    verificationId: `ver_${Date.now()}`,
    userId: testUserId2,
    status: 'rejected',
    reason: 'Document not readable',
    provider: 'idverify',
    timestamp: now
  });
  assert(res.ok && res.status === 200, 'Rejection webhook processed');
  assert(res.data.result?.newStatus === 'REJECTED', 'Status updated to REJECTED');
  console.log();

  // ==========================================
  // Test 5: Compliance Summary
  // ==========================================
  console.log('TEST 5: Compliance Summary');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/compliance/summary', null, adminToken);
  assert(res.ok && res.status === 200, 'Compliance summary retrieval successful');
  assert(res.data.summary?.kyc, 'KYC statistics included');
  assert(typeof res.data.summary.kyc.verified === 'number', 'Verified count available');
  assert(typeof res.data.summary.kyc.pending === 'number', 'Pending count available');
  console.log();

  // ==========================================
  // Test 6: Audit Trail
  // ==========================================
  console.log('TEST 6: Compliance Audit Trail');
  console.log('-'.repeat(40));

  res = await apiCall(
    'GET',
    '/api/compliance/audit-log?action=KYC_STARTED&limit=50',
    null,
    adminToken
  );
  assert(res.ok && res.status === 200, 'Audit trail retrieval successful');
  assert(Array.isArray(res.data.auditTrail), 'Audit trail returned as array');
  console.log();

  // ==========================================
  // Test 7: User List with KYC Status
  // ==========================================
  console.log('TEST 7: User List with KYC Status');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/compliance/users?limit=100', null, adminToken);
  assert(res.ok && res.status === 200, 'User list retrieval successful');
  assert(Array.isArray(res.data.users), 'Users returned as array');
  
  // Check if our test user is in the list
  const testUserInList = res.data.users?.some(u => u.id === testUserId);
  assert(testUserInList, 'Test user appears in user list');
  console.log();

  // ==========================================
  // Test 8: Admin KYC Review
  // ==========================================
  console.log('TEST 8: Admin KYC Review');
  console.log('-'.repeat(40));

  const testUserId3 = `user-review-${Date.now()}`;
  db.prepare(`
    INSERT INTO users (id, email, name, role, suspended, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `).run(testUserId3, `review-${Date.now()}@example.com`, 'Review Test', 'user', now, now);

  const userToken3 = generateUserToken(testUserId3);

  // Start KYC
  res = await apiCall('POST', '/api/compliance/kyc/start', {
    country: 'GB'
  }, userToken3);
  assert(res.ok, 'KYC started for review test');

  // Admin reviews and approves
  res = await apiCall('POST', `/api/compliance/kyc/${testUserId3}/review`, {
    decision: 'APPROVED',
    reason: 'Documents verified',
    verificationLevel: 'LEVEL_3'
  }, adminToken);
  assert(res.ok && res.status === 200, 'Admin KYC review successful');
  assert(res.data.kyc?.newStatus === 'VERIFIED', 'Status changed to VERIFIED');
  assert(res.data.kyc?.verificationLevel === 'LEVEL_3', 'Verification level set');
  console.log();

  // ==========================================
  // Test 9: Authorization Tests
  // ==========================================
  console.log('TEST 9: Authorization Tests');
  console.log('-'.repeat(40));

  // Test without token
  res = await apiCall('GET', '/api/compliance/kyc/status');
  assert(!res.ok && res.status === 401, 'Request without token rejected');

  // Test user cannot access admin endpoints
  res = await apiCall('GET', '/api/compliance/summary', null, userToken);
  assert(!res.ok && res.status === 403, 'User cannot access admin endpoints');

  // Admin can access their endpoints
  res = await apiCall('GET', '/api/compliance/summary', null, adminToken);
  assert(res.ok && res.status === 200, 'Admin can access admin endpoints');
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
    testResults.errors.slice(0, 10).forEach(err => console.log(err));
    if (testResults.errors.length > 10) {
      console.log(`... and ${testResults.errors.length - 10} more errors`);
    }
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

module.exports = { runTests, generateUserToken, generateAdminToken, apiCall };
