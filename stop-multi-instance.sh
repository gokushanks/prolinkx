#!/bin/bash
# Stop multi-instance setup
# Usage: ./stop-multi-instance.sh

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m'

echo -e "${BLUE}=== Stopping ProlinkX Multi-Instance ===${NC}"

# Kill instances from PIDs
if [ -d "pids" ]; then
  for pid_file in pids/*; do
    if [ -f "$pid_file" ]; then
      PID=$(cat "$pid_file")
      INSTANCE=$(basename "$pid_file" .pid)
      if kill $PID 2>/dev/null; then
        echo -e "${GREEN}✓ Killed $INSTANCE (PID: $PID)${NC}"
      else
        echo -e "${RED}✗ Could not kill $INSTANCE (PID: $PID) - may already be stopped${NC}"
      fi
      rm "$pid_file"
    fi
  done
fi

# Optional: Kill Redis (comment out if you want to keep Redis running)
# if redis-cli ping > /dev/null 2>&1; then
#   redis-cli shutdown
#   echo -e "${GREEN}✓ Redis stopped${NC}"
# fi

echo -e "${GREEN}=== All instances stopped ===${NC}"
