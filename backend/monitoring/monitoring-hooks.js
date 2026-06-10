/**
 * Phase 11 Step 11 — Monitoring Hooks
 * 
 * Real-time monitoring and alerting for system health issues:
 * - Missing ledger entries
 * - Mismatched transaction amounts
 * - Duplicate transaction hashes
 * - Failed reconciliation
 * - Orphaned transactions
 * - Inconsistent state
 */

const logger = require('../utils/logger');

/**
 * Monitoring Hooks System
 * 
 * Watches for critical issues and triggers alerts
 */
class MonitoringHooks {
  constructor() {
    this.alerts = [];
    this.checks = {
      ledgerIntegrity: null,
      amountConsistency: null,
      txHashDuplicates: null,
      reconciliationHealth: null,
    };
    this.alertThresholds = {
      missingLedgerEntries: 1, // Alert if 1+ missing
      mismatchedAmounts: 1, // Alert if 1+ mismatches
      duplicateTxHashes: 1, // Alert if any duplicates
      failedReconciliation: 1, // Alert if failed
      orphanedTransactions: 5, // Alert if 5+ orphaned
    };
  }

  /**
   * Check 1: Missing Ledger Entries
   * Validates every transaction has a corresponding ledger entry
   */
  async checkMissingLedgerEntries(transactionManager) {
    try {
      logger.info('[monitoring] Checking for missing ledger entries');

      if (!transactionManager) {
        throw new Error('TransactionManager not available');
      }

      // Get all transactions
      const transactions = await transactionManager.queryTransactions({
        limit: 10000,
      });

      if (!transactions || transactions.length === 0) {
        logger.info('[monitoring] No transactions to check');
        return { status: 'OK', missingCount: 0 };
      }

      // Check each transaction has ledger entry
      const missingLedgers = [];

      for (const tx of transactions) {
        try {
          const ledgerEntry = await transactionManager.getLedgerEntry({
            transactionId: tx.id,
          });

          if (!ledgerEntry) {
            missingLedgers.push({
              transactionId: tx.id,
              amount: tx.amount,
              status: tx.status,
              createdAt: tx.createdAt,
            });
          }
        } catch (err) {
          logger.warn('[monitoring] Error checking ledger for tx:', tx.id, err);
        }
      }

      const hasMissing = missingLedgers.length >= this.alertThresholds.missingLedgerEntries;

      if (hasMissing) {
        this.createAlert('MISSING_LEDGER_ENTRIES', {
          count: missingLedgers.length,
          transactions: missingLedgers.slice(0, 10), // First 10
          severity: 'CRITICAL',
          message: `${missingLedgers.length} transactions missing ledger entries`,
        });
      }

      logger.info('[monitoring] Ledger integrity check:', {
        total: transactions.length,
        missing: missingLedgers.length,
        status: hasMissing ? 'ALERT' : 'OK',
      });

      this.checks.ledgerIntegrity = {
        timestamp: new Date().toISOString(),
        status: hasMissing ? 'ALERT' : 'OK',
        missingCount: missingLedgers.length,
        totalTransactions: transactions.length,
      };

      return this.checks.ledgerIntegrity;
    } catch (err) {
      logger.error('[monitoring] Ledger check failed:', err);
      this.createAlert('LEDGER_CHECK_FAILED', {
        error: err.message,
        severity: 'HIGH',
      });
      return { status: 'ERROR', error: err.message };
    }
  }

