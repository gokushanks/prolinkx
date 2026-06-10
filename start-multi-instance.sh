#!/bin/bash
# Multi-instance startup script for Phase 10: Scalability testing
# Usage: ./start-multi-instance.sh [number of instances]

set -e

INSTANCES=${1:-3}
BASE_PORT=3001
REDIS_PORT=6379

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${BLUE}=== ProlinkX Multi-Instance Startup ===${NC}"
echo "Starting $INSTANCES app instances on ports $BASE_PORT-$((BASE_PORT + INSTANCES - 1))"
echo "Redis on port $REDIS_PORT"
echo ""

# Check if Redis is running
if ! redis-cli ping > /dev/null 2>&1; then
  echo -e "${BLUE}Starting Redis...${NC}"
  redis-server --port $REDIS_PORT --daemonize yes --logfile redis.log
  sleep 2
fi

# Create .env file if not exists
if [ ! -f .env ]; then
  echo -e "${BLUE}Creating .env file...${NC}"
  cat > .env << EOF
JWT_SECRET=test_jwt_secret_$(date +%s)
DATABASE_URL=sqlite3://./db.sqlite3
RPC_URL=http://localhost:8545
PRIVATE_KEY=0x0000000000000000000000000000000000000000000000000000000000000000
STRIPE_SECRET_KEY=sk_test_dummy
STRIPE_WEBHOOK_SECRET=whsec_test_dummy
REDIS_URL=redis://localhost:$REDIS_PORT
NODE_ENV=production
EOF
fi

source .env

# Function to start an app instance
start_instance() {
  local INSTANCE_NUM=$1
  local PORT=$((BASE_PORT + INSTANCE_NUM - 1))
  local INSTANCE_ID="app-$INSTANCE_NUM"
  local LOG_FILE="app-$INSTANCE_NUM.log"
  
  echo -e "${BLUE}Starting App Instance $INSTANCE_NUM on port $PORT (PID log: pids/$INSTANCE_ID.pid)${NC}"
  
  mkdir -p pids
  INSTANCE_ID="$INSTANCE_ID" PORT=$PORT npm start > "$LOG_FILE" 2>&1 &
  
  local PID=$!
  echo $PID > "pids/$INSTANCE_ID.pid"
  
  echo -e "${GREEN}✓ App-$INSTANCE_NUM started (PID: $PID)${NC}"
  
  # Wait for health check
  sleep 3
  if curl -s http://localhost:$PORT/health > /dev/null; then
    echo -e "${GREEN}✓ Health check passed for App-$INSTANCE_NUM${NC}"
  else
    echo -e "${RED}✗ Health check failed for App-$INSTANCE_NUM${NC}"
  fi
}

# Start all instances
for i in $(seq 1 $INSTANCES); do
  start_instance $i
  sleep 1
done

echo ""
echo -e "${GREEN}=== All instances started! ===${NC}"
echo ""
echo "Load Balancer Configuration for Nginx:"
echo "  upstream prolinkx_backend {"
for i in $(seq 1 $INSTANCES); do
  PORT=$((BASE_PORT + i - 1))
  echo "    server localhost:$PORT;"
done
echo "  }"
echo ""
echo "Endpoints:"
echo "  - Direct API (no load balancer): http://localhost:$BASE_PORT/health"
for i in $(seq 1 $INSTANCES); do
  PORT=$((BASE_PORT + i - 1))
  echo "  - App-$i direct: http://localhost:$PORT/health"
done
echo ""
echo "To test with load balancer (requires Nginx running on port 80):"
echo "  curl http://localhost/health"
echo ""
echo "To stop all instances:"
echo "  ./stop-multi-instance.sh"
echo ""
echo "Logs:"
for i in $(seq 1 $INSTANCES); do
  echo "  - tail -f app-$i.log"
done
echo ""
