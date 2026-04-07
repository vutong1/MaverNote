const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || process.env.AUTH_TOKEN || 'mavernote-jwt-secret-change-me';
const JWT_EXPIRES_IN = '7d';

// ── Cookie auth helpers ─────────────────────────────────────────────────────
const COOKIE_NAME = 'auth_token';
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days in ms
// Set COOKIE_SECURE=true in your .env / docker-compose on production (HTTPS) deployments.
// Defaults to false so that http://localhost testing works out of the box.
const isSecureContext = process.env.COOKIE_SECURE === 'true';

function cookieOptions() {
  return {
    httpOnly: true,
    secure: isSecureContext,
    sameSite: 'strict',
    path: '/',
    maxAge: COOKIE_MAX_AGE_MS,
  };
}

/** Parse the auth cookie value from a raw Cookie header string. */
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

// ── In-memory login rate limiter ────────────────────────────────────────────
// Tracks failed login attempts per IP. Allows 10 attempts per 15-minute window.
const loginAttempts = new Map(); // ip -> { count, resetAt }
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 0, resetAt: now + LOGIN_WINDOW_MS });
    return true; // allowed
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) return false; // blocked
  return true;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count++;
  }
}

function clearLoginAttempts(ip) {
  loginAttempts.delete(ip);
}

// Purge stale entries every 30 minutes to prevent memory leak
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of loginAttempts) {
    if (now > entry.resetAt) loginAttempts.delete(ip);
  }
}, 30 * 60 * 1000);

function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function sanitizeUser(u) {
  const { password_hash, ...safe } = u;
  return safe;
}