  /**
   * Check 2: Mismatched Transaction Amounts
   * Validates amounts in transaction, ledger, and audits match
   */
  async checkMismatchedAmounts(transactionManager) {
    try {
      logger.info('[monitoring] Checking for amount inconsistencies');

      if (!transactionManager) {
        throw new Error('TransactionManager not available');
      }

      // Get recent transactions with ledger data
      const transactions = await transactionManager.queryTransactions({
        limit: 1000,
        recent: true,
      });

      if (!transactions || transactions.length === 0) {
        return { status: 'OK', mismatchCount: 0 };
      }

      const mismatches = [];

      for (const tx of transactions) {
        try {
          // Get ledger entry
          const ledger = await transactionManager.getLedgerEntry({
            transactionId: tx.id,
          });

          // Get audit log entries
          const auditLogs = await transactionManager.getAuditLogs({
            entityType: 'Transaction',
            entityId: tx.id,
          });

          // Check amounts match
          if (ledger && ledger.amount !== tx.amount) {
            mismatches.push({
              transactionId: tx.id,
              transactionAmount: tx.amount,
              ledgerAmount: ledger.amount,
              difference: Math.abs(tx.amount - ledger.amount),
            });
          }

          // Check audit logs match
          if (auditLogs && auditLogs.length > 0) {
            const auditAmounts = auditLogs
              .filter((log) => log.data && log.data.amount)
              .map((log) => log.data.amount);

            if (auditAmounts.length > 0 && auditAmounts[0] !== tx.amount) {
              mismatches.push({
                transactionId: tx.id,
                transactionAmount: tx.amount,
                auditAmount: auditAmounts[0],
                difference: Math.abs(tx.amount - auditAmounts[0]),
              });
            }
          }
        } catch (err) {
          logger.warn('[monitoring] Error checking amounts for tx:', tx.id, err);
        }
      }

      const hasMismatches = mismatches.length >= this.alertThresholds.mismatchedAmounts;

      if (hasMismatches) {
        this.createAlert('MISMATCHED_AMOUNTS', {
          count: mismatches.length,
          transactions: mismatches.slice(0, 10),
          severity: 'HIGH',
          message: `${mismatches.length} transactions with amount inconsistencies`,
        });
      }

      logger.info('[monitoring] Amount consistency check:', {
        total: transactions.length,
        mismatches: mismatches.length,
        status: hasMismatches ? 'ALERT' : 'OK',
      });

      this.checks.amountConsistency = {
        timestamp: new Date().toISOString(),
        status: hasMismatches ? 'ALERT' : 'OK',
        mismatchCount: mismatches.length,
        totalTransactions: transactions.length,
      };

      return this.checks.amountConsistency;
    } catch (err) {
      logger.error('[monitoring] Amount check failed:', err);
      this.createAlert('AMOUNT_CHECK_FAILED', {
        error: err.message,
        severity: 'HIGH',
      });
      return { status: 'ERROR', error: err.message };
    }
  }

  /**
   * Check 3: Duplicate Transaction Hashes
   * Validates no duplicate blockchain transaction hashes
   */
  async checkDuplicateTxHashes(transactionManager) {
    try {
      logger.info('[monitoring] Checking for duplicate transaction hashes');

      if (!transactionManager) {
        throw new Error('TransactionManager not available');
      }

      // Get all blockchain transactions
      const blockchainTxs = await transactionManager.queryTransactions({
        type: 'BLOCKCHAIN_TRANSFER',
        limit: 10000,
      });

      if (!blockchainTxs || blockchainTxs.length === 0) {
        return { status: 'OK', duplicateCount: 0 };
      }

      // Build hash map and find duplicates
      const hashMap = {};
      const duplicates = [];

      for (const tx of blockchainTxs) {
        if (!tx.txHash) {
          continue; // Skip if no hash
        }

        if (hashMap[tx.txHash]) {
          duplicates.push({
            txHash: tx.txHash,
            transactions: [hashMap[tx.txHash].id, tx.id],
            count: (hashMap[tx.txHash].count || 1) + 1,
          });
          hashMap[tx.txHash].count = (hashMap[tx.txHash].count || 1) + 1;
        } else {
          hashMap[tx.txHash] = {
            id: tx.id,
            amount: tx.amount,
            status: tx.status,
          };
        }
      }

      const hasDuplicates = duplicates.length >= this.alertThresholds.duplicateTxHashes;

      if (hasDuplicates) {
        this.createAlert('DUPLICATE_TX_HASHES', {
          count: duplicates.length,
          duplicates: duplicates.slice(0, 10),
          severity: 'CRITICAL',
          message: `Found ${duplicates.length} duplicate blockchain transaction hashes`,
        });
      }

      logger.info('[monitoring] TX hash uniqueness check:', {
        total: blockchainTxs.length,
        duplicates: duplicates.length,
        status: hasDuplicates ? 'ALERT' : 'OK',
      });

      this.checks.txHashDuplicates = {
        timestamp: new Date().toISOString(),
        status: hasDuplicates ? 'ALERT' : 'OK',
        duplicateCount: duplicates.length,
        totalBlockchainTxs: blockchainTxs.length,
      };

      return this.checks.txHashDuplicates;
    } catch (err) {
      logger.error('[monitoring] TX hash check failed:', err);
      this.createAlert('TX_HASH_CHECK_FAILED', {
        error: err.message,
        severity: 'HIGH',
      });
      return { status: 'ERROR', error: err.message };
    }
  }

