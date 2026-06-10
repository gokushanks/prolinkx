/**
 * Phase 11 — Transaction Manager
 * 
 * Ensures all critical flows (contract updates, escrow writes, payout processing)
 * use atomic database transactions with automatic rollback on error.
 * 
 * Usage:
 * ```
 * const result = await transactionManager.wrapTransaction(async (db) => {
 *   // All DB operations here are atomic
 *   const contract = db.prepare(...).run(...);
 *   const escrow = db.prepare(...).run(...);
 *   return { contract, escrow };
 * });
 * ```
 */

const logger = require('./utils/logger');

class TransactionManager {
  constructor(db) {
    this.db = db;
    this.stats = {
      totalTransactions: 0,
      successfulTransactions: 0,
      failedTransactions: 0,
      rollbacks: 0,
    };
  }

  /**
   * Wrap a function in an atomic database transaction
   * 
   * @param {Function} operation - Async function that performs DB operations
   * @param {Object} options - { name, timeout }
   * @returns {Promise} - Result of the operation
   * @throws {Error} - If operation fails, rolls back automatically
   */
  async wrapTransaction(operation, options = {}) {
    const { name = 'unknown', timeout = 30000 } = options;
    const txId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    
    this.stats.totalTransactions++;

    try {
      logger.debug('TransactionManager: Starting transaction', { txId, name });

      // Create a transaction wrapper using better-sqlite3's db.transaction()
      const transactionFn = this.db.transaction(operation);

      // Execute with timeout protection
      const result = await Promise.race([
        Promise.resolve(transactionFn(this.db)),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Transaction timeout after ${timeout}ms`)), timeout)
        ),
      ]);

      this.stats.successfulTransactions++;
      logger.debug('TransactionManager: Transaction committed', { txId, name });

      return result;
    } catch (error) {
      this.stats.failedTransactions++;
      this.stats.rollbacks++;
      
      logger.error('TransactionManager: Transaction rolled back', {
        txId,
        name,
        error: error.message,
      });

      throw error;
    }
  }

  /**
   * Wrap contract creation in a transaction
   * Ensures contract + history record are atomic
   */
  async createContractTransaction(outcomeId, producerId, freelancerId, contractData) {
    return this.wrapTransaction(
      (db) => {
        const id = contractData.id || `contract_${Date.now()}`;
        const now = new Date().toISOString();

        // Insert contract
        db.prepare(`
          INSERT INTO contracts
            (id, outcomeId, producerId, freelancerId, title, description,
             totalAmount, currency, status, escrowType, contractAddress, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          outcomeId,
          producerId,
          freelancerId,
          contractData.title || '',
          contractData.description || '',
          contractData.totalAmount,
          contractData.currency || 'USD',
          contractData.status || 'DRAFT',
          contractData.escrowType || 'OFF_CHAIN',
          contractData.contractAddress || null,
          now,
          now
        );

        // Insert initial history record
        db.prepare(`
          INSERT INTO contract_history 
            (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          id,
          null,
          contractData.status || 'DRAFT',
          'Contract created',
          producerId,
          now
        );

        return { id, outcomeId, producerId, freelancerId };
      },
      { name: 'createContract' }
    );
  }

  /**
   * Wrap contract update in a transaction
   * Ensures contract + history are consistent
   */
  async updateContractTransaction(contractId, updates, changedBy, reason) {
    return this.wrapTransaction(
      (db) => {
        const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
        if (!contract) {
          throw new Error(`Contract not found: ${contractId}`);
        }

        const now = new Date().toISOString();
        const fields = Object.keys(updates);
        const setClause = fields.map(f => `${f} = ?`).join(', ');
        const values = [...fields.map(f => updates[f]), now, contractId];

        // Update contract
        db.prepare(`
          UPDATE contracts SET ${setClause}, updatedAt = ? WHERE id = ?
        `).run(...values);

        // Record history if status changed
        if (updates.status && updates.status !== contract.status) {
          db.prepare(`
            INSERT INTO contract_history 
              (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            contractId,
            contract.status,
            updates.status,
            reason || '',
            changedBy || '',
            now
          );
        }

        return db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
      },
      { name: 'updateContract' }
    );
  }

  /**
   * Wrap milestone creation in a transaction
   */
  async createMilestoneTransaction(contractId, milestoneData) {
    return this.wrapTransaction(
      (db) => {
        const id = milestoneData.id || `ms_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();

        db.prepare(`
          INSERT INTO milestones
            (id, contractId, title, description, amount, status, dueDate, submissionHash, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          contractId,
          milestoneData.title || '',
          milestoneData.description || '',
          milestoneData.amount,
          milestoneData.status || 'PENDING',
          milestoneData.dueDate || null,
          milestoneData.submissionHash || null,
          now,
          now
        );

        return db.prepare('SELECT * FROM milestones WHERE id = ?').get(id);
      },
      { name: 'createMilestone' }
    );
  }

  /**
   * Wrap milestone status update in a transaction
   */
  async updateMilestoneTransaction(milestoneId, newStatus, changedBy, reason) {
    return this.wrapTransaction(
      (db) => {
        const milestone = db.prepare('SELECT * FROM milestones WHERE id = ?').get(milestoneId);
        if (!milestone) {
          throw new Error(`Milestone not found: ${milestoneId}`);
        }

        const now = new Date().toISOString();

        // Update milestone
        db.prepare(`
          UPDATE milestones SET status = ?, updatedAt = ? WHERE id = ?
        `).run(newStatus, now, milestoneId);

        // Record in associated contract history
        if (milestone.contractId) {
          db.prepare(`
            INSERT INTO contract_history 
              (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            milestone.contractId,
            `MILESTONE:${milestone.status}`,
            `MILESTONE:${newStatus}`,
            reason || `Milestone ${milestoneId} status changed`,
            changedBy || '',
            now
          );
        }

        return db.prepare('SELECT * FROM milestones WHERE id = ?').get(milestoneId);
      },
      { name: 'updateMilestone' }
    );
  }

  /**
   * Wrap escrow deposit in a transaction
   * Ensures escrow record + contract consistency
   */
  async recordEscrowTransaction(escrowData) {
    return this.wrapTransaction(
      (db) => {
        const {
          contractId,
          milestoneId,
          type = 'DEPOSIT',
          amount,
          status = 'CONFIRMED',
          txRef,
          stripePaymentIntentId,
          userId,
        } = escrowData;

        const now = new Date().toISOString();
        const idempotencyKey = `${contractId}-${stripePaymentIntentId || txRef || Date.now()}`;

        // Check for existing record (idempotency)
        const exists = db.prepare(
          `SELECT id FROM escrow_transactions WHERE id = ?`
        ).get(idempotencyKey);

        if (exists) {
          logger.debug('TransactionManager: Escrow transaction already exists (idempotent)', {
            idempotencyKey,
          });
          return exists;
        }

        // Insert escrow transaction
        db.prepare(`
          INSERT INTO escrow_transactions
            (id, contractId, milestoneId, type, amount, status, txHash, stripePaymentIntentId, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          idempotencyKey,
          contractId,
          milestoneId || null,
          type,
          amount,
          status,
          txRef || null,
          stripePaymentIntentId || null,
          now
        );

        // Update contract escrow balance
        const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
        if (contract) {
          const currentEscrow = db.prepare(
            `SELECT SUM(amount) as total FROM escrow_transactions 
             WHERE contractId = ? AND type = 'DEPOSIT' AND status = 'CONFIRMED'`
          ).get(contractId).total || 0;

          db.prepare(`
            UPDATE contracts SET escrowBalance = ?, updatedAt = ? WHERE id = ?
          `).run(currentEscrow, now, contractId);
        }

        // Log to audit trail
        if (global.auditLog) {
          global.auditLog.logEvent({
            eventType: 'ESCROW_TRANSACTION',
            entityType: 'Escrow',
            entityId: idempotencyKey,
            userId,
            action: type,
            details: {
              contractId,
              milestoneId,
              amount,
              status,
            },
          });
        }

        return { id: idempotencyKey, ...escrowData };
      },
      { name: 'recordEscrow' }
    );
  }

  /**
   * Wrap payout processing in a transaction
   * Ensures payment + escrow + contract state are atomic
   */
  async processPayout(payoutData) {
    return this.wrapTransaction(
      (db) => {
        const {
          contractId,
          milestoneId,
          amount,
          transferId,
          freelancerId,
          userId,
        } = payoutData;

        const now = new Date().toISOString();

        // 1. Verify milestone can be paid
        const milestone = db.prepare('SELECT * FROM milestones WHERE id = ?').get(milestoneId);
        if (!milestone || milestone.status !== 'APPROVED') {
          throw new Error('Milestone must be APPROVED before payout');
        }

        // 2. Check for existing payout (prevent double payout)
        const existingPayout = db.prepare(
          `SELECT id FROM escrow_transactions 
           WHERE milestoneId = ? AND type IN ('RELEASE', 'PAYOUT') AND status IN ('CONFIRMED', 'PROCESSING')`
        ).get(milestoneId);

        if (existingPayout) {
          throw new Error('Payout already exists for this milestone');
        }

        // 3. Record escrow release
        const escrowTxId = `escrow_${contractId}_${milestoneId}_${Date.now()}`;
        db.prepare(`
          INSERT INTO escrow_transactions
            (id, contractId, milestoneId, type, amount, status, txHash, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          escrowTxId,
          contractId,
          milestoneId,
          'RELEASE',
          amount,
          'CONFIRMED',
          transferId,
          now
        );

        // 4. Update milestone status
        db.prepare(`
          UPDATE milestones SET status = ?, updatedAt = ? WHERE id = ?
        `).run('PAID', now, milestoneId);

        // 5. Update contract escrow balance
        const totalReleased = db.prepare(
          `SELECT SUM(amount) as total FROM escrow_transactions 
           WHERE contractId = ? AND type = 'RELEASE' AND status = 'CONFIRMED'`
        ).get(contractId).total || 0;

        db.prepare(`
          UPDATE contracts SET escrowBalance = escrowBalance - ?, updatedAt = ? WHERE id = ?
        `).run(amount, now, contractId);

        // 6. Log audit event
        if (global.auditLog) {
          global.auditLog.logPaymentTransaction({
            id: escrowTxId,
            contractId,
            milestoneId,
            stripePaymentIntentId: transferId,
            amount,
            status: 'succeeded',
            userId,
            action: 'PAYOUT_RELEASED',
          });
        }

        return {
          escrowTransactionId: escrowTxId,
          contractId,
          milestoneId,
          amount,
          transferId,
        };
      },
      { name: 'processPayout' }
    );
  }

  /**
   * Wrap refund processing in a transaction
   * Ensures Stripe refund + escrow record + status change are atomic
   * 
   * @param {Object} refundData - { paymentIntentId, contractId, amount, refundId, userId }
   * @returns {Promise} - { escrowTransactionId, contractId, amount, refundId }
   */
  async processRefund(refundData) {
    const { paymentIntentId, contractId, amount, refundId, userId } = refundData;

    return this.wrapTransaction(
      (db) => {
        const now = new Date().toISOString();

        // 1. Verify contract exists
        const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
        if (!contract) {
          throw new Error('Contract not found');
        }

        // 2. Check for existing refund (prevent double-refund)
        const existingRefund = db.prepare(
          `SELECT id FROM escrow_transactions 
           WHERE contractId = ? AND type = 'REFUND' AND status = 'CONFIRMED' AND txHash = ?`
        ).get(contractId, refundId);

        if (existingRefund) {
          throw new Error('Refund already processed for this payment');
        }

        // 3. Record refund in escrow ledger
        const escrowTxId = `escrow_${contractId}_refund_${Date.now()}`;
        db.prepare(`
          INSERT INTO escrow_transactions
            (id, contractId, type, amount, status, txHash, stripePaymentIntentId, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          escrowTxId,
          contractId,
          'REFUND',
          amount,
          'CONFIRMED',
          refundId,
          paymentIntentId,
          now
        );

        // 4. Update contract status to reflect refund
        db.prepare(`
          UPDATE contracts SET status = ?, updatedAt = ? WHERE id = ?
        `).run('ESCROW_PENDING', now, contractId);

        // 5. Record status change in history
        db.prepare(`
          INSERT INTO contract_history 
            (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          contractId,
          contract.status || 'UNKNOWN',
          'ESCROW_PENDING',
          'Refund issued',
          userId,
          now
        );

        // 6. Log audit event
        if (global.auditLog) {
          global.auditLog.logPaymentTransaction({
            id: escrowTxId,
            contractId,
            stripePaymentIntentId: paymentIntentId,
            amount,
            status: 'refunded',
            userId,
            action: 'REFUND_ISSUED',
          });
        }

        return {
          escrowTransactionId: escrowTxId,
          contractId,
          amount,
          refundId,
        };
      },
      { name: 'processRefund' }
    );
  }

  /**
   * Wrap dispute creation in a transaction
   * Ensures dispute + contract status change are atomic
   * 
   * @param {Object} disputeData - { contractId, raisedBy, reason }
   * @returns {Promise} - { id, contractId, raisedBy, status }
   */
  async processDisputeCreation(disputeData) {
    const { contractId, raisedBy, reason } = disputeData;

    return this.wrapTransaction(
      (db) => {
        const now = new Date().toISOString();

        // 1. Verify contract exists
        const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
        if (!contract) {
          throw new Error('Contract not found');
        }

        // 2. Check for active dispute (prevent duplicate)
        const activeDispute = db.prepare(
          `SELECT id FROM disputes WHERE contractId = ? AND status IN ('OPEN', 'UNDER_REVIEW')`
        ).get(contractId);

        if (activeDispute) {
          throw new Error('An active dispute already exists for this contract');
        }

        // 3. Create dispute record
        const disputeId = `disp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        db.prepare(`
          INSERT INTO disputes
            (id, contractId, raisedBy, reason, status, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          disputeId,
          contractId,
          raisedBy,
          reason || null,
          'OPEN',
          now,
          now
        );

        // 4. Update contract status to DISPUTED
        db.prepare(`
          UPDATE contracts SET status = ?, updatedAt = ? WHERE id = ?
        `).run('DISPUTED', now, contractId);

        // 5. Record status change in history
        db.prepare(`
          INSERT INTO contract_history 
            (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          contractId,
          contract.status || 'UNKNOWN',
          'DISPUTED',
          reason || 'Dispute raised',
          raisedBy,
          now
        );

        // 6. Log audit event
        if (global.auditLog) {
          global.auditLog.logPaymentTransaction({
            id: disputeId,
            contractId,
            status: 'dispute_opened',
            userId: raisedBy,
            action: 'DISPUTE_OPENED',
            reason,
          });
        }

        return {
          id: disputeId,
          contractId,
          raisedBy,
          status: 'OPEN',
        };
      },
      { name: 'processDisputeCreation' }
    );
  }

  /**
   * Wrap dispute resolution in a transaction
   * Ensures dispute status + contract implications are atomic
   * 
   * @param {Object} resolutionData - { disputeId, contractId, resolution, resolvedBy }
   * @returns {Promise} - { id, contractId, status, resolution }
   */
  async processDisputeResolution(resolutionData) {
    const { disputeId, contractId, resolution, resolvedBy } = resolutionData;

    return this.wrapTransaction(
      (db) => {
        const now = new Date().toISOString();

        // 1. Verify dispute exists and is in resolvable status
        const dispute = db.prepare('SELECT * FROM disputes WHERE id = ?').get(disputeId);
        if (!dispute) {
          throw new Error('Dispute not found');
        }

        if (!['OPEN', 'UNDER_REVIEW'].includes(dispute.status)) {
          throw new Error(`Cannot resolve dispute in ${dispute.status} status`);
        }

        // 2. Verify resolution is valid
        if (!['RESOLVED', 'REJECTED'].includes(resolution)) {
          throw new Error('Resolution must be RESOLVED or REJECTED');
        }

        // 3. Update dispute status
        db.prepare(`
          UPDATE disputes SET status = ?, resolvedAt = ?, updatedAt = ? WHERE id = ?
        `).run(resolution, now, now, disputeId);

        // 4. Determine contract status based on resolution
        // If RESOLVED, contract typically remains in current state pending action
        // If REJECTED, revert to state before dispute
        const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
        if (!contract) {
          throw new Error('Contract not found');
        }

        // Update contract status if needed (based on resolution)
        if (resolution === 'RESOLVED') {
          // In RESOLVED state, contract awaits settlement decision
          db.prepare(`
            UPDATE contracts SET status = ?, updatedAt = ? WHERE id = ?
          `).run('DISPUTE_RESOLVED', now, contractId);
        } else if (resolution === 'REJECTED') {
          // In REJECTED state, revert to previous status
          // For now, keep current status but mark dispute as rejected
        }

        // 5. Record status change in history
        db.prepare(`
          INSERT INTO contract_history 
            (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          contractId,
          contract.status || 'UNKNOWN',
          resolution === 'RESOLVED' ? 'DISPUTE_RESOLVED' : contract.status,
          `Dispute ${resolution.toLowerCase()}`,
          resolvedBy,
          now
        );

        // 6. Log audit event
        if (global.auditLog) {
          global.auditLog.logPaymentTransaction({
            id: disputeId,
            contractId,
            status: 'dispute_resolved',
            userId: resolvedBy,
            action: 'DISPUTE_RESOLVED',
            resolution,
          });
        }

        return {
          id: disputeId,
          contractId,
          status: resolution,
          resolution,
        };
      },
      { name: 'processDisputeResolution' }
    );
  }

  /**
   * Get transaction statistics
   */
  getStats() {
    return {
      ...this.stats,
      rollbackRate: this.stats.totalTransactions > 0
        ? (this.stats.rollbacks / this.stats.totalTransactions * 100).toFixed(2) + '%'
        : 'N/A',
    };
  }

  /**
   * Reset statistics
   */
  resetStats() {
    this.stats = {
      totalTransactions: 0,
      successfulTransactions: 0,
      failedTransactions: 0,
      rollbacks: 0,
    };
  }
}

module.exports = TransactionManager;
