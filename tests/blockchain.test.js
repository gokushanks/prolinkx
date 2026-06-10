'use strict';

// ── Environment (must precede any module load) ────────────────────────────────
// These values are test-only; they prevent dotenv overwriting them because
// dotenv.config() (called inside each blockchain module) does NOT override
// existing process.env keys by default.
process.env.RPC_URL                 = 'http://127.0.0.1:8545';
process.env.PRIVATE_KEY             = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
process.env.CHAIN_ID                = '31337';
process.env.ESCROW_CONTRACT_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

// ── Module mocks (Jest hoists these before any require()) ─────────────────────

// Mock the entire `ethers` package so no real JSON-RPC calls are made.
// All ethers constructors are jest.fn(); tests configure implementations in
// each suite's beforeAll.
jest.mock('ethers', () => ({
  ethers: {
    ContractFactory: jest.fn(),
    Contract:        jest.fn(),
    formatEther:     jest.fn(() => '1.0'),
    JsonRpcProvider: jest.fn(),
    Wallet:          jest.fn(),
  },
}));

// Mock the provider module so tests never attempt a real JSON-RPC connection.
jest.mock('../backend/blockchain/provider', () => ({
  wallet: {
    getAddress: jest.fn(() => Promise.resolve('0xProducerWallet')),
    provider: {
      getBalance: jest.fn(() => Promise.resolve(BigInt('1000000000000000000'))),
    },
  },
  provider: {},
}));

// ── Test-scoped constants ─────────────────────────────────────────────────────
const MOCK_DEPLOY_ADDR = '0xDeployed' + '0'.repeat(32);   // 42-char address
const MOCK_DEPLOY_HASH = '0x' + 'cd'.repeat(32);           // 66-char tx hash
const MOCK_TX_HASH     = '0x' + 'ab'.repeat(32);           // 66-char tx hash

// ── Shared modules (resolved after mocks are in place) ───────────────────────
const { ethers }         = require('ethers');
const db                  = require('../backend/db');
const { createOutcome }   = require('../backend/store');
const {
  createContract,
  createMilestone,
  recordEscrowTransaction,
  getContract,
  getMilestone,
} = require('../backend/contracts-store');

// ── DB seed / cleanup helpers ─────────────────────────────────────────────────

/**
 * Wipe any existing rows for (outId, contractId) then re-seed a fresh pair.
 * Accepts optional overrides for status and contractAddress.
 */
function seedContract({ outId, contractId, status = 'CONTRACT_SIGNED', contractAddress }) {
  const prod = 'prod_bc', free = 'free_bc';

  db.prepare('DELETE FROM escrow_transactions WHERE contractId = ?').run(contractId);
  db.prepare('DELETE FROM milestones           WHERE contractId = ?').run(contractId);
  db.prepare('DELETE FROM contract_history     WHERE contractId = ?').run(contractId);
  db.prepare('DELETE FROM contracts            WHERE id = ?').run(contractId);
  db.prepare('DELETE FROM outcome_history      WHERE outcomeId = ?').run(outId);
  db.prepare('DELETE FROM messages             WHERE outcomeId = ?').run(outId);
  db.prepare('DELETE FROM outcomes             WHERE id = ?').run(outId);

  createOutcome({
    id: outId, title: 'BC Test Outcome', description: '',
    status: 'HIRING_ACTIVE', ownerId: prod, budget: 10000, deadline: '2027-01-01',
  });

  createContract(outId, prod, free, {
    id: contractId, title: 'BC Test Contract', totalAmount: 10000, status,
    ...(contractAddress ? { contractAddress, escrowType: 'ON_CHAIN' } : {}),
  });
}

function cleanup(outId, contractId) {
  db.prepare('DELETE FROM escrow_transactions WHERE contractId = ?').run(contractId);
  db.prepare('DELETE FROM milestones           WHERE contractId = ?').run(contractId);
  db.prepare('DELETE FROM contract_history     WHERE contractId = ?').run(contractId);
  db.prepare('DELETE FROM contracts            WHERE id = ?').run(contractId);
  db.prepare('DELETE FROM outcome_history      WHERE outcomeId = ?').run(outId);
  db.prepare('DELETE FROM messages             WHERE outcomeId = ?').run(outId);
  db.prepare('DELETE FROM outcomes             WHERE id = ?').run(outId);
}

