#!/bin/bash
# Load Test Runner Script
# Orchestrates both k6 and Artillery load tests with result collection

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
BASE_URL="${BASE_URL:-http://localhost:5000}"
TEST_DURATION="${TEST_DURATION:-10m}"
K6_VUS="${K6_VUS:-1000}"
RESULTS_DIR="./load-test-results"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

echo -e "${BLUE}=====================================
  ProlinkX Load Testing Suite
  ======================================${NC}\n"

# Check if backend is running
echo -e "${YELLOW}🔍 Checking backend health at ${BASE_URL}...${NC}"
if ! curl -s "${BASE_URL}/health" > /dev/null 2>&1; then
  echo -e "${RED}❌ Backend not responding at ${BASE_URL}${NC}"
  echo -e "${YELLOW}   Make sure backend is running: npm start${NC}"
  exit 1
fi
echo -e "${GREEN}✅ Backend is healthy${NC}\n"

# Create results directory
mkdir -p "${RESULTS_DIR}"

# Function to run k6 test
run_k6_test() {
  echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Running k6 Load Test
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n"

  local k6_results="${RESULTS_DIR}/k6-results-${TIMESTAMP}.json"
  
  if ! command -v k6 &> /dev/null; then
    echo -e "${RED}❌ k6 is not installed${NC}"
    echo -e "${YELLOW}   Install: npm install -g k6${NC}"
    return 1
  fi

  echo -e "${YELLOW}📊 Running k6 test...${NC}"
  echo -e "   Simulating: ${K6_VUS} concurrent users"
  echo -e "   Duration: ${TEST_DURATION}"
  echo -e "   Target: ${BASE_URL}\n"

  # Run k6 test
  BASE_URL="${BASE_URL}" k6 run \
    --vus "${K6_VUS}" \
    --duration "${TEST_DURATION}" \
    --summary-export="${k6_results}" \
    backend/load-tests/k6-test.js || {
    echo -e "${RED}❌ k6 test failed${NC}"
    return 1
  }

  echo -e "\n${GREEN}✅ k6 test completed${NC}"
  echo -e "${BLUE}   Results saved: ${k6_results}${NC}\n"
  return 0
}

# Function to run Artillery test
run_artillery_test() {
  echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Running Artillery Load Test
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n"

  local artillery_results="${RESULTS_DIR}/artillery-results-${TIMESTAMP}.json"
  
  if ! npm list artillery > /dev/null 2>&1; then
    echo -e "${RED}❌ Artillery is not installed${NC}"
    echo -e "${YELLOW}   Install: npm install --save-dev artillery${NC}"
    return 1
  fi

  echo -e "${YELLOW}📊 Running Artillery test...${NC}"
  echo -e "   Simulating: ~1000 concurrent users"
  echo -e "   Target: ${BASE_URL}\n"

  # Run Artillery test
  BASE_URL="${BASE_URL}" npx artillery run \
    --output "${artillery_results}" \
    backend/load-tests/artillery-config.yml || {
    echo -e "${RED}❌ Artillery test failed${NC}"
    return 1
  }

  echo -e "\n${GREEN}✅ Artillery test completed${NC}"
  echo -e "${BLUE}   Results saved: ${artillery_results}${NC}\n"
  return 0
}

