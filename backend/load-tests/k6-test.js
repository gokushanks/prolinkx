/**
 * k6 Load Test Script for ProlinkX Backend
 * 
 * Simulates 1000 concurrent users with realistic scenarios
 * Measures: response time, error rate, throughput
 * 
 * Run: k6 run backend/load-tests/k6-test.js
 * With options: k6 run -u 1000 -d 30s backend/load-tests/k6-test.js
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Counter, Trend, Rate, Gauge } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');
const apiDuration = new Trend('api_duration');
const authDuration = new Trend('auth_duration');
const paymentDuration = new Trend('payment_duration');
const webSocketConnections = new Gauge('websocket_connections');
const successfulRequests = new Counter('successful_requests');
const failedRequests = new Counter('failed_requests');

// Test configuration
export const options = {
  // Ramp up to 1000 users over 1 minute, hold for 10 minutes, ramp down over 1 minute
  stages: [
    { duration: '30s', target: 100 },    // Ramp up to 100 users
    { duration: '1m', target: 500 },     // Ramp up to 500 users
    { duration: '1m', target: 1000 },    // Ramp up to 1000 users
    { duration: '5m', target: 1000 },    // Hold at 1000 users
    { duration: '1m', target: 500 },     // Ramp down to 500 users
    { duration: '1m', target: 100 },     // Ramp down to 100 users
    { duration: '30s', target: 0 },      // Ramp down to 0 users
  ],

  // Thresholds
  thresholds: {
    'http_req_duration': ['p(95)<500', 'p(99)<1000'],  // 95th percentile < 500ms, 99th < 1s
    'http_req_failed': ['rate<0.1'],                    // Error rate < 10%
    'errors': ['rate<0.1'],                             // Custom error rate < 10%
    'api_duration': ['p(95)<500'],                      // API response < 500ms (p95)
    'auth_duration': ['p(95)<400'],                     // Auth response < 400ms (p95)
    'payment_duration': ['p(95)<1000'],                 // Payment response < 1s (p95)
  },

  // VU settings
  vus: 1000,
  duration: '10m',
  
  // Graceful shutdown
  gracefulRampDown: '30s',
};

// Sample tokens for authenticated requests
const tokens = [];

export default function () {
  const baseUrl = __ENV.BASE_URL || 'http://localhost:5000';

  group('Health & Readiness Checks', () => {
    let response = http.get(`${baseUrl}/health`);
    check(response, {
      'health status is 200': (r) => r.status === 200,
      'health response time < 50ms': (r) => r.timings.duration < 50,
    });

    response = http.get(`${baseUrl}/ready`);
    check(response, {
      'ready status is 200': (r) => r.status === 200,
    });
  });

  group('Authentication', () => {
    // Login attempt
    let response = http.post(`${baseUrl}/api/login`, JSON.stringify({
      email: `user${Math.random()}@example.com`,
      password: 'password123',
    }), {
      headers: { 'Content-Type': 'application/json' },
    });

    authDuration.add(response.timings.duration);
    
    let isSuccess = check(response, {
      'login status is 200 or 401': (r) => r.status === 200 || r.status === 401,
      'login response time < 400ms': (r) => r.timings.duration < 400,
    });

    if (isSuccess) {
      successfulRequests.add(1);
    } else {
      failedRequests.add(1);
      errorRate.add(1);
    }

    // Store token if login succeeded
    if (response.status === 200) {
      const token = response.json('token');
      if (token) {
        tokens.push(token);
      }
    }

    sleep(1);
  });

  group('General API Endpoints', () => {
    const token = tokens[Math.floor(Math.random() * tokens.length)] || null;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    // Get contracts
    let response = http.get(`${baseUrl}/api/contracts`, { headers });
    apiDuration.add(response.timings.duration);

    let isSuccess = check(response, {
      'GET contracts status is 200': (r) => r.status === 200,
      'GET contracts response time < 500ms': (r) => r.timings.duration < 500,
    });

    if (isSuccess) {
      successfulRequests.add(1);
    } else {
      failedRequests.add(1);
      errorRate.add(1);
    }

    sleep(0.5);

    // Get messages
    response = http.get(`${baseUrl}/api/messages`, { headers });
    apiDuration.add(response.timings.duration);

    check(response, {
      'GET messages status is 200': (r) => r.status === 200,
    });

    sleep(0.5);

    // Get profiles
    response = http.get(`${baseUrl}/api/profiles`, { headers });
    apiDuration.add(response.timings.duration);

    check(response, {
      'GET profiles status is 200': (r) => r.status === 200,
    });

    sleep(0.5);
  });

  group('Payment Endpoints', () => {
    const token = tokens[Math.floor(Math.random() * tokens.length)] || null;
    
    if (token) {
      let response = http.post(`${baseUrl}/api/payments/create-intent`, 
        JSON.stringify({
          amount: 10000,
          contractId: `contract-${Math.random().toString(36).substr(2, 9)}`,
        }), 
        {
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        }
      );

      paymentDuration.add(response.timings.duration);

      let isSuccess = check(response, {
        'create payment intent status is 200 or 201 or 429': (r) => 
          r.status === 200 || r.status === 201 || r.status === 429,
        'payment response time < 1000ms': (r) => r.timings.duration < 1000,
      });

      if (isSuccess) {
        successfulRequests.add(1);
      } else {
        failedRequests.add(1);
        errorRate.add(1);
      }
    }

    sleep(1);
  });

  group('Concurrent Load', () => {
    // Simulate multiple simultaneous requests
    const requests = {
      'contracts': http.batch([
        ['GET', `${__ENV.BASE_URL || 'http://localhost:5000'}/api/contracts`],
        ['GET', `${__ENV.BASE_URL || 'http://localhost:5000'}/api/messages`],
        ['GET', `${__ENV.BASE_URL || 'http://localhost:5000'}/api/profiles`],
      ]),
    };

    requests.contracts.forEach((response) => {
      check(response, {
        'batch request status is 200': (r) => r.status === 200,
      });
    });

    sleep(2);
  });
}

export function handleSummary(data) {
  console.log('=== Load Test Summary ===');
  console.log(`Passed Thresholds: ${JSON.stringify(data.thresholds, null, 2)}`);
  
  return {
    'summary.json': JSON.stringify(data),
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
  };
}

function textSummary(data, options = {}) {
  const indent = options.indent || '  ';
  let summary = '\n=== LOAD TEST RESULTS ===\n\n';

  if (data.metrics) {
    summary += 'Response Times:\n';
    Object.entries(data.metrics).forEach(([name, metric]) => {
      if (name.includes('duration')) {
        summary += `${indent}${name}: ${JSON.stringify(metric.values, null, 2)}\n`;
      }
    });

    summary += '\nError Metrics:\n';
    Object.entries(data.metrics).forEach(([name, metric]) => {
      if (name.includes('error') || name.includes('failed')) {
        summary += `${indent}${name}: ${JSON.stringify(metric.values, null, 2)}\n`;
      }
    });
  }

  return summary;
}
