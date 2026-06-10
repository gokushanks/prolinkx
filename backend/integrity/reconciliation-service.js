/**
 * Phase 11 — Financial Reconciliation & Data Integrity Service
 * 
 * Verifies and repairs financial data inconsistencies:
 * - Escrow ledger consistency
 * - Stripe payment verification
 * - Contract state validity (FSM rules)
 * - Orphaned record detection
 * - Balance sheet verification
 * - Auto-fix capabilities
 */

const Database = require('better-sqlite3');
const logger = require('../utils/logger');

class ReconciliationService {
  constructor(db, options = {}) {
    this.db = db;
    this.config = {
      dryRun: options.dryRun !== false, // Default to dry-run for safety
      autoFix: options.autoFix === true,
      ...options,
    };

    this.results = {
      timestamp: null,
      issues: [],
      fixed: [],
      summary: {},
    };
  }

  /**
   * Run complete reconciliation
   */
  run(options = {}) {
    const dryRun = options.dryRun !== undefined ? options.dryRun : this.config.dryRun;
    const autoFix = options.autoFix !== undefined ? options.autoFix : this.config.autoFix;

    this.results = {
      timestamp: new Date().toISOString(),
      issues: [],
      fixed: [],
      summary: {
        escrowIssues: 0,
        stripeIssues: 0,
        contractIssues: 0,
        orphanedRecords: 0,
        balanceSheetIssues: 0,
      },
    };

    try {
      logger.info('ReconciliationService: Starting reconciliation', { dryRun, autoFix });

      this.reconcileEscrowLedger(dryRun, autoFix);
      this.reconcileStripePayments(dryRun, autoFix);
      this.reconcileContractState(dryRun, autoFix);
      this.reconcileOrphanedRecords(dryRun, autoFix);
      this.reconcileBalanceSheet(dryRun, autoFix);

      logger.info('ReconciliationService: Reconciliation completed', this.results.summary);

      if (dryRun) {
        logger.info('ReconciliationService: Changes NOT applied (dry-run mode)');
      } else if (autoFix) {
        logger.info(`ReconciliationService: Fixed ${this.results.fixed.length} issues`);
      }

      return this.results;
    } catch (err) {
      logger.error('ReconciliationService: Reconciliation failed', err);
      throw err;
    }
  }

  /**
   * Verify escrow ledger consistency
   */
  reconcileEscrowLedger(dryRun, autoFix) {
    try {
      logger.debug('ReconciliationService: Checking escrow ledger...');

      // Get all escrow records
      const escrowRecords = this.db.prepare(`
        SELECT id, contract_id, amount, status, created_at FROM escrow
      `).all();

      for (const escrow of escrowRecords) {
        const contract = this.db.prepare('SELECT * FROM contracts WHERE id = ?').get(escrow.contract_id);
        
        if (!contract) {
          this.addIssue('ORPHANED_ESCROW', `Escrow ${escrow.id} references non-existent contract ${escrow.contract_id}`);
          if (autoFix && !dryRun) {
            this.db.prepare('DELETE FROM escrow WHERE id = ?').run(escrow.id);
            this.addFixed('DELETED_ORPHANED_ESCROW', escrow.id);
          }
          continue;
        }

        // Check for duplicate escrows
        const duplicates = this.db.prepare(`
          SELECT COUNT(*) as count FROM escrow 
          WHERE contract_id = ? AND status = 'active'
        `).get(escrow.contract_id);

        if (duplicates.count > 1) {
          this.addIssue('DUPLICATE_ESCROW', `Contract ${escrow.contract_id} has ${duplicates.count} active escrow records`);
          // Keep latest, delete others
          if (autoFix && !dryRun) {
            this.db.prepare(`
              DELETE FROM escrow 
              WHERE contract_id = ? AND id != ? AND status = 'active'
            `).run(escrow.contract_id, escrow.id);
            this.addFixed('REMOVED_DUPLICATE_ESCROW', escrow.contract_id);
          }
        }

        // Verify amount matches contract budget
        if (escrow.amount !== contract.budget) {
          this.addIssue('ESCROW_AMOUNT_MISMATCH', `Escrow amount ${escrow.amount} != contract budget ${contract.budget}`);
          if (autoFix && !dryRun) {
            this.db.prepare('UPDATE escrow SET amount = ? WHERE id = ?').run(contract.budget, escrow.id);
            this.addFixed('CORRECTED_ESCROW_AMOUNT', escrow.id);
          }
        }
      }

      this.results.summary.escrowIssues = this.results.issues.filter(i => 
        i.type.includes('ESCROW') || i.type.includes('ORPHANED_ESCROW')
      ).length;

    } catch (err) {
      logger.error('ReconciliationService: Escrow ledger check failed', err);
      throw err;
    }
  }

  /**
   * Verify Stripe payment consistency
   */
  reconcileStripePayments(dryRun, autoFix) {
    try {
      logger.debug('ReconciliationService: Checking Stripe payments...');

      const payments = this.db.prepare(`
        SELECT id, contract_id, stripe_payment_intent_id, amount, status, created_at 
        FROM stripe_payments
      `).all();

      for (const payment of payments) {
        // Verify contract exists
        const contract = this.db.prepare('SELECT * FROM contracts WHERE id = ?').get(payment.contract_id);
        
        if (!contract) {
          this.addIssue('ORPHANED_PAYMENT', `Payment ${payment.id} references non-existent contract`);
          if (autoFix && !dryRun) {
            this.db.prepare('DELETE FROM stripe_payments WHERE id = ?').run(payment.id);
            this.addFixed('DELETED_ORPHANED_PAYMENT', payment.id);
          }
          continue;
        }

        // Check for duplicate payment intents
        const duplicates = this.db.prepare(`
          SELECT COUNT(*) as count FROM stripe_payments 
          WHERE stripe_payment_intent_id = ? AND status IN ('succeeded', 'processing')
        `).get(payment.stripe_payment_intent_id);

        if (duplicates.count > 1) {
          this.addIssue('DUPLICATE_PAYMENT', `Duplicate payment intent ${payment.stripe_payment_intent_id}`);
          if (autoFix && !dryRun) {
            // Keep earliest, mark others as cancelled
            this.db.prepare(`
              UPDATE stripe_payments 
              SET status = 'cancelled' 
              WHERE stripe_payment_intent_id = ? AND id != ? AND status = 'succeeded'
            `).run(payment.stripe_payment_intent_id, payment.id);
            this.addFixed('MARKED_DUPLICATE_PAYMENT', payment.stripe_payment_intent_id);
          }
        }

        // Verify payment age (shouldn't be > 60 days for pending)
        const ageMs = Date.now() - new Date(payment.created_at).getTime();
        const ageDays = ageMs / (1000 * 60 * 60 * 24);

        if (payment.status === 'pending' && ageDays > 60) {
          this.addIssue('STALE_PAYMENT', `Payment ${payment.id} pending for ${ageDays.toFixed(1)} days`);
          if (autoFix && !dryRun) {
            this.db.prepare('UPDATE stripe_payments SET status = ? WHERE id = ?').run('abandoned', payment.id);
            this.addFixed('MARKED_STALE_PAYMENT', payment.id);
          }
        }
      }

      this.results.summary.stripeIssues = this.results.issues.filter(i => 
        i.type.includes('PAYMENT') || i.type.includes('STRIPE')
      ).length;

    } catch (err) {
      logger.error('ReconciliationService: Stripe payment check failed', err);
      throw err;
    }
  }

  /**
   * Verify contract state validity (FSM rules)
   */
  reconcileContractState(dryRun, autoFix) {
    try {
      logger.debug('ReconciliationService: Checking contract states...');

      // Valid state transitions
      const validTransitions = {
        'draft': ['active', 'cancelled'],
        'active': ['completed', 'disputed', 'cancelled'],
        'completed': ['completed'],
        'disputed': ['completed', 'cancelled'],
        'cancelled': ['cancelled'],
      };

      const contracts = this.db.prepare(`
        SELECT id, status, previous_status FROM contracts
      `).all();

      for (const contract of contracts) {
        // Check if state is valid
        if (!validTransitions[contract.status]) {
          this.addIssue('INVALID_STATE', `Contract ${contract.id} has invalid status: ${contract.status}`);
          if (autoFix && !dryRun) {
            this.db.prepare('UPDATE contracts SET status = ? WHERE id = ?').run('draft', contract.id);
            this.addFixed('RESET_CONTRACT_STATE', contract.id);
          }
          continue;
        }

        // Check if previous state makes sense
        if (contract.previous_status && !validTransitions[contract.previous_status]) {
          this.addIssue('INVALID_PREVIOUS_STATE', `Contract ${contract.id} has invalid previous_status`);
          if (autoFix && !dryRun) {
            this.db.prepare('UPDATE contracts SET previous_status = NULL WHERE id = ?').run(contract.id);
            this.addFixed('CLEARED_INVALID_PREVIOUS_STATE', contract.id);
          }
        }
      }

      this.results.summary.contractIssues = this.results.issues.filter(i => 
        i.type.includes('STATE')
      ).length;

    } catch (err) {
      logger.error('ReconciliationService: Contract state check failed', err);
      throw err;
    }
  }

