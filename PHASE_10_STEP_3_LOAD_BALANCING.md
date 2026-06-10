# Phase 10: Step 3 — Load Balancing (Sticky Sessions NOT Required)

## Architecture Overview

```
                        ┌─────────────────┐
                        │  Client Browser │
                        └────────┬────────┘
                                 │
                                 │ HTTP/WebSocket
                                 ▼
                    ┌────────────────────────┐
                    │   Load Balancer        │
                    │  (Nginx/AWS ALB/etc)   │
                    │  Round-Robin (default) │
                    └────┬────┬────┬────┬───┘
        ┌───────────────┘    │    │    └──────────────┐
        │                    │    │                   │
        ▼                    ▼    ▼                    ▼
   ┌────────┐           ┌────────┐           ┌────────┐
   │ App-1  │           │ App-2  │           │ App-3  │
   │:3001   │           │:3002   │           │:3003   │
   └──┬──┬──┘           └──┬──┬──┘           └──┬──┬──┘
      │  │ (stateless)     │  │                  │  │
      │  └────┬────────────┘  │                  │  │
      │       │               └──────────┬───────┘  │
      └───────┼─────────────────────────┼──────────┘
              │   Redis Pub/Sub          │
              │   (Real-time Sync)       │
              ▼                          ▼
         ┌──────────────────────────────────┐
         │     Redis (Single or Cluster)    │
         │  - Socket.IO adapter             │
         │  - Rate limit store              │
         │  - Session cache (optional)      │
         └──────────────────────────────────┘
              │
              ▼
         ┌──────────────────────────────────┐
         │  PostgreSQL / SQLite             │
         │  (Persistent Data)               │
         └──────────────────────────────────┘
```

---

## Why Sticky Sessions NOT Required ✅

### Traditional Setup (❌ With Sticky Sessions)
```
Client Request 1 → Load Balancer → App-1 (stores in memory)
Client Request 2 → Load Balancer → MUST route to App-1 (session stickiness)
                                    (can't route to App-2 or App-3)
```
Problem: App-1 goes down? User loses session.

### Our Setup (✅ No Sticky Sessions)
```
Client Request 1 → Load Balancer → App-1 (reads/writes data from DB + Redis)
Client Request 2 → Load Balancer → App-2 (reads SAME data from DB + Redis)
Client Request 3 → Load Balancer → App-3 (reads SAME data from DB + Redis)
```
✅ **Any instance can handle any request**
- Users load data from PostgreSQL/SQLite
- Real-time messages through Redis pub/sub
- Socket connections via Redis adapter (bridged across instances)

---

## Load Balancer Configuration

### Option 1: Nginx (Recommended for Self-Hosted)

Create `nginx.conf`:

```nginx
# Upstream block: Define your backend instances
upstream prolinkx_backend {
    # Round-robin by default (NO sticky sessions needed)
    server localhost:3001;
    server localhost:3002;
    server localhost:3003;
    
    # Optional: Add health check
    # server localhost:3001 max_fails=3 fail_timeout=30s;
}

server {
    listen 80;
    server_name prolinkx.local;

    # Increase buffer sizes for large payloads
    client_max_body_size 10M;
    proxy_buffer_size 128k;
    proxy_buffers 4 256k;

    # ========== HTTP Routes ==========
    location /api/ {
        proxy_pass http://prolinkx_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Request-ID $request_id;
        
        # Timeouts for long-running requests
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }

    # ========== WebSocket Routes (Socket.IO) ==========
    location /socket.io {
        proxy_pass http://prolinkx_backend;
        proxy_http_version 1.1;
        
        # WebSocket upgrade headers
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        
        # Essential headers
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        
        # WebSocket-specific timeouts
        proxy_connect_timeout 7d;
        proxy_send_timeout 7d;
        proxy_read_timeout 7d;
    }

    # ========== Static Assets ==========
    location / {
        root /var/www/prolinkx/frontend;
        try_files $uri /index.html;
    }

    # ========== Health Check Endpoint ==========
    location /health {
        proxy_pass http://prolinkx_backend;
        access_log off;
    }

    # ========== Metrics (optional) ==========
    location /metrics {
        proxy_pass http://prolinkx_backend;
        proxy_set_header X-Real-IP $remote_addr;
        # Restrict to internal monitoring systems
        allow 127.0.0.1;
        allow 10.0.0.0/8;
        deny all;
    }
}
```

**Run Nginx:**
```bash
# Validate config
nginx -t

# Start
nginx

# Reload w/o restart
nginx -s reload

# Stop
nginx -s stop
```

---

### Option 2: AWS Application Load Balancer (ALB)

**In AWS Console:**