/** Build a minimal on-chain tx mock: .wait() resolves with { hash }. */
function makeTxMock(hash = MOCK_TX_HASH) {
  return { wait: jest.fn().mockResolvedValue({ hash }) };
}

// =============================================================================
// Suite 1 — Contract Deployment
// =============================================================================

describe('Contract deployment', () => {
  const OUT_ID      = 'out_bc_d1';
  const CONTRACT_ID = 'ct_bc_d1';
  const FREELANCER  = '0xFreelance' + '0'.repeat(30); // 42-char address

  let mockFactory;

  beforeAll(() => {
    seedContract({ outId: OUT_ID, contractId: CONTRACT_ID, status: 'CONTRACT_SIGNED' });

    // Simulate a deployed on-chain contract instance returned by factory.deploy().
    const mockOnChain = {
      waitForDeployment:     jest.fn().mockResolvedValue(undefined),
      getAddress:            jest.fn().mockResolvedValue(MOCK_DEPLOY_ADDR),
      deploymentTransaction: jest.fn().mockReturnValue({ hash: MOCK_DEPLOY_HASH }),
    };
    mockFactory = { deploy: jest.fn().mockResolvedValue(mockOnChain) };
    ethers.ContractFactory.mockImplementation(() => mockFactory);
  });

  afterAll(() => {
    cleanup(OUT_ID, CONTRACT_ID);
    jest.clearAllMocks();
  });

  test('deploys on-chain, returns { contractAddress, txHash }, saves address to DB, advances to ESCROW_PENDING', async () => {
    const { deployEscrowContract } = require('../backend/blockchain/deploy-contract');
    const amounts = [BigInt('5000'), BigInt('5000')];

    const result = await deployEscrowContract(CONTRACT_ID, FREELANCER, amounts);

    // ── Return value ─────────────────────────────────────────────────────────
    expect(result.contractAddress).toBe(MOCK_DEPLOY_ADDR);
    expect(result.txHash).toBe(MOCK_DEPLOY_HASH);

    // ── DB: on-chain address and escrow type persisted ────────────────────────
    const row = getContract(CONTRACT_ID);
    expect(row.contractAddress).toBe(MOCK_DEPLOY_ADDR);
    expect(row.escrowType).toBe('ON_CHAIN');

    // ── DB: lifecycle advanced to ESCROW_PENDING ──────────────────────────────
    expect(row.status).toBe('ESCROW_PENDING');

    // ── Ethers: ContractFactory.deploy called with correct args ───────────────
    expect(mockFactory.deploy).toHaveBeenCalledWith(FREELANCER, amounts);
  });

  test('throws when RPC_URL env var is not set', async () => {
    const saved = process.env.RPC_URL;
    delete process.env.RPC_URL;
    try {
      const { deployEscrowContract } = require('../backend/blockchain/deploy-contract');
      await expect(
        deployEscrowContract(CONTRACT_ID, FREELANCER, [])
      ).rejects.toThrow(/RPC_URL/);
    } finally {
      process.env.RPC_URL = saved;
    }
  });
});

// =============================================================================
// Suite 2 — Milestone Approval Transaction
// =============================================================================

