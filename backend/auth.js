const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const speakeasy = require('speakeasy');
const { sendEmailEvent, listEmailEvents, updateEmailEvents } = require('./email-events');
const qrcode = require('qrcode');
const { v4: uuidv4 } = require('uuid');
const { queryOne, queryAll, execute, transaction, generateSlug, findUniqueUserSlug } = require('./database');
const { claimWorkspaceInvitesForUser } = require('./workspace-invites');
const { validateUserStorageLimit, defaultStorageLimitForNewUser, getStoragePoolSnapshot } = require('./storage-pool');

const router = express.Router();

// JWT signing must use JWT_SECRET only — never reuse AUTH_TOKEN (static API bearer) as a signing key.
// secrets.js refuses to start without a JWT_SECRET or with a publicly known default.
const { JWT_SECRET } = require('./secrets');
const JWT_EXPIRES_IN = '7d';

const COOKIE_NAME = 'auth_token';
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Secure by default — opt out explicitly with COOKIE_SECURE=false (local dev only)
const isSecureContext = process.env.COOKIE_SECURE !== 'false';

function cookieOptions() {
  return { httpOnly: true, secure: isSecureContext, sameSite: 'strict', path: '/', maxAge: COOKIE_MAX_AGE_MS };
}

function parseCookieToken(cookieHeader) {
  if (!cookieHeader) return null;
  for (const part of String(cookieHeader).split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx < 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === COOKIE_NAME) return decodeURIComponent(v);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rate limiting — Redis-backed when available so limits are shared across all
// cluster workers. Falls back to per-process in-memory Maps when Redis is off.
// Using Redis INCR + EXPIREAT gives O(1) atomic counters without TTL drift.
// ---------------------------------------------------------------------------
const Redis = require('ioredis');

let _authRedis = null;
function getAuthRedis() {
  if (_authRedis) return _authRedis;
  if (!process.env.REDIS_URL && process.env.REDIS_ENABLED !== 'true') return null;
  const url = process.env.REDIS_URL || 'redis://redis:6379';
  _authRedis = new Redis(url, { maxRetriesPerRequest: 2, enableOfflineQueue: false,
    retryStrategy: (t) => t > 3 ? null : Math.min(t * 300, 2000) });
  _authRedis.on('error', () => {}); // suppress unhandled error events
  return _authRedis;
}

/**
 * Shared rate limiter using Redis INCR/EXPIREAT when available.
 * Falls back to an in-memory Map per process (cluster-unsafe fallback).
 * Returns { allowed, remaining } — call increment() only on violations/attempts.
 */
function makeRateLimiter(prefix, windowMs, max) {
  const fallback = new Map();
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [k, e] of fallback) if (now > e.resetAt) fallback.delete(k);
  }, 30 * 60 * 1000);
  if (cleanupInterval.unref) cleanupInterval.unref();

  return {
    async check(key) {
      const redis = getAuthRedis();
      if (redis && redis.status === 'ready') {
        try {
          const rkey = `maver:auth:rl:${prefix}:${key}`;
          const count = await redis.get(rkey);
          return { allowed: count === null || Number(count) < max };
        } catch { /* fall through to in-memory */ }
      }
      const now = Date.now();
      const e = fallback.get(key);
      if (!e || now > e.resetAt) return { allowed: true };
      return { allowed: e.count < max };
    },
    async increment(key) {
      const redis = getAuthRedis();
      if (redis && redis.status === 'ready') {
        try {
          const rkey = `maver:auth:rl:${prefix}:${key}`;
          const newCount = await redis.incr(rkey);
          if (newCount === 1) await redis.pexpire(rkey, windowMs);
          return newCount;
        } catch { /* fall through */ }
      }
      const now = Date.now();
      const e = fallback.get(key);
      if (!e || now > e.resetAt) { fallback.set(key, { count: 1, resetAt: now + windowMs }); return 1; }
      e.count++;
      return e.count;
    },
    async reset(key) {
      const redis = getAuthRedis();
      if (redis && redis.status === 'ready') {
        try { await redis.del(`maver:auth:rl:${prefix}:${key}`); return; } catch { /* fall through */ }
      }
      fallback.delete(key);
    },
  };
}

const loginLimiter      = makeRateLimiter('login',       15 * 60 * 1000, 10);
const registerLimiter   = makeRateLimiter('register',    60 * 60 * 1000, 5);
const forgotLimiter     = makeRateLimiter('forgot',      15 * 60 * 1000, 5);
const forgotEmailLimiter = makeRateLimiter('forgot-email', 60 * 60 * 1000, 3); // per-email cap
const totpLimiter       = makeRateLimiter('totp',        15 * 60 * 1000, 15);
const exportLimiter     = makeRateLimiter('export',      60 * 60 * 1000, 3);   // per-user data export