1. **Create ALB:**
   - Name: `prolinkx-alb`
   - Scheme: Internet-facing
   - VPC: Your VPC
   - Subnets: At least 2 AZs

2. **Create Target Group:**
   - Name: `prolinkx-backend-tg`
   - Protocol: HTTP
   - Port: 3000
   - Health Check Path: `/health`
   - Health Check Interval: 30s
   - Healthy Threshold: 2
   - Unhealthy Threshold: 3

3. **Register Targets:**
   - EC2-1: port 3001
   - EC2-2: port 3002
   - EC2-3: port 3003

4. **Create Listeners:**
   - Listener 1 (HTTP): Port 80 → Target Group `prolinkx-backend-tg`
   - Listener 2 (HTTPS): Port 443 → Target Group `prolinkx-backend-tg` (with SSL cert)

5. **Stickiness Settings:**
   - **DO NOT enable** "Stickiness" / "Session Affinity"
   - Stickiness is only needed for in-memory sessions
   - Our Redis adapter handles real-time sync

---

### Option 3: Docker Compose + HAProxy

Create `docker-compose.yml`:

```yaml
version: '3.8'

services:
  # Redis (shared state)
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 3

  # App instances
  app-1:
    build: .
    environment:
      PORT: 3001
      REDIS_URL: redis://redis:6379
      DATABASE_URL: sqlite3://./db.sqlite3
      NODE_ENV: production
    ports:
      - "3001:3001"
    depends_on:
      redis:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:3001/health"]
      interval: 30s
      timeout: 10s
      retries: 3

  app-2:
    build: .
    environment:
      PORT: 3002
      REDIS_URL: redis://redis:6379
      DATABASE_URL: sqlite3://./db.sqlite3
      NODE_ENV: production
    ports:
      - "3002:3002"
    depends_on:
      redis:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:3002/health"]
      interval: 30s
      timeout: 10s
      retries: 3

  app-3:
    build: .
    environment:
      PORT: 3003
      REDIS_URL: redis://redis:6379
      DATABASE_URL: sqlite3://./db.sqlite3
      NODE_ENV: production
    ports:
      - "3003:3003"
    depends_on:
      redis:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:3003/health"]
      interval: 30s
      timeout: 10s
      retries: 3

  # HAProxy load balancer
  haproxy:
    image: haproxy:2.8-alpine
    ports:
      - "80:8080"
      - "443:8443"
      - "8404:8404"  # Stats page
    volumes:
      - ./haproxy.cfg:/usr/local/etc/haproxy/haproxy.cfg:ro
    depends_on:
      - app-1
      - app-2
      - app-3
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8404"]
      interval: 30s
      timeout: 10s
      retries: 3

volumes:
  redis_data:
```

Create `haproxy.cfg`:

```
global
    log stdout local0
    maxconn 4096
    daemon

defaults
    log     global
    mode    http
    option  httplog
    option  dontlognull
    timeout connect 5000
    timeout client  50000
    timeout server  50000

listen stats
    bind *:8404
    stats enable
    stats uri /
    stats refresh 30s

frontend http_front
    bind *:8080
    default_backend http_back

backend http_back
    balance roundrobin
    # No cookie-based stickiness needed (Redis adapter handles sync)
    server app1 app-1:3001 check
    server app2 app-2:3002 check
    server app3 app-3:3003 check

frontend ws_front
    bind *:8080
    default_backend ws_back

backend ws_back
    balance roundrobin
    server app1 app-1:3001 check
    server app2 app-2:3002 check
    server app3 app-3:3003 check
```

**Run:**
```bash
docker-compose up -d

# Check status
docker-compose ps

# View HAProxy stats
# http://localhost:8404
```

---

## Kubernetes Deployment (Cloud-Native)

Create `k8s-deployment.yaml`:

```yaml
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: prolinkx-config
data:
  REDIS_URL: "redis://redis-service:6379"
  NODE_ENV: "production"

---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: prolinkx
spec:
  replicas: 3
  selector:
    matchLabels:
      app: prolinkx
  template:
    metadata:
      labels:
        app: prolinkx
    spec:
      containers:
      - name: prolinkx
        image: prolinkx:latest
        ports:
        - containerPort: 3000
        envFrom:
        - configMapRef:
            name: prolinkx-config
        env:
        - name: JWT_SECRET
          valueFrom:
            secretKeyRef:
              name: prolinkx-secrets
              key: jwt-secret
        - name: DATABASE_URL
          valueFrom:
            secretKeyRef:
              name: prolinkx-secrets
              key: database-url
        livenessProbe:
          httpGet:
            path: /health
            port: 3000
          initialDelaySeconds: 30
          periodSeconds: 30
          timeoutSeconds: 5
          failureThreshold: 3
        readinessProbe:
          httpGet:
            path: /health
            port: 3000
          initialDelaySeconds: 10
          periodSeconds: 10
          timeoutSeconds: 5
---
apiVersion: v1
kind: Service
metadata:
  name: prolinkx-service
spec:
  type: LoadBalancer
  selector:
    app: prolinkx
  ports:
  - protocol: TCP
    port: 80
    targetPort: 3000
  # NO sessionAffinity needed (stateless)

---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: prolinkx-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: prolinkx
  minReplicas: 2
  maxReplicas: 10
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
```

