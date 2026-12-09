/**
 * Storage pool: caps total allocatable per-user limits to a fraction of VPS disk
 * (or an explicit env cap) so the app cannot over-commit vs real disk.
 *
 * Env:
 *   MAVERNOTE_STORAGE_POOL_CAP_BYTES   — absolute pool cap (overrides disk math)
 *   MAVERNOTE_STORAGE_POOL_FRACTION      — fraction of disk total (default 0.5)
 *   MAVERNOTE_STORAGE_DISK_PATH          — path for fs.statfs (defaults to the local DB directory or process.cwd())
 *   MAVERNOTE_STORAGE_POOL_FALLBACK_BYTES — if disk unreadable (default 20 GiB)
 */
const fs = require('fs');
const path = require('path');
const { queryOne } = require('./database');
const { useLocalDatabase, localDataDir } = require('./database-config');

const GiB = 1024 ** 3;
const DEFAULT_FALLBACK = 20 * GiB;

function parsePositiveInt(v, fallback) {
  const n = parseInt(String(v || '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function tryDiskStats(diskPath) {
  try {
    const p = path.resolve(diskPath || process.cwd());
    if (typeof fs.statfsSync === 'function') {
      const s = fs.statfsSync(p);
      const bsize = Number(s.bsize) || 512;
      const blocks = Number(s.blocks) || 0;
      const bfree = Number(s.bfree) || 0;
      const total = blocks * bsize;
      const free = bfree * bsize;
      if (total > 0) return { path: p, total, free };
    }
  } catch (e) {
    /* Windows / old Node: no statfs */
  }
  return null;
}

function getPoolCapBytesSync() {
  const explicit = process.env.MAVERNOTE_STORAGE_POOL_CAP_BYTES;
  if (explicit != null && String(explicit).trim() !== '') {
    const cap = parsePositiveInt(explicit, 0);
    if (cap > 0) return { cap, source: 'env', disk: null, fraction: null };
  }

  const diskPath = process.env.MAVERNOTE_STORAGE_DISK_PATH || (useLocalDatabase ? localDataDir : process.cwd());
  const disk = tryDiskStats(diskPath);
  const frac = Math.min(1, Math.max(0.05, parseFloat(process.env.MAVERNOTE_STORAGE_POOL_FRACTION || '0.5') || 0.5));
  if (disk && disk.total > 0) {
    const cap = Math.floor(disk.total * frac);
    return { cap, source: 'disk', disk, fraction: frac };
  }

  const fb = parsePositiveInt(process.env.MAVERNOTE_STORAGE_POOL_FALLBACK_BYTES, DEFAULT_FALLBACK);
  return { cap: fb, source: 'fallback', disk: null, fraction: null };
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function logPoolConfigOnce() {
  const { cap, source, disk, fraction } = getPoolCapBytesSync();
  const extra = disk ? ` diskTotal=${formatBytes(disk.total)} path=${disk.path} fraction=${fraction}` : '';
  console.log(`[storage-pool] cap=${formatBytes(cap)} (${cap} B) source=${source}${extra}`);
}

let _logged = false;
function ensureLogged() {
  if (!_logged) {
    _logged = true;
    logPoolConfigOnce();
  }
}

async function getStoragePoolSnapshot() {
  ensureLogged();
  const { cap, source, disk, fraction } = getPoolCapBytesSync();
  const row = await queryOne(
    'SELECT COALESCE(SUM(storage_limit_bytes),0)::text AS allocated, COALESCE(SUM(storage_used_bytes),0)::text AS used FROM users'
  );
  const allocated = Number(row?.allocated) || 0;
  const used = Number(row?.used) || 0;
  return {
    poolCapBytes: cap,
    poolAllocatedBytes: allocated,
    poolUsedBytes: used,
    diskTotalBytes: disk ? disk.total : null,
    diskFreeBytes: disk ? disk.free : null,
    diskPath: disk ? disk.path : null,
    capSource: source,
    poolFraction: fraction ?? null,
  };
}

/**
 * @param {string} userId
 * @param {number} newLimitBytes
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
async function validateUserStorageLimit(userId, newLimitBytes) {
  ensureLogged();
  const { cap } = getPoolCapBytesSync();
  if (!Number.isFinite(newLimitBytes) || newLimitBytes < 0) {
    return { ok: false, error: 'Invalid storage limit' };
  }
  if (newLimitBytes > cap) {
    return {
      ok: false,
      error: `Storage limit cannot exceed the instance pool cap (${formatBytes(cap)}). Set MAVERNOTE_STORAGE_POOL_CAP_BYTES or increase disk / MAVERNOTE_STORAGE_POOL_FRACTION.`,
    };
  }
  const sumRow = await queryOne(
    'SELECT COALESCE(SUM(storage_limit_bytes),0)::text AS s FROM users WHERE id <> $1',
    [userId]
  );
  const sumOthers = Number(sumRow?.s) || 0;
  if (sumOthers + newLimitBytes > cap) {
    const maxForUser = Math.max(0, cap - sumOthers);
    return {
      ok: false,
      error: `Total allocated limits would exceed the pool (${formatBytes(cap)}). Others reserve ${formatBytes(sumOthers)}; maximum for this user is ${formatBytes(maxForUser)}.`,
    };
  }
  return { ok: true };
}

/**
 * Default limit for a new user: min(1 GiB, remaining pool).
 */
async function defaultStorageLimitForNewUser() {
  const snap = await getStoragePoolSnapshot();
  const remaining = Math.max(0, snap.poolCapBytes - snap.poolAllocatedBytes);
  return Math.min(GiB, remaining);
}

module.exports = {
  getPoolCapBytesSync,
  getStoragePoolSnapshot,
  validateUserStorageLimit,
  defaultStorageLimitForNewUser,
  formatBytes,
  logPoolConfigOnce,
};