describe('Milestone approval transaction', () => {
  const OUT_ID      = 'out_bc_a1';
  const CONTRACT_ID = 'ct_bc_a1';
  const CONTRACT_ADDR = process.env.ESCROW_CONTRACT_ADDRESS;

  let mockEscrow, escrowTxId;

  beforeAll(() => {
    seedContract({
      outId: OUT_ID, contractId: CONTRACT_ID,
      status: 'ESCROW_FUNDED', contractAddress: CONTRACT_ADDR,
    });

    const ms = createMilestone(CONTRACT_ID, {
      title: 'Approval Milestone', amount: 5000, status: 'SUBMITTED',
    });

    // Pre-create the ledger row that approveMilestone() will stamp.
    const tx = recordEscrowTransaction(CONTRACT_ID, ms.id, 'APPROVE', 5000, 'PENDING');
    escrowTxId = tx.id;

    mockEscrow = {
      approveMilestone: jest.fn().mockResolvedValue(makeTxMock()),
      releasePayment:   jest.fn().mockResolvedValue(makeTxMock()),
      deposit:          jest.fn().mockResolvedValue(makeTxMock()),
      refund:           jest.fn().mockResolvedValue(makeTxMock()),
    };
    ethers.Contract.mockImplementation(() => mockEscrow);
  });

  afterAll(() => {
    cleanup(OUT_ID, CONTRACT_ID);
    jest.clearAllMocks();
  });

  test('calls on-chain approveMilestone(index) and stamps txHash + CONFIRMED on the ledger row', async () => {
    const { approveMilestone } = require('../backend/blockchain/escrow-contract');

    const result = await approveMilestone(0, escrowTxId);

    // ── On-chain call ─────────────────────────────────────────────────────────
    expect(mockEscrow.approveMilestone).toHaveBeenCalledWith(0);
    expect(result.skipped).toBe(false);
    expect(result.txHash).toBe(MOCK_TX_HASH);

    // ── DB: escrow_transactions row stamped ───────────────────────────────────
    const row = db.prepare('SELECT * FROM escrow_transactions WHERE id = ?').get(escrowTxId);
    expect(row.txHash).toBe(MOCK_TX_HASH);
    expect(row.status).toBe('CONFIRMED');
  });

  test('returns { skipped: true, txHash: null } when ESCROW_CONTRACT_ADDRESS is not set', async () => {
    const saved = process.env.ESCROW_CONTRACT_ADDRESS;
    delete process.env.ESCROW_CONTRACT_ADDRESS;
    try {
      const { approveMilestone } = require('../backend/blockchain/escrow-contract');
      const result = await approveMilestone(0, null);
      expect(result.skipped).toBe(true);
      expect(result.txHash).toBeNull();
    } finally {
      process.env.ESCROW_CONTRACT_ADDRESS = saved;
    }
  });
});

// =============================================================================
// Suite 3 — Escrow Ledger Updates
// =============================================================================

