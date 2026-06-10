process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_for_cors_test';
const request = require('supertest');
const io = require('socket.io-client');
const jwt = require('jsonwebtoken');
const { start } = require('../backend/server');
const { createOutcome } = require('../backend/store');

const JWT_SECRET = process.env.JWT_SECRET;

let runningServer;
let baseURL;

const PRODUCER_ID  = 'producer_ctr';
const FREELANCER_ID = 'freel_ctr';
const OUTCOME_ID   = 'out_ctr';

function makeToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '1h' });
}

const producerToken   = makeToken({ id: PRODUCER_ID,   email: 'prod@x.com', role: 'producer'   });
const freelancerToken = makeToken({ id: FREELANCER_ID, email: 'free@x.com', role: 'freelancer' });

/**
 * Wipe all rows that reference OUTCOME_ID (respects FK cascade order)
 * then re-insert the outcome with the requested status.
 */
function seedOutcome(status = 'HIRING_ACTIVE') {
  const db = require('../backend/db');
  db.prepare(`DELETE FROM escrow_transactions WHERE contractId IN
    (SELECT id FROM contracts WHERE outcomeId = ?)`).run(OUTCOME_ID);
  db.prepare(`DELETE FROM milestones WHERE contractId IN
    (SELECT id FROM contracts WHERE outcomeId = ?)`).run(OUTCOME_ID);
  db.prepare(`DELETE FROM contract_history WHERE contractId IN
    (SELECT id FROM contracts WHERE outcomeId = ?)`).run(OUTCOME_ID);
  db.prepare('DELETE FROM contracts        WHERE outcomeId = ?').run(OUTCOME_ID);
  db.prepare('DELETE FROM outcome_history  WHERE outcomeId = ?').run(OUTCOME_ID);
  db.prepare('DELETE FROM messages         WHERE outcomeId = ?').run(OUTCOME_ID);
  db.prepare('DELETE FROM outcomes         WHERE id = ?').run(OUTCOME_ID);

  createOutcome({
    id:          OUTCOME_ID,
    title:       'Contract Engine Test Outcome',
    description: 'Used by contracts.test.js',
    status,
    ownerId:     PRODUCER_ID,
    budget:      50000,
    deadline:    '2026-12-31',
  });
}

// ─── Server lifecycle ─────────────────────────────────────────────────────────

beforeAll((done) => {
  runningServer = start(0);
  runningServer.on('listening', () => {
    const port = runningServer.address().port;
    baseURL = `http://localhost:${port}`;
    done();
  });
});

afterAll((done) => {
  runningServer.close(done);
});

// =============================================================================
// Suite 1 — Contract creation
// =============================================================================

describe('Contract creation', () => {
  beforeEach(() => seedOutcome('HIRING_ACTIVE'));

  test('Producer creates contract → 201 with contract, milestones, and outcome advanced to CONTRACT_CREATED', async () => {
    const res = await request(baseURL)
      .post('/api/contracts')
      .set('Authorization', 'Bearer ' + producerToken)
      .send({
        outcomeId:    OUTCOME_ID,
        freelancerId: FREELANCER_ID,
        totalAmount:  10000,
        title:        'Build ML Model',
        milestones: [
          { title: 'Phase 1 — Data prep',  amount: 4000 },
          { title: 'Phase 2 — Training',   amount: 6000 },
        ],
      })
      .expect(201);

    expect(res.body.contract).toBeDefined();
    expect(res.body.contract.outcomeId).toBe(OUTCOME_ID);
    expect(res.body.contract.producerId).toBe(PRODUCER_ID);
    expect(res.body.contract.freelancerId).toBe(FREELANCER_ID);
    expect(res.body.contract.status).toBe('DRAFT');
    expect(res.body.milestones).toHaveLength(2);
    expect(res.body.milestones[0].title).toBe('Phase 1 — Data prep');
    expect(res.body.outcome.status).toBe('CONTRACT_CREATED');
  });

  test('Non-producer (freelancer role) is rejected → 403', async () => {
    const res = await request(baseURL)
      .post('/api/contracts')
      .set('Authorization', 'Bearer ' + freelancerToken)
      .send({
        outcomeId:    OUTCOME_ID,
        freelancerId: FREELANCER_ID,
        totalAmount:  10000,
        title:        'Freelancer attempt',
        milestones: [{ title: 'Only mile', amount: 10000 }],
      })
      .expect(403);

    expect(res.body.error).toMatch(/producer/i);
  });

  test('Contract rejected when outcome is not HIRING_ACTIVE → 409', async () => {
    // Override to DRAFT
    const db = require('../backend/db');
    db.prepare('UPDATE outcomes SET status = ? WHERE id = ?').run('DRAFT', OUTCOME_ID);

    const res = await request(baseURL)
      .post('/api/contracts')
      .set('Authorization', 'Bearer ' + producerToken)
      .send({
        outcomeId:    OUTCOME_ID,
        freelancerId: FREELANCER_ID,
        totalAmount:  10000,
        title:        'Too early',
        milestones: [{ title: 'Mile', amount: 10000 }],
      })
      .expect(409);

    expect(res.body.error).toMatch(/HIRING_ACTIVE/);
  });
});

// =============================================================================
// Suite 2 — Contract lifecycle, milestones and escrow
// These tests share a single contract created once in beforeAll and are
// intentionally ordered so each test picks up where the previous left off.
// =============================================================================

