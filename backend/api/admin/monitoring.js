/**
 * Phase 11 Step 11 — Monitoring Admin Endpoints
 * 
 * Endpoints for viewing and managing monitoring alerts
 */

const express = require('express');
const router = express.Router();
const logger = require('../../utils/logger');
const { MonitoringHooks } = require('../../monitoring/monitoring-hooks');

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
 * POST /api/admin/monitoring/run-checks
 * Run all monitoring checks
 */
router.post('/monitoring/run-checks', adminAuth, async (req, res) => {
  try {
    logger.info('[monitoring-endpoints] Running all checks');

    if (!global.transactionManager || !global.reconciliationStatus) {
      return res.status(503).json({
        error: 'Services not available',
        message: 'Required services not initialized',
      });
    }

    const hooks = new MonitoringHooks();
    const status = await hooks.runAllChecks(
      global.transactionManager,
      global.reconciliationStatus
    );

    res.json({
      operation: 'run-all-checks',
      result: status,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[monitoring-endpoints] Check error:', err);
    res.status(500).json({
      error: 'Monitoring check failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/admin/monitoring/check/:checkType
 * Run specific monitoring check
 * 
 * checkType: ledger | amounts | hashes | reconciliation | orphaned
 */
router.post('/monitoring/check/:checkType', adminAuth, async (req, res) => {
  const { checkType } = req.params;

  try {
    logger.info('[monitoring-endpoints] Running check:', checkType);

    if (!global.transactionManager) {
      return res.status(503).json({
        error: 'TransactionManager not available',
      });
    }

    const hooks = new MonitoringHooks();
    let result;

    switch (checkType) {
      case 'ledger':
        result = await hooks.checkMissingLedgerEntries(global.transactionManager);
        break;

      case 'amounts':
        result = await hooks.checkMismatchedAmounts(global.transactionManager);
        break;

      case 'hashes':
        result = await hooks.checkDuplicateTxHashes(global.transactionManager);
        break;

      case 'reconciliation':
        if (!global.reconciliationStatus) {
          return res.status(503).json({
            error: 'Reconciliation status not available',
          });
        }
        result = await hooks.checkReconciliationHealth(global.reconciliationStatus);
        break;

      case 'orphaned':
        result = await hooks.checkOrphanedTransactions(global.transactionManager);
        break;

      default:
        return res.status(400).json({
          error: 'Unknown check type',
          available: ['ledger', 'amounts', 'hashes', 'reconciliation', 'orphaned'],
        });
    }

    res.json({
      checkType,
      result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[monitoring-endpoints] Check error:', err);
    res.status(500).json({
      error: 'Check failed',
      message: err.message,
    });
  }
});

/**
 * GET /api/admin/monitoring/status
 * Get current monitoring status
 */
router.get('/monitoring/status', adminAuth, (req, res) => {
  try {
    logger.info('[monitoring-endpoints] Status check');

    res.json({
      system: 'monitoring',
      available: true,
      checks: {
        ledger: 'Monitor for missing ledger entries',
        amounts: 'Monitor for amount inconsistencies',
        hashes: 'Monitor for duplicate transaction hashes',
        reconciliation: 'Monitor system reconciliation health',
        orphaned: 'Monitor for orphaned transactions',
      },
      endpoints: {
        runAllChecks: 'POST /api/admin/monitoring/run-checks',
        runSpecificCheck: 'POST /api/admin/monitoring/check/:checkType',
        viewAlerts: 'GET /api/admin/monitoring/alerts',
        getStatus: 'GET /api/admin/monitoring/status',
        exportAlerts: 'GET /api/admin/monitoring/alerts/export',
        clearAlerts: 'POST /api/admin/monitoring/alerts/clear',
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[monitoring-endpoints] Status error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/admin/monitoring/alerts
 * Get monitoring alerts
 * Query: severity=CRITICAL|HIGH|MEDIUM, type=alertType, since=2024-01-15T10:00:00Z
 */
router.get('/monitoring/alerts', adminAuth, (req, res) => {
  try {
    const { severity, type, since } = req.query;

    logger.info('[monitoring-endpoints] Fetching alerts', {
      severity,
      type,
      since,
    });

    const hooks = new MonitoringHooks();
    const alerts = hooks.getAlerts({
      severity,
      type,
      since,
    });

    res.json({
      count: alerts.length,
      alerts,
      filters: { severity, type, since },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[monitoring-endpoints] Alerts fetch error:', err);
    res.status(500).json({
      error: 'Failed to fetch alerts',
      message: err.message,
    });
  }
});

/**
 * GET /api/admin/monitoring/alerts/export
 * Export alerts as CSV
 */
router.get('/monitoring/alerts/export', adminAuth, (req, res) => {
  try {
    const { severity, type } = req.query;

    logger.info('[monitoring-endpoints] Exporting alerts');

    const hooks = new MonitoringHooks();
    const alerts = hooks.getAlerts({ severity, type });

    if (alerts.length === 0) {
      return res.json({
        csv: 'No alerts to export',
        count: 0,
      });
    }

    // Convert to CSV
    const headers = ['timestamp', 'type', 'severity', 'message'];
    const csvRows = [headers.join(',')];

    for (const alert of alerts) {
      const row = [
        alert.timestamp,
        alert.type,
        alert.severity,
        `"${alert.message.replace(/"/g, '""')}"`,
      ];
      csvRows.push(row.join(','));
    }

    const csv = csvRows.join('\n');

    res.setHeader('Content-Disposition', 'attachment; filename=monitoring-alerts.csv');
    res.setHeader('Content-Type', 'text/csv');
    res.send(csv);
  } catch (err) {
    logger.error('[monitoring-endpoints] Export error:', err);
    res.status(500).json({
      error: 'Export failed',
      message: err.message,
    });
  }
});

/**
 * POST /api/admin/monitoring/alerts/clear
 * Clear monitoring alerts
 */
router.post('/monitoring/alerts/clear', adminAuth, (req, res) => {
  try {
    logger.info('[monitoring-endpoints] Clearing alerts');

    const hooks = new MonitoringHooks();
    hooks.clearAlerts();

    res.json({
      message: 'Alerts cleared',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[monitoring-endpoints] Clear error:', err);
    res.status(500).json({
      error: 'Clear failed',
      message: err.message,
    });
  }
});

/**
 * GET /api/admin/monitoring/dashboard
 * Get monitoring dashboard data
 */
router.get('/monitoring/dashboard', adminAuth, async (req, res) => {
  try {
    logger.info('[monitoring-endpoints] Dashboard request');

    if (!global.transactionManager || !global.reconciliationStatus) {
      return res.status(503).json({
        error: 'Services not available',
      });
    }

    const hooks = new MonitoringHooks();

    // Run quick checks
    await hooks.checkMissingLedgerEntries(global.transactionManager);
    await hooks.checkMismatchedAmounts(global.transactionManager);
    await hooks.checkDuplicateTxHashes(global.transactionManager);
    await hooks.checkReconciliationHealth(global.reconciliationStatus);

    const status = hooks.getStatus();

    res.json({
      dashboard: {
        overallHealth:
          status.criticalAlerts === 0 && status.highAlerts <= 2 ? 'HEALTHY' : 'DEGRADED',
        alertSummary: {
          critical: status.criticalAlerts,
          high: status.highAlerts,
          total: status.totalAlerts,
        },
        checks: status.checks,
        recentAlerts: status.alerts.slice(0, 10),
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('[monitoring-endpoints] Dashboard error:', err);
    res.status(500).json({
      error: 'Dashboard generation failed',
      message: err.message,
    });
  }
});

module.exports = router;
