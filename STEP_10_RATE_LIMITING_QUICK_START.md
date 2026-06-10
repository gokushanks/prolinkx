# ⚡ Distributed Rate Limiting — Quick Start

## 🎯 What Is It?

Rate limiting prevents abuse by restricting how many requests a user/IP can make within a time window.

**For your distributed backend:**
- Uses **Redis** to sync limits across all instances
- Users tracked by **ID** (fair-use)
- IPs tracked separately (protection against proxies)
- Falls back to **memory** if Redis unavailable

## 🚀 Quick Start (30 seconds)

### 1. Start the server (Redis automatically used)
```bash
node backend/server.js
```

### 2. Try hitting the auth limit (strict: 2/minute)
```bash
# Request 1: ✅ Success
curl -X POST http://localhost:5000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"test"}'

# Request 2: ✅ Success  
curl -X POST http://localhost:5000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"test"}'

# Request 3: ❌ 429 Too Many Requests
curl -X POST http://localhost:5000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"test"}'

# Wait 60 seconds...
# Request 4: ✅ Success (counter resets)
```

## 📊 Rate Limit Tiers

| Endpoint | Limit | Window |
|----------|-------|--------|
| `/auth/login` | 2 | 1 minute |
| `/auth/register` | 5 | 15 minutes |
| `/api/*` | 100 | 15 minutes |
| `/api/payments/*` | 20 | 15 minutes |
| `/health` | ∞ | N/A (excluded) |

## 🔑 How Keys Work

### Authenticated (with token)
```
User 1 @ IP 1.1.1.1: Counted as user-1
User 2 @ IP 1.1.1.1: Counted as user-2
                      (Different limits, same IP = OK)
```

### Unauthenticated (login/register)
```
IP 1.1.1.1: Strict 2 attempts/minute
IP 2.2.2.2: Strict 2 attempts/minute
            (Each IP gets own limit)
```

## 🧪 Test Different Limits

### Test 1: Auth Endpoint (Strict)
```bash
for i in {1..5}; do
  echo "Attempt $i:"
  curl -X POST http://localhost:5000/auth/login \
    -H "Content-Type: application/json" \
    -d '{"email":"test@example.com","password":"test"}' \
    | jq '.error // .message // "OK"'
  sleep 0.5
done

# First 2: ✅ OK
# 3-5: ❌ Rate limit exceeded
```

### Test 2: API Endpoint (Moderate)
```bash
# Get token first
TOKEN=$(curl -s -X POST http://localhost:5000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"test"}' \
  | jq -r '.token')

# Make many requests
for i in {1..150}; do
  curl -X GET http://localhost:5000/api/contracts \
    -H "Authorization: Bearer $TOKEN" > /dev/null 2>&1
done

# First 100: ✅ Success
# 101+: ❌ 429 Too Many Requests
```

### Test 3: Payment Endpoint (Strict)
```bash
# Make payment requests
for i in {1..25}; do
  STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST http://localhost:5000/api/payments/create-intent \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"amount":1000,"contractId":"contract-1"}')
  
  echo "Request $i: HTTP $STATUS"
  
  if [ "$STATUS" = "429" ]; then
    echo "Rate limited after $i requests"
    break
  fi
done

# First 20: ✅ 201/200 Created/OK
# 21+: ❌ 429 Too Many Requests
```

## 🔍 Monitor Rate Limiting

### Check Redis State
```bash
# See active rate limit keys
redis-cli KEYS "rl:*"

# Example output:
# 1) "rl:user:123"
# 2) "rl:192.168.1.100"

# Get counter value
redis-cli GET "rl:user:123"
# Example: "45" (45 requests used)

# See TTL (seconds until reset)
redis-cli TTL "rl:user:123"  
# Example: "892" (892 seconds left in window)
```

### Monitor Real-time
```bash
# Watch rate limiting operations
redis-cli MONITOR | grep "rl:"

# Example output:
# 1) "GET" "rl:user:123"
# 2) "INCRBY" "rl:user:123" "1"
# 3) "EXPIRE" "rl:user:123" "900"
```

