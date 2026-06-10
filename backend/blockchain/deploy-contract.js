'use strict';

/**
 * blockchain/deploy-contract.js
 * Phase 4 Step 5 — Contract Deployment
 *
 * Exports:
 *   deployEscrowContract(contractId, freelancerAddress, milestoneAmountsWei)
 *     → Deploys Escrow.sol on-chain for the given contract row.
 *     → Saves contractAddress to DB, transitions status CONTRACT_SIGNED → ESCROW_PENDING.
 *     → Returns { contractAddress, txHash }
 *
 * Can also be run standalone from the project root for manual deploys:
 *   node backend/blockchain/deploy-contract.js <contractId> <freelancerAddress> <amt1,amt2,...>
 *
 * Prerequisites:
 *   1. Compile contracts/Escrow.sol:
 *        node -e "const hre = require('./node_modules/hardhat'); hre.run('compile').then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); })"
 *   2. Set environment variables in backend/.env:
 *        RPC_URL=http://127.0.0.1:8545
 *        PRIVATE_KEY=<deployer hex key>
 */

const path = require('path');
const fs   = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { ethers } = require('ethers');

// ── Phase 4.5: RPC Retry configuration ─────────────────────────────────
const RPC_RETRY_CONFIG = {
  maxRetries: 3,
  initialDelayMs: 100,
  maxDelayMs: 5000,
  backoffMultiplier: 2,
};

function isRetryableError(err) {
  const msg = (err.message || err.code || '').toLowerCase();
  const retryablePatterns = ['timeout', 'temporarily unavailable', 'rate limit', 'econnrefused', 'etimedout'];
  return retryablePatterns.some(p => msg.includes(p));
}

async function executeWithRetry(fn, context = 'blockchain call') {
  let lastError;
  for (let attempt = 0; attempt < RPC_RETRY_CONFIG.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRetryableError(err)) throw err;
      if (attempt < RPC_RETRY_CONFIG.maxRetries - 1) {
        const delayMs = Math.min(
          RPC_RETRY_CONFIG.initialDelayMs * Math.pow(RPC_RETRY_CONFIG.backoffMultiplier, attempt),
          RPC_RETRY_CONFIG.maxDelayMs
        );
        console.warn(`[deploy-contract] ${context} attempt ${attempt + 1}/${RPC_RETRY_CONFIG.maxRetries} failed, retrying in ${delayMs}ms: ${err.message}`);
        await new Promise(r => setTimeout(r, delayMs));
      }
    }
  }
  throw lastError;
}

// ── Load compiled artifact ────────────────────────────────────────────────────
const ARTIFACT_PATH = path.join(
  __dirname, '..', '..', 'artifacts', 'contracts',
  'Escrow.sol', 'Escrow.json'
);

function loadArtifact() {
  if (!fs.existsSync(ARTIFACT_PATH)) {
    throw new Error(
      `Compiled artifact not found at ${ARTIFACT_PATH}. ` +
      'Run: node -e "const hre = require(\'./node_modules/hardhat\'); hre.run(\'compile\').then(() => process.exit(0))"'
    );
  }
  return JSON.parse(fs.readFileSync(ARTIFACT_PATH, 'utf8'));
}

// ── Persist address to backend/.env (for singleton/manual deploys) ────────────
function persistEnvAddress(address) {
  const envPath = path.join(__dirname, '..', '.env');
  let content   = fs.readFileSync(envPath, 'utf8');
  if (content.includes('ESCROW_CONTRACT_ADDRESS=')) {
    content = content.replace(/ESCROW_CONTRACT_ADDRESS=.*/, `ESCROW_CONTRACT_ADDRESS=${address}`);
  } else {
    content += `\nESCROW_CONTRACT_ADDRESS=${address}\n`;
  }
  fs.writeFileSync(envPath, content, 'utf8');
  console.log(`[deploy] ESCROW_CONTRACT_ADDRESS written to backend/.env`);
}

// ── Core deployment function ──────────────────────────────────────────────────

/**
 * Deploy a fresh Escrow.sol for a single contract row.
 *
 * @param {string}   contractId          - DB contracts.id of the signing contract
 * @param {string}   freelancerAddress   - On-chain ETH address of the freelancer
 * @param {bigint[]} milestoneAmountsWei - Per-milestone amounts in wei (matches milestones order)
 * @returns {Promise<{ contractAddress: string, txHash: string }>}
 */