describe('Escrow ledger updates', () => {
  const OUT_ID      = 'out_bc_l1';
  const CONTRACT_ID = 'ct_bc_l1';
  const CONTRACT_ADDR = process.env.ESCROW_CONTRACT_ADDRESS;

  let mockEscrow, milestoneId;

  beforeAll(() => {
    seedContract({
      outId: OUT_ID, contractId: CONTRACT_ID,
      status: 'ESCROW_FUNDED', contractAddress: CONTRACT_ADDR,
    });

    const ms = createMilestone(CONTRACT_ID, {
      title: 'Ledger Milestone', amount: 8000, status: 'APPROVED',
    });
    milestoneId = ms.id;

    // Each function gets its own distinct hash so assertions stay unambiguous.
    mockEscrow = {
      deposit:          jest.fn().mockResolvedValue(makeTxMock('0x' + 'aa'.repeat(32))),
      approveMilestone: jest.fn().mockResolvedValue(makeTxMock('0x' + 'bb'.repeat(32))),
      releasePayment:   jest.fn().mockResolvedValue(makeTxMock('0x' + 'cc'.repeat(32))),
      refund:           jest.fn().mockResolvedValue(makeTxMock('0x' + 'dd'.repeat(32))),
    };
    ethers.Contract.mockImplementation(() => mockEscrow);
  });

  afterAll(() => {
    cleanup(OUT_ID, CONTRACT_ID);
    jest.clearAllMocks();
  });

  test('deposit() calls on-chain deposit and stamps txHash + CONFIRMED on the ledger row', async () => {
    const { deposit } = require('../backend/blockchain/escrow-contract');
    const tx = recordEscrowTransaction(CONTRACT_ID, null, 'DEPOSIT', 8000, 'PENDING');

    const result = await deposit(BigInt('8000'), tx.id);

    expect(result.skipped).toBe(false);
    const row = db.prepare('SELECT * FROM escrow_transactions WHERE id = ?').get(tx.id);
    expect(row.txHash).toBe('0x' + 'aa'.repeat(32));
    expect(row.status).toBe('CONFIRMED');
  });

  test('releasePayment() calls on-chain releasePayment and stamps txHash + CONFIRMED on the ledger row', async () => {
    const { releasePayment } = require('../backend/blockchain/escrow-contract');
    const tx = recordEscrowTransaction(CONTRACT_ID, milestoneId, 'RELEASE', 8000, 'PENDING');

    const result = await releasePayment(0, tx.id);

    expect(result.skipped).toBe(false);
    expect(mockEscrow.releasePayment).toHaveBeenCalledWith(0);
    const row = db.prepare('SELECT * FROM escrow_transactions WHERE id = ?').get(tx.id);
    expect(row.txHash).toBe('0x' + 'cc'.repeat(32));
    expect(row.status).toBe('CONFIRMED');
  });

  test('refund() calls on-chain refund and stamps txHash + CONFIRMED on the ledger row', async () => {
    const { refund } = require('../backend/blockchain/escrow-contract');
    const tx = recordEscrowTransaction(CONTRACT_ID, null, 'REFUND', 8000, 'PENDING');

    const result = await refund(tx.id);

    expect(result.skipped).toBe(false);
    const row = db.prepare('SELECT * FROM escrow_transactions WHERE id = ?').get(tx.id);
    expect(row.txHash).toBe('0x' + 'dd'.repeat(32));
    expect(row.status).toBe('CONFIRMED');
  });
});

// =============================================================================
// Suite 4 — Event Listener Updates Database
// =============================================================================

