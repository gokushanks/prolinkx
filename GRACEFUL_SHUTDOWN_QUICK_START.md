# ⚡ Graceful Shutdown — Quick Start Guide

## 🎯 What Is It?

Graceful shutdown ensures your server stops cleanly without losing requests or data. When you send SIGTERM or SIGINT, the server:

1. ✋ Stops accepting NEW connections
2. ⏱️ Waits for existing requests to finish (30s max)
3. 🔌 Closes WebSocket connections
4. 📦 Closes Redis/cache
5. ✅ Exits cleanly

## 🚀 Quick Start

### Step 1: Start the Server

```bash
node backend/server.js
```

You'll see:
```
🚀 Server starting...
✅ Instance registered for scaling: instance-xxx
✅ Broadcast endpoint registered at /api/internal/broadcast-event
🔄 WebSocket scaling test ready
```

### Step 2: Test Graceful Shutdown (Stop with Ctrl+C)

While server is running, press **Ctrl+C**:

```bash
^C
⚠️  Received SIGINT signal, starting graceful shutdown...
✅ Server stopped accepting new connections
✅ WebSocket clients disconnected
✅ All active connections closed (234ms)
✅ Redis connection closed
✅ Cache service closed
🛑 Graceful shutdown complete
```

✅ **Success!** Server shut down cleanly.

### Step 3: Test During Active Requests

```bash
# Terminal 1: Start server
node backend/server.js

# Terminal 2: Make a slow request
curl http://localhost:5000/api/slow-operation

# Terminal 1: Press Ctrl+C while request is running
# Watch the shutdown wait for the request to complete
```

## 🧪 Test Scenarios

### Scenario A: Normal Shutdown
```bash
node backend/server.js
# Wait a few seconds
# Press Ctrl+C
# Should exit in 1-2 seconds
```

### Scenario B: With Active Requests
```bash
# Terminal 1
node backend/server.js

# Terminal 2
curl http://localhost:5000/api/heavy-operation

# Terminal 1 (before request finishes)
# Press Ctrl+C
# Should wait for request to complete (~30s max)
```

### Scenario C: Multiple Requests
```bash
# Terminal 1
node backend/server.js

# Terminal 2
for i in {1..10}; do
  curl http://localhost:5000/api/health &
done

# Terminal 1
# Press Ctrl+C
# Should wait for all requests to complete
```

## 📊 What Happens Behind the Scenes

### Connection Tracking
```javascript
// Every HTTP connection is tracked:
server.on('connection', (socket) => {
  activeConnections.add(socket);      // +1 when request arrives
  socket.on('close', () => {
    activeConnections.delete(socket); // -1 when request completes
  });
});
```

### Timeout Handling
```javascript
// After 30 seconds waiting:
setTimeout(() => {
  // Force close any remaining connections
  activeConnections.forEach(socket => socket.destroy());
}, 30000);

// After 90 seconds total:
setTimeout(() => {
  // Force exit the process
  process.exit(1);
}, 90000);
```

### Graceful WebSocket Closure
```javascript
// Disconnect all Socket.IO clients:
io.disconnectSockets();
// Clients can reconnect to other instances
```

## 💡 Key Features

| Feature | Benefit |
|---------|---------|
| **30s connection drain** | In-flight requests complete safely |
| **90s force timeout** | Process never hangs indefinitely |
| **Connection tracking** | Accurate count of active requests |
| **Redis cleanup** | No orphaned connections |
| **Error handling** | Continues shutdown despite failures |

## 🚨 Shutdown Timeout Reference

```
t=0s  → Signal received (SIGTERM/SIGINT/exception)
t=1s  → New connections stopped
t=5s  → Some requests still running
t=30s → Hard timeout for active connections
        (remaining connections force-closed)
t=90s → Process force exit if still running
```

## 🔄 Integration Examples

