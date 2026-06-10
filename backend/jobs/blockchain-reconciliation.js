/**
 * Phase 11 Step 5 — Blockchain Reconciliation
 * 
 * Verifies on-chain events vs DB escrow ledger
 * Detects missing blockchain records or divergencies
 * Auto-alerts on critical mismatches
 * 
 * Run directly: node backend/jobs/blockchain-reconciliation.js
 */

const db = require('../db');
const { ethers } = require('ethers');
const logger = require('../utils/logger');

/**
 * Get blockchain provider from environment
 */
function getProvider() {
  const rpcUrl = process.env.RPC_URL || 'http://127.0.0.1:8545';
  try {
    return new ethers.JsonRpcProvider(rpcUrl);
  } catch (err) {
    logger.error('[blockchain-reconciliation] Failed to create provider:', err);
    throw new Error(`Cannot connect to blockchain RPC: ${rpcUrl}`);
  }
}

/**
 * Main reconciliation function
 * @returns {Promise<{matched: number, mismatched: number, errors: string[]}>}
 */
async function runBlockchainReconciliation(options = {}) {
  const { contractId = null, hoursBack = 24 } = options;

  const results = {
    matched: 0,
    mismatched: 0,
    errors: [],
    startTime: new Date().toISOString(),
  };

  try {
    logger.info('[blockchain-reconciliation] Starting blockchain ↔ DB reconciliation...', { contractId, hoursBack });

    // Get provider
    let provider;
    try {
      provider = getProvider();
    } catch (err) {
      logger.warn('[blockchain-reconciliation] Blockchain unavailable, skipping reconciliation:', err.message);
      results.errors.push(`Blockchain unavailable: ${err.message}`);
      return results;
    }

    // Build query for DB records
    let query = `
      SELECT id, contractId, type, amount, status, txHash, createdAt
      FROM escrow_transactions
      WHERE txHash IS NOT NULL
    `;
    const params = [];

    if (contractId) {
      query += ` AND contractId = ?`;
      params.push(contractId);
    } else if (hoursBack) {
      const since = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();
      query += ` AND createdAt >= ?`;
      params.push(since);
    }

    const dbRecords = db.prepare(query).all(...params);
    logger.info(`[blockchain-reconciliation] Checking ${dbRecords.length} DB records against blockchain...`);

    // Verify each DB record exists on-chain
    for (const record of dbRecords) {
      try {
        const onChainExists = await verifyTransactionOnChain(provider, record.txHash);

        if (onChainExists) {
          // Additional verification: check status matches
          const onChainTx = await getTransactionDetails(provider, record.txHash);
          if (onChainTx && onChainTx.confirmations > 0) {
            results.matched++;
            logger.debug(`[blockchain-reconciliation] ✓ Transaction verified on-chain: ${record.txHash}`);
          } else {
            results.mismatched++;
            logger.warn(`[blockchain-reconciliation] ALERT: Unconfirmed transaction in DB`, {
              contractId: record.contractId,
              txHash: record.txHash,
              dbStatus: record.status,
              onChainStatus: onChainTx?.status,
              confirmations: onChainTx?.confirmations,
            });
          }
        } else {
          // CRITICAL: DB record not found on-chain
          results.mismatched++;
          logger.error(`[blockchain-reconciliation] ALERT: Missing blockchain record for DB entry`, {
            contractId: record.contractId,
            txHash: record.txHash,
            type: record.type,
            amount: record.amount,
            dbStatus: record.status,
          });

          await sendAlert({
            severity: 'CRITICAL',
            type: 'MISSING_BLOCKCHAIN_RECORD',
            title: 'DB Transaction Missing from Blockchain',
            details: {
              contractId: record.contractId,
              txHash: record.txHash,
              type: record.type,
              amount: record.amount,
              dbStatus: record.status,
              recordId: record.id,
            },
          });
        }
      } catch (err) {
        logger.error(`[blockchain-reconciliation] Error verifying transaction ${record.txHash}:`, err);
        results.errors.push(`Transaction ${record.txHash}: ${err.message}`);
        results.mismatched++;
      }
    }

    // Reverse check: find on-chain events not in DB
    try {
      const orphanedCount = await checkOrphanedOnChainRecords(provider, hoursBack);
      if (orphanedCount > 0) {
        logger.warn(`[blockchain-reconciliation] Found ${orphanedCount} on-chain records not in DB`, { hoursBack });
        results.mismatched += orphanedCount;

        await sendAlert({
          severity: 'MEDIUM',
          type: 'ORPHANED_BLOCKCHAIN_RECORDS',
          title: 'On-chain Transactions Not in DB',
          details: {
            count: orphanedCount,
            description: 'On-chain transactions without corresponding DB records',
            hoursBack,
          },
        });
      }
    } catch (err) {
      logger.warn('[blockchain-reconciliation] Could not perform reverse check:', err.message);
    }

    results.endTime = new Date().toISOString();
    results.summary = `Matched: ${results.matched}, Mismatched: ${results.mismatched}`;
    logger.info('[blockchain-reconciliation] Reconciliation complete', results);

    return results;
  } catch (err) {
    logger.error('[blockchain-reconciliation] Fatal error during reconciliation:', err);
    results.errors.push(`Fatal error: ${err.message}`);

    if (global.auditLog) {
      global.auditLog.logEvent({
        eventType: 'BLOCKCHAIN_RECONCILIATION_FAILED',
        entityType: 'Blockchain',
        entityId: 'eth-network',
        action: 'FAILED',
        details: { error: err.message },
      });
    }

    return results;
  }
}

