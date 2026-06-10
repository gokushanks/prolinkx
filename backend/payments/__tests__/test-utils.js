/**
 * STEP 12: Test Configuration & Utilities
 * 
 * Shared test setup, database fixtures, mock utilities
 */

const test = require('ava').default;
const sinon = require('sinon');
const db = require('../../db');
const store = require('../../store');

// ============================================================
// DATABASE FIXTURES
// ============================================================

class TestFixtures {
  /**
   * Create test contract with milestone in database
   */
  static createTestContract(contractId, milestoneId, status = 'ACTIVE') {
    try {
      db.prepare(`
        INSERT INTO contracts (id, senderId, receiverId, status, createdAt)
        VALUES (?, ?, ?, ?, datetime('now'))
      `).run(contractId, 'sender_123', 'receiver_456', status);
      
      db.prepare(`
        INSERT INTO contract_milestones (id, contractId, title, amount, status, dueDate)
        VALUES (?, ?, ?, ?, ?, datetime('now', '+7 days'))
      `).run(milestoneId, contractId, 'Test Milestone', 5000, 'PENDING');
      
      return { contractId, milestoneId };
    } catch (e) {
      console.error('Fixture creation error:', e.message);
      throw e;
    }
  }
  
  /**
   * Create test escrow account
   */
  static createTestEscrow(contractId, amount = 5000) {
    try {
      db.prepare(`
        INSERT INTO escrow_accounts (contractId, amount, status, createdAt)
        VALUES (?, ?, ?, datetime('now'))
      `).run(contractId, amount, 'ACTIVE');
    } catch (e) {
      console.error('Escrow fixture error:', e.message);
    }
  }
  
  /**
   * Clean up test data
   */
  static cleanup(contractId, milestoneId) {
    try {
      db.prepare('DELETE FROM idempotency_keys WHERE resourceId LIKE ?')
        .run(`%${contractId}%`);
      db.prepare('DELETE FROM event_deduplication WHERE externalId LIKE ?')
        .run(`%${contractId}%`);
      db.prepare('DELETE FROM operation_locks WHERE resourceId LIKE ?')
        .run(`%${contractId}%`);
      db.prepare('DELETE FROM escrow_transactions WHERE contractId = ?')
        .run(contractId);
      db.prepare('DELETE FROM contract_milestones WHERE contractId = ?')
        .run(contractId);
      db.prepare('DELETE FROM contracts WHERE id = ?')
        .run(contractId);
    } catch (e) {
      console.error('Cleanup error:', e.message);
    }
  }
}

// ============================================================
// MOCK UTILITIES
// ============================================================

class MockStripe {
  static stubPaymentIntents() {
    return {
      create: sinon.stub().resolves({
        id: 'pi_' + Date.now(),
        amount: 5000,
        status: 'succeeded',
        client_secret: 'secret_' + Date.now(),
      }),
      retrieve: sinon.stub().resolves({
        id: 'pi_' + Date.now(),
        amount: 5000,
        status: 'succeeded',
      }),
    };
  }
  
  static stubTransfers() {
    return {
      create: sinon.stub().resolves({
        id: 'tr_' + Date.now(),
        amount: 4500,
        status: 'succeeded',
        destination: 'acct_123',
      }),
      list: sinon.stub().resolves({
        data: [],
      }),
    };
  }
  
  static stubRefunds() {
    return {
      create: sinon.stub().resolves({
        id: 're_' + Date.now(),
        amount: 5000,
        status: 'succeeded',
      }),
      list: sinon.stub().resolves({
        data: [],
      }),
    };
  }
}

// ============================================================
// TEST ASSERTIONS
// ============================================================

class PaymentAssertions {
  /**
   * Assert no duplicate Stripe calls (charges/transfers)
   */
  static verifyNoDuplicates(stub, expected = 1) {
    if (stub.callCount !== expected) {
      throw new Error(
        `Expected ${expected} Stripe call(s), got ${stub.callCount}`
      );
    }
  }
  
  /**
   * Assert cache hit detected
   */
  static verifyCache(response1, response2) {
    if (!response2.cached) {
      throw new Error('Second response should be cached');
    }
  }
  
  /**
   * Assert idempotent result equivalence
   */
  static verifyIdempotence(result1, result2) {
    if (JSON.stringify(result1) !== JSON.stringify(result2)) {
      throw new Error('Idempotent results must be identical');
    }
  }
  
  /**
   * Assert lock acquired
   */
  static verifyLockAcquired(lockResult) {
    if (!lockResult.success) {
      throw new Error('Lock acquisition failed');
    }
  }
  
  /**
   * Assert lock rejected
   */
  static verifyLockRejected(lockResult) {
    if (lockResult.success) {
      throw new Error('Lock should have been rejected');
    }
  }
}

// ============================================================
// TEST HELPERS
// ============================================================

class TestHelpers {
  /**
   * Generate consistent test data
   */
  static generatePayoutData(overrides = {}) {
    return {
      amount: 5000,
      currency: 'usd',
      freelancerStripeAccountId: 'acct_' + Math.random().toString(36).substr(2, 9),
      contractId: 'contract_' + Date.now(),
      milestoneId: 'milestone_' + Date.now(),
      userId: 'user_' + Date.now(),
      ...overrides,
    };
  }
  
  /**
   * Generate webhook payload
   */
  static generateWebhookPayload(eventType = 'payment_intent.succeeded', overrides = {}) {
    const eventId = 'evt_' + Date.now();
    
    if (eventType === 'payment_intent.succeeded') {
      return {
        id: eventId,
        type: eventType,
        data: {
          object: {
            id: 'pi_' + Date.now(),
            amount: 5000,
            status: 'succeeded',
            ...overrides,
          },
        },
      };
    } else if (eventType === 'charge.refunded') {
      return {
        id: eventId,
        type: eventType,
        data: {
          object: {
            id: 'ch_' + Date.now(),
            amount: 5000,
            refunded: true,
            ...overrides,
          },
        },
      };
    } else if (eventType === 'payout.paid') {
      return {
        id: eventId,
        type: eventType,
        data: {
          object: {
            id: 'po_' + Date.now(),
            amount: 4500,
            status: 'paid',
            ...overrides,
          },
        },
      };
    }
  }
  
  /**
   * Wait for condition with timeout
   */
  static async waitFor(condition, timeout = 5000, interval = 100) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (condition()) return true;
      await new Promise(r => setTimeout(r, interval));
    }
    return false;
  }
  
  /**
   * Simulate concurrent operations
   */
  static async runConcurrent(operation, count = 10) {
    const promises = [];
    for (let i = 0; i < count; i++) {
      promises.push(operation(i));
    }
    return Promise.all(promises);
  }
  
  /**
   * Measure operation latency
   */
  static async measureLatency(operation, name = 'operation') {
    const startTime = Date.now();
    const result = await operation();
    const latency = Date.now() - startTime;
    
    console.log(`${name} latency: ${latency}ms`);
    return { result, latency };
  }
}

// ============================================================
// TEST HOOKS
// ============================================================

exports.beforeEach = (t) => {
  t.context.fixtures = TestFixtures;
  t.context.stripe = MockStripe;
  t.context.assertions = PaymentAssertions;
  t.context.helpers = TestHelpers;
  t.context.sandbox = sinon.createSandbox();
};

exports.afterEach = (t) => {
  t.context.sandbox?.restore?.();
  sinon.restore();
};

// ============================================================
// EXPORT TEST UTILITIES
// ============================================================

module.exports = {
  TestFixtures,
  MockStripe,
  PaymentAssertions,
  TestHelpers,
};