async function checkLoginRateLimit(ip)    { return (await loginLimiter.check(ip)).allowed; }
async function recordFailedLogin(ip)      { await loginLimiter.increment(ip); }
async function clearLoginAttempts(ip)     { await loginLimiter.reset(ip); }
async function checkRegisterRateLimit(ip) { const ok = (await registerLimiter.check(ip)).allowed; if (ok) await registerLimiter.increment(ip); return ok; }
async function checkForgotRateLimit(ip, email) {
  const byIp    = (await forgotLimiter.check(ip)).allowed;
  const byEmail = (await forgotEmailLimiter.check(email)).allowed;
  if (byIp)    await forgotLimiter.increment(ip);
  if (byEmail) await forgotEmailLimiter.increment(email);
  return byIp && byEmail;
}
async function checkExportRateLimit(userId) { const ok = (await exportLimiter.check(userId)).allowed; if (ok) await exportLimiter.increment(userId); return ok; }
async function checkTotpVerifyRateLimit(ip)  { return (await totpLimiter.check(ip)).allowed; }
async function recordTotpVerifyFailure(ip)   { await totpLimiter.increment(ip); }

function signToken(user) {
  const tv = Number(user.token_version ?? 0);
  return jwt.sign({ sub: user.id, email: user.email, role: user.role, tv }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}
/** Strip secrets and session internals from DB rows — safe for JSON responses. */
function sanitizeUser(u) {
  const { password_hash, token_version: _tv, _tokenExp: _te, ...safe } = u;
  return safe;
}

function frontendUrl(pathname) {
  const base = String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
  return `${base}${pathname}`;
}

async function createEmailVerificationToken(userId, email) {
  await execute('UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [userId]);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await execute(
    'INSERT INTO email_verification_tokens (id, user_id, email, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5)',
    [uuidv4(), userId, email, tokenHash, expiresAt]
  );
  return { rawToken, expiresAt };
}

async function sendVerificationEmail(user, eventKey = 'auth.email_verification') {
  const { rawToken } = await createEmailVerificationToken(user.id, user.email);
  const verifyUrl = frontendUrl(`/verify-email?token=${encodeURIComponent(rawToken)}`);
  return sendEmailEvent(eventKey, {
    to: user.email,
    template: 'emailVerification',
    data: { userName: user.name || user.email, verifyUrl, expiryHours: 24 },
  });
}

/** node-pg returns BIGINT as string; JSON clients need numbers for math/formatting. */
function coerceAdminUserRow(u) {
  if (!u) return u;
  return {
    ...u,
    storage_used_bytes: Number(u.storage_used_bytes) || 0,
    storage_limit_bytes: Number(u.storage_limit_bytes) || 0,
    approved: u.approved != null ? Number(u.approved) : 0,
  };
}

function jwtTokenVersionMatches(decoded, userRow) {
  const jwtTv = decoded.tv !== undefined && decoded.tv !== null ? Number(decoded.tv) : 0;
  const dbTv = Number(userRow.token_version ?? 0);
  return jwtTv === dbTv;
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!(await checkRegisterRateLimit(ip))) return res.status(429).json({ error: 'Too many registration attempts. Please try again later.' });
    const { email, password, name } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const emailStr = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) return res.status(400).json({ error: 'Invalid email format' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

    const existing = await queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [emailStr]);
    if (existing) {
      return res.status(400).json({
        error: 'Unable to register with this email. Try signing in, or use a different email address.',
      });
    }

    const id = uuidv4();
    const hash = await bcrypt.hash(String(password), 12);
    const storageLimitBytes = await defaultStorageLimitForNewUser();
    const displayName = (name || '').trim() || emailStr.split('@')[0];
    const userSlug = await findUniqueUserSlug(generateSlug(displayName), id);
    // The first account on a new server becomes its administrator, so a fresh
    // install never ends up with users that nobody can approve. "First" means
    // the users table is empty: deleting the admin later must not hand admin
    // rights to the next person who signs up. The advisory lock makes two
    // simultaneous first registrations run one after the other.
    const { user, isFirstUser } = await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('mavernote:first-user'))");
      const anyUser = await client.queryOne('SELECT 1 FROM users LIMIT 1');
      const first = !anyUser;
      await client.execute(
        'INSERT INTO users (id, email, password_hash, name, slug, role, approved, storage_limit_bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, emailStr, hash, displayName, userSlug, first ? 'admin' : 'user', first ? 1 : 0, storageLimitBytes]
      );
      return { user: await client.queryOne('SELECT * FROM users WHERE id = $1', [id]), isFirstUser: first };
    });
    if (isFirstUser) {
      console.log('[auth] First account registered and made administrator:', emailStr);
      return res.status(201).json({
        user: sanitizeUser(user),
        message: 'Account created. As the first account on this server, you are its administrator. You can sign in now.',
      });
    }
    sendVerificationEmail(user).catch((e) => console.error('[auth] sendVerificationEmail:', e.message));
    try { await claimWorkspaceInvitesForUser(emailStr, id); } catch (e) { console.error('[auth] claimWorkspaceInvitesForUser:', e.message); }
    // Notify admins about new pending user
    try {
      const admins = await queryAll("SELECT email, email_notify FROM users WHERE role = 'admin' AND COALESCE(NULLIF(email_notify, ''), email, '') != ''");
      const adminUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/admin`;
      for (const admin of admins) {
        void sendEmailEvent('auth.admin_new_user_pending', { to: admin.email_notify || admin.email, template: 'newUserPendingAdmin', data: { userName: displayName, userEmail: emailStr, adminUrl } });
      }
    } catch (e) { console.error('[auth] Admin notify error:', e.message); }
    res.status(201).json({ user: sanitizeUser(user), message: 'Account created. Awaiting admin approval.' });
  } catch (err) { console.error('POST /api/auth/register error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!(await checkLoginRateLimit(ip))) return res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes before trying again.' });
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const user = await queryOne('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [String(email).trim()]);
    if (!user || !(await bcrypt.compare(String(password), user.password_hash))) { await recordFailedLogin(ip); return res.status(401).json({ error: 'Invalid email or password' }); }
    if (!user.approved && user.role !== 'admin') return res.status(403).json({ error: 'Account pending approval. Please wait for admin to approve your access.' });
    await clearLoginAttempts(ip);
    if (user.totp_enabled) {
      const tempToken = jwt.sign({ sub: user.id }, JWT_SECRET + ':2fa_pending', { expiresIn: '5m' });
      return res.json({ requiresTOTP: true, temp_token: tempToken });
    }
    await execute('UPDATE users SET last_login_at = $1 WHERE id = $2', [new Date().toISOString(), user.id]);
    try { await claimWorkspaceInvitesForUser(String(user.email).trim().toLowerCase(), user.id); } catch (e) { console.error('[auth] claimWorkspaceInvitesForUser:', e.message); }
    const token = signToken(user);
    const payload = jwt.decode(token);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json({ user: sanitizeUser(user), tokenExpiresAt: payload.exp });
  } catch (err) { console.error('POST /api/auth/login error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// Auth middleware
async function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  let token = null;
  if (auth && auth.startsWith('Bearer ')) token = auth.slice(7);
  else token = parseCookieToken(req.headers.cookie);
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  if (process.env.AUTH_TOKEN) {
    try {
      const envToken = process.env.AUTH_TOKEN;
      // timingSafeEqual requires same-length buffers — hash both sides to normalise length
      const a = crypto.createHash('sha256').update(token).digest();
      const b = crypto.createHash('sha256').update(envToken).digest();
      if (crypto.timingSafeEqual(a, b)) { req.user = { id: '__api_token__', role: 'admin', email: 'api-token' }; return next(); }
    } catch { /* ignore comparison errors */ }
  }
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  try {
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [decoded.sub]);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!user.approved && user.role !== 'admin') return res.status(403).json({ error: 'Account pending approval' });
    if (!jwtTokenVersionMatches(decoded, user)) {
      return res.status(401).json({ error: 'Session invalidated — please sign in again' });
    }
    // Keep token_version and token exp on req.user for ws-ticket and /me endpoint.
    req.user = { ...sanitizeUser(user), token_version: Number(user.token_version ?? 0), _tokenExp: decoded.exp ?? null };
    next();
  } catch (err) {
    console.error('[requireAuth] DB error:', err.message);
    return res.status(503).json({ error: 'Service temporarily unavailable' });
  }
}
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  next();
}

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  // Use exp from already-verified token payload (stored by requireAuth) — no re-decode of raw cookie needed.
  const tokenExpiresAt = req.user._tokenExp ?? null;
  res.json({ user: sanitizeUser(req.user), tokenExpiresAt });
});

router.post('/verify-email', async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ error: 'Token is required' });
    const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const row = await queryOne('SELECT * FROM email_verification_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()', [tokenHash]);
    if (!row) return res.status(400).json({ error: 'Invalid or expired verification link' });
    let userToEmail = null;
    await transaction(async (client) => {
      const user = await client.queryOne('SELECT email, name FROM users WHERE id = $1', [row.user_id]);
      if (user) {
        userToEmail = user;
      }
      await client.execute('UPDATE users SET email_verified = 1, approved = 1, updated_at = NOW() WHERE id = $1', [row.user_id]);
      await client.execute('UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
    });
    if (userToEmail) {
      void sendEmailEvent('auth.account_approved', {
        to: userToEmail.email,
        template: 'accountApproved',
        data: { userName: userToEmail.name || userToEmail.email }
      });
    }
    res.json({ success: true, message: 'Email verified and account approved successfully.' });
  } catch (err) { console.error('POST /api/auth/verify-email error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/resend-verification', requireAuth, async (req, res) => {
  try {
    if (req.user.email_verified) return res.json({ success: true, message: 'Email is already verified.' });
    const sent = await sendVerificationEmail(req.user, 'auth.email_verification_resend');
    if (!sent) {
      return res.status(503).json({
        error: 'Email delivery is disabled or not configured. Ask an admin to enable email delivery, then try again.',
      });
    }
    res.json({ success: true, message: 'Verification email sent.' });
  } catch (err) { console.error('POST /api/auth/resend-verification error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/auth/refresh
router.post('/refresh', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'API tokens cannot be refreshed' });
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!user) return res.status(401).json({ error: 'User not found' });
    const token = signToken(user);
    const payload = jwt.decode(token);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json({ user: sanitizeUser(user), tokenExpiresAt: payload.exp });
  } catch (err) { console.error('POST /api/auth/refresh error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/auth/ws-ticket — short-lived JWT for WebSocket authentication
router.get('/ws-ticket', requireAuth, (req, res) => {
  if (req.user.id === '__api_token__') return res.status(400).json({ error: 'API tokens cannot use WebSocket' });
  try {
    // Fallback to 0 if token_version is somehow NaN/Infinity — never a hard 500.
    const rawTv = Number(req.user.token_version ?? 0);
    const tv = Number.isFinite(rawTv) ? rawTv : 0;
    const ticket = jwt.sign(
      { sub: req.user.id, email: req.user.email ?? '', role: req.user.role ?? 'member', tv },
      JWT_SECRET,
      { expiresIn: '5m' },
    );
    res.json({ ticket });
  } catch (err) {
    console.error('[ws-ticket] error — id:', req.user?.id, 'tv:', req.user?.token_version, 'err:', err?.message);
    res.status(500).json({ error: 'Failed to create WebSocket ticket' });
  }
});

// POST /api/auth/logout
router.post('/logout', requireAuth, async (req, res) => {
  try {
    if (req.user.id !== '__api_token__') {
      await execute('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.id]);
    }
  } catch (err) {
    console.error('Logout token_version bump failed:', err);
  }
  res.clearCookie(COOKIE_NAME, { path: '/', sameSite: 'strict', secure: isSecureContext, httpOnly: true });
  res.json({ success: true });
});

// PUT /api/auth/profile
router.put('/profile', requireAuth, async (req, res) => {
  try {
    const { name, password, current_password } = req.body;
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'Cannot update API token profile' });
    const sets = []; const vals = []; let idx = 1;
    if (name !== undefined) { const n = String(name).trim(); if (n.length > 100) return res.status(400).json({ error: 'Name too long' }); sets.push(`name = $${idx++}`); vals.push(n); }
    if (password) {
      if (!current_password) return res.status(400).json({ error: 'Current password is required to set a new password' });
      if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
      const userRow = await queryOne('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
      if (!userRow) return res.status(404).json({ error: 'User not found' });
      const match = await bcrypt.compare(String(current_password), userRow.password_hash);
      if (!match) return res.status(400).json({ error: 'Current password is incorrect' });
      sets.push(`password_hash = $${idx++}`);
      vals.push(await bcrypt.hash(String(password), 12));
      sets.push('token_version = COALESCE(token_version, 0) + 1');
    }
    if (sets.length === 0) return res.status(400).json({ error: 'Nothing to update' });
    sets.push(`updated_at = NOW()`);
    vals.push(req.user.id);
    await execute(`UPDATE users SET ${sets.join(', ')} WHERE id = $${idx}`, vals);
    const updated = await queryOne('SELECT * FROM users WHERE id = $1', [req.user.id]);
    res.json({ user: sanitizeUser(updated) });
  } catch (err) { console.error('PUT /api/auth/profile error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/users
router.get('/admin/users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const users = await queryAll('SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users ORDER BY created_at DESC');
    res.json(users.map(coerceAdminUserRow));
  } catch (err) { console.error('GET /api/admin/users error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/users/:id
router.get('/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const user = await queryOne('SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = $1', [req.params.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(coerceAdminUserRow(user));
  } catch (err) { console.error('GET /api/admin/users/:id error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/users/:id
router.put('/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const target = await queryOne('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    const { name, role, approved, storage_limit_bytes, password } = req.body;
    const sets = []; const vals = []; let idx = 1;
    if (name !== undefined) { sets.push(`name = $${idx++}`); vals.push(String(name).trim()); }
    if (role !== undefined) { if (!['admin','user'].includes(role)) return res.status(400).json({ error: 'Invalid role' }); sets.push(`role = $${idx++}`); vals.push(role); }
    if (approved !== undefined) { sets.push(`approved = $${idx++}`); vals.push(approved ? 1 : 0); }
    if (storage_limit_bytes !== undefined) {
      const limit = parseInt(storage_limit_bytes, 10);
      if (isNaN(limit) || limit < 0) return res.status(400).json({ error: 'Invalid storage limit' });
      const poolCheck = await validateUserStorageLimit(req.params.id, limit);
      if (!poolCheck.ok) return res.status(400).json({ error: poolCheck.error });
      sets.push(`storage_limit_bytes = $${idx++}`); vals.push(limit);
    }
    if (password) {
      if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
      sets.push(`password_hash = $${idx++}`);
      vals.push(await bcrypt.hash(String(password), 12));
      sets.push('token_version = COALESCE(token_version, 0) + 1');
    }
    if (sets.length === 0) return res.status(400).json({ error: 'Nothing to update' });
    sets.push('updated_at = NOW()');
    vals.push(req.params.id);
    await execute(`UPDATE users SET ${sets.join(', ')} WHERE id = $${idx}`, vals);
    const updated = await queryOne('SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = $1', [req.params.id]);
    res.json(coerceAdminUserRow(updated));
  } catch (err) { console.error('PUT /api/admin/users/:id error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// DELETE /api/admin/users/:id
router.delete('/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const target = await queryOne('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
    await execute('DELETE FROM users WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) { console.error('DELETE /api/admin/users/:id error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/users/:id/approve
router.post('/admin/users/:id/approve', requireAuth, requireAdmin, async (req, res) => {
  try {
    const target = await queryOne('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    await execute('UPDATE users SET approved = 1, updated_at = NOW() WHERE id = $1', [req.params.id]);
    // Email user that their account was approved
    void sendEmailEvent('auth.account_approved', { to: target.email, template: 'accountApproved', data: { userName: target.name || target.email } });
    const updated = await queryOne('SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = $1', [req.params.id]);
    res.json(coerceAdminUserRow(updated));
  } catch (err) { console.error('POST /api/admin/users/:id/approve error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/users/:id/revoke
router.post('/admin/users/:id/revoke', requireAuth, requireAdmin, async (req, res) => {
  try {
    const target = await queryOne('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.role === 'admin') return res.status(400).json({ error: 'Cannot revoke admin access' });
    await execute('UPDATE users SET approved = 0, updated_at = NOW() WHERE id = $1', [req.params.id]);
    void sendEmailEvent('auth.account_rejected', {
      to: target.email_notify || target.email,
      template: 'securityNotice',
      data: {
        title: 'Your MaverNote access was revoked',
        message: 'An administrator revoked your MaverNote account access. Contact your workspace admin if you believe this was a mistake.',
      },
    });
    const updated = await queryOne('SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = $1', [req.params.id]);
    res.json(coerceAdminUserRow(updated));
  } catch (err) { console.error('POST /api/admin/users/:id/revoke error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

/**
 * GET /api/admin/users/:id/activity — support view of one user's work.
 *
 * Read-only by design: admins get enough context to help a user (which
 * workspaces they belong to, which projects exist, task counts and a recent
 * sample) without exposing full note/document bodies. Task titles are included
 * because a support request is usually "my task X isn't reminding me".
 */
router.get('/admin/users/:id/activity', requireAuth, requireAdmin, async (req, res) => {
  try {
    const user = await queryOne('SELECT id, email, name FROM users WHERE id = $1', [req.params.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const workspaces = await queryAll(
      `SELECT w.id, w.name, w.slug, wm.role, w.created_by = $1 AS is_owner
         FROM workspace_members wm
         JOIN workspaces w ON w.id = wm.workspace_id
        WHERE wm.user_id = $1
        ORDER BY w.name`,
      [user.id],
    );
    const wsIds = workspaces.map((w) => w.id);

    // Projects (categories of type 'project') across those workspaces, with task counts.
    const projects = wsIds.length
      ? await queryAll(
        `SELECT c.id, c.name, c.workspace_id,
                COUNT(t.id) AS task_count,
                COUNT(t.id) FILTER (WHERE t.status = 'Completed') AS completed_count
           FROM categories c
           LEFT JOIN tasks t ON t.category_id = c.id
          WHERE c.workspace_id = ANY($1::text[]) AND c.type = 'project'
          GROUP BY c.id, c.name, c.workspace_id
          ORDER BY c.name
          LIMIT 200`,
        [wsIds],
      )
      : [];

    // Tasks this user is actually connected to — assigned to them or created by
    // them — not every task in the workspace, which would be other people's data.
    const tasks = wsIds.length
      ? await queryAll(
        `SELECT t.id, t.task_number, t.title, t.status, t.priority, t.workspace_id,
                t.estimate_deadline, t.end_date, t.end_time, t.updated_at,
                t.created_by = $2 AS is_creator,
                jsonb_array_length(COALESCE(t.reminders, '[]'::jsonb)) AS reminder_count
           FROM tasks t
          WHERE t.workspace_id = ANY($1::text[])
            AND (t.created_by = $2 OR t.assigned_user_ids @> to_jsonb($2::text))
          ORDER BY t.updated_at DESC
          LIMIT 100`,
        [wsIds, user.id],
      )
      : [];

    const counts = wsIds.length
      ? await queryOne(
        `SELECT COUNT(*) AS total,
                COUNT(*) FILTER (WHERE status = 'Completed') AS completed,
                COUNT(*) FILTER (WHERE status != 'Completed') AS open
           FROM tasks
          WHERE workspace_id = ANY($1::text[])
            AND (created_by = $2 OR assigned_user_ids @> to_jsonb($2::text))`,
        [wsIds, user.id],
      )
      : { total: 0, completed: 0, open: 0 };

    res.json({
      user,
      workspaces: workspaces.map((w) => ({ ...w, is_owner: Boolean(w.is_owner) })),
      projects: projects.map((p) => ({
        ...p,
        task_count: Number(p.task_count) || 0,
        completed_count: Number(p.completed_count) || 0,
      })),
      tasks: tasks.map((t) => ({
        ...t,
        is_creator: Boolean(t.is_creator),
        reminder_count: Number(t.reminder_count) || 0,
      })),
      taskCounts: {
        total: Number(counts?.total) || 0,
        completed: Number(counts?.completed) || 0,
        open: Number(counts?.open) || 0,
      },
    });
  } catch (err) {
    console.error('GET /api/admin/users/:id/activity error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/admin/stats
router.get('/admin/stats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const totalUsers = Number((await queryOne('SELECT COUNT(*) as count FROM users')).count) || 0;
    const approvedUsers = Number((await queryOne('SELECT COUNT(*) as count FROM users WHERE approved = 1')).count) || 0;
    const pendingUsers = Number((await queryOne('SELECT COUNT(*) as count FROM users WHERE approved = 0 AND role != $1', ['admin'])).count) || 0;
    const adminCount = Number((await queryOne("SELECT COUNT(*) as count FROM users WHERE role = 'admin'")).count) || 0;
    const totalTasks = Number((await queryOne('SELECT COUNT(*) as count FROM tasks')).count) || 0;
    const totalDocs = Number((await queryOne('SELECT COUNT(*) as count FROM docs')).count) || 0;
    const totalCategories = Number((await queryOne('SELECT COUNT(*) as count FROM categories')).count) || 0;
    const totalShares = Number((await queryOne('SELECT COUNT(*) as count FROM shares')).count) || 0;
    const totalStorageUsed = Number((await queryOne('SELECT COALESCE(SUM(storage_used_bytes), 0) as total FROM users')).total) || 0;
    const recentLogins = await queryAll("SELECT id, email, name, role, last_login_at FROM users WHERE last_login_at IS NOT NULL ORDER BY last_login_at DESC LIMIT 10");
    const pool = await getStoragePoolSnapshot();
    res.json({
      totalUsers,
      approvedUsers,
      pendingUsers,
      adminCount,
      totalTasks,
      totalDocs,
      totalCategories,
      totalShares,
      totalStorageUsed,
      recentLogins,
      poolCapBytes: pool.poolCapBytes,
      poolAllocatedBytes: pool.poolAllocatedBytes,
      poolUsedBytes: pool.poolUsedBytes,
      diskTotalBytes: pool.diskTotalBytes,
      diskFreeBytes: pool.diskFreeBytes,
      diskPath: pool.diskPath,
      capSource: pool.capSource,
      poolFraction: pool.poolFraction,
    });
  } catch (err) { console.error('GET /api/admin/stats error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/email-events
router.get('/admin/email-events', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json({ events: await listEmailEvents() });
  } catch (err) {
    console.error('GET /api/admin/email-events error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/admin/email-events
router.put('/admin/email-events', requireAuth, requireAdmin, async (req, res) => {
  try {
    const updates = Array.isArray(req.body?.events) ? req.body.events : [];
    res.json({ events: await updateEmailEvents(updates) });
  } catch (err) {
    console.error('PUT /api/admin/email-events error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const emailStr = String(email).trim().toLowerCase();
    if (!(await checkForgotRateLimit(ip, emailStr))) return res.status(429).json({ error: 'Too many password reset requests. Please try again later.' });
    const user = await queryOne('SELECT id, name, email FROM users WHERE LOWER(email) = LOWER($1)', [emailStr]);
    if (!user) return res.json({ success: true, message: 'If that email exists, a reset link has been sent.' });
    await execute('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await execute('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)', [uuidv4(), user.id, tokenHash, expiresAt]);
    const resetUrl = frontendUrl(`/reset-password?token=${encodeURIComponent(rawToken)}`);
    // Do NOT log rawToken or resetUrl — the token is a bearer credential that can reset the account.
    void sendEmailEvent('auth.password_reset_requested', {
      to: user.email,
      template: 'passwordReset',
      data: { userName: user.name || user.email, resetUrl, expiryHours: 1 },
    });
    res.json({ success: true, message: 'If that email exists, a reset link has been sent.' });
  } catch (err) { console.error('POST /api/auth/forgot-password error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body || {};
    if (!token || !password) return res.status(400).json({ error: 'Token and password are required' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const row = await queryOne('SELECT * FROM password_reset_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()', [tokenHash]);
    if (!row) return res.status(400).json({ error: 'Invalid or expired reset token' });
    const newHash = await bcrypt.hash(String(password), 12);
    await transaction(async (client) => {
      await client.execute(
        'UPDATE users SET password_hash = $1, token_version = COALESCE(token_version, 0) + 1, updated_at = NOW() WHERE id = $2',
        [newHash, row.user_id]
      );
      await client.execute('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
    });
    const user = await queryOne('SELECT email, name FROM users WHERE id = $1', [row.user_id]);
    if (user?.email) {
      void sendEmailEvent('auth.password_changed', {
        to: user.email,
        template: 'securityNotice',
        data: {
          title: 'Your MaverNote password was changed',
          message: 'Your password was changed successfully. If you did not make this change, reset your password immediately and contact an admin.',
          actionUrl: frontendUrl('/forgot-password'),
          actionLabel: 'Secure Account',
        },
      });
    }
    res.json({ success: true, message: 'Password updated successfully. Please log in.' });
  } catch (err) { console.error('POST /api/auth/reset-password error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// 2FA / TOTP
router.post('/2fa/setup', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'API tokens cannot use 2FA' });
    const user = await queryOne('SELECT totp_enabled FROM users WHERE id = $1', [req.user.id]);
    if (user?.totp_enabled) return res.status(400).json({ error: '2FA is already enabled. Disable it first.' });
    const secret = speakeasy.generateSecret({ name: `MaverNote (${req.user.email})`, issuer: 'MaverNote', length: 20 });
    await execute('UPDATE users SET totp_secret = $1 WHERE id = $2', [secret.base32, req.user.id]);
    const qrDataUrl = await qrcode.toDataURL(secret.otpauth_url);
    res.json({ secret: secret.base32, otpauth_url: secret.otpauth_url, qr_code: qrDataUrl });
  } catch (err) { console.error('POST /api/auth/2fa/setup error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/2fa/verify-setup', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'API tokens cannot use 2FA' });
    const { code } = req.body || {};
    if (!code) return res.status(400).json({ error: 'TOTP code is required' });
    const user = await queryOne('SELECT totp_secret, totp_enabled FROM users WHERE id = $1', [req.user.id]);
    if (!user?.totp_secret) return res.status(400).json({ error: 'Run 2FA setup first' });
    if (user.totp_enabled) return res.status(400).json({ error: '2FA already enabled' });
    const valid = speakeasy.totp.verify({ secret: user.totp_secret, encoding: 'base32', token: String(code).replace(/\s/g, ''), window: 1 });
    if (!valid) return res.status(400).json({ error: 'Invalid TOTP code. Please try again.' });
    await execute('UPDATE users SET totp_enabled = 1, updated_at = NOW() WHERE id = $1', [req.user.id]);
    void sendEmailEvent('auth.two_factor_changed', {
      to: req.user.email,
      template: 'securityNotice',
      data: {
        title: 'Two-factor authentication enabled',
        message: 'Two-factor authentication was enabled for your MaverNote account.',
        actionUrl: frontendUrl('/settings'),
        actionLabel: 'Review Settings',
      },
    });
    res.json({ success: true, message: '2FA enabled successfully.' });
  } catch (err) { console.error('POST /api/auth/2fa/verify-setup error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/2fa/disable', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'API tokens cannot use 2FA' });
    const { password, code } = req.body || {};
    if (!password) return res.status(400).json({ error: 'Current password is required to disable 2FA' });
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!(await bcrypt.compare(String(password), user.password_hash))) return res.status(401).json({ error: 'Incorrect password' });
    if (user.totp_enabled) {
      if (!code) return res.status(400).json({ error: 'TOTP code is required to disable 2FA' });
      const valid = speakeasy.totp.verify({ secret: user.totp_secret, encoding: 'base32', token: String(code).replace(/\s/g, ''), window: 1 });
      if (!valid) return res.status(400).json({ error: 'Invalid TOTP code' });
    }
    await execute('UPDATE users SET totp_secret = NULL, totp_enabled = 0, updated_at = NOW() WHERE id = $1', [req.user.id]);
    void sendEmailEvent('auth.two_factor_changed', {
      to: user.email,
      template: 'securityNotice',
      data: {
        title: 'Two-factor authentication disabled',
        message: 'Two-factor authentication was disabled for your MaverNote account. If this was not you, change your password immediately.',
        actionUrl: frontendUrl('/settings'),
        actionLabel: 'Review Settings',
      },
    });
    res.json({ success: true, message: '2FA disabled.' });
  } catch (err) { console.error('POST /api/auth/2fa/disable error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/2fa/verify', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!(await checkTotpVerifyRateLimit(ip))) {
      return res.status(429).json({ error: 'Too many verification attempts. Please try again later.' });
    }
    const { temp_token, code } = req.body || {};
    if (!temp_token || !code) return res.status(400).json({ error: 'temp_token and code required' });
    let decoded;
    try { decoded = jwt.verify(temp_token, JWT_SECRET + ':2fa_pending'); } catch { return res.status(400).json({ error: 'Invalid or expired 2FA session. Please log in again.' }); }
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [decoded.sub]);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!user.approved && user.role !== 'admin') return res.status(403).json({ error: 'Account pending approval' });
    const valid = speakeasy.totp.verify({ secret: user.totp_secret, encoding: 'base32', token: String(code).replace(/\s/g, ''), window: 1 });
    if (!valid) {
      await recordTotpVerifyFailure(ip);
      return res.status(400).json({ error: 'Invalid authenticator code' });
    }
    await totpLimiter.reset(ip);
    const token = signToken(user);
    const payload = jwt.decode(token);
    await execute('UPDATE users SET last_login_at = $1 WHERE id = $2', [new Date().toISOString(), user.id]);
    try { await claimWorkspaceInvitesForUser(String(user.email).trim().toLowerCase(), user.id); } catch (e) { console.error('[auth] claimWorkspaceInvitesForUser:', e.message); }
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json({ user: sanitizeUser(user), tokenExpiresAt: payload.exp });
  } catch (err) { console.error('POST /api/auth/2fa/verify error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// GDPR: Data Export & Account Deletion
router.get('/me/export', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'Not available for API tokens' });
    if (!(await checkExportRateLimit(req.user.id))) return res.status(429).json({ error: 'Export rate limit reached. You can export your data up to 3 times per hour.' });
    const userId = req.user.id;
    const user = await queryOne('SELECT id, email, name, role, created_at, last_login_at, timezone FROM users WHERE id = $1', [userId]);
    const workspaces = await queryAll('SELECT w.* FROM workspaces w INNER JOIN workspace_members wm ON wm.workspace_id = w.id WHERE wm.user_id = $1', [userId]);
    const tasks = await queryAll('SELECT * FROM tasks WHERE workspace_id IN (SELECT workspace_id FROM workspace_members WHERE user_id = $1)', [userId]);
    const docs = await queryAll('SELECT * FROM docs WHERE workspace_id IN (SELECT workspace_id FROM workspace_members WHERE user_id = $1)', [userId]);
    const comments = await queryAll('SELECT * FROM task_comments WHERE user_id = $1', [userId]);
    const timeEntries = await queryAll('SELECT * FROM time_entries WHERE user_id = $1', [userId]);
    const activity = await queryAll('SELECT * FROM activity_log WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1000', [userId]);
    const export_data = { exported_at: new Date().toISOString(), user, workspaces, tasks, docs, comments, time_entries: timeEntries, activity_log: activity };
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="mavernote_export_${userId}.json"`);
    res.json(export_data);
  } catch (err) { console.error('GET /api/auth/me/export error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

router.delete('/me', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'Not available for API tokens' });
    const { password } = req.body || {};
    if (!password) return res.status(400).json({ error: 'Current password required to confirm account deletion' });
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.role === 'admin') return res.status(400).json({ error: 'Admins cannot self-delete. Ask another admin to remove this account.' });
    if (!(await bcrypt.compare(String(password), user.password_hash))) return res.status(401).json({ error: 'Incorrect password' });
    const ownedWorkspaces = await queryAll("SELECT workspace_id FROM workspace_members WHERE user_id = $1 AND role = 'owner'", [req.user.id]);
    void sendEmailEvent('auth.account_deleted', {
      to: user.email_notify || user.email,
      template: 'securityNotice',
      data: {
        title: 'Your MaverNote account was deleted',
        message: 'Your account deletion request was processed. Your personal access has been removed from MaverNote.',
      },
    });
    await transaction(async (client) => {
      for (const { workspace_id } of ownedWorkspaces) await client.execute('DELETE FROM workspaces WHERE id = $1', [workspace_id]);
      await client.execute('DELETE FROM workspace_members WHERE user_id = $1', [req.user.id]);
      await client.execute('DELETE FROM users WHERE id = $1', [req.user.id]);
    });
    res.clearCookie(COOKIE_NAME, { path: '/', sameSite: 'strict', secure: isSecureContext, httpOnly: true });
    res.json({ success: true, message: 'Account and all associated data have been permanently deleted.' });
  } catch (err) { console.error('DELETE /api/auth/me error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = {
  authRouter: router,
  requireAuth,
  requireAdmin,
  parseCookieToken,
  COOKIE_NAME,
  jwtTokenVersionMatches,
};