  /**
   * Check 4: Reconciliation Health
   * Validates system reconciliation with Stripe, blockchain, ledger
   */
  async checkReconciliationHealth(reconciliationStatus) {
    try {
      logger.info('[monitoring] Checking reconciliation health');

      if (!reconciliationStatus) {
        throw new Error('Reconciliation status service not available');
      }

      // Check Stripe health
      const stripeHealth = await reconciliationStatus.checkStripeHealth?.();
      const stripeHealthy = stripeHealth?.status === 'ok';

      // Check blockchain health
      const blockchainHealth = await reconciliationStatus.checkBlockchainHealth?.();
      const blockchainHealthy = blockchainHealth?.status === 'ok';

      // Check ledger health
      const ledgerHealth = await reconciliationStatus.checkLedgerConsistency?.();
      const ledgerHealthy = ledgerHealth?.isConsistent === true;

      const allHealthy = stripeHealthy && blockchainHealthy && ledgerHealthy;
      const failedCount = [!stripeHealthy, !blockchainHealthy, !ledgerHealthy].filter(
        (x) => x
      ).length;

      if (!allHealthy && failedCount >= this.alertThresholds.failedReconciliation) {
        this.createAlert('RECONCILIATION_FAILED', {
          stripe: stripeHealthy ? 'OK' : 'FAILED',
          blockchain: blockchainHealthy ? 'OK' : 'FAILED',
          ledger: ledgerHealthy ? 'OK' : 'FAILED',
          failedSystems: failedCount,
          severity: failedCount >= 2 ? 'CRITICAL' : 'HIGH',
          message: `Reconciliation check failed for ${failedCount} system(s)`,
        });
      }

      logger.info('[monitoring] Reconciliation health check:', {
        stripe: stripeHealthy ? 'OK' : 'FAILED',
        blockchain: blockchainHealthy ? 'OK' : 'FAILED',
        ledger: ledgerHealthy ? 'OK' : 'FAILED',
        status: allHealthy ? 'OK' : 'ALERT',
      });

      this.checks.reconciliationHealth = {
        timestamp: new Date().toISOString(),
        status: allHealthy ? 'OK' : 'ALERT',
        systems: {
          stripe: stripeHealthy ? 'OK' : 'FAILED',
          blockchain: blockchainHealthy ? 'OK' : 'FAILED',
          ledger: ledgerHealthy ? 'OK' : 'FAILED',
        },
      };

      return this.checks.reconciliationHealth;
    } catch (err) {
      logger.error('[monitoring] Reconciliation check failed:', err);
      this.createAlert('RECONCILIATION_CHECK_FAILED', {
        error: err.message,
        severity: 'HIGH',
      });
      return { status: 'ERROR', error: err.message };
    }
  }