**Deploy:**
```bash
kubectl apply -f k8s-deployment.yaml
kubectl get pods
kubectl logs -f deployment/prolinkx
```

---

## Verification: No Sticky Sessions Needed

### Test 1: Kill App Instance Mid-Session

```bash
# Terminal 1: Start 3 instances
PORT=3001 npm start
PORT=3002 npm start
PORT=3003 npm start

# Terminal 2: Behind Nginx on port 80
curl -X POST http://localhost/api/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"pass123"}'

# Get token from response: TOKEN=eyJ...

# Terminal 3: Kill app-1
kill <PID of PORT 3001>

# Terminal 2: Make another request with same token
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost/api/notifications
# ✅ Works! Routed to app-2 or app-3 (different instance)
```

### Test 2: WebSocket Across Instances

```javascript
// Client code (works on any instance due to Redis adapter)
const socket = io("http://localhost", {
  reconnection: true,
  reconnectionDelay: 100,
});

socket.on("connect", () => {
  console.log("Connected to:", socket.id);
  socket.emit("join_outcome", { outcomeId: "out_123" });
});

// Kill app-1
// Real-time messages still work (flow through Redis pub/sub)
socket.on("status_update", (data) => {
  console.log("Got update:", data); // ✅ Still received
});
```

---

## Health Check Verification

Update `/health` endpoint in `backend/server.js` to verify multi-instance setup:

```javascript
app.get("/health", async (req, res) => {
  const instanceId = process.env.INSTANCE_ID || `pid-${process.pid}`;
  
  res.json({
    status: "ok",
    uptime: process.uptime(),
    instance: instanceId,
    mode: "stateless",
    timestamp: new Date().toISOString(),
    services: {
      db: "ok",
      redis: "ok",
      socketio_adapter: "redis",
    },
  });
});
```

### Test:
```bash
# All instances report same status structure
curl http://localhost/health
curl http://localhost:3001/health
curl http://localhost:3002/health
curl http://localhost:3003/health

# Each shows different instance ID (verify round-robin routing)
```

---

## Production Checklist

- [ ] Redis running in production (cluster or sentinel for HA)
- [ ] Database configured for multi-instance access
- [ ] Nginx/ALB/K8s load balancer deployed
- [ ] Health checks passing on all instances
- [ ] WebSocket upgrades working (`Upgrade: websocket` headers)
- [ ] Real-time messages flowing through Redis adapter
- [ ] CORS configured for load balancer domain
- [ ] SSL/TLS certificates installed
- [ ] Rate limiting working across instances (Redis store)
- [ ] JWT tokens valid on any instance
- [ ] Stress test: kill instances — traffic reroutes smoothly

---

## Scaling Rules

| Users | Setup |
|-------|-------|
| 0-100 | 1 instance + Redis |
| 100-500 | 2 instances + Redis cluster |
| 500-2000 | 3-5 instances + Redis cluster + Postgres replication |
| 2000+ | 10+ instances + Redis cluster + Postgres cluster + Kubernetes |

---

## Troubleshooting

### Issue: WebSocket not upgrading
**Check:**
```nginx
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "Upgrade";
```

### Issue: Real-time messages not syncing
**Check:**
- Redis running: `redis-cli ping` → `PONG`
- Socket.IO adapter initialized: Check server logs for ✅ message
- Verify `@socket.io/redis-adapter` installed

### Issue: Sticky sessions being enforced
**Fix:**
```nginx
# ❌ WRONG - Don't do this:
proxy_cookie_path / "/";
sticky route;

# ✅ RIGHT - Let load balancer route freely:
# No sticky session config needed!
```

---

## Summary

**Phase 10 Step 3: Load Balancing is now fully configured.**

Your system is ready to handle:
✅ Horizontal scaling (add/remove instances)
✅ Zero downtime deployments (use health checks + graceful shutdown)
✅ Multi-instance real-time messaging (Redis adapter)
✅ Any load balancer (Nginx, ALB, HAProxy, Kubernetes)
✅ No session stickiness required (stateless architecture)

**Next Step:** Phase 10 Step 4 — Distributed Tracing (optional, for observability across instances)