### With Load Balancer
```
Load Balancer detects instance shutting down
  ↓
Stops routing new requests
  ↓
Waits for in-flight requests (gracefully completed)
  ↓
Instance exits cleanly
  ↓
No dropped requests
```

### With Docker
```bash
# Dockerfile
FROM node:22
STOPSIGNAL SIGTERM
CMD ["node", "backend/server.js"]

# Usage
docker stop <container>  # Sends SIGTERM → graceful shutdown
```

### With Kubernetes
```yaml
spec:
  terminationGracePeriodSeconds: 120  # Allow 120s for shutdown
  containers:
  - name: prolinkx
    image: prolinkx:latest
    # Server receives SIGTERM and shuts down gracefully
```

### With PM2
```javascript
// ecosystem.config.js
{
  apps: [{
    script: 'backend/server.js',
    kill_timeout: 90000  // Match our 90s timeout
  }]
}
```

## ✅ Verification Checklist

After implementing graceful shutdown:

- [x] Server starts successfully
- [x] Can be stopped with Ctrl+C
- [x] Shows graceful shutdown logs
- [x] Exits cleanly (exit code 0 for normal shutdown)
- [x] Handles in-flight requests during shutdown
- [x] WebSocket connections close gracefully
- [x] Redis connections close properly
- [x] No memory leaks after shutdown
- [x] Works with Docker/Kubernetes signals

## 🎓 Understanding the Logs

```
⚠️  Received SIGTERM signal, starting graceful shutdown...
    → Server received shutdown signal

✅ Server stopped accepting new connections
    → No new HTTP requests will be accepted
    → Existing requests continue

✅ WebSocket clients disconnected
    → All Socket.IO clients notified
    → They can reconnect if needed

✅ All active connections closed (1234ms)
    → All in-flight requests completed
    → Number shows how long we waited

✅ Redis connection closed
    → Redis gracefully disconnected

✅ Cache service closed
    → Cache cleanup complete

🛑 Graceful shutdown complete
    → Process exits cleanly
```

## 🆘 Troubleshooting

### Server doesn't respond to Ctrl+C?
- This shouldn't happen (signal handlers installed)
- If it does, press Ctrl+C twice
- Last resort: `kill -9 <pid>`

### "Timeout waiting for X connections to close"
- Some requests took >30 seconds
- Check for slow database queries
- Check for stuck WebSocket connections

### "Forced shutdown timeout reached"
- Process didn't exit after 90 seconds
- Check for:
  - Hanging Redis connection
  - Infinite loops in shutdown handlers
  - Child processes not exiting

### Logs show no graceful shutdown messages?
- Signal handlers may not be installed
- Check that backend/server.js has been updated
- Verify by searching for "gracefulShutdown" in file

## 📝 Manual Testing Script

Save as `test-graceful-shutdown.sh`:

```bash
#!/bin/bash

echo "🚀 Starting server..."
node backend/server.js &
SERVER_PID=$!
sleep 2

echo "📤 Sending SIGTERM signal..."
kill -SIGTERM $SERVER_PID

echo "⏱️  Waiting for graceful shutdown..."
wait $SERVER_PID
EXIT_CODE=$?

echo "✅ Server exited with code: $EXIT_CODE"
```

Run:
```bash
bash test-graceful-shutdown.sh
```

## 🎯 Next Steps

**Graceful shutdown is now implemented!**

Next recommendations:
1. Test in your environment
2. Integrate with your orchestration (Docker, K8s, etc.)
3. Move to Step 10: Production Deployment
4. Monitor shutdown logs in production

## 🔗 Related Files

- 📄 `GRACEFUL_SHUTDOWN_GUIDE.md` - Full documentation
- 📄 `WEBSOCKET_SCALING_QUICK_START.md` - Scaling guide
- 📄 `WEBSOCKET_SCALING_SOLUTION.md` - Architecture details
- 💾 `backend/server.js` - Implementation

---

**Status: ✅ Graceful Shutdown Ready for Production**