describe('Contract lifecycle, milestones and escrow', () => {
  let contractId;
  let milestoneId;

  beforeAll(async () => {
    seedOutcome('HIRING_ACTIVE');

    const res = await request(baseURL)
      .post('/api/contracts')
      .set('Authorization', 'Bearer ' + producerToken)
      .send({
        outcomeId:    OUTCOME_ID,
        freelancerId: FREELANCER_ID,
        totalAmount:  8000,
        title:        'Lifecycle Suite Contract',
        milestones: [{ title: 'Core Deliverable', amount: 8000 }],
      });

    contractId   = res.body.contract.id;
    milestoneId  = res.body.milestones[0].id;
  });

  // ── Test 3 ──────────────────────────────────────────────────────────────────
  test('Signing flow: outcome advances CONTRACT_CREATED → CONTRACT_SIGNED via socket', (done) => {
    const socket = io(baseURL, { auth: { token: producerToken }, transports: ['websocket'] });
    const timeout = setTimeout(() => {
      socket.disconnect();
      done(new Error('Timeout: status_updated not received'));
    }, 10000);

    socket.on('connect', () => {
      socket.emit('join_outcome', { outcomeId: OUTCOME_ID });
      socket.emit('request_status_change', { outcomeId: OUTCOME_ID, nextStatus: 'CONTRACT_SIGNED' });
    });

    socket.on('status_updated', ({ status }) => {
      clearTimeout(timeout);
      expect(status).toBe('CONTRACT_SIGNED');
      socket.disconnect();
      done();
    });

    socket.on('status_change_rejected', ({ reason }) => {
      clearTimeout(timeout);
      socket.disconnect();
      done(new Error('Transition rejected unexpectedly: ' + reason));
    });

    socket.on('connect_error', (err) => {
      clearTimeout(timeout);
      socket.disconnect();
      done(new Error('Socket connection error: ' + err.message));
    });
  }, 15000);

  // ── Test 4 ──────────────────────────────────────────────────────────────────
  test('Milestone creation: producer adds milestone to existing contract → 201', async () => {
    const res = await request(baseURL)
      .post(`/api/contracts/${contractId}/milestones`)
      .set('Authorization', 'Bearer ' + producerToken)
      .send({ title: 'Bonus deliverable', amount: 1500 })
      .expect(201);

    expect(res.body.contractId).toBe(contractId);
    expect(res.body.title).toBe('Bonus deliverable');
    expect(res.body.amount).toBe(1500);
    expect(res.body.status).toBe('PENDING');
  });

  // ── Test 5a ─────────────────────────────────────────────────────────────────
  test('Milestone approval restricted: freelancer cannot approve → 403', async () => {
    // Manually advance milestone to SUBMITTED so the role check is reached
    const db = require('../backend/db');
    db.prepare('UPDATE milestones SET status = ? WHERE id = ?').run('SUBMITTED', milestoneId);

    const res = await request(baseURL)
      .post(`/api/milestones/${milestoneId}/approve`)
      .set('Authorization', 'Bearer ' + freelancerToken)
      .expect(403);

    expect(res.body.error).toMatch(/producer/i);
  });

  // ── Test 5b ─────────────────────────────────────────────────────────────────
  test('Milestone approval: producer approves SUBMITTED milestone → 200, status APPROVED', async () => {
    const db = require('../backend/db');
    db.prepare('UPDATE milestones SET status = ? WHERE id = ?').run('SUBMITTED', milestoneId);

    const res = await request(baseURL)
      .post(`/api/milestones/${milestoneId}/approve`)
      .set('Authorization', 'Bearer ' + producerToken)
      .expect(200);

    expect(res.body.milestone.id).toBe(milestoneId);
    expect(res.body.milestone.status).toBe('APPROVED');
  });

  // ── Test 6 ──────────────────────────────────────────────────────────────────
  test('Escrow transaction recorded after milestone release → 200 with PAID milestone and escrow record', async () => {
    // Ensure APPROVED (may already be from test 5b, guard anyway)
    const db = require('../backend/db');
    db.prepare('UPDATE milestones SET status = ? WHERE id = ?').run('APPROVED', milestoneId);

    const res = await request(baseURL)
      .post(`/api/milestones/${milestoneId}/release`)
      .set('Authorization', 'Bearer ' + producerToken)
      .expect(200);

    expect(res.body.milestone.id).toBe(milestoneId);
    expect(res.body.milestone.status).toBe('PAID');

    const tx = res.body.escrowTransaction;
    expect(tx).toBeDefined();
    expect(tx.contractId).toBe(contractId);
    expect(tx.milestoneId).toBe(milestoneId);
    expect(tx.type).toBe('RELEASE');
    expect(tx.amount).toBe(8000);
  });
});

// =============================================================================
// Suite 3 — Invalid lifecycle transitions
// =============================================================================

describe('Invalid lifecycle transitions', () => {
  beforeEach(() => seedOutcome('DRAFT'));

  test('Skipping states (DRAFT → ACTIVE) is rejected via socket with an informative reason', (done) => {
    const socket = io(baseURL, { auth: { token: producerToken }, transports: ['websocket'] });
    const timeout = setTimeout(() => {
      socket.disconnect();
      done(new Error('Timeout: status_change_rejected not received'));
    }, 10000);

    socket.on('connect', () => {
      socket.emit('join_outcome', { outcomeId: OUTCOME_ID });
      socket.emit('request_status_change', { outcomeId: OUTCOME_ID, nextStatus: 'ACTIVE' });
    });

    socket.on('status_change_rejected', ({ reason }) => {
      clearTimeout(timeout);
      expect(reason).toMatch(/Invalid transition|invalid/i);
      socket.disconnect();
      done();
    });

    socket.on('status_updated', ({ status }) => {
      clearTimeout(timeout);
      socket.disconnect();
      done(new Error('Should not have allowed DRAFT → ACTIVE; got status: ' + status));
    });

    socket.on('connect_error', (err) => {
      clearTimeout(timeout);
      socket.disconnect();
      done(new Error('Socket error: ' + err.message));
    });
  }, 15000);
});