# Function to generate comparison report
generate_report() {
  local report="${RESULTS_DIR}/load-test-report-${TIMESTAMP}.html"
  
  cat > "${report}" << 'EOF'
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>ProlinkX Load Test Report</title>
    <style>
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            line-height: 1.6;
            color: #333;
            max-width: 1200px;
            margin: 0 auto;
            padding: 20px;
            background: #f5f5f5;
        }
        .header {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 30px;
            border-radius: 8px;
            margin-bottom: 30px;
        }
        .header h1 {
            margin: 0;
            font-size: 2em;
        }
        .header p {
            margin: 5px 0 0 0;
            opacity: 0.9;
        }
        .metrics {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        .metric-card {
            background: white;
            padding: 20px;
            border-radius: 8px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
            border-left: 4px solid #667eea;
        }
        .metric-card h3 {
            margin: 0 0 10px 0;
            color: #667eea;
        }
        .metric-value {
            font-size: 2em;
            font-weight: bold;
            color: #333;
        }
        .metric-unit {
            font-size: 0.8em;
            color: #666;
            margin-left: 5px;
        }
        .status-success {
            color: #28a745;
        }
        .status-warning {
            color: #ffc107;
        }
        .status-error {
            color: #dc3545;
        }
        .section {
            background: white;
            padding: 20px;
            border-radius: 8px;
            margin-bottom: 20px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
        }
        .section h2 {
            margin-top: 0;
            color: #667eea;
            border-bottom: 2px solid #667eea;
            padding-bottom: 10px;
        }
        table {
            width: 100%;
            border-collapse: collapse;
        }
        th, td {
            padding: 12px;
            text-align: left;
            border-bottom: 1px solid #ddd;
        }
        th {
            background: #f8f9fa;
            font-weight: 600;
            color: #333;
        }
        tr:hover {
            background: #f8f9fa;
        }
        .footer {
            text-align: center;
            color: #666;
            padding: 20px;
            font-size: 0.9em;
        }
    </style>
</head>
<body>
    <div class="header">
        <h1>📊 ProlinkX Load Test Report</h1>
        <p>Load testing results for 1000 concurrent users</p>
    </div>

    <div class="metrics">
        <div class="metric-card">
            <h3>Total Requests</h3>
            <div class="metric-value" id="total-requests">-</div>
        </div>
        <div class="metric-card">
            <h3>Success Rate</h3>
            <div class="metric-value" id="success-rate">-</div>
            <div class="metric-unit">%</div>
        </div>
        <div class="metric-card">
            <h3>Error Rate</h3>
            <div class="metric-value" id="error-rate">-</div>
            <div class="metric-unit">%</div>
        </div>
        <div class="metric-card">
            <h3>P95 Response Time</h3>
            <div class="metric-value" id="p95-latency">-</div>
            <div class="metric-unit">ms</div>
        </div>
        <div class="metric-card">
            <h3>P99 Response Time</h3>
            <div class="metric-value" id="p99-latency">-</div>
            <div class="metric-unit">ms</div>
        </div>
        <div class="metric-card">
            <h3>Throughput</h3>
            <div class="metric-value" id="throughput">-</div>
            <div class="metric-unit">req/s</div>
        </div>
    </div>

    <div class="section">
        <h2>📈 Key Findings</h2>
        <ul id="findings">
            <li>Report generated from load test results</li>
            <li>Check k6 and Artillery results files for detailed metrics</li>
        </ul>
    </div>

    <div class="section">
        <h2>🔍 Endpoint Performance</h2>
        <table>
            <thead>
                <tr>
                    <th>Endpoint</th>
                    <th>Avg Response (ms)</th>
                    <th>P95 (ms)</th>
                    <th>P99 (ms)</th>
                    <th>Status</th>
                </tr>
            </thead>
            <tbody id="endpoint-table">
                <tr>
                    <td colspan="5" style="text-align: center; color: #999;">
                        Load test results will populate this table
                    </td>
                </tr>
            </tbody>
        </table>
    </div>

    <div class="section">
        <h2>⚙️ Test Configuration</h2>
        <table>
            <tr><th>Parameter</th><th>Value</th></tr>
            <tr><td>Concurrent Users</td><td id="config-users">~1000</td></tr>
            <tr><td>Target URL</td><td id="config-url">http://localhost:5000</td></tr>
            <tr><td>Test Duration</td><td>~10 minutes</td></tr>
            <tr><td>Ramp-up Strategy</td><td>Gradual (30s → 1000 users)</td></tr>
        </table>
    </div>

    <div class="footer">
        <p>Generated: <span id="report-time">-</span></p>
        <p>For detailed results, see k6-results and artillery-results JSON files</p>
    </div>

    <script>
        function initializeReport() {
            document.getElementById('report-time').textContent = new Date().toLocaleString();
            document.getElementById('config-url').textContent = window.location.origin;
        }
        initializeReport();
    </script>
</body>
</html>
EOF

  echo -e "${GREEN}✅ Report generated: ${report}${NC}\n"
}

# Parse command line arguments
TEST_TYPE="${1:-both}"

case "${TEST_TYPE}" in
  k6)
    run_k6_test
    ;;
  artillery)
    run_artillery_test
    ;;
  both)
    run_k6_test
    run_artillery_test
    ;;
  *)
    echo -e "${RED}Invalid test type: ${TEST_TYPE}${NC}"
    echo "Usage: ./load-test-runner.sh [k6|artillery|both]"
    exit 1
    ;;
esac

# Generate summary report
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Test Summary
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n"

generate_report

echo -e "${GREEN}✅ All load tests completed!${NC}"
echo -e "${BLUE}📁 Results directory: ${RESULTS_DIR}/${NC}\n"
