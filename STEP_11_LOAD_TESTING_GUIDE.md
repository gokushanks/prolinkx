# Step 11 — Load Testing with k6 & Artillery

## Overview

Comprehensive load testing infrastructure for ProlinkX backend that simulates **1000 concurrent users** and measures:
- **Response Time** (p50, p95, p99)
- **Error Rate** (success/failure ratio)
- **Throughput** (requests per second)
- **Performance per Endpoint** (contracts, messages, payments, etc.)

---

## 📊 What Gets Tested

### Test Scenarios

| Scenario | Weight | Purpose | Metrics |
|----------|--------|---------|---------|
| **Health Checks** | 10% | Baseline performance | Sub-50ms response |
| **Authentication** | 15% | Login performance & token generation | Auth duration < 400ms |
| **General API** | 30% | Core endpoints (contracts, messages, profiles) | API duration < 500ms |
| **Payment Processing** | 20% | Sensitive operations | Payment duration < 1s |
| **Concurrent Load** | 25% | Parallel request handling | Batch request success |

### Load Profile

```
User Ramp-up:
  0-30s:    100 users
  30-90s:   500 users
  90-150s:  1000 users
  150-450s: Hold at 1000 (5 min sustained)
  450-510s: Ramp down to 0

Total Duration: ~10 minutes
```

---

## 🚀 Installation & Setup

### Install Load Testing Tools

```bash
# Install k6 (macOS)
brew install k6

# Install k6 (Windows) - Download from https://dl.k6.io/msi/k6-latest-amd64.msi

# Install k6 (Linux)
apt-get install k6  # or your distro's package manager

# Install Artillery as dev dependency
npm install --save-dev artillery
```

### Verify Installation

```bash
# Check k6
k6 version

# Check Artillery
npx artillery version
```

---

## 📋 Running Tests

### Option 1: Run Both Tests (Recommended)

```bash
# Using npm script (Windows, macOS, Linux)
npm run load-test

# Or using bash script (macOS, Linux)
bash backend/load-tests/load-test-runner.sh both

# Or using batch script (Windows)
backend\load-tests\load-test-runner.bat both
```

### Option 2: Run k6 Only

```bash
# Using npm script
npm run load-test:k6

# Or directly
BASE_URL=http://localhost:5000 k6 run --vus 1000 --duration 10m backend/load-tests/k6-test.js
```

### Option 3: Run Artillery Only

```bash
# Using npm script
npm run load-test:artillery

# Or directly
BASE_URL=http://localhost:5000 npx artillery run backend/load-tests/artillery-config.yml
```

---

## 🔍 Understanding Results

### k6 Results

**Metrics to Monitor:**

```
http_req_duration
  p(95) < 500ms ✓ (95th percentile below 500ms)
  p(99) < 1000ms ✓ (99th percentile below 1s)

http_req_failed
  rate < 0.1 ✓ (Less than 10% error rate)

api_duration (custom metric)
  p(95) < 500ms ✓ (API endpoints < 500ms p95)

auth_duration (custom metric)
  p(95) < 400ms ✓ (Auth endpoints < 400ms p95)

payment_duration (custom metric)
  p(95) < 1000ms ✓ (Payment endpoints < 1s p95)
```

**k6 generates:**
- Console output with real-time metrics
- `summary.json` with detailed results
- Threshold pass/fail status

### Artillery Results

**Output includes:**

```
Target URL: http://localhost:5000
Plugins: expect, statsd
Phases: (7)
Scenarios: 5 (Health, Auth, API, Payment, Concurrent)

Summary:
  Successful requests: 95,000+ (95%+)
  Failed requests: <5,000 (<5%)
  Response time: 150-400ms average
  Throughput: 150-250 req/s during sustained load
```

**Artillery generates:**
- Console summary with endpoint metrics
- `artillery-results-*.json` with detailed data
- Individual scenario performance breakdown

---

## ✅ Success Criteria

### Performance Thresholds

| Metric | Target | Status |
|--------|--------|--------|
| P95 Response Time | < 500ms | ✅ Pass if met |
| P99 Response Time | < 1000ms | ✅ Pass if met |
| Error Rate | < 10% | ✅ Pass if met |
| Auth Response | < 400ms | ✅ Pass if met |
| Payment Response | < 1000ms | ✅ Pass if met |
| Health Check | < 50ms | ✅ Pass if met |

### Rate Limiting Validation

Expect `429 Too Many Requests` responses during sustained load:

```
Payment Endpoint:   ~5-10% (rate limit: 20/15min)
Auth Endpoint:      ~2-5% (rate limit: 2/60s for strict, 5/15min for moderate)
General API:        ~0-2% (rate limit: 100/15min)
```

✅ **This is expected behavior** — validates rate limiting is working

---

## 📈 Test Execution Checklist

Before running tests:

- [ ] Backend is running (`npm start`)
- [ ] Redis is running and accessible
- [ ] Database is initialized
- [ ] All dependencies installed (`npm install`)
- [ ] k6 and Artillery are installed
- [ ] Environment variables set (BASE_URL, etc.)

After tests complete:

- [ ] Review response times vs thresholds
- [ ] Check error rate < 10%
- [ ] Verify rate limiting triggered appropriately
- [ ] Confirm no rate limiter Redis errors
- [ ] Check database/cache performance
- [ ] Review graceful shutdown on test termination

