'use strict';

/**
 * blockchain/event-listener.js
 * Phase 4 — Blockchain Escrow Layer
 *
 * Listens to on-chain events emitted by Escrow.sol and syncs results back
 * into the SQLite database.  This is the only pathway through which the
 * chain writes data INTO the backend.
 *
 * Events handled:
 *   EscrowFunded  → logs deposit confirmation
 *   MilestonePaid → logs on-chain milestone release
 *   RefundIssued  → logs on-chain refund
 *
 * Lifecycle rule (backend is authoritative):
 *   We only update DB rows — we never call lifecycle.js transition functions
 *   here.  The event listener is a read-only observer of the chain; it records
 *   what happened on-chain so that the REST API can report accurate state.
 *
 * Usage:
 *   const { startEventListener, stopEventListener } = require('./blockchain/event-listener');
 *   startEventListener(); // call once in server.js after app starts
 *
 * Environment variables:
 *   RPC_URL, PRIVATE_KEY, ESCROW_CONTRACT_ADDRESS
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { ethers } = require('ethers');
const { ABI }     = require('./escrow-contract');
const db          = require('../db');

// Only require provider when all vars are present (wallet creation throws otherwise)
function isBlockchainEnabled() {
  return !!(process.env.RPC_URL && process.env.PRIVATE_KEY && process.env.ESCROW_CONTRACT_ADDRESS);
}

let _contract    = null;   // ethers.Contract with event subscriptions
let _isListening = false;

// ── DB helpers ────────────────────────────────────────────────────────────────

/** Check if this event txHash has already been processed (Phase 4.5) */
function isEventAlreadyProcessed(txHash) {
  if (!txHash) return false;
  const row = db.prepare('SELECT id FROM processed_events WHERE txHash = ? LIMIT 1').get(txHash);
  return !!row;
}