async function deployEscrowContract(contractId, freelancerAddress, milestoneAmountsWei) {
  if (!process.env.RPC_URL || !process.env.PRIVATE_KEY) {
    throw new Error('[deploy] RPC_URL and PRIVATE_KEY must be set in backend/.env');
  }

  const { updateContractAddress, updateContractStatus, getContract } =
    require('../contracts-store');

  const contract = getContract(contractId);
  if (!contract) throw new Error(`[deploy] Contract ${contractId} not found in DB`);

  console.log(`[deploy] Deploying Escrow for contract ${contractId} …`);
  console.log(`[deploy] Freelancer : ${freelancerAddress}`);
  console.log(`[deploy] Milestones : ${milestoneAmountsWei.length} × [${milestoneAmountsWei.join(', ')}] wei`);

  const { wallet } = require('./provider');
  const artifact   = loadArtifact();

  const deployerAddr = await wallet.getAddress();
  const balance      = await wallet.provider.getBalance(deployerAddr);
  console.log(`[deploy] Deployer  : ${deployerAddr} (${ethers.formatEther(balance)} ETH)`);
  console.log(`[deploy] Network   : ${process.env.RPC_URL}`);

  // Idempotent event processing: track processed tx hashes
  const processedTxHashes = new Set();

  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
  const onChain = await executeWithRetry(async () => {
    return await factory.deploy(freelancerAddress, milestoneAmountsWei);
  }, 'factory.deploy()');
  await onChain.waitForDeployment();

  // Wait for 2 confirmations
  const deployTx = onChain.deploymentTransaction();
  if (deployTx && deployTx.hash) {
    if (processedTxHashes.has(deployTx.hash)) {
      console.log(`[deploy] Tx ${deployTx.hash} already processed, skipping.`);
      return { contractAddress: await onChain.getAddress(), txHash: deployTx.hash };
    }
    const receipt = await wallet.provider.waitForTransaction(deployTx.hash, 2);
    processedTxHashes.add(deployTx.hash);
    console.log(`[deploy] Tx ${deployTx.hash} confirmed with 2 blocks.`);
  }

  const contractAddress = await onChain.getAddress();
  const txHash = onChain.deploymentTransaction()?.hash ?? 'n/a';

  // Verify contract address matches DB before processing events
  updateContractAddress(contractId, contractAddress);
  const dbContract = getContract(contractId);
  if (dbContract.contractAddress !== contractAddress) {
    throw new Error(`[deploy] Contract address mismatch: DB=${dbContract.contractAddress}, Deployed=${contractAddress}`);
  }
  console.log(`[deploy] contractAddress saved to DB for contract ${contractId}`);

  // ── DB: advance lifecycle CONTRACT_SIGNED → ESCROW_PENDING ───────────────
  const updated = updateContractStatus(
    contractId,
    'ESCROW_PENDING',
    'blockchain-deploy',
    `Escrow contract deployed @ ${contractAddress}`
  );
  console.log(`[deploy] Contract status → ${updated.status}`);

  return { contractAddress, txHash };
}

module.exports = { deployEscrowContract };

// ── CLI: node backend/blockchain/deploy-contract.js <cid> <addr> <amounts> ──
if (require.main === module) {
  const [,, contractId, freelancerAddress, amountsArg] = process.argv;

  if (!contractId || !freelancerAddress || !amountsArg) {
    console.error(
      'Usage: node backend/blockchain/deploy-contract.js <contractId> <freelancerAddress> <amt1,amt2,...>\n' +
      'Amounts are in wei.  Example: 5000000000000000000,3000000000000000000'
    );
    process.exit(1);
  }

  const milestoneAmountsWei = amountsArg.split(',').map(BigInt);

  deployEscrowContract(contractId, freelancerAddress, milestoneAmountsWei)
    .then(({ contractAddress, txHash }) => {
      console.log(`\n[deploy] Done!`);
      console.log(`  contractAddress : ${contractAddress}`);
      console.log(`  txHash          : ${txHash}`);
      // Also write to .env for convenience when doing a one-off deploy
      persistEnvAddress(contractAddress);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[deploy] Failed:', err.message);
      process.exit(1);
    });
}
