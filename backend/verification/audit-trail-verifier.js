/**
 * Phase 11 Step 9 — Audit Trail Verification
 * 
 * Ensures comprehensive logging and validates consistency across:
 * - Contract changes (creation, updates, status changes)
 * - Payment operations (transfers, refunds, disputes)
 * - Dispute events (filing, resolution, findings)
 * - Cross-references between tables
 */

const logger = require('../utils/logger');

/**
 * Audit Trail Verification Engine
 */
class AuditTrailVerifier {
  constructor() {
    this.errors = [];
    this.warnings = [];
    this.stats = {
      contractsVerified: 0,
      paymentsVerified: 0,
      disputesVerified: 0,
      logsChecked: 0,
      inconsistenciesFound: 0,
    };
  }

  /**
   * Verify contract audit trail
   * Ensures every contract change is logged
   */
  async verifyContractAuditTrail(contractId) {
    try {
      if (!global.transactionManager) {
        throw new Error('Transaction manager not available');
      }

      // Get contract from database
      const contract = await global.transactionManager.getContract(contractId);
      if (!contract) {
        this.errors.push(`Contract not found: ${contractId}`);
        return false;
      }

      // Get all audit logs for this contract
      const contractLogs = await global.transactionManager.getAuditLogs({
        entityType: 'Contract',
        entityId: contractId,
        limit: 1000,
      });

      if (!contractLogs || contractLogs.length === 0) {
        this.errors.push(`No audit logs found for contract ${contractId}`);
        return false;
      }

      // Verify critical events are logged
      const requiredEvents = [];

      // Check for creation event
      const creationLog = contractLogs.find((log) =>
        ['CONTRACT_CREATED', 'CONTRACT_INITIALIZED'].includes(log.eventType)
      );
      if (!creationLog) {
        this.errors.push(`Missing creation log for contract ${contractId}`);
        return false;
      }

      // Check for status changes
      const statusChanges = contractLogs.filter((log) =>
        log.eventType.includes('STATUS_CHANGED') || log.eventType.includes('UPDATED')
      );

      // Verify milestone completions are logged
      if (contract.milestones && contract.milestones.length > 0) {
        for (const milestone of contract.milestones) {
          if (milestone.status === 'COMPLETED') {
            const milestoneLog = contractLogs.find(
              (log) =>
                log.eventType.includes('MILESTONE') &&
                log.details?.milestoneId === milestone.id &&
                log.eventType.includes('COMPLETED')
            );
            if (!milestoneLog) {
              this.warnings.push(
                `Missing completion log for milestone ${milestone.id} in contract ${contractId}`
              );
            }
          }
        }
      }

      // Check for disputes if any
      if (contract.disputeStatus === 'ACTIVE' || contract.disputeStatus === 'RESOLVED') {
        const disputeLogs = contractLogs.filter((log) =>
          log.eventType.includes('DISPUTE')
        );
        if (disputeLogs.length === 0) {
          this.errors.push(
            `Contract ${contractId} has dispute but no dispute logs`
          );
          return false;
        }
      }

      logger.info('[audit-verification] Contract audit trail verified', {
        contractId,
        logsFound: contractLogs.length,
        statusChanges: statusChanges.length,
      });

      this.stats.contractsVerified++;
      return true;
    } catch (err) {
      logger.error('[audit-verification] Error verifying contract audit trail:', err);
      this.errors.push(`Contract audit trail verification error: ${err.message}`);
      return false;
    }
  }

  /**
   * Verify payment audit trail
   * Ensures every payment transaction is logged with full context
   */
  async verifyPaymentAuditTrail(transactionId) {
    try {
      if (!global.transactionManager) {
        throw new Error('Transaction manager not available');
      }

      // Get transaction record
      const transaction = await global.transactionManager.getTransaction(transactionId);
      if (!transaction) {
        this.errors.push(`Transaction not found: ${transactionId}`);
        return false;
      }

      // Get all audit logs for this transaction
      const paymentLogs = await global.transactionManager.getAuditLogs({
        entityType: 'Transaction',
        entityId: transactionId,
        limit: 100,
      });

      if (!paymentLogs || paymentLogs.length === 0) {
        this.errors.push(`No audit logs found for transaction ${transactionId}`);
        return false;
      }

      // Verify transaction creation is logged
      const creationLog = paymentLogs.find((log) =>
        log.eventType.includes('CREATED') || log.eventType.includes('INITIATED')
      );
      if (!creationLog) {
        this.errors.push(`Missing creation log for transaction ${transactionId}`);
        return false;
      }

      // Verify proper amount logging
      if (Math.abs(transaction.amount - (creationLog.details?.amount || 0)) > 0.01) {
        this.errors.push(
          `Amount mismatch in transaction logs for ${transactionId}`
        );
        return false;
      }

      // Verify recipient/sender information
      if (!creationLog.details?.recipientId && !creationLog.details?.stripeAccountId) {
        this.errors.push(
          `Missing recipient information in transaction log ${transactionId}`
        );
        return false;
      }

      // Check for status progression logs
      const statusProgression = paymentLogs
        .filter((log) => log.eventType.includes('STATUS_CHANGED'))
        .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

      const expectedStates = ['PENDING', 'PROCESSING', transaction.status];
      for (const expectedState of expectedStates) {
        if (
          transaction.status === expectedState &&
          !statusProgression.some((log) => log.details?.newStatus === expectedState)
        ) {
          this.warnings.push(
            `Missing status log for transaction ${transactionId} state: ${expectedState}`
          );
        }
      }

      // If refunded, check refund logs
      if (transaction.refundedAmount > 0) {
        const refundLog = paymentLogs.find((log) =>
          log.eventType.includes('REFUND') && log.eventType.includes('PROCESSED')
        );
        if (!refundLog) {
          this.errors.push(`Missing refund log for refunded transaction ${transactionId}`);
          return false;
        }

        if (
          Math.abs(
            transaction.refundedAmount - (refundLog.details?.amount || 0)
          ) > 0.01
        ) {
          this.errors.push(
            `Refund amount mismatch in transaction logs for ${transactionId}`
          );
          return false;
        }
      }

      logger.info('[audit-verification] Payment audit trail verified', {
        transactionId,
        logsFound: paymentLogs.length,
        status: transaction.status,
      });

      this.stats.paymentsVerified++;
      return true;
    } catch (err) {
      logger.error('[audit-verification] Error verifying payment audit trail:', err);
      this.errors.push(`Payment audit trail verification error: ${err.message}`);
      return false;
    }
  }

  /**
   * Verify dispute audit trail
   * Ensures all dispute events are properly logged
   */
  async verifyDisputeAuditTrail(disputeId) {
    try {
      if (!global.transactionManager) {
        throw new Error('Transaction manager not available');
      }

      // Get dispute record
      const dispute = await global.transactionManager.getDispute(disputeId);
      if (!dispute) {
        this.errors.push(`Dispute not found: ${disputeId}`);
        return false;
      }

      // Get all audit logs for this dispute
      const disputeLogs = await global.transactionManager.getAuditLogs({
        entityType: 'Dispute',
        entityId: disputeId,
        limit: 500,
      });

      if (!disputeLogs || disputeLogs.length === 0) {
        this.errors.push(`No audit logs found for dispute ${disputeId}`);
        return false;
      }

      // Verify dispute creation is logged
      const creationLog = disputeLogs.find((log) => log.eventType === 'DISPUTE_FILED');
      if (!creationLog) {
        this.errors.push(`Missing dispute filing log for ${disputeId}`);
        return false;
      }

      // Verify reason is captured
      if (!creationLog.details?.reason) {
        this.errors.push(`Missing dispute reason in log for ${disputeId}`);
        return false;
      }

      // Verify evidence submission logs
      if (dispute.evidence && dispute.evidence.length > 0) {
        for (const evidence of dispute.evidence) {
          const evidenceLog = disputeLogs.find(
            (log) =>
              log.eventType === 'EVIDENCE_SUBMITTED' &&
              log.details?.evidenceId === evidence.id
          );
          if (!evidenceLog) {
            this.warnings.push(
              `Missing evidence submission log for evidence ${evidence.id} in dispute ${disputeId}`
            );
          }
        }
      }

      // Verify resolution logs
      if (dispute.status === 'RESOLVED' || dispute.status === 'CLOSED') {
        const resolutionLog = disputeLogs.find((log) =>
          log.eventType === 'DISPUTE_RESOLVED' || log.eventType === 'DISPUTE_CLOSED'
        );
        if (!resolutionLog) {
          this.errors.push(`Missing resolution log for resolved dispute ${disputeId}`);
          return false;
        }

        if (!resolutionLog.details?.resolution) {
          this.errors.push(`Missing resolution decision in log for ${disputeId}`);
          return false;
        }
      }

      // Verify all claim adjustments are logged
      if (dispute.claimAdjustments && dispute.claimAdjustments.length > 0) {
        for (const adjustment of dispute.claimAdjustments) {
          const adjustmentLog = disputeLogs.find(
            (log) =>
              log.eventType === 'CLAIM_ADJUSTED' &&
              log.details?.adjustmentId === adjustment.id
          );
          if (!adjustmentLog) {
            this.errors.push(
              `Missing claim adjustment log for adjustment ${adjustment.id} in dispute ${disputeId}`
            );
          }
        }
      }

      logger.info('[audit-verification] Dispute audit trail verified', {
        disputeId,
        logsFound: disputeLogs.length,
        status: dispute.status,
      });

      this.stats.disputesVerified++;
      return true;
    } catch (err) {
      logger.error('[audit-verification] Error verifying dispute audit trail:', err);
      this.errors.push(`Dispute audit trail verification error: ${err.message}`);
      return false;
    }
  }

