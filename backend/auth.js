const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const speakeasy = require('speakeasy');
const qrcode = require('qrcode');
const { v4: uuidv4 } = require('uuid');
const { queryOne, queryAll, execute, transaction, generateSlug, findUniqueUserSlug } = require('./database');
const { claimWorkspaceInvitesForUser } = require('./workspace-invites');
const { validateUserStorageLimit, defaultStorageLimitForNewUser, getStoragePoolSnapshot } = require('./storage-pool');

const router = express.Router();

// JWT signing must use JWT_SECRET only — never reuse AUTH_TOKEN (static API bearer) as a signing key
const JWT_SECRET = process.env.JWT_SECRET || 'mavernote-jwt-secret-change-me';
if (JWT_SECRET === 'mavernote-jwt-secret-change-me') {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[SECURITY FATAL] JWT_SECRET must be set in production! Refusing to start with default secret.');
  }
  console.warn('[SECURITY WARNING] JWT_SECRET is using the default fallback value. Set JWT_SECRET env var!');
}
const JWT_EXPIRES_IN = '7d';

const COOKIE_NAME = 'auth_token';
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const isSecureContext = process.env.COOKIE_SECURE === 'true';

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

const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) { loginAttempts.set(ip, { count: 0, resetAt: now + LOGIN_WINDOW_MS }); return true; }
  return entry.count < LOGIN_MAX_ATTEMPTS;
}
function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) { loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS }); }
  else entry.count++;
}
function clearLoginAttempts(ip) { loginAttempts.delete(ip); }
const _loginCleanupInterval = setInterval(() => { const now = Date.now(); for (const [ip, e] of loginAttempts) { if (now > e.resetAt) loginAttempts.delete(ip); } }, 30 * 60 * 1000);
if (_loginCleanupInterval.unref) _loginCleanupInterval.unref(); // Don't prevent process exit

function signToken(user) {
  const tv = Number(user.token_version ?? 0);
  return jwt.sign({ sub: user.id, email: user.email, role: user.role, tv }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}
/** Strip secrets and session internals from DB rows — safe for JSON responses. */
function sanitizeUser(u) {
  const { password_hash, token_version: _tv, _tokenExp: _te, ...safe } = u;
  return safe;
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

// Rate limiting for register and forgot-password
const registerAttempts = new Map();
const REGISTER_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const REGISTER_MAX_ATTEMPTS = 5;
function checkRegisterRateLimit(ip) {
  const now = Date.now();
  const entry = registerAttempts.get(ip);
  if (!entry || now > entry.resetAt) { registerAttempts.set(ip, { count: 1, resetAt: now + REGISTER_WINDOW_MS }); return true; }
  entry.count++;
  return entry.count <= REGISTER_MAX_ATTEMPTS;
}
const forgotAttempts = new Map();
const FORGOT_WINDOW_MS = 15 * 60 * 1000;
const FORGOT_MAX_ATTEMPTS = 5;
function checkForgotRateLimit(ip) {
  const now = Date.now();
  const entry = forgotAttempts.get(ip);
  if (!entry || now > entry.resetAt) { forgotAttempts.set(ip, { count: 1, resetAt: now + FORGOT_WINDOW_MS }); return true; }
  entry.count++;
  return entry.count <= FORGOT_MAX_ATTEMPTS;
}
const _registerForgotCleanupInterval = setInterval(() => { const now = Date.now(); for (const [ip, e] of registerAttempts) { if (now > e.resetAt) registerAttempts.delete(ip); } for (const [ip, e] of forgotAttempts) { if (now > e.resetAt) forgotAttempts.delete(ip); } }, 30 * 60 * 1000);
if (_registerForgotCleanupInterval.unref) _registerForgotCleanupInterval.unref();

const totpVerifyAttempts = new Map();
const TOTP_WINDOW_MS = 15 * 60 * 1000;
const TOTP_MAX_ATTEMPTS = 15;
function checkTotpVerifyRateLimit(ip) {
  const now = Date.now();
  const entry = totpVerifyAttempts.get(ip);
  if (!entry || now > entry.resetAt) { totpVerifyAttempts.set(ip, { count: 0, resetAt: now + TOTP_WINDOW_MS }); return true; }
  return entry.count < TOTP_MAX_ATTEMPTS;
}
function recordTotpVerifyFailure(ip) {
  const now = Date.now();
  const entry = totpVerifyAttempts.get(ip);
  if (!entry || now > entry.resetAt) { totpVerifyAttempts.set(ip, { count: 1, resetAt: now + TOTP_WINDOW_MS }); }
  else entry.count++;
}
const _totpCleanupInterval = setInterval(() => { const now = Date.now(); for (const [ip, e] of totpVerifyAttempts) { if (now > e.resetAt) totpVerifyAttempts.delete(ip); } }, 30 * 60 * 1000);
if (_totpCleanupInterval.unref) _totpCleanupInterval.unref();

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRegisterRateLimit(ip)) return res.status(429).json({ error: 'Too many registration attempts. Please try again later.' });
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
    await execute(
      'INSERT INTO users (id, email, password_hash, name, slug, role, approved, storage_limit_bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, emailStr, hash, displayName, userSlug, 'user', 0, storageLimitBytes]
    );
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [id]);
    try { await claimWorkspaceInvitesForUser(emailStr, id); } catch (e) { console.error('[auth] claimWorkspaceInvitesForUser:', e.message); }
    res.status(201).json({ user: sanitizeUser(user), message: 'Account created. Awaiting admin approval.' });
  } catch (err) { console.error('POST /api/auth/register error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkLoginRateLimit(ip)) return res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes before trying again.' });
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const user = await queryOne('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [String(email).trim()]);
    if (!user || !(await bcrypt.compare(String(password), user.password_hash))) { recordFailedLogin(ip); return res.status(401).json({ error: 'Invalid email or password' }); }
    if (!user.approved && user.role !== 'admin') return res.status(403).json({ error: 'Account pending approval. Please wait for admin to approve your access.' });
    clearLoginAttempts(ip);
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
  try {
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'API tokens cannot use WebSocket' });
    // token_version is already on req.user from requireAuth (no extra DB query needed)
    const tv = typeof req.user.token_version === 'number' ? req.user.token_version : Number(req.user.token_version ?? 0);
    if (!Number.isFinite(tv)) {
      console.error('GET /api/auth/ws-ticket: invalid token_version on req.user:', req.user.token_version);
      return res.status(500).json({ error: 'Internal server error: invalid session state' });
    }
    let ticket;
    try {
      ticket = jwt.sign(
        { sub: req.user.id, email: req.user.email, role: req.user.role, tv },
        JWT_SECRET,
        { expiresIn: '5m' },
      );
    } catch (signErr) {
      console.error('GET /api/auth/ws-ticket jwt.sign error:', signErr);
      return res.status(500).json({ error: 'Failed to create session ticket' });
    }
    res.json({ ticket });
  } catch (err) {
    console.error('GET /api/auth/ws-ticket error:', err);
    res.status(500).json({ error: 'Internal server error' });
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
    const updated = await queryOne('SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = $1', [req.params.id]);
    res.json(coerceAdminUserRow(updated));
  } catch (err) { console.error('POST /api/admin/users/:id/revoke error:', err); res.status(500).json({ error: 'Internal server error' }); }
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