// ── POST /api/auth/register ─────────────────────────────────────────────────
router.post('/register', (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const emailStr = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr))
      return res.status(400).json({ error: 'Invalid email format' });
    if (String(password).length < 6)
      return res.status(400).json({ error: 'Password must be at least 6 characters' });

    const existing = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(emailStr);
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const id = uuidv4();
    const hash = bcrypt.hashSync(String(password), 12);
    db.prepare(
      'INSERT INTO users (id, email, password_hash, name, role, approved) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, emailStr, hash, (name || '').trim() || emailStr.split('@')[0], 'user', 0);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    res.status(201).json({ user: sanitizeUser(user), message: 'Account created. Awaiting admin approval.' });
  } catch (err) {
    console.error('POST /api/auth/register error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── POST /api/auth/login ────────────────────────────────────────────────────
router.post('/login', (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkLoginRateLimit(ip)) {
      return res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes before trying again.' });
    }

    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(String(email).trim());
    if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
      recordFailedLogin(ip);
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (!user.approved && user.role !== 'admin') {
      return res.status(403).json({ error: 'Account pending approval. Please wait for admin to approve your access.' });
    }
    clearLoginAttempts(ip);
    db.prepare('UPDATE users SET last_login_at = datetime(?) WHERE id = ?').run(new Date().toISOString(), user.id);

    const token = signToken(user);
    const payload = jwt.decode(token);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json({ user: sanitizeUser(user), tokenExpiresAt: payload.exp });
  } catch (err) {
    console.error('POST /api/auth/login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Auth middleware ──────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  let token = null;
  if (auth && auth.startsWith('Bearer ')) {
    token = auth.slice(7);
  } else {
    // Fall back to httpOnly cookie
    token = parseCookieToken(req.headers.cookie);
  }
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  // Support legacy AUTH_TOKEN (API token)
  if (process.env.AUTH_TOKEN && token === process.env.AUTH_TOKEN) {
    req.user = { id: '__api_token__', role: 'admin', email: 'api-token' };
    return next();
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.sub);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!user.approved && user.role !== 'admin') return res.status(403).json({ error: 'Account pending approval' });
    req.user = sanitizeUser(user);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// ── GET /api/auth/me ────────────────────────────────────────────────────────
router.get('/me', requireAuth, (req, res) => {
  // Also return token expiry so frontend can schedule silent refresh
  const rawToken = parseCookieToken(req.headers.cookie) ||
    (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
  let tokenExpiresAt = null;
  if (rawToken && rawToken !== process.env.AUTH_TOKEN) {
    try { tokenExpiresAt = jwt.decode(rawToken)?.exp ?? null; } catch { /* ignore */ }
  }
  res.json({ user: req.user, tokenExpiresAt });
});

// ── POST /api/auth/refresh ──────────────────────────────────────────────────
// Silent token renewal: accepts existing (non-expired) cookie JWT, sets a fresh cookie.
router.post('/refresh', requireAuth, (req, res) => {
  try {
    if (req.user.id === '__api_token__') {
      return res.status(400).json({ error: 'API tokens cannot be refreshed' });
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!user) return res.status(401).json({ error: 'User not found' });
    const token = signToken(user);
    const payload = jwt.decode(token);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json({ user: sanitizeUser(user), tokenExpiresAt: payload.exp });
  } catch (err) {
    console.error('POST /api/auth/refresh error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── POST /api/auth/logout ───────────────────────────────────────────────────
router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/', sameSite: 'strict', secure: isSecureContext, httpOnly: true });
  res.json({ success: true });
});

// ── PUT /api/auth/profile ───────────────────────────────────────────────────
router.put('/profile', requireAuth, (req, res) => {
  try {
    const { name, password } = req.body;
    if (req.user.id === '__api_token__') return res.status(400).json({ error: 'Cannot update API token profile' });
    const sets = [];
    const vals = [];
    if (name !== undefined) {
      const n = String(name).trim();
      if (n.length > 100) return res.status(400).json({ error: 'Name too long' });
      sets.push('name = ?');
      vals.push(n);
    }
    if (password) {
      if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
      sets.push('password_hash = ?');
      vals.push(bcrypt.hashSync(String(password), 12));
    }
    if (sets.length === 0) return res.status(400).json({ error: 'Nothing to update' });
    sets.push("updated_at = datetime(?)");
    vals.push(new Date().toISOString());
    vals.push(req.user.id);
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    console.error('PUT /api/auth/profile error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// Admin routes
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /api/admin/users ────────────────────────────────────────────────────
router.get('/admin/users', requireAuth, requireAdmin, (req, res) => {
  try {
    const users = db.prepare(
      'SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users ORDER BY created_at DESC'
    ).all();
    res.json(users);
  } catch (err) {
    console.error('GET /api/admin/users error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET /api/admin/users/:id ────────────────────────────────────────────────
router.get('/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const user = db.prepare(
      'SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = ?'
    ).get(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (err) {
    console.error('GET /api/admin/users/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PUT /api/admin/users/:id ────────────────────────────────────────────────
router.put('/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found' });
    const { name, role, approved, storage_limit_bytes, password } = req.body;
    const sets = [];
    const vals = [];
    if (name !== undefined) { sets.push('name = ?'); vals.push(String(name).trim()); }
    if (role !== undefined) {
      if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
      sets.push('role = ?'); vals.push(role);
    }
    if (approved !== undefined) { sets.push('approved = ?'); vals.push(approved ? 1 : 0); }
    if (storage_limit_bytes !== undefined) {
      const limit = parseInt(storage_limit_bytes, 10);
      if (isNaN(limit) || limit < 0) return res.status(400).json({ error: 'Invalid storage limit' });
      sets.push('storage_limit_bytes = ?'); vals.push(limit);
    }
    if (password) {
      if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
      sets.push('password_hash = ?'); vals.push(bcrypt.hashSync(String(password), 12));
    }
    if (sets.length === 0) return res.status(400).json({ error: 'Nothing to update' });
    sets.push("updated_at = datetime(?)");
    vals.push(new Date().toISOString());
    vals.push(req.params.id);
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    const updated = db.prepare(
      'SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = ?'
    ).get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('PUT /api/admin/users/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── DELETE /api/admin/users/:id ─────────────────────────────────────────────
router.delete('/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
    db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/admin/users/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── POST /api/admin/users/:id/approve ───────────────────────────────────────
router.post('/admin/users/:id/approve', requireAuth, requireAdmin, (req, res) => {
  try {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found' });
    db.prepare("UPDATE users SET approved = 1, updated_at = datetime(?) WHERE id = ?").run(new Date().toISOString(), req.params.id);
    const updated = db.prepare(
      'SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = ?'
    ).get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('POST /api/admin/users/:id/approve error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── POST /api/admin/users/:id/revoke ────────────────────────────────────────
router.post('/admin/users/:id/revoke', requireAuth, requireAdmin, (req, res) => {
  try {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.role === 'admin') return res.status(400).json({ error: 'Cannot revoke admin access' });
    db.prepare("UPDATE users SET approved = 0, updated_at = datetime(?) WHERE id = ?").run(new Date().toISOString(), req.params.id);
    const updated = db.prepare(
      'SELECT id, email, name, role, approved, storage_used_bytes, storage_limit_bytes, last_login_at, created_at, updated_at FROM users WHERE id = ?'
    ).get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('POST /api/admin/users/:id/revoke error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET /api/admin/stats ────────────────────────────────────────────────────
router.get('/admin/stats', requireAuth, requireAdmin, (req, res) => {
  try {
    const totalUsers = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
    const approvedUsers = db.prepare('SELECT COUNT(*) as count FROM users WHERE approved = 1').get().count;
    const pendingUsers = db.prepare('SELECT COUNT(*) as count FROM users WHERE approved = 0 AND role != ?').get('admin').count;
    const adminCount = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get().count;
    const totalTasks = db.prepare('SELECT COUNT(*) as count FROM tasks').get().count;
    const totalDocs = db.prepare('SELECT COUNT(*) as count FROM docs').get().count;
    const totalCategories = db.prepare('SELECT COUNT(*) as count FROM categories').get().count;
    const totalShares = db.prepare('SELECT COUNT(*) as count FROM shares').get().count;
    const totalStorageUsed = db.prepare('SELECT COALESCE(SUM(storage_used_bytes), 0) as total FROM users').get().total;
    const recentLogins = db.prepare(
      "SELECT id, email, name, role, last_login_at FROM users WHERE last_login_at IS NOT NULL ORDER BY last_login_at DESC LIMIT 10"
    ).all();
    res.json({
      totalUsers, approvedUsers, pendingUsers, adminCount,
      totalTasks, totalDocs, totalCategories, totalShares,
      totalStorageUsed, recentLogins,
    });
  } catch (err) {
    console.error('GET /api/admin/stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = { authRouter: router, requireAuth, requireAdmin, parseCookieToken, COOKIE_NAME };