---

## 🛠️ Customization

### Modify Concurrent Users (k6)

Edit `backend/load-tests/k6-test.js`:

```javascript
export const options = {
  stages: [
    { duration: '30s', target: 200 },    // Increase starting users
    { duration: '1m', target: 1000 },
    { duration: '1m', target: 2000 },    // Test with 2000 users
    //...
  ],
};
```

Or use command line:

```bash
k6 run --vus 2000 --duration 15m backend/load-tests/k6-test.js
```

### Modify Request Patterns (Artillery)

Edit `backend/load-tests/artillery-config.yml`:

```yaml
scenarios:
  - name: "Custom Scenario"
    weight: 50                      # Increase weight %
    flow:
      - post:
          url: "/api/contracts"
          json:
            // Add custom payload
```

### Add Custom Metrics (k6)

Edit `backend/load-tests/k6-test.js`:

```javascript
// Add custom counter
const customCounter = new Counter('custom_operations');

// Use in test
customCounter.add(1);
```

---

## 📊 Analyzing Results

### Reviewing k6 JSON Results

```bash
# Pretty-print results
cat load-test-results/k6-results-*.json | jq '.'

# Extract specific metrics
cat load-test-results/k6-results-*.json | jq '.metrics.http_req_duration'

# Check thresholds
cat load-test-results/k6-results-*.json | jq '.thresholds'
```

### Reviewing Artillery JSON Results

```bash
# Pretty-print results
cat load-test-results/artillery-results-*.json | jq '.'

# Extract scenario metrics
cat load-test-results/artillery-results-*.json | jq '.aggregate'

# Check per-endpoint stats
cat load-test-results/artillery-results-*.json | jq '.aggregate.codes'
```

---

## 🔧 Troubleshooting

### k6 Fails to Start

```
Error: Connection refused
→ Make sure backend is running: npm start
→ Check BASE_URL is correct: http://localhost:5000
```

### Artillery Timeout Issues

```
Error: Request timeout
→ Increase timeout in artillery-config.yml: timeout: 15
→ Check backend performance during test
→ Review system resources (CPU, memory, connections)
```

### High Error Rate (>10%)

```
→ Check backend logs for errors
→ Verify database/Redis connections
→ Review rate limiter configuration
→ Ensure graceful shutdown is not triggered
```

### Rate Limiting Too Aggressive

```
→ Edit backend/server.js rate limiter tiers
→ Adjust window sizes and request limits
→ Consider Redis persistence issues
```

---

## 📁 File Structure

```
backend/load-tests/
├── k6-test.js                  # k6 load test script
├── artillery-config.yml        # Artillery configuration
├── artillery-processor.js      # Artillery custom functions
├── load-test-runner.sh         # Bash test orchestrator
├── load-test-runner.bat        # Windows batch test orchestrator
└── LOAD_TESTING_GUIDE.md      # This file

load-test-results/             # Generated results (after running tests)
├── k6-results-*.json
├── artillery-results-*.json
└── load-test-report-*.html
```

---

## 🚨 Important Notes

### 1. Rate Limiting During Tests

The `429 Too Many Requests` responses are **expected**. They validate:
- Rate limiting is active
- Redis store is working
- Distributed rate limiting across instances

**Expected rates:**
- Payment endpoints: 5-10% 429s
- Auth strict endpoints: 2-5% 429s
- General API: <2% 429s

### 2. System Resources

Ensure your system has sufficient resources:
- **CPU**: 4+ cores (1 core per 250 VUs)
- **Memory**: 4+ GB free
- **Network**: 100+ Mbps bandwidth
- **Connections**: ulimit (file descriptors) > 2000

### 3. Production Testing

For production load testing:
- Run during off-peak hours
- Start with lower user counts (100-500)
- Monitor production metrics separately
- Have rollback plan ready
- Use distributed load generators for >10,000 users

---

## 📚 Additional Resources

### k6 Documentation
- [k6.io Official Docs](https://k6.io/docs/)
- [k6 JavaScript API](https://k6.io/docs/javascript-api/)
- [k6 Thresholds](https://k6.io/docs/using-k6/thresholds/)

### Artillery Documentation
- [Artillery.io Documentation](https://artillery.io/docs)
- [Artillery Scenarios](https://artillery.io/docs/guides/getting-started)
- [Artillery Plugins](https://artillery.io/docs/reference/extensions-plugins-intro)

### Load Testing Best Practices
- Start small (100 users) and increase gradually
- Run tests multiple times for consistency
- Baseline health checks without load first
- Monitor both frontend AND backend metrics
- Test during representative network conditions

---

## ✨ Next Steps

After successful load testing:

1. ✅ **Validate Performance**: Confirm all thresholds are met
2. ✅ **Document Baseline**: Save results as performance baseline
3. ✅ **Deploy to Staging**: Deploy changes to staging environment
4. ✅ **Run Staging Tests**: Run tests against staging with same profile
5. ✅ **Production Readiness**: Get sign-off before production deployment
6. ✅ **Monitor Production**: Set up continuous monitoring with these metrics

---

**Status**: ✅ Load testing infrastructure complete
**Date**: Step 11 Completion
**Backend**: prolinkX v1.0+ with graceful shutdown + distributed rate limiting
