const http = require('http');

function request(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        resolve({ statusCode: res.statusCode, headers: res.headers, body: text });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  const host = process.env.TEST_HOST || 'localhost';
  const port = process.env.TEST_PORT || 5000;
  const path = '/health';

  const allowedOrigin = process.env.TEST_ALLOWED_ORIGIN || 'http://example.com';
  const disallowedOrigin = process.env.TEST_DISALLOWED_ORIGIN || 'http://evil.com';

  let failed = false;

  console.log('Testing CORS against', `http://${host}:${port}${path}`);

  // Preflight (OPTIONS) for allowed origin
  const optAllowed = {
    hostname: host,
    port,
    path,
    method: 'OPTIONS',
    headers: {
      Origin: allowedOrigin,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,content-type'
    }
  };

  const resOptAllowed = await request(optAllowed);
  console.log('[OPTIONS allowed] status', resOptAllowed.statusCode);
  if (String(resOptAllowed.headers['access-control-allow-origin']) !== allowedOrigin) {
    console.error('FAIL: allowed origin preflight did not include Access-Control-Allow-Origin');
    failed = true;
  } else {
    console.log('PASS: allowed origin preflight allowed');
  }

  // Simple GET allowed
  const getAllowed = {
    hostname: host,
    port,
    path,
    method: 'GET',
    headers: { Origin: allowedOrigin }
  };
  const resGetAllowed = await request(getAllowed);
  if (String(resGetAllowed.headers['access-control-allow-origin']) !== allowedOrigin) {
    console.error('FAIL: allowed origin GET did not include Access-Control-Allow-Origin');
    failed = true;
  } else {
    console.log('PASS: allowed origin GET allowed');
  }

  // Preflight for disallowed origin
  const optDisallowed = Object.assign({}, optAllowed, { headers: Object.assign({}, optAllowed.headers, { Origin: disallowedOrigin }) });
  const resOptDisallowed = await request(optDisallowed);
  if (resOptDisallowed.headers['access-control-allow-origin']) {
    console.error('FAIL: disallowed origin preflight unexpectedly had Access-Control-Allow-Origin');
    failed = true;
  } else {
    console.log('PASS: disallowed origin preflight rejected (no CORS header)');
  }

  // Simple GET disallowed
  const getDisallowed = Object.assign({}, getAllowed, { headers: { Origin: disallowedOrigin } });
  const resGetDisallowed = await request(getDisallowed);
  if (resGetDisallowed.headers['access-control-allow-origin']) {
    console.error('FAIL: disallowed origin GET unexpectedly had Access-Control-Allow-Origin');
    failed = true;
  } else {
    console.log('PASS: disallowed origin GET had no CORS header');
  }

  if (failed) {
    console.error('\nCORS test FAILED');
    process.exit(2);
  } else {
    console.log('\nCORS test PASSED');
    process.exit(0);
  }
}

run().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