### Check Logs
```bash
# See rate limit violations
grep "rate_limit_exceeded" backend/logs/server.log

# Example log:
# {
#   "event": "rate_limit_exceeded",
#   "userId": "user-123",
#   "ip": "192.168.1.100",
#   "path": "/api/payments/create-intent"
# }
```

## ⚙️ Customize Limits

Edit `backend/server.js` around line 180:

```javascript
rateLimiters.authStrict = createRedisLimiter({
  windowMs: 60 * 1000,  // 1 minute
  max: 2,               // 2 attempts (CHANGE THIS)
});

// Example: Increase to 5 for testing
rateLimiters.authStrict = createRedisLimiter({
  windowMs: 60 * 1000,
  max: 5,  // Changed!
});
```

## 📋 Redis Setup

### Required
```bash
# Ensure Redis is running
docker run -d -p 6379:6379 redis:7-alpine

# Or already running:
redis-cli ping
# Should return: PONG
```

### Docker Compose
```yaml
services:
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis-data:/data
```

### Kubernetes
```yaml
requests:
  - port: 6379
    targetPort: 6379
    protocol: TCP
```

## 🆘 Troubleshooting

### "Why is my request still blocked?"
- **Window hasn't reset** - Wait 1-15 minutes depending on endpoint
- **Check key** - `redis-cli GET "rl:user:YOUR_ID"`

### "Rate limiting not working"
- **Check logs** - Look for "✅ Rate limiters: All Redis-backed"
- **Verify Redis** - `redis-cli ping` should return PONG
- **Check connection** - `echo $REDIS_URL`

### "Getting 429 on health check"
- **Health should bypass** - `/health` is excluded
- **Use `/ready` instead** - Also excluded
- **Check logs** - See actual endpoint being called

### "Different results on different servers"
- **Expected with memory fallback** - Each server has own limits
- **Verify Redis connected** - Check all instances see "✅ Redis-backed"
- **Check network** - Can both instances reach Redis?

## 💡 Pro Tips

### Tip 1: Bypass for Testing
```javascript
// Add to endpoint during testing to skip limits
skip: (req) => req.headers['x-disable-rate-limit'] === 'true'
```

```bash
# Then request with header
curl -H "x-disable-rate-limit: true" http://localhost:5000/auth/login
```

### Tip 2: Track User Patterns
```bash
# See who's hitting limits most
redis-cli KEYS "rl:user:*" | while read key; do
  echo "$key: $(redis-cli GET $key)"
done | sort -t':' -k3 -nr | head -10
```

### Tip 3: Increase Limits for Load Testing
```javascript
// Before load test
const isLoadTest = process.env.LOAD_TEST === 'true';
max: isLoadTest ? 10000 : 20,
```

```bash
# Run with relaxed limits
LOAD_TEST=true npm run start
```

## ✅ Verification Checklist

- [ ] Server starts with "✅ Rate limiters: All Redis-backed"
- [ ] Auth endpoint allows 2 requests/minute
- [ ] Third auth request returns 429
- [ ] Counter resets after 1 minute
- [ ] API endpoints allow 100 requests/15min
- [ ] Payment endpoints allow 20 requests/15min
- [ ] Health check never rate limited
- [ ] Redis shows rate limit keys

## 🎯 Common Operations

### Reset all limits
```bash
redis-cli FLUSHDB ASYNC
# Danger! Deletes all Redis data
```

### Reset specific user
```bash
redis-cli DEL "rl:user:123"
# Removes rate limit for user 123
```

### Export limits for analysis
```bash
redis-cli KEYS "rl:*" | xargs redis-cli MGET > rate_limits.txt
```

## 📞 More Help

- **Full guide**: See STEP_10_DISTRIBUTED_RATE_LIMITING.md
- **Architecture**: See PRODUCTION_DEPLOYMENT.md
- **Logs location**: backend/logs/server.log

---

**You're now rate limiting like a pro! 🚀**

Next: Deploy to Docker/Kubernetes with rate limiting enabled.
