/**
 * Redis cache layer for MaverNote.
 *
 * Provides a simple get/set/invalidate interface. Falls back gracefully when
 * Redis is unavailable — the app continues to work but without caching.
 *
 * Exports:
 *   cache.get(key)            — returns parsed value or null
 *   cache.set(key, value, ttlSec)  — stores JSON-serializable value
 *   cache.del(key)            — removes a single key
 *   cache.delPattern(pattern) — removes keys matching a glob pattern
 *   cache.isReady()           — whether the Redis connection is usable
 *   cache.quit()              — graceful shutdown
 */

const Redis = require('ioredis');

const REDIS_URL = process.env.REDIS_URL || 'redis://redis:6379';
const DEFAULT_TTL = parseInt(process.env.CACHE_TTL || '60', 10); // seconds

let client = null;
let ready = false;

function connect() {
  if (!process.env.REDIS_URL && !process.env.REDIS_ENABLED) {
    console.log('[cache] Redis not configured (set REDIS_URL or REDIS_ENABLED=true). Caching disabled.');
    return;
  }

  client = new Redis(REDIS_URL, {
    maxRetriesPerRequest: 1,
    retryStrategy(times) {
      if (times > 5) return null; // stop retrying after 5 attempts
      return Math.min(times * 500, 3000);
    },
    lazyConnect: false,
    enableOfflineQueue: false,
  });

  client.on('connect', () => {
    ready = true;
    console.log('[cache] Redis connected');
  });
  client.on('error', (err) => {
    if (ready) console.error('[cache] Redis error:', err.message);
    ready = false;
  });
  client.on('close', () => {
    ready = false;
  });
}

// Connect on module load
connect();

/**
 * @param {string} key
 * @returns {Promise<any|null>}
 */
async function get(key) {
  if (!ready || !client) return null;
  try {
    const raw = await client.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} key
 * @param {any} value — must be JSON-serializable
 * @param {number} [ttlSec]
 */
async function set(key, value, ttlSec = DEFAULT_TTL) {
  if (!ready || !client) return;
  try {
    await client.set(key, JSON.stringify(value), 'EX', ttlSec);
  } catch { /* best-effort */ }
}

/**
 * @param {string} key
 */
async function del(key) {
  if (!ready || !client) return;
  try {
    await client.del(key);
  } catch { /* best-effort */ }
}

/**
 * Remove all keys matching a glob pattern, e.g. "ws:abc123:*"
 * Uses SCAN to avoid blocking Redis.
 * @param {string} pattern
 */
async function delPattern(pattern) {
  if (!ready || !client) return;
  try {
    let cursor = '0';
    do {
      const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = next;
      if (keys.length > 0) await client.del(...keys);
    } while (cursor !== '0');
  } catch { /* best-effort */ }
}

function isReady() {
  return ready;
}

async function quit() {
  if (client) {
    try { await client.quit(); } catch { /* ignore */ }
  }
}

module.exports = { get, set, del, delPattern, isReady, quit };
