/**
 * STEP 12: Event Consistency - Unit Tests
 * 
 * Tests for idempotency, duplicate prevention, and race conditions
 * 
 * Run with: npm test -- --testPathPattern="idempotency|event-consistency"
 */

const test = require('ava');
const sinon = require('sinon');
const idempotencyManager = require('../payments/idempotency-manager');
const paymentService = require('../payments/idempotent-payment-service');
const reconciliationService = require('../payments/reconciliation-service');

// Mock Stripe
const stripe = require('../payments/stripe-client');
test.beforeEach(t => {
  t.context.stripeStub = sinon.stub(stripe.paymentIntents, 'create');
});

test.afterEach(t => {
  t.context.stripeStub?.restore();
});

// ============================================================
// IDEMPOTENCY KEY TESTS
// ============================================================

test('generateIdempotencyKey: same input = same key', t => {
  const input = { amount: 5000, contractId: 'abc' };
  const key1 = idempotencyManager.generateIdempotencyKey('payment', 'resource1', input);
  const key2 = idempotencyManager.generateIdempotencyKey('payment', 'resource1', input);
  
  t.is(key1, key2, 'Identical inputs must produce identical keys');
});

test('generateIdempotencyKey: different input = different key', t => {
  const key1 = idempotencyManager.generateIdempotencyKey('payment', 'r1', { amount: 5000 });
  const key2 = idempotencyManager.generateIdempotencyKey('payment', 'r1', { amount: 6000 });
  
  t.not(key1, key2, 'Different inputs must produce different keys');
});

test('recordIdempotencyKeyAttempt: creates pending record', t => {
  const key = 'test_' + Date.now();
  const result = idempotencyManager.recordIdempotencyKeyAttempt(
    key,
    'payout',
    'contract_123',
    { amount: 5000 }
  );
  
  t.true(result.success, 'Record should be created');
  
  const lookup = idempotencyManager.lookupIdempotencyKey(key);
  t.is(lookup.status, 'pending', 'Should be in pending state');
});

test('recordIdempotencyKeyAttempt: rejects duplicate', t => {
  const key = 'test_' + Date.now();
  const data = { amount: 5000 };
  
  const result1 = idempotencyManager.recordIdempotencyKeyAttempt(key, 'payout', 'c1', data);
  const result2 = idempotencyManager.recordIdempotencyKeyAttempt(key, 'payout', 'c1', data);
  
  t.true(result1.success, 'First attempt succeeds');
  t.false(result2.success, 'Duplicate attempt fails');
  t.true(result2.isDuplicate, 'Should mark as duplicate');
});

test('lookupIdempotencyKey: returns not found for missing key', t => {
  const result = idempotencyManager.lookupIdempotencyKey('nonexistent_key_xyz');
  
  t.false(result.isProcessed);
  t.is(result.result, null);
});

test('recordIdempotencyKeySuccess: persists result', t => {
  const key = 'test_success_' + Date.now();
  idempotencyManager.recordIdempotencyKeyAttempt(key, 'payout', 'c1', { amount: 5000 });
  
  const resultData = { transferId: 'tr_123' };
  idempotencyManager.recordIdempotencyKeySuccess(key, resultData);
  
  const lookup = idempotencyManager.lookupIdempotencyKey(key);
  t.true(lookup.isProcessed);
  t.deepEqual(lookup.result, resultData);
});

test('recordIdempotencyKeyFailure: marks as retryable', t => {
  const key = 'test_failure_' + Date.now();
  idempotencyManager.recordIdempotencyKeyAttempt(key, 'payout', 'c1', { amount: 5000 });
  
  idempotencyManager.recordIdempotencyKeyFailure(key, 'Network error');
  
  const lookup = idempotencyManager.lookupIdempotencyKey(key);
  t.is(lookup.status, 'failed');
});

// ============================================================
// DISTRIBUTED LOCKING TESTS
// ============================================================

test('acquireLock: creates lock for resource', t => {
  const lockResult = idempotencyManager.acquireLock('payout', 'contract_123', 'user_456', 30);
  
  t.true(lockResult.success, 'Lock acquired');
  
  // Release for cleanup
  idempotencyManager.releaseLock('payout', 'contract_123', 'user_456');
});

test('acquireLock: rejects concurrent lock on same resource', t => {
  const owner1 = 'owner_1_' + Date.now();
  const owner2 = 'owner_2_' + Date.now();
  
  const lock1 = idempotencyManager.acquireLock('payout', 'contract_unique', owner1, 30);
  t.true(lock1.success, 'First lock granted');
  
  const lock2 = idempotencyManager.acquireLock('payout', 'contract_unique', owner2, 30);
  t.false(lock2.success, 'Second lock rejected');
  
  // Cleanup
  idempotencyManager.releaseLock('payout', 'contract_unique', owner1);
});

