const redis = require("../redis/redis-client");

async function getCached(key, fetchFn, ttlSeconds = 60) {
  try {
    const cached = await redis.get(key);
    if (cached) {
      return JSON.parse(cached);
    }

    const data = await fetchFn();
    await redis.set(key, JSON.stringify(data), "EX", ttlSeconds);
    return data;
  } catch (err) {
    // Fallback to origin store on Redis error, do not break application behavior
    console.warn(`Redis cache error for key ${key}:`, err.message);
    return fetchFn();
  }
}

async function invalidate(key) {
  try {
    await redis.del(key);
  } catch (err) {
    console.warn(`Redis invalidate error for key ${key}:`, err.message);
  }
}

module.exports = {
  getCached,
  invalidate,
};
