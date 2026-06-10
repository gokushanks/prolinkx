/**
 * Risk Scoring & Financial Audit Integration Tests
 * 
 * Tests for:
 * - Risk score calculation from transaction patterns
 * - Financial audit logging hooks
 * - Admin risk management endpoints
 * - Audit trail functionality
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

function generateUserToken(userId = `user-test-${Date.now()}`) {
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
      // Non-JSON response
    }

    return {
      status: response.status,
      ok: response.ok,
      data
    };
  } catch (err) {
    console.error(`Exception in apiCall to ${endpoint}:`, err.message);
    return {
      status: 0,
      ok: false,
      error: err.message,
      data: {}
    };
  }
}

async function waitForServer(timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) return true;
    } catch (e) {
      // ignore
    }
    await new Promise(r => setTimeout(r, 250));
  }
  console.error('❌ Server did not respond in time');
  return false;
}

async function runTests() {
  console.log('\n' + '='.repeat(60));
  console.log('Risk Scoring & Financial Audit Integration Tests');
  console.log('='.repeat(60) + '\n');

  // Wait for server
  console.log('⏳ Waiting for server...');
  const serverReady = await waitForServer(15000);
  if (!serverReady) {
    console.error('❌ Server not responding');
    process.exit(1);
  }
  console.log('✅ Server is ready\n');

  const db = require('./db');
  const now = new Date().toISOString();
  const testUserId = `user-risk-test-${Date.now()}`;
  const testUserEmail = `test-risk-${Date.now()}@example.com`;

  // Create test user
  try {
    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, role, suspended, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(testUserId, testUserEmail, 'Risk Test User', 'user', now, now);
    console.log('✅ Test user created\n');
  } catch (err) {
    console.error('⚠️  Error setting up test data:', err.message);
  }

  const userToken = generateUserToken(testUserId);
  const adminToken = generateAdminToken();

  // ==========================================
  // TEST 1: Get User's Risk Profile
  // ==========================================
  console.log('TEST 1: Get User Risk Profile');
  console.log('-'.repeat(40));

  let res = await apiCall('GET', '/api/risk/profile', null, userToken);
  assert(res.ok && res.status === 200, 'Risk profile endpoint accessible');
  assert(res.data.profile?.userId === testUserId, 'Profile contains correct user ID');
  assert(typeof res.data.profile?.score === 'number', 'Profile has numeric score');
  assert(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(res.data.profile?.riskLevel), 'Profile has valid risk level');
  console.log();

  // ==========================================
  // TEST 2: Admin Access - Get All Risk Users
  // ==========================================
  console.log('TEST 2: Admin Risk User List');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/admin/risk/users?limit=50', null, adminToken);
  assert(res.ok && res.status === 200, 'Admin can retrieve risk users');
  assert(Array.isArray(res.data.users), 'Returns array of users');
  assert(typeof res.data.total === 'number', 'Returns total count');
  
  // Test pagination
  res = await apiCall('GET', '/api/admin/risk/users?limit=10&offset=0', null, adminToken);
  assert(res.ok && res.data.limit === 10, 'Pagination limit respected');
  console.log();

  // ==========================================
  // TEST 3: Filter by Risk Level
  // ==========================================
  console.log('TEST 3: Filter Risk Users by Level');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/admin/risk/users?riskLevel=LOW', null, adminToken);
  assert(res.ok && res.status === 200, 'Filter by risk level works');
  if (res.data.users.length > 0) {
    assert(res.data.users.every(u => u.riskLevel === 'LOW'), 'All returned users are LOW risk');
  }
  console.log();

  // ==========================================
  // TEST 4: Get Specific User Risk Profile (Admin)
  // ==========================================
  console.log('TEST 4: Get Specific User Risk Profile');
  console.log('-'.repeat(40));

  res = await apiCall('GET', `/api/admin/risk/users/${testUserId}`, null, adminToken);
  assert(res.ok && res.status === 200, 'Admin can retrieve specific user risk profile');
  assert(res.data.profile?.userId === testUserId, 'Profile contains correct user');
  console.log();

  // ==========================================
  // TEST 5: Recalculate Risk Score
  // ==========================================
  console.log('TEST 5: Recalculate Risk Score');
  console.log('-'.repeat(40));

  res = await apiCall('POST', `/api/admin/risk/users/${testUserId}/recalculate`, {}, adminToken);
  assert(res.ok && res.status === 200, 'Risk score recalculation successful');
  assert(typeof res.result?.score === 'number', 'Returns updated score');
  const previousScore = res.result.score;
  console.log();

  // ==========================================
  // TEST 6: Log Financial Transaction
  // ==========================================
  console.log('TEST 6: Log Financial Transaction');
  console.log('-'.repeat(40));

  res = await apiCall('POST', '/api/admin/audit/log-transaction', {
    contractId: `contract-${Date.now()}`,
    transactionType: 'DEPOSIT',
    amount: 5000,
    currency: 'USD',
    userId: testUserId,
    action: 'SUCCESS',
    sourceSystem: 'TEST',
    reason: 'Test deposit'
  }, adminToken);
  assert(res.ok && res.status === 200, 'Transaction logged successfully');
  assert(res.data.logId, 'Returns log ID');
  console.log();

  // ==========================================
  // TEST 7: Get User's Audit Logs
  // ==========================================
  console.log('TEST 7: Get User Audit Logs');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/audit/logs/user?limit=50', null, userToken);
  assert(res.ok && res.status === 200, 'User can retrieve own audit logs');
  assert(Array.isArray(res.data.logs), 'Returns array of logs');
  
  // Check if our test transaction is there
  const hasTestLog = res.data.logs?.some(log => log.transactionType === 'DEPOSIT');
  assert(hasTestLog, 'Test transaction appears in user logs');
  console.log();

  // ==========================================
  // TEST 8: Admin View All Audit Logs
  // ==========================================
  console.log('TEST 8: Admin Audit Log Access');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/admin/audit/logs?limit=100', null, adminToken);
  assert(res.ok && res.status === 200, 'Admin can retrieve all audit logs');
  assert(Array.isArray(res.data.logs), 'Returns array of logs');
  console.log();

  // ==========================================
  // TEST 9: Filter Audit Logs by Type
  // ==========================================
  console.log('TEST 9: Filter Audit Logs');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/admin/audit/logs?transactionType=DEPOSIT', null, adminToken);
  assert(res.ok && res.status === 200, 'Can filter audit logs by type');
  if (res.data.logs.length > 0) {
    assert(res.data.logs.every(log => log.transactionType === 'DEPOSIT'), 'Filtered results match criteria');
  }
  console.log();

  // ==========================================
  // TEST 10: Get Audit Statistics
  // ==========================================
  console.log('TEST 10: Audit Statistics');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/admin/audit/statistics', null, adminToken);
  assert(res.ok && res.status === 200, 'Audit statistics accessible');
  assert(res.data.statistics, 'Returns statistics object');
  assert(typeof res.data.statistics.byType === 'object', 'Statistics include breakdown by type');
  console.log();

  // ==========================================
  // TEST 11: Get Risk Statistics
  // ==========================================
  console.log('TEST 11: Risk Statistics');
  console.log('-'.repeat(40));

  res = await apiCall('GET', '/api/admin/risk/statistics', null, adminToken);
  assert(res.ok && res.status === 200, 'Risk statistics accessible');
  assert(typeof res.data.statistics?.totalUsers === 'number', 'Statistics include total users');
  assert(typeof res.data.statistics?.byRiskLevel === 'object', 'Statistics include breakdown by level');
  console.log();

  // ==========================================
  // TEST 12: Manual Risk Review
  // ==========================================
  console.log('TEST 12: Manual Risk Review');
  console.log('-'.repeat(40));

  res = await apiCall('POST', `/api/admin/risk/users/${testUserId}/review`, {
    decision: 'APPROVED',
    notes: 'User verified and low risk'
  }, adminToken);
  assert(res.ok && res.status === 200, 'Manual review successful');
  assert(res.data.profile?.reviewedBy, 'Review recorded with admin ID');
  console.log();

  // ==========================================
  // TEST 13: Authorization Tests
  // ==========================================
  console.log('TEST 13: Authorization & Access Control');
  console.log('-'.repeat(40));

  // Test without token
  res = await apiCall('GET', '/api/admin/risk/users');
  assert(!res.ok && res.status === 401, 'Unauthenticated access rejected');

  // Test user cannot access admin endpoints
  res = await apiCall('GET', '/api/admin/risk/users', null, userToken);
  assert(!res.ok && res.status === 403, 'User cannot access admin risk endpoint');

  // Test user can only see own audit logs
  res = await apiCall('GET', '/api/audit/logs/contract/some-contract', null, userToken);
  assert(!res.ok && (res.status === 403 || res.status === 404), 'User cannot access unauthorized contracts');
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

if (require.main === module) {
  runTests().catch(err => {
    console.error('Test suite error:', err);
    process.exit(1);
  });
}

module.exports = { runTests };