/** Record that this event has been processed (Phase 4.5) */
function markEventProcessed(eventType, txHash, blockNumber, logIndex) {
  if (!txHash) return;
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT OR IGNORE INTO processed_events (eventType, txHash, blockNumber, logIndex, processedAt)
      VALUES (?, ?, ?, ?, ?)
    `).run(eventType, txHash, blockNumber, logIndex, now);
  } catch (err) {
    console.warn(`[event-listener] Failed to mark event processed: ${err.message}`);
  }
}

/** Look up the DB contract row by its on-chain address. */
function getContractByAddress(onChainAddress) {
  return db.prepare('SELECT * FROM contracts WHERE contractAddress = ?').get(onChainAddress) || null;
}

/** Verify that the given contract address matches process.env.ESCROW_CONTRACT_ADDRESS (Phase 4.5) */
function verifyContractAddress(contractAddress) {
  if (contractAddress !== process.env.ESCROW_CONTRACT_ADDRESS) {
    console.warn(`[event-listener] Event from unexpected contract address ${contractAddress} (expected ${process.env.ESCROW_CONTRACT_ADDRESS})`);
    return false;
  }
  return true;
}

function setMilestoneStatusByChain(milestoneId, status) {
  const now = new Date().toISOString();
  db.prepare(`UPDATE milestones SET status = ?, updatedAt = ? WHERE id = ?`)
    .run(status, now, milestoneId);
}

function setContractStatusByChain(contractId, status, reason) {
  const now = new Date().toISOString();
  const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
  if (!contract) return;

  db.prepare(`
    INSERT INTO contract_history (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(contractId, contract.status, status, reason, 'blockchain-event', now);

  db.prepare(`UPDATE contracts SET status = ?, updatedAt = ? WHERE id = ?`)
    .run(status, now, contractId);
}

// ── Event handlers ────────────────────────────────────────────────────────────

/**
 * EscrowFunded — producer called deposit() and sent ETH.
 * Transitions contract: ESCROW_PENDING → ESCROW_FUNDED.
 * Records a FUND escrow_transaction row with the on-chain txHash.
 * Phase 4.5: Check deduplication and verify contract address.
 */
function onEscrowFunded(payer, amount, event) {
  const txHash    = event.log?.transactionHash ?? event.transactionHash ?? null;
  const amountNum = Number(amount);

  // Phase 4.5: Prevent duplicate event processing
  if (isEventAlreadyProcessed(txHash)) {
    console.log(`[event-listener] EscrowFunded: event ${txHash} already processed, skipping`);
    return;
  }

  // Phase 4.5: Verify contract address matches expected escrow contract
  if (!verifyContractAddress(process.env.ESCROW_CONTRACT_ADDRESS)) {
    return;
  }

  console.log(`[event-listener] EscrowFunded payer=${payer} amount=${amountNum} txHash=${txHash}`);

  try {
    const contract = getContractByAddress(process.env.ESCROW_CONTRACT_ADDRESS);
    if (!contract) {
      console.error('[event-listener] EscrowFunded: no DB contract found for address', process.env.ESCROW_CONTRACT_ADDRESS);
      return;
    }

    // 1. Record FUND escrow transaction
    const txId = `escrow_evt_fund_${Date.now()}`;
    const now  = new Date().toISOString();
    db.prepare(`
      INSERT INTO escrow_transactions
        (id, contractId, milestoneId, type, amount, status, txHash, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(txId, contract.id, null, 'FUND', amountNum, 'CONFIRMED', txHash, now);

    // 2. Record processing (Phase 4.5)
    markEventProcessed('EscrowFunded', txHash, event.log?.blockNumber ?? null, event.log?.logIndex ?? null);

    // 3. Advance contract ESCROW_PENDING → ESCROW_FUNDED
    if (contract.status === 'ESCROW_PENDING' || contract.status === 'CONTRACT_SIGNED') {
      setContractStatusByChain(contract.id, 'ESCROW_FUNDED', `Escrow funded on-chain by ${payer}`);
      console.log(`[event-listener] contract ${contract.id} → ESCROW_FUNDED`);
    } else {
      console.log(`[event-listener] EscrowFunded: contract ${contract.id} already at ${contract.status}`);
    }
  } catch (err) {
    console.error(`[event-listener] onEscrowFunded DB error: ${err.message}`);
  }
}

/**
 * MilestonePaid — producer called releasePayment(milestoneIndex).
 * milestoneIndex is the 0-based on-chain array index, matching DB creation order.
 * Updates the existing RELEASE escrow_transaction row with the txHash,
 * marks the milestone PAID, and advances contract to COMPLETED when all paid.
 * Phase 4.5: Check deduplication and verify contract address.
 */
function onMilestonePaid(milestoneIndex, freelancer, amount, event) {
  const txHash    = event.log?.transactionHash ?? event.transactionHash ?? null;
  const idx       = Number(milestoneIndex);
  const amountNum = Number(amount);

  // Phase 4.5: Prevent duplicate event processing
  if (isEventAlreadyProcessed(txHash)) {
    console.log(`[event-listener] MilestonePaid: event ${txHash} already processed, skipping`);
    return;
  }

  // Phase 4.5: Verify contract address matches expected escrow contract
  if (!verifyContractAddress(process.env.ESCROW_CONTRACT_ADDRESS)) {
    return;
  }

  console.log(`[event-listener] MilestonePaid index=${idx} freelancer=${freelancer} amount=${amountNum} txHash=${txHash}`);

  try {
    const contract = getContractByAddress(process.env.ESCROW_CONTRACT_ADDRESS);
    if (!contract) {
      console.error('[event-listener] MilestonePaid: no DB contract found for address', process.env.ESCROW_CONTRACT_ADDRESS);
      return;
    }

    // Phase 4.5: Prevent duplicate event processing
    if (isEventAlreadyProcessed(txHash)) {
      console.log(`[event-listener] MilestonePaid: event ${txHash} already processed, skipping`);
      return;
    }

    // Get milestones in creation order — same order as deployed on-chain
    const milestones = db.prepare(
      'SELECT * FROM milestones WHERE contractId = ? ORDER BY createdAt ASC'
    ).all(contract.id);

    const milestone = milestones[idx];
    if (!milestone) {
      console.error(`[event-listener] MilestonePaid: no DB milestone at index ${idx} for contract ${contract.id}`);
      return;
    }

    const now = new Date().toISOString();

    // 2. Mark event as processed (Phase 4.5)
    markEventProcessed('MilestonePaid', txHash, event.log?.blockNumber ?? null, event.log?.logIndex ?? null);

    // 3. Update or insert the escrow_transaction row for this release
    const existing = db.prepare(`
      SELECT id FROM escrow_transactions
      WHERE milestoneId = ? AND type = 'RELEASE'
      ORDER BY createdAt DESC LIMIT 1
    `).get(milestone.id);

    if (existing) {
      db.prepare(`UPDATE escrow_transactions SET txHash = ?, status = ? WHERE id = ?`)
        .run(txHash, 'CONFIRMED', existing.id);
    } else {
      const txId = `escrow_evt_ms_${Date.now()}_${idx}`;
      db.prepare(`
        INSERT INTO escrow_transactions
          (id, contractId, milestoneId, type, amount, status, txHash, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(txId, contract.id, milestone.id, 'RELEASE', amountNum, 'CONFIRMED', txHash, now);
    }

    // 4. Mark milestone PAID
    db.prepare('UPDATE milestones SET status = ?, updatedAt = ? WHERE id = ?')
      .run('PAID', now, milestone.id);
    console.log(`[event-listener] milestone ${milestone.id} (index ${idx}) → PAID`);
    // 3. Mark event as processed (Phase 4.5 — idempotency)
    markEventProcessed('MilestonePaid', txHash, event.log?.blockNumber ?? null, event.log?.logIndex ?? null);
    // 5. If all milestones are now PAID → contract COMPLETED
    const { cnt } = db.prepare(
      "SELECT COUNT(*) AS cnt FROM milestones WHERE contractId = ? AND status != 'PAID'"
    ).get(contract.id);
    if (cnt === 0) {
      setContractStatusByChain(contract.id, 'COMPLETED', 'All milestones paid on-chain');
      console.log(`[event-listener] contract ${contract.id} → COMPLETED`);
    }
  } catch (err) {
    console.error(`[event-listener] onMilestonePaid DB error: ${err.message}`);
  }
}

/**
 * RefundIssued — producer called refund(), reclaiming remaining ETH.
 * Records a REFUND escrow_transaction, marks all non-PAID milestones REFUNDED,
 * and advances the contract to DISPUTED.
 * Phase 4.5: Check deduplication and verify contract address.
 */
function onRefundIssued(producer, amount, event) {
  const txHash    = event.log?.transactionHash ?? event.transactionHash ?? null;
  const amountNum = Number(amount);

  // Phase 4.5: Prevent duplicate event processing
  if (isEventAlreadyProcessed(txHash)) {
    console.log(`[event-listener] RefundIssued: event ${txHash} already processed, skipping`);
    return;
  }

  // Phase 4.5: Verify contract address matches expected escrow contract
  if (!verifyContractAddress(process.env.ESCROW_CONTRACT_ADDRESS)) {
    return;
  }

  console.log(`[event-listener] RefundIssued producer=${producer} amount=${amountNum} txHash=${txHash}`);

  try {
    const contract = getContractByAddress(process.env.ESCROW_CONTRACT_ADDRESS);
    if (!contract) {
      console.error('[event-listener] RefundIssued: no DB contract found for address', process.env.ESCROW_CONTRACT_ADDRESS);
      return;
    }

    // Phase 4.5: Prevent duplicate event processing
    if (isEventAlreadyProcessed(txHash)) {
      console.log(`[event-listener] RefundIssued: event ${txHash} already processed, skipping`);
      return;
    }

    const now  = new Date().toISOString();

    // 1. Record REFUND escrow transaction
    const txId = `escrow_evt_refund_${Date.now()}`;
    db.prepare(`
      INSERT INTO escrow_transactions
        (id, contractId, milestoneId, type, amount, status, txHash, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(txId, contract.id, null, 'REFUND', amountNum, 'CONFIRMED', txHash, now);

    // 2. Mark event as processed (Phase 4.5 — idempotency)
    markEventProcessed('RefundIssued', txHash, event.log?.blockNumber ?? null, event.log?.logIndex ?? null);

    // 2. Mark all non-PAID milestones as REFUNDED
    const { changes } = db.prepare(
      "UPDATE milestones SET status = 'REFUNDED', updatedAt = ? WHERE contractId = ? AND status != 'PAID'"
    ).run(now, contract.id);
    console.log(`[event-listener] ${changes} milestone(s) → REFUNDED for contract ${contract.id}`);

    // 3. Advance contract → DISPUTED
    setContractStatusByChain(contract.id, 'DISPUTED', `On-chain refund by ${producer}, amount=${amountNum}`);
    console.log(`[event-listener] contract ${contract.id} → DISPUTED`);
  } catch (err) {
    console.error(`[event-listener] onRefundIssued DB error: ${err.message}`);
  }
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Attach ethers event listeners to the deployed Escrow contract.
 * Safe to call multiple times — only binds once.
 */
function startEventListener() {
  if (_isListening) return;

  if (!isBlockchainEnabled()) {
    console.log('[event-listener] Blockchain not configured — event listener skipped');
    return;
  }

  try {
    const { provider } = require('./provider');
    // Use a read-only contract instance (provider, not signer) for event listening
    _contract = new ethers.Contract(process.env.ESCROW_CONTRACT_ADDRESS, ABI, provider);

    _contract.on('EscrowFunded',  onEscrowFunded);
    _contract.on('MilestonePaid', onMilestonePaid);
    _contract.on('RefundIssued',  onRefundIssued);

    _isListening = true;
    console.log(`[event-listener] Listening on Escrow @ ${process.env.ESCROW_CONTRACT_ADDRESS}`);

  } catch (err) {
    console.error(`[event-listener] Failed to start: ${err.message}`);
  }
}

/**
 * Detach all event listeners and release the contract reference.
 * Called in graceful-shutdown handlers and in tests.
 */
async function stopEventListener() {
  if (!_contract) return;
  try {
    await _contract.removeAllListeners();
    _contract    = null;
    _isListening = false;
    console.log('[event-listener] Stopped');
  } catch (err) {
    console.error(`[event-listener] stopEventListener error: ${err.message}`);
  }
}

module.exports = { startEventListener, stopEventListener };
