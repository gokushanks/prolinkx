const ioClient = require('socket.io-client');
const jwt = require('jsonwebtoken');

const HOST = process.env.TEST_HOST || 'http://localhost:5000';
const JWT_SECRET = process.env.TEST_JWT_SECRET || 'dev_secret_for_cors_test';

function attemptConnect(token, timeout = 5000) {
  return new Promise((resolve) => {
    const opts = {
      transports: ['websocket'],
      reconnection: false,
      timeout,
    };
    if (token) opts.auth = { token };

    const socket = ioClient(HOST, opts);

    let finished = false;

    socket.on('connect', () => {
      if (finished) return;
      finished = true;
      socket.close();
      resolve({ ok: true });
    });

    socket.on('connect_error', (err) => {
      if (finished) return;
      finished = true;
      // err may be an Error object or plain
      const msg = err && err.message ? err.message : String(err);
      socket.close();
      resolve({ ok: false, error: msg });
    });

    // fallback timeout
    setTimeout(() => {
      if (finished) return;
      finished = true;
      try { socket.close(); } catch(e){}
      resolve({ ok: false, error: 'timeout' });
    }, timeout + 200);
  });
}

async function run() {
  console.log('WebSocket Auth Test ->', HOST);

  // 1) Valid token
  const validPayload = { id: 'test_user_1', email: 'test@example.com', role: 'producer' };
  const validToken = jwt.sign(validPayload, JWT_SECRET, { expiresIn: '1h' });

  console.log('\n1) Attempting connect with valid token...');
  const r1 = await attemptConnect(validToken);
  console.log(' -> result:', r1);

  // 2) Invalid token (tampered)
  const invalidToken = validToken + 'x';
  console.log('\n2) Attempting connect with invalid token...');
  const r2 = await attemptConnect(invalidToken);
  console.log(' -> result:', r2);

  // 3) Missing token
  console.log('\n3) Attempting connect with no token...');
  const r3 = await attemptConnect(null);
  console.log(' -> result:', r3);

  let failed = false;
  if (!r1.ok) { console.error('Valid token failed to connect'); failed = true; }
  if (r2.ok) { console.error('Invalid token unexpectedly connected'); failed = true; }
  if (r3.ok) { console.error('Missing token unexpectedly connected'); failed = true; }

  if (failed) {
    console.error('\nWebSocket auth test FAILED');
    process.exit(2);
  }

  console.log('\nWebSocket auth test PASSED');
  process.exit(0);
}

run().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
