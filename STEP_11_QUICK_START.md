# Step 11 — Load Testing Quick Start

## 5-Minute Setup

### 1. Install Load Testing Tools

```bash
# Install k6
# macOS: brew install k6
# Windows: [Download MSI](https://dl.k6.io/msi/k6-latest-amd64.msi)
# Linux: sudo apt-get install k6

# Install Artillery via npm
npm install --save-dev artillery
```

### 2. Install Cross-env (for npm scripts)

```bash
npm install
# This installs all dependencies including artillery and cross-env
```

### 3. Start Backend

```bash
npm start
# Backend runs on http://localhost:5000
```

### 4. Run Load Test

```bash
# Option A: Run all tests
npm run load-test

# Option B: Run k6 only
npm run load-test:k6

# Option C: Run Artillery only
npm run load-test:artillery

# Option D: Run stress test (5000 users)
npm run load-test:stress

# Option E: Run spike test (sudden load spike)
npm run load-test:spike
```

---

## 📊 What Happens

During the test:

1. **Ramp-up** (3 min): Users gradually increase to 1000
2. **Sustained Load** (5 min): Steady 1000 concurrent users
3. **Ramp-down** (2 min): Users gradually decrease to 0
4. **Results** Generated in `load-test-results/` directory

**Total duration**: ~10 minutes per test

---

## ✅ Expected Results

### Success Criteria

```
✅ P95 Response Time < 500ms
✅ P99 Response Time < 1000ms  
✅ Error Rate < 10%
✅ Auth Response < 400ms
✅ Payment Response < 1000ms
```

### Expected Rate Limiting

Some 429 (Too Many Requests) responses are **normal** and validate rate limiting:

- Payment: 5-10% should see 429
- Auth: 2-5% should see 429
- API: <2% should see 429

---

## 🔍 Reviewing Results

### k6 Results

```
Check the console output for:
- http_req_duration metrics
- Success/failure counts
- Threshold pass/fail status
```

### Artillery Results

```
Check artillery output for:
- Scenarios completed
- Response times by endpoint
- Error rates
- Throughput (req/s)
```

---

## 📁 Generated Files

After running tests:

```
load-test-results/
├── k6-results-TIMESTAMP.json      # Detailed k6 metrics
├── artillery-results-TIMESTAMP.json # Detailed Artillery metrics
└── summary.json                    # Summary of all metrics
```

---

## 🚨 Common Issues

| Issue | Solution |
|-------|----------|
| "Backend not responding" | Run `npm start` in another terminal |
| "k6 command not found" | Install k6: `brew install k6` |
| "Artillery not found" | Run `npm install --save-dev artillery` |
| "High error rate" | Check backend logs for errors |
| "Timeout errors" | Increase backend resources or use smaller load |

---

## 🎯 Next Steps

After successful test:

1. ✅ Review metrics against success criteria
2. ✅ Compare with baseline (first run results)
3. ✅ Identify bottlenecks if any
4. ✅ Deploy to staging and retest
5. ✅ Set up production monitoring

---

**Status**: ✅ Load testing ready to run
**Updated**: package.json with npm scripts
**Files**: k6-test.js, artillery-config.yml, artillery-processor.js
