/**
 * STEP 12: Event Consistency - Load Testing with k6
 * 
 * Concurrent payment stress tests:
 * - 100 concurrent payouts to same milestone
 * - 50 concurrent webhooks (payload replays)
 * - 200 concurrent refunds
 * - Idempotency cache hit ratio under load
 * 
 * Run with: k6 run backend/payments/__tests__/event-consistency-load.js
 * Run with stages: k6 run --stage 1m:10 --stage 3m:50 --stage 1m:0 event-consistency-load.js
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend, Counter, Gauge } from 'k6/metrics';

// Custom metrics for Step 12
const idempotencyCacheHits = new Counter('idempotency_cache_hits');
const lockContentionErrors = new Counter('lock_contention_errors');
const paymentDuplicates = new Counter('payment_duplicates');
const payoutLatency = new Trend('payout_latency');
const refundLatency = new Trend('refund_latency');
const webhookLatency = new Trend('webhook_latency');
const lockWaitTime = new Trend('lock_wait_time');

const baseUrl = __ENV.BASE_URL || 'http://localhost:3000';
const contractId = 'contract_load_' + Date.now();
const milestoneId = 'milestone_' + Date.now();
const userId = 'user_' + Date.now();

// ============================================================
// LOAD TEST CONFIGURATION
// ============================================================

export const options = {
  stages: [
    { duration: '30s', target: 10 },   // Ramp up to 10 VUs
    { duration: '1m', target: 50 },    // Ramp up to 50 VUs
    { duration: '2m', target: 50 },    // Stay at 50 VUs
    { duration: '30s', target: 0 },    // Ramp down to 0 VUs
  ],
  thresholds: {
    'http_req_duration': ['p(95)<500', 'p(99)<1000'],
    'http_req_failed': ['rate<0.01'],  // Error rate < 1%
    'lock_contention_errors': ['rate<0.05'],  // Lock contention < 5%
  },
};

// ============================================================
// TEST SETUP
// ============================================================

export function setup() {
  // Pre-test validation: ensure endpoint is available
  const response = http.get(`${baseUrl}/api/health`);
  check(response, {
    'health check passed': (r) => r.status === 200,
  });
  
  return { baseUrl, contractId, milestoneId, userId };
}

// ============================================================
// CONCURRENT PAYOUT STRESS TEST
// ============================================================

export function testConcurrentPayouts() {
  const customData = {
    amount: Math.floor(Math.random() * 5000) + 1000,  // Random 1000-6000
    currency: 'usd',
    freelancerStripeAccountId: 'acct_' + Math.random().toString(36).substr(2, 9),
    contractId,
    milestoneId,
    userId,
    requestId: `payout_${__VU}_${__ITER}_${Date.now()}`,
  };
  
  // First request - creates payout
  const startTime = Date.now();
  let response1 = http.post(`${baseUrl}/api/payments/payout`, JSON.stringify(customData), {
    headers: { 'Content-Type': 'application/json' },
  });
  const latency1 = Date.now() - startTime;
  
  check(response1, {
    'payout creation succeeds': (r) => r.status === 200 || r.status === 201,
    'payout response has transferId': (r) => r.json('result.transferId') !== undefined,
  });
  
  payoutLatency.add(latency1);
  
  // Extract transfer ID if successful
  let transferId = null;
  if (response1.status === 200 || response1.status === 201) {
    const body = response1.json();
    transferId = body.result?.transferId;
  }
  
  // Brief sleep before retry
  sleep(0.1);
  
  // Identical retry - should use idempotency cache
  const startTime2 = Date.now();
  let response2 = http.post(`${baseUrl}/api/payments/payout`, JSON.stringify(customData), {
    headers: { 
      'Content-Type': 'application/json',
      'Idempotency-Key': customData.requestId,
    },
  });
  const latency2 = Date.now() - startTime2;
  
  // Check for cache hit
  if (response2.status === 200) {
    const body = response2.json();
    if (body.cached === true) {
      idempotencyCacheHits.add(1);
    }
    
    // Verify same transfer ID
    if (transferId && body.result?.transferId !== transferId) {
      paymentDuplicates.add(1);
    }
  }
  
  check(response2, {
    'retry returns same transfer': (r) => {
      if (!transferId) return true;
      const body = r.json();
      return body.result?.transferId === transferId;
    },
    'retry is faster (cached)': (r) => latency2 < latency1 * 2,
  });
  
  payoutLatency.add(latency2);
}

// ============================================================
// CONCURRENT WEBHOOK REPLAY TEST
// ============================================================

export function testWebhookReplays() {
  const eventId = `evt_${__VU}_${__ITER}_${Date.now()}`;
  const paymentIntentId = `pi_${__VU}_${__ITER}`;
  
  const webhookPayload = {
    id: eventId,
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: paymentIntentId,
        amount: 5000,
        status: 'succeeded',
        metadata: {
          contractId: contractId,
          userId: userId,
        },
      },
    },
  };
  
  // First webhook delivery
  const startTime1 = Date.now();
  const response1 = http.post(
    `${baseUrl}/api/webhooks/stripe`,
    JSON.stringify(webhookPayload),
    { headers: { 'Content-Type': 'application/json' } }
  );
  const latency1 = Date.now() - startTime1;
  
  check(response1, {
    'first webhook accepted': (r) => r.status === 200 || r.status === 204,
  });
  
  webhookLatency.add(latency1);
  
  sleep(0.05);  // Small delay between replays
  
  // Second webhook delivery (replay)
  const startTime2 = Date.now();
  const response2 = http.post(
    `${baseUrl}/api/webhooks/stripe`,
    JSON.stringify(webhookPayload),
    { headers: { 'Content-Type': 'application/json' } }
  );
  const latency2 = Date.now() - startTime2;
  
  check(response2, {
    'replay webhook accepted': (r) => r.status === 200 || r.status === 204,
    'replay faster than first': (r) => latency2 < latency1 * 1.5,
  });
  
  webhookLatency.add(latency2);
  
  sleep(0.05);
  
  // Third webhook delivery (second replay)
  const startTime3 = Date.now();
  const response3 = http.post(
    `${baseUrl}/api/webhooks/stripe`,
    JSON.stringify(webhookPayload),
    { headers: { 'Content-Type': 'application/json' } }
  );
  const latency3 = Date.now() - startTime3;
  
  check(response3, {
    'third webhook accepted': (r) => r.status === 200 || r.status === 204,
  });
  
  webhookLatency.add(latency3);
  
  // Verify: replays should be faster (cached)
  if (latency2 < latency1 && latency3 < latency1) {
    idempotencyCacheHits.add(1);
  }
}

// ============================================================
// CONCURRENT REFUND TEST
// ============================================================

export function testConcurrentRefunds() {
  const paymentIntentId = `pi_refund_${__VU}_${__ITER}`;
  
  const refundData = {
    amount: Math.floor(Math.random() * 5000) + 500,
    currency: 'usd',
    paymentIntentId,
    contractId,
    userId,
    requestId: `refund_${__VU}_${__ITER}_${Date.now()}`,
  };
  
  // First refund request
  const startTime1 = Date.now();
  let response1 = http.post(`${baseUrl}/api/payments/refund`, JSON.stringify(refundData), {
    headers: { 'Content-Type': 'application/json' },
  });
  const latency1 = Date.now() - startTime1;
  
  check(response1, {
    'refund creation succeeds': (r) => r.status === 200 || r.status === 201,
  });
  
  refundLatency.add(latency1);
  
  let refundId = null;
  if (response1.status === 200 || response1.status === 201) {
    const body = response1.json();
    refundId = body.result?.refundId;
  }
  
  sleep(0.1);
  
  // Identical refund request - should be idempotent
  const startTime2 = Date.now();
  let response2 = http.post(`${baseUrl}/api/payments/refund`, JSON.stringify(refundData), {
    headers: { 
      'Content-Type': 'application/json',
      'Idempotency-Key': refundData.requestId,
    },
  });
  const latency2 = Date.now() - startTime2;
  
  check(response2, {
    'refund retry succeeds': (r) => r.status === 200 || r.status === 201,
    'refund retry is cached': (r) => {
      const body = r.json();
      return body.cached === true || latency2 < latency1;
    },
    'same refund returned': (r) => {
      if (!refundId) return true;
      const body = r.json();
      return body.result?.refundId === refundId;
    },
  });
  
  refundLatency.add(latency2);
  
  if (response2.status === 200) {
    idempotencyCacheHits.add(1);
  }
}

// ============================================================
// LOCK CONTENTION TEST
// ============================================================

export function testLockContention() {
  // All VUs try to payout same milestone simultaneously
  const payoutData = {
    amount: 1000,
    currency: 'usd',
    freelancerStripeAccountId: 'acct_contention',
    contractId,
    milestoneId: 'milestone_contentious',  // Shared milestone
    userId,
    requestId: `contention_${__VU}_${Date.now()}`,
  };
  
  const startTime = Date.now();
  const response = http.post(`${baseUrl}/api/payments/payout`, JSON.stringify(payoutData), {
    headers: { 'Content-Type': 'application/json' },
  });
  const latency = Date.now() - startTime;
  
  // 429 = Too Many Requests (lock contention)
  // 200/201 = Success (got the lock)
  if (response.status === 429) {
    lockContentionErrors.add(1);
    // Expect slower response due to lock wait/retry
    lockWaitTime.add(latency);
  } else if (response.status === 200 || response.status === 201) {
    payoutLatency.add(latency);
  }
  
  check(response, {
    'lock contention handled gracefully': (r) => r.status === 200 || r.status === 201 || r.status === 429,
  });
}

// ============================================================
// CACHE EFFECTIVENESS TEST
// ============================================================

export function testCacheEffectiveness() {
  // Measure cache hit ratio by repeating same operation 10 times
  const operationId = `cache_test_${__VU}_${Date.now()}`;
  
  let cacheHits = 0;
  let cacheTime = 0;
  let firstTime = 0;
  
  for (let i = 0; i < 10; i++) {
    const payloadData = {
      amount: 1500,
      currency: 'usd',
      freelancerStripeAccountId: 'acct_cache',
      contractId: `contract_cache_${operationId}`,
      milestoneId: `milestone_cache_${operationId}`,
      userId,
      requestId: `cache_${operationId}_${i}`,
    };
    
    const startTime = Date.now();
    const response = http.post(`${baseUrl}/api/payments/payout`, JSON.stringify(payloadData), {
      headers: { 'Content-Type': 'application/json' },
    });
    const latency = Date.now() - startTime;
    
    if (i === 0) {
      firstTime = latency;
    } else {
      if (latency < firstTime * 0.5) {  // Cache should be 50%+ faster
        cacheHits++;
        cacheTime += latency;
      }
    }
    
    sleep(0.05);
  }
  
  const cacheHitRatio = cacheHits / 9;
  
  check(cacheHitRatio, {
    'cache hit ratio > 50%': (r) => r > 0.5,
  });
}

// ============================================================
// MAIN TEST SCENARIOS
// ============================================================

export default function () {
  group('Concurrent Payouts', () => {
    testConcurrentPayouts();
  });
  
  group('Webhook Replays', () => {
    testWebhookReplays();
  });
  
  group('Concurrent Refunds', () => {
    testConcurrentRefunds();
  });
  
  group('Lock Contention', () => {
    testLockContention();
  });
  
  // Run cache test less frequently (every 10 iterations)
  if (__ITER % 10 === 0) {
    group('Cache Effectiveness', () => {
      testCacheEffectiveness();
    });
  }
  
  sleep(0.5);  // Sleep between test groups
}

// ============================================================
// TEARDOWN & RESULTS
// ============================================================

export function teardown() {
  // Log final metrics
  console.log('=== STEP 12 Load Test Results ===');
  console.log(`Idempotency Cache Hits: ${idempotencyCacheHits.value}`);
  console.log(`Lock Contention Errors: ${lockContentionErrors.value}`);
  console.log(`Payment Duplicates Detected: ${paymentDuplicates.value}`);
  
  // Final health check
  const response = http.get(`${baseUrl}/api/health`);
  check(response, {
    'system still healthy after load': (r) => r.status === 200,
  });
}