  /**
   * Detect and repair orphaned records
   */
  reconcileOrphanedRecords(dryRun, autoFix) {
    try {
      logger.debug('ReconciliationService: Checking for orphaned records...');

      // Check orphaned milestones
      const orphanedMilestones = this.db.prepare(`
        SELECT id FROM milestones 
        WHERE contract_id NOT IN (SELECT id FROM contracts)
      `).all();

      if (orphanedMilestones.length > 0) {
        this.addIssue('ORPHANED_MILESTONES', `Found ${orphanedMilestones.length} orphaned milestones`);
        if (autoFix && !dryRun) {
          this.db.prepare('DELETE FROM milestones WHERE contract_id NOT IN (SELECT id FROM contracts)').run();
          this.addFixed('DELETED_ORPHANED_MILESTONES', orphanedMilestones.length);
        }
      }

      // Check orphaned messages
      const orphanedMessages = this.db.prepare(`
        SELECT id FROM messages 
        WHERE contract_id NOT IN (SELECT id FROM contracts)
      `).all();

      if (orphanedMessages.length > 0) {
        this.addIssue('ORPHANED_MESSAGES', `Found ${orphanedMessages.length} orphaned messages`);
        if (autoFix && !dryRun) {
          this.db.prepare('DELETE FROM messages WHERE contract_id NOT IN (SELECT id FROM contracts)').run();
          this.addFixed('DELETED_ORPHANED_MESSAGES', orphanedMessages.length);
        }
      }

      // Check orphaned notifications
      const orphanedNotifications = this.db.prepare(`
        SELECT id FROM notifications 
        WHERE user_id NOT IN (SELECT id FROM users)
      `).all();

      if (orphanedNotifications.length > 0) {
        this.addIssue('ORPHANED_NOTIFICATIONS', `Found ${orphanedNotifications.length} orphaned notifications`);
        if (autoFix && !dryRun) {
          this.db.prepare('DELETE FROM notifications WHERE user_id NOT IN (SELECT id FROM users)').run();
          this.addFixed('DELETED_ORPHANED_NOTIFICATIONS', orphanedNotifications.length);
        }
      }

      this.results.summary.orphanedRecords = orphanedMilestones.length + orphanedMessages.length + orphanedNotifications.length;

    } catch (err) {
      logger.error('ReconciliationService: Orphaned records check failed', err);
      throw err;
    }
  }

  /**
   * Verify balance sheet (totals consistency)
   */
  reconcileBalanceSheet(dryRun, autoFix) {
    try {
      logger.debug('ReconciliationService: Verifying balance sheet...');

      // Sum all contract budgets
      const contractTotal = this.db.prepare(`
        SELECT SUM(budget) as total FROM contracts WHERE status IN ('active', 'completed')
      `).get().total || 0;

      // Sum all escrow amounts
      const escrowTotal = this.db.prepare(`
        SELECT SUM(amount) as total FROM escrow WHERE status = 'active'
      `).get().total || 0;

      // Sum all successful Stripe payments
      const paymentsTotal = this.db.prepare(`
        SELECT SUM(amount) as total FROM stripe_payments WHERE status = 'succeeded'
      `).get().total || 0;

      // Check if escrow matches contracts
      if (escrowTotal > contractTotal) {
        this.addIssue('ESCROW_OVERAGE', `Total escrow (${escrowTotal}) exceeds total contracts (${contractTotal})`);
      }

      // Check for discrepancies
      const discrepancy = Math.abs(paymentsTotal - escrowTotal);
      if (discrepancy > 0.01) { // Small tolerance for floating point
        this.addIssue('PAYMENT_ESCROW_MISMATCH', `Payments (${paymentsTotal}) don't match escrow (${escrowTotal})`);
      }

      this.results.summary.balanceSheetIssues = this.results.issues.filter(i => 
        i.type.includes('BALANCE') || i.type.includes('MISMATCH') || i.type.includes('OVERAGE')
      ).length;

    } catch (err) {
      logger.error('ReconciliationService: Balance sheet check failed', err);
      throw err;
    }
  }

  /**
   * Add an issue to the results
   */
  addIssue(type, description) {
    this.results.issues.push({
      type,
      description,
      timestamp: new Date().toISOString(),
    });
    logger.warn(`ReconciliationService: Issue found: ${type} - ${description}`);
  }

  /**
   * Add a fixed item to the results
   */
  addFixed(type, itemId) {
    this.results.fixed.push({
      type,
      itemId,
      timestamp: new Date().toISOString(),
    });
    logger.info(`ReconciliationService: Fixed ${type}: ${itemId}`);
  }

  /**
   * Get reconciliation results
   */
  getResults() {
    return this.results;
  }
}

module.exports = ReconciliationService;