describe('Event listener updates database', () => {
  const OUT_ID        = 'out_bc_e1';
  const CONTRACT_ID   = 'ct_bc_e1';
  const CONTRACT_ADDR = process.env.ESCROW_CONTRACT_ADDRESS;

  // Required at describe-body time (collection phase); module-level state
  // (_isListening, _contract) is initialised to false/null at this point.
  const { startEventListener, stopEventListener } =
    require('../backend/blockchain/event-listener');

  let mockListener;
  let eventHandlers = {};

  beforeAll(async () => {
    // Each ethers.Contract() call during startEventListener() returns mockListener,
    // giving us a handle on the on/removeAllListeners stubs.
    mockListener = {
      on:               jest.fn(),
      removeAllListeners: jest.fn().mockResolvedValue(undefined),
    };
    ethers.Contract.mockImplementation(() => mockListener);

    seedContract({
      outId: OUT_ID, contractId: CONTRACT_ID,
      status: 'ESCROW_PENDING', contractAddress: CONTRACT_ADDR,
    });

    // Ensure a clean listener state regardless of prior suites.
    await stopEventListener();
    startEventListener();

    // Capture the handler functions registered via contract.on(name, fn).
    mockListener.on.mock.calls.forEach(([name, fn]) => {
      eventHandlers[name] = fn;
    });
  });

  afterAll(async () => {
    await stopEventListener();
    cleanup(OUT_ID, CONTRACT_ID);
    jest.clearAllMocks();
  });

  // Reset the contract row and milestone/transaction rows before each test so
  // every handler test starts from a predictable state.
  beforeEach(() => {
    db.prepare(
      "UPDATE contracts SET status = 'ESCROW_PENDING', updatedAt = ? WHERE id = ?"
    ).run(new Date().toISOString(), CONTRACT_ID);
    db.prepare('DELETE FROM escrow_transactions WHERE contractId = ?').run(CONTRACT_ID);
    db.prepare('DELETE FROM milestones           WHERE contractId = ?').run(CONTRACT_ID);
  });

  // ── Test: handler registration ───────────────────────────────────────────────
  test('startEventListener registers EscrowFunded, MilestonePaid and RefundIssued handlers', () => {
    expect(typeof eventHandlers['EscrowFunded']).toBe('function');
    expect(typeof eventHandlers['MilestonePaid']).toBe('function');
    expect(typeof eventHandlers['RefundIssued']).toBe('function');
  });

  // ── Test: EscrowFunded ───────────────────────────────────────────────────────
  test('EscrowFunded handler inserts a FUND ledger row and advances contract to ESCROW_FUNDED', () => {
    const txHash    = '0x' + 'f1'.repeat(32);
    const fakeEvent = { log: { transactionHash: txHash } };

    eventHandlers['EscrowFunded']('0xProducer', BigInt('10000'), fakeEvent);

    // ── Contract status ───────────────────────────────────────────────────────
    expect(getContract(CONTRACT_ID).status).toBe('ESCROW_FUNDED');

    // ── Ledger row inserted with CONFIRMED status and correct txHash ──────────
    const fundTx = db.prepare(
      "SELECT * FROM escrow_transactions WHERE contractId = ? AND type = 'FUND' ORDER BY createdAt DESC"
    ).get(CONTRACT_ID);
    expect(fundTx).toBeDefined();
    expect(fundTx.txHash).toBe(txHash);
    expect(fundTx.status).toBe('CONFIRMED');
  });

  // ── Test: MilestonePaid ──────────────────────────────────────────────────────
  test('MilestonePaid handler marks the milestone PAID and advances contract to COMPLETED when all milestones are paid', () => {
    // Create the single milestone that the handler will look up at index 0.
    const ms = createMilestone(CONTRACT_ID, {
      title: 'Pay Milestone', amount: 5000, status: 'APPROVED',
    });
    // Put the contract in a state that permits COMPLETED.
    db.prepare("UPDATE contracts SET status = 'ACTIVE', updatedAt = ? WHERE id = ?")
      .run(new Date().toISOString(), CONTRACT_ID);

    const txHash = '0x' + 'e2'.repeat(32);
    eventHandlers['MilestonePaid'](
      BigInt(0), '0xFreelancer', BigInt('5000'),
      { log: { transactionHash: txHash } }
    );

    // ── Milestone status ──────────────────────────────────────────────────────
    expect(getMilestone(ms.id).status).toBe('PAID');

    // ── All milestones paid → contract COMPLETED ──────────────────────────────
    expect(getContract(CONTRACT_ID).status).toBe('COMPLETED');
  });

  // ── Test: RefundIssued ───────────────────────────────────────────────────────
  test('RefundIssued handler marks non-paid milestones REFUNDED, inserts a REFUND ledger row, and sets contract to DISPUTED', () => {
    const ms = createMilestone(CONTRACT_ID, {
      title: 'Refund Milestone', amount: 4000, status: 'PENDING',
    });
    db.prepare("UPDATE contracts SET status = 'ESCROW_FUNDED', updatedAt = ? WHERE id = ?")
      .run(new Date().toISOString(), CONTRACT_ID);

    const txHash = '0x' + 'a3'.repeat(32);
    eventHandlers['RefundIssued']('0xProducer', BigInt('4000'), { log: { transactionHash: txHash } });

    // ── Milestone status ──────────────────────────────────────────────────────
    expect(getMilestone(ms.id).status).toBe('REFUNDED');

    // ── Contract status ───────────────────────────────────────────────────────
    expect(getContract(CONTRACT_ID).status).toBe('DISPUTED');

    // ── REFUND ledger row inserted ────────────────────────────────────────────
    const refundTx = db.prepare(
      "SELECT * FROM escrow_transactions WHERE contractId = ? AND type = 'REFUND' ORDER BY createdAt DESC"
    ).get(CONTRACT_ID);
    expect(refundTx).toBeDefined();
    expect(refundTx.txHash).toBe(txHash);
    expect(refundTx.status).toBe('CONFIRMED');
  });
});