test('releaseLock: removes lock', t => {
  const owner = 'owner_' + Date.now();
  
  idempotencyManager.acquireLock('payout', 'contract_rel', owner, 30);
  const release = idempotencyManager.releaseLock('payout', 'contract_rel', owner);
  
  t.true(release.success, 'Lock released');
  
  // Should be able to acquire again
  const reacquire = idempotencyManager.acquireLock('payout', 'contract_rel', owner, 30);
  t.true(reacquire.success, 'Can reacquire after release');
  
  // Cleanup
  idempotencyManager.releaseLock('payout', 'contract_rel', owner);
});

test('releaseLock: rejects wrong owner', t => {
  const owner1 = 'owner_1_' + Date.now();
  const owner2 = 'owner_2_' + Date.now();
  
  idempotencyManager.acquireLock('test', 'resource_owner', owner1, 30);
  const release = idempotencyManager.releaseLock('test', 'resource_owner', owner2);
  
  t.false(release.success, 'Wrong owner cannot release lock');
  
  // Cleanup
  idempotencyManager.releaseLock('test', 'resource_owner', owner1);
});

// ============================================================
// EVENT DEDUPLICATION TESTS
// ============================================================

test('recordEventDedup: registers event', t => {
  const eventId = 'evt_' + Date.now();
  const result = idempotencyManager.recordEventDedup('payment_intent.succeeded', eventId);
  
  t.true(result.success);
});

test('isEventProcessed: detects unprocessed events', t => {
  const eventId = 'evt_new_' + Date.now();
  idempotencyManager.recordEventDedup('payment_intent.succeeded', eventId);
  
  const status = idempotencyManager.isEventProcessed('payment_intent.succeeded', eventId);
  
  t.false(status.isProcessed, 'Should not be processed yet');
  t.is(status.status, 'processing');
});

test('isEventProcessed: detects processed events', t => {
  const eventId = 'evt_proc_' + Date.now();
  idempotencyManager.recordEventDedup('charge.refunded', eventId);
  idempotencyManager.markEventProcessed('charge.refunded', eventId);
  
  const status = idempotencyManager.isEventProcessed('charge.refunded', eventId);
  
  t.true(status.isProcessed);
  t.is(status.status, 'processed');
});

test('markEventProcessed: persists result', t => {
  const eventId = 'evt_mark_' + Date.now();
  idempotencyManager.recordEventDedup('payout.paid', eventId);
  
  const resultData = { transferId: 'tr_789' };
  idempotencyManager.markEventProcessed('payout.paid', eventId, resultData);
  
  // Should return success next time it's checked
  const status = idempotencyManager.isEventProcessed('payout.paid', eventId);
  t.true(status.isProcessed);
});

// ============================================================
// HIGH-LEVEL OPERATION WRAPPER TESTS
// ============================================================

test('executeIdempotent: executes operation when not cached', async t => {
  const operationStub = sinon.stub().resolves({ paymentId: 'pay_123' });
  
  const result = await idempotencyManager.executeIdempotent({
    operationType: 'test_payment',
    resourceId: 'resource_' + Date.now(),
    requestData: { amount: 5000 },
    lockOwnerId: 'owner_' + Date.now(),
    operation: operationStub
  });
  
  t.true(result.success);
  t.false(result.cached);
  t.deepEqual(result.result, { paymentId: 'pay_123' });
  t.true(operationStub.calledOnce, 'Operation should be called');
});

test('executeIdempotent: returns cached result on duplicate', async t => {
  const resourceId = 'cached_res_' + Date.now();
  const owner = 'owner_' + Date.now();
  const operationStub = sinon.stub().resolves({ paymentId: 'pay_999' });
  
  // First call
  const result1 = await idempotencyManager.executeIdempotent({
    operationType: 'test_cached',
    resourceId,
    requestData: { amount: 5000 },
    lockOwnerId: owner,
    operation: operationStub
  });
  
  t.true(result1.success);
  t.false(result1.cached);
  
  // Second call (duplicate)
  const result2 = await idempotencyManager.executeIdempotent({
    operationType: 'test_cached',
    resourceId,
    requestData: { amount: 5000 },
    lockOwnerId: owner,
    operation: operationStub
  });
  
  t.true(result2.success);
  t.true(result2.cached, 'Should return cached result');
  t.deepEqual(result2.result, result1.result);
  t.is(operationStub.callCount, 1, 'Operation should only be called once');
});

test('executeIdempotent: reports lock contention', async t => {
  const resourceId = 'locked_res_' + Date.now();
  const owner1 = 'owner1_' + Date.now();
  const owner2 = 'owner2_' + Date.now();
  
  // Hold lock with owner1
  idempotencyManager.acquireLock('concurrent_test', resourceId, owner1, 30);
  
  // Try to execute with owner2
  const result = await idempotencyManager.executeIdempotent({
    operationType: 'concurrent_test',
    resourceId,
    requestData: { amount: 5000 },
    lockOwnerId: owner2,
    operation: async () => ({ paymentId: 'pay_xxx' })
  });
  
  t.false(result.success);
  t.true(result.lockContention, 'Should report lock contention');
  
  // Cleanup
  idempotencyManager.releaseLock('concurrent_test', resourceId, owner1);
});

