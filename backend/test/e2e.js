const puppeteer = require('puppeteer');
const jwt = require('jsonwebtoken');
const fetch = global.fetch || require('node-fetch');

async function waitForServer(url, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(url);
      if (res && (res.status === 200 || res.ok)) return true;
    } catch (e) {
      // ignore
    }
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

(async () => {
  const SIGN_SECRET = process.env.JWT_SECRET || process.env.TEST_JWT_SECRET || 'secret';
  const token = jwt.sign({ id: 'producer_123', email: 'prod@example.com', role: 'producer', exp: Math.floor(Date.now() / 1000) + 60 * 60 }, SIGN_SECRET);

  // If server not running, require it in-process
  const healthy = await waitForServer('http://localhost:5000/health', 500);
  if (!healthy) {
    // start server in same process
    require('../server.js');
    const ok = await waitForServer('http://localhost:5000/health', 10000);
    if (!ok) {
      console.error('Server did not start in time');
      process.exit(3);
    }
  }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox','--disable-setuid-sandbox'] });
  const page = await browser.newPage();

  // Forward page console to node console for debugging
  page.on('console', msg => {
    try { console.log('PAGE:', msg.text()); } catch (e) {}
  });

  // Ensure localStorage is seeded before any page script runs
  await page.evaluateOnNewDocument((t) => {
    localStorage.setItem('prolinkx_token', t);
    localStorage.setItem('active_outcome', 'out_001');
    localStorage.setItem('active_outcome_status', 'DRAFT');
    localStorage.setItem('prolinkx_user_id', 'producer_123');
    // Inject socket.io client before other scripts run
    try {
      const s = document.createElement('script');
      s.src = (location.origin || '') + '/socket.io/socket.io.js';
      s.async = false;
      document.head.appendChild(s);
    } catch (e) {
      // ignore
    }
  }, token);

  // Navigate to producer dashboard
  await page.goto('http://localhost:5000/producer-dashboard.html', { waitUntil: 'networkidle2', timeout: 30000 });

  // Wait for data-action buttons to be present
  await page.waitForSelector('[data-action="run-feasibility"]', { timeout: 10000 });

  // Click the run-feasibility button (use DOM click to avoid headless visibility issues)
  await page.evaluate(() => {
    const btn = document.querySelector('[data-action="run-feasibility"]');
    if (btn) btn.click();
  });
  console.log('Clicked run-feasibility');

  // Wait for localStorage to update to FEASIBILITY_RUNNING via real socket broadcast.
  try {
    await page.waitForFunction(() => localStorage.getItem('active_outcome_status') === 'FEASIBILITY_RUNNING', { polling: 500, timeout: 10000 });
  } catch (e) {
    console.error('E2E FAILURE: did not receive socket-delivered status update in time');
    await browser.close();
    process.exit(2);
  }

  const status = await page.evaluate(() => localStorage.getItem('active_outcome_status'));
  console.log('Final status in localStorage:', status);

  if (status === 'FEASIBILITY_RUNNING') {
    console.log('E2E SUCCESS: status updated via backend and frontend listener');
    await browser.close();
    process.exit(0);
  } else {
    console.error('E2E FAILURE: unexpected status:', status);
    await browser.close();
    process.exit(2);
  }
})();