const { spawn } = require('child_process');
const io = require('socket.io-client');
const jwt = require('jsonwebtoken');
const axios = require('axios');

const JWT_SECRET = process.env.JWT_SECRET || 'testsecret';
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const OUTCOME_ID = `out_scaling_test_${Date.now()}`;
const TARGET_STATUS = 'FEASIBILITY_RUNNING';
const PRODUCER_ID = 'producer_123';

function startServer(port) {
  const env = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'test',
    REDIS_URL,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || 'sk_test_dummy',
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || 'whsec_dummy',
    DATABASE_URL: process.env.DATABASE_URL || 'sqlite://:memory:',
    RPC_URL: process.env.RPC_URL || 'http://localhost:8545',
    PRIVATE_KEY: process.env.PRIVATE_KEY || '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    JWT_SECRET,
    MULTI_INSTANCE: 'true',
  };
  const proc = spawn('node', ['backend/server.js'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => process.stdout.write(`[server:${port}] ${d}`));
  proc.stderr.on('data', d => process.stderr.write(`[server:${port}] ${d}`));
  return proc;
}

async function waitFor(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function connectClient(port, payload) {
  return io(`http://127.0.0.1:${port}`, {
    transports: ['websocket', 'polling'],
    auth: { token: payload.token },
  });
}

async function createOutcome(port, outcomeId, ownerId) {
  try {
    await axios.post(`http://127.0.0.1:${port}/api/internal/create-test-outcome`, {
      id: outcomeId,
      title: `Test Outcome ${outcomeId}`,
      description: 'Test outcome for scaling validation',
      status: 'DRAFT',
      ownerId,
      budget: 5000,
    });
  } catch (err) {
    console.log(`[test] Note: Could not pre-create outcome (may exist in shared store): ${err.message}`);
  }
}

(async () => {
  console.log('Starting WebSocket scaling test for multi-node sync...');
  console.log(`Testing outcome: ${OUTCOME_ID}`);
  
  const servers = [startServer(5000), startServer(5001)];

  // Allow servers to start and register instances
  await waitFor(2000);

  const userToken = jwt.sign(
    { id: PRODUCER_ID, email: 'prod@example.com', role: 'producer' },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Create test outcome in database
  console.log('[test] Creating test outcome...');
  await createOutcome(5000, OUTCOME_ID, PRODUCER_ID);
  
  const c1 = connectClient(5000, { token: userToken });
  const c2 = connectClient(5001, { token: userToken });

  let joined = 0;
  let received = 0;
  const receivedClients = [];

  const onStatusUpdated = (source, payload) => {
    console.log(`[client:${source}] status_updated`, payload);
    if (payload.outcomeId === OUTCOME_ID && payload.status === TARGET_STATUS) {
      received += 1;
      receivedClients.push(source);
    }
  };

  c1.on('connect', () => {
    console.log('[client:1] connected to server 1');
    c1.emit('join_outcome', { outcomeId: OUTCOME_ID });
  });

  c2.on('connect', () => {
    console.log('[client:2] connected to server 2');
    c2.emit('join_outcome', { outcomeId: OUTCOME_ID });
  });

  c1.on('joined_outcome', () => {
    console.log('[client:1] joined_outcome room');
    joined += 1;
    if (joined === 2) {
      console.log('[test] both clients joined, requesting status transition');
      c1.emit('request_status_change', {
        outcomeId: OUTCOME_ID,
        nextStatus: TARGET_STATUS,
        userId: PRODUCER_ID,
      });
    }
  });

  c2.on('joined_outcome', () => {
    console.log('[client:2] joined_outcome room');
    joined += 1;
    if (joined === 2) {
      console.log('[test] both clients joined, requesting status transition');
      c1.emit('request_status_change', {
        outcomeId: OUTCOME_ID,
        nextStatus: TARGET_STATUS,
        userId: PRODUCER_ID,
      });
    }
  });

  c1.on('status_updated', payload => onStatusUpdated(1, payload));
  c2.on('status_updated', payload => onStatusUpdated(2, payload));

  c1.on('status_change_rejected', payload => {
    console.error('[client:1] status_change_rejected', payload);
  });
  c2.on('status_change_rejected', payload => {
    console.error('[client:2] status_change_rejected', payload);
  });

  c1.on('connect_error', err => {
    console.error('[client:1] connect_error', err.message);
  });
  c2.on('connect_error', err => {
    console.error('[client:2] connect_error', err.message);
  });

  setTimeout(async () => {
    console.log(`\n[test] result: received ${received} events (expected 2)`);
    console.log(`[test] clients that received: ${receivedClients.join(', ') || 'none'}`);
    
    if (received >= 2) {
      console.log('✅ SUCCESS: both nodes received status update via cross-instance broadcast');
      cleanup(0);
    } else if (received === 1) {
      console.log('⚠️  PARTIAL: One client received event (likely same-node only)');
      console.log('[test] Note: Cross-instance broadcast is pending or Redis needs configuration');
      cleanup(1);
    } else {
      console.error('❌ FAILURE: expected 2 events, got', received);
      cleanup(1);
    }
  }, 15000);

  function cleanup(code) {
    [c1, c2].forEach(c => c.disconnect());
    servers.forEach(s => s.kill());
    process.exit(code);
  }
})();
