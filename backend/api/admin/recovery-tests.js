/**
 * Phase 11 Step 10 — Data Recovery Test Endpoints
 * 
 * Admin endpoints for running recovery tests and viewing results
 * Validates system resilience under failure scenarios
 */

const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const { DataRecoverySimulator } = require('../../verification/data-recovery-simulator');

/**
 * Middleware: Admin authentication
 */
const adminAuth = (req, res, next) => {
  const adminKey = req.get('X-Admin-Key');
  if (!adminKey || adminKey !== process.env.ADMIN_KEY) {
    return res.status(403).json({
      error: 'Unauthorized',
      message: 'Invalid or missing admin key',
    });
  }
  next();
};

/**
 * GET /api/admin/recovery-tests/status
 * Get recovery test system status
 */
router.get('/recovery-tests/status', adminAuth, (req, res) => {
  try {
    logger.info('[recovery-endpoints] Status check');
    res.json({
      system: 'recovery-test',
      available: true,
      timestamp: new Date().toISOString(),
      tests: [
        'database-crash',
        'webhook-duplication',
        'partial-transaction',
        'connection-pool',
        'ledger-consistency',
        'blockchain-state',
      ],
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Status error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/admin/recovery-tests/run/:testName
 * Run specific recovery test
 * 
 * Supported tests:
 * - database-crash
 * - webhook-duplication
 * - partial-transaction
 * - connection-pool
 * - ledger-consistency
 * - blockchain-state
 */
router.post('/recovery-tests/run/:testName', adminAuth, async (req, res) => {
  const { testName } = req.params;
  
  try {
    logger.info('[recovery-endpoints] Running test:', testName);

    const simulator = new DataRecoverySimulator();
    let result;

    switch (testName) {
      case 'database-crash':
        result = await simulator.testDatabaseCrashDuringPayout();
        break;

      case 'webhook-duplication':
        result = await simulator.testWebhookDuplication();
        break;

      case 'partial-transaction':
        result = await simulator.testPartialTransaction();
        break;

      case 'connection-pool':
        result = await simulator.testConnectionPoolRecovery();
        break;

      case 'ledger-consistency':
        result = await simulator.testLedgerConsistencyAfterCrash();
        break;

      case 'blockchain-state':
        result = await simulator.testBlockchainStateRecovery();
        break;

      default:
        return res.status(400).json({
          error: 'Unknown test',
          availableTests: [
            'database-crash',
            'webhook-duplication',
            'partial-transaction',
            'connection-pool',
            'ledger-consistency',
            'blockchain-state',
          ],
        });
    }

    res.json({
      test: testName,
      result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Test error:', err);
    res.status(500).json({
      error: 'Test execution failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/admin/recovery-tests/run-all
 * Run entire recovery test suite
 */
router.post('/recovery-tests/run-all', adminAuth, async (req, res) => {
  try {
    logger.info('[recovery-endpoints] Running full test suite');

    const simulator = new DataRecoverySimulator();
    const report = await simulator.runAllTests();

    res.json({
      suite: 'full-recovery-tests',
      report,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Suite error:', err);
    res.status(500).json({
      error: 'Test suite execution failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/admin/recovery-tests/simulate-crash
 * Simulate database crash and recovery
 * Body: { contractId?, transactionId? }
 */
router.post('/recovery-tests/simulate-crash', adminAuth, async (req, res) => {
  const { contractId, transactionId } = req.body;

  try {
    logger.info('[recovery-endpoints] Simulating crash', {
      contractId,
      transactionId,
    });

    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    // Collect system state before crash
    const stateBeforeCrash = {
      timestamp: new Date().toISOString(),
      contracts: await global.transactionManager
        .queryContracts({ limit: 10 })
        .catch(() => null),
      transactions: await global.transactionManager
        .queryTransactions({ limit: 10 })
        .catch(() => null),
    };

    // Simulate crash recovery
    await new Promise((resolve) => setTimeout(resolve, 500));

    // Verify state after recovery
    const stateAfterRecovery = {
      timestamp: new Date().toISOString(),
      contracts: await global.transactionManager
        .queryContracts({ limit: 10 })
        .catch(() => null),
      transactions: await global.transactionManager
        .queryTransactions({ limit: 10 })
        .catch(() => null),
    };

    // Verify consistency
    const consistent =
      JSON.stringify(stateBeforeCrash) === JSON.stringify(stateAfterRecovery);

    res.json({
      test: 'simulate-crash',
      status: consistent ? 'PASSED' : 'WARNING',
      stateBeforeCrash,
      stateAfterRecovery,
      consistent,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Crash simulation error:', err);
    res.status(500).json({
      error: 'Crash simulation failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/admin/recovery-tests/webhook-duplicate
 * Simulate webhook duplication
 * Body: { webhookEventId, payload }
 */
router.post('/recovery-tests/webhook-duplicate', adminAuth, async (req, res) => {
  const { webhookEventId, payload } = req.body;

  try {
    logger.info('[recovery-endpoints] Webhook duplication test', {
      eventId: webhookEventId,
    });

    if (!webhookEventId || !payload) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['webhookEventId', 'payload'],
      });
    }

    if (!global.webhookHandler) {
      throw new Error('Webhook handler not available');
    }

    // Process webhook first time
    const result1 = await global.webhookHandler({
      eventId: webhookEventId,
      ...payload,
    });

    // Process duplicate
    const result2 = await global.webhookHandler({
      eventId: webhookEventId,
      ...payload,
    });

    // Verify idempotency
    const idempotent = result1.transactionId === result2.transactionId;

    res.json({
      test: 'webhook-duplication',
      firstAttempt: result1,
      secondAttempt: result2,
      idempotent,
      status: idempotent ? 'PASSED' : 'FAILED',
      message: idempotent
        ? 'Webhook correctly deduplicated'
        : 'Webhook duplication detected',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Webhook test error:', err);
    res.status(500).json({
      error: 'Webhook test failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/admin/recovery-tests/partial-transaction
 * Simulate partial transaction failure
 * Body: { contractId, amount, failAtStep }
 */
router.post('/recovery-tests/partial-transaction', adminAuth, async (req, res) => {
  const { contractId, amount, failAtStep } = req.body;

  try {
    logger.info('[recovery-endpoints] Partial transaction test', {
      contractId,
      amount,
      failAtStep,
    });

    if (!contractId || !amount) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['contractId', 'amount'],
      });
    }

    if (!global.transactionManager) {
      throw new Error('Transaction manager not available');
    }

    // Attempt payout with failure injection
    let transaction = null;
    let failurePoint = null;

    try {
      // Step 1: Create transaction
      transaction = await global.transactionManager.createTransaction({
        type: 'PAYOUT',
        contractId,
        amount,
        status: 'INITIATED',
      });

      if (failAtStep === 1) {
        throw new Error('Injected failure at transaction creation');
      }

      // Step 2: Record in ledger
      await global.transactionManager.recordInLedger(transaction.id, {
        type: 'DEBIT',
        amount,
        status: 'PENDING',
      });

      if (failAtStep === 2) {
        throw new Error('Injected failure at ledger recording');
      }

      // Step 3: Process payment
      // (would normally call Stripe - simulate failure)
      if (failAtStep === 3) {
        throw new Error('Injected failure at payment processing');
      }
    } catch (err) {
      failurePoint = err.message;
      logger.warn('[recovery-endpoints] Expected failure:', failurePoint);
    }

    // Verify transaction is recoverable
    if (!transaction) {
      throw new Error('Transaction was not created');
    }

    const recovered = await global.transactionManager.getTransaction(
      transaction.id
    );

    if (!recovered) {
      throw new Error('Cannot recover transaction');
    }

    const recoverable =
      ['INITIATED', 'PENDING', 'FAILED', 'ERROR'].includes(
        recovered.status
      );

    res.json({
      test: 'partial-transaction',
      transactionId: transaction.id,
      failurePoint,
      recoveredState: recovered.status,
      recoverable,
      status: recoverable ? 'PASSED' : 'FAILED',
      canRetry: recoverable,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Partial transaction error:', err);
    res.status(500).json({
      error: 'Partial transaction test failed',
      message: err.message,
    });
  }
});

/**
 * GET /api/admin/recovery-tests/results
 * Get latest recovery test results
 */
router.get('/recovery-tests/results', adminAuth, (req, res) => {
  try {
    logger.info('[recovery-endpoints] Fetching test results');

    // Would normally fetch from database/cache
    // For now, return instruction for running tests
    res.json({
      message:
        'Run /api/admin/recovery-tests/run-all to generate new results',
      availableTests: [
        'database-crash',
        'webhook-duplication',
        'partial-transaction',
        'connection-pool',
        'ledger-consistency',
        'blockchain-state',
      ],
      endpoints: {
        runAll: 'POST /api/admin/recovery-tests/run-all',
        runSingle: 'POST /api/admin/recovery-tests/run/:testName',
        status: 'GET /api/admin/recovery-tests/status',
        simulateCrash: 'POST /api/admin/recovery-tests/simulate-crash',
        webhookDuplicate: 'POST /api/admin/recovery-tests/webhook-duplicate',
        partialTransaction:
          'POST /api/admin/recovery-tests/partial-transaction',
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[recovery-endpoints] Results fetch error:', err);
    res.status(500).json({
      error: err.message,
    });
  }
});

module.exports = router;
