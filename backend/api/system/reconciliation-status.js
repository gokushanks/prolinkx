/**
 * Phase 11 Step 8 — Consistency Check Endpoint (System Reconciliation Status)
 * 
 * Provides real-time status of system reconciliation across:
 * - Stripe (payment processor)
 * - Blockchain (smart contracts)
 * - Ledger (internal database)
 * 
 * Returns: { "stripe": "ok", "blockchain": "ok", "ledger": "consistent" }
 */

const express = require('express');
const logger = require('../utils/logger');

const router = express.Router();

/**
 * Stripe Health Check
 */
async function checkStripeHealth() {
  try {
    if (!global.paymentService) {
      return {
        status: 'unknown',
        message: 'Payment service not available',
        lastCheck: new Date(),
      };
    }

    // Check connectivity and recent transactions
    const stripeClient = global.paymentService.stripeClient;
    if (!stripeClient) {
      return {
        status: 'unknown',
        message: 'Stripe client not initialized',
        lastCheck: new Date(),
      };
    }

    // Test API connectivity
    try {
      const account = await stripeClient.account.retrieve();
      
      return {
        status: 'ok',
        message: 'Stripe API responsive',
        accountId: account?.id,
        lastCheck: new Date(),
        charges: {
          processed24h: await stripeClient.charges.list({ limit: 1 })
            .then(result => result.data.length)
            .catch(() => 0),
        },
      };
    } catch (stripeErr) {
      logger.error('[reconciliation] Stripe health check failed:', stripeErr.message);
      
      return {
        status: 'degraded',
        message: `Stripe API error: ${stripeErr.message}`,
        error: stripeErr.message,
        lastCheck: new Date(),
      };
    }
  } catch (err) {
    logger.error('[reconciliation] Error checking Stripe health:', err);
    
    return {
      status: 'error',
      message: err.message,
      lastCheck: new Date(),
    };
  }
}

/**
 * Blockchain Health Check
 */
async function checkBlockchainHealth() {
  try {
    if (!global.blockchainReconciliation) {
      return {
        status: 'unknown',
        message: 'Blockchain reconciliation not available',
        lastCheck: new Date(),
      };
    }

    const provider = global.blockchainReconciliation.getProvider?.();
    if (!provider) {
      return {
        status: 'unknown',
        message: 'Blockchain provider not initialized',
        lastCheck: new Date(),
      };
    }

    // Check network connectivity
    try {
      const blockNumber = await provider.getBlockNumber();
      const gasPrice = await provider.getGasPrice();
      
      return {
        status: 'ok',
        message: 'Blockchain network responsive',
        network: global.blockchainReconciliation.getNetworkName?.() || 'unknown',
        blockNumber,
        gasPrice: gasPrice.toString(),
        lastCheck: new Date(),
      };
    } catch (providerErr) {
      logger.error('[reconciliation] Blockchain provider error:', providerErr.message);
      
      return {
        status: 'degraded',
        message: `Blockchain RPC error: ${providerErr.message}`,
        error: providerErr.message,
        lastCheck: new Date(),
      };
    }
  } catch (err) {
    logger.error('[reconciliation] Error checking blockchain health:', err);
    
    return {
      status: 'error',
      message: err.message,
      lastCheck: new Date(),
    };
  }
}

/**
 * Ledger (Database) Consistency Check
 */
async function checkLedgerConsistency() {
  try {
    if (!global.transactionManager) {
      return {
        status: 'unknown',
        message: 'Transaction manager not available',
        lastCheck: new Date(),
      };
    }

    // Check database connectivity
    try {
      const dbHealth = await global.transactionManager.healthCheck?.();
      
      if (!dbHealth) {
        return {
          status: 'unknown',
          message: 'Health check not supported',
          lastCheck: new Date(),
        };
      }

      // Verify ledger consistency
      const consistencyCheck = await global.transactionManager.verifyLedgerConsistency?.();
      
      if (!consistencyCheck) {
        return {
          status: 'ok',
          message: 'Database responsive',
          connection: dbHealth.connected ? 'ok' : 'failed',
          lastCheck: new Date(),
        };
      }

      const isConsistent = consistencyCheck.isConsistent !== false;
      
      return {
        status: isConsistent ? 'consistent' : 'inconsistent',
        message: isConsistent 
          ? 'Ledger is consistent across all tables'
          : 'Inconsistencies detected',
        inconsistencies: consistencyCheck.inconsistencies || [],
        totals: consistencyCheck.totals || {},
        lastCheck: new Date(),
      };
    } catch (txErr) {
      logger.error('[reconciliation] Transaction manager error:', txErr.message);
      
      return {
        status: 'error',
        message: `Database error: ${txErr.message}`,
        error: txErr.message,
        lastCheck: new Date(),
      };
    }
  } catch (err) {
    logger.error('[reconciliation] Error checking ledger consistency:', err);
    
    return {
      status: 'error',
      message: err.message,
      lastCheck: new Date(),
    };
  }
}