  /**
   * Check 5: Orphaned Transactions
   * Validates no transactions exist without contracts or ledgers
   */
  async checkOrphanedTransactions(transactionManager) {
    try {
      logger.info('[monitoring] Checking for orphaned transactions');

      if (!transactionManager) {
        throw new Error('TransactionManager not available');
      }

      const transactions = await transactionManager.queryTransactions({
        limit: 10000,
      });

      if (!transactions || transactions.length === 0) {
        return { status: 'OK', orphanedCount: 0 };
      }

      const orphaned = [];

      for (const tx of transactions) {
        try {
          // Check if contract exists
          const contract = await transactionManager.getContract(tx.contractId);

          if (!contract) {
            orphaned.push({
              transactionId: tx.id,
              contractId: tx.contractId,
              reason: 'Contract not found',
            });
            continue;
          }

          // Check if ledger entry exists
          const ledger = await transactionManager.getLedgerEntry({
            transactionId: tx.id,
          });

          if (!ledger) {
            orphaned.push({
              transactionId: tx.id,
              contractId: tx.contractId,
              reason: 'No ledger entry',
            });
          }
        } catch (err) {
          logger.warn('[monitoring] Error checking orphan status for tx:', tx.id, err);
        }
      }

      const hasOrphaned = orphaned.length >= this.alertThresholds.orphanedTransactions;

      if (hasOrphaned) {
        this.createAlert('ORPHANED_TRANSACTIONS', {
          count: orphaned.length,
          transactions: orphaned.slice(0, 10),
          severity: 'HIGH',
          message: `Found ${orphaned.length} orphaned transactions`,
        });
      }

      logger.info('[monitoring] Orphaned transaction check:', {
        total: transactions.length,
        orphaned: orphaned.length,
        status: hasOrphaned ? 'ALERT' : 'OK',
      });

      return {
        timestamp: new Date().toISOString(),
        status: hasOrphaned ? 'ALERT' : 'OK',
        orphanedCount: orphaned.length,
        totalTransactions: transactions.length,
      };
    } catch (err) {
      logger.error('[monitoring] Orphaned check failed:', err);
      this.createAlert('ORPHANED_CHECK_FAILED', {
        error: err.message,
        severity: 'HIGH',
      });
      return { status: 'ERROR', error: err.message };
    }
  }

  /**
   * Create and store alert
   */
  createAlert(alertType, details) {
    const alert = {
      timestamp: new Date().toISOString(),
      type: alertType,
      severity: details.severity || 'MEDIUM',
      message: details.message || alertType,
      details,
    };

    this.alerts.push(alert);

    // Log alert based on severity
    if (alert.severity === 'CRITICAL') {
      logger.error(`[monitoring-alert] CRITICAL: ${alert.message}`, details);
    } else if (alert.severity === 'HIGH') {
      logger.warn(`[monitoring-alert] HIGH: ${alert.message}`, details);
    } else {
      logger.info(`[monitoring-alert] MEDIUM: ${alert.message}`, details);
    }

    // Trigger notification (implement custom handler)
    this.sendNotification(alert);

    return alert;
  }

  /**
   * Send alert notification (customize for your system)
   */
  sendNotification(alert) {
    // Implement custom notification logic:
    // - Send to Slack
    // - Send email
    // - Create PagerDuty incident
    // - Push to monitoring system
    logger.info('[monitoring] Alert notification sent:', {
      type: alert.type,
      severity: alert.severity,
    });
  }

  /**
   * Get all alerts
   */
  getAlerts(filter = {}) {
    let filtered = this.alerts;

    if (filter.severity) {
      filtered = filtered.filter((a) => a.severity === filter.severity);
    }

    if (filter.type) {
      filtered = filtered.filter((a) => a.type === filter.type);
    }

    if (filter.since) {
      filtered = filtered.filter((a) => new Date(a.timestamp) > new Date(filter.since));
    }

    return filtered;
  }

  /**
   * Get monitoring status dashboard
   */
  getStatus() {
    return {
      timestamp: new Date().toISOString(),
      totalAlerts: this.alerts.length,
      criticalAlerts: this.alerts.filter((a) => a.severity === 'CRITICAL').length,
      highAlerts: this.alerts.filter((a) => a.severity === 'HIGH').length,
      checks: this.checks,
      alerts: this.alerts.slice(-20), // Last 20 alerts
    };
  }

  /**
   * Run all monitoring checks
   */
  async runAllChecks(transactionManager, reconciliationStatus) {
    logger.info('[monitoring] Running all system checks');

    this.alerts = []; // Clear alerts

    try {
      await this.checkMissingLedgerEntries(transactionManager);
      await this.checkMismatchedAmounts(transactionManager);
      await this.checkDuplicateTxHashes(transactionManager);
      await this.checkOrphanedTransactions(transactionManager);
      await this.checkReconciliationHealth(reconciliationStatus);

      logger.info('[monitoring] All checks completed', {
        alerts: this.alerts.length,
      });

      return this.getStatus();
    } catch (err) {
      logger.error('[monitoring] Error running all checks:', err);
      throw err;
    }
  }

  /**
   * Clear alert history
   */
  clearAlerts() {
    const count = this.alerts.length;
    this.alerts = [];
    logger.info('[monitoring] Cleared', count, 'alerts');
  }
}

module.exports = {
  MonitoringHooks,
};