  /**
   * Cross-verify relationships between entities
   */
  async verifyCrossReferences() {
    try {
      if (!global.transactionManager) {
        throw new Error('Transaction manager not available');
      }

      logger.info('[audit-verification] Starting cross-reference verification');

      // Get recent contracts
      const contracts = await global.transactionManager.getContracts({
        limit: 100,
        orderBy: 'createdAt DESC',
      });

      for (const contract of contracts) {
        // Verify each transaction references back to contract
        if (contract.escrowTransactionId) {
          const transaction = await global.transactionManager.getTransaction(
            contract.escrowTransactionId
          );
          if (!transaction) {
            this.errors.push(
              `Contract ${contract.id} references non-existent transaction ${contract.escrowTransactionId}`
            );
          } else if (transaction.contractId !== contract.id) {
            this.errors.push(
              `Transaction ${transaction.id} contractId mismatch with contract ${contract.id}`
            );
          }
        }

        // Verify disputes reference correct contract
        if (contract.disputes && contract.disputes.length > 0) {
          for (const dispute of contract.disputes) {
            const fullDispute = await global.transactionManager.getDispute(dispute.id);
            if (fullDispute && fullDispute.contractId !== contract.id) {
              this.errors.push(
                `Dispute ${dispute.id} contractId mismatch with contract ${contract.id}`
              );
            }
          }
        }

        // Verify audit logs exist for all contract operations
        const logs = await global.transactionManager.getAuditLogs({
          entityType: 'Contract',
          entityId: contract.id,
        });
        if (logs.length === 0) {
          this.errors.push(`Contract ${contract.id} has no audit logs`);
        }
      }

      logger.info('[audit-verification] Cross-reference verification complete', {
        contractsChecked: contracts.length,
        errorsFound: this.errors.length,
      });

      this.stats.logsChecked += contracts.length;
      return this.errors.length === 0;
    } catch (err) {
      logger.error('[audit-verification] Error verifying cross-references:', err);
      this.errors.push(`Cross-reference verification error: ${err.message}`);
      return false;
    }
  }

  /**
   * Generate verification report
   */
  getReport() {
    return {
      timestamp: new Date().toISOString(),
      summary: {
        totalErrors: this.errors.length,
        totalWarnings: this.warnings.length,
        status: this.errors.length === 0 ? 'PASSED' : 'FAILED',
      },
      statistics: this.stats,
      errors: this.errors,
      warnings: this.warnings,
    };
  }

  /**
   * Reset verifier for new verification run
   */
  reset() {
    this.errors = [];
    this.warnings = [];
    this.stats = {
      contractsVerified: 0,
      paymentsVerified: 0,
      disputesVerified: 0,
      logsChecked: 0,
      inconsistenciesFound: 0,
    };
  }
}

/**
 * Run full audit trail verification
 */
async function runFullVerification(options = {}) {
  try {
    const verifier = new AuditTrailVerifier();
    const { contractIds = [], transactionIds = [], disputeIds = [] } = options;

    logger.info('[audit-verification] Starting full audit trail verification');

    // Verify contracts
    for (const contractId of contractIds) {
      await verifier.verifyContractAuditTrail(contractId);
    }

    // Verify payments
    for (const transactionId of transactionIds) {
      await verifier.verifyPaymentAuditTrail(transactionId);
    }

    // Verify disputes
    for (const disputeId of disputeIds) {
      await verifier.verifyDisputeAuditTrail(disputeId);
    }

    // Cross-verify relationships
    await verifier.verifyCrossReferences();

    const report = verifier.getReport();

    logger.info('[audit-verification] Verification complete', {
      status: report.summary.status,
      errors: report.summary.totalErrors,
      warnings: report.summary.totalWarnings,
    });

    return report;
  } catch (err) {
    logger.error('[audit-verification] Fatal error during verification:', err);
    throw err;
  }
}

module.exports = {
  AuditTrailVerifier,
  runFullVerification,
};