/**
 * GET /api/system/reconciliation-status
 * 
 * Returns reconciliation status for all systems
 * 
 * Response:
 * {
 *   "stripe": "ok|degraded|error|unknown",
 *   "blockchain": "ok|degraded|error|unknown",
 *   "ledger": "consistent|inconsistent|error|unknown",
 *   "overallStatus": "healthy|degraded|unhealthy",
 *   "timestamp": "2024-01-15T18:30:00Z",
 *   "details": { ... }
 * }
 */
router.get('/reconciliation-status', async (req, res) => {
  try {
    logger.info('[reconciliation] Running system reconciliation check');
    
    const startTime = Date.now();

    // Run all checks in parallel
    const [stripeHealth, blockchainHealth, ledgerHealth] = await Promise.all([
      checkStripeHealth(),
      checkBlockchainHealth(),
      checkLedgerConsistency(),
    ]);

    const duration = Date.now() - startTime;

    // Determine overall status
    const systemStatuses = [
      stripeHealth.status,
      blockchainHealth.status,
      ledgerHealth.status,
    ];

    let overallStatus = 'healthy';
    if (systemStatuses.some(s => s === 'error' || s === 'inconsistent')) {
      overallStatus = 'unhealthy';
    } else if (systemStatuses.some(s => s === 'degraded' || s === 'inconsistent')) {
      overallStatus = 'degraded';
    }

    const response = {
      success: true,
      timestamp: new Date().toISOString(),
      overallStatus,
      systems: {
        stripe: stripeHealth.status,
        blockchain: blockchainHealth.status,
        ledger: ledgerHealth.status,
      },
      details: {
        stripe: stripeHealth,
        blockchain: blockchainHealth,
        ledger: ledgerHealth,
      },
      duration: {
        ms: duration,
      },
    };

    // Log audit event
    if (global.auditLog && overallStatus !== 'healthy') {
      global.auditLog.logEvent({
        eventType: 'RECONCILIATION_CHECK_PERFORMED',
        entityType: 'SystemHealth',
        entityId: 'system',
        action: 'CHECKED',
        details: {
          overallStatus,
          systems: response.systems,
          duration,
        },
      });
    }

    const httpStatus = overallStatus === 'healthy' ? 200 : 503;
    res.status(httpStatus).json(response);

  } catch (err) {
    logger.error('[reconciliation] Error during reconciliation check:', err);

    res.status(500).json({
      success: false,
      error: 'Reconciliation check failed',
      message: err.message,
      timestamp: new Date().toISOString(),
    });
  }
});

/**
 * GET /api/system/reconciliation-status/stripe
 * 
 * Returns only Stripe health status
 */
router.get('/reconciliation-status/stripe', async (req, res) => {
  try {
    const health = await checkStripeHealth();
    
    const httpStatus = health.status === 'ok' ? 200 : health.status === 'degraded' ? 503 : 500;
    
    res.status(httpStatus).json({
      success: true,
      timestamp: new Date().toISOString(),
      stripe: health,
    });
  } catch (err) {
    logger.error('[reconciliation] Error checking Stripe:', err);
    res.status(500).json({
      success: false,
      error: 'Stripe check failed',
      message: err.message,
    });
  }
});

/**
 * GET /api/system/reconciliation-status/blockchain
 * 
 * Returns only Blockchain health status
 */
router.get('/reconciliation-status/blockchain', async (req, res) => {
  try {
    const health = await checkBlockchainHealth();
    
    const httpStatus = health.status === 'ok' ? 200 : health.status === 'degraded' ? 503 : 500;
    
    res.status(httpStatus).json({
      success: true,
      timestamp: new Date().toISOString(),
      blockchain: health,
    });
  } catch (err) {
    logger.error('[reconciliation] Error checking blockchain:', err);
    res.status(500).json({
      success: false,
      error: 'Blockchain check failed',
      message: err.message,
    });
  }
});

/**
 * GET /api/system/reconciliation-status/ledger
 * 
 * Returns only Ledger consistency status
 */
router.get('/reconciliation-status/ledger', async (req, res) => {
  try {
    const health = await checkLedgerConsistency();
    
    const httpStatus = health.status === 'consistent' ? 200 : health.status === 'error' ? 500 : 503;
    
    res.status(httpStatus).json({
      success: true,
      timestamp: new Date().toISOString(),
      ledger: health,
    });
  } catch (err) {
    logger.error('[reconciliation] Error checking ledger:', err);
    res.status(500).json({
      success: false,
      error: 'Ledger check failed',
      message: err.message,
    });
  }
});

module.exports = router;