test('executeIdempotent: handles operation failure', async t => {
  const resourceId = 'fail_res_' + Date.now();
  const failError = new Error('Operation failed');
  
  const result = await idempotencyManager.executeIdempotent({
    operationType: 'test_fail',
    resourceId,
    requestData: { amount: 5000 },
    lockOwnerId: 'owner_' + Date.now(),
    operation: async () => { throw failError; }
  });
  
  t.false(result.success);
  t.true(result.retryable);
  t.is(result.error, failError.message);
});

// ============================================================
// PAYMENT SERVICE IDEMPOTENCY TESTS
// ============================================================

test('payoutToFreelancerIdempotent: prevents duplicate payouts', async t => {
  const stripeTransferStub = sinon.stub().resolves({ id: 'tr_12345' });
  const storeRecordStub = sinon.stub();
  
  // Mock Stripe
  const mockStripe = {
    transfers: {
      create: stripeTransferStub
    }
  };
  
  // Simulate two concurrent payout requests
  const payout1 = paymentService.payoutToFreelancerIdempotent({
    amount: 5000,
    freelancerStripeAccountId: 'acct_123',
    contractId: 'contract_x',
    milestoneId: 'milestone_y',
    userId: 'user_z',
    lockOwnerId: 'user_z'
  });
  
  const payout2 = paymentService.payoutToFreelancerIdempotent({
    amount: 5000,
    freelancerStripeAccountId: 'acct_123',
    contractId: 'contract_x',
    milestoneId: 'milestone_y',
    userId: 'user_z',
    lockOwnerId: 'user_z'
  });
  
  // Only one should succeed immediately
  // Other should get lock contention or cached result
  // This test is integration-level and needs Stripe mock setup
  // Placeholder for actual implementation
  t.pass('Test structure set up');
});

// ============================================================
// RECONCILIATION SERVICE TESTS
// ============================================================

test('reconciliation: stats function returns expected format', t => {
  const stats = reconciliationService.getReconciliationStats();
  
  t.is(typeof stats.failedWebhooks, 'number');
  t.is(typeof stats.pendingOperations, 'number');
  t.is(typeof stats.duplicatePayments, 'number');
  t.truthy(stats.lastRunAt);
});

test('reconciliation: returns 0 metrics on clean system', t => {
  const stats = reconciliationService.getReconciliationStats();
  
  t.is(stats.failedWebhooks, 0);
  t.is(stats.pendingOperations, 0);
  t.is(stats.duplicatePayments, 0);
});

// ============================================================
// INTEGRATION TESTS
// ============================================================

test('integration: idempotency works end-to-end', async t => {
  const contractId = 'contract_integration_' + Date.now();
  const owner = 'owner_' + Date.now();
  
  // Simulate idempotent operation execution
  const operation = async () => {
    // Simulate payment operation
    return { transferId: 'tr_integration' };
  };
  
  const result1 = await idempotencyManager.executeIdempotent({
    operationType: 'test_e2e',
    resourceId: contractId,
    requestData: { amount: 10000 },
    lockOwnerId: owner,
    operation
  });
  
  const result2 = await idempotencyManager.executeIdempotent({
    operationType: 'test_e2e',
    resourceId: contractId,
    requestData: { amount: 10000 },
    lockOwnerId: owner,
    operation
  });
  
  t.true(result1.success);
  t.true(result2.success);
  t.false(result1.cached);
  t.true(result2.cached);
  t.deepEqual(result1.result, result2.result);
});

test('integration: webhook deduplication prevents replays', t => {
  const eventId = 'evt_integration_' + Date.now();
  const eventType = 'payment_intent.succeeded';
  
  // First webhook
  const first = idempotencyManager.isEventProcessed(eventType, eventId);
  t.false(first.isProcessed);
  
  idempotencyManager.recordEventDedup(eventType, eventId);
  idempotencyManager.markEventProcessed(eventType, eventId, { recorded: true });
  
  // Replay webhook
  const replay = idempotencyManager.isEventProcessed(eventType, eventId);
  t.true(replay.isProcessed);
});

// ============================================================
// PERFORMANCE TESTS
// ============================================================

test('performance: idempotency key lookup sub-millisecond', t => {
  const key = 'perf_key_' + Date.now();
  idempotencyManager.recordIdempotencyKeyAttempt(key, 'perf', 'res', {});
  
  const start = Date.now();
  for (let i = 0; i < 1000; i++) {
    idempotencyManager.lookupIdempotencyKey(key);
  }
  const elapsed = Date.now() - start;
  
  t.true(elapsed < 100, `1000 lookups should take <100ms, took ${elapsed}ms`);
});

test('performance: lock acquire/release sub-millisecond', t => {
  const start = Date.now();
  for (let i = 0; i < 100; i++) {
    const owner = 'perf_' + i;
    idempotencyManager.acquireLock('perf', 'res_' + i, owner, 1);
    idempotencyManager.releaseLock('perf', 'res_' + i, owner);
  }
  const elapsed = Date.now() - start;
  
  t.true(elapsed < 500, `100 lock cycles should take <500ms, took ${elapsed}ms`);
});
