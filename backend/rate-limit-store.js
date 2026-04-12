/**
 * Optional Redis backing store for express-rate-limit (shared across Node workers / containers).
 * Falls back to in-memory store when Redis is disabled or unavailable.
 *
 * Set RATE_LIMIT_USE_REDIS=false to force in-memory even if Redis is configured.
 */

const Redis = require('ioredis');
const { RedisStore } = require('rate-limit-redis');

let client = null;

function shouldUseRedis() {
  if (process.env.RATE_LIMIT_USE_REDIS === 'false') return false;
  return !!(process.env.REDIS_URL || process.env.REDIS_ENABLED === 'true');
}

function getClient() {
  if (!shouldUseRedis()) return null;
  if (client) return client;
  const url = process.env.REDIS_URL || 'redis://redis:6379';
  client = new Redis(url, {
    maxRetriesPerRequest: 3,
    enableOfflineQueue: false,
    retryStrategy(times) {
      if (times > 8) return null;
      return Math.min(times * 200, 3000);
    },
  });
  client.on('connect', () => console.log('[rate-limit] Redis store connected'));
  client.on('error', (err) => {
    if (client?.status === 'ready') console.error('[rate-limit] Redis error:', err.message);
  });
  return client;
}

/**
 * @param {string} prefix — namespace per limiter (e.g. general, user, write, ai)
 * @returns {import('express-rate-limit').Store | undefined}
 */
function createRedisStore(prefix) {
  const c = getClient();
  if (!c) return undefined;
  try {
    return new RedisStore({
      prefix: `maver:rl:${prefix}:`,
      sendCommand: (command, ...args) => c.call(command, ...args),
    });
  } catch (e) {
    console.error('[rate-limit] RedisStore init failed:', e.message);
    return undefined;
  }
}

async function quit() {
  if (client) {
    try {
      await client.quit();
    } catch {
      /* ignore */
    }
    client = null;
  }
}

module.exports = { createRedisStore, shouldUseRedis, quit };
