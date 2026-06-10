const Redis = require("ioredis");

const redis = new Redis({
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: process.env.REDIS_PORT ? Number(process.env.REDIS_PORT) : 6379,
  url: process.env.REDIS_URL,
  retryStrategy: (times) => {
    const delay = Math.min(times * 50, 1000);
    if (times > 5) {
      // Stop retrying after 5 attempts for non-test environments
      if (process.env.NODE_ENV === 'test') {
        return delay; // Keep retrying in test mode with shorter delays
      }
      return null;
    }
    return delay;
  },
  reconnectOnError: (err) => {
    const targetError = 'READONLY';
    if (err.message.includes(targetError)) {
      return true;
    }
    return false;
  },
});

redis.on('connect', () => {
  console.info('[redis] connected');
});

redis.on('error', (err) => {
  if (process.env.NODE_ENV !== 'test') {
    console.warn('[redis] connection error', err.message || err);
  }
});

redis.on('close', () => {
  if (process.env.NODE_ENV !== 'test') {
    console.warn('[redis] connection closed');
  }
});

module.exports = redis;