// Password Reset
function createMailTransport() {
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || user;
  if (!host || !user || !pass) return null;
  return { transport: nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } }), from };
}

// POST /api/auth/forgot-password
router.post('/forgot-password', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkForgotRateLimit(ip)) return res.status(429).json({ error: 'Too many password reset requests. Please try again later.' });
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const emailStr = String(email).trim().toLowerCase();
    const user = await queryOne('SELECT id, name, email FROM users WHERE LOWER(email) = LOWER($1)', [emailStr]);
    if (!user) return res.json({ success: true, message: 'If that email exists, a reset link has been sent.' });
    await execute('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await execute('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)', [uuidv4(), user.id, tokenHash, expiresAt]);
    const frontendOrigin = process.env.FRONTEND_URL || 'http://localhost:3000';
    const resetUrl = `${frontendOrigin}/reset-password?token=${rawToken}`;
    const mailer = createMailTransport();
    if (mailer) {
      try {
        await mailer.transport.sendMail({
          from: mailer.from, to: user.email,
          subject: 'Reset your MaverNote password',
          text: `Hi ${user.name || user.email},\n\nClick the link below to reset your password (valid for 1 hour):\n${resetUrl}\n\nIf you did not request this, please ignore this email.`,
          html: `<p>Hi ${(user.name || user.email).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')},</p><p>Click below to reset your password (valid for 1 hour):</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you did not request this, please ignore this email.</p>`,
        });
      } catch (mailErr) { console.error('[Auth] Failed to send reset email:', mailErr); }
    } else {
      console.log(`[Auth][DEV] Password reset link generated for ${user.email}`);
      console.log(`[Auth][DEV] Reset URL: ${resetUrl}`);
    }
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
    res.json({ success: true, message: '2FA disabled.' });
  } catch (err) { console.error('POST /api/auth/2fa/disable error:', err); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/2fa/verify', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkTotpVerifyRateLimit(ip)) {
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
      recordTotpVerifyFailure(ip);
      return res.status(400).json({ error: 'Invalid authenticator code' });
    }
    totpVerifyAttempts.delete(ip);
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