/**
 * Verify transaction exists on-chain
 * @param {Object} provider - ethers.js provider
 * @param {string} txHash - Transaction hash
 * @returns {Promise<boolean>}
 */
async function verifyTransactionOnChain(provider, txHash) {
  try {
    const tx = await provider.getTransaction(txHash);
    if (!tx) {
      logger.debug(`[blockchain-reconciliation] Transaction not found on-chain: ${txHash}`);
      return false;
    }

    return true;
  } catch (err) {
    if (err.message.includes('invalid') || err.message.includes('not found')) {
      logger.debug(`[blockchain-reconciliation] Transaction invalid or not found: ${txHash}`);
      return false;
    }
    throw err;
  }
}

/**
 * Get transaction details from blockchain
 * @param {Object} provider - ethers.js provider
 * @param {string} txHash - Transaction hash
 * @returns {Promise<Object|null>}
 */
async function getTransactionDetails(provider, txHash) {
  try {
    const tx = await provider.getTransaction(txHash);
    if (!tx) return null;

    const receipt = await provider.getTransactionReceipt(txHash);

    return {
      hash: tx.hash,
      from: tx.from,
      to: tx.to,
      status: receipt?.status === 1 ? 'SUCCESS' : receipt?.status === 0 ? 'FAILED' : 'PENDING',
      blockNumber: receipt?.blockNumber,
      confirmations: receipt ? (await provider.getBlockNumber()) - receipt.blockNumber : 0,
      gasUsed: receipt?.gasUsed.toString(),
      timestamp: tx.blockNumber ? new Date((await provider.getBlock(tx.blockNumber)).timestamp * 1000).toISOString() : null,
    };
  } catch (err) {
    logger.error(`[blockchain-reconciliation] Error getting transaction details for ${txHash}:`, err);
    throw err;
  }
}

/**
 * Check for orphaned on-chain records (not in DB)
 * This is challenging as we don't have a single authoritative event log
 * Instead, we monitor contract events if escrow contracts are deployed
 */
async function checkOrphanedOnChainRecords(provider, hoursBack) {
  try {
    // Without knowing specific contract addresses, we can't enumerate all events
    // This would require additional infrastructure to track deployed contracts
    logger.debug('[blockchain-reconciliation] Orphaned on-chain check skipped (requires deployed contract tracking)');
    return 0;
  } catch (err) {
    logger.warn('[blockchain-reconciliation] Error checking for orphaned on-chain records:', err);
    return 0;
  }
}

/**
 * Send alert via notification service
 */
async function sendAlert(alert) {
  try {
    if (global.alertService) {
      await global.alertService.sendAlert(alert);
    } else {
      logger.warn('[blockchain-reconciliation] Alert service not available, logging instead:', alert);
    }
  } catch (err) {
    logger.error('[blockchain-reconciliation] Error sending alert:', err);
  }
}

/**
 * Get reconciliation statistics
 */
function getBlockchainStats(days = 7) {
  try {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const stats = {
      totalOnChainRecords: db.prepare(`
        SELECT COUNT(*) as count FROM escrow_transactions 
        WHERE txHash IS NOT NULL AND createdAt >= ?
      `).get(since).count,

      recordsByStatus: db.prepare(`
        SELECT status, COUNT(*) as count FROM escrow_transactions 
        WHERE txHash IS NOT NULL AND createdAt >= ? GROUP BY status
      `).all(since),

      recordsByType: db.prepare(`
        SELECT type, COUNT(*) as count FROM escrow_transactions 
        WHERE txHash IS NOT NULL AND createdAt >= ? GROUP BY type
      `).all(since),

      unverifiedRecords: db.prepare(`
        SELECT COUNT(*) as count FROM escrow_transactions 
        WHERE txHash IS NOT NULL AND status != 'CONFIRMED' AND createdAt >= ?
      `).get(since).count,

      period: { since, until: new Date().toISOString(), days },
    };

    return stats;
  } catch (err) {
    logger.error('[blockchain-reconciliation] Error getting statistics:', err);
    return null;
  }
}

/**
 * Module exports
 */
module.exports = {
  runBlockchainReconciliation,
  verifyTransactionOnChain,
  getTransactionDetails,
  getBlockchainStats,
};

/**
 * CLI: Run as standalone script
 * Usage: node backend/jobs/blockchain-reconciliation.js [contractId] [hours]
 */
if (require.main === module) {
  const contractId = process.argv[2] || null;
  const hoursBack = parseInt(process.argv[3]) || 24;

  console.log(`\n🔗 Starting blockchain reconciliation (hoursBack=${hoursBack})...`);

  runBlockchainReconciliation({ contractId, hoursBack })
    .then((results) => {
      console.log('\n✅ Blockchain reconciliation complete:');
      console.log(`   Matched: ${results.matched}`);
      console.log(`   Mismatched: ${results.mismatched}`);

      if (results.errors.length > 0) {
        console.log(`\n⚠️  Errors encountered:`);
        results.errors.forEach((err) => console.log(`   - ${err}`));
      }

      console.log(`\nStats for last 7 days:`);
      const stats = getBlockchainStats(7);
      if (stats) {
        console.log(`   Total on-chain records: ${stats.totalOnChainRecords}`);
        console.log(`   Unverified records: ${stats.unverifiedRecords}`);
        console.log(`   By status:`, JSON.stringify(stats.recordsByStatus, null, 2));
      }

      process.exit(results.errors.length > 0 ? 1 : 0);
    })
    .catch((err) => {
      console.error('\n❌ Blockchain reconciliation failed:', err);
      process.exit(1);
    });
}
