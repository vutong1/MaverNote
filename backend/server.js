require('dotenv').config();
const fs = require('fs');
const path = require('path');
const sanitizeHtml = require('sanitize-html');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const nodemailer = require('nodemailer');
const db = require('./database');
const { generateSlug, findUniqueUserSlug, findUniqueWorkspaceSlug } = require('./database');
const { v4: uuidv4 } = require('uuid');
const {
  runAiChat,
  runAiChatStream,
  getAiConfig,
  setAiConfig,
  getTools,
  getFinanceTools,
  getRelationshipTools,
  getAssetsTools,
  getFocusModeTools,
  buildSystemPrompt,
  buildFinanceSystemPrompt,
  buildRelationshipSystemPrompt,
  buildAssetsSystemPrompt,
  buildFocusModeSystemPrompt,
  pickRuntimeConfig,
  runSuggestTaskSchedules,
} = require('./ai-agent');
const { parseTaskRow, normalizeRemindersForStore, normalizeTaskDateForStore } = require('./task-parse');
const { attachNotificationRoutes, startReminderScheduler } = require('./notification-scheduler');
const {
  attachTelegramConnectorRoutes,
  startTelegramConnectorWorkers,
} = require('./telegram-connector');
const { normalizeShareScope } = require('./share-scope');
const { startAutoBackup, runBackup, BACKUP_DIR } = require('./backup-scheduler');
const {
  generateQuizWithAI,
  generateFlashcardsWithAI,
  sm2Update: studySm2Update,
  cardRow: studyCardRow,
  deckRow: studyDeckRow,
  quizSetRow: studyQuizSetRow,
  questionRow: studyQuestionRow,
  subjectRow: studySubjectRow,
  nodeRow: studyNodeRow,
} = require('./study-ai-tools');
const { authRouter, requireAuth, requireAdmin } = require('./auth');
const { attachBillingRoutes } = require('./billing');

function restrictApiTokenToAdminRoutes(req, res, next) {
  if (req.user?.id !== '__api_token__') return next();
  // Secure default: static token may only call admin/system routes unless explicitly disabled
  if (process.env.AUTH_TOKEN_RESTRICT_TO_ADMIN === 'false') return next();
  const p = req.path || '';
  if (p.startsWith('/admin/') || p.startsWith('/system/')) return next();
  return res.status(403).json({
    error: 'Static API token is restricted to /api/admin/* and /api/system/* (set AUTH_TOKEN_RESTRICT_TO_ADMIN=false to allow all routes).',
  });
}
const { attachWebSocket, broadcastEntityChange: _rawBroadcastEntityChange } = require('./websocket');
const cache = require('./cache');
const rateLimitStore = require('./rate-limit-store');
const { logPoolConfigOnce } = require('./storage-pool');
const workspaceInvites = require('./workspace-invites');
const { sendEmailEvent } = require('./email-events');
const { attachFocusModeRoutes } = require('./focus-mode-routes');

function appUrl(pathname) {
  return `${String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')}${pathname}`;
}

async function getWorkspaceOpenUrl(workspaceId) {
  const ws = await db.queryOne(
    `SELECT w.name, w.slug, u.slug AS owner_slug
     FROM workspaces w
     LEFT JOIN users u ON u.id = w.created_by
     WHERE w.id = $1`,
    [workspaceId]
  );
  const path = ws?.slug && ws?.owner_slug
    ? `/workspace/${encodeURIComponent(ws.owner_slug)}/${encodeURIComponent(ws.slug)}`
    : '/workspaces';
  return { workspace: ws, url: appUrl(path) };
}

function normalizeIdArray(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function sendTaskEmailToUsers(eventKey, userIds, task, title, message) {
  const ids = Array.from(new Set((userIds || []).map(String).filter(Boolean)));
  if (ids.length === 0) return;
  const users = await db.queryAll(
    'SELECT id, email, email_notify FROM users WHERE id = ANY($1::text[])',
    [ids]
  );
  if (users.length === 0) return;
  const { workspace, url } = await getWorkspaceOpenUrl(task.workspace_id);
  const recipients = users.map(u => u.email_notify || u.email).filter(Boolean);
  if (recipients.length === 0) return;
  void sendEmailEvent(eventKey, {
    to: recipients,
    template: 'taskUpdate',
    data: {
      title,
      message,
      taskTitle: task.title || 'Task',
      workspaceName: workspace?.name || '',
      openUrl: url,
    },
  });
}

// Warn prominently if JWT_SECRET is missing in non-production (auth.js refuses default secret in production)
if (!process.env.JWT_SECRET && process.env.NODE_ENV !== 'production') {
  console.warn(
    '[SECURITY WARNING] JWT_SECRET is not set. Development mode uses a default signing secret — set JWT_SECRET for realistic testing.'
  );
}

// Warn if Postgres is likely running with the default "mavernote" password.
// This does NOT exit — rotating the DB password requires a maintenance window.
// Prioritise staying up over a forced crash; the operator sees this in logs.
{
  const _pgPass = process.env.POSTGRES_PASSWORD || '';
  const _dbUrl  = process.env.DATABASE_URL || '';
  if (_pgPass === 'mavernote' || (!_pgPass && _dbUrl.includes(':mavernote@'))) {
    console.error('[SECURITY WARNING] PostgreSQL is using the default password "mavernote". Rotate POSTGRES_PASSWORD as soon as possible!');
  }
}

// BACKUP_TOKEN guards the /api/system/backup/download endpoint — require ≥ 32 chars
const _backupToken = process.env.BACKUP_TOKEN;
if (_backupToken && _backupToken.length < 32) {
  console.warn(`[SECURITY WARNING] BACKUP_TOKEN is only ${_backupToken.length} characters — use at least 32 random characters.`);
}

// Wrap broadcastEntityChange to also invalidate Redis cache
function broadcastEntityChange(workspaceId, entityType, action, entityId, payload) {
  // Invalidate relevant cache keys on any mutation
  if (entityType === 'category') {
    cache.delPattern(`categories:${workspaceId}:*`);
  } else if (entityType === 'task') {
    cache.del(`stats:${workspaceId}`);
  } else if (entityType === 'tag') {
    cache.del(`tags:${workspaceId}`);
  } else if (entityType === 'sprint') {
    cache.delPattern(`sprints:${workspaceId}:*`);
  }
  return _rawBroadcastEntityChange(workspaceId, entityType, action, entityId, payload);
}

const app = express();
// Trust exactly one proxy hop (Nginx/Cloudflare). Using `true` lets clients spoof X-Forwarded-For.
app.set('trust proxy', 1);
const PORT = 4000;

function safeJsonParse(str, fallback) {
  if (str !== null && typeof str === 'object') return str;
  try { return JSON.parse(str); } catch { return fallback; }
}

// SQL Injection Protection: Whitelist allowed fields for dynamic UPDATE queries
const ALLOWED_UPDATE_FIELDS = {
  workspaces: new Set(['name', 'description', 'color', 'icon', 'slug', 'updated_at']),
  // categories schema: id, name, type, parent_id, sort_order, workspace_id, created_at
  categories: new Set(['name', 'type', 'sort_order', 'parent_id']),
  // tasks schema: all updatable columns (workspace_id and task_number are intentionally excluded)
  tasks: new Set(['title', 'description', 'status', 'priority', 'category_id', 'parent_task_id', 'work_for', 'assignees', 'start_date', 'end_date', 'start_time', 'end_time', 'start_datetime', 'end_datetime', 'estimate_deadline', 'notes', 'result', 'custom_fields', 'reminders', 'sort_order', 'sprint_id', 'assigned_user_ids', 'time_to_do', 'overdue', 'documents', 'external_links', 'recurrence', 'updated_at']),
  docs: new Set(['title', 'content', 'category_id', 'parent_id', 'sort_order', 'updated_at']),
  sprints: new Set(['name', 'goal', 'start_date', 'end_date', 'status', 'updated_at']),
  notes: new Set(['title', 'content', 'icon', 'cover_url', 'parent_id', 'sort_order', 'is_favorite', 'is_archived', 'type', 'updated_at']),
  users: new Set(['timezone', 'email_notify'])
};

function validateUpdateFields(tableName, fieldNames) {
  const allowed = ALLOWED_UPDATE_FIELDS[tableName];
  if (!allowed) throw new Error(`No whitelist defined for table: ${tableName}`);
  for (const field of fieldNames) {
    if (!allowed.has(field)) {
      throw Object.assign(new Error(`Invalid field for ${tableName}: ${field}`), { httpStatus: 400 });
    }
  }
}

// Allowlist-based HTML sanitizer for user-generated rich-text (comments, etc.)
// Strips all event handlers, javascript: URIs, and unknown tags/attributes.
const SANITIZE_OPTIONS = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'span', 'details', 'summary', 'mark', 'del', 'ins', 'sup', 'sub', 's', 'u']),
  allowedAttributes: {
    ...sanitizeHtml.defaults.allowedAttributes,
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    span: ['class', 'style'],
    '*': ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  disallowedTagsMode: 'discard',
};
function sanitizeCommentHtml(html) {
  if (!html) return '';
  return sanitizeHtml(String(html).slice(0, 50000), SANITIZE_OPTIONS);
}

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

if (allowedOrigins.length === 0 && process.env.NODE_ENV === 'production') {
  console.error('[SECURITY FATAL] CORS_ALLOWED_ORIGINS must be set in production! Set it to your frontend URL (e.g. https://app.example.com). Refusing to start with open CORS.');
  process.exit(1);
}
if (allowedOrigins.length === 0) {
  console.warn('[SECURITY WARNING] CORS_ALLOWED_ORIGINS is not set — all origins are allowed. Set this env var in production!');
}

const corsOptions = {
  origin(origin, callback) {
    // Server-to-server / same-origin requests have no Origin header — always allow.
    if (!origin) return callback(null, true);
    // Dev: allow all when list is empty (already warned above)
    if (allowedOrigins.length === 0) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true, // Required so browsers include / accept the httpOnly auth cookie
};

app.use(cors(corsOptions));
app.options('/{*path}', cors(corsOptions));
app.use(express.json({ limit: '2mb' }));

// ── CSRF protection — Double Submit Cookie (HMAC-signed) ─────────────────────────────────
// The SOP prevents cross-origin JS from reading the _csrf cookie, so an attacker can't
// obtain the token to echo back in the header. Belt-and-suspenders over SameSite=strict.
{
  const crypto = require('crypto');
  const _CSRF_COOKIE = '_csrf';
  const _CSRF_HEADER = 'x-csrf-token';
  const _CSRF_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const _CSRF_SECURE = process.env.COOKIE_SECURE !== 'false';
  // Derive a CSRF-specific secret from JWT_SECRET with a domain separator.
  const _CSRF_SECRET = crypto
    .createHash('sha256')
    .update('csrf:' + (process.env.JWT_SECRET || 'mavernote-jwt-secret-change-me'))
    .digest();

  function _makeCsrfToken() {
    const rand = crypto.randomBytes(32);
    const sig = crypto.createHmac('sha256', _CSRF_SECRET).update(rand).digest();
    return Buffer.concat([rand, sig]).toString('base64url');
  }

  function _verifyCsrfToken(token) {
    try {
      const buf = Buffer.from(String(token), 'base64url');
      if (buf.length !== 64) return false;
      const rand = buf.subarray(0, 32);
      const sig  = buf.subarray(32);
      const expected = crypto.createHmac('sha256', _CSRF_SECRET).update(rand).digest();
      return crypto.timingSafeEqual(sig, expected);
    } catch { return false; }
  }

  function _parseCsrfCookie(cookieHeader) {
    if (!cookieHeader) return null;
    for (const part of String(cookieHeader).split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() === _CSRF_COOKIE) {
        try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return null; }
      }
    }
    return null;
  }

  app.use((req, res, next) => {
    // Bearer-token callers (server-to-server, scripts) don't use cookies — CSRF doesn't apply.
    if ((req.headers.authorization || '').startsWith('Bearer ')) return next();

    const method = (req.method || 'GET').toUpperCase();
    const existing = _parseCsrfCookie(req.headers.cookie);

    // Refresh the cookie whenever it is absent or tampered.
    if (!existing || !_verifyCsrfToken(existing)) {
      const fresh = _makeCsrfToken();
      res.cookie(_CSRF_COOKIE, fresh, {
        httpOnly: false,       // JS-readable — required so the client can echo it as a header
        secure: _CSRF_SECURE,
        sameSite: 'strict',
        path: '/',
        maxAge: _CSRF_MAX_AGE,
      });
      res.locals._csrfToken = fresh;
    } else {
      res.locals._csrfToken = existing;
    }

    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
      if (req.path === '/api/billing/windcave/notify') return next();
      const cookieToken = existing; // must match what was in the *request* (not what we just set)
      const headerToken = req.headers[_CSRF_HEADER];
      if (!cookieToken || !headerToken || cookieToken !== headerToken || !_verifyCsrfToken(cookieToken)) {
        return res.status(403).json({
          code: 'CSRF_VALIDATION_FAILED',
          error: 'CSRF validation failed — send the _csrf cookie value as X-CSRF-Token header',
        });
      }
    }
    next();
  });

  // Utility endpoint: returns the current CSRF token so SSR/test clients can bootstrap.
  // Token is always set by the middleware above and stored in res.locals._csrfToken.
  app.get('/api/csrf-token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ token: res.locals._csrfToken });
  });
}

// ── Rate limiting (Redis store when REDIS_URL / REDIS_ENABLED — shared across instances) ──
const USER_PER_MIN = Math.max(60, parseInt(process.env.RATE_LIMIT_USER_PER_MIN || '600', 10) || 600);
const rlGeneral = rateLimitStore.createRedisStore('general');
const rlUser = rateLimitStore.createRedisStore('user');
const rlWrite = rateLimitStore.createRedisStore('write');
const rlAi = rateLimitStore.createRedisStore('ai');
if (rlGeneral) console.log('[boot] Rate limits: Redis-backed (multi-instance / multi-worker safe)');

/** Paths under /api that must not consume the global IP bucket (reconnect storms, SSE). req.path is relative to /api mount. */
function shouldSkipGeneralRateLimit(req) {
  const p = req.path || '';
  if (p === '/health') return true;
  if (p === '/auth/ws-ticket') return true;
  if (p === '/notifications/stream') return true;
  return false;
}

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
  skip: shouldSkipGeneralRateLimit,
  validate: { trustProxy: false, xForwardedForHeader: false },
  // Always allow traffic if Redis is down for this limiter — avoids 502/500 for all /api when Redis blips (see RATE_LIMIT_PASS_ON_STORE_ERROR for write/ai).
  ...(rlGeneral ? { store: rlGeneral, passOnStoreError: true } : {}),
});
const userApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: USER_PER_MIN,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests for this account, please slow down.' },
  keyGenerator: (req) => `u:${req.user.id}`,
  skip: (req) => req.path === '/health' || !req.user || req.user.id === '__api_token__',
  validate: { trustProxy: false, xForwardedForHeader: false },
  ...(rlUser ? { store: rlUser, passOnStoreError: process.env.RATE_LIMIT_PASS_ON_STORE_ERROR !== 'false' } : {}),
});
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many write requests, please slow down.' },
  keyGenerator: (req) => (req.user && req.user.id !== '__api_token__' ? `w:${req.user.id}` : `ip:${req.ip}`),
  validate: { trustProxy: false, xForwardedForHeader: false, keyGeneratorIpFallback: false },
  ...(rlWrite ? { store: rlWrite, passOnStoreError: process.env.RATE_LIMIT_PASS_ON_STORE_ERROR === 'true' } : {}),
});
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests, please slow down.' },
  keyGenerator: (req) => (req.user && req.user.id !== '__api_token__' ? `ai:${req.user.id}` : `ip:${req.ip}`),
  validate: { trustProxy: false, xForwardedForHeader: false, keyGeneratorIpFallback: false },
  ...(rlAi ? { store: rlAi, passOnStoreError: process.env.RATE_LIMIT_PASS_ON_STORE_ERROR === 'true' } : {}),
});
app.use('/api', generalLimiter);

// Prevent crash on unexpected errors — attempt graceful shutdown
let _serverRef = null;
function gracefulExit(code) {
  if (_serverRef) {
    _serverRef.close(() => process.exit(code));
    setTimeout(() => process.exit(code), 5000); // force exit after 5s
  } else {
    process.exit(code);
  }
}
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
  gracefulExit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
  if (process.env.EXIT_ON_UNHANDLED_REJECTION === 'true') {
    gracefulExit(1);
  }
});
process.on('SIGTERM', () => { console.log('[server] SIGTERM received'); gracefulExit(0); });
process.on('SIGINT', () => { console.log('[server] SIGINT received'); gracefulExit(0); });

// Optional bearer token authentication
const AUTH_TOKEN = process.env.AUTH_TOKEN;
function isPublicPath(path) {
  if (path.startsWith('/public/')) return true;   // share endpoints
  if (path.startsWith('/auth/')) return true;      // login/register/logout
  if (path === '/notifications/stream') return true; // SSE — EventSource can't send headers
  if (path === '/health') return true;             // Docker health check (req.path under /api is /health)
  if (path === '/workspaces/invites/preview' || path.startsWith('/workspaces/invites/preview')) return true;
  if (path === '/billing/windcave/notify') return true;
  if (path.startsWith('/notes/public/')) return true; // public note share links
  return false;
}

// Always use requireAuth — it handles both JWT and AUTH_TOKEN bearer correctly (sets req.user)
app.use('/api', (req, res, next) => {
  if (isPublicPath(req.path)) return next();
  return requireAuth(req, res, next);
});
app.use('/api', (req, res, next) => {
  if (isPublicPath(req.path)) return next();
  return restrictApiTokenToAdminRoutes(req, res, next);
});
app.use('/api', (req, res, next) => {
  if (isPublicPath(req.path)) return next();
  return userApiLimiter(req, res, next);
});
if (AUTH_TOKEN) {
  console.log('[boot] Bearer token authentication enabled (JWT + API token)');
  if (process.env.AUTH_TOKEN_RESTRICT_TO_ADMIN !== 'false') {
    console.log('[boot] Static API token restricted to /api/admin/* and /api/system/* (set AUTH_TOKEN_RESTRICT_TO_ADMIN=false to allow all routes)');
  }
} else {
  console.log('[boot] JWT authentication enabled');
}

// Mount auth routes (login, register, me, profile, admin)
app.use('/api/auth', authRouter);
app.use('/api', authRouter); // admin routes at /api/admin/*
attachFocusModeRoutes(app, { db, requireAuth, writeLimiter, aiLimiter, getAiConfig, pickRuntimeConfig, uuidv4 });

// ── Health check (used by Docker HEALTHCHECK)
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

attachNotificationRoutes(app);
attachBillingRoutes(app, requireAuth);
console.log('[boot] /api/notifications/* and reminder settings routes attached');

attachTelegramConnectorRoutes(app);
console.log('[boot] /api/connectors/telegram/* routes attached');

// startAutoBackup moved to main() — only runs on worker #1 to avoid duplicate backups

// ── Storage quota helpers ──────────────────────────────────────────────────
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function checkStorageQuota(userId, estimatedBytes) {
  if (userId === '__api_token__') return { allowed: true };
  const row = await db.queryOne(
    'SELECT storage_used_bytes, storage_limit_bytes FROM users WHERE id = $1', [userId]
  );
  if (!row) return { allowed: true };
  // PostgreSQL BIGINT is returned as string by node-postgres — coerce to number
  const used = Number(row.storage_used_bytes) || 0;
  const limit = Number(row.storage_limit_bytes) || 0;
  // 0 = no quota (block growth). Negative = unlimited (reserved / optional sentinel).
  if (limit < 0) return { allowed: true };
  if (limit === 0) {
    if (estimatedBytes > 0) return { allowed: false, current: used, limit: 0 };
    return { allowed: true };
  }
  if (used + estimatedBytes > limit) {
    return { allowed: false, current: used, limit };
  }
  return { allowed: true };
}

async function addStorage(userId, bytes) {
  if (userId === '__api_token__' || !(bytes > 0)) return;
  await db.execute(
    'UPDATE users SET storage_used_bytes = storage_used_bytes + $1 WHERE id = $2', [bytes, userId]
  );
}

async function freeStorage(userId, bytes) {
  if (userId === '__api_token__' || !(bytes > 0)) return;
  await db.execute(
    'UPDATE users SET storage_used_bytes = GREATEST(0, storage_used_bytes - $1) WHERE id = $2', [bytes, userId]
  );
}

/** Quota check with row lock — use inside a transaction before insert + addStorageClient */
async function checkStorageQuotaClient(client, userId, estimatedBytes) {
  if (userId === '__api_token__') return { allowed: true };
  const row = await client.queryOne(
    'SELECT storage_used_bytes, storage_limit_bytes FROM users WHERE id = $1 FOR UPDATE',
    [userId]
  );
  if (!row) return { allowed: true };
  const used = Number(row.storage_used_bytes) || 0;
  const limit = Number(row.storage_limit_bytes) || 0;
  if (limit < 0) return { allowed: true };
  if (limit === 0) {
    if (estimatedBytes > 0) return { allowed: false, current: used, limit: 0 };
    return { allowed: true };
  }
  if (used + estimatedBytes > limit) {
    return { allowed: false, current: used, limit };
  }
  return { allowed: true };
}

async function addStorageClient(client, userId, bytes) {
  if (userId === '__api_token__' || !(bytes > 0)) return;
  await client.execute(
    'UPDATE users SET storage_used_bytes = storage_used_bytes + $1 WHERE id = $2',
    [bytes, userId]
  );
}

async function freeStorageClient(client, userId, bytes) {
  if (userId === '__api_token__' || !(bytes > 0)) return;
  await client.execute(
    'UPDATE users SET storage_used_bytes = GREATEST(0, storage_used_bytes - $1) WHERE id = $2',
    [bytes, userId]
  );
}

// ── Workspace access helpers ──────────────────────────────────────────────

async function assertWorkspaceAccess(userId, workspaceId) {
  if (!workspaceId || typeof workspaceId !== 'string') {
    throw Object.assign(new Error('workspace_id is required'), { httpStatus: 400 });
  }
  if (userId === '__api_token__') {
    // API token is restricted to admin/system routes by default (restrictApiTokenToAdminRoutes).
    // Still verify the workspace exists so callers get a 404 rather than silently operating on a ghost ID.
    const ws = await db.queryOne('SELECT id FROM workspaces WHERE id = $1', [workspaceId]);
    if (!ws) throw Object.assign(new Error('Workspace not found'), { httpStatus: 404 });
    return 'owner';
  }
  const member = await db.queryOne(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [workspaceId, userId]
  );
  if (!member) {
    throw Object.assign(new Error('Workspace not found or access denied'), { httpStatus: 403 });
  }
  return member.role;
}

/**
 * Check if user has access to a specific category.
 * Returns { scope: 'workspace', role } if user is a workspace member,
 * or { scope: 'category', role } if user is a category member.
 * Throws 403 if neither.
 */
async function assertCategoryAccess(userId, categoryId) {
  if (userId === '__api_token__') return { scope: 'workspace', role: 'owner' };
  const cat = await db.queryOne('SELECT workspace_id FROM categories WHERE id = $1', [categoryId]);
  if (!cat) throw Object.assign(new Error('Category not found'), { httpStatus: 404 });
  // Check workspace membership first
  const wsMember = await db.queryOne(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [cat.workspace_id, userId]
  );
  if (wsMember) return { scope: 'workspace', role: wsMember.role, workspace_id: cat.workspace_id };
  // Check category membership
  const catMember = await db.queryOne(
    'SELECT role FROM category_members WHERE category_id = $1 AND user_id = $2',
    [categoryId, userId]
  );
  if (catMember) return { scope: 'category', role: catMember.role, workspace_id: cat.workspace_id };
  throw Object.assign(new Error('Access denied'), { httpStatus: 403 });
}

/**
 * Check if user has read access to a specific document.
 * Returns { scope: 'workspace'|'category'|'doc', role, workspace_id }.
 * Throws 403 if no access.
 */
async function assertDocReadAccess(userId, docId) {
  if (userId === '__api_token__') return { scope: 'workspace', role: 'owner' };
  const doc = await db.queryOne('SELECT id, workspace_id, category_id FROM docs WHERE id = $1', [docId]);
  if (!doc) throw Object.assign(new Error('Document not found'), { httpStatus: 404 });
  const wsMember = await db.queryOne(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [doc.workspace_id, userId]
  );
  if (wsMember) return { scope: 'workspace', role: wsMember.role, workspace_id: doc.workspace_id };
  if (doc.category_id) {
    const catMember = await db.queryOne(
      'SELECT role FROM category_members WHERE category_id = $1 AND user_id = $2',
      [doc.category_id, userId]
    );
    if (catMember) return { scope: 'category', role: catMember.role, workspace_id: doc.workspace_id };
  }
  const docMember = await db.queryOne(
    'SELECT role FROM doc_members WHERE doc_id = $1 AND user_id = $2',
    [docId, userId]
  );
  if (docMember) return { scope: 'doc', role: docMember.role, workspace_id: doc.workspace_id };
  throw Object.assign(new Error('Access denied'), { httpStatus: 403 });
}

async function countWorkspaceMembers(workspaceId) {
  const row = await db.queryOne(
    'SELECT COUNT(*)::int AS c FROM workspace_members WHERE workspace_id = $1',
    [workspaceId]
  );
  return row ? Number(row.c) : 0;
}

async function countWorkspaceOwners(workspaceId) {
  const row = await db.queryOne(
    "SELECT COUNT(*)::int AS c FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'",
    [workspaceId]
  );
  return row ? Number(row.c) : 0;
}

/** Default cap when GET /api/tasks omits limit (avoids OOM on huge workspaces). */
const DEFAULT_TASKS_LIST_LIMIT = 500;
/** Default and max page sizes for doc listing endpoints. */
const DOCS_DEFAULT_LIMIT = 200;
const DOCS_MAX_LIMIT = 500;

// ── Workspaces ──

app.get('/api/workspaces', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll(`
      SELECT w.*, wm.role, wm.joined_at,
             u.slug AS owner_slug,
             (SELECT COUNT(*) FROM workspace_members m2 WHERE m2.workspace_id = w.id) as member_count
      FROM workspaces w
      INNER JOIN users u ON u.id = w.created_by
      INNER JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = $1
      ORDER BY w.created_at ASC
    `, [req.user.id]);
    res.json(rows);
  } catch (err) {
    console.error('GET /api/workspaces error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/workspaces', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, description, color, icon } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name is required' });
    if (String(name).trim().length > 100) return res.status(400).json({ error: 'Name too long (max 100 chars)' });
    const id = uuidv4();
    const slug = await findUniqueWorkspaceSlug(generateSlug(String(name).trim()), req.user.id, id);
    await db.transaction(async (client) => {
      await client.execute(
        'INSERT INTO workspaces (id, name, slug, description, color, icon, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [id, String(name).trim(), slug, description || '', color || '#007aff', icon || '', req.user.id]
      );
      await client.execute(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
        [id, req.user.id]
      );
    });
    const ws = await db.queryOne(
      `SELECT w.*, u.slug AS owner_slug FROM workspaces w
       INNER JOIN users u ON u.id = w.created_by WHERE w.id = $1`,
      [id]
    );
    res.json({ ...ws, role: 'owner', member_count: 1 });
  } catch (err) {
    console.error('POST /api/workspaces error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/workspaces/invites/preview', async (req, res) => {
  try {
    const token = req.query.token;
    if (!token || typeof token !== 'string') return res.status(400).json({ error: 'token query required' });
    const preview = await workspaceInvites.getInvitePreview(token);
    if (!preview) return res.status(404).json({ error: 'Invalid or expired invite' });
    res.json(preview);
  } catch (err) {
    console.error('GET /api/workspaces/invites/preview', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/workspaces/invites/accept', writeLimiter, async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ error: 'token is required' });
    if (!req.user || req.user.id === '__api_token__') return res.status(401).json({ error: 'Authentication required' });
    const email = String(req.user.email || '').trim().toLowerCase();
    const result = await workspaceInvites.acceptInviteWithToken(token, req.user.id, email);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ success: true, workspace_id: result.workspace_id });
  } catch (err) {
    console.error('POST /api/workspaces/invites/accept', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/workspaces/by-slug/:username/:wsSlug', requireAuth, async (req, res) => {
  try {
    const { username, wsSlug } = req.params;
    const ws = await db.queryOne(
      `SELECT w.*, u.slug AS owner_slug, wm.role,
              (SELECT COUNT(*) FROM workspace_members m2 WHERE m2.workspace_id = w.id) as member_count
       FROM workspaces w
       INNER JOIN users u ON u.id = w.created_by AND u.slug = $1
       INNER JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = $3
       WHERE w.slug = $2`,
      [username, wsSlug, req.user.id]
    );
    if (!ws) return res.status(404).json({ error: 'Workspace not found' });
    res.json(ws);
  } catch (err) {
    console.error('GET /api/workspaces/by-slug error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/workspaces/:id', requireAuth, async (req, res) => {
  try {
    await assertWorkspaceAccess(req.user.id, req.params.id);
    const ws = await db.queryOne(
      `SELECT w.*, u.slug AS owner_slug FROM workspaces w
       INNER JOIN users u ON u.id = w.created_by WHERE w.id = $1`,
      [req.params.id]
    );
    if (!ws) return res.status(404).json({ error: 'Workspace not found' });
    res.json(ws);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/workspaces/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/workspaces/:id', requireAuth, async (req, res) => {
  try {
    const role = await assertWorkspaceAccess(req.user.id, req.params.id);
    if (role !== 'owner' && role !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can update workspace settings' });
    }
    const wsMeta = await db.queryOne('SELECT created_by FROM workspaces WHERE id = $1', [req.params.id]);
    if (!wsMeta) return res.status(404).json({ error: 'Workspace not found' });
    const ownerId = wsMeta.created_by;
    const { name, description, color, icon } = req.body || {};
    const updates = [];
    const params = [];
    let paramIdx = 1;
    const fieldUpdates = [];
    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: 'Name cannot be empty' });
      fieldUpdates.push('name');
      updates.push(`name = $${paramIdx++}`); params.push(String(name).trim());
      // Regenerate slug on rename (uniqueness is per workspace owner, not necessarily the editor)
      const newSlug = await findUniqueWorkspaceSlug(generateSlug(String(name).trim()), ownerId, req.params.id);
      fieldUpdates.push('slug');
      updates.push(`slug = $${paramIdx++}`); params.push(newSlug);
    }
    if (description !== undefined) { fieldUpdates.push('description'); updates.push(`description = $${paramIdx++}`); params.push(description); }
    if (color !== undefined) { fieldUpdates.push('color'); updates.push(`color = $${paramIdx++}`); params.push(color); }
    if (icon !== undefined) { fieldUpdates.push('icon'); updates.push(`icon = $${paramIdx++}`); params.push(icon); }
    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    validateUpdateFields('workspaces', fieldUpdates);
    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.execute(`UPDATE workspaces SET ${updates.join(', ')} WHERE id = $${paramIdx}`, params);
    const updated = await db.queryOne(
      `SELECT w.*, u.slug AS owner_slug FROM workspaces w
       INNER JOIN users u ON u.id = w.created_by WHERE w.id = $1`,
      [req.params.id]
    );
    res.json(updated);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/workspaces/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/workspaces/:id', requireAuth, async (req, res) => {
  try {
    const role = await assertWorkspaceAccess(req.user.id, req.params.id);
    if (role !== 'owner') return res.status(403).json({ error: 'Only the workspace owner can delete it' });
    await db.transaction(async (client) => {
      await client.execute('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = $1)', [req.params.id]);
      await client.execute('DELETE FROM task_comments WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM doc_comments WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM time_entries WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM activity_log WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM notifications WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM workspace_settings WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM tags WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM category_members WHERE category_id IN (SELECT id FROM categories WHERE workspace_id = $1)', [req.params.id]);
      await client.execute('DELETE FROM tasks WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM categories WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM doc_members WHERE doc_id IN (SELECT id FROM docs WHERE workspace_id = $1)', [req.params.id]);
      await client.execute('DELETE FROM docs WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM shares WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM workspace_members WHERE workspace_id = $1', [req.params.id]);
      await client.execute('DELETE FROM workspaces WHERE id = $1', [req.params.id]);
    });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/workspaces/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/workspaces/:id/members', requireAuth, async (req, res) => {
  try {
    await assertWorkspaceAccess(req.user.id, req.params.id);
    const members = await db.queryAll(`
      SELECT wm.workspace_id, wm.user_id, wm.role, wm.joined_at,
             u.name, u.email
      FROM workspace_members wm
      INNER JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = $1
      ORDER BY wm.joined_at ASC
    `, [req.params.id]);
    res.json(members);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/workspaces/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/workspaces/:id/members', requireAuth, async (req, res) => {
  try {
    const role = await assertWorkspaceAccess(req.user.id, req.params.id);
    if (role !== 'owner' && role !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can invite members' });
    }
    const { email, role: newRole = 'member' } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email is required' });
    if (!['owner', 'admin', 'member'].includes(newRole)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    // Only workspace owners can assign the owner role
    if (newRole === 'owner' && role !== 'owner') {
      return res.status(403).json({ error: 'Only workspace owners can assign the owner role' });
    }
    const emailNorm = String(email).trim().toLowerCase();
    const wsRow = await db.queryOne(
      `SELECT w.name, w.slug, u.slug AS owner_slug
       FROM workspaces w
       LEFT JOIN users u ON u.id = w.created_by
       WHERE w.id = $1`,
      [req.params.id]
    );
    const inviter = await db.queryOne('SELECT name, email FROM users WHERE id = $1', [req.user.id]);
    const frontend = String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
    const workspacePath = wsRow?.slug && wsRow?.owner_slug
      ? `/workspace/${encodeURIComponent(wsRow.owner_slug)}/${encodeURIComponent(wsRow.slug)}`
      : '/workspaces';
    const workspaceUrl = `${frontend}${workspacePath}`;
    const workspaceName = wsRow?.name || 'Workspace';
    const inviterName = inviter?.name || inviter?.email;
    const invitee = await db.queryOne('SELECT id, email, email_notify FROM users WHERE email = $1', [emailNorm]);
    if (!invitee) {
      try {
        const { rawToken, expiresAt, id: inviteId } = await workspaceInvites.createPendingInvite({
          workspaceId: req.params.id,
          emailNormalized: emailNorm,
          role: newRole,
          invitedByUserId: req.user.id,
        });
        const acceptUrl = `${frontend}/invite/workspace?token=${encodeURIComponent(rawToken)}`;
        const emailSent = await workspaceInvites.sendInviteEmail(emailNorm, workspaceName, acceptUrl, inviterName, newRole);
        return res.status(202).json({
          pending_invite: true,
          invite_id: inviteId,
          expires_at: expiresAt,
          accept_url: acceptUrl,
          email_sent: emailSent,
          ttl_days: workspaceInvites.INVITE_TTL_DAYS,
          message: emailSent
            ? 'No account for this email yet. An invite email was sent. You can also share the invite link.'
            : 'No account for this email yet. An invite link was created, but email delivery is not configured or failed.',
        });
      } catch (e) {
        if (e.code === 'PENDING_EXISTS') {
          const renewed = await workspaceInvites.renewPendingInvite({
            workspaceId: req.params.id,
            emailNormalized: emailNorm,
            role: newRole,
            invitedByUserId: req.user.id,
          });
          if (!renewed) {
            return res.status(409).json({ error: 'An invite is already pending for this email' });
          }
          const acceptUrl = `${frontend}/invite/workspace?token=${encodeURIComponent(renewed.rawToken)}`;
          const emailSent = await workspaceInvites.sendInviteEmail(
            emailNorm,
            workspaceName,
            acceptUrl,
            inviterName,
            newRole,
            workspaceInvites.INVITE_TTL_DAYS,
            'workspace.invite_reminder'
          );
          return res.status(202).json({
            pending_invite: true,
            invite_id: renewed.id,
            expires_at: renewed.expiresAt,
            accept_url: acceptUrl,
            email_sent: emailSent,
            resent: true,
            ttl_days: workspaceInvites.INVITE_TTL_DAYS,
            message: emailSent
              ? 'An invite was already pending, so we refreshed it and resent the email. You can also copy the invite link.'
              : 'An invite was already pending, so we refreshed the invite link. Email delivery is not configured or failed.',
          });
        }
        throw e;
      }
    }
    const existing = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [req.params.id, invitee.id]);
    if (existing) return res.status(409).json({ error: 'User is already a member of this workspace' });
    await db.execute("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)", [req.params.id, invitee.id, newRole]);
    const recipientEmail = invitee.email_notify || invitee.email || emailNorm;
    const emailSent = await workspaceInvites.sendInviteEmail(recipientEmail, workspaceName, workspaceUrl, inviterName, newRole, null);
    res.json({ success: true, user_id: invitee.id, role: newRole, email_sent: emailSent, workspace_url: workspaceUrl });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/workspaces/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/workspaces/:id/members/:userId', requireAuth, async (req, res) => {
  try {
    const callerRole = await assertWorkspaceAccess(req.user.id, req.params.id);
    if (callerRole !== 'owner' && callerRole !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can change member roles' });
    }
    const { role: newRole } = req.body || {};
    if (!['owner', 'admin', 'member'].includes(newRole)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    // Only workspace owners can assign or demote the owner role
    if (newRole === 'owner' && callerRole !== 'owner') {
      return res.status(403).json({ error: 'Only workspace owners can assign the owner role' });
    }
    const target = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    if (!target) return res.status(404).json({ error: 'Member not found' });
    if (target.role === 'owner' && callerRole !== 'owner') {
      return res.status(403).json({ error: "Only owner can change another owner's role" });
    }
    if (target.role === 'owner' && newRole !== 'owner') {
      const owners = await countWorkspaceOwners(req.params.id);
      if (owners <= 1) {
        return res.status(400).json({
          error: 'Workspace must keep at least one owner. Promote another member to owner before changing this role.',
        });
      }
    }
    await db.execute('UPDATE workspace_members SET role = $1 WHERE workspace_id = $2 AND user_id = $3', [newRole, req.params.id, req.params.userId]);
    const user = await db.queryOne('SELECT email, email_notify FROM users WHERE id = $1', [req.params.userId]);
    if (user) {
      const { workspace, url } = await getWorkspaceOpenUrl(req.params.id);
      void sendEmailEvent('workspace.role_changed', {
        to: user.email_notify || user.email,
        template: 'accessChanged',
        data: {
          title: 'Your workspace role changed',
          message: `Your role in "${workspace?.name || 'Workspace'}" is now ${newRole}.`,
          openUrl: url,
        },
      });
    }
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/workspaces/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/workspaces/:id/members/:userId', requireAuth, async (req, res) => {
  try {
    const callerRole = await assertWorkspaceAccess(req.user.id, req.params.id);
    const isSelf = req.params.userId === req.user.id;
    if (!isSelf && callerRole !== 'owner' && callerRole !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can remove members' });
    }
    const target = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    if (!target) return res.status(404).json({ error: 'Member not found' });
    if (target.role === 'owner' && !isSelf) {
      return res.status(403).json({ error: 'Cannot remove the workspace owner' });
    }
    const totalMembers = await countWorkspaceMembers(req.params.id);
    if (isSelf && totalMembers <= 1) {
      return res.status(400).json({
        error: 'You are the only workspace member. Delete the workspace or invite someone before leaving.',
      });
    }
    if (isSelf && target.role === 'owner') {
      const owners = await countWorkspaceOwners(req.params.id);
      if (owners <= 1) {
        return res.status(400).json({
          error: 'Promote another member to owner before you leave, or delete the workspace.',
        });
      }
    }
    await db.execute('DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    const removedUser = await db.queryOne('SELECT email, email_notify FROM users WHERE id = $1', [req.params.userId]);
    if (removedUser) {
      const { workspace } = await getWorkspaceOpenUrl(req.params.id);
      void sendEmailEvent('workspace.member_removed', {
        to: removedUser.email_notify || removedUser.email,
        template: 'accessChanged',
        data: {
          title: 'Workspace access removed',
          message: `Your access to "${workspace?.name || 'Workspace'}" was removed.`,
        },
      });
    }
    // Deactivate any project syncs this user created that touch the workspace they just lost access to.
    // Tasks already cloned stay in place on both sides (#5); they just stop mirroring.
    await db.execute(`
      UPDATE project_syncs SET active = 0, deactivated_at = NOW()
      WHERE active = 1 AND created_by = $1 AND (left_workspace_id = $2 OR right_workspace_id = $2)
    `, [req.params.userId, req.params.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/workspaces/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Category Members (project-level sharing) ──

app.get('/api/categories/:id/members', requireAuth, async (req, res) => {
  try {
    await assertCategoryAccess(req.user.id, req.params.id);
    const members = await db.queryAll(`
      SELECT cm.category_id, cm.user_id, cm.role, cm.joined_at,
             u.name, u.email
      FROM category_members cm
      INNER JOIN users u ON u.id = cm.user_id
      WHERE cm.category_id = $1
      ORDER BY cm.joined_at ASC
    `, [req.params.id]);
    res.json(members);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/categories/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/categories/:id/members', requireAuth, writeLimiter, async (req, res) => {
  try {
    const access = await assertCategoryAccess(req.user.id, req.params.id);
    // Only workspace owner/admin or category admin can invite
    if (access.scope === 'category' && access.role !== 'admin') {
      return res.status(403).json({ error: 'Only category admin can invite members' });
    }
    if (access.scope === 'workspace' && access.role !== 'owner' && access.role !== 'admin') {
      return res.status(403).json({ error: 'Only workspace owner or admin can invite members' });
    }
    const { email, role: newRole = 'member' } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email is required' });
    if (!['admin', 'member', 'viewer'].includes(newRole)) {
      return res.status(400).json({ error: 'Invalid role. Must be admin, member, or viewer.' });
    }
    const invitee = await db.queryOne('SELECT id, email, email_notify FROM users WHERE email = $1', [String(email).trim().toLowerCase()]);
    if (!invitee) return res.status(404).json({ error: 'User not found with that email' });
    const existing = await db.queryOne('SELECT role FROM category_members WHERE category_id = $1 AND user_id = $2', [req.params.id, invitee.id]);
    if (existing) return res.status(409).json({ error: 'User is already a member of this project' });
    await db.execute('INSERT INTO category_members (category_id, user_id, role) VALUES ($1, $2, $3)', [req.params.id, invitee.id, newRole]);
    const cat = await db.queryOne(
      `SELECT c.name, w.slug AS workspace_slug, u.slug AS owner_slug
       FROM categories c
       INNER JOIN workspaces w ON w.id = c.workspace_id
       LEFT JOIN users u ON u.id = w.created_by
       WHERE c.id = $1`,
      [req.params.id]
    );
    const inviter = await db.queryOne('SELECT name, email FROM users WHERE id = $1', [req.user.id]);
    const frontend = String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
    const openUrl = cat?.workspace_slug && cat?.owner_slug
      ? `${frontend}/workspace/${encodeURIComponent(cat.owner_slug)}/${encodeURIComponent(cat.workspace_slug)}`
      : `${frontend}/workspaces`;
    void sendEmailEvent('project.invite', {
      to: invitee.email_notify || invitee.email,
      template: 'collaborationInvite',
      data: {
        inviterName: inviter?.name || inviter?.email,
        targetName: cat?.name || 'Project',
        targetType: 'project',
        role: newRole,
        openUrl,
      },
    });
    res.json({ success: true, user_id: invitee.id, role: newRole });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/categories/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/categories/:id/members/:userId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const access = await assertCategoryAccess(req.user.id, req.params.id);
    if (access.scope === 'category' && access.role !== 'admin') {
      return res.status(403).json({ error: 'Only category admin can change member roles' });
    }
    if (access.scope === 'workspace' && access.role !== 'owner' && access.role !== 'admin') {
      return res.status(403).json({ error: 'Only workspace owner or admin can change member roles' });
    }
    const { role: newRole } = req.body || {};
    if (!['admin', 'member', 'viewer'].includes(newRole)) {
      return res.status(400).json({ error: 'Invalid role. Must be admin, member, or viewer.' });
    }
    const target = await db.queryOne('SELECT role FROM category_members WHERE category_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    if (!target) return res.status(404).json({ error: 'Member not found' });
    await db.execute('UPDATE category_members SET role = $1 WHERE category_id = $2 AND user_id = $3', [newRole, req.params.id, req.params.userId]);
    const user = await db.queryOne('SELECT email, email_notify FROM users WHERE id = $1', [req.params.userId]);
    const cat = await db.queryOne('SELECT name, workspace_id FROM categories WHERE id = $1', [req.params.id]);
    if (user) {
      const { url } = await getWorkspaceOpenUrl(cat?.workspace_id);
      void sendEmailEvent('project.role_changed', {
        to: user.email_notify || user.email,
        template: 'accessChanged',
        data: {
          title: 'Your project role changed',
          message: `Your role in "${cat?.name || 'Project'}" is now ${newRole}.`,
          openUrl: url,
        },
      });
    }
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/categories/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/categories/:id/members/:userId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const access = await assertCategoryAccess(req.user.id, req.params.id);
    const isSelf = req.params.userId === req.user.id;
    if (!isSelf) {
      if (access.scope === 'category' && access.role !== 'admin') {
        return res.status(403).json({ error: 'Only category admin can remove members' });
      }
      if (access.scope === 'workspace' && access.role !== 'owner' && access.role !== 'admin') {
        return res.status(403).json({ error: 'Only workspace owner or admin can remove members' });
      }
    }
    const target = await db.queryOne('SELECT role FROM category_members WHERE category_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    if (!target) return res.status(404).json({ error: 'Member not found' });
    await db.execute('DELETE FROM category_members WHERE category_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    const user = await db.queryOne('SELECT email, email_notify FROM users WHERE id = $1', [req.params.userId]);
    const cat = await db.queryOne('SELECT name FROM categories WHERE id = $1', [req.params.id]);
    if (user) {
      void sendEmailEvent('project.member_removed', {
        to: user.email_notify || user.email,
        template: 'accessChanged',
        data: {
          title: 'Project access removed',
          message: `Your access to "${cat?.name || 'Project'}" was removed.`,
        },
      });
    }
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/categories/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Assignable Users (for task assignment) ──

app.get('/api/categories/:id/assignable-users', requireAuth, async (req, res) => {
  try {
    const access = await assertCategoryAccess(req.user.id, req.params.id);
    const cat = await db.queryOne('SELECT workspace_id FROM categories WHERE id = $1', [req.params.id]);
    // Return all workspace members + category-only members (de-duped)
    const users = await db.queryAll(`
      SELECT DISTINCT u.id, u.name, u.email, 'workspace' as source
      FROM workspace_members wm
      INNER JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = $1
      UNION
      SELECT DISTINCT u.id, u.name, u.email, 'project' as source
      FROM category_members cm
      INNER JOIN users u ON u.id = cm.user_id
      WHERE cm.category_id = $2 AND cm.user_id NOT IN (
        SELECT user_id FROM workspace_members WHERE workspace_id = $1
      )
    `, [cat.workspace_id, req.params.id]);
    res.json(users);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/categories/:id/assignable-users error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Also provide workspace-level assignable users (all workspace members)
app.get('/api/workspaces/:id/assignable-users', requireAuth, async (req, res) => {
  try {
    await assertWorkspaceAccess(req.user.id, req.params.id);
    const users = await db.queryAll(`
      SELECT u.id, u.name, u.email
      FROM workspace_members wm
      INNER JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = $1
      ORDER BY u.name ASC
    `, [req.params.id]);
    res.json(users);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/workspaces/:id/assignable-users error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Categories ──

const VALID_CAT_TYPES = new Set(['section', 'folder', 'project', 'document']);

app.get('/api/categories', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    // Check if user is workspace member (sees all) or only category member (sees subset)
    let isWorkspaceMember = false;
    try {
      await assertWorkspaceAccess(req.user.id, workspace_id);
      isWorkspaceMember = true;
    } catch {
      // Not a workspace member — check if they have any category memberships in this workspace
    }
    if (isWorkspaceMember) {
      // Try cache first for workspace members (most common path)
      const cacheKey = `categories:${workspace_id}:all`;
      const cached = await cache.get(cacheKey);
      if (cached) return res.json(cached);
      const categories = await db.queryAll('SELECT * FROM categories WHERE workspace_id = $1 ORDER BY sort_order', [workspace_id]);
      cache.set(cacheKey, categories, 120); // 2 min TTL
      return res.json(categories);
    }
    // Category-only member: show only categories they are a member of
    const categories = await db.queryAll(`
      SELECT c.* FROM categories c
      INNER JOIN category_members cm ON cm.category_id = c.id
      WHERE c.workspace_id = $1 AND cm.user_id = $2
      ORDER BY c.sort_order
    `, [workspace_id, req.user.id]);
    if (categories.length === 0) {
      return res.status(403).json({ error: 'Workspace not found or access denied' });
    }
    res.json(categories);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/categories error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/categories', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, type, parent_id, workspace_id } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name is required' });
    if (String(name).trim().length > 200) return res.status(400).json({ error: 'Name too long (max 200 chars)' });
    const typeVal = type || 'project';
    if (!VALID_CAT_TYPES.has(typeVal)) return res.status(400).json({ error: `Invalid type: ${typeVal}` });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (parent_id) {
      const parentExists = await db.queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [parent_id, workspace_id]);
      if (!parentExists) return res.status(400).json({ error: 'Parent category not found' });
    }
    const id = uuidv4();
    await db.transaction(async (client) => {
      const maxOrder = await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS NOT DISTINCT FROM $1 AND workspace_id = $2', [parent_id || null, workspace_id]);
      await client.execute('INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6)', [id, name.trim(), typeVal, parent_id || null, maxOrder.next, workspace_id]);
    });
    const cat = await db.queryOne('SELECT * FROM categories WHERE id = $1', [id]);
    broadcastEntityChange(workspace_id, 'category', 'create', id, cat);
    res.json(cat);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/categories error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/categories/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT * FROM categories WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Category not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);

    if (req.body.type !== undefined && !VALID_CAT_TYPES.has(req.body.type)) {
      return res.status(400).json({ error: `Invalid type: ${req.body.type}` });
    }
    if (req.body.name !== undefined && String(req.body.name).trim().length > 200) {
      return res.status(400).json({ error: 'Name too long (max 200 chars)' });
    }

    const fields = ['name', 'type', 'sort_order'];
    const fieldUpdates = [];
    const updates = [];
    const params = [];
    let paramIdx = 1;

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        fieldUpdates.push(field);
        updates.push(`${field} = $${paramIdx++}`);
        params.push(req.body[field]);
      }
    }

    if (req.body.parent_id !== undefined) {
      if (req.body.parent_id === req.params.id) {
        return res.status(400).json({ error: 'Category cannot be its own parent' });
      }
      if (req.body.parent_id) {
        // Single recursive CTE to detect indirect cycles (A→B→C→A) in one query
        const cycle = await db.queryOne(`
          WITH RECURSIVE ancestors(id, parent_id) AS (
            SELECT id, parent_id FROM categories WHERE id = $1
            UNION ALL
            SELECT c.id, c.parent_id FROM categories c
              INNER JOIN ancestors a ON c.id = a.parent_id
            WHERE a.parent_id IS NOT NULL
          )
          SELECT 1 FROM ancestors WHERE id = $2 LIMIT 1
        `, [req.body.parent_id, req.params.id]);
        if (cycle) return res.status(400).json({ error: 'Circular parent reference detected' });
      }
      fieldUpdates.push('parent_id');
      updates.push(`parent_id = $${paramIdx++}`);
      params.push(req.body.parent_id);
    }

    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    validateUpdateFields('categories', fieldUpdates);

    await db.transaction(async (client) => {
      params.push(req.params.id);
      await client.execute(`UPDATE categories SET ${updates.join(', ')} WHERE id = $${paramIdx}`, params);
      if (req.body.name !== undefined && existing.type === 'project' && req.body.name.trim() !== existing.name) {
        await client.execute('UPDATE tasks SET work_for = $1 WHERE work_for = $2 AND workspace_id = $3', [req.body.name.trim(), existing.name, existing.workspace_id]);
      }
    });
    const cat = await db.queryOne('SELECT * FROM categories WHERE id = $1', [req.params.id]);
    broadcastEntityChange(existing.workspace_id, 'category', 'update', req.params.id, cat);
    res.json(cat);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/categories/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/categories/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT * FROM categories WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Category not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);

    const allIdsRows = await db.queryAll(`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM categories WHERE id = $1
        UNION ALL
        SELECT c.id FROM categories c INNER JOIN tree t ON c.parent_id = t.id
      )
      SELECT id FROM tree
    `, [req.params.id]);
    const allIds = allIdsRows.map(r => r.id);

    await db.transaction(async (client) => {
      const projectNames = (await client.queryAll(
        "SELECT name FROM categories WHERE id = ANY($1::text[]) AND type = 'project'", [allIds]
      )).map(r => r.name);

      await client.execute('DELETE FROM shares WHERE doc_id IN (SELECT id FROM docs WHERE category_id = ANY($1::text[]))', [allIds]);
      await client.execute('DELETE FROM shares WHERE category_id = ANY($1::text[])', [allIds]);
      await client.execute('DELETE FROM category_members WHERE category_id = ANY($1::text[])', [allIds]);

      await client.execute('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE category_id = ANY($1::text[]))', [allIds]);
      await client.execute('DELETE FROM tasks WHERE category_id = ANY($1::text[])', [allIds]);
      await client.execute('DELETE FROM doc_members WHERE doc_id IN (SELECT id FROM docs WHERE category_id = ANY($1::text[]))', [allIds]);
      await client.execute('DELETE FROM docs WHERE category_id = ANY($1::text[])', [allIds]);

      for (const name of projectNames) {
        await client.execute('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE work_for = $1 AND workspace_id = $2 AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = $2)))', [name, existing.workspace_id]);
        await client.execute('DELETE FROM tasks WHERE work_for = $1 AND workspace_id = $2 AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = $2))', [name, existing.workspace_id]);
      }

      await client.execute('DELETE FROM categories WHERE id = ANY($1::text[])', [allIds]);
    });
    broadcastEntityChange(existing.workspace_id, 'category', 'delete', req.params.id, { id: req.params.id, deletedIds: allIds });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/categories/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Tasks ──

const VALID_STATUSES = new Set(['Completed', 'In process', 'Stalled', 'Todo']);
const VALID_PRIORITIES = new Set(['Important', 'Normal', 'Low']);

function parseSearchOperators(rawSearch) {
  const operators = {};
  let keyword = '';
  for (const token of String(rawSearch).trim().split(/\s+/)) {
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0) {
      const key = token.slice(0, colonIdx).toLowerCase();
      const val = token.slice(colonIdx + 1);
      if (val) operators[key] = val;
    } else if (token) {
      keyword += (keyword ? ' ' : '') + token;
    }
  }
  return { operators, keyword };
}

app.get('/api/tasks', requireAuth, async (req, res) => {
  try {
    const { category_id, status, priority, search, work_for, workspace_id, page, limit, sprint_id, status_ne, deadline_within_days, cursor } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });

    // Check workspace access; if not a workspace member, restrict to category-member categories
    let categoryFilter = null;
    try {
      await assertWorkspaceAccess(req.user.id, workspace_id);
    } catch {
      // Not workspace member — get only categories the user is a member of
      const catRows = await db.queryAll(
        'SELECT cm.category_id FROM category_members cm INNER JOIN categories c ON c.id = cm.category_id WHERE c.workspace_id = $1 AND cm.user_id = $2',
        [workspace_id, req.user.id]
      );
      if (catRows.length === 0) return res.status(403).json({ error: 'Access denied' });
      categoryFilter = catRows.map(r => r.category_id);
    }

    let paramIdx = 1;
    let query = `SELECT * FROM tasks WHERE workspace_id = $${paramIdx++}`;
    const params = [workspace_id];

    if (categoryFilter) {
      query += ` AND category_id = ANY($${paramIdx++}::text[])`;
      params.push(categoryFilter);
    }

    if (category_id) { query += ` AND category_id = $${paramIdx++}`; params.push(category_id); }
    if (status) { query += ` AND status = $${paramIdx++}`; params.push(status); }
    if (priority) { query += ` AND priority = $${paramIdx++}`; params.push(priority); }
    if (work_for) { query += ` AND work_for = $${paramIdx++}`; params.push(work_for); }
    if (sprint_id === 'none') {
      query += " AND (sprint_id IS NULL OR sprint_id = '')";
    } else if (sprint_id) {
      query += ` AND sprint_id = $${paramIdx++}`; params.push(sprint_id);
    }

    if (status_ne) { query += ` AND status != $${paramIdx++}`; params.push(status_ne); }
    if (deadline_within_days) {
      const days = Math.min(Math.max(parseInt(deadline_within_days, 10) || 7, 1), 365);
      query += ` AND deadline_date IS NOT NULL AND deadline_date <= CURRENT_DATE + ($${paramIdx++} * INTERVAL '1 day')`;
      params.push(days);
    }

    if (search) {
      const { operators, keyword } = parseSearchOperators(String(search).slice(0, 300));

      if (operators.status) { query += ` AND status = $${paramIdx++}`; params.push(operators.status); }
      if (operators.priority) { query += ` AND priority = $${paramIdx++}`; params.push(operators.priority); }
      if (operators.assignee) {
        // Search assignees column (comma-separated names), not work_for (project name)
        const assigneeLike = `%${operators.assignee.replace(/[%_\\]/g, ch => `\\${ch}`)}%`;
        query += ` AND assignees ILIKE $${paramIdx++} ESCAPE '\\'`;
        params.push(assigneeLike);
      }
      if (operators.due) { query += ` AND (estimate_deadline = $${paramIdx++} OR deadline_date = $${paramIdx++})`; params.push(operators.due, operators.due); }
      if (operators.tag) {
        query += ` AND id IN (SELECT task_id FROM task_tags tt INNER JOIN tags tg ON tg.id = tt.tag_id WHERE tg.name = $${paramIdx++} AND tg.workspace_id = $${paramIdx++})`;
        params.push(operators.tag, workspace_id);
      }

      if (keyword) {
        const term = keyword.slice(0, 200).trim();
        try {
          const ftsResults = await db.queryAll(
            `SELECT id FROM tasks WHERE fts_vector @@ plainto_tsquery('english', $1) AND workspace_id = $2 LIMIT 500`,
            [term, workspace_id]
          );
          if (ftsResults.length > 0) {
            const ids = ftsResults.map(r => r.id);
            query += ` AND id = ANY($${paramIdx++}::text[])`;
            params.push(ids);
          } else {
            const like = `%${term.replace(/[%_\\]/g, ch => `\\${ch}`)}%`;
            query += ` AND title LIKE $${paramIdx++}`;
            params.push(like);
          }
        } catch (_ftsErr) {
          const searchTerm = term.replace(/[%_\\]/g, ch => `\\${ch}`);
          query += ` AND title LIKE $${paramIdx++}`;
          params.push(`%${searchTerm}%`);
        }
      }
    }

    // ORDER BY must match cursor keyset: sort_order, task_number, id for stable pagination
    query += ' ORDER BY sort_order, task_number, id';

    const hasExplicitLimit = limit != null && String(limit).trim() !== '';
    const hasCursor = cursor != null && String(cursor).trim() !== '';

    // Always bound result size: explicit limit/cursor, or default first page
    if (hasExplicitLimit || hasCursor) {
      const lim = hasExplicitLimit
        ? Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500)
        : DEFAULT_TASKS_LIST_LIMIT;

      // Cursor-based (keyset) pagination — O(1) seek vs O(N) OFFSET
      if (hasCursor) {
        let cursorValid = false;
        try {
          const decoded = Buffer.from(cursor, 'base64url').toString();
          const parts = decoded.split('|');
          if (parts.length === 3) {
            const curSortOrder = parseFloat(parts[0]);
            const curTaskNumber = parseInt(parts[1], 10);
            const curId = parts[2];
            if (isFinite(curSortOrder) && isFinite(curTaskNumber) && curId) {
              query += ` AND (sort_order, task_number, id) > ($${paramIdx++}, $${paramIdx++}, $${paramIdx++})`;
              params.push(curSortOrder, curTaskNumber, curId);
              cursorValid = true;
            }
          }
        } catch { /* ignore parse error, treat as no cursor */ }
        if (!cursorValid) {
          return res.status(400).json({ error: 'Invalid cursor' });
        }
        query += ` LIMIT $${paramIdx++}`;
        params.push(lim + 1); // fetch one extra to check hasMore
        const rows = (await db.queryAll(query, params)).map(parseTaskRow);
        const hasMore = rows.length > lim;
        const tasks = hasMore ? rows.slice(0, lim) : rows;
        const last = tasks[tasks.length - 1];
        const nextCursor = hasMore
          ? Buffer.from(`${last.sort_order}|${last.task_number}|${last.id}`).toString('base64url')
          : null;
        return res.json({ tasks, hasMore, nextCursor });
      }

      // OFFSET pagination — use window function so count + data come back in one pass
      const pg = Math.max(parseInt(page, 10) || 1, 1);
      const offset = (pg - 1) * lim;
      // Wrap query in CTE so window function counts full filtered set, then LIMIT/OFFSET outside
      const pagedQuery = `SELECT *, COUNT(*) OVER()::bigint AS _total FROM (${query}) AS _q LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
      params.push(lim, offset);
      const rawRows = await db.queryAll(pagedQuery, params);
      const totalFiltered = rawRows.length > 0 ? Number(rawRows[0]._total) : 0;
      const tasks = rawRows.map(r => { const { _total, ...row } = r; return parseTaskRow(row); });
      return res.json({ tasks, total: totalFiltered, page: pg, limit: lim, hasMore: offset + tasks.length < totalFiltered });
    }

    // No limit param: return first page only (avoids loading entire workspace into memory)
    query += ` LIMIT $${paramIdx++}`;
    params.push(DEFAULT_TASKS_LIST_LIMIT);
    const tasks = (await db.queryAll(query, params)).map(parseTaskRow);
    return res.json({
      tasks,
      limit: DEFAULT_TASKS_LIST_LIMIT,
      hasMore: tasks.length === DEFAULT_TASKS_LIST_LIMIT,
      defaultLimited: true,
    });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/tasks/:id', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    res.json(parseTaskRow(task));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Module-level Intl formatters — created once, reused on every request
const vnDateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit', month: '2-digit', year: 'numeric',
});
const vnTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Parse "DD/MM/YYYY HH:mm" → { date: "DD/MM/YYYY", time: "HH:mm" } */
function parseDatetimeStr(dt) {
  if (!dt || typeof dt !== 'string' || !dt.trim()) return { date: '', time: '' };
  const trimmed = dt.trim();
  const spaceIdx = trimmed.indexOf(' ');
  // Canonicalize the date part to zero-padded DD/MM/YYYY — the notification
  // scheduler matches deadline dates by exact string equality.
  if (spaceIdx === -1) return { date: normalizeTaskDateForStore(trimmed), time: '' };
  return { date: normalizeTaskDateForStore(trimmed.slice(0, spaceIdx)), time: trimmed.slice(spaceIdx + 1) };
}

function vietnamDateStr() {
  const parts = vnDateFmt.formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('day')}/${g('month')}/${g('year')}`;
}
function vietnamTimeStr() {
  const parts = vnTimeFmt.formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('hour')}:${g('minute')}`;
}

app.post('/api/tasks', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, parent_task_id, assigned_user_ids } = req.body;
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Title is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (String(title).trim().length > 500) return res.status(400).json({ error: 'Title too long (max 500 chars)' });

    const priorityVal = priority || 'Normal';
    const statusVal = status || 'Todo';
    if (!VALID_PRIORITIES.has(priorityVal)) return res.status(400).json({ error: `Invalid priority: ${priorityVal}. Must be Important, Normal, or Low.` });
    if (!VALID_STATUSES.has(statusVal)) return res.status(400).json({ error: `Invalid status: ${statusVal}. Must be Completed, In process, Stalled, or Todo.` });

    if (category_id) {
      const catExists = await db.queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [category_id, workspace_id]);
      if (!catExists) return res.status(400).json({ error: `Category ${category_id} not found or not in this workspace` });
    }
    if (parent_task_id) {
      const parentTask = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [parent_task_id]);
      if (!parentTask) return res.status(400).json({ error: 'Parent task not found' });
      if (parentTask.workspace_id !== workspace_id) return res.status(400).json({ error: 'Parent task must be in the same workspace' });
    }

    // Validate assigned_user_ids: must be array of strings
    const assignedIds = Array.isArray(assigned_user_ids) ? assigned_user_ids.filter(id => typeof id === 'string') : [];
    const assignedIdsJson = JSON.stringify(assignedIds);

    const id = uuidv4();

    let cfJson = '{}';
    if (custom_fields && typeof custom_fields === 'object') {
      try { cfJson = JSON.stringify(custom_fields); } catch (_) { /* keep default */ }
    }

    const remindersJson = Array.isArray(reminders) ? normalizeRemindersForStore(reminders) : '[]';

    // If start_datetime is supplied, decompose it; otherwise fall back to legacy fields or auto-generate.
    // All date parts are canonicalized to DD/MM/YYYY (normalizeTaskDateForStore /
    // parseDatetimeStr) so deadline notifications can match them by string.
    const _sdParsed = parseDatetimeStr(start_datetime);
    const autoStartDate = _sdParsed.date || normalizeTaskDateForStore(start_date) || vietnamDateStr();
    const autoStartTime = _sdParsed.time || start_time || vietnamTimeStr();
    const autoStartDatetime = autoStartDate + ' ' + autoStartTime;
    // end_datetime — decompose if provided
    const _edParsed = parseDatetimeStr(end_datetime);
    const autoEndDate = _edParsed.date || normalizeTaskDateForStore(end_date);
    const autoEndTime = _edParsed.time || end_time || '';
    const autoEndDatetime = autoEndDate && autoEndTime ? autoEndDate + ' ' + autoEndTime : autoEndDate ? autoEndDate + ' 00:00' : '';
    const estimateDeadlineVal = normalizeTaskDateForStore(estimate_deadline);
    const overdueVal = overdue === 'Overdue' ? 'Overdue' : 'Normal';

    const estimatedBytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');

    // Use transaction with retry logic to handle race conditions on task_number
    // Unique index idx_tasks_workspace_number will catch collisions, then we retry
    let retries = 0;
    const maxRetries = 3;
    let taskInserted = false;
    
    while (!taskInserted && retries < maxRetries) {
      try {
        await db.transaction(async (client) => {
          const quota = await checkStorageQuotaClient(client, req.user.id, estimatedBytes);
          if (!quota.allowed) {
            throw Object.assign(new Error('Storage quota exceeded'), { httpStatus: 413, quota });
          }
          // Lock workspace row to serialize task_number assignment across concurrent inserts
          await client.execute(
            'SELECT id FROM workspaces WHERE id = $1 FOR UPDATE',
            [workspace_id || '']
          );
          const maxNum = await client.queryOne(
            'SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = $1',
            [workspace_id || '']
          );
          const maxOrder = await client.queryOne(
            'SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = $1',
            [workspace_id || '']
          );
          await client.execute(`
            INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, parent_task_id, assigned_user_ids, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)
          `, [id, maxNum.next, title.trim(), priorityVal, statusVal, time_to_do || '', work_for || '', assignees || '', notes || '', estimateDeadlineVal, autoEndDate, overdueVal, documents || '', result || '', external_links || '', description || '', category_id || null, maxOrder.next, cfJson, autoStartDate, autoStartTime, autoEndTime, autoStartDatetime, autoEndDatetime, remindersJson, workspace_id || '', parent_task_id || null, assignedIdsJson, req.user.id !== '__api_token__' ? req.user.id : '']);
          await addStorageClient(client, req.user.id, estimatedBytes);
        });
        taskInserted = true;
      } catch (err) {
        // If unique constraint violation on task_number, retry
        if (err.code === '23505' && err.constraint === 'idx_tasks_workspace_number' && retries < maxRetries - 1) {
          retries++;
          await new Promise(resolve => setTimeout(resolve, 50 * retries)); // Exponential backoff
          continue;
        }
        throw err; // Re-throw if not a retryable error
      }
    }

    const task = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [id]);
    const user = req.user.id !== '__api_token__' ? await db.queryOne('SELECT name FROM users WHERE id = $1', [req.user.id]) : null;
    await logActivity(workspace_id, req.user.id, user?.name || req.user.email || '', 'create', 'task', id, title.trim());
    const parsed = parseTaskRow(task);
    broadcastEntityChange(workspace_id, 'task', 'create', id, parsed);
    if (assignedIds.length > 0) {
      await sendTaskEmailToUsers(
        'task.assigned',
        assignedIds,
        task,
        'You were assigned a task',
        `${user?.name || req.user.email || 'Someone'} assigned this task to you.`
      );
    }
    // Propagate to synced projects in other workspaces (best-effort, non-blocking for response)
    mirrorTaskCreate(id).catch(e => console.error('[sync] mirrorTaskCreate error:', e));
    res.json(parsed);
  } catch (err) {
    // Retry logic above should handle most race conditions
    // If we still get here with 23505, all retries failed
    if (err.code === '23505' && err.constraint === 'idx_tasks_workspace_number') {
      return res.status(409).json({ error: 'Task number conflict after retries, please try again' });
    }
    if (err.httpStatus === 413 && err.quota) {
      return res.status(413).json({
        error: `Storage quota exceeded (${formatBytes(err.quota.current)} used of ${formatBytes(err.quota.limit)}). Delete some content or ask an admin to increase your limit.`,
      });
    }
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/tasks error:', err.message, err.code, err.detail, err.constraint, err.stack);
    res.status(500).json({ error: 'Internal server error', detail: process.env.NODE_ENV !== 'production' ? err.message : undefined });
  }
});

app.put('/api/tasks/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);

    if (req.body.priority !== undefined && !VALID_PRIORITIES.has(req.body.priority)) {
      return res.status(400).json({ error: `Invalid priority: ${req.body.priority}. Must be Important, Normal, or Low.` });
    }
    if (req.body.status !== undefined && !VALID_STATUSES.has(req.body.status)) {
      return res.status(400).json({ error: `Invalid status: ${req.body.status}. Must be Completed, In process, Stalled, or Todo.` });
    }
    if (req.body.category_id !== undefined && req.body.category_id !== null) {
      const catExists = await db.queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [req.body.category_id, existing.workspace_id]);
      if (!catExists) return res.status(400).json({ error: `Category ${req.body.category_id} not found or not in this workspace` });
    }
    if (req.body.parent_task_id !== undefined && req.body.parent_task_id !== null) {
      if (req.body.parent_task_id === req.params.id) return res.status(400).json({ error: 'A task cannot be its own parent' });
      const parentTask = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.body.parent_task_id]);
      if (!parentTask) return res.status(400).json({ error: 'Parent task not found' });
      if (parentTask.workspace_id !== existing.workspace_id) return res.status(400).json({ error: 'Parent task must be in the same workspace' });
    }

    const fields = ['title', 'priority', 'status', 'time_to_do', 'work_for', 'assignees', 'notes', 'estimate_deadline', 'end_date', 'overdue', 'documents', 'result', 'external_links', 'description', 'category_id', 'sort_order', 'start_date', 'start_time', 'end_time', 'parent_task_id', 'sprint_id'];
    // Canonicalize incoming date fields to DD/MM/YYYY BEFORE the datetime
    // decompose/recompose below, so every branch works with normalized values —
    // the notification scheduler matches deadline dates by exact string.
    for (const df of ['estimate_deadline', 'end_date', 'start_date']) {
      if (req.body[df] !== undefined) req.body[df] = normalizeTaskDateForStore(req.body[df]);
    }
    // When start_datetime / end_datetime are provided, also decompose into legacy fields
    if (req.body.start_datetime !== undefined) {
      const p = parseDatetimeStr(req.body.start_datetime);
      if (!req.body.start_date) req.body.start_date = p.date;
      if (!req.body.start_time) req.body.start_time = p.time;
      req.body.start_datetime = p.date ? (p.time ? `${p.date} ${p.time}` : p.date) : '';
      fields.push('start_datetime');
    }
    if (req.body.end_datetime !== undefined) {
      const p = parseDatetimeStr(req.body.end_datetime);
      if (!req.body.end_date) req.body.end_date = p.date;
      if (!req.body.end_time) req.body.end_time = p.time;
      req.body.end_datetime = p.date ? (p.time ? `${p.date} ${p.time}` : p.date) : '';
      fields.push('end_datetime');
    }
    // Reverse sync: when only legacy start_date/start_time/end_date/end_time are patched,
    // recompose the unified *_datetime fields so newer views (Today, Calendar, Gantt, Kanban)
    // don't read stale data.
    if (req.body.start_datetime === undefined &&
        (req.body.start_date !== undefined || req.body.start_time !== undefined)) {
      const sd = req.body.start_date !== undefined ? req.body.start_date : (existing.start_date || '');
      const st = req.body.start_time !== undefined ? req.body.start_time : (existing.start_time || '');
      req.body.start_datetime = sd && st ? `${sd} ${st}` : (sd || '');
      fields.push('start_datetime');
    }
    if (req.body.end_datetime === undefined &&
        (req.body.end_date !== undefined || req.body.end_time !== undefined)) {
      const ed = req.body.end_date !== undefined ? req.body.end_date : (existing.end_date || '');
      const et = req.body.end_time !== undefined ? req.body.end_time : (existing.end_time || '');
      req.body.end_datetime = ed && et ? `${ed} ${et}` : (ed || '');
      fields.push('end_datetime');
    }
    const fieldUpdates = [];
    const updates = [];
    const params = [];
    let paramIdx = 1;

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        fieldUpdates.push(field);
        updates.push(`${field} = $${paramIdx++}`);
        params.push(req.body[field]);
      }
    }

    if (req.body.custom_fields !== undefined) {
      let cfJson = '{}';
      if (req.body.custom_fields && typeof req.body.custom_fields === 'object') {
        const cfStr = JSON.stringify(req.body.custom_fields);
        if (cfStr.length > 50000) return res.status(400).json({ error: 'custom_fields too large (max 50KB)' });
        cfJson = cfStr;
      }
      fieldUpdates.push('custom_fields');
      updates.push(`custom_fields = $${paramIdx++}`);
      params.push(cfJson);
    }

    if (req.body.reminders !== undefined) {
      const rj = Array.isArray(req.body.reminders) ? normalizeRemindersForStore(req.body.reminders) : '[]';
      fieldUpdates.push('reminders');
      updates.push(`reminders = $${paramIdx++}`);
      params.push(rj);
    }

    if (req.body.assigned_user_ids !== undefined) {
      const ids = Array.isArray(req.body.assigned_user_ids) ? req.body.assigned_user_ids.filter(id => typeof id === 'string') : [];
      fieldUpdates.push('assigned_user_ids');
      updates.push(`assigned_user_ids = $${paramIdx++}`);
      params.push(JSON.stringify(ids));
    }

    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    validateUpdateFields('tasks', fieldUpdates);

    updates.push('updated_at = NOW()');
    params.push(req.params.id);

    await db.execute(`UPDATE tasks SET ${updates.join(', ')} WHERE id = $${paramIdx}`, params);
    const task = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    const userU = req.user.id !== '__api_token__' ? await db.queryOne('SELECT name FROM users WHERE id = $1', [req.user.id]) : null;
    await logActivity(existing.workspace_id, req.user.id, userU?.name || req.user.email || '', 'update', 'task', req.params.id, task.title);
    const parsed = parseTaskRow(task);
    broadcastEntityChange(existing.workspace_id, 'task', 'update', req.params.id, parsed);
    const beforeAssigned = normalizeIdArray(existing.assigned_user_ids);
    const afterAssigned = normalizeIdArray(task.assigned_user_ids);
    const newlyAssigned = afterAssigned.filter(id => !beforeAssigned.includes(id));
    const newlyUnassigned = beforeAssigned.filter(id => !afterAssigned.includes(id));
    if (newlyAssigned.length > 0) {
      await sendTaskEmailToUsers(
        'task.assigned',
        newlyAssigned,
        task,
        'You were assigned a task',
        `${userU?.name || req.user.email || 'Someone'} assigned this task to you.`
      );
    }
    if (newlyUnassigned.length > 0) {
      await sendTaskEmailToUsers(
        'task.unassigned',
        newlyUnassigned,
        task,
        'You were unassigned from a task',
        `You were removed from this task.`
      );
    }
    if (req.body.estimate_deadline !== undefined && req.body.estimate_deadline !== existing.estimate_deadline) {
      await sendTaskEmailToUsers(
        'task.deadline_changed',
        afterAssigned,
        task,
        'Task deadline changed',
        `The deadline changed from "${existing.estimate_deadline || 'none'}" to "${task.estimate_deadline || 'none'}".`
      );
    }
    if (req.body.status !== undefined && req.body.status !== existing.status) {
      await sendTaskEmailToUsers(
        'task.status_changed',
        afterAssigned,
        task,
        'Task status changed',
        `The status changed from "${existing.status || 'none'}" to "${task.status || 'none'}".`
      );
    }
    if (req.body.priority !== undefined && req.body.priority !== existing.priority && task.priority === 'Important') {
      await sendTaskEmailToUsers(
        'task.priority_important',
        afterAssigned,
        task,
        'Task marked important',
        'This task was marked as Important.'
      );
    }
    mirrorTaskUpdate(req.params.id, req.body, task.updated_at).catch(e => console.error('[sync] mirrorTaskUpdate error:', e));
    res.json(parsed);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);
    // Walk the subtask tree so CASCADE DELETE of descendants frees their bytes too.
    // Without this, repeated create-subtask + delete-parent leaks user storage quota.
    const descendants = await db.queryAll(`
      WITH RECURSIVE subtree AS (
        SELECT * FROM tasks WHERE id = $1
        UNION ALL
        SELECT t.* FROM tasks t INNER JOIN subtree s ON t.parent_task_id = s.id
      ) SELECT * FROM subtree`, [req.params.id]);
    const taskBytes = descendants.reduce(
      (sum, row) => sum + Buffer.byteLength(JSON.stringify(row), 'utf8'),
      0,
    );
    // Collect mirror targets BEFORE delete — ON DELETE CASCADE will drop pairs otherwise
    const mirrorTargets = await collectMirrorDeleteTargets(req.params.id);
    await db.transaction(async (client) => {
      await client.execute('DELETE FROM reminder_delivery_log WHERE task_id = $1', [req.params.id]);
      await client.execute('DELETE FROM tasks WHERE id = $1', [req.params.id]);
    });
    await freeStorage(req.user.id, taskBytes);
    const userD = req.user.id !== '__api_token__' ? await db.queryOne('SELECT name FROM users WHERE id = $1', [req.user.id]) : null;
    await logActivity(existing.workspace_id, req.user.id, userD?.name || req.user.email || '', 'delete', 'task', req.params.id, existing.title);
    broadcastEntityChange(existing.workspace_id, 'task', 'delete', req.params.id, { id: req.params.id });
    applyMirrorDeletes(mirrorTargets).catch(e => console.error('[sync] applyMirrorDeletes error:', e));
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Project Sync: cross-workspace task mirroring ─────────────────────────
// Fields copied when mirroring task changes. Workspace-specific fields
// (category_id, workspace_id, parent_task_id, sort_order, task_number,
// sprint_id, assigned_user_ids) are intentionally NOT mirrored.
const SYNC_MIRROR_FIELDS = [
  'title', 'priority', 'status', 'time_to_do', 'work_for', 'assignees',
  'notes', 'estimate_deadline', 'end_date', 'overdue', 'documents',
  'result', 'external_links', 'description', 'start_date', 'start_time',
  'end_time', 'start_datetime', 'end_datetime',
];

// Direct (1-hop) pairs. Each row exposes the partner task id + its sync id.
async function getActivePairsForTask(taskId) {
  return db.queryAll(`
    SELECT p.sync_id,
      CASE WHEN p.left_task_id = $1 THEN p.right_task_id ELSE p.left_task_id END AS paired_task_id,
      CASE WHEN p.left_task_id = $1 THEN s.right_workspace_id ELSE s.left_workspace_id END AS paired_workspace_id,
      CASE WHEN p.left_task_id = $1 THEN s.right_category_id ELSE s.left_category_id END AS paired_category_id
    FROM task_sync_pairs p
    INNER JOIN project_syncs s ON s.id = p.sync_id
    WHERE s.active = 1 AND (p.left_task_id = $1 OR p.right_task_id = $1)
  `, [taskId]);
}

// Transitive closure via BFS. Solves sync chain A↔B↔C: an update on A reaches
// both B (1-hop) and C (2-hop). Visited set keeps topology cycles finite.
// Hard cap at 50 pairs prevents abuse with unrealistically long sync chains.
async function getTransitivePairsForTask(sourceTaskId) {
  const visited = new Set([sourceTaskId]);
  const out = [];
  const queue = [sourceTaskId];
  while (queue.length && out.length < 50) {
    const cur = queue.shift();
    const direct = await getActivePairsForTask(cur);
    for (const p of direct) {
      if (visited.has(p.paired_task_id)) continue;
      visited.add(p.paired_task_id);
      out.push(p);
      queue.push(p.paired_task_id);
    }
  }
  return out;
}

async function getActiveSyncsForCategory(categoryId) {
  if (!categoryId) return [];
  return db.queryAll(`
    SELECT id AS sync_id,
      CASE WHEN left_category_id = $1 THEN right_category_id ELSE left_category_id END AS other_category_id,
      CASE WHEN left_category_id = $1 THEN right_workspace_id ELSE left_workspace_id END AS other_workspace_id,
      CASE WHEN left_category_id = $1 THEN 'left' ELSE 'right' END AS side
    FROM project_syncs WHERE active = 1 AND (left_category_id = $1 OR right_category_id = $1)
  `, [categoryId]);
}

// Find-or-create a tag in target workspace by name (tags are UNIQUE(workspace_id, name)).
async function findOrCreateTag(client, name, color, workspaceId) {
  const existing = await client.queryOne('SELECT id FROM tags WHERE workspace_id = $1 AND name = $2', [workspaceId, name]);
  if (existing) return existing.id;
  const id = uuidv4();
  try {
    await client.execute('INSERT INTO tags (id, name, color, workspace_id) VALUES ($1, $2, $3, $4)', [id, name, color || '#007aff', workspaceId]);
    return id;
  } catch (err) {
    if (err.code === '23505') {
      const retry = await client.queryOne('SELECT id FROM tags WHERE workspace_id = $1 AND name = $2', [workspaceId, name]);
      return retry?.id || null;
    }
    throw err;
  }
}

// Copy tags from source task to target task (in target workspace). Replaces existing assignments.
async function copyTaskTags(client, sourceTaskId, targetTaskId, targetWorkspaceId) {
  const srcTags = await client.queryAll(
    'SELECT t.name, t.color FROM task_tags tt INNER JOIN tags t ON t.id = tt.tag_id WHERE tt.task_id = $1',
    [sourceTaskId]
  );
  await client.execute('DELETE FROM task_tags WHERE task_id = $1', [targetTaskId]);
  for (const t of srcTags) {
    const tagId = await findOrCreateTag(client, t.name, t.color, targetWorkspaceId);
    if (tagId) {
      await client.execute(
        'INSERT INTO task_tags (task_id, tag_id, workspace_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [targetTaskId, tagId, targetWorkspaceId]
      );
    }
  }
}

// Copy all comments (thread order preserved) from source task to target task,
// and create comment_sync_pairs rows so future edits/replies can be mirrored.
// This is used during initial-sync bulk clone + subtree clone.
async function copyTaskComments(client, sourceTaskId, targetTaskId, targetWorkspaceId, syncId, sourceIsLeft) {
  const srcComments = await client.queryAll(
    'SELECT * FROM task_comments WHERE task_id = $1 ORDER BY created_at ASC',
    [sourceTaskId]
  );
  const idMap = new Map(); // source comment id → new cloned id
  for (const c of srcComments) {
    const newId = uuidv4();
    const newParent = c.parent_comment_id ? (idMap.get(c.parent_comment_id) || null) : null;
    await client.execute(
      'INSERT INTO task_comments (id, task_id, user_id, content, content_html, parent_comment_id, mentions, workspace_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)',
      [newId, targetTaskId, c.user_id, c.content, c.content_html, newParent,
       c.mentions ? (typeof c.mentions === 'string' ? c.mentions : JSON.stringify(c.mentions)) : '[]',
       targetWorkspaceId, c.created_at, c.updated_at]
    );
    idMap.set(c.id, newId);
    const leftId = sourceIsLeft ? c.id : newId;
    const rightId = sourceIsLeft ? newId : c.id;
    await client.execute(
      'INSERT INTO comment_sync_pairs (sync_id, left_comment_id, right_comment_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [syncId, leftId, rightId]
    );
  }
}

// Copy task_dependencies to target, translating endpoints via the same sync's task pairs.
// Silently skips any dep where either endpoint has no pair (keeps it best-effort).
async function copyTaskDependencies(client, sourceTaskId, targetTaskId, syncId, targetWorkspaceId) {
  const deps = await client.queryAll(
    'SELECT * FROM task_dependencies WHERE task_id = $1',
    [sourceTaskId]
  );
  for (const d of deps) {
    const pair = await client.queryOne(`
      SELECT CASE WHEN left_task_id = $1 THEN right_task_id ELSE left_task_id END AS paired
      FROM task_sync_pairs WHERE sync_id = $2 AND (left_task_id = $1 OR right_task_id = $1)
    `, [d.depends_on_id, syncId]);
    if (!pair?.paired) continue;
    try {
      await client.execute(
        'INSERT INTO task_dependencies (id, task_id, depends_on_id, type, workspace_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
        [uuidv4(), targetTaskId, pair.paired, d.type, targetWorkspaceId]
      );
    } catch (err) {
      console.error('[sync] copyTaskDependencies insert failed:', err.message);
    }
  }
}

// Clone a single task row (no children, no tags, no comments, no deps) — returns new id.
async function cloneTaskRow(client, source, targetWorkspaceId, targetCategoryId, parentTaskIdInTarget) {
  const newId = uuidv4();
  await client.execute('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [targetWorkspaceId]);
  const maxNum = await client.queryOne(
    'SELECT COALESCE(MAX(task_number), 0) + 1 AS next FROM tasks WHERE workspace_id = $1',
    [targetWorkspaceId]
  );
  const maxOrder = await client.queryOne(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM tasks WHERE workspace_id = $1',
    [targetWorkspaceId]
  );
  const cfJson = source.custom_fields && typeof source.custom_fields === 'object'
    ? JSON.stringify(source.custom_fields)
    : (source.custom_fields || '{}');
  const remindersJson = source.reminders && typeof source.reminders === 'object'
    ? JSON.stringify(source.reminders)
    : (source.reminders || '[]');
  await client.execute(`
    INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, parent_task_id, assigned_user_ids, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, '[]'::jsonb, $28)
  `, [
    newId, maxNum.next, source.title, source.priority, source.status,
    source.time_to_do || '', source.work_for || '', source.assignees || '',
    source.notes || '', source.estimate_deadline || '', source.end_date || '',
    source.overdue || 'Normal', source.documents || '', source.result || '',
    source.external_links || '', source.description || '',
    targetCategoryId, maxOrder.next, cfJson,
    source.start_date || '', source.start_time || '', source.end_time || '',
    source.start_datetime || '', source.end_datetime || '',
    remindersJson, targetWorkspaceId, parentTaskIdInTarget || null,
    source.created_by || '',
  ]);
  return newId;
}

// Clone a task AND its entire subtree (via parent_task_id recursion) into target,
// copying tags + comments + dependencies per node, and creating pair rows for all.
// sourceIsLeft: true when source project is the `left_category_id` side of this sync.
const CLONE_MAX_DEPTH = 50;
async function cloneTaskSubtree(client, sourceTask, targetWorkspaceId, targetCategoryId, syncId, sourceIsLeft, parentTaskIdInTarget, _depth = 0) {
  if (_depth > CLONE_MAX_DEPTH) throw new Error(`Task subtree too deep to clone (max ${CLONE_MAX_DEPTH} levels)`);
  const newId = await cloneTaskRow(client, sourceTask, targetWorkspaceId, targetCategoryId, parentTaskIdInTarget);
  const leftTaskId = sourceIsLeft ? sourceTask.id : newId;
  const rightTaskId = sourceIsLeft ? newId : sourceTask.id;
  await client.execute(
    'INSERT INTO task_sync_pairs (sync_id, left_task_id, right_task_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [syncId, leftTaskId, rightTaskId]
  );
  await copyTaskTags(client, sourceTask.id, newId, targetWorkspaceId);
  await copyTaskComments(client, sourceTask.id, newId, targetWorkspaceId, syncId, sourceIsLeft);
  await copyTaskDependencies(client, sourceTask.id, newId, syncId, targetWorkspaceId);

  const children = await client.queryAll('SELECT * FROM tasks WHERE parent_task_id = $1 ORDER BY sort_order', [sourceTask.id]);
  for (const child of children) {
    await cloneTaskSubtree(client, child, targetWorkspaceId, targetCategoryId, syncId, sourceIsLeft, newId, _depth + 1);
  }
  return newId;
}

// Called after a task is created. Propagates through sync graph recursively,
// skipping syncs we've already hopped through (so A↔B↔C fan-out works without
// re-cloning back to origin).
async function mirrorTaskCreate(sourceTaskId, skipSyncIds = new Set()) {
  const source = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [sourceTaskId]);
  if (!source || !source.category_id) return;
  const syncs = await getActiveSyncsForCategory(source.category_id);
  if (syncs.length === 0) return;

  for (const sync of syncs) {
    if (skipSyncIds.has(sync.sync_id)) continue;
    // Defensive: if pair already exists for this task + sync, skip (shouldn't happen
    // with the skipSyncIds guard but prevents duplication on any edge case).
    const existingPair = await db.queryOne(
      'SELECT 1 FROM task_sync_pairs WHERE sync_id = $1 AND (left_task_id = $2 OR right_task_id = $2)',
      [sync.sync_id, sourceTaskId]
    );
    if (existingPair) continue;

    // Resolve parent_task_id on the target side via the same sync's task pairs
    // (so subtasks land under the right parent in the paired project).
    let parentInTarget = null;
    if (source.parent_task_id) {
      const parentPair = await db.queryOne(`
        SELECT CASE WHEN left_task_id = $1 THEN right_task_id ELSE left_task_id END AS paired
        FROM task_sync_pairs WHERE sync_id = $2 AND (left_task_id = $1 OR right_task_id = $1)
      `, [source.parent_task_id, sync.sync_id]);
      parentInTarget = parentPair?.paired || null;
    }

    try {
      let newId;
      await db.transaction(async (client) => {
        newId = await cloneTaskRow(client, source, sync.other_workspace_id, sync.other_category_id, parentInTarget);
        const leftId = sync.side === 'left' ? sourceTaskId : newId;
        const rightId = sync.side === 'left' ? newId : sourceTaskId;
        await client.execute(
          'INSERT INTO task_sync_pairs (sync_id, left_task_id, right_task_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [sync.sync_id, leftId, rightId]
        );
      });
      const mirrored = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [newId]);
      if (mirrored) broadcastEntityChange(sync.other_workspace_id, 'task', 'create', newId, parseTaskRow(mirrored));
      // Recurse into next hop of the sync graph, skipping this sync.
      await mirrorTaskCreate(newId, new Set([...skipSyncIds, sync.sync_id]));
    } catch (err) {
      console.error('[sync] mirrorTaskCreate failed for sync', sync.sync_id, ':', err.message);
    }
  }
}

// Mirror task updates to all transitively paired tasks. The conditional
// `updated_at < $source_updated_at` prevents clobbering a pair that was edited
// more recently on its own side (last-write-wins, eventual consistency).
async function mirrorTaskUpdate(sourceTaskId, updates, sourceUpdatedAt) {
  const pairs = await getTransitivePairsForTask(sourceTaskId);
  if (pairs.length === 0) return;

  const setParts = [];
  const paramsBase = [];
  let idx = 1;
  for (const f of SYNC_MIRROR_FIELDS) {
    if (updates[f] !== undefined) {
      setParts.push(`${f} = $${idx++}`);
      paramsBase.push(updates[f]);
    }
  }
  if (updates.custom_fields !== undefined) {
    setParts.push(`custom_fields = $${idx++}`);
    const cf = updates.custom_fields;
    paramsBase.push(typeof cf === 'string' ? cf : JSON.stringify(cf || {}));
  }
  if (updates.reminders !== undefined) {
    setParts.push(`reminders = $${idx++}`);
    const r = updates.reminders;
    paramsBase.push(typeof r === 'string' ? r : normalizeRemindersForStore(Array.isArray(r) ? r : []));
  }
  if (setParts.length === 0) return;
  // updated_at mirrors source timestamp. The WHERE guard (updated_at < sourceUpdatedAt)
  // is last-write-wins: skip the update if paired task was edited more recently.
  const setUpdatedAtIdx = idx++;
  setParts.push(`updated_at = $${setUpdatedAtIdx}`);
  paramsBase.push(sourceUpdatedAt);
  const whereUpdatedAtIdx = idx++;
  paramsBase.push(sourceUpdatedAt);
  const whereIdIdx = idx;

  for (const pair of pairs) {
    try {
      const params = [...paramsBase, pair.paired_task_id];
      const sql = `UPDATE tasks SET ${setParts.join(', ')} WHERE id = $${whereIdIdx} AND updated_at < $${whereUpdatedAtIdx}`;
      await db.execute(sql, params);
      const row = await db.queryOne('SELECT * FROM tasks WHERE id = $1', [pair.paired_task_id]);
      if (row) broadcastEntityChange(pair.paired_workspace_id, 'task', 'update', pair.paired_task_id, parseTaskRow(row));
    } catch (err) {
      console.error('[sync] mirrorTaskUpdate failed for pair', pair.paired_task_id, ':', err.message);
    }
  }
}

// Called BEFORE source task deletion. Returns paired task ids + workspace ids
// (transitively) so caller can delete + broadcast after the source goes away.
async function collectMirrorDeleteTargets(sourceTaskId) {
  const pairs = await getTransitivePairsForTask(sourceTaskId);
  return pairs.map(p => ({ id: p.paired_task_id, workspace_id: p.paired_workspace_id }));
}

async function applyMirrorDeletes(targets) {
  for (const t of targets) {
    try {
      await db.execute('DELETE FROM reminder_delivery_log WHERE task_id = $1', [t.id]);
      await db.execute('DELETE FROM tasks WHERE id = $1', [t.id]);
      broadcastEntityChange(t.workspace_id, 'task', 'delete', t.id, { id: t.id });
    } catch (err) {
      console.error('[sync] applyMirrorDeletes failed for', t.id, ':', err.message);
    }
  }
}

// ── Comment mirroring ─────────────────────────────────────────────────────

async function mirrorCommentCreate(sourceCommentId, skipSyncIds = new Set()) {
  const src = await db.queryOne('SELECT * FROM task_comments WHERE id = $1', [sourceCommentId]);
  if (!src) return;
  // Find all direct task-pair hops from the source's task.
  const pairs = await getActivePairsForTask(src.task_id);
  for (const pair of pairs) {
    if (skipSyncIds.has(pair.sync_id)) continue;
    // Resolve parent_comment_id on the target side via comment_sync_pairs of this sync.
    let parentOnTarget = null;
    if (src.parent_comment_id) {
      const parentPairRow = await db.queryOne(`
        SELECT CASE WHEN left_comment_id = $1 THEN right_comment_id ELSE left_comment_id END AS paired
        FROM comment_sync_pairs
        WHERE sync_id = $2 AND (left_comment_id = $1 OR right_comment_id = $1)
      `, [src.parent_comment_id, pair.sync_id]);
      parentOnTarget = parentPairRow?.paired || null;
    }
    // Skip if a comment pair already exists for this sync (idempotent guard).
    const existing = await db.queryOne(
      'SELECT 1 FROM comment_sync_pairs WHERE sync_id = $1 AND (left_comment_id = $2 OR right_comment_id = $2)',
      [pair.sync_id, sourceCommentId]
    );
    if (existing) continue;
    try {
      const newId = uuidv4();
      await db.execute(
        'INSERT INTO task_comments (id, task_id, user_id, content, content_html, parent_comment_id, mentions, workspace_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)',
        [newId, pair.paired_task_id, src.user_id, src.content, src.content_html || '', parentOnTarget,
         src.mentions ? (typeof src.mentions === 'string' ? src.mentions : JSON.stringify(src.mentions)) : '[]',
         pair.paired_workspace_id, src.created_at, src.updated_at]
      );
      // Figure out which side of this sync the source task lives on to order the pair correctly.
      const syncRow = await db.queryOne('SELECT left_category_id FROM project_syncs WHERE id = $1', [pair.sync_id]);
      const srcTask = await db.queryOne('SELECT category_id FROM tasks WHERE id = $1', [src.task_id]);
      const sourceIsLeft = syncRow?.left_category_id === srcTask?.category_id;
      const leftC = sourceIsLeft ? sourceCommentId : newId;
      const rightC = sourceIsLeft ? newId : sourceCommentId;
      await db.execute(
        'INSERT INTO comment_sync_pairs (sync_id, left_comment_id, right_comment_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [pair.sync_id, leftC, rightC]
      );
      const full = await db.queryOne('SELECT tc.*, u.name as user_name, u.email as user_email FROM task_comments tc LEFT JOIN users u ON u.id = tc.user_id WHERE tc.id = $1', [newId]);
      if (full) broadcastEntityChange(pair.paired_workspace_id, 'comment', 'create', newId, { ...full, task_id: pair.paired_task_id });
      // Recurse into next hop.
      await mirrorCommentCreate(newId, new Set([...skipSyncIds, pair.sync_id]));
    } catch (err) {
      console.error('[sync] mirrorCommentCreate failed for sync', pair.sync_id, ':', err.message);
    }
  }
}

// Transitive closure of paired comments via BFS over comment_sync_pairs.
async function getTransitiveCommentPairs(sourceCommentId) {
  const visited = new Set([sourceCommentId]);
  const out = [];
  const queue = [sourceCommentId];
  while (queue.length && out.length < 50) {
    const cur = queue.shift();
    const rows = await db.queryAll(`
      SELECT p.sync_id,
        CASE WHEN p.left_comment_id = $1 THEN p.right_comment_id ELSE p.left_comment_id END AS paired
      FROM comment_sync_pairs p
      INNER JOIN project_syncs s ON s.id = p.sync_id
      WHERE s.active = 1 AND (p.left_comment_id = $1 OR p.right_comment_id = $1)
    `, [cur]);
    for (const r of rows) {
      if (visited.has(r.paired)) continue;
      visited.add(r.paired);
      out.push(r.paired);
      queue.push(r.paired);
    }
  }
  return out;
}

async function mirrorCommentUpdate(sourceCommentId, content, contentHtml, sourceUpdatedAt) {
  const paired = await getTransitiveCommentPairs(sourceCommentId);
  for (const pid of paired) {
    try {
      await db.execute(
        'UPDATE task_comments SET content = $1, content_html = $2, updated_at = $3 WHERE id = $4 AND updated_at < $3',
        [content, contentHtml || '', sourceUpdatedAt, pid]
      );
      const row = await db.queryOne('SELECT tc.*, u.name as user_name, u.email as user_email FROM task_comments tc LEFT JOIN users u ON u.id = tc.user_id WHERE tc.id = $1', [pid]);
      if (row) broadcastEntityChange(row.workspace_id, 'comment', 'update', pid, row);
    } catch (err) {
      console.error('[sync] mirrorCommentUpdate failed for pair', pid, ':', err.message);
    }
  }
}

async function collectMirrorCommentDeleteTargets(sourceCommentId) {
  const ids = await getTransitiveCommentPairs(sourceCommentId);
  if (ids.length === 0) return [];
  const rows = await db.queryAll(
    `SELECT id, task_id, workspace_id FROM task_comments WHERE id = ANY($1::text[])`,
    [ids]
  );
  return rows;
}

async function applyMirrorCommentDeletes(targets) {
  for (const t of targets) {
    try {
      await db.execute('DELETE FROM task_comments WHERE id = $1', [t.id]);
      broadcastEntityChange(t.workspace_id, 'comment', 'delete', t.id, { id: t.id, task_id: t.task_id });
    } catch (err) {
      console.error('[sync] applyMirrorCommentDeletes failed for', t.id, ':', err.message);
    }
  }
}

// ── Tag + Dependency mirroring ────────────────────────────────────────────

// PUT /api/tasks/:id/tags replaces the full tag set on a task. Mirror the same
// semantics to all transitively paired tasks, resolving tag names in each target
// workspace via find-or-create.
async function mirrorTaskTagsUpdate(sourceTaskId) {
  const pairs = await getTransitivePairsForTask(sourceTaskId);
  if (pairs.length === 0) return;
  const srcTags = await db.queryAll(
    'SELECT t.name, t.color FROM task_tags tt INNER JOIN tags t ON t.id = tt.tag_id WHERE tt.task_id = $1',
    [sourceTaskId]
  );
  for (const pair of pairs) {
    try {
      await db.transaction(async (client) => {
        await client.execute('DELETE FROM task_tags WHERE task_id = $1', [pair.paired_task_id]);
        for (const t of srcTags) {
          const tagId = await findOrCreateTag(client, t.name, t.color, pair.paired_workspace_id);
          if (tagId) {
            await client.execute(
              'INSERT INTO task_tags (task_id, tag_id, workspace_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
              [pair.paired_task_id, tagId, pair.paired_workspace_id]
            );
          }
        }
      });
      const updated = await db.queryAll('SELECT t.* FROM tags t INNER JOIN task_tags tt ON tt.tag_id = t.id WHERE tt.task_id = $1', [pair.paired_task_id]);
      broadcastEntityChange(pair.paired_workspace_id, 'task', 'update', pair.paired_task_id, { id: pair.paired_task_id, tags: updated });
    } catch (err) {
      console.error('[sync] mirrorTaskTagsUpdate failed for pair', pair.paired_task_id, ':', err.message);
    }
  }
}

// On dependency create: for each sync where BOTH endpoints have a pair, insert an
// equivalent dependency row. Skip silently otherwise (best-effort).
async function mirrorDependencyCreate(sourceTaskId, dependsOnId, type) {
  const aPairs = await getActivePairsForTask(sourceTaskId);
  for (const ap of aPairs) {
    const bPair = await db.queryOne(`
      SELECT CASE WHEN left_task_id = $1 THEN right_task_id ELSE left_task_id END AS paired
      FROM task_sync_pairs WHERE sync_id = $2 AND (left_task_id = $1 OR right_task_id = $1)
    `, [dependsOnId, ap.sync_id]);
    if (!bPair?.paired) continue;
    try {
      await db.execute(
        'INSERT INTO task_dependencies (id, task_id, depends_on_id, type, workspace_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
        [uuidv4(), ap.paired_task_id, bPair.paired, type, ap.paired_workspace_id]
      );
    } catch (err) {
      console.error('[sync] mirrorDependencyCreate failed for sync', ap.sync_id, ':', err.message);
    }
  }
}

async function mirrorDependencyDelete(sourceTaskId, dependsOnId, type) {
  const aPairs = await getActivePairsForTask(sourceTaskId);
  for (const ap of aPairs) {
    const bPair = await db.queryOne(`
      SELECT CASE WHEN left_task_id = $1 THEN right_task_id ELSE left_task_id END AS paired
      FROM task_sync_pairs WHERE sync_id = $2 AND (left_task_id = $1 OR right_task_id = $1)
    `, [dependsOnId, ap.sync_id]);
    if (!bPair?.paired) continue;
    try {
      await db.execute(
        'DELETE FROM task_dependencies WHERE task_id = $1 AND depends_on_id = $2 AND type = $3',
        [ap.paired_task_id, bPair.paired, type]
      );
    } catch (err) {
      console.error('[sync] mirrorDependencyDelete failed for sync', ap.sync_id, ':', err.message);
    }
  }
}

// ── Project Sync endpoints ────────────────────────────────────────────────
app.get('/api/project-syncs', requireAuth, async (req, res) => {
  try {
    const { category_id } = req.query;
    if (!category_id) return res.status(400).json({ error: 'category_id is required' });
    const cat = await db.queryOne('SELECT workspace_id FROM categories WHERE id = $1', [category_id]);
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    await assertWorkspaceAccess(req.user.id, cat.workspace_id);

    const rows = await db.queryAll(`
      SELECT s.id, s.created_at,
        CASE WHEN s.left_category_id = $1 THEN s.right_category_id ELSE s.left_category_id END AS partner_category_id,
        CASE WHEN s.left_category_id = $1 THEN s.right_workspace_id ELSE s.left_workspace_id END AS partner_workspace_id,
        c.name AS partner_category_name,
        w.name AS partner_workspace_name,
        w.color AS partner_workspace_color
      FROM project_syncs s
      LEFT JOIN categories c ON c.id = (CASE WHEN s.left_category_id = $1 THEN s.right_category_id ELSE s.left_category_id END)
      LEFT JOIN workspaces w ON w.id = (CASE WHEN s.left_category_id = $1 THEN s.right_workspace_id ELSE s.left_workspace_id END)
      WHERE s.active = 1 AND (s.left_category_id = $1 OR s.right_category_id = $1)
      ORDER BY s.created_at DESC
    `, [category_id]);
    res.json(rows);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/project-syncs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/project-syncs', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { left_category_id, right_category_id } = req.body || {};
    if (!left_category_id || !right_category_id) return res.status(400).json({ error: 'left_category_id and right_category_id are required' });
    if (left_category_id === right_category_id) return res.status(400).json({ error: 'Cannot sync a category with itself' });

    const leftCat = await db.queryOne('SELECT id, workspace_id FROM categories WHERE id = $1', [left_category_id]);
    const rightCat = await db.queryOne('SELECT id, workspace_id FROM categories WHERE id = $1', [right_category_id]);
    if (!leftCat || !rightCat) return res.status(404).json({ error: 'One or both categories not found' });
    if (leftCat.workspace_id === rightCat.workspace_id) return res.status(400).json({ error: 'Cannot sync projects within the same workspace' });

    // Caller must be a member of BOTH workspaces
    await assertWorkspaceAccess(req.user.id, leftCat.workspace_id);
    await assertWorkspaceAccess(req.user.id, rightCat.workspace_id);

    // Reject if an active sync already exists between these two projects
    const existing = await db.queryOne(`
      SELECT id FROM project_syncs
      WHERE active = 1 AND (
        (left_category_id = $1 AND right_category_id = $2) OR
        (left_category_id = $2 AND right_category_id = $1)
      )
    `, [left_category_id, right_category_id]);
    if (existing) return res.status(409).json({ error: 'These projects are already synced' });

    const syncId = uuidv4();
    await db.transaction(async (client) => {
      await client.execute(`
        INSERT INTO project_syncs (id, left_category_id, right_category_id, left_workspace_id, right_workspace_id, created_by)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [syncId, left_category_id, right_category_id, leftCat.workspace_id, rightCat.workspace_id, req.user.id]);

      // Clone left tasks → right (full subtree + tags + comments + deps)
      const leftRoots = await client.queryAll(
        'SELECT * FROM tasks WHERE category_id = $1 AND parent_task_id IS NULL ORDER BY sort_order',
        [left_category_id]
      );
      for (const t of leftRoots) {
        await cloneTaskSubtree(client, t, rightCat.workspace_id, right_category_id, syncId, true, null);
      }

      // Clone right tasks → left
      const rightRoots = await client.queryAll(
        'SELECT * FROM tasks WHERE category_id = $1 AND parent_task_id IS NULL ORDER BY sort_order',
        [right_category_id]
      );
      for (const t of rightRoots) {
        await cloneTaskSubtree(client, t, leftCat.workspace_id, left_category_id, syncId, false, null);
      }
    });

    // Broadcast category-level invalidation so both workspace UIs refetch task lists
    broadcastEntityChange(leftCat.workspace_id, 'task', 'bulk', left_category_id, { category_id: left_category_id });
    broadcastEntityChange(rightCat.workspace_id, 'task', 'bulk', right_category_id, { category_id: right_category_id });

    const sync = await db.queryOne('SELECT * FROM project_syncs WHERE id = $1', [syncId]);
    res.json(sync);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/project-syncs error:', err);
    res.status(500).json({ error: 'Internal server error', detail: process.env.NODE_ENV !== 'production' ? err.message : undefined });
  }
});

app.delete('/api/project-syncs/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const sync = await db.queryOne('SELECT * FROM project_syncs WHERE id = $1 AND active = 1', [req.params.id]);
    if (!sync) return res.status(404).json({ error: 'Sync not found or already disconnected' });

    // Caller must have access to at least one side to disconnect
    let hasAccess = false;
    try { await assertWorkspaceAccess(req.user.id, sync.left_workspace_id); hasAccess = true; } catch { /* ignore */ }
    if (!hasAccess) {
      try { await assertWorkspaceAccess(req.user.id, sync.right_workspace_id); hasAccess = true; } catch { /* ignore */ }
    }
    if (!hasAccess) return res.status(403).json({ error: 'Access denied' });

    await db.execute(
      'UPDATE project_syncs SET active = 0, deactivated_at = NOW() WHERE id = $1',
      [req.params.id]
    );
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/project-syncs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/reorder', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { taskIds, workspace_id } = req.body;
    if (!Array.isArray(taskIds)) return res.status(400).json({ error: 'taskIds array required' });
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    if (taskIds.some(id => typeof id !== 'string')) return res.status(400).json({ error: 'taskIds must be an array of strings' });
    if (taskIds.length === 0) return res.json({ success: true });
    if (taskIds.length > 5000) return res.status(400).json({ error: 'Too many task IDs (max 5000)' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const existingRows = await db.queryAll(
      'SELECT id FROM tasks WHERE id = ANY($1::text[]) AND workspace_id = $2',
      [taskIds, workspace_id]
    );
    const existingIds = new Set(existingRows.map(r => r.id));
    const validIds = taskIds.filter(id => existingIds.has(id));
    if (validIds.length > 0) {
      // Batch UPDATE using unnest instead of N individual UPDATEs
      const ids = [];
      const orders = [];
      for (let i = 0; i < validIds.length; i++) {
        ids.push(validIds[i]);
        orders.push(i);
      }
      await db.execute(
        `UPDATE tasks SET sort_order = batch.new_order, updated_at = NOW()
         FROM (SELECT unnest($1::text[]) as id, unnest($2::int[]) as new_order) batch
         WHERE tasks.id = batch.id`,
        [ids, orders]
      );
    }
    broadcastEntityChange(workspace_id, 'task', 'reorder', 'batch', { taskIds });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/tasks/reorder error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Documents ──

app.get('/api/docs', requireAuth, async (req, res) => {
  try {
    const { category_id, parent_id, workspace_id, limit: limitParam, offset: offsetParam } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    const limit = Math.min(Math.max(parseInt(limitParam, 10) || DOCS_DEFAULT_LIMIT, 1), DOCS_MAX_LIMIT);
    const offset = Math.max(parseInt(offsetParam, 10) || 0, 0);
    let accessibleDocIds = null; // null = all
    try {
      await assertWorkspaceAccess(req.user.id, workspace_id);
    } catch {
      const catRows = await db.queryAll(
        'SELECT cm.category_id FROM category_members cm INNER JOIN categories c ON c.id = cm.category_id WHERE c.workspace_id = $1 AND cm.user_id = $2',
        [workspace_id, req.user.id]
      );
      const catIds = catRows.map(r => r.category_id);
      const docMemberRows = await db.queryAll(
        'SELECT dm.doc_id FROM doc_members dm INNER JOIN docs d ON d.id = dm.doc_id WHERE d.workspace_id = $1 AND dm.user_id = $2',
        [workspace_id, req.user.id]
      );
      const directDocIds = docMemberRows.map(r => r.doc_id);
      if (catIds.length === 0 && directDocIds.length === 0) return res.status(403).json({ error: 'Access denied' });
      const catDocIds = catIds.length > 0
        ? (await db.queryAll('SELECT id FROM docs WHERE category_id = ANY($1::text[]) AND workspace_id = $2', [catIds, workspace_id])).map(r => r.id)
        : [];
      accessibleDocIds = [...new Set([...catDocIds, ...directDocIds])];
    }
    let paramIdx = 1;
    let query = `SELECT * FROM docs WHERE workspace_id = $${paramIdx++}`;
    const params = [workspace_id];
    if (accessibleDocIds !== null) {
      query += ` AND id = ANY($${paramIdx++}::text[])`;
      params.push(accessibleDocIds);
    }
    if (category_id) { query += ` AND category_id = $${paramIdx++}`; params.push(category_id); }
    if (parent_id === 'null' || parent_id === '') {
      query += ' AND parent_id IS NULL';
    } else if (parent_id) {
      query += ` AND parent_id = $${paramIdx++}`;
      params.push(parent_id);
    }
    query += ' ORDER BY sort_order, created_at';
    // Window function gives total count in one pass — no second query needed
    const pagedQuery = `SELECT *, COUNT(*) OVER()::bigint AS _total FROM (${query}) AS _q LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    params.push(limit, offset);
    const rawRows = await db.queryAll(pagedQuery, params);
    const total = rawRows.length > 0 ? Number(rawRows[0]._total) : 0;
    const docs = rawRows.map(r => { const { _total, ...d } = r; return d; });
    res.json({ docs, total, limit, offset, hasMore: offset + docs.length < total });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/tree', requireAuth, async (req, res) => {
  try {
    const { category_id, workspace_id, depth: depthParam } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    // depth=1 → root only, depth=2 → root+children, etc. Default 3 (sidebar nav). Max 6.
    const depth = Math.min(Math.max(parseInt(depthParam, 10) || 3, 1), 6);
    let accessibleDocIds = null;
    try {
      await assertWorkspaceAccess(req.user.id, workspace_id);
    } catch {
      const catRows = await db.queryAll(
        'SELECT cm.category_id FROM category_members cm INNER JOIN categories c ON c.id = cm.category_id WHERE c.workspace_id = $1 AND cm.user_id = $2',
        [workspace_id, req.user.id]
      );
      const catIds = catRows.map(r => r.category_id);
      const docMemberRows = await db.queryAll(
        'SELECT dm.doc_id FROM doc_members dm INNER JOIN docs d ON d.id = dm.doc_id WHERE d.workspace_id = $1 AND dm.user_id = $2',
        [workspace_id, req.user.id]
      );
      const directDocIds = docMemberRows.map(r => r.doc_id);
      if (catIds.length === 0 && directDocIds.length === 0) return res.status(403).json({ error: 'Access denied' });
      const catDocIds = catIds.length > 0
        ? (await db.queryAll('SELECT id FROM docs WHERE category_id = ANY($1::text[]) AND workspace_id = $2', [catIds, workspace_id])).map(r => r.id)
        : [];
      accessibleDocIds = [...new Set([...catDocIds, ...directDocIds])];
    }
    // Recursive CTE limited to requested depth — returns full shallow tree in one query.
    // Build params array first so placeholder indices are unambiguous.
    const params = [workspace_id]; // $1
    let accessFilter = '';
    if (accessibleDocIds !== null) {
      params.push(accessibleDocIds);
      accessFilter = ` AND d.id = ANY($${params.length}::text[])`;
    }
    let catFilter = '';
    if (category_id) {
      params.push(category_id);
      catFilter = ` AND d.category_id = $${params.length}`;
    }
    params.push(depth);
    const depthIdx = params.length; // $2, $3, or $4 depending on filters
    const treeQuery = `
      WITH RECURSIVE tree(id, title, parent_id, category_id, sort_order, created_at, updated_at, node_depth) AS (
        SELECT d.id, d.title, d.parent_id, d.category_id, d.sort_order, d.created_at, d.updated_at, 1
        FROM docs d
        WHERE d.workspace_id = $1${accessFilter}${catFilter} AND d.parent_id IS NULL
        UNION ALL
        SELECT d.id, d.title, d.parent_id, d.category_id, d.sort_order, d.created_at, d.updated_at, t.node_depth + 1
        FROM docs d
        INNER JOIN tree t ON d.parent_id = t.id
        WHERE d.workspace_id = $1${accessFilter} AND t.node_depth < $${depthIdx}
      )
      SELECT id, title, parent_id, category_id, sort_order, created_at, updated_at FROM tree
      ORDER BY sort_order, created_at
      LIMIT ${DOCS_MAX_LIMIT}
    `;
    res.json(await db.queryAll(treeQuery, params));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/tree error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id', requireAuth, async (req, res) => {
  try {
    await assertDocReadAccess(req.user.id, req.params.id);
    const doc = await db.queryOne('SELECT * FROM docs WHERE id = $1', [req.params.id]);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    res.json(doc);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/children', requireAuth, async (req, res) => {
  try {
    await assertDocReadAccess(req.user.id, req.params.id);
    res.json(await db.queryAll('SELECT * FROM docs WHERE parent_id = $1 ORDER BY sort_order, created_at', [req.params.id]));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/children error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/breadcrumbs', requireAuth, async (req, res) => {
  try {
    await assertDocReadAccess(req.user.id, req.params.id);
    const breadcrumbs = await db.queryAll(`
      WITH RECURSIVE tree(id, title, parent_id, depth) AS (
        SELECT id, title, parent_id, 0 FROM docs WHERE id = $1
        UNION ALL
        SELECT d.id, d.title, d.parent_id, t.depth + 1
        FROM docs d INNER JOIN tree t ON d.id = t.parent_id
        WHERE t.depth < 50
      )
      SELECT id, title FROM tree ORDER BY depth DESC
    `, [req.params.id]);
    if (breadcrumbs.length === 0) return res.status(404).json({ error: 'Document not found' });
    res.json(breadcrumbs);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/breadcrumbs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/members', requireAuth, async (req, res) => {
  try {
    await assertDocReadAccess(req.user.id, req.params.id);
    const members = await db.queryAll(`
      SELECT dm.doc_id, dm.user_id, dm.role, dm.joined_at, u.name, u.email
      FROM doc_members dm INNER JOIN users u ON u.id = dm.user_id
      WHERE dm.doc_id = $1 ORDER BY dm.joined_at ASC
    `, [req.params.id]);
    res.json(members);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/docs/:id/members', requireAuth, writeLimiter, async (req, res) => {
  try {
    const access = await assertDocReadAccess(req.user.id, req.params.id);
    // Only workspace/category members or doc editors can invite
    if (access.scope === 'doc' && access.role !== 'editor') {
      return res.status(403).json({ error: 'Only editors can invite members' });
    }
    const { email, role } = req.body;
    if (!email) return res.status(400).json({ error: 'email is required' });
    if (!['editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'role must be editor or viewer' });
    const invitee = await db.queryOne('SELECT id, email, email_notify FROM users WHERE email = $1', [email.toLowerCase().trim()]);
    if (!invitee) return res.status(404).json({ error: 'User not found' });
    const doc = await db.queryOne(
      `SELECT d.workspace_id, d.title, w.slug AS workspace_slug, u.slug AS owner_slug
       FROM docs d
       INNER JOIN workspaces w ON w.id = d.workspace_id
       LEFT JOIN users u ON u.id = w.created_by
       WHERE d.id = $1`,
      [req.params.id]
    );
    // Check invitee is not already a workspace member (they already have full access)
    const alreadyWsMember = await db.queryOne(
      'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [doc.workspace_id, invitee.id]
    );
    if (alreadyWsMember) return res.status(400).json({ error: 'User is already a workspace member' });
    await db.execute(
      'INSERT INTO doc_members (doc_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (doc_id, user_id) DO UPDATE SET role = EXCLUDED.role',
      [req.params.id, invitee.id, role]
    );
    const member = await db.queryOne(
      'SELECT dm.doc_id, dm.user_id, dm.role, dm.joined_at, u.name, u.email FROM doc_members dm INNER JOIN users u ON u.id = dm.user_id WHERE dm.doc_id = $1 AND dm.user_id = $2',
      [req.params.id, invitee.id]
    );
    const inviter = await db.queryOne('SELECT name, email FROM users WHERE id = $1', [req.user.id]);
    const frontend = String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
    const openUrl = doc?.workspace_slug && doc?.owner_slug
      ? `${frontend}/workspace/${encodeURIComponent(doc.owner_slug)}/${encodeURIComponent(doc.workspace_slug)}`
      : `${frontend}/documents`;
    void sendEmailEvent('doc.invite', {
      to: invitee.email_notify || invitee.email,
      template: 'collaborationInvite',
      data: {
        inviterName: inviter?.name || inviter?.email,
        targetName: doc?.title || 'Document',
        targetType: 'document',
        role,
        openUrl,
      },
    });
    res.json(member);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/docs/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/docs/:id/members/:userId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const access = await assertDocReadAccess(req.user.id, req.params.id);
    if (access.scope === 'doc' && access.role !== 'editor') {
      return res.status(403).json({ error: 'Only editors can manage members' });
    }
    const { role } = req.body;
    if (!['editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'role must be editor or viewer' });
    const updated = await db.execute(
      'UPDATE doc_members SET role = $1 WHERE doc_id = $2 AND user_id = $3',
      [role, req.params.id, req.params.userId]
    );
    if (updated.rowCount === 0) return res.status(404).json({ error: 'Member not found' });
    const member = await db.queryOne(
      'SELECT dm.doc_id, dm.user_id, dm.role, dm.joined_at, u.name, u.email FROM doc_members dm INNER JOIN users u ON u.id = dm.user_id WHERE dm.doc_id = $1 AND dm.user_id = $2',
      [req.params.id, req.params.userId]
    );
    const doc = await db.queryOne('SELECT title, workspace_id FROM docs WHERE id = $1', [req.params.id]);
    const { url } = await getWorkspaceOpenUrl(doc?.workspace_id);
    void sendEmailEvent('doc.role_changed', {
      to: member.email,
      template: 'accessChanged',
      data: {
        title: 'Your document role changed',
        message: `Your role in "${doc?.title || 'Document'}" is now ${role}.`,
        openUrl: url,
      },
    });
    res.json(member);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/docs/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/docs/:id/members/:userId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const access = await assertDocReadAccess(req.user.id, req.params.id);
    // Allow self-removal or editors/workspace members to remove others
    if (req.params.userId !== req.user.id) {
      if (access.scope === 'doc' && access.role !== 'editor') {
        return res.status(403).json({ error: 'Only editors can remove members' });
      }
    }
    const target = await db.queryOne(
      'SELECT dm.user_id, u.email, u.email_notify FROM doc_members dm INNER JOIN users u ON u.id = dm.user_id WHERE dm.doc_id = $1 AND dm.user_id = $2',
      [req.params.id, req.params.userId]
    );
    await db.execute('DELETE FROM doc_members WHERE doc_id = $1 AND user_id = $2', [req.params.id, req.params.userId]);
    const doc = await db.queryOne('SELECT title FROM docs WHERE id = $1', [req.params.id]);
    if (target) {
      void sendEmailEvent('doc.member_removed', {
        to: target.email_notify || target.email,
        template: 'accessChanged',
        data: {
          title: 'Document access removed',
          message: `Your access to "${doc?.title || 'Document'}" was removed.`,
        },
      });
    }
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/docs/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/assignable-users', requireAuth, async (req, res) => {
  try {
    const access = await assertDocReadAccess(req.user.id, req.params.id);
    const doc = await db.queryOne('SELECT workspace_id, category_id FROM docs WHERE id = $1', [req.params.id]);
    // Get all workspace members + category members (if doc belongs to a category)
    const wsMembers = await db.queryAll(
      'SELECT u.id, u.name, u.email FROM workspace_members wm INNER JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = $1',
      [access.workspace_id || doc.workspace_id]
    );
    let catMembers = [];
    if (doc.category_id) {
      catMembers = await db.queryAll(
        'SELECT u.id, u.name, u.email FROM category_members cm INNER JOIN users u ON u.id = cm.user_id WHERE cm.category_id = $1',
        [doc.category_id]
      );
    }
    const seen = new Set();
    const users = [];
    for (const u of [...wsMembers, ...catMembers]) {
      if (!seen.has(u.id)) { seen.add(u.id); users.push(u); }
    }
    res.json(users);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/assignable-users error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/docs', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, content, parent_id, category_id, workspace_id } = req.body;
    if (title !== undefined && String(title).length > 500) {
      return res.status(400).json({ error: 'Title too long (max 500 chars)' });
    }
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (parent_id) {
      const parentExists = await db.queryOne('SELECT id FROM docs WHERE id = $1 AND workspace_id = $2', [parent_id, workspace_id]);
      if (!parentExists) return res.status(400).json({ error: 'Parent document not found' });
    }
    if (category_id) {
      const catExists = await db.queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [category_id, workspace_id]);
      if (!catExists) return res.status(400).json({ error: 'Category not found' });
    }
    const id = uuidv4();
    const estimatedDocBytes = Buffer.byteLength((title || 'Untitled') + (content || ''), 'utf8') + 200;
    await db.transaction(async (client) => {
      const docQuota = await checkStorageQuotaClient(client, req.user.id, estimatedDocBytes);
      if (!docQuota.allowed) {
        throw Object.assign(new Error('Storage quota exceeded'), { httpStatus: 413, quota: docQuota });
      }
      const maxOrder = await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS NOT DISTINCT FROM $1 AND workspace_id = $2', [parent_id || null, workspace_id || '']);
      await client.execute('INSERT INTO docs (id, title, content, parent_id, category_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [id, title || 'Untitled', content || '', parent_id || null, category_id || null, maxOrder.next, workspace_id || '']);
      await addStorageClient(client, req.user.id, estimatedDocBytes);
    });
    const newDoc = await db.queryOne('SELECT * FROM docs WHERE id = $1', [id]);
    broadcastEntityChange(workspace_id, 'doc', 'create', id, newDoc);
    res.json(newDoc);
  } catch (err) {
    if (err.httpStatus === 413 && err.quota) {
      return res.status(413).json({
        error: `Storage quota exceeded (${formatBytes(err.quota.current)} used of ${formatBytes(err.quota.limit)}). Delete some content or ask an admin to increase your limit.`,
      });
    }
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/docs/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id, content, workspace_id FROM docs WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Document not found' });
    const access = await assertDocReadAccess(req.user.id, req.params.id);
    if (access.scope === 'doc' && access.role !== 'editor') {
      return res.status(403).json({ error: 'You need editor access to modify this document' });
    }

    if (req.body.title !== undefined && String(req.body.title).length > 500) {
      return res.status(400).json({ error: 'Title too long (max 500 chars)' });
    }
    if (req.body.parent_id !== undefined && req.body.parent_id !== null) {
      if (req.body.parent_id === req.params.id) {
        return res.status(400).json({ error: 'Document cannot be its own parent' });
      }
      const parentExists = await db.queryOne('SELECT id, parent_id, workspace_id FROM docs WHERE id = $1', [req.body.parent_id]);
      if (!parentExists) return res.status(400).json({ error: 'Parent document not found' });
      if (parentExists.workspace_id !== existing.workspace_id) {
        return res.status(400).json({ error: 'Parent document must be in the same workspace' });
      }
      let check = parentExists;
      let depth = 0;
      while (check && check.parent_id && depth < 50) {
        if (check.parent_id === req.params.id) {
          return res.status(400).json({ error: 'Circular parent reference detected' });
        }
        check = await db.queryOne('SELECT id, parent_id FROM docs WHERE id = $1', [check.parent_id]);
        depth++;
      }
    }

    // Validate category_id belongs to same workspace
    if (req.body.category_id !== undefined && req.body.category_id !== null) {
      const catExists = await db.queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [req.body.category_id, existing.workspace_id]);
      if (!catExists) return res.status(400).json({ error: 'Category not found or not in this workspace' });
    }

    const fields = ['title', 'content', 'parent_id', 'category_id', 'sort_order'];
    const fieldUpdates = [];
    const updates = [];
    const params = [];
    let paramIdx = 1;
    for (const field of fields) {
      if (req.body[field] !== undefined) {
        fieldUpdates.push(field);
        updates.push(`${field} = $${paramIdx++}`);
        params.push(req.body[field]);
      }
    }
    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    validateUpdateFields('docs', fieldUpdates);

    let contentDeltaBytes = 0;
    if (req.body.content !== undefined) {
      const oldBytes = Buffer.byteLength(existing.content || '', 'utf8');
      const newBytes = Buffer.byteLength(req.body.content || '', 'utf8');
      contentDeltaBytes = newBytes - oldBytes;
    }

    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.transaction(async (client) => {
      if (contentDeltaBytes > 0) {
        const quota = await checkStorageQuotaClient(client, req.user.id, contentDeltaBytes);
        if (!quota.allowed) {
          throw Object.assign(new Error('Storage quota exceeded'), { httpStatus: 413, quota });
        }
      }
      await client.execute(`UPDATE docs SET ${updates.join(', ')} WHERE id = $${paramIdx}`, params);
      if (contentDeltaBytes > 0) await addStorageClient(client, req.user.id, contentDeltaBytes);
      else if (contentDeltaBytes < 0) await freeStorageClient(client, req.user.id, -contentDeltaBytes);
    });
    const updatedDoc = await db.queryOne('SELECT * FROM docs WHERE id = $1', [req.params.id]);
    broadcastEntityChange(existing.workspace_id, 'doc', 'update', req.params.id, updatedDoc);
    res.json(updatedDoc);
  } catch (err) {
    if (err.httpStatus === 413 && err.quota) {
      return res.status(413).json({
        error: `Storage quota exceeded (${formatBytes(err.quota.current)} used of ${formatBytes(err.quota.limit)}). Delete some content or ask an admin to increase your limit.`,
      });
    }
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/docs/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id, workspace_id FROM docs WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Document not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);
    const allDocIdsRows = await db.queryAll(`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM docs WHERE id = $1
        UNION ALL
        SELECT d.id FROM docs d INNER JOIN tree t ON d.parent_id = t.id
      )
      SELECT id FROM tree
    `, [req.params.id]);
    const allDocIds = allDocIdsRows.map(r => r.id);
    const docsToDelete = await db.queryAll('SELECT title, content FROM docs WHERE id = ANY($1::text[])', [allDocIds]);
    const totalBytes = docsToDelete.reduce(
      (sum, d) => sum + Buffer.byteLength((d.title || '') + (d.content || ''), 'utf8') + 200, 0
    );
    await db.transaction(async (client) => {
      await client.execute('DELETE FROM shares WHERE doc_id = ANY($1::text[])', [allDocIds]);
      await client.execute('DELETE FROM doc_members WHERE doc_id = ANY($1::text[])', [allDocIds]);
      await client.execute('DELETE FROM docs WHERE id = ANY($1::text[])', [allDocIds]);
    });
    await freeStorage(req.user.id, totalBytes);
    broadcastEntityChange(existing.workspace_id, 'doc', 'delete', req.params.id, { id: req.params.id, deletedIds: allDocIds });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Shares ──

// Task/document links

async function loadTaskDocPair(taskId, docId) {
  const [task, doc] = await Promise.all([
    db.queryOne('SELECT id, title, task_number, status, priority, workspace_id FROM tasks WHERE id = $1', [taskId]),
    db.queryOne('SELECT id, title, parent_id, category_id, workspace_id, updated_at FROM docs WHERE id = $1', [docId]),
  ]);
  if (!task) throw Object.assign(new Error('Task not found'), { httpStatus: 404 });
  if (!doc) throw Object.assign(new Error('Document not found'), { httpStatus: 404 });
  if (task.workspace_id !== doc.workspace_id) {
    throw Object.assign(new Error('Task and document must be in the same workspace'), { httpStatus: 400 });
  }
  return { task, doc };
}

app.get('/api/tasks/:id/docs', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const docs = await db.queryAll(`
      SELECT d.id, d.title, d.content, d.parent_id, d.category_id, d.sort_order, d.workspace_id, d.created_at, d.updated_at,
             l.created_at AS linked_at
      FROM task_doc_links l
      INNER JOIN docs d ON d.id = l.doc_id
      WHERE l.task_id = $1
      ORDER BY l.created_at DESC, d.updated_at DESC
    `, [req.params.id]);
    res.json(docs);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/tasks/:id/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/:id/docs', requireAuth, writeLimiter, async (req, res) => {
  try {
    const rawDocIds = Array.isArray(req.body?.doc_ids) ? req.body.doc_ids : (req.body?.doc_id ? [req.body.doc_id] : []);
    const docIds = [...new Set(rawDocIds.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))];
    if (docIds.length === 0) return res.status(400).json({ error: 'doc_id or doc_ids is required' });
    if (docIds.length > 200) return res.status(400).json({ error: 'Max 200 documents per request' });
    const task = await db.queryOne('SELECT id, title, task_number, status, priority, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const docs = await db.queryAll(
      'SELECT id, title, parent_id, category_id, workspace_id, updated_at FROM docs WHERE id = ANY($1::text[])',
      [docIds]
    );
    if (docs.length !== docIds.length) return res.status(404).json({ error: 'One or more documents were not found' });
    if (docs.some(doc => doc.workspace_id !== task.workspace_id)) {
      return res.status(400).json({ error: 'All documents must be in the same workspace as the task' });
    }
    await db.transaction(async (client) => {
      for (const doc of docs) {
        await client.execute(
          `INSERT INTO task_doc_links (task_id, doc_id, workspace_id, created_by)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (task_id, doc_id) DO NOTHING`,
          [task.id, doc.id, task.workspace_id, req.user.id === '__api_token__' ? null : req.user.id]
        );
      }
    });
    broadcastEntityChange(task.workspace_id, 'task', 'update', task.id, { id: task.id });
    for (const doc of docs) broadcastEntityChange(doc.workspace_id, 'doc', 'update', doc.id, { id: doc.id });
    res.json({ success: true, docs });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/tasks/:id/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id/docs/:docId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { task, doc } = await loadTaskDocPair(req.params.id, req.params.docId);
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    await db.execute('DELETE FROM task_doc_links WHERE task_id = $1 AND doc_id = $2', [task.id, doc.id]);
    broadcastEntityChange(task.workspace_id, 'task', 'update', task.id, { id: task.id });
    broadcastEntityChange(doc.workspace_id, 'doc', 'update', doc.id, { id: doc.id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/tasks/:id/docs/:docId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/tasks', requireAuth, async (req, res) => {
  try {
    const access = await assertDocReadAccess(req.user.id, req.params.id);
    const tasks = (await db.queryAll(`
      SELECT t.*, l.created_at AS linked_at
      FROM task_doc_links l
      INNER JOIN tasks t ON t.id = l.task_id
      WHERE l.doc_id = $1 AND l.workspace_id = $2
      ORDER BY l.created_at DESC, t.task_number
    `, [req.params.id, access.workspace_id])).map(parseTaskRow);
    res.json(tasks);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/docs/:id/tasks', requireAuth, writeLimiter, async (req, res) => {
  try {
    const rawTaskIds = Array.isArray(req.body?.task_ids) ? req.body.task_ids : (req.body?.task_id ? [req.body.task_id] : []);
    const taskIds = [...new Set(rawTaskIds.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))];
    if (taskIds.length === 0) return res.status(400).json({ error: 'task_id or task_ids is required' });
    if (taskIds.length > 200) return res.status(400).json({ error: 'Max 200 tasks per request' });
    const doc = await db.queryOne('SELECT id, title, parent_id, category_id, workspace_id, updated_at FROM docs WHERE id = $1', [req.params.id]);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    await assertWorkspaceAccess(req.user.id, doc.workspace_id);
    const tasks = await db.queryAll(
      'SELECT id, title, task_number, status, priority, workspace_id FROM tasks WHERE id = ANY($1::text[])',
      [taskIds]
    );
    if (tasks.length !== taskIds.length) return res.status(404).json({ error: 'One or more tasks were not found' });
    if (tasks.some(task => task.workspace_id !== doc.workspace_id)) {
      return res.status(400).json({ error: 'All tasks must be in the same workspace as the document' });
    }
    await db.transaction(async (client) => {
      for (const task of tasks) {
        await client.execute(
          `INSERT INTO task_doc_links (task_id, doc_id, workspace_id, created_by)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (task_id, doc_id) DO NOTHING`,
          [task.id, doc.id, doc.workspace_id, req.user.id === '__api_token__' ? null : req.user.id]
        );
      }
    });
    for (const task of tasks) broadcastEntityChange(task.workspace_id, 'task', 'update', task.id, { id: task.id });
    broadcastEntityChange(doc.workspace_id, 'doc', 'update', doc.id, { id: doc.id });
    res.json({ success: true, tasks: tasks.map(parseTaskRow) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/docs/:id/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/docs/:id/tasks/:taskId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { task, doc } = await loadTaskDocPair(req.params.taskId, req.params.id);
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    await db.execute('DELETE FROM task_doc_links WHERE task_id = $1 AND doc_id = $2', [task.id, doc.id]);
    broadcastEntityChange(task.workspace_id, 'task', 'update', task.id, { id: task.id });
    broadcastEntityChange(doc.workspace_id, 'doc', 'update', doc.id, { id: doc.id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/docs/:id/tasks/:taskId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

function computeTaskMetrics(tasks) {
  const total = tasks.length;
  const completed = tasks.filter(t => t.status === 'Completed').length;
  const inProgress = tasks.filter(t => t.status === 'In process').length;
  const stalled = tasks.filter(t => t.status === 'Stalled').length;
  const todo = tasks.filter(t => t.status === 'Todo').length;

  function parseDMY(s) {
    if (!s) return null;
    const parts = s.split('/');
    if (parts.length !== 3) return null;
    const dt = new Date(+parts[2], +parts[1] - 1, +parts[0]);
    return isNaN(dt.getTime()) ? null : dt;
  }

  const startDates = tasks
    .map(t => parseDMY(t.start_date))
    .filter(Boolean)
    .sort((a, b) => a - b);

  const deadlines = tasks
    .map(t => parseDMY(t.estimate_deadline))
    .filter(Boolean)
    .sort((a, b) => a - b);

  const startDate = startDates.length > 0 ? startDates[0].toISOString().split('T')[0] : null;
  const endDate = deadlines.length > 0 ? deadlines[deadlines.length - 1].toISOString().split('T')[0] : null;

  const totalTimeDays = tasks.reduce((sum, t) => {
    const td = t.time_to_do || '';
    const hourMatch = td.match(/([\d.]+)\s*hours?/i);
    const dayMatch = td.match(/([\d.]+)\s*days?/i);
    if (dayMatch) return sum + parseFloat(dayMatch[1]);
    if (hourMatch) return sum + parseFloat(hourMatch[1]) / 8;
    return sum;
  }, 0);

  return { total, completed, inProgress, stalled, todo, completionRate: total > 0 ? Math.round((completed / total) * 100) : 0, startDate, endDate, totalWorkloadDays: Math.round(totalTimeDays * 10) / 10 };
}

async function loadTasksForCategory(categoryId, workspaceId, limit = 10000) {
  let tasks = [];
  let categoryName = 'All Tasks';
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10000, 1), 50000);
  if (categoryId) {
    const cat = await db.queryOne('SELECT * FROM categories WHERE id = $1', [categoryId]);
    if (cat) {
      categoryName = cat.name;
      if (cat.type === 'project') {
        let q = 'SELECT * FROM tasks WHERE work_for = $1';
        const p = [cat.name];
        let paramIdx = 2;
        if (workspaceId) { q += ` AND workspace_id = $${paramIdx++}`; p.push(workspaceId); }
        q += ` ORDER BY sort_order, task_number LIMIT $${paramIdx}`;
        p.push(safeLimit);
        tasks = (await db.queryAll(q, p)).map(parseTaskRow);
      } else {
        let q = 'SELECT * FROM tasks WHERE category_id = $1';
        const p = [categoryId];
        let paramIdx = 2;
        if (workspaceId) { q += ` AND workspace_id = $${paramIdx++}`; p.push(workspaceId); }
        q += ` ORDER BY sort_order, task_number LIMIT $${paramIdx}`;
        p.push(safeLimit);
        tasks = (await db.queryAll(q, p)).map(parseTaskRow);
      }
    }
  } else if (workspaceId) {
    tasks = (await db.queryAll('SELECT * FROM tasks WHERE workspace_id = $1 ORDER BY sort_order, task_number LIMIT $2', [workspaceId, safeLimit])).map(parseTaskRow);
  } else {
    tasks = [];
  }
  return { tasks, categoryName };
}

// ── Notes ─────────────────────────────────────────────────────────────────────

app.get('/api/notes', requireAuth, async (req, res) => {
  try {
    const workspaceId = req.query.workspace_id;
    if (!workspaceId) return res.status(400).json({ error: 'workspace_id required' });
    await assertWorkspaceAccess(req.user.id, workspaceId);
    const rows = await db.queryAll(
      'SELECT * FROM notes WHERE workspace_id = $1 AND is_archived = 0 ORDER BY parent_id NULLS FIRST, sort_order ASC, created_at ASC',
      [workspaceId]
    );
    res.json(rows);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/notes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/notes/favorites', requireAuth, async (req, res) => {
  try {
    const workspaceId = req.query.workspace_id;
    if (!workspaceId) return res.status(400).json({ error: 'workspace_id required' });
    await assertWorkspaceAccess(req.user.id, workspaceId);
    const rows = await db.queryAll(
      'SELECT * FROM notes WHERE workspace_id = $1 AND is_favorite = 1 AND is_archived = 0 ORDER BY updated_at DESC',
      [workspaceId]
    );
    res.json(rows);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/notes/favorites error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/notes/:id', requireAuth, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT * FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    res.json(note);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/notes/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/notes', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, content, icon, cover_url, parent_id, workspace_id, sort_order, type } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (parent_id) {
      const parent = await db.queryOne('SELECT id FROM notes WHERE id = $1 AND workspace_id = $2', [parent_id, workspace_id]);
      if (!parent) return res.status(400).json({ error: 'Parent note not found' });
    }
    const noteType = type === 'section' ? 'section' : 'page';
    const id = uuidv4();
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO notes (id, title, content, icon, cover_url, parent_id, workspace_id, created_by, sort_order, type, is_favorite, is_archived, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,0,$11,$11)`,
      [id, (title || 'Untitled').slice(0, 500), content || '', icon || '', cover_url || '',
       parent_id || null, workspace_id, req.user.id, sort_order ?? 0, noteType, now]
    );
    const note = await db.queryOne('SELECT * FROM notes WHERE id = $1', [id]);
    broadcastEntityChange(workspace_id, 'note', 'created', id, note);
    res.json(note);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/notes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/notes/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT * FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    const fields = req.body || {};
    const allowed = ALLOWED_UPDATE_FIELDS.notes;
    const updates = Object.keys(fields).filter(k => allowed.has(k));
    if (updates.length === 0) return res.status(400).json({ error: 'No valid fields to update' });
    // Validate new parent_id belongs to same workspace (prevent cross-workspace moves)
    if ('parent_id' in fields && fields.parent_id) {
      const parentNote = await db.queryOne(
        'SELECT id FROM notes WHERE id = $1 AND workspace_id = $2',
        [fields.parent_id, note.workspace_id]
      );
      if (!parentNote) return res.status(400).json({ error: 'Parent note not found in this workspace' });
      // Prevent circular references: new parent must not be a descendant of this note
      const descendants = await db.queryAll(
        `WITH RECURSIVE tree(id) AS (
           SELECT id FROM notes WHERE id = $1
           UNION ALL SELECT n.id FROM notes n INNER JOIN tree t ON n.parent_id = t.id
         ) SELECT id FROM tree`,
        [req.params.id]
      );
      const descIds = new Set(descendants.map(r => r.id));
      if (descIds.has(fields.parent_id)) {
        return res.status(400).json({ error: 'Cannot move a note into one of its own sub-pages' });
      }
    }
    // Always bump updated_at
    if (!updates.includes('updated_at')) updates.push('updated_at');
    const values = updates.map(k => k === 'updated_at' ? new Date().toISOString() : fields[k]);
    const setClauses = updates.map((k, i) => `${k} = $${i + 2}`).join(', ');
    await db.execute(`UPDATE notes SET ${setClauses} WHERE id = $1`, [req.params.id, ...values]);
    const updated = await db.queryOne('SELECT * FROM notes WHERE id = $1', [req.params.id]);
    broadcastEntityChange(note.workspace_id, 'note', 'updated', req.params.id, updated);
    res.json(updated);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/notes/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/notes/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT * FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    await db.execute('DELETE FROM notes WHERE id = $1', [req.params.id]);
    broadcastEntityChange(note.workspace_id, 'note', 'deleted', req.params.id, { id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/notes/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Note Comments ───────────────────────────────────────────────────────────────────────

// Must come BEFORE /api/notes/:id routes that might shadow 'comments' as an id segment
app.put('/api/notes/comments/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const comment = await db.queryOne('SELECT * FROM note_comments WHERE id = $1', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    if (comment.user_id !== req.user.id) return res.status(403).json({ error: 'You can only edit your own comments' });
    const { content } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    const now = new Date().toISOString();
    await db.execute(
      'UPDATE note_comments SET content = $1, is_edited = 1, updated_at = $2 WHERE id = $3',
      [String(content).slice(0, 5000), now, req.params.id]
    );
    const updated = await db.queryOne('SELECT * FROM note_comments WHERE id = $1', [req.params.id]);
    broadcastEntityChange(comment.workspace_id, 'note_comment', 'updated', req.params.id, updated);
    res.json(updated);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/notes/comments/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/notes/comments/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const comment = await db.queryOne('SELECT * FROM note_comments WHERE id = $1', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    if (comment.user_id !== req.user.id) {
      const role = await assertWorkspaceAccess(req.user.id, comment.workspace_id);
      if (!['owner', 'admin'].includes(role)) return res.status(403).json({ error: 'Cannot delete this comment' });
    }
    await db.execute('DELETE FROM note_comments WHERE id = $1', [req.params.id]);
    broadcastEntityChange(comment.workspace_id, 'note_comment', 'deleted', req.params.id, { id: req.params.id, note_id: comment.note_id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/notes/comments/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/notes/:id/comments', requireAuth, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT workspace_id FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 100));
    const offset = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      db.queryAll(
        `SELECT c.id, c.note_id, c.parent_comment_id, c.workspace_id, c.user_id,
                COALESCE(u.name, c.user_name) AS user_name,
                c.content, c.is_edited, c.created_at, c.updated_at
           FROM note_comments c
           LEFT JOIN users u ON u.id = c.user_id
          WHERE c.note_id = $1
          ORDER BY c.created_at ASC
          LIMIT $2 OFFSET $3`,
        [req.params.id, limit, offset]
      ),
      db.queryOne('SELECT COUNT(*)::int AS n FROM note_comments WHERE note_id = $1', [req.params.id]),
    ]);
    res.json({ comments: rows, total: total?.n ?? 0, page, limit });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/notes/:id/comments error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/notes/:id/comments', requireAuth, writeLimiter, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT workspace_id FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    const { content, parent_comment_id } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (parent_comment_id) {
      const parent = await db.queryOne(
        'SELECT id FROM note_comments WHERE id = $1 AND note_id = $2',
        [parent_comment_id, req.params.id]
      );
      if (!parent) return res.status(400).json({ error: 'Parent comment not found in this note' });
    }
    const user = await db.queryOne('SELECT name FROM users WHERE id = $1', [req.user.id]);
    const id = uuidv4();
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO note_comments (id, note_id, parent_comment_id, workspace_id, user_id, user_name, content, is_edited, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$8)`,
      [id, req.params.id, parent_comment_id || null, note.workspace_id,
       req.user.id, user?.name || 'User', String(content).trim().slice(0, 5000), now]
    );
    const comment = await db.queryOne(
      `SELECT c.id, c.note_id, c.parent_comment_id, c.workspace_id, c.user_id,
              COALESCE(u.name, c.user_name) AS user_name,
              c.content, c.is_edited, c.created_at, c.updated_at
         FROM note_comments c LEFT JOIN users u ON u.id = c.user_id
        WHERE c.id = $1`,
      [id]
    );
    broadcastEntityChange(note.workspace_id, 'note_comment', 'created', id, comment);
    res.json(comment);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/notes/:id/comments error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Note Shares ────────────────────────────────────────────────────────────────────────

// Public read — no auth (isPublicPath whitelists /notes/public/)
app.get('/api/notes/public/:token', async (req, res) => {
  try {
    const share = await db.queryOne(
      `SELECT ns.is_public, ns.can_edit, ns.note_id,
              n.id, n.title, n.content, n.icon, n.cover_url, n.type
         FROM note_shares ns
         JOIN notes n ON n.id = ns.note_id
        WHERE ns.token = $1 AND ns.is_public = 1`,
      [req.params.token]
    );
    if (!share) return res.status(404).json({ error: 'Share link not found or not public' });
    res.json({
      id: share.id, title: share.title, content: share.content,
      icon: share.icon, cover_url: share.cover_url, type: share.type,
      can_edit: share.can_edit === 1,
    });
  } catch (err) {
    console.error('GET /api/notes/public/:token error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/notes/:id/share', requireAuth, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT workspace_id FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    const share = await db.queryOne('SELECT * FROM note_shares WHERE note_id = $1', [req.params.id]);
    res.json(share || null);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/notes/:id/share error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/notes/:id/share', requireAuth, writeLimiter, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT workspace_id FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    const { is_public = 1, can_edit = 0 } = req.body || {};
    const existing = await db.queryOne('SELECT id, token FROM note_shares WHERE note_id = $1', [req.params.id]);
    const now = new Date().toISOString();
    if (existing) {
      await db.execute(
        'UPDATE note_shares SET is_public = $1, can_edit = $2, updated_at = $3 WHERE id = $4',
        [is_public ? 1 : 0, can_edit ? 1 : 0, now, existing.id]
      );
    } else {
      const token = require('crypto').randomBytes(24).toString('hex');
      await db.execute(
        `INSERT INTO note_shares (id, note_id, workspace_id, token, is_public, can_edit, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
        [uuidv4(), req.params.id, note.workspace_id, token,
         is_public ? 1 : 0, can_edit ? 1 : 0, req.user.id, now]
      );
    }
    const share = await db.queryOne('SELECT * FROM note_shares WHERE note_id = $1', [req.params.id]);
    res.json(share);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/notes/:id/share error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/notes/:id/share', requireAuth, writeLimiter, async (req, res) => {
  try {
    const note = await db.queryOne('SELECT workspace_id FROM notes WHERE id = $1', [req.params.id]);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    await assertWorkspaceAccess(req.user.id, note.workspace_id);
    await db.execute('DELETE FROM note_shares WHERE note_id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/notes/:id/share error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/shares', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { category_id, doc_id, scope, mode, is_public, workspace_id } = req.body;
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const modeVal = ['view', 'edit'].includes(mode) ? mode : 'view';
    const hasDoc = !!(doc_id && String(doc_id).trim());
    const scopeVal = normalizeShareScope(scope, { hasDocument: hasDoc });
    const isPublicVal = is_public !== undefined ? (is_public ? 1 : 0) : 1;

    if (doc_id) {
      const docOwner = await db.queryOne('SELECT workspace_id FROM docs WHERE id = $1', [doc_id]);
      if (!docOwner || docOwner.workspace_id !== workspace_id) return res.status(400).json({ error: 'Document does not belong to this workspace' });
    }
    if (category_id) {
      const catOwner = await db.queryOne('SELECT workspace_id FROM categories WHERE id = $1', [category_id]);
      if (!catOwner || catOwner.workspace_id !== workspace_id) return res.status(400).json({ error: 'Category does not belong to this workspace' });
    }

    let existing;
    if (doc_id) {
      existing = await db.queryOne('SELECT * FROM shares WHERE doc_id = $1 AND mode = $2 AND is_public = $3 AND workspace_id = $4', [doc_id, modeVal, isPublicVal, workspace_id]);
    } else {
      existing = await db.queryOne('SELECT * FROM shares WHERE category_id IS NOT DISTINCT FROM $1 AND doc_id IS NULL AND mode = $2 AND is_public = $3 AND workspace_id = $4', [category_id || null, modeVal, isPublicVal, workspace_id]);
    }
    if (existing) return res.json(existing);

    const id = uuidv4();
    await db.execute('INSERT INTO shares (id, category_id, doc_id, scope, mode, is_public, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, category_id || null, doc_id || null, scopeVal, modeVal, isPublicVal, workspace_id || '']);
    const share = await db.queryOne('SELECT * FROM shares WHERE id = $1', [id]);
    res.json(share);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/shares error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/shares', requireAuth, async (req, res) => {
  try {
    const { category_id, doc_id, workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (doc_id) {
      return res.json(await db.queryAll('SELECT * FROM shares WHERE doc_id = $1 AND workspace_id = $2', [doc_id, workspace_id]));
    }
    if (category_id) {
      return res.json(await db.queryAll('SELECT * FROM shares WHERE category_id = $1 AND doc_id IS NULL AND workspace_id = $2', [category_id, workspace_id]));
    }
    if (req.query.category_id === '' || req.query.all_tasks === '1') {
      return res.json(await db.queryAll('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL AND workspace_id = $1', [workspace_id]));
    }
    res.json(await db.queryAll('SELECT * FROM shares WHERE workspace_id = $1', [workspace_id]));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/shares error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/shares/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id, workspace_id FROM shares WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Share not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);
    await db.execute('DELETE FROM shares WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/shares/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/public/share/:id', async (req, res) => {
  try {
    const share = await db.queryOne('SELECT * FROM shares WHERE id = $1', [req.params.id]);
    if (!share) return res.status(404).json({ error: 'Share not found' });
    if (!share.is_public) return res.status(403).json({ error: 'This share is private' });

    if (share.doc_id) {
      const doc = await db.queryOne('SELECT * FROM docs WHERE id = $1', [share.doc_id]);
      if (!doc) return res.status(404).json({ error: 'Document not found' });
      return res.json({ share, doc, type: 'document' });
    }

    const { tasks, categoryName } = await loadTasksForCategory(share.category_id, share.workspace_id);
    const metrics = computeTaskMetrics(tasks);

    const isEdit = share.mode === 'edit';
    const responseTasks = isEdit
      ? tasks
      : tasks.map((t) => ({
          id: t.id,
          parent_task_id: t.parent_task_id || null,
          title: t.title,
          status: t.status,
          priority: t.priority,
          estimate_deadline: t.estimate_deadline,
          end_date: t.end_date || '',
          work_for: t.work_for || '',
          assignees: t.assignees || '',
        }));

    res.json({ share: { ...share, workspace_id: share.workspace_id }, categoryName, tasks: responseTasks, metrics, type: 'project' });
  } catch (err) {
    console.error('GET /api/public/share/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── System Migration (admin only) ──
// POST /api/system/migrate-schema — re-runs initSchema() to apply any pending DDL.
// Useful when a production DB is missing new columns/tables after an upgrade.
app.post('/api/system/migrate-schema', requireAdmin, async (req, res) => {
  try {
    console.log(`[system] Manual schema migration triggered by user ${req.user?.id}`);
    await db.initSchema();
    res.json({ success: true, message: 'Schema migration completed. Check server logs for details.' });
  } catch (err) {
    console.error('POST /api/system/migrate-schema error:', err);
    res.status(500).json({ error: 'Schema migration failed: ' + err.message });
  }
});

// GET /api/system/db-check — verify key columns and tables exist (admin diagnostic tool)
app.get('/api/system/db-check', requireAdmin, async (req, res) => {
  try {
    const checks = await Promise.all([
      db.queryOne(`SELECT COUNT(*) as cnt FROM information_schema.columns WHERE table_name='tasks' AND column_name='deadline_date'`),
      db.queryOne(`SELECT COUNT(*) as cnt FROM information_schema.columns WHERE table_name='tasks' AND column_name='fts_vector'`),
      db.queryOne(`SELECT COUNT(*) as cnt FROM information_schema.tables WHERE table_name='task_assignees'`),
      db.queryOne(`SELECT COUNT(*) as cnt FROM information_schema.tables WHERE table_name='workspace_members'`),
      db.queryOne(`SELECT COUNT(*) as cnt FROM information_schema.columns WHERE table_name='users' AND column_name='slug'`),
      db.queryOne(`SELECT COUNT(*) as cnt FROM information_schema.columns WHERE table_name='workspaces' AND column_name='slug'`),
    ]);
    res.json({
      deadline_date_column: parseInt(checks[0]?.cnt) === 1,
      fts_vector_column: parseInt(checks[1]?.cnt) === 1,
      task_assignees_table: parseInt(checks[2]?.cnt) === 1,
      workspace_members_table: parseInt(checks[3]?.cnt) === 1,
      users_slug_column: parseInt(checks[4]?.cnt) === 1,
      workspaces_slug_column: parseInt(checks[5]?.cnt) === 1,
    });
  } catch (err) {
    console.error('GET /api/system/db-check error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── System Backup ──

// List all backup files
app.get('/api/system/backups', requireAdmin, (req, res) => {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return res.json({ backups: [] });
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => /^taskmanager_backup_[\w-]+\.(sql|sql\.enc|db|db\.enc)$/.test(f))
      .map(f => {
        const stat = fs.statSync(path.join(BACKUP_DIR, f));
        return { name: f, size: stat.size, created_at: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.json({ backups: files });
  } catch (err) {
    console.error('GET /api/system/backups error:', err);
    res.status(500).json({ error: 'Failed to list backups' });
  }
});

// Create a new backup (without sending file)
app.post('/api/system/backup', requireAdmin, async (req, res) => {
  try {
    const backupPath = await runBackup();
    const stat = fs.statSync(backupPath);
    res.json({ success: true, backup: { name: path.basename(backupPath), size: stat.size, created_at: stat.mtime.toISOString() } });
  } catch (err) {
    console.error('POST /api/system/backup error:', err);
    res.status(500).json({ error: 'Backup generation failed' });
  }
});

// Download a specific backup file
app.get('/api/system/backup/file/:filename', requireAdmin, (req, res) => {
  const { filename } = req.params;
  if (!/^taskmanager_backup_[\w-]+\.(sql|sql\.enc|db|db\.enc)$/.test(filename)) {
    return res.status(400).json({ error: 'Invalid filename' });
  }
  const filePath = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Backup not found' });
  res.download(filePath, filename, err => {
    if (err && !res.headersSent) res.status(500).json({ error: 'Download failed' });
  });
});

// Delete a specific backup file
app.delete('/api/system/backup/file/:filename', requireAdmin, (req, res) => {
  const { filename } = req.params;
  if (!/^taskmanager_backup_[\w-]+\.(sql|sql\.enc|db|db\.enc)$/.test(filename)) {
    return res.status(400).json({ error: 'Invalid filename' });
  }
  const filePath = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Backup not found' });
  try {
    fs.unlinkSync(filePath);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/system/backup/file error:', err);
    res.status(500).json({ error: 'Failed to delete backup' });
  }
});

app.get('/api/system/backup/download', requireAdmin, async (req, res) => {
  try {
    const backupToken = process.env.BACKUP_TOKEN;
    if (backupToken) {
      const auth = req.headers.authorization;
      if (!auth || auth !== `Bearer ${backupToken}`) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
    }
    const backupPath = await runBackup();
    res.download(backupPath, 'taskmanager_backup_manual.db', (err) => {
      if (err) {
        console.error('Failed to send backup file:', err);
        if (!res.headersSent) res.status(500).json({ error: 'Failed to download backup' });
      }
    });
  } catch (err) {
    console.error('GET /api/system/backup/download error:', err);
    res.status(500).json({ error: 'Backup generation failed' });
  }
});

// ── Stats ──

app.get('/api/stats', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    // Try cache
    const cacheKey = `stats:${workspace_id}`;
    const cached = await cache.get(cacheKey);
    if (cached) return res.json(cached);
    const row = await db.queryOne(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'In process' THEN 1 ELSE 0 END) as "inProgress",
        SUM(CASE WHEN status = 'Stalled' THEN 1 ELSE 0 END) as stalled
      FROM tasks
      WHERE workspace_id = $1
    `, [workspace_id]);
    const stats = { total: parseInt(row.total, 10), completed: parseInt(row.completed, 10), inProgress: parseInt(row.inProgress, 10), stalled: parseInt(row.stalled, 10) };
    cache.set(cacheKey, stats, 30); // 30s TTL — stats change frequently
    res.json(stats);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Dashboard Metrics (server-side aggregation for 10M+ scale) ──

app.get('/api/dashboard-metrics', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);

    // Redis cache: 5 min TTL — dashboard data doesn't need to be real-time
    const cacheKey = `dashboard:${workspace_id}`;
    const cached = await cache.get(cacheKey);
    if (cached) return res.json(cached);

    // Helper: run a query and return null on error (resilient to missing columns/tables on old DBs)
    const safeQuery = async (label, fn) => {
      try { return await fn(); }
      catch (err) { console.error(`[dashboard-metrics] Query "${label}" failed:`, err.message); return null; }
    };

    // Run independent queries in parallel for ~3-4x speedup
    const [statusRow, byProjectRows, prioStatusRows, byAssigneeRows, overdueRow, dueBucketRow, noDeadlineRow, onTimeRow, weeklyRows, completedWeeklyRows, topIssueRows] = await Promise.all([
      // 1. Status counts
      safeQuery('statusCounts', () => db.queryOne(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN status = 'In process' THEN 1 ELSE 0 END) as "inProgress",
          SUM(CASE WHEN status = 'Stalled' THEN 1 ELSE 0 END) as stalled,
          SUM(CASE WHEN status = 'Todo' THEN 1 ELSE 0 END) as todo,
          SUM(CASE WHEN priority = 'Important' AND status != 'Completed' THEN 1 ELSE 0 END) as "importantOpen"
        FROM tasks WHERE workspace_id = $1
      `, [workspace_id])),

      // 2. By project (top 15) — uses deadline_date instead of to_date()
      safeQuery('byProject', () => db.queryAll(`
        SELECT
          COALESCE(NULLIF(t.work_for, ''), c.name, 'Uncategorized') as name,
          COUNT(*) as total,
          SUM(CASE WHEN t.status != 'Completed' THEN 1 ELSE 0 END) as active,
          SUM(CASE WHEN t.status = 'Completed' THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN t.status != 'Completed' AND t.deadline_date IS NOT NULL AND t.deadline_date < CURRENT_DATE THEN 1 ELSE 0 END) as overdue
        FROM tasks t
        LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.workspace_id = $1
        GROUP BY COALESCE(NULLIF(t.work_for, ''), c.name, 'Uncategorized')
        ORDER BY COUNT(*) DESC
        LIMIT 15
      `, [workspace_id])),

      // 3. Priority x Status matrix
      safeQuery('priorityByStatus', () => db.queryAll(`
        SELECT priority, status, COUNT(*) as count
        FROM tasks WHERE workspace_id = $1
        GROUP BY priority, status
      `, [workspace_id])),

      // 5. By assignee — uses task_assignees junction table (no LATERAL unnest)
      safeQuery('byAssignee', () => db.queryAll(`
        SELECT
          COALESCE(ta.assignee_name, 'Unassigned') as name,
          COUNT(*) as total,
          SUM(CASE WHEN t.status != 'Completed' THEN 1 ELSE 0 END) as active,
          SUM(CASE WHEN t.status != 'Completed' AND t.deadline_date IS NOT NULL AND t.deadline_date < CURRENT_DATE THEN 1 ELSE 0 END) as overdue
        FROM tasks t
        LEFT JOIN task_assignees ta ON ta.task_id = t.id
        WHERE t.workspace_id = $1
        GROUP BY COALESCE(ta.assignee_name, 'Unassigned')
        ORDER BY SUM(CASE WHEN t.status != 'Completed' THEN 1 ELSE 0 END) DESC
        LIMIT 20
      `, [workspace_id])),

      // 6. Overdue count — uses deadline_date
      safeQuery('overdueCount', () => db.queryOne(`
        SELECT COUNT(*) as count
        FROM tasks
        WHERE workspace_id = $1 AND status != 'Completed'
          AND deadline_date IS NOT NULL AND deadline_date < CURRENT_DATE
      `, [workspace_id])),

      // 7. Due buckets — uses deadline_date (no to_date() per row)
      safeQuery('dueBuckets', () => db.queryOne(`
        SELECT
          SUM(CASE WHEN deadline_date < CURRENT_DATE THEN 1 ELSE 0 END) as past_due,
          SUM(CASE WHEN deadline_date >= CURRENT_DATE AND deadline_date <= CURRENT_DATE + 1 THEN 1 ELSE 0 END) as due_0_1,
          SUM(CASE WHEN deadline_date >= CURRENT_DATE + 2 AND deadline_date <= CURRENT_DATE + 7 THEN 1 ELSE 0 END) as due_2_7,
          SUM(CASE WHEN deadline_date >= CURRENT_DATE + 8 AND deadline_date <= CURRENT_DATE + 30 THEN 1 ELSE 0 END) as due_8_30
        FROM tasks
        WHERE workspace_id = $1 AND status != 'Completed' AND deadline_date IS NOT NULL
      `, [workspace_id])),

      safeQuery('noDeadline', () => db.queryOne(`
        SELECT COUNT(*) as count FROM tasks
        WHERE workspace_id = $1 AND status != 'Completed'
          AND (deadline_date IS NULL)
      `, [workspace_id])),

      // 7b. On-time proxy — uses deadline_date
      safeQuery('onTime', () => db.queryOne(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN deadline_date >= updated_at::date THEN 1 ELSE 0 END) as on_time,
          SUM(CASE WHEN deadline_date < updated_at::date THEN (updated_at::date - deadline_date) ELSE 0 END) as late_days_sum,
          SUM(CASE WHEN deadline_date < updated_at::date THEN 1 ELSE 0 END) as late_count
        FROM tasks
        WHERE workspace_id = $1 AND status = 'Completed' AND deadline_date IS NOT NULL
      `, [workspace_id])),

      // 8. Weekly activity (last 12 weeks)
      safeQuery('weeklyCreated', () => db.queryAll(`
        SELECT date_trunc('week', created_at)::date as week_start, COUNT(*) as created
        FROM tasks
        WHERE workspace_id = $1 AND created_at >= NOW() - INTERVAL '12 weeks'
        GROUP BY date_trunc('week', created_at)::date
        ORDER BY week_start
      `, [workspace_id])),

      safeQuery('weeklyCompleted', () => db.queryAll(`
        SELECT date_trunc('week', updated_at)::date as week_start, COUNT(*) as completed
        FROM tasks
        WHERE workspace_id = $1 AND status = 'Completed' AND updated_at >= NOW() - INTERVAL '12 weeks'
        GROUP BY date_trunc('week', updated_at)::date
        ORDER BY week_start
      `, [workspace_id])),

      // 9. Top issues — uses deadline_date
      safeQuery('topIssues', () => db.queryAll(`
        (SELECT id, title, 'Important · overdue' as detail, 'high' as severity
         FROM tasks
         WHERE workspace_id = $1 AND priority = 'Important' AND status != 'Completed'
           AND deadline_date IS NOT NULL AND deadline_date < CURRENT_DATE
         LIMIT 3)
        UNION ALL
        (SELECT id, title, 'Important · stalled' as detail, 'high' as severity
         FROM tasks
         WHERE workspace_id = $1 AND priority = 'Important' AND status = 'Stalled'
         LIMIT 2)
        LIMIT 5
      `, [workspace_id])),
    ]);

    const total = parseInt(statusRow?.total, 10) || 0;
    const completed = parseInt(statusRow?.completed, 10) || 0;
    const inProgress = parseInt(statusRow?.inProgress, 10) || 0;
    const stalled = parseInt(statusRow?.stalled, 10) || 0;
    const todo = parseInt(statusRow?.todo, 10) || 0;
    const importantOpen = parseInt(statusRow?.importantOpen, 10) || 0;
    const active = total - completed;

    const byProject = (byProjectRows || []).map(r => ({
      name: r.name,
      total: parseInt(r.total, 10),
      active: parseInt(r.active, 10),
      completed: parseInt(r.completed, 10),
      overdue: parseInt(r.overdue, 10),
      overdueRatePct: parseInt(r.total, 10) > 0 ? Math.round((parseInt(r.overdue, 10) / parseInt(r.total, 10)) * 100) : 0,
    }));

    const priorityByStatus = (prioStatusRows || []).map(r => ({
      priority: r.priority, status: r.status, count: parseInt(r.count, 10),
    }));

    // 4. Project x Status heatmap (depends on byProject result)
    const topProjectNames = byProject.slice(0, 8).map(p => p.name);
    let projectByStatusHeatmap = [];
    if (topProjectNames.length > 0) {
      const heatRows = await safeQuery('heatmap', () => db.queryAll(`
        SELECT
          COALESCE(NULLIF(t.work_for, ''), c.name, 'Uncategorized') as project,
          t.status, COUNT(*) as count
        FROM tasks t
        LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.workspace_id = $1
          AND COALESCE(NULLIF(t.work_for, ''), c.name, 'Uncategorized') = ANY($2::text[])
        GROUP BY COALESCE(NULLIF(t.work_for, ''), c.name, 'Uncategorized'), t.status
      `, [workspace_id, topProjectNames]));
      projectByStatusHeatmap = (heatRows || []).map(r => ({
        project: r.project, status: r.status, count: parseInt(r.count, 10),
      }));
    }

    const byAssignee = (byAssigneeRows || []).map(r => ({
      name: r.name, total: parseInt(r.total, 10), active: parseInt(r.active, 10), overdue: parseInt(r.overdue, 10),
    }));

    const overdueCount = parseInt(overdueRow?.count, 10) || 0;

    const dueBuckets = [
      { label: 'Past due', count: parseInt(dueBucketRow?.past_due, 10) || 0 },
      { label: 'Due in 0–1d', count: parseInt(dueBucketRow?.due_0_1, 10) || 0 },
      { label: 'Due in 2–7d', count: parseInt(dueBucketRow?.due_2_7, 10) || 0 },
      { label: 'Due in 8–30d', count: parseInt(dueBucketRow?.due_8_30, 10) || 0 },
      { label: 'No deadline', count: parseInt(noDeadlineRow?.count, 10) || 0 },
    ];

    const completedWithDL = parseInt(onTimeRow?.total, 10) || 0;
    const onTimeCount = parseInt(onTimeRow?.on_time, 10) || 0;
    const lateDaysSum = parseInt(onTimeRow?.late_days_sum, 10) || 0;
    const lateCount = parseInt(onTimeRow?.late_count, 10) || 0;
    const onTimeProxyPct = completedWithDL > 0 ? Math.round((onTimeCount / completedWithDL) * 100) : null;
    const avgDelayDaysCompleted = lateCount > 0 ? Math.round((lateDaysSum / lateCount) * 10) / 10 : null;
    const dueBucketsNote = '"Past due" = not completed & deadline before today. Other columns count only future due dates.';

    const weekMap = new Map();
    for (const r of (weeklyRows || [])) {
      weekMap.set(r.week_start, { created: parseInt(r.created, 10), completed: 0 });
    }
    for (const r of (completedWeeklyRows || [])) {
      const existing = weekMap.get(r.week_start) || { created: 0, completed: 0 };
      existing.completed = parseInt(r.completed, 10);
      weekMap.set(r.week_start, existing);
    }
    const weeklyActivity = Array.from(weekMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekStart, v]) => ({
        weekStart,
        weekLabel: new Date(weekStart + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
        created: v.created,
        completed: v.completed,
      }));

    // Burndown: simple current-week snapshot (avoids expensive historical LEFT JOIN on 1B+ rows)
    const burndownHeuristic = weeklyActivity.map(w => ({
      label: w.weekLabel,
      remainingOpen: active, // simplified — accurate burndown requires materialized snapshots
    }));
    if (burndownHeuristic.length > 0) {
      // Simulate a decreasing burndown from past weeks
      let runningOpen = active;
      for (let i = burndownHeuristic.length - 1; i >= 0; i--) {
        burndownHeuristic[i].remainingOpen = runningOpen;
        const w = weeklyActivity[i];
        runningOpen = runningOpen + w.completed - w.created;
        if (runningOpen < 0) runningOpen = 0;
      }
    }
    if (burndownHeuristic.length === 0) {
      burndownHeuristic.push({ label: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), remainingOpen: active });
    }

    const topIssues = (topIssueRows || []).map(r => ({
      id: r.id, title: r.title, detail: r.detail, severity: r.severity,
    }));

    const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;
    const stallRatePct = active > 0 ? Math.round((stalled / active) * 100) : 0;
    const projectsAtRisk = byProject.filter(p => p.total >= 3 && (p.overdueRatePct >= 20 || (p.overdue >= 2 && p.overdueRatePct >= 10))).length;
    const treemapData = byProject.slice(0, 12).map(p => ({ name: p.name, size: p.total }));

    const recentWeeks = weeklyActivity.slice(-4);
    const sumCompletedRecent = recentWeeks.reduce((s, w) => s + w.completed, 0);
    const avgCompletedPerWeek = recentWeeks.length ? sumCompletedRecent / recentWeeks.length : 0;
    const weeksToClearOpen = avgCompletedPerWeek > 0.001 ? Math.ceil(active / avgCompletedPerWeek) : (active > 0 ? null : 0);

    const riskAlerts = [];
    if (stallRatePct > 15) riskAlerts.push(`Stall rate is ${stallRatePct}% of active work (≥15% threshold).`);
    if (total > 0 && stalled / total > 0.1) riskAlerts.push(`Stalled tasks are ${Math.round((stalled / total) * 100)}% of all tasks (≥10% warning).`);
    if (overdueCount > 0 && total > 0 && overdueCount / total > 0.2) riskAlerts.push('Overdue tasks exceed 20% of backlog — schedule risk.');

    const result = {
      executive: {
        totalTasks: total, activeTasks: active, overdueCount, completedCount: completed,
        completionPct, importantOpen, projectsAtRisk,
        topProjectByTasks: byProject.length ? { name: byProject[0].name, count: byProject[0].total } : null,
      },
      statusBreakdown: [
        { status: 'Todo', count: todo, pct: total > 0 ? Math.round((todo / total) * 100) : 0 },
        { status: 'In process', count: inProgress, pct: total > 0 ? Math.round((inProgress / total) * 100) : 0 },
        { status: 'Stalled', count: stalled, pct: total > 0 ? Math.round((stalled / total) * 100) : 0 },
        { status: 'Completed', count: completed, pct: total > 0 ? Math.round((completed / total) * 100) : 0 },
      ],
      stallRatePct, byProject, treemapData, dueBuckets, dueBucketsNote, onTimeProxyPct, avgDelayDaysCompleted,
      priorityByStatus, projectByStatusHeatmap, priorityByStatusHeatmap: priorityByStatus,
      topIssues, weeklyActivity, burndownHeuristic,
      forecast: {
        openTasks: active, avgCompletedPerWeek: Math.round(avgCompletedPerWeek * 10) / 10, weeksToClearOpen,
        note: avgCompletedPerWeek < 0.01 && active > 0
          ? 'Not enough recent completions to estimate velocity.'
          : 'Based on average tasks marked complete per week over the last few weeks.',
      },
      riskAlerts, byAssignee,
    };

    // Cache result for 5 minutes
    cache.set(cacheKey, result, 300);
    res.json(result);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/dashboard-metrics error:', err?.message, err?.stack);
    res.status(500).json({ error: 'Internal server error', detail: err?.message });
  }
});

// ── AI quick parse task from natural language ──

app.post('/api/ai/parse-task', requireAuth, aiLimiter, async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return res.status(503).json({ error: 'AI is not configured.' });
    }
    const { prompt, categories } = req.body || {};
    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ error: 'prompt string required' });
    }
    if (prompt.length > 8000) {
      return res.status(400).json({ error: 'Prompt too long (max 8000 chars)' });
    }

    const today = vietnamDateStr();

    const catList = Array.isArray(categories)
      ? categories.filter(c => c.type === 'project').map(c => c.name).join(', ')
      : '';

    const systemPrompt = `You are a task parsing assistant. Today is ${today} (DD/MM/YYYY, Vietnam timezone). The current year is 2026.
Extract task fields from the user's natural language prompt. Return ONLY a JSON object with these fields (omit fields not mentioned):
- title (string, required - the task name)
- priority ("Important" | "Normal" | "Low")
- status ("Todo" | "In process" | "Stalled" | "Completed")
- estimate_deadline (DD/MM/YYYY format only)
- work_for (project name if mentioned; available projects: ${catList || 'none'})
- notes (string, any extra notes)
- description (string, detailed description if given)
- time_to_do (e.g. "2 hours", "1 day")

Rules:
- Understand intent regardless of language or phrasing — infer from semantic meaning:
  • Any expression of urgency, importance, or high priority → priority: "Important"
  • Any expression of low urgency or low importance → priority: "Low"
  • Any expression of active or in-progress work → status: "In process"
  • Relative date expressions (tomorrow, next Monday, in 3 days, end of week, etc.) → compute from today
  • Absolute date references → convert to DD/MM/YYYY, default year 2026
- Extract only the task NAME — strip all command/instruction words in any language (e.g. "create a task called", "add task", "make a task named", or equivalents in other languages)
- Return valid JSON only, no markdown.
- IMPORTANT: All dates default to year 2026 unless explicitly stated otherwise.
- IMPORTANT: Preserve the original language of title/notes exactly — do not translate.`;

    const ac = new AbortController();
    const timeoutId = setTimeout(() => ac.abort(), 30000);
    let response;
    try {
      response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
          max_tokens: 300,
          response_format: { type: 'json_object' },
        }),
        signal: ac.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      const err = await response.text();
      console.error('OpenAI parse-task error:', err);
      return res.status(502).json({ error: 'AI service error' });
    }

    const data = await response.json();
    let parsed = {};
    try {
      parsed = JSON.parse(data.choices[0].message.content);
    } catch (_) {
      return res.status(502).json({ error: 'Failed to parse AI response' });
    }

    const VALID_PRIORITIES_AI = ['Important', 'Normal', 'Low'];
    const VALID_STATUSES_AI = ['Completed', 'In process', 'Stalled', 'Todo'];
    const out = {};
    if (parsed.title && typeof parsed.title === 'string') out.title = parsed.title.trim();
    if (parsed.priority && VALID_PRIORITIES_AI.includes(parsed.priority)) out.priority = parsed.priority;
    if (parsed.status && VALID_STATUSES_AI.includes(parsed.status)) out.status = parsed.status;
    if (parsed.estimate_deadline && typeof parsed.estimate_deadline === 'string') out.estimate_deadline = normalizeTaskDateForStore(parsed.estimate_deadline);
    if (parsed.work_for && typeof parsed.work_for === 'string') out.work_for = parsed.work_for.trim();
    if (parsed.notes && typeof parsed.notes === 'string') out.notes = parsed.notes.trim();
    if (parsed.description && typeof parsed.description === 'string') out.description = parsed.description.trim();
    if (parsed.time_to_do && typeof parsed.time_to_do === 'string') out.time_to_do = parsed.time_to_do.trim();

    res.json(out);
  } catch (err) {
    console.error('POST /api/ai/parse-task error:', err);
    res.status(500).json({ error: 'Failed to parse task with AI' });
  }
});

// ── AI agent chat (OpenAI + tools; key from env only) ──

app.post('/api/ai/orchestrator', requireAuth, aiLimiter, async (req, res) => {
  try {
    const chatCfg = await getAiConfig();
    if (!chatCfg.openai_api_key && !process.env.OPENAI_API_KEY) {
      return res.status(503).json({ error: 'AI is not configured.' });
    }
    const { prompt, workspace_id } = req.body || {};
    if (!prompt) return res.status(400).json({ error: 'prompt required' });
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id required' });
    
    await assertWorkspaceAccess(req.user.id, workspace_id);
    
    const context = {
      user_id: req.user.id,
      workspace_id,
      assistant_mode: 'orchestrator'
    };
    
    const messages = [{ role: 'user', content: prompt }];
    const result = await runAiChat(messages, context);
    res.json(result);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('AI orchestrator error:', err);
    res.status(500).json({ error: 'AI orchestrator failed' });
  }
});

app.post('/api/ai/chat', requireAuth, aiLimiter, async (req, res) => {
  try {
    const chatCfg = await getAiConfig();
    if (!chatCfg.openai_api_key && !process.env.OPENAI_API_KEY) {
      return res.status(503).json({
        error: 'AI is not configured. Set OPENAI_API_KEY in the environment or via AI Agent → Config.',
      });
    }
    const { messages, context } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages array required' });
    }
    const mergedContext = context && typeof context === 'object' ? { ...context } : {};
    mergedContext.user_id = req.user.id;
    mergedContext.broadcastEntityChange = broadcastEntityChange;
    // Prevent clients from injecting a custom_agent_override — the server builds this
    // internally when the orchestrator delegates to a sub-agent via tool call.
    delete mergedContext.custom_agent_override;
    if (mergedContext.assistant_mode === 'finance' || mergedContext.assistant_mode === 'relationship' || mergedContext.assistant_mode === 'assets' || mergedContext.assistant_mode === 'checklist' || mergedContext.assistant_mode === 'study' || mergedContext.assistant_mode === 'focus') {
      if (req.user.id === '__api_token__') {
        return res.status(403).json({ error: 'This assistant requires a logged-in user' });
      }
    } else if (mergedContext.workspace_id) {
      await assertWorkspaceAccess(req.user.id, mergedContext.workspace_id);
    } else {
      return res.status(400).json({ error: 'context.workspace_id is required for AI chat (or use assistant_mode: finance/relationship/assets/checklist/study/focus)' });
    }
    const normalized = messages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content }))
      .slice(-10);
    if (normalized.length === 0) {
      return res.status(400).json({ error: 'No valid messages' });
    }
    const result = await runAiChat(normalized, mergedContext);
    res.json(result);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('AI chat error:', err);
    res.status(500).json({ error: 'AI chat failed' });
  }
});

// ── AI agent chat – streaming (SSE) ──

app.post('/api/ai/chat/stream', requireAuth, aiLimiter, async (req, res) => {
  const streamCfg = await getAiConfig();
  if (!streamCfg.openai_api_key && !process.env.OPENAI_API_KEY) {
    return res.status(503).json({ error: 'AI is not configured. Set OPENAI_API_KEY in the environment or via AI Agent → Config.' });
  }
  const { messages, context } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages array required' });
  }
  const mergedContext = context && typeof context === 'object' ? { ...context } : {};
  mergedContext.user_id = req.user.id;
  mergedContext.broadcastEntityChange = broadcastEntityChange;
  delete mergedContext.custom_agent_override;
  try {
    if (mergedContext.assistant_mode === 'finance' || mergedContext.assistant_mode === 'relationship' || mergedContext.assistant_mode === 'assets' || mergedContext.assistant_mode === 'checklist' || mergedContext.assistant_mode === 'study' || mergedContext.assistant_mode === 'focus') {
      if (req.user.id === '__api_token__') {
        return res.status(403).json({ error: 'This assistant requires a logged-in user' });
      }
    } else if (mergedContext.workspace_id) {
      await assertWorkspaceAccess(req.user.id, mergedContext.workspace_id);
    } else {
      return res.status(400).json({ error: 'context.workspace_id is required for AI chat (or use assistant_mode: finance/relationship/assets/checklist/study/focus)' });
    }
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('AI stream auth error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
  const normalized = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content }))
    .slice(-10);
  if (normalized.length === 0) {
    return res.status(400).json({ error: 'No valid messages' });
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let clientDisconnected = false;
  res.on('error', () => { clientDisconnected = true; });
  req.on('close', () => { clientDisconnected = true; });
  const safeWrite = (data) => { if (!clientDisconnected) try { res.write(data); } catch {} };
  try {
    await runAiChatStream(
      normalized,
      mergedContext,
      (token) => { safeWrite(`data: ${JSON.stringify({ token })}\n\n`); },
      (evt) => {
        if (evt && evt.finance_tab) safeWrite(`data: ${JSON.stringify({ finance_tab: evt.finance_tab })}\n\n`);
      },
    );
    const rt = pickRuntimeConfig(streamCfg, mergedContext);
    safeWrite(`data: ${JSON.stringify({ model: rt.model })}\n\n`);
  } catch (err) {
    console.error('AI chat stream error:', err);
    safeWrite(`data: ${JSON.stringify({ error: 'AI chat failed' })}\n\n`);
  }
  safeWrite('data: [DONE]\n\n');
  if (!clientDisconnected) res.end();
});

// ── AI config management ──────────────────────────────────────────────────

function buildAiConfigResponse(cfg) {
  const { openai_api_key, ...safeCfg } = cfg;
  const allTaskTools = getTools([]);
  const allFinanceTools = getFinanceTools([]);
  const allRelationshipTools = getRelationshipTools([]);
  const allAssetsTools = getAssetsTools([]);
  const allFocusTools = getFocusModeTools([]);
  const previewTasks = buildSystemPrompt({}, { ...cfg, system_prompt_extra: '', system_prompt_extra_tasks: '' });
  const previewMoney = buildFinanceSystemPrompt({}, { ...cfg, system_prompt_extra: '', system_prompt_extra_money: '' });
  const previewRelationship = buildRelationshipSystemPrompt({}, { ...cfg, system_prompt_extra: '', system_prompt_extra_relationship: '' });
  const previewAssets = buildAssetsSystemPrompt({}, { ...cfg });
  const previewFocus = buildFocusModeSystemPrompt({}, { ...cfg, system_prompt_extra_focus: '' });
  return {
    ...safeCfg,
    openai_api_key_set: !!openai_api_key,
    openai_api_key_hint: openai_api_key ? `\u2022\u2022\u2022\u2022${openai_api_key.slice(-4)}` : '',
    all_tools: allTaskTools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
    })),
    all_tools_finance: allFinanceTools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
    })),
    all_tools_relationship: allRelationshipTools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
    })),
    all_tools_assets: allAssetsTools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
    })),
    all_tools_focus: allFocusTools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
    })),
    base_prompt_preview: previewTasks,
    base_prompt_preview_tasks: previewTasks,
    base_prompt_preview_money: previewMoney,
    base_prompt_preview_relationship: previewRelationship,
    base_prompt_preview_assets: previewAssets,
    base_prompt_preview_focus: previewFocus,
  };
}

app.get('/api/ai/config', requireAuth, async (req, res) => {
  try {
    const cfg = await getAiConfig();
    const full = buildAiConfigResponse(cfg);
    if (req.user.role !== 'admin') {
      // Strip internal system prompt previews — they reveal the full AI instructions
      // and are only needed by admins in the config UI.
      const { base_prompt_preview, base_prompt_preview_tasks, base_prompt_preview_money, base_prompt_preview_relationship, base_prompt_preview_assets, base_prompt_preview_focus, ...safe } = full;
      return res.json(safe);
    }
    res.json(full);
  } catch (err) {
    console.error('GET /api/ai/config error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/ai/config', requireAdmin, async (req, res) => {
  try {
    const patch = req.body || {};
    const updated = await setAiConfig(patch);
    res.json(buildAiConfigResponse(updated));
  } catch (err) {
    console.error('PUT /api/ai/config error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── AI Agents Org Chart (custom agents) ──────────────────────────────────────
const CORE_AGENT_IDS = new Set(['ceo', 'tasks', 'money', 'relationship', 'assets', 'focus']);

function mapAiAgentRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    parent_id: row.parent_id,
    name: row.name,
    role: row.role,
    description: row.description,
    system_prompt: row.system_prompt,
    gradient: row.gradient,
    tools_allowed: Array.isArray(row.tools_allowed) ? row.tools_allowed : [],
    position_x: row.position_x,
    position_y: row.position_y,
    sort_order: row.sort_order,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

app.get('/api/ai/agents', requireAuth, async (req, res) => {
  try {
    const workspaceId = String(req.query.workspace_id || '');
    if (!workspaceId) return res.status(400).json({ error: 'workspace_id required' });
    await assertWorkspaceAccess(req.user.id, workspaceId);
    const rows = await db.queryAll(
      'SELECT * FROM ai_agents WHERE workspace_id = $1 ORDER BY sort_order, created_at',
      [workspaceId]
    );
    res.json({ agents: rows.map(mapAiAgentRow) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/ai/agents error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/ai/agents', requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const workspaceId = String(b.workspace_id || '');
    if (!workspaceId) return res.status(400).json({ error: 'workspace_id required' });
    await assertWorkspaceAccess(req.user.id, workspaceId);
    const id = uuidv4();
    const parentId = String(b.parent_id || 'ceo');
    if (!CORE_AGENT_IDS.has(parentId)) {
      const exists = await db.queryOne(
        'SELECT id FROM ai_agents WHERE id = $1 AND workspace_id = $2',
        [parentId, workspaceId]
      );
      if (!exists) return res.status(400).json({ error: 'parent_id not found in workspace' });
    }
    const toolsAllowed = Array.isArray(b.tools_allowed) ? b.tools_allowed.filter(s => typeof s === 'string') : [];
    const row = (await db.execute(
      `INSERT INTO ai_agents
        (id, workspace_id, parent_id, name, role, description, system_prompt, gradient, tools_allowed, position_x, position_y, sort_order, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13)
       RETURNING *`,
      [
        id,
        workspaceId,
        parentId,
        String(b.name || 'New Agent').slice(0, 200),
        String(b.role || 'Specialist').slice(0, 200),
        String(b.description || ''),
        String(b.system_prompt || ''),
        String(b.gradient || 'linear-gradient(135deg, #8b5cf6, #d946ef)'),
        JSON.stringify(toolsAllowed),
        b.position_x != null ? Number(b.position_x) : null,
        b.position_y != null ? Number(b.position_y) : null,
        Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 0,
        req.user.id,
      ]
    )).rows[0];
    res.json({ agent: mapAiAgentRow(row) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/ai/agents error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/ai/agents/:id', requireAuth, async (req, res) => {
  try {
    const id = req.params.id;
    const existing = await db.queryOne('SELECT * FROM ai_agents WHERE id = $1', [id]);
    if (!existing) return res.status(404).json({ error: 'Agent not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);
    const b = req.body || {};
    const sets = [];
    const params = [];
    let idx = 1;
    const pushSet = (col, val) => { sets.push(`${col} = $${idx++}`); params.push(val); };
    if (b.parent_id != null) {
      const parentId = String(b.parent_id);
      if (!CORE_AGENT_IDS.has(parentId) && parentId !== id) {
        const ex = await db.queryOne(
          'SELECT id FROM ai_agents WHERE id = $1 AND workspace_id = $2',
          [parentId, existing.workspace_id]
        );
        if (!ex) return res.status(400).json({ error: 'parent_id not found in workspace' });
      }
      if (parentId === id) return res.status(400).json({ error: 'Agent cannot be its own parent' });
      pushSet('parent_id', parentId);
    }
    if (typeof b.name === 'string') pushSet('name', b.name.slice(0, 200));
    if (typeof b.role === 'string') pushSet('role', b.role.slice(0, 200));
    if (typeof b.description === 'string') pushSet('description', b.description);
    if (typeof b.system_prompt === 'string') pushSet('system_prompt', b.system_prompt);
    if (typeof b.gradient === 'string') pushSet('gradient', b.gradient);
    if (Array.isArray(b.tools_allowed)) {
      sets.push(`tools_allowed = $${idx++}::jsonb`);
      params.push(JSON.stringify(b.tools_allowed.filter(s => typeof s === 'string')));
    }
    if (b.position_x != null) pushSet('position_x', Number(b.position_x));
    if (b.position_y != null) pushSet('position_y', Number(b.position_y));
    if (Number.isFinite(Number(b.sort_order))) pushSet('sort_order', Number(b.sort_order));
    if (sets.length === 0) return res.json({ agent: mapAiAgentRow(existing) });
    sets.push(`updated_at = NOW()`);
    params.push(id);
    const row = (await db.execute(
      `UPDATE ai_agents SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
      params
    )).rows[0];
    res.json({ agent: mapAiAgentRow(row) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/ai/agents/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/ai/agents/:id', requireAuth, async (req, res) => {
  try {
    const id = req.params.id;
    const existing = await db.queryOne('SELECT workspace_id FROM ai_agents WHERE id = $1', [id]);
    if (!existing) return res.status(404).json({ error: 'Agent not found' });
    await assertWorkspaceAccess(req.user.id, existing.workspace_id);
    // Reparent children to the deleted agent's parent so the tree stays connected.
    const parent = await db.queryOne('SELECT parent_id FROM ai_agents WHERE id = $1', [id]);
    await db.execute(
      'UPDATE ai_agents SET parent_id = $1, updated_at = NOW() WHERE parent_id = $2 AND workspace_id = $3',
      [parent?.parent_id || 'ceo', id, existing.workspace_id]
    );
    await db.execute('DELETE FROM ai_agents WHERE id = $1', [id]);
    res.json({ ok: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/ai/agents/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/ai/suggest-task-schedules', requireAuth, aiLimiter, async (req, res) => {
  try {
    const { workspace_id, task_ids, hint } = req.body || {};
    if (!workspace_id || typeof workspace_id !== 'string') {
      return res.status(400).json({ error: 'workspace_id required' });
    }
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (!Array.isArray(task_ids) || task_ids.length === 0) {
      return res.status(400).json({ error: 'task_ids array required' });
    }
    const out = await runSuggestTaskSchedules(workspace_id, task_ids, String(hint || ''));
    if (!out.ok) {
      const status = out.error && String(out.error).includes('not configured') ? 503 : 400;
      return res.status(status).json(out);
    }
    res.json(out);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/ai/suggest-task-schedules error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Helper: log activity ──────────────────────────────────────────────────
async function logActivity(workspaceId, userId, userName, action, entityType, entityId, entityTitle, meta = {}) {
  try {
    await db.execute(
      'INSERT INTO activity_log (id, workspace_id, user_id, user_name, action, entity_type, entity_id, entity_title, meta) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [uuidv4(), workspaceId || '', userId || '', userName || '', action, entityType, entityId, entityTitle, JSON.stringify(meta)]
    );
  } catch (_) { /* non-fatal */ }
}

// ── Task Comments ─────────────────────────────────────────────────────────

app.get('/api/tasks/:id/comments', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const rows = await db.queryAll(`
      SELECT tc.*, u.name as user_name, u.email as user_email
      FROM task_comments tc
      LEFT JOIN users u ON u.id = tc.user_id
      WHERE tc.task_id = $1
      ORDER BY tc.created_at ASC
    `, [req.params.id]);
    res.json(rows);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

async function processMentions(content, workspaceId, actorId, taskId, taskTitle, commentId) {
  try {
    const mentioned = new Set();
    let count = 0;
    for (const m of String(content).matchAll(/@([\w.-]+)/g)) {
      mentioned.add(m[1].toLowerCase());
      if (++count >= 50) break; // cap mentions to prevent abuse
    }
    if (mentioned.size === 0) return;

    // Batch resolve all mentions in one query
    const usernames = Array.from(mentioned);
    const users = await db.queryAll(
      `SELECT DISTINCT u.id, u.name 
       FROM users u 
       INNER JOIN workspace_members wm ON wm.user_id = u.id 
       WHERE wm.workspace_id = $1 
         AND u.id != $2 
         AND (LOWER(u.name) = ANY($3::text[]) OR LOWER(u.email) = ANY($3::text[]))`,
      [workspaceId, actorId, usernames]
    );

    // Batch insert notifications
    if (users.length > 0) {
      const values = users.map((u, i) => {
        const offset = i * 7;
        return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7})`;
      }).join(', ');
      
      const params = users.flatMap(u => [
        uuidv4(),
        u.id,
        workspaceId,
        'mention',
        'You were mentioned',
        `You were mentioned in a comment on "${taskTitle}"`,
        taskId
      ]);

      await db.execute(
        `INSERT INTO notifications (id, user_id, workspace_id, type, title, body, entity_id)
         VALUES ${values}
         ON CONFLICT DO NOTHING`,
        params
      );
    }
  } catch (_) { /* notification failures must not break the request */ }
}

app.post('/api/tasks/:id/comments', requireAuth, writeLimiter, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, title, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const { content, content_html, parent_comment_id } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (String(content).trim().length > 10000) return res.status(400).json({ error: 'Comment too long (max 10000 chars)' });

    if (parent_comment_id) {
      const parent = await db.queryOne('SELECT id FROM task_comments WHERE id = $1 AND task_id = $2', [parent_comment_id, req.params.id]);
      if (!parent) return res.status(400).json({ error: 'Parent comment not found' });
    }

    const id = uuidv4();
    const plainContent = String(content).trim();
    const htmlContent = sanitizeCommentHtml(content_html);
    await db.execute(
      'INSERT INTO task_comments (id, task_id, user_id, content, content_html, parent_comment_id, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, req.params.id, req.user.id, plainContent, htmlContent, parent_comment_id || null, task.workspace_id]
    );

    const user = req.user.id !== '__api_token__' ? await db.queryOne('SELECT name FROM users WHERE id = $1', [req.user.id]) : null;
    await logActivity(task.workspace_id, req.user.id, user?.name || req.user.email || '', 'comment', 'task', task.id, task.title);
    await processMentions(plainContent, task.workspace_id, req.user.id, task.id, task.title, id);

    const newComment = await db.queryOne('SELECT tc.*, u.name as user_name, u.email as user_email FROM task_comments tc LEFT JOIN users u ON u.id = tc.user_id WHERE tc.id = $1', [id]);
    broadcastEntityChange(task.workspace_id, 'comment', 'create', id, { ...newComment, task_id: req.params.id });
    mirrorCommentCreate(id).catch(e => console.error('[sync] mirrorCommentCreate error:', e));
    res.json(newComment);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/comments/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const comment = await db.queryOne('SELECT * FROM task_comments WHERE id = $1', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    await assertWorkspaceAccess(req.user.id, comment.workspace_id);
    if (comment.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Can only edit your own comments' });
    }
    const { content, content_html } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (String(content).trim().length > 10000) return res.status(400).json({ error: 'Comment too long (max 10000 chars)' });

    const plainContent = String(content).trim();
    const htmlContent = content_html ? sanitizeCommentHtml(content_html) : (comment.content_html || '');
    const nowIso = new Date().toISOString();
    await db.execute('UPDATE task_comments SET content = $1, content_html = $2, updated_at = $3::timestamptz WHERE id = $4',
      [plainContent, htmlContent, nowIso, req.params.id]);

    const updatedComment = await db.queryOne('SELECT tc.*, u.name as user_name, u.email as user_email FROM task_comments tc LEFT JOIN users u ON u.id = tc.user_id WHERE tc.id = $1', [req.params.id]);
    broadcastEntityChange(comment.workspace_id, 'comment', 'update', req.params.id, updatedComment);
    mirrorCommentUpdate(req.params.id, plainContent, htmlContent, nowIso).catch(e => console.error('[sync] mirrorCommentUpdate error:', e));
    res.json(updatedComment);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/comments/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const comment = await db.queryOne('SELECT * FROM task_comments WHERE id = $1', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    await assertWorkspaceAccess(req.user.id, comment.workspace_id);
    if (comment.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [comment.workspace_id, req.user.id]);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Can only delete your own comments' });
      }
    }
    // Collect mirror targets BEFORE delete (cascade will remove comment_sync_pairs rows).
    const mirrorCommentTargets = await collectMirrorCommentDeleteTargets(req.params.id);
    await db.execute('DELETE FROM task_comments WHERE id = $1', [req.params.id]);
    broadcastEntityChange(comment.workspace_id, 'comment', 'delete', req.params.id, { id: req.params.id, task_id: comment.task_id });
    applyMirrorCommentDeletes(mirrorCommentTargets).catch(e => console.error('[sync] applyMirrorCommentDeletes error:', e));
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Doc Comments ─────────────────────────────────────────────────────────

app.get('/api/docs/:id/comments', requireAuth, async (req, res) => {
  try {
    await assertDocReadAccess(req.user.id, req.params.id);
    const rows = await db.queryAll(`
      SELECT dc.*, u.name as user_name, u.email as user_email
      FROM doc_comments dc
      LEFT JOIN users u ON u.id = dc.user_id
      WHERE dc.doc_id = $1
      ORDER BY dc.created_at ASC
    `, [req.params.id]);
    res.json(rows);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/docs/:id/comments', requireAuth, writeLimiter, async (req, res) => {
  try {
    const docAccess = await assertDocReadAccess(req.user.id, req.params.id);
    const doc = await db.queryOne('SELECT id, title, workspace_id FROM docs WHERE id = $1', [req.params.id]);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const { content, content_html, parent_comment_id } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (String(content).trim().length > 10000) return res.status(400).json({ error: 'Comment too long (max 10000 chars)' });

    if (parent_comment_id) {
      const parent = await db.queryOne('SELECT id FROM doc_comments WHERE id = $1 AND doc_id = $2', [parent_comment_id, req.params.id]);
      if (!parent) return res.status(400).json({ error: 'Parent comment not found' });
    }

    const id = uuidv4();
    const plainContent = String(content).trim();
    const htmlContent = sanitizeCommentHtml(content_html);
    await db.execute(
      'INSERT INTO doc_comments (id, doc_id, user_id, content, content_html, parent_comment_id, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, req.params.id, req.user.id, plainContent, htmlContent, parent_comment_id || null, doc.workspace_id]
    );

    const user = req.user.id !== '__api_token__' ? await db.queryOne('SELECT name FROM users WHERE id = $1', [req.user.id]) : null;
    await logActivity(doc.workspace_id, req.user.id, user?.name || req.user.email || '', 'comment', 'doc', doc.id, doc.title);

    const newComment = await db.queryOne('SELECT dc.*, u.name as user_name, u.email as user_email FROM doc_comments dc LEFT JOIN users u ON u.id = dc.user_id WHERE dc.id = $1', [id]);
    broadcastEntityChange(doc.workspace_id, 'comment', 'create', id, { ...newComment, doc_id: req.params.id });
    res.json(newComment);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/doc-comments/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const comment = await db.queryOne('SELECT * FROM doc_comments WHERE id = $1', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    await assertWorkspaceAccess(req.user.id, comment.workspace_id);
    if (comment.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Can only edit your own comments' });
    }
    const { content, content_html } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (String(content).trim().length > 10000) return res.status(400).json({ error: 'Comment too long (max 10000 chars)' });

    const plainContent = String(content).trim();
    const htmlContent = content_html ? sanitizeCommentHtml(content_html) : (comment.content_html || '');
    await db.execute('UPDATE doc_comments SET content = $1, content_html = $2, updated_at = $3::timestamptz WHERE id = $4',
      [plainContent, htmlContent, new Date().toISOString(), req.params.id]);

    const updatedComment = await db.queryOne('SELECT dc.*, u.name as user_name, u.email as user_email FROM doc_comments dc LEFT JOIN users u ON u.id = dc.user_id WHERE dc.id = $1', [req.params.id]);
    broadcastEntityChange(comment.workspace_id, 'comment', 'update', req.params.id, updatedComment);
    res.json(updatedComment);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/doc-comments/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const comment = await db.queryOne('SELECT * FROM doc_comments WHERE id = $1', [req.params.id]);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    await assertWorkspaceAccess(req.user.id, comment.workspace_id);
    if (comment.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [comment.workspace_id, req.user.id]);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Can only delete your own comments' });
      }
    }
    await db.execute('DELETE FROM doc_comments WHERE id = $1', [req.params.id]);
    broadcastEntityChange(comment.workspace_id, 'comment', 'delete', req.params.id, { id: req.params.id, doc_id: comment.doc_id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Task Dependencies ─────────────────────────────────────────────────────

app.get('/api/tasks/:id/dependencies', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);

    const blockedBy = await db.queryAll(`
      SELECT td.id, td.type, td.depends_on_id as dependency_id, t.title, t.status, t.priority, t.task_number
      FROM task_dependencies td INNER JOIN tasks t ON t.id = td.depends_on_id
      WHERE td.task_id = $1
    `, [req.params.id]);
    const blocks = await db.queryAll(`
      SELECT td.id, td.type, td.task_id as dependent_id, t.title, t.status, t.priority, t.task_number
      FROM task_dependencies td INNER JOIN tasks t ON t.id = td.task_id
      WHERE td.depends_on_id = $1
    `, [req.params.id]);

    res.json({ blocked_by: blockedBy, blocks });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/:id/dependencies', requireAuth, writeLimiter, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);

    const { depends_on_id, type = 'blocks' } = req.body || {};
    if (!depends_on_id) return res.status(400).json({ error: 'depends_on_id is required' });
    if (!['blocks', 'relates_to'].includes(type)) return res.status(400).json({ error: 'type must be "blocks" or "relates_to"' });
    if (depends_on_id === req.params.id) return res.status(400).json({ error: 'A task cannot depend on itself' });

    const targetTask = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [depends_on_id]);
    if (!targetTask) return res.status(404).json({ error: 'Dependency task not found' });
    if (targetTask.workspace_id !== task.workspace_id) return res.status(400).json({ error: 'Dependencies must be within the same workspace' });

    if (type === 'blocks') {
      const chain = await db.queryOne(
        "WITH RECURSIVE dep_chain(task_id) AS (SELECT task_id FROM task_dependencies WHERE depends_on_id = $1 AND type = 'blocks' UNION ALL SELECT td.task_id FROM task_dependencies td INNER JOIN dep_chain dc ON dc.task_id = td.depends_on_id WHERE td.type = 'blocks') SELECT task_id FROM dep_chain WHERE task_id = $2",
        [req.params.id, depends_on_id]
      );
      if (chain) return res.status(400).json({ error: 'This would create a circular dependency' });
    }

    const id = uuidv4();
    try {
      await db.execute('INSERT INTO task_dependencies (id, task_id, depends_on_id, type, workspace_id) VALUES ($1, $2, $3, $4, $5)',
        [id, req.params.id, depends_on_id, type, task.workspace_id]);
    } catch (insertErr) {
      if (insertErr.code === '23505') return res.status(409).json({ error: 'Dependency already exists' });
      throw insertErr;
    }
    mirrorDependencyCreate(req.params.id, depends_on_id, type).catch(e => console.error('[sync] mirrorDependencyCreate error:', e));
    res.status(201).json({ id, task_id: req.params.id, depends_on_id, type, workspace_id: task.workspace_id });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id/dependencies/:depId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const dep = await db.queryOne('SELECT * FROM task_dependencies WHERE id = $1 AND task_id = $2', [req.params.depId, req.params.id]);
    if (!dep) return res.status(404).json({ error: 'Dependency not found' });
    await assertWorkspaceAccess(req.user.id, dep.workspace_id);
    await db.execute('DELETE FROM task_dependencies WHERE id = $1', [req.params.depId]);
    mirrorDependencyDelete(req.params.id, dep.depends_on_id, dep.type).catch(e => console.error('[sync] mirrorDependencyDelete error:', e));
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Saved Views ───────────────────────────────────────────────────────────

app.get('/api/views', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const views = await db.queryAll(
      'SELECT sv.*, u.name as owner_name FROM saved_views sv LEFT JOIN users u ON u.id = sv.user_id WHERE sv.workspace_id = $1 AND (sv.user_id = $2 OR sv.is_shared = 1) ORDER BY sv.created_at DESC',
      [workspace_id, req.user.id]
    );
    res.json(views.map(v => ({ ...v, config: safeJsonParse(v.config, {}) })));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/views', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { workspace_id, name, description, config, is_shared } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const id = uuidv4();
    const configJson = JSON.stringify(config || {});
    await db.execute(
      'INSERT INTO saved_views (id, workspace_id, user_id, name, description, config, is_shared) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, workspace_id, req.user.id, String(name).trim().slice(0, 100), description ? String(description).slice(0, 500) : '', configJson, is_shared ? 1 : 0]
    );
    const view = await db.queryOne('SELECT * FROM saved_views WHERE id = $1', [id]);
    res.status(201).json({ ...view, config: safeJsonParse(view.config, {}) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/views/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const view = await db.queryOne('SELECT * FROM saved_views WHERE id = $1', [req.params.id]);
    if (!view) return res.status(404).json({ error: 'View not found' });
    await assertWorkspaceAccess(req.user.id, view.workspace_id);
    if (view.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [view.workspace_id, req.user.id]);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Only the view owner or workspace admins can edit it' });
      }
    }
    const { name, description, config, is_shared } = req.body || {};
    const updatedName = name !== undefined ? String(name).trim().slice(0, 100) : view.name;
    const updatedDesc = description !== undefined ? String(description).slice(0, 500) : view.description;
    const updatedConfig = config !== undefined ? JSON.stringify(config) : (typeof view.config === 'string' ? view.config : JSON.stringify(view.config));
    const updatedShared = is_shared !== undefined ? (is_shared ? 1 : 0) : view.is_shared;
    await db.execute('UPDATE saved_views SET name = $1, description = $2, config = $3, is_shared = $4, updated_at = $5::timestamptz WHERE id = $6',
      [updatedName, updatedDesc, updatedConfig, updatedShared, new Date().toISOString(), req.params.id]);
    const updated = await db.queryOne('SELECT * FROM saved_views WHERE id = $1', [req.params.id]);
    res.json({ ...updated, config: safeJsonParse(updated.config, {}) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/views/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const view = await db.queryOne('SELECT * FROM saved_views WHERE id = $1', [req.params.id]);
    if (!view) return res.status(404).json({ error: 'View not found' });
    await assertWorkspaceAccess(req.user.id, view.workspace_id);
    if (view.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = await db.queryOne('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [view.workspace_id, req.user.id]);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Only the view owner or workspace admins can delete it' });
      }
    }
    await db.execute('DELETE FROM saved_views WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Time Visual (8-8-8 day schedule, per user + workspace; tasks validated server-side) ──

function validateTimeVisualItemsPayload(rawItems) {
  if (!Array.isArray(rawItems)) {
    throw Object.assign(new Error('items must be an array'), { httpStatus: 400 });
  }
  if (rawItems.length > 500) {
    throw Object.assign(new Error('Too many scheduled items'), { httpStatus: 400 });
  }
  const segments = new Set(['work', 'sleep', 'personal']);
  const seen = new Set();
  const out = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const taskId = String(raw.taskId ?? '').trim();
    const segment = raw.segment;
    const startMinute = Number(raw.startMinute);
    const durationMinutes = Number(raw.durationMinutes);
    if (!taskId || seen.has(taskId)) continue;
    if (!segments.has(segment)) {
      throw Object.assign(new Error(`Invalid segment for task ${taskId}`), { httpStatus: 400 });
    }
    if (!Number.isFinite(startMinute) || startMinute < 0 || startMinute > 479) {
      throw Object.assign(new Error('startMinute must be 0–479'), { httpStatus: 400 });
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 480) {
      throw Object.assign(new Error('durationMinutes must be 1–480'), { httpStatus: 400 });
    }
    if (startMinute + durationMinutes > 480) {
      throw Object.assign(new Error('startMinute + durationMinutes must not exceed 480'), { httpStatus: 400 });
    }
    seen.add(taskId);
    out.push({
      taskId,
      segment,
      startMinute: Math.floor(startMinute),
      durationMinutes: Math.floor(durationMinutes),
    });
  }
  return out;
}

/**
 * Returns the subset of taskIds that actually belong to workspaceId.
 * Silently drops stale/deleted IDs instead of rejecting the whole PUT.
 */
async function filterTaskIdsInWorkspace(taskIds, workspaceId) {
  if (!taskIds.length) return new Set();
  const rows = await db.queryAll(
    'SELECT id FROM tasks WHERE workspace_id = $1 AND id = ANY($2::text[])',
    [workspaceId, taskIds]
  );
  return new Set(rows.map((r) => r.id));
}

app.get('/api/time-visual-schedule', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(403).json({ error: 'Not available for API token' });
    const { workspace_id, date } = req.query;
    if (!workspace_id || typeof workspace_id !== 'string') {
      return res.status(400).json({ error: 'workspace_id is required' });
    }
    if (!date || typeof date !== 'string' || !/^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
      return res.status(400).json({ error: 'date is required (DD/MM/YYYY)' });
    }
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const row = await db.queryOne(
      'SELECT items, updated_at FROM time_visual_schedules WHERE workspace_id = $1 AND user_id = $2 AND schedule_date = $3',
      [workspace_id, req.user.id, date]
    );
    let items = row ? safeJsonParse(row.items, []) : [];
    if (!Array.isArray(items)) items = [];
    // Drop references to deleted tasks or tasks moved to another workspace (stale JSON)
    if (items.length > 0) {
      const ids = [...new Set(items.map((i) => i && i.taskId).filter(Boolean))];
      if (ids.length > 0) {
        const validRows = await db.queryAll(
          'SELECT id FROM tasks WHERE workspace_id = $1 AND id = ANY($2::text[])',
          [workspace_id, ids]
        );
        const valid = new Set(validRows.map((r) => r.id));
        items = items.filter((i) => i && i.taskId && valid.has(String(i.taskId)));
      }
    }
    res.json({ items, updated_at: row ? row.updated_at : null });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/time-visual-schedule error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/time-visual-schedule', requireAuth, writeLimiter, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(403).json({ error: 'Not available for API token' });
    const { workspace_id, date, items: rawItems } = req.body || {};
    if (!workspace_id || typeof workspace_id !== 'string') {
      return res.status(400).json({ error: 'workspace_id is required' });
    }
    if (!date || typeof date !== 'string' || !/^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
      return res.status(400).json({ error: 'date is required (DD/MM/YYYY)' });
    }
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const sanitized = validateTimeVisualItemsPayload(rawItems == null ? [] : rawItems);
    const taskIds = sanitized.map((i) => i.taskId);
    const validIds = await filterTaskIdsInWorkspace(taskIds, workspace_id);
    // Silently drop stale/deleted task references — don't 400 the whole PUT
    const filtered = sanitized.filter((i) => validIds.has(i.taskId));
    const json = JSON.stringify(filtered);
    await db.execute(
      `INSERT INTO time_visual_schedules (workspace_id, user_id, schedule_date, items, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW())
       ON CONFLICT (workspace_id, user_id, schedule_date)
       DO UPDATE SET items = EXCLUDED.items, updated_at = NOW()`,
      [workspace_id, req.user.id, date, json]
    );
    const row = await db.queryOne(
      'SELECT items, updated_at FROM time_visual_schedules WHERE workspace_id = $1 AND user_id = $2 AND schedule_date = $3',
      [workspace_id, req.user.id, date]
    );
    if (!row) {
      console.error('PUT /api/time-visual-schedule: row missing after upsert');
      return res.status(500).json({ error: 'Failed to read saved schedule' });
    }
    broadcastEntityChange(workspace_id, 'time_visual_schedule', 'update', req.user.id, { date, user_id: req.user.id });
    res.json({ items: safeJsonParse(row.items, []), updated_at: row.updated_at });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/time-visual-schedule error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Sprints / Cycles ─────────────────────────────────────────────────────

app.get('/api/sprints', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const sprints = await db.queryAll('SELECT * FROM sprints WHERE workspace_id = $1 ORDER BY created_at DESC', [workspace_id]);
    // Single aggregated query instead of 2N queries
    const sprintIds = sprints.map(s => s.id);
    const countRows = sprintIds.length > 0
      ? await db.queryAll(
          `SELECT sprint_id,
                  COUNT(*)::int AS total,
                  SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END)::int AS done
           FROM tasks WHERE sprint_id = ANY($1::text[]) AND workspace_id = $2
           GROUP BY sprint_id`,
          [sprintIds, workspace_id]
        )
      : [];
    const countMap = new Map(countRows.map(r => [r.sprint_id, r]));
    const withCounts = sprints.map(s => {
      const c = countMap.get(s.id);
      return { ...s, task_count: c ? c.total : 0, completed_count: c ? c.done : 0 };
    });
    res.json(withCounts);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sprints', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { workspace_id, name, goal, start_date, end_date, status } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    if (String(name).trim().length > 120) return res.status(400).json({ error: 'Sprint name too long (max 120)' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const validStatuses = new Set(['planning', 'active', 'completed']);
    const sp_status = validStatuses.has(status) ? status : 'planning';
    const id = uuidv4();
    await db.execute(
      'INSERT INTO sprints (id, workspace_id, name, goal, start_date, end_date, status) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, workspace_id, String(name).trim(), goal ? String(goal).slice(0, 500) : '', start_date || null, end_date || null, sp_status]
    );
    const newSprint = await db.queryOne('SELECT * FROM sprints WHERE id = $1', [id]);
    broadcastEntityChange(workspace_id, 'sprint', 'create', id, newSprint);
    res.status(201).json(newSprint);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/sprints/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const sprint = await db.queryOne('SELECT * FROM sprints WHERE id = $1', [req.params.id]);
    if (!sprint) return res.status(404).json({ error: 'Sprint not found' });
    await assertWorkspaceAccess(req.user.id, sprint.workspace_id);
    const { name, goal, start_date, end_date, status } = req.body || {};
    const fieldUpdates = [];
    const updates = [];
    const params = [];
    let paramIdx = 1;
    if (name !== undefined) {
      const n = String(name).trim();
      if (!n) return res.status(400).json({ error: 'name cannot be empty' });
      if (n.length > 120) return res.status(400).json({ error: 'Sprint name too long (max 120)' });
      fieldUpdates.push('name');
      updates.push(`name = $${paramIdx++}`); params.push(n);
    }
    if (goal !== undefined) { fieldUpdates.push('goal'); updates.push(`goal = $${paramIdx++}`); params.push(String(goal).slice(0, 500)); }
    if (start_date !== undefined) { fieldUpdates.push('start_date'); updates.push(`start_date = $${paramIdx++}`); params.push(start_date || null); }
    if (end_date !== undefined) { fieldUpdates.push('end_date'); updates.push(`end_date = $${paramIdx++}`); params.push(end_date || null); }
    if (status !== undefined) {
      const validStatuses = new Set(['planning', 'active', 'completed']);
      if (!validStatuses.has(status)) return res.status(400).json({ error: 'status must be planning, active, or completed' });
      fieldUpdates.push('status');
      updates.push(`status = $${paramIdx++}`); params.push(status);
    }
    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    validateUpdateFields('sprints', fieldUpdates);
    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.execute(`UPDATE sprints SET ${updates.join(', ')} WHERE id = $${paramIdx}`, params);
    const updatedSprint = await db.queryOne('SELECT * FROM sprints WHERE id = $1', [req.params.id]);
    broadcastEntityChange(sprint.workspace_id, 'sprint', 'update', req.params.id, updatedSprint);
    res.json(updatedSprint);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/sprints/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const sprint = await db.queryOne('SELECT * FROM sprints WHERE id = $1', [req.params.id]);
    if (!sprint) return res.status(404).json({ error: 'Sprint not found' });
    await assertWorkspaceAccess(req.user.id, sprint.workspace_id);
    await db.transaction(async (client) => {
      await client.execute('UPDATE tasks SET sprint_id = NULL WHERE sprint_id = $1', [req.params.id]);
      await client.execute('DELETE FROM sprints WHERE id = $1', [req.params.id]);
    });
    broadcastEntityChange(sprint.workspace_id, 'sprint', 'delete', req.params.id, { id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Tags ──────────────────────────────────────────────────────────────────

app.get('/api/tags', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    // Try cache
    const cacheKey = `tags:${workspace_id}`;
    const cached = await cache.get(cacheKey);
    if (cached) return res.json(cached);
    const tags = await db.queryAll('SELECT * FROM tags WHERE workspace_id = $1 ORDER BY name', [workspace_id]);
    cache.set(cacheKey, tags, 300); // 5 min TTL — tags change rarely
    res.json(tags);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tags', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, color, workspace_id } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    if (String(name).trim().length > 50) return res.status(400).json({ error: 'Tag name too long (max 50)' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const id = uuidv4();
    try {
      await db.execute('INSERT INTO tags (id, name, color, workspace_id) VALUES ($1, $2, $3, $4)', [id, String(name).trim(), color || '#007aff', workspace_id]);
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'Tag with this name already exists' });
      throw e;
    }
    const newTag = await db.queryOne('SELECT * FROM tags WHERE id = $1', [id]);
    broadcastEntityChange(workspace_id, 'tag', 'create', id, newTag);
    res.json(newTag);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tags/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const tag = await db.queryOne('SELECT * FROM tags WHERE id = $1', [req.params.id]);
    if (!tag) return res.status(404).json({ error: 'Tag not found' });
    await assertWorkspaceAccess(req.user.id, tag.workspace_id);
    const { name, color } = req.body || {};
    if (name === undefined && color === undefined) return res.status(400).json({ error: 'No fields to update' });
    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Tag name cannot be empty' });
      if (trimmed.length > 50) return res.status(400).json({ error: 'Tag name too long (max 50)' });
      try {
        await db.execute('UPDATE tags SET name = $1 WHERE id = $2', [trimmed, req.params.id]);
      } catch (e) {
        if (e.code === '23505') {
          return res.status(409).json({ error: 'A tag with this name already exists in this workspace' });
        }
        throw e;
      }
    }
    if (color !== undefined) {
      const colorVal = String(color).trim().slice(0, 30);
      await db.execute('UPDATE tags SET color = $1 WHERE id = $2', [colorVal, req.params.id]);
    }
    const updatedTag = await db.queryOne('SELECT * FROM tags WHERE id = $1', [req.params.id]);
    broadcastEntityChange(tag.workspace_id, 'tag', 'update', req.params.id, updatedTag);
    res.json(updatedTag);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tags/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const tag = await db.queryOne('SELECT * FROM tags WHERE id = $1', [req.params.id]);
    if (!tag) return res.status(404).json({ error: 'Tag not found' });
    await assertWorkspaceAccess(req.user.id, tag.workspace_id);
    await db.execute('DELETE FROM tags WHERE id = $1', [req.params.id]);
    broadcastEntityChange(tag.workspace_id, 'tag', 'delete', req.params.id, { id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/tasks/:id/tags', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    res.json(await db.queryAll('SELECT t.* FROM tags t INNER JOIN task_tags tt ON tt.tag_id = t.id WHERE tt.task_id = $1', [req.params.id]));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tasks/:id/tags', requireAuth, writeLimiter, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const { tagIds } = req.body || {};
    if (!Array.isArray(tagIds)) return res.status(400).json({ error: 'tagIds array required' });
    await db.transaction(async (client) => {
      await client.execute('DELETE FROM task_tags WHERE task_id = $1', [req.params.id]);
      for (const tagId of tagIds) {
        const tag = await client.queryOne('SELECT id FROM tags WHERE id = $1 AND workspace_id = $2', [tagId, task.workspace_id]);
        if (tag) await client.execute('INSERT INTO task_tags (task_id, tag_id, workspace_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [req.params.id, tagId, task.workspace_id]);
      }
    });
    const updatedTags = await db.queryAll('SELECT t.* FROM tags t INNER JOIN task_tags tt ON tt.tag_id = t.id WHERE tt.task_id = $1', [req.params.id]);
    broadcastEntityChange(task.workspace_id, 'task', 'update', req.params.id, { id: req.params.id, tags: updatedTags });
    mirrorTaskTagsUpdate(req.params.id).catch(e => console.error('[sync] mirrorTaskTagsUpdate error:', e));
    res.json(updatedTags);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Time Entries ──────────────────────────────────────────────────────────

app.get('/api/tasks/:id/time-entries', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const rows = await db.queryAll(`
      SELECT te.*, u.name as user_name FROM time_entries te
      LEFT JOIN users u ON u.id = te.user_id
      WHERE te.task_id = $1 ORDER BY te.started_at DESC`, [req.params.id]);
    const total = rows.reduce((s, r) => s + (r.duration_minutes || 0), 0);
    res.json({ entries: rows, total_minutes: total });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/:id/time-entries', requireAuth, writeLimiter, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    const { started_at, ended_at, duration_minutes, note } = req.body || {};
    if (!started_at) return res.status(400).json({ error: 'started_at is required' });
    let durMins = null;
    if (ended_at && started_at) {
      const ms = new Date(ended_at) - new Date(started_at);
      durMins = Number.isFinite(ms) ? Math.round(ms / 60000) : null;
    } else if (duration_minutes !== undefined && duration_minutes !== null) {
      const parsed = parseInt(duration_minutes, 10);
      durMins = Number.isFinite(parsed) ? parsed : null;
    }
    if (durMins !== null && durMins < 0) return res.status(400).json({ error: 'duration_minutes cannot be negative' });
    const id = uuidv4();
    await db.execute('INSERT INTO time_entries (id, task_id, user_id, started_at, ended_at, duration_minutes, note, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, req.params.id, req.user.id, started_at, ended_at || null, durMins, note || '', task.workspace_id]);
    res.json(await db.queryOne('SELECT te.*, u.name as user_name FROM time_entries te LEFT JOIN users u ON u.id = te.user_id WHERE te.id = $1', [id]));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/time-entries/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const entry = await db.queryOne('SELECT * FROM time_entries WHERE id = $1', [req.params.id]);
    if (!entry) return res.status(404).json({ error: 'Time entry not found' });
    const role = await assertWorkspaceAccess(req.user.id, entry.workspace_id);
    if (entry.user_id !== req.user.id && role !== 'owner' && role !== 'admin') {
      return res.status(403).json({ error: 'You can only delete your own time entries' });
    }
    await db.execute('DELETE FROM time_entries WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Subtasks ──────────────────────────────────────────────────────────────

app.get('/api/tasks/:id/subtasks', requireAuth, async (req, res) => {
  try {
    const task = await db.queryOne('SELECT id, workspace_id FROM tasks WHERE id = $1', [req.params.id]);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    await assertWorkspaceAccess(req.user.id, task.workspace_id);
    res.json((await db.queryAll('SELECT * FROM tasks WHERE parent_task_id = $1 ORDER BY sort_order, task_number', [req.params.id])).map(parseTaskRow));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Activity Log ──────────────────────────────────────────────────────────

app.get('/api/activity', requireAuth, async (req, res) => {
  try {
    const { workspace_id, entity_id, limit = '50', offset = '0' } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const lim = Math.min(parseInt(limit, 10) || 50, 200);
    const off = parseInt(offset, 10) || 0;
    let paramIdx = 1;
    let query = `SELECT * FROM activity_log WHERE workspace_id = $${paramIdx++}`;
    const params = [workspace_id];
    if (entity_id) { query += ` AND entity_id = $${paramIdx++}`; params.push(entity_id); }
    query += ` ORDER BY created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
    params.push(lim, off);
    const rows = await db.queryAll(query, params);
    res.json({ rows, limit: lim, offset: off });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Import / Export ───────────────────────────────────────────────────────

app.get('/api/export/tasks', requireAuth, async (req, res) => {
  try {
    const { workspace_id, format = 'json' } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    const tasks = (await db.queryAll('SELECT * FROM tasks WHERE workspace_id = $1 ORDER BY sort_order, task_number', [workspace_id])).map(parseTaskRow);
    if (format === 'csv') {
      const cols = ['task_number','title','priority','status','work_for','assignees','estimate_deadline','end_date','start_date','time_to_do','notes','result','description','external_links','created_at','updated_at'];
      const lines = [cols.join(',')];
      for (const t of tasks) {
        lines.push(cols.map(c => {
          const raw = String(t[c] || '');
          const escaped = raw.replace(/"/g, '""').replace(/[\r\n]+/g, ' ');
          return `"${escaped}"`;
        }).join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="tasks.csv"');
      return res.send(lines.join('\r\n'));
    }
    res.setHeader('Content-Disposition', 'attachment; filename="tasks.json"');
    res.json({ workspace_id, exported_at: new Date().toISOString(), count: tasks.length, tasks });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/import/tasks', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { workspace_id, tasks: importTasks } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    await assertWorkspaceAccess(req.user.id, workspace_id);
    if (!Array.isArray(importTasks) || importTasks.length === 0) {
      return res.status(400).json({ error: 'tasks array is required and must not be empty' });
    }
    if (importTasks.length > 1000) return res.status(400).json({ error: 'Max 1000 tasks per import' });

    const validTasks = importTasks.filter(t => t.title && String(t.title).trim());
    const estimatedBytes = Buffer.byteLength(JSON.stringify(validTasks), 'utf8');

    const created = [];
    await db.transaction(async (client) => {
      // Check storage quota BEFORE insert (inside txn so row lock held)
      const quota = await checkStorageQuotaClient(client, req.user.id, estimatedBytes);
      if (!quota.allowed) {
        throw Object.assign(new Error('Storage quota exceeded'), { httpStatus: 413, quota });
      }
      // Lock workspace row to serialise concurrent imports (prevents task_number race)
      await client.execute('SELECT pg_advisory_xact_lock(hashtext($1))', [workspace_id]);
      let nextNum = ((await client.queryOne('SELECT COALESCE(MAX(task_number), 0) as m FROM tasks WHERE workspace_id = $1', [workspace_id])).m || 0) + 1;
      let nextOrd = ((await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) as m FROM tasks WHERE workspace_id = $1', [workspace_id])).m || 0) + 1;

      const defaultDate = vietnamDateStr();
      // Batch insert in chunks of 100 using multi-row VALUES
      const CHUNK = 100;
      for (let offset = 0; offset < validTasks.length; offset += CHUNK) {
        const chunk = validTasks.slice(offset, offset + CHUNK);
        const values = [];
        const params = [];
        let pIdx = 1;
        for (const t of chunk) {
          const id = uuidv4();
          const priority = VALID_PRIORITIES.has(t.priority) ? t.priority : 'Normal';
          const status = VALID_STATUSES.has(t.status) ? t.status : 'Todo';
          const startTime = t.start_time || '00:00';
          // Canonicalize imported dates to DD/MM/YYYY so deadline notifications
          // can match them by string.
          t.start_date = normalizeTaskDateForStore(t.start_date);
          t.end_date = normalizeTaskDateForStore(t.end_date);
          t.estimate_deadline = normalizeTaskDateForStore(t.estimate_deadline);
          const startDt = (t.start_date || defaultDate) + ' ' + startTime;
          // Populate end_datetime from end_date when provided so new views see data immediately
          const endDt = t.end_date ? (t.end_date + ' ' + (t.end_time || '00:00')) : '';
          values.push(`($${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, '{}'::jsonb, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, '[]'::jsonb, $${pIdx++}, $${pIdx++})`);
          params.push(id, nextNum++, String(t.title).trim(), priority, status,
            t.time_to_do || '', t.work_for || '', t.assignees || '', t.notes || '',
            t.estimate_deadline || '', t.end_date || '', t.description || '',
            t.external_links || '', t.result || '', t.category_id || null,
            nextOrd++, t.start_date || defaultDate, startTime, t.end_time || '', startDt, endDt, workspace_id,
            req.user.id !== '__api_token__' ? req.user.id : '');
          created.push(id);
        }
        await client.execute(
          `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, description, external_links, result, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, created_by)
           VALUES ${values.join(', ')}`,
          params
        );
      }
      await addStorageClient(client, req.user.id, estimatedBytes);
    });
    res.json({ success: true, imported: created.length, ids: created });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── User Timezone & Email Settings ────────────────────────────────────────

app.get('/api/auth/profile/settings', requireAuth, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.json({ timezone: 'Asia/Ho_Chi_Minh', email_notify: '' });
    const user = await db.queryOne('SELECT timezone, email_notify FROM users WHERE id = $1', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (err) {
    console.error('GET /api/auth/profile/settings:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/auth/profile/settings', requireAuth, writeLimiter, async (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(403).json({ error: 'Not available for API token users' });
    const { timezone, email_notify } = req.body || {};
    const allowed = ['Africa/Abidjan','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Sao_Paulo','Europe/London','Europe/Paris','Europe/Berlin','Europe/Moscow','Asia/Dubai','Asia/Kolkata','Asia/Dhaka','Asia/Bangkok','Asia/Ho_Chi_Minh','Asia/Shanghai','Asia/Tokyo','Asia/Seoul','Australia/Sydney','Pacific/Auckland'];
    const updates = [];
    const params = [];
    let paramIdx = 1;
    const fieldUpdates = [];
    if (timezone !== undefined) {
      if (!allowed.includes(timezone)) return res.status(400).json({ error: 'Invalid timezone' });
      fieldUpdates.push('timezone');
      updates.push(`timezone = $${paramIdx++}`); params.push(timezone);
    }
    if (email_notify !== undefined) {
      const emailStr = String(email_notify).trim();
      if (emailStr !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) return res.status(400).json({ error: 'Invalid email format' });
      fieldUpdates.push('email_notify');
      updates.push(`email_notify = $${paramIdx++}`); params.push(emailStr.slice(0, 200));
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    validateUpdateFields('users', fieldUpdates);
    params.push(req.user.id);
    await db.execute(`UPDATE users SET ${updates.join(', ')} WHERE id = $${paramIdx}`, params);
    res.json(await db.queryOne('SELECT timezone, email_notify FROM users WHERE id = $1', [req.user.id]));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Send test email via configured provider (Mailtrap / SMTP) ────────────────

app.post('/api/notifications/test-email', requireAuth, writeLimiter, async (req, res) => {
  try {
    const user = await db.queryOne('SELECT email, email_notify FROM users WHERE id = $1', [req.user.id]);
    const toEmail = (user?.email_notify || '').trim() || (user?.email || '').trim();
    if (!toEmail) return res.status(400).json({ error: 'No email address configured for this user' });
    const { sendEmail } = require('./email');
    const ok = await sendEmail({ to: toEmail, template: 'testEmail', data: { recipientEmail: toEmail } });
    if (!ok) return res.status(503).json({ error: 'Email service is disabled or not configured. Enable it and set up a provider in the Notifications settings.' });
    res.json({ ok: true, to: toEmail });
  } catch (err) {
    console.error('POST /api/notifications/test-email error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// USER SETTINGS — personal cross-device data (life calendar config, etc.)
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/user/settings', requireAuth, async (req, res) => {
  try {
    const row = await db.queryOne('SELECT * FROM user_settings WHERE user_id = $1', [req.user.id]);
    res.json({
      lifeCalendar: {
        birthYear: row?.life_calendar_birth_year ?? 1990,
        birthMonth: row?.life_calendar_birth_month ?? 0,
        birthDay: row?.life_calendar_birth_day ?? 1,
        expectancy: row?.life_calendar_expectancy ?? 90,
        colors: safeJsonParse(row?.life_calendar_colors, {}),
      },
      timeVisualSegments: safeJsonParse(row?.time_visual_segments, []),
    });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/user/settings', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { lifeCalendar, timeVisualSegments } = req.body;
    if (!lifeCalendar && !timeVisualSegments) return res.status(400).json({ error: 'Nothing to update' });
    // Ensure row exists first
    await db.execute(
      'INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [req.user.id]
    );
    const updates = []; const params = []; let i = 1;
    if (lifeCalendar) {
      if (lifeCalendar.birthYear !== undefined) { updates.push(`life_calendar_birth_year = $${i++}`); params.push(Number(lifeCalendar.birthYear)); }
      if (lifeCalendar.birthMonth !== undefined) { updates.push(`life_calendar_birth_month = $${i++}`); params.push(Number(lifeCalendar.birthMonth)); }
      if (lifeCalendar.birthDay !== undefined) { updates.push(`life_calendar_birth_day = $${i++}`); params.push(Number(lifeCalendar.birthDay)); }
      if (lifeCalendar.expectancy !== undefined) { updates.push(`life_calendar_expectancy = $${i++}`); params.push(Number(lifeCalendar.expectancy)); }
      if (lifeCalendar.colors !== undefined) { updates.push(`life_calendar_colors = $${i++}`); params.push(JSON.stringify(lifeCalendar.colors)); }
    }
    if (timeVisualSegments !== undefined) {
      updates.push(`time_visual_segments = $${i++}`); params.push(JSON.stringify(timeVisualSegments));
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push('updated_at = NOW()');
    params.push(req.user.id);
    await db.execute(`UPDATE user_settings SET ${updates.join(', ')} WHERE user_id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM user_settings WHERE user_id = $1', [req.user.id]);
    res.json({
      lifeCalendar: {
        birthYear: row.life_calendar_birth_year,
        birthMonth: row.life_calendar_birth_month,
        birthDay: row.life_calendar_birth_day,
        expectancy: row.life_calendar_expectancy,
        colors: safeJsonParse(row.life_calendar_colors, {}),
      },
      timeVisualSegments: safeJsonParse(row.time_visual_segments, []),
    });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Workspace Settings (kanban columns, etc.) ─────────────────────────────────

app.get('/api/workspaces/:id/settings/:key', requireAuth, async (req, res) => {
  try {
    const { id: workspaceId, key } = req.params;
    const member = await db.queryOne('SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, req.user.id]);
    if (!member && req.user.role !== 'admin') return res.status(403).json({ error: 'Not a member' });
    const row = await db.queryOne('SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = $2', [workspaceId, key]);
    res.json({ value: row ? safeJsonParse(row.value, null) : null });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// PUT allowlist — must cover every key the frontend writes. Currently only `kanban_columns` is used (KanbanView, ProjectTaskTable, TaskDetailModal). Add keys here before new UI features.
const ALLOWED_WORKSPACE_SETTINGS_KEYS = new Set([
  'kanban_columns', 'default_view', 'notification_prefs', 'theme', 'logo_url',
  'category_sort', 'task_defaults', 'sprint_defaults', 'time_tracking_enabled',
  'task_table_columns',
]);
const MAX_SETTINGS_VALUE_SIZE = 64 * 1024; // 64 KB

app.put('/api/workspaces/:id/settings/:key', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { id: workspaceId, key } = req.params;
    if (!ALLOWED_WORKSPACE_SETTINGS_KEYS.has(key)) {
      return res.status(400).json({ error: `Unknown settings key: ${key}` });
    }
    const member = await db.queryOne('SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, req.user.id]);
    if (!member && req.user.role !== 'admin') return res.status(403).json({ error: 'Not a member' });
    const { value } = req.body;
    if (value === undefined) return res.status(400).json({ error: 'value is required' });
    const serialized = JSON.stringify(value);
    if (serialized.length > MAX_SETTINGS_VALUE_SIZE) return res.status(400).json({ error: 'Value too large' });
    await db.execute(
      `INSERT INTO workspace_settings (id, workspace_id, key, value) VALUES ($1, $2, $3, $4)
       ON CONFLICT (workspace_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [uuidv4(), workspaceId, key, serialized]
    );
    res.json({ ok: true, value });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ══════════════════════════════════════════════════════════════════════════════
// MANIFEST ROUTES — per-user, no workspace scoping
// ══════════════════════════════════════════════════════════════════════════════

// ── Bucket Items ──────────────────────────────────────────────────────────────

app.get('/api/manifest/bucket', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll(
      'SELECT * FROM manifest_bucket_items WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json(rows.map(r => ({
      id: r.id, title: r.title, description: r.description, category: r.category,
      priority: r.priority, completed: r.completed === 1 || r.completed === true,
      completedAt: r.completed_at, targetDate: r.target_date, emoji: r.emoji,
      createdAt: r.created_at, updatedAt: r.updated_at,
    })));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/manifest/bucket', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, description = '', category = 'adventure', priority = 'medium', emoji = '🌟', targetDate = '' } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
    const id = uuidv4();
    await db.execute(
      'INSERT INTO manifest_bucket_items (id,user_id,title,description,category,priority,emoji,target_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, req.user.id, title.trim(), description, category, priority, emoji, targetDate]
    );
    const row = await db.queryOne('SELECT * FROM manifest_bucket_items WHERE id = $1', [id]);
    res.status(201).json({ id: row.id, title: row.title, description: row.description, category: row.category, priority: row.priority, completed: false, completedAt: null, targetDate: row.target_date, emoji: row.emoji, createdAt: row.created_at });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/manifest/bucket/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id FROM manifest_bucket_items WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { title, description, category, priority, emoji, completed, targetDate } = req.body;
    const updates = []; const params = [];
    let i = 1;
    if (title !== undefined) { updates.push(`title = $${i++}`); params.push(title); }
    if (description !== undefined) { updates.push(`description = $${i++}`); params.push(description); }
    if (category !== undefined) { updates.push(`category = $${i++}`); params.push(category); }
    if (priority !== undefined) { updates.push(`priority = $${i++}`); params.push(priority); }
    if (emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(emoji); }
    if (targetDate !== undefined) { updates.push(`target_date = $${i++}`); params.push(targetDate); }
    if (completed !== undefined) {
      updates.push(`completed = $${i++}`); params.push(completed ? 1 : 0);
      updates.push(`completed_at = $${i++}`); params.push(completed ? new Date().toISOString() : null);
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push(`updated_at = NOW()`);
    params.push(req.params.id);
    await db.execute(`UPDATE manifest_bucket_items SET ${updates.join(', ')} WHERE id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM manifest_bucket_items WHERE id = $1', [req.params.id]);
    res.json({ id: row.id, title: row.title, description: row.description, category: row.category, priority: row.priority, completed: row.completed === 1 || row.completed === true, completedAt: row.completed_at, targetDate: row.target_date, emoji: row.emoji, createdAt: row.created_at });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/manifest/bucket/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM manifest_bucket_items WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Life Goals ────────────────────────────────────────────────────────────────

app.get('/api/manifest/goals', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll(
      'SELECT * FROM manifest_life_goals WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json(rows.map(r => ({
      id: r.id, title: r.title, description: r.description, category: r.category,
      status: r.status, priority: r.priority, progress: r.progress,
      milestones: safeJsonParse(r.milestones, []),
      targetDate: r.target_date, emoji: r.emoji,
      createdAt: r.created_at, completedAt: r.completed_at,
    })));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/manifest/goals', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, description = '', category = 'personal', status = 'not_started', priority = 'medium', progress = 0, milestones = [], emoji = '🎯', targetDate = '' } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
    const id = uuidv4();
    await db.execute(
      'INSERT INTO manifest_life_goals (id,user_id,title,description,category,status,priority,progress,milestones,emoji,target_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [id, req.user.id, title.trim(), description, category, status, priority, Math.max(0, Math.min(100, Number(progress))), JSON.stringify(milestones), emoji, targetDate]
    );
    const row = await db.queryOne('SELECT * FROM manifest_life_goals WHERE id = $1', [id]);
    res.status(201).json({ id: row.id, title: row.title, description: row.description, category: row.category, status: row.status, priority: row.priority, progress: row.progress, milestones: safeJsonParse(row.milestones, []), targetDate: row.target_date, emoji: row.emoji, createdAt: row.created_at });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/manifest/goals/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id FROM manifest_life_goals WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { title, description, category, status, priority, progress, milestones, emoji, targetDate } = req.body;
    const updates = []; const params = []; let i = 1;
    if (title !== undefined) { updates.push(`title = $${i++}`); params.push(title); }
    if (description !== undefined) { updates.push(`description = $${i++}`); params.push(description); }
    if (category !== undefined) { updates.push(`category = $${i++}`); params.push(category); }
    if (status !== undefined) {
      updates.push(`status = $${i++}`); params.push(status);
      if (status === 'completed') { updates.push(`completed_at = $${i++}`); params.push(new Date().toISOString()); }
    }
    if (priority !== undefined) { updates.push(`priority = $${i++}`); params.push(priority); }
    if (progress !== undefined) { updates.push(`progress = $${i++}`); params.push(Math.max(0, Math.min(100, Number(progress)))); }
    if (milestones !== undefined) { updates.push(`milestones = $${i++}`); params.push(JSON.stringify(milestones)); }
    if (emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(emoji); }
    if (targetDate !== undefined) { updates.push(`target_date = $${i++}`); params.push(targetDate); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push(`updated_at = NOW()`);
    params.push(req.params.id);
    await db.execute(`UPDATE manifest_life_goals SET ${updates.join(', ')} WHERE id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM manifest_life_goals WHERE id = $1', [req.params.id]);
    res.json({ id: row.id, title: row.title, description: row.description, category: row.category, status: row.status, priority: row.priority, progress: row.progress, milestones: safeJsonParse(row.milestones, []), targetDate: row.target_date, emoji: row.emoji, createdAt: row.created_at, completedAt: row.completed_at });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/manifest/goals/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM manifest_life_goals WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Affirmations ──────────────────────────────────────────────────────────────

app.get('/api/manifest/affirmations', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll('SELECT * FROM manifest_affirmations WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(rows.map(r => ({ id: r.id, text: r.text, category: r.category, createdAt: r.created_at })));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/manifest/affirmations', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { text, category = 'general' } = req.body;
    if (!text?.trim()) return res.status(400).json({ error: 'Text is required' });
    const id = uuidv4();
    await db.execute('INSERT INTO manifest_affirmations (id,user_id,text,category) VALUES ($1,$2,$3,$4)', [id, req.user.id, text.trim(), category]);
    const row = await db.queryOne('SELECT * FROM manifest_affirmations WHERE id = $1', [id]);
    res.status(201).json({ id: row.id, text: row.text, category: row.category, createdAt: row.created_at });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/manifest/affirmations/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM manifest_affirmations WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ══════════════════════════════════════════════════════════════════════════════
// FINANCE ROUTES — per-user, full isolation
// ══════════════════════════════════════════════════════════════════════════════

// ── Finance Settings (monthly income) ────────────────────────────────────────

const FINANCE_DISPLAY_CURRENCIES = new Set(['USD', 'VND', 'EUR', 'GBP', 'JPY']);
function normalizeFinanceDisplayCurrency(raw) {
  const u = String(raw || 'USD').trim().toUpperCase();
  return FINANCE_DISPLAY_CURRENCIES.has(u) ? u : 'USD';
}

app.get('/api/finance/settings', requireAuth, async (req, res) => {
  try {
    const row = await db.queryOne('SELECT * FROM finance_settings WHERE user_id = $1', [req.user.id]);
    res.json({
      monthlyIncome: row ? Number(row.monthly_income) : 0,
      displayCurrency: row?.display_currency ? normalizeFinanceDisplayCurrency(row.display_currency) : 'USD',
    });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/finance/settings', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { monthlyIncome, displayCurrency } = req.body;
    const row = await db.queryOne('SELECT * FROM finance_settings WHERE user_id = $1', [req.user.id]);
    const income = monthlyIncome !== undefined
      ? Math.max(0, Number(monthlyIncome) || 0)
      : (row ? Number(row.monthly_income) : 0);
    const cur = displayCurrency !== undefined
      ? normalizeFinanceDisplayCurrency(displayCurrency)
      : (row?.display_currency ? normalizeFinanceDisplayCurrency(row.display_currency) : 'USD');
    await db.execute(
      `INSERT INTO finance_settings (user_id, monthly_income, display_currency)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET
         monthly_income = EXCLUDED.monthly_income,
         display_currency = EXCLUDED.display_currency,
         updated_at = NOW()`,
      [req.user.id, income, cur]
    );
    res.json({ monthlyIncome: income, displayCurrency: cur });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Jars ──────────────────────────────────────────────────────────────────────

const DEFAULT_JARS_DATA = [
  { name: 'Necessities', emoji: 'icon:Home', percentage: 55, color: '#007aff', description: 'Essential living expenses: rent, food, utilities, transport', isDefault: true, sortOrder: 0 },
  { name: 'Long-term Savings', emoji: 'icon:PiggyBank', percentage: 10, color: '#34c759', description: 'Savings for future financial freedom & big purchases', isDefault: true, sortOrder: 1 },
  { name: 'Education', emoji: 'icon:BookOpen', percentage: 10, color: '#5856d6', description: 'Learning, courses, books, personal development', isDefault: true, sortOrder: 2 },
  { name: 'Play', emoji: 'icon:PartyPopper', percentage: 10, color: '#ff9500', description: 'Entertainment, hobbies, fun experiences', isDefault: true, sortOrder: 3 },
  { name: 'Financial Freedom', emoji: 'icon:Rocket', percentage: 10, color: '#ff2d55', description: 'Investments that generate passive income', isDefault: true, sortOrder: 4 },
  { name: 'Give', emoji: 'icon:Heart', percentage: 5, color: '#af52de', description: 'Charity, gifts, helping others', isDefault: true, sortOrder: 5 },
];

async function ensureDefaultJars(userId) {
  // Use an advisory lock inside a transaction to prevent duplicate default jars
  // when concurrent requests (e.g. GET /jars + GET /overview via Promise.all) hit this on first load.
  await db.transaction(async (client) => {
    await client.execute('SELECT pg_advisory_xact_lock(hashtext($1))', [userId]);
    const existing = await client.queryOne('SELECT id FROM finance_jars WHERE user_id = $1 LIMIT 1', [userId]);
    if (existing) return;
    for (const j of DEFAULT_JARS_DATA) {
      await client.execute(
        'INSERT INTO finance_jars (id,user_id,name,emoji,percentage,color,description,is_default,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [uuidv4(), userId, j.name, j.emoji, j.percentage, j.color, j.description, j.isDefault ? 1 : 0, j.sortOrder]
      );
    }
  });
}

function jarRow(r) {
  return { id: r.id, name: r.name, emoji: r.emoji, percentage: Number(r.percentage), color: r.color, description: r.description, balance: Number(r.balance), isDefault: r.is_default === 1 || r.is_default === true, sortOrder: r.sort_order, createdAt: r.created_at };
}

app.get('/api/finance/jars', requireAuth, async (req, res) => {
  try {
    await ensureDefaultJars(req.user.id);
    const rows = await db.queryAll('SELECT * FROM finance_jars WHERE user_id = $1 ORDER BY sort_order, created_at', [req.user.id]);
    res.json(rows.map(jarRow));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/jars', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, emoji = 'icon:LayoutGrid', percentage = 10, color = '#007aff', description = '' } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const maxSort = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) as m FROM finance_jars WHERE user_id = $1', [req.user.id]);
    const id = uuidv4();
    await db.execute(
      'INSERT INTO finance_jars (id,user_id,name,emoji,percentage,color,description,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, req.user.id, name.trim(), emoji, Math.max(0, Number(percentage)), color, description, (Number(maxSort?.m) || 0) + 1]
    );
    const row = await db.queryOne('SELECT * FROM finance_jars WHERE id = $1', [id]);
    res.status(201).json(jarRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/finance/jars/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id FROM finance_jars WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { name, emoji, percentage, color, description, balance } = req.body;
    const updates = []; const params = []; let i = 1;
    if (name !== undefined) { updates.push(`name = $${i++}`); params.push(name); }
    if (emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(emoji); }
    if (percentage !== undefined) { updates.push(`percentage = $${i++}`); params.push(Math.max(0, Number(percentage))); }
    if (color !== undefined) { updates.push(`color = $${i++}`); params.push(color); }
    if (description !== undefined) { updates.push(`description = $${i++}`); params.push(description); }
    if (balance !== undefined) { updates.push(`balance = $${i++}`); params.push(Math.max(0, Number(balance))); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.execute(`UPDATE finance_jars SET ${updates.join(', ')} WHERE id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM finance_jars WHERE id = $1', [req.params.id]);
    res.json(jarRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/finance/jars/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT is_default FROM finance_jars WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    if (existing.is_default === 1 || existing.is_default === true) return res.status(400).json({ error: 'Cannot delete default jars' });
    await db.execute('DELETE FROM finance_jars WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

/** YYYY-MM-DD or ISO string for the aggregate "Monthly income distribution" transaction (default: now). */
function parseFinanceDistributionDate(body) {
  const raw = body?.date ?? body?.distributionDate;
  if (raw == null || raw === '') return new Date();
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, mo, d] = s.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, d, 12, 0, 0, 0));
  }
  const t = new Date(s);
  return Number.isNaN(t.getTime()) ? new Date() : t;
}

// Distribute income: add proportional amounts to each jar
app.post('/api/finance/jars/distribute', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { amount } = req.body;
    const income = Math.max(0, Number(amount) || 0);
    if (!income) return res.status(400).json({ error: 'Amount must be > 0' });
    const txDate = parseFinanceDistributionDate(req.body);
    const jars = await db.queryAll('SELECT * FROM finance_jars WHERE user_id = $1', [req.user.id]);
    await db.transaction(async (client) => {
      for (const jar of jars) {
        const add = (Number(jar.percentage) / 100) * income;
        await client.execute('UPDATE finance_jars SET balance = balance + $1, updated_at = NOW() WHERE id = $2', [add, jar.id]);
      }
      await client.execute(
        'INSERT INTO finance_transactions (id,user_id,jar_id,type,amount,description,date,category) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [uuidv4(), req.user.id, null, 'income', income, 'Monthly income distribution', txDate, 'income']
      );
    });
    const updated = await db.queryAll('SELECT * FROM finance_jars WHERE user_id = $1 ORDER BY sort_order', [req.user.id]);
    res.json(updated.map(jarRow));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Transactions ──────────────────────────────────────────────────────────────

function txRow(r) {
  return { id: r.id, jarId: r.jar_id, type: r.type, amount: Number(r.amount), description: r.description, date: r.date, category: r.category, createdAt: r.created_at };
}

app.get('/api/finance/transactions', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = await db.queryAll(
      'SELECT * FROM finance_transactions WHERE user_id = $1 ORDER BY date DESC, created_at DESC LIMIT $2 OFFSET $3',
      [req.user.id, limit, offset]
    );
    res.json(rows.map(txRow));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/transactions', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { jarId, type = 'expense', amount, description = '', date, category = '' } = req.body;
    const amt = Math.max(0, Number(amount) || 0);
    if (!amt) return res.status(400).json({ error: 'Amount must be > 0' });
    if (!['income', 'expense'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
    if (jarId) {
      const jar = await db.queryOne('SELECT id FROM finance_jars WHERE id = $1 AND user_id = $2', [jarId, req.user.id]);
      if (!jar) return res.status(404).json({ error: 'Jar not found' });
    }
    const id = uuidv4();
    const txDate = date ? new Date(date).toISOString() : new Date().toISOString();
    await db.transaction(async (client) => {
      await client.execute(
        'INSERT INTO finance_transactions (id,user_id,jar_id,type,amount,description,date,category) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, req.user.id, jarId || null, type, amt, description, txDate, category]
      );
      if (jarId && type === 'expense') {
        await client.execute('UPDATE finance_jars SET balance = GREATEST(0, balance - $1), updated_at = NOW() WHERE id = $2', [amt, jarId]);
      } else if (jarId && type === 'income') {
        await client.execute('UPDATE finance_jars SET balance = balance + $1, updated_at = NOW() WHERE id = $2', [amt, jarId]);
      }
    });
    const row = await db.queryOne('SELECT * FROM finance_transactions WHERE id = $1', [id]);
    res.status(201).json(txRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/finance/transactions/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const tx = await db.queryOne('SELECT * FROM finance_transactions WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!tx) return res.status(404).json({ error: 'Not found' });
    await db.transaction(async (client) => {
      await client.execute('DELETE FROM finance_transactions WHERE id = $1', [req.params.id]);
      if (tx.jar_id) {
        const amt = Number(tx.amount);
        if (tx.type === 'expense') {
          // Reverse expense: add back the amount
          await client.execute('UPDATE finance_jars SET balance = balance + $1, updated_at = NOW() WHERE id = $2 AND user_id = $3', [amt, tx.jar_id, req.user.id]);
        } else if (tx.type === 'income') {
          // Reverse income: subtract the amount (floor at 0)
          await client.execute('UPDATE finance_jars SET balance = GREATEST(0, balance - $1), updated_at = NOW() WHERE id = $2 AND user_id = $3', [amt, tx.jar_id, req.user.id]);
        }
      }
    });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Debts ─────────────────────────────────────────────────────────────────────

function debtRow(r) {
  return { id: r.id, name: r.name, creditor: r.creditor, totalAmount: Number(r.total_amount), remainingAmount: Number(r.remaining_amount), interestRate: Number(r.interest_rate), minimumPayment: Number(r.minimum_payment), dueDate: r.due_date, type: r.type, emoji: r.emoji, status: r.status, createdAt: r.created_at };
}

app.get('/api/finance/debts', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll('SELECT * FROM finance_debts WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(rows.map(debtRow));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/debts', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, creditor = '', totalAmount = 0, remainingAmount, interestRate = 0, minimumPayment = 0, dueDate = '', type = 'loan', emoji = 'icon:CreditCard' } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const id = uuidv4();
    const remaining = remainingAmount !== undefined ? Number(remainingAmount) : Number(totalAmount);
    await db.execute(
      'INSERT INTO finance_debts (id,user_id,name,creditor,total_amount,remaining_amount,interest_rate,minimum_payment,due_date,type,emoji) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [id, req.user.id, name.trim(), creditor, Number(totalAmount), remaining, Number(interestRate), Number(minimumPayment), dueDate, type, emoji]
    );
    const row = await db.queryOne('SELECT * FROM finance_debts WHERE id = $1', [id]);
    res.status(201).json(debtRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/finance/debts/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id FROM finance_debts WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { name, creditor, totalAmount, remainingAmount, interestRate, minimumPayment, dueDate, type, emoji, status } = req.body;
    const updates = []; const params = []; let i = 1;
    if (name !== undefined) { updates.push(`name = $${i++}`); params.push(name); }
    if (creditor !== undefined) { updates.push(`creditor = $${i++}`); params.push(creditor); }
    if (totalAmount !== undefined) { updates.push(`total_amount = $${i++}`); params.push(Number(totalAmount)); }
    if (remainingAmount !== undefined) {
      const rem = Math.max(0, Number(remainingAmount));
      updates.push(`remaining_amount = $${i++}`); params.push(rem);
      if (rem === 0) { updates.push(`status = $${i++}`); params.push('paid_off'); }
    }
    if (interestRate !== undefined) { updates.push(`interest_rate = $${i++}`); params.push(Number(interestRate)); }
    if (minimumPayment !== undefined) { updates.push(`minimum_payment = $${i++}`); params.push(Number(minimumPayment)); }
    if (dueDate !== undefined) { updates.push(`due_date = $${i++}`); params.push(dueDate); }
    if (type !== undefined) { updates.push(`type = $${i++}`); params.push(type); }
    if (emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(emoji); }
    if (status !== undefined) { updates.push(`status = $${i++}`); params.push(status); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.execute(`UPDATE finance_debts SET ${updates.join(', ')} WHERE id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM finance_debts WHERE id = $1', [req.params.id]);
    res.json(debtRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// Make a payment on a debt
app.post('/api/finance/debts/:id/payment', requireAuth, writeLimiter, async (req, res) => {
  try {
    const debt = await db.queryOne('SELECT * FROM finance_debts WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!debt) return res.status(404).json({ error: 'Not found' });
    const amount = Math.max(0, Number(req.body.amount) || 0);
    if (!amount) return res.status(400).json({ error: 'Amount must be > 0' });
    const newRemaining = Math.max(0, Number(debt.remaining_amount) - amount);
    const newStatus = newRemaining === 0 ? 'paid_off' : 'active';
    await db.execute('UPDATE finance_debts SET remaining_amount = $1, status = $2, updated_at = NOW() WHERE id = $3', [newRemaining, newStatus, req.params.id]);
    const row = await db.queryOne('SELECT * FROM finance_debts WHERE id = $1', [req.params.id]);
    res.json(debtRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/finance/debts/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM finance_debts WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Assets ────────────────────────────────────────────────────────────────────

function assetRow(r) {
  return { id: r.id, name: r.name, type: r.type, currentValue: Number(r.current_value), purchaseValue: r.purchase_value !== null ? Number(r.purchase_value) : undefined, purchaseDate: r.purchase_date, emoji: r.emoji, description: r.description, createdAt: r.created_at };
}

app.get('/api/finance/assets', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll('SELECT * FROM finance_assets WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(rows.map(assetRow));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/assets', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, type = 'cash', currentValue = 0, purchaseValue, purchaseDate = '', emoji = 'icon:Banknote', description = '' } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const id = uuidv4();
    await db.execute(
      'INSERT INTO finance_assets (id,user_id,name,type,current_value,purchase_value,purchase_date,emoji,description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, req.user.id, name.trim(), type, Number(currentValue), purchaseValue !== undefined ? Number(purchaseValue) : null, purchaseDate, emoji, description]
    );
    const row = await db.queryOne('SELECT * FROM finance_assets WHERE id = $1', [id]);
    res.status(201).json(assetRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/finance/assets/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id FROM finance_assets WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { name, type, currentValue, purchaseValue, purchaseDate, emoji, description } = req.body;
    const updates = []; const params = []; let i = 1;
    if (name !== undefined) { updates.push(`name = $${i++}`); params.push(name); }
    if (type !== undefined) { updates.push(`type = $${i++}`); params.push(type); }
    if (currentValue !== undefined) { updates.push(`current_value = $${i++}`); params.push(Number(currentValue)); }
    if (purchaseValue !== undefined) { updates.push(`purchase_value = $${i++}`); params.push(purchaseValue !== null ? Number(purchaseValue) : null); }
    if (purchaseDate !== undefined) { updates.push(`purchase_date = $${i++}`); params.push(purchaseDate); }
    if (emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(emoji); }
    if (description !== undefined) { updates.push(`description = $${i++}`); params.push(description); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.execute(`UPDATE finance_assets SET ${updates.join(', ')} WHERE id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM finance_assets WHERE id = $1', [req.params.id]);
    res.json(assetRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/finance/assets/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM finance_assets WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Financial Goals ───────────────────────────────────────────────────────────

function fGoalRow(r) {
  return { id: r.id, name: r.name, targetAmount: Number(r.target_amount), currentAmount: Number(r.current_amount), targetDate: r.target_date, emoji: r.emoji, color: r.color, description: r.description, status: r.status, createdAt: r.created_at };
}

app.get('/api/finance/goals', requireAuth, async (req, res) => {
  try {
    const rows = await db.queryAll('SELECT * FROM finance_goals WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(rows.map(fGoalRow));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/goals', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { name, targetAmount = 0, currentAmount = 0, targetDate = '', emoji = 'icon:Target', color = '#ff9500', description = '' } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const id = uuidv4();
    await db.execute(
      'INSERT INTO finance_goals (id,user_id,name,target_amount,current_amount,target_date,emoji,color,description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, req.user.id, name.trim(), Number(targetAmount), Math.max(0, Number(currentAmount)), targetDate, emoji, color, description]
    );
    const row = await db.queryOne('SELECT * FROM finance_goals WHERE id = $1', [id]);
    res.status(201).json(fGoalRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/finance/goals/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT id, target_amount FROM finance_goals WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { name, targetAmount, currentAmount, targetDate, emoji, color, description, status } = req.body;
    const updates = []; const params = []; let i = 1;
    if (name !== undefined) { updates.push(`name = $${i++}`); params.push(name); }
    if (targetAmount !== undefined) { updates.push(`target_amount = $${i++}`); params.push(Number(targetAmount)); }
    if (currentAmount !== undefined) {
      const cur = Math.max(0, Number(currentAmount));
      updates.push(`current_amount = $${i++}`); params.push(cur);
      const tgt = targetAmount !== undefined ? Number(targetAmount) : Number(existing.target_amount);
      if (cur >= tgt) { updates.push(`status = $${i++}`); params.push('completed'); }
    }
    if (targetDate !== undefined) { updates.push(`target_date = $${i++}`); params.push(targetDate); }
    if (emoji !== undefined) { updates.push(`emoji = $${i++}`); params.push(emoji); }
    if (color !== undefined) { updates.push(`color = $${i++}`); params.push(color); }
    if (description !== undefined) { updates.push(`description = $${i++}`); params.push(description); }
    if (status !== undefined) { updates.push(`status = $${i++}`); params.push(status); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push('updated_at = NOW()');
    params.push(req.params.id);
    await db.execute(`UPDATE finance_goals SET ${updates.join(', ')} WHERE id = $${i}`, params);
    const row = await db.queryOne('SELECT * FROM finance_goals WHERE id = $1', [req.params.id]);
    res.json(fGoalRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/goals/:id/add-funds', requireAuth, writeLimiter, async (req, res) => {
  try {
    const goal = await db.queryOne('SELECT * FROM finance_goals WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!goal) return res.status(404).json({ error: 'Not found' });
    const amount = Math.max(0, Number(req.body.amount) || 0);
    if (!amount) return res.status(400).json({ error: 'Amount must be > 0' });
    const newCurrent = Math.min(Number(goal.target_amount), Number(goal.current_amount) + amount);
    const newStatus = newCurrent >= Number(goal.target_amount) ? 'completed' : goal.status;
    await db.execute('UPDATE finance_goals SET current_amount = $1, status = $2, updated_at = NOW() WHERE id = $3', [newCurrent, newStatus, req.params.id]);
    const row = await db.queryOne('SELECT * FROM finance_goals WHERE id = $1', [req.params.id]);
    res.json(fGoalRow(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/finance/goals/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM finance_goals WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Finance overview (aggregate) ──────────────────────────────────────────────

app.get('/api/finance/overview', requireAuth, async (req, res) => {
  try {
    await ensureDefaultJars(req.user.id);
    const [jars, debts, assets, goals, settings] = await Promise.all([
      db.queryAll('SELECT * FROM finance_jars WHERE user_id = $1 ORDER BY sort_order', [req.user.id]),
      db.queryAll('SELECT * FROM finance_debts WHERE user_id = $1', [req.user.id]),
      db.queryAll('SELECT * FROM finance_assets WHERE user_id = $1', [req.user.id]),
      db.queryAll('SELECT * FROM finance_goals WHERE user_id = $1', [req.user.id]),
      db.queryOne('SELECT * FROM finance_settings WHERE user_id = $1', [req.user.id]),
    ]);
    const totalDebt = debts.filter(d => d.status === 'active').reduce((s, d) => s + Number(d.remaining_amount), 0);
    const totalAssets = assets.reduce((s, a) => s + Number(a.current_value), 0);
    res.json({
      netWorth: totalAssets - totalDebt,
      totalAssets,
      totalDebt,
      monthlyIncome: settings ? Number(settings.monthly_income) : 0,
      jarBalance: jars.reduce((s, j) => s + Number(j.balance), 0),
    });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Finance: Money Flow Events ────────────────────────────────────────────────

function normalizeMF(r) {
  if (!r) return r;
  return {
    id: r.id,
    type: r.type,
    name: r.name,
    amount: Number(r.amount),
    expectedDate: r.expected_date,
    recurrence: r.recurrence,
    source: r.source,
    category: r.category,
    jarId: r.jar_id,
    note: r.note,
    isConfirmed: Number(r.is_confirmed) === 1,
    isCompleted: Number(r.is_completed) === 1,
    emoji: r.emoji,
    color: r.color,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

app.get('/api/finance/money-flow', requireAuth, async (req, res) => {
  try {
    const { from, to } = req.query;
    let sql = 'SELECT * FROM finance_money_flow WHERE user_id = $1';
    const params = [req.user.id];
    let idx = 2;
    if (from) { sql += ` AND expected_date >= $${idx++}`; params.push(from); }
    if (to) { sql += ` AND expected_date <= $${idx++}`; params.push(to); }
    sql += ' ORDER BY expected_date ASC';
    const rows = await db.queryAll(sql, params);
    res.json(rows.map(normalizeMF));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/finance/money-flow', requireAuth, writeLimiter, async (req, res) => {
  try {
    const { type, name, amount, expectedDate, recurrence, source, category, jarId, note, isConfirmed, emoji, color } = req.body;
    if (!name || !amount || !expectedDate) return res.status(400).json({ error: 'name, amount, expectedDate required' });
    if (jarId) {
      const jar = await db.queryOne('SELECT id FROM finance_jars WHERE id = $1 AND user_id = $2', [jarId, req.user.id]);
      if (!jar) return res.status(404).json({ error: 'Jar not found' });
    }
    const id = uuidv4();
    const row = await db.queryOne(
      `INSERT INTO finance_money_flow (id, user_id, type, name, amount, expected_date, recurrence, source, category, jar_id, note, is_confirmed, emoji, color)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [id, req.user.id, type || 'expense', name, Number(amount), expectedDate, recurrence || 'once',
       source || '', category || '', jarId || null, note || '', isConfirmed ? 1 : 0, emoji || '', color || '#007aff']
    );
    res.json(normalizeMF(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/finance/money-flow/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const existing = await db.queryOne('SELECT * FROM finance_money_flow WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const { type, name, amount, expectedDate, recurrence, source, category, jarId, note, isConfirmed, isCompleted, emoji, color } = req.body;
    if (jarId !== undefined && jarId) {
      const jar = await db.queryOne('SELECT id FROM finance_jars WHERE id = $1 AND user_id = $2', [jarId, req.user.id]);
      if (!jar) return res.status(404).json({ error: 'Jar not found' });
    }
    const row = await db.queryOne(
      `UPDATE finance_money_flow SET type=$1, name=$2, amount=$3, expected_date=$4, recurrence=$5, source=$6,
       category=$7, jar_id=$8, note=$9, is_confirmed=$10, is_completed=$11, emoji=$12, color=$13, updated_at=NOW()
       WHERE id=$14 AND user_id=$15 RETURNING *`,
      [type ?? existing.type, name ?? existing.name, amount !== undefined ? Number(amount) : Number(existing.amount),
       expectedDate ?? existing.expected_date, recurrence ?? existing.recurrence, source ?? existing.source,
       category ?? existing.category, jarId !== undefined ? (jarId || null) : existing.jar_id,
       note ?? existing.note, isConfirmed !== undefined ? (isConfirmed ? 1 : 0) : existing.is_confirmed,
       isCompleted !== undefined ? (isCompleted ? 1 : 0) : existing.is_completed,
       emoji ?? existing.emoji, color ?? existing.color, req.params.id, req.user.id]
    );
    res.json(normalizeMF(row));
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/finance/money-flow/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const r = await db.execute('DELETE FROM finance_money_flow WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Relationships: Smart Contact Book ────────────────────────────────────────

function normalizeRelationship(r) {
  if (!r) return r;
  return {
    ...r,
    tags: safeJsonParse(r.tags, []),
    social_links: safeJsonParse(r.social_links, {}),
    karma_score: Number(r.karma_score),
    years_known: Number(r.years_known),
    is_archived: Number(r.is_archived),
    interaction_count: r.interaction_count !== undefined ? Number(r.interaction_count) : undefined,
    birthday_reminder_days: r.birthday_reminder_days !== undefined ? Math.max(0, Math.min(90, Number(r.birthday_reminder_days) || 0)) : 0,
  };
}

app.get('/api/relationships', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const { type, trust_level, importance, search, archived, limit: limitQ, offset: offsetQ } = req.query;
    const conditions = ['r.user_id = $1'];
    const params = [uid];
    let idx = 2;
    if (!archived || archived === 'false') { conditions.push('r.is_archived = 0'); }
    if (type) { conditions.push(`r.relationship_type = $${idx++}`); params.push(type); }
    if (trust_level) { conditions.push(`r.trust_level = $${idx++}`); params.push(trust_level); }
    if (importance) { conditions.push(`r.importance = $${idx++}`); params.push(importance); }
    if (search) {
      const escaped = String(search).replace(/[%_\\]/g, ch => `\\${ch}`);
      conditions.push(`(r.name ILIKE $${idx} OR r.occupation ILIKE $${idx} OR r.industry ILIKE $${idx} OR r.notes ILIKE $${idx} OR r.phone ILIKE $${idx})`);
      params.push(`%${escaped}%`); idx++;
    }
    const pageLimit = Math.min(Number(limitQ) || 200, 500);
    const pageOffset = Math.max(Number(offsetQ) || 0, 0);
    const rows = await db.queryAll(
      `SELECT r.*, COUNT(ri.id) AS interaction_count
       FROM relationships r
       LEFT JOIN relationship_interactions ri ON ri.relationship_id = r.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY r.id
       ORDER BY
         CASE r.importance WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
         r.karma_score DESC, r.name ASC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, pageLimit, pageOffset]
    );
    res.json({ relationships: rows.map(normalizeRelationship), limit: pageLimit, offset: pageOffset });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/relationships/analytics', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const [total, byType, byTrust, byImportance, karma, topKarma, lowKarma, recentInteractions, neglected] = await Promise.all([
      db.queryOne('SELECT COUNT(*) AS count FROM relationships WHERE user_id = $1 AND is_archived = 0', [uid]),
      db.queryAll(`SELECT relationship_type, COUNT(*) AS count FROM relationships WHERE user_id = $1 AND is_archived = 0 GROUP BY relationship_type ORDER BY count DESC`, [uid]),
      db.queryAll(`SELECT trust_level, COUNT(*) AS count FROM relationships WHERE user_id = $1 AND is_archived = 0 GROUP BY trust_level`, [uid]),
      db.queryAll(`SELECT importance, COUNT(*) AS count FROM relationships WHERE user_id = $1 AND is_archived = 0 GROUP BY importance`, [uid]),
      db.queryOne('SELECT AVG(karma_score)::int AS avg_karma, MIN(karma_score) AS min_karma, MAX(karma_score) AS max_karma FROM relationships WHERE user_id = $1 AND is_archived = 0', [uid]),
      db.queryAll(`SELECT id, name, karma_score, relationship_type, trust_level FROM relationships WHERE user_id = $1 AND is_archived = 0 ORDER BY karma_score DESC LIMIT 5`, [uid]),
      db.queryAll(`SELECT id, name, karma_score, relationship_type, trust_level FROM relationships WHERE user_id = $1 AND is_archived = 0 ORDER BY karma_score ASC LIMIT 5`, [uid]),
      db.queryAll(`SELECT r.name, ri.title, ri.interaction_type, ri.karma_delta, ri.interaction_date FROM relationship_interactions ri JOIN relationships r ON r.id = ri.relationship_id WHERE ri.user_id = $1 ORDER BY ri.interaction_date DESC LIMIT 10`, [uid]),
      db.queryAll(`SELECT id, name, last_contact_at, relationship_type, importance FROM relationships WHERE user_id = $1 AND is_archived = 0 AND importance IN ('critical','high') AND (last_contact_at IS NULL OR last_contact_at < NOW() - INTERVAL '30 days') ORDER BY last_contact_at ASC NULLS FIRST LIMIT 8`, [uid]),
    ]);
    res.json({
      total: Number(total?.count || 0),
      by_type: byType.map(r => ({ ...r, count: Number(r.count) })),
      by_trust: byTrust.map(r => ({ ...r, count: Number(r.count) })),
      by_importance: byImportance.map(r => ({ ...r, count: Number(r.count) })),
      karma: {
        avg: Number(karma?.avg_karma || 100),
        min: Number(karma?.min_karma || 100),
        max: Number(karma?.max_karma || 100),
      },
      top_karma: topKarma.map(r => ({ ...r, karma_score: Number(r.karma_score) })),
      low_karma: lowKarma.map(r => ({ ...r, karma_score: Number(r.karma_score) })),
      recent_interactions: recentInteractions.map(r => ({ ...r, karma_delta: Number(r.karma_delta) })),
      needs_attention: neglected,
    });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/relationships/:id', requireAuth, async (req, res) => {
  try {
    const contact = await db.queryOne('SELECT * FROM relationships WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!contact) return res.status(404).json({ error: 'Not found' });
    const interactions = await db.queryAll(
      'SELECT * FROM relationship_interactions WHERE relationship_id = $1 ORDER BY interaction_date DESC',
      [req.params.id]
    );
    const normalizedInteractions = interactions.map(i => ({
      ...i,
      karma_delta: Number(i.karma_delta),
    }));
    res.json({ contact: normalizeRelationship(contact), interactions: normalizedInteractions });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

const VALID_RELATIONSHIP_TYPES = new Set(['family','spouse','parent','child','sibling','relative','colleague','friend','close_friend','partner','mentor','mentee','client','acquaintance','other']);
const VALID_TRUST_LEVELS = new Set(['high','medium','neutral','low','blocked']);
const VALID_IMPORTANCE_LEVELS = new Set(['critical','high','medium','low']);
const VALID_INTERACTION_TYPES = new Set(['positive','negative','neutral','note','milestone','gift','favor_given','favor_received','conflict','resolved']);

app.post('/api/relationships', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const {
      name, relationship_type = 'friend', age = null, birthday = '', phone = '',
      email = '', address = '', avatar = '', occupation = '', industry = '',
      years_known = 0, how_we_met = '', notes = '', how_they_helped = '',
      tags = [], social_links = {}, importance = 'medium', trust_level = 'neutral',
      birthday_reminder_days = 0,
    } = req.body;
    if (!name || typeof name !== 'string') return res.status(400).json({ error: 'name is required' });
    if (!VALID_RELATIONSHIP_TYPES.has(relationship_type)) return res.status(400).json({ error: `Invalid relationship_type: ${relationship_type}` });
    if (!VALID_TRUST_LEVELS.has(trust_level)) return res.status(400).json({ error: `Invalid trust_level: ${trust_level}` });
    if (!VALID_IMPORTANCE_LEVELS.has(importance)) return res.status(400).json({ error: `Invalid importance: ${importance}` });
    const remind = Math.max(0, Math.min(90, parseInt(String(birthday_reminder_days), 10) || 0));
    const id = uuidv4();
    const maxOrder = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM relationships WHERE user_id = $1', [uid]);
    await db.execute(
      `INSERT INTO relationships (id, user_id, name, relationship_type, age, birthday, phone, email, address, avatar, occupation, industry, years_known, how_we_met, notes, how_they_helped, tags, social_links, importance, trust_level, karma_score, sort_order, birthday_reminder_days)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,100,$21,$22)`,
      [id, uid, name.trim(), relationship_type, age || null, birthday, phone, email, address, avatar, occupation, industry, years_known, how_we_met, notes, how_they_helped, JSON.stringify(tags), JSON.stringify(social_links), importance, trust_level, (maxOrder?.m || 0) + 1, remind]
    );
    const contact = await db.queryOne('SELECT * FROM relationships WHERE id = $1', [id]);
    res.status(201).json({ contact: normalizeRelationship(contact) });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/relationships/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const contact = await db.queryOne('SELECT * FROM relationships WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!contact) return res.status(404).json({ error: 'Not found' });
    if (req.body.relationship_type !== undefined && !VALID_RELATIONSHIP_TYPES.has(req.body.relationship_type))
      return res.status(400).json({ error: `Invalid relationship_type: ${req.body.relationship_type}` });
    if (req.body.trust_level !== undefined && !VALID_TRUST_LEVELS.has(req.body.trust_level))
      return res.status(400).json({ error: `Invalid trust_level: ${req.body.trust_level}` });
    if (req.body.importance !== undefined && !VALID_IMPORTANCE_LEVELS.has(req.body.importance))
      return res.status(400).json({ error: `Invalid importance: ${req.body.importance}` });
    const allowed = ['name','relationship_type','age','birthday','phone','email','address','avatar','occupation','industry','years_known','how_we_met','notes','how_they_helped','tags','social_links','importance','trust_level','is_archived','last_contact_at','birthday_reminder_days'];
    const sets = []; const params = []; let idx = 1;
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        let v = req.body[key];
        if (key === 'is_archived') v = v ? 1 : 0;
        if (key === 'birthday_reminder_days') v = Math.max(0, Math.min(90, parseInt(String(v), 10) || 0));
        if (key === 'tags' || key === 'social_links') v = JSON.stringify(v);
        params.push(v);
      }
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update' });
    sets.push(`updated_at = NOW()`);
    params.push(req.params.id);
    await db.execute(`UPDATE relationships SET ${sets.join(', ')} WHERE id = $${idx}`, params);
    const updated = await db.queryOne('SELECT * FROM relationships WHERE id = $1', [req.params.id]);
    res.json({ contact: normalizeRelationship(updated) });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/relationships/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const contact = await db.queryOne('SELECT id FROM relationships WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!contact) return res.status(404).json({ error: 'Not found' });
    await db.execute('DELETE FROM relationships WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/relationships/:id/interactions', requireAuth, async (req, res) => {
  try {
    const contact = await db.queryOne('SELECT id FROM relationships WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (!contact) return res.status(404).json({ error: 'Not found' });
    const interactions = await db.queryAll(
      `SELECT ri.* FROM relationship_interactions ri
       JOIN relationships r ON r.id = ri.relationship_id
       WHERE ri.relationship_id = $1 AND r.user_id = $2
       ORDER BY ri.interaction_date DESC`,
      [req.params.id, req.user.id]
    );
    res.json({ interactions: interactions.map(i => ({ ...i, karma_delta: Number(i.karma_delta) })) });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/relationships/:id/interactions', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const contact = await db.queryOne('SELECT * FROM relationships WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!contact) return res.status(404).json({ error: 'Not found' });
    const {
      interaction_type = 'note', title, description = '', karma_delta = 0, interaction_date,
    } = req.body;
    if (!title || typeof title !== 'string') return res.status(400).json({ error: 'title is required' });
    if (!VALID_INTERACTION_TYPES.has(interaction_type)) return res.status(400).json({ error: `Invalid interaction_type: ${interaction_type}` });
    const id = uuidv4();
    const delta = Number(karma_delta);
    await db.transaction(async (client) => {
      await client.execute(
        `INSERT INTO relationship_interactions (id, relationship_id, user_id, interaction_type, title, description, karma_delta, interaction_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, req.params.id, uid, interaction_type, title.trim(), description, delta,
         interaction_date ? new Date(interaction_date).toISOString() : new Date().toISOString()]
      );
      if (delta !== 0) {
        await client.execute(
          'UPDATE relationships SET karma_score = GREATEST(0, LEAST(1000, karma_score + $1)), last_contact_at = NOW(), updated_at = NOW() WHERE id = $2',
          [delta, req.params.id]
        );
      } else {
        await client.execute('UPDATE relationships SET last_contact_at = NOW(), updated_at = NOW() WHERE id = $1', [req.params.id]);
      }
    });
    const interaction = await db.queryOne('SELECT * FROM relationship_interactions WHERE id = $1', [id]);
    const updatedContact = await db.queryOne('SELECT karma_score FROM relationships WHERE id = $1', [req.params.id]);
    res.status(201).json({
      interaction: interaction ? { ...interaction, karma_delta: Number(interaction.karma_delta) } : interaction,
      new_karma_score: Number(updatedContact?.karma_score),
    });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/relationships/:id/interactions/:iid', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const contact = await db.queryOne('SELECT id FROM relationships WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!contact) return res.status(404).json({ error: 'Not found' });
    const interaction = await db.queryOne('SELECT * FROM relationship_interactions WHERE id = $1 AND relationship_id = $2', [req.params.iid, req.params.id]);
    if (!interaction) return res.status(404).json({ error: 'Interaction not found' });
    const delta = Number(interaction.karma_delta);
    await db.transaction(async (client) => {
      if (delta !== 0) {
        await client.execute(
          'UPDATE relationships SET karma_score = GREATEST(0, LEAST(1000, karma_score - $1)), updated_at = NOW() WHERE id = $2',
          [delta, req.params.id]
        );
      }
      await client.execute('DELETE FROM relationship_interactions WHERE id = $1', [req.params.iid]);
    });
    res.json({ success: true });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Assets Management Routes ─────────────────────────────────────────────────

// ── Row mappers (pg returns NUMERIC as string; convert to number) ─────────────
function mapAssetRow(r) {
  if (!r) return null;
  return {
    ...r,
    current_value:    Number(r.current_value),
    purchase_value:   r.purchase_value   != null ? Number(r.purchase_value)   : null,
    sold_value:       r.sold_value       != null ? Number(r.sold_value)       : null,
    depreciation_rate: r.depreciation_rate != null ? Number(r.depreciation_rate) : null,
  };
}
function mapValuationRow(r) {
  if (!r) return null;
  return { ...r, value: Number(r.value) };
}

app.get('/api/assets', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    let sql = 'SELECT * FROM user_assets WHERE user_id = $1';
    const params = [uid];
    let idx = 2;
    if (req.query.category) { sql += ` AND category = $${idx++}`; params.push(req.query.category); }
    if (req.query.status) { sql += ` AND status = $${idx++}`; params.push(req.query.status); }
    sql += ' ORDER BY created_at DESC';
    const rows = await db.queryAll(sql, params);
    res.json({ assets: rows.map(mapAssetRow) });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/assets/summary', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const rows = await db.queryAll(
      "SELECT category, status, current_value, purchase_value FROM user_assets WHERE user_id = $1",
      [uid]
    );
    let totalActive = 0, totalAll = 0, activeCount = 0;
    const byCategory = {};
    for (const r of rows) {
      const cv = Number(r.current_value) || 0;
      totalAll += cv;
      if (r.status === 'active') { totalActive += cv; activeCount++; }
      if (!byCategory[r.category]) byCategory[r.category] = { count: 0, total_value: 0 };
      byCategory[r.category].count++;
      byCategory[r.category].total_value += cv;
    }
    res.json({ total_active_value: totalActive, total_all_value: totalAll, total_count: rows.length, active_count: activeCount, by_category: byCategory });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/assets/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const asset = await db.queryOne('SELECT * FROM user_assets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!asset) return res.status(404).json({ error: 'Asset not found' });
    const valuations = await db.queryAll(
      'SELECT * FROM user_asset_valuations WHERE asset_id = $1 ORDER BY valuation_date DESC LIMIT 100',
      [req.params.id]
    );
    res.json({ asset: mapAssetRow(asset), valuations: valuations.map(mapValuationRow) });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/assets', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const {
      name, category = 'other', status = 'active', current_value,
      purchase_value = null, purchase_date = null,
      sold_value = null, sold_date = null,
      currency = 'USD', location = null,
      serial_number = null, insurance_info = null, depreciation_rate = null,
      tags = [], notes = null,
    } = req.body;
    if (!name || current_value === undefined || current_value === null) return res.status(400).json({ error: 'name and current_value required' });
    if (isNaN(Number(current_value)) || Number(current_value) < 0) return res.status(400).json({ error: 'current_value must be a non-negative number' });
    const VALID_STATUSES_ASSET = ['active', 'sold', 'disposed', 'transferred'];
    const VALID_CATEGORIES_ASSET = ['real_estate','vehicle','investment','cash','crypto','business','collectible','equipment','intellectual_property','other'];
    if (!VALID_STATUSES_ASSET.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    if (!VALID_CATEGORIES_ASSET.includes(category)) return res.status(400).json({ error: 'Invalid category' });
    const id = uuidv4();
    await db.execute(
      `INSERT INTO user_assets
        (id, user_id, name, category, status, current_value, purchase_value, purchase_date,
         sold_value, sold_date, currency, location, serial_number, insurance_info,
         depreciation_rate, tags, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [id, uid, name, category, status, current_value, purchase_value, purchase_date,
       sold_value, sold_date, currency, location, serial_number, insurance_info,
       depreciation_rate, tags, notes]
    );
    const row = await db.queryOne('SELECT * FROM user_assets WHERE id = $1', [id]);
    res.status(201).json(mapAssetRow(row));
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/assets/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const asset = await db.queryOne('SELECT id FROM user_assets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!asset) return res.status(404).json({ error: 'Asset not found' });
    const VALID_STATUSES_ASSET_PUT = ['active', 'sold', 'disposed', 'transferred'];
    const VALID_CATEGORIES_ASSET_PUT = ['real_estate','vehicle','investment','cash','crypto','business','collectible','equipment','intellectual_property','other'];
    if (req.body.status !== undefined && !VALID_STATUSES_ASSET_PUT.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
    if (req.body.category !== undefined && !VALID_CATEGORIES_ASSET_PUT.includes(req.body.category)) return res.status(400).json({ error: 'Invalid category' });
    const UPDATABLE = ['name','category','status','current_value','purchase_value','purchase_date',
                       'sold_value','sold_date','currency','location','serial_number',
                       'insurance_info','depreciation_rate','tags','notes'];
    const sets = [];
    const params = [];
    let idx = 1;
    for (const key of UPDATABLE) {
      if (req.body[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        params.push(req.body[key]);
      }
    }
    if (sets.length === 0) return res.status(400).json({ error: 'No valid fields to update' });
    sets.push('updated_at = NOW()');
    params.push(req.params.id, uid);
    await db.execute(`UPDATE user_assets SET ${sets.join(', ')} WHERE id = $${idx++} AND user_id = $${idx}`, params);
    const row = await db.queryOne('SELECT * FROM user_assets WHERE id = $1', [req.params.id]);
    res.json(mapAssetRow(row));
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/assets/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const asset = await db.queryOne('SELECT id FROM user_assets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!asset) return res.status(404).json({ error: 'Asset not found' });
    await db.execute('DELETE FROM user_assets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    res.json({ success: true });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/assets/:id/valuations', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const asset = await db.queryOne('SELECT id FROM user_assets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!asset) return res.status(404).json({ error: 'Asset not found' });
    const rows = await db.queryAll(
      'SELECT * FROM user_asset_valuations WHERE asset_id = $1 ORDER BY valuation_date DESC',
      [req.params.id]
    );
    res.json({ valuations: rows.map(mapValuationRow) });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/assets/:id/valuations', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const asset = await db.queryOne('SELECT id FROM user_assets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!asset) return res.status(404).json({ error: 'Asset not found' });
    const { value, note = null, valuation_date } = req.body;
    if (value === undefined || value === null) return res.status(400).json({ error: 'value required' });
    if (isNaN(Number(value)) || Number(value) < 0) return res.status(400).json({ error: 'value must be a non-negative number' });
    const id = uuidv4();
    const date = valuation_date || new Date().toISOString().slice(0, 10);
    await db.execute(
      'INSERT INTO user_asset_valuations (id, asset_id, user_id, value, note, valuation_date) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, req.params.id, uid, value, note, date]
    );
    await db.execute(
      'UPDATE user_assets SET current_value = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3',
      [value, req.params.id, uid]
    );
    const row = await db.queryOne('SELECT * FROM user_asset_valuations WHERE id = $1', [id]);
    res.status(201).json(mapValuationRow(row));
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Checklist Projects ───────────────────────────────────────────────────────

app.get('/api/checklist-projects', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const archived = req.query.archived === 'true' ? undefined : 0;
    const rows = archived === undefined
      ? await db.queryAll('SELECT * FROM checklist_projects WHERE user_id = $1 ORDER BY sort_order, created_at', [uid])
      : await db.queryAll('SELECT * FROM checklist_projects WHERE user_id = $1 AND is_archived = 0 ORDER BY sort_order, created_at', [uid]);
    res.json({ projects: rows });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/checklist-projects', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { name, description = '', color = '#007aff', icon = '' } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    const maxRow = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM checklist_projects WHERE user_id = $1', [uid]);
    const sortOrder = (Number(maxRow?.m) || 0) + 1;
    const id = uuidv4();
    await db.execute(
      'INSERT INTO checklist_projects (id, user_id, name, description, color, icon, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, uid, String(name).trim(), String(description), String(color), String(icon), sortOrder]
    );
    const row = await db.queryOne('SELECT * FROM checklist_projects WHERE id = $1', [id]);
    res.status(201).json(row);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/checklist-projects/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const proj = await db.queryOne('SELECT * FROM checklist_projects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!proj) return res.status(404).json({ error: 'Not found' });
    const { name, description, color, icon, is_archived, sort_order } = req.body || {};
    const fields = [];
    const vals = [];
    let i = 1;
    if (name !== undefined) { fields.push(`name = $${i++}`); vals.push(String(name).trim()); }
    if (description !== undefined) { fields.push(`description = $${i++}`); vals.push(String(description)); }
    if (color !== undefined) { fields.push(`color = $${i++}`); vals.push(String(color)); }
    if (icon !== undefined) { fields.push(`icon = $${i++}`); vals.push(String(icon)); }
    if (is_archived !== undefined) { fields.push(`is_archived = $${i++}`); vals.push(is_archived ? 1 : 0); }
    if (sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(sort_order)); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    vals.push(req.params.id);
    await db.execute(`UPDATE checklist_projects SET ${fields.join(', ')} WHERE id = $${i}`, vals);
    const row = await db.queryOne('SELECT * FROM checklist_projects WHERE id = $1', [req.params.id]);
    res.json(row);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/checklist-projects/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const proj = await db.queryOne('SELECT id FROM checklist_projects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!proj) return res.status(404).json({ error: 'Not found' });
    await db.execute('DELETE FROM checklist_projects WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Checklists ────────────────────────────────────────────────────────────────

app.get('/api/checklists', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const { project_id, archived } = req.query;
    if (!project_id) return res.status(400).json({ error: 'project_id is required' });
    const proj = await db.queryOne('SELECT id FROM checklist_projects WHERE id = $1 AND user_id = $2', [project_id, uid]);
    if (!proj) return res.status(404).json({ error: 'Project not found' });
    const q = archived === 'true'
      ? 'SELECT * FROM checklists WHERE project_id = $1 AND user_id = $2 ORDER BY sort_order, created_at'
      : 'SELECT * FROM checklists WHERE project_id = $1 AND user_id = $2 AND is_archived = 0 ORDER BY sort_order, created_at';
    const rows = await db.queryAll(q, [project_id, uid]);
    res.json({ checklists: rows });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/checklists', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { project_id, name, description = '', due_date = '', due_time = '', priority = 'normal' } = req.body || {};
    if (!project_id) return res.status(400).json({ error: 'project_id is required' });
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    const proj = await db.queryOne('SELECT id FROM checklist_projects WHERE id = $1 AND user_id = $2', [project_id, uid]);
    if (!proj) return res.status(404).json({ error: 'Project not found' });
    const validPriority = ['high', 'normal', 'low'].includes(priority) ? priority : 'normal';
    const maxRow = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM checklists WHERE project_id = $1', [project_id]);
    const sortOrder = (Number(maxRow?.m) || 0) + 1;
    const id = uuidv4();
    await db.execute(
      'INSERT INTO checklists (id, project_id, user_id, name, description, due_date, due_time, priority, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, project_id, uid, String(name).trim(), String(description), String(due_date), String(due_time), validPriority, sortOrder]
    );
    const row = await db.queryOne('SELECT * FROM checklists WHERE id = $1', [id]);
    res.status(201).json(row);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/checklists/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const cl = await db.queryOne('SELECT * FROM checklists WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!cl) return res.status(404).json({ error: 'Not found' });
    const items = await db.queryAll('SELECT * FROM checklist_items WHERE checklist_id = $1 ORDER BY sort_order, created_at', [req.params.id]);
    res.json({ checklist: cl, items });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/checklists/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const cl = await db.queryOne('SELECT * FROM checklists WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!cl) return res.status(404).json({ error: 'Not found' });
    const { name, description, due_date, due_time, priority, is_completed, is_archived, sort_order } = req.body || {};
    const fields = [];
    const vals = [];
    let i = 1;
    if (name !== undefined) { fields.push(`name = $${i++}`); vals.push(String(name).trim()); }
    if (description !== undefined) { fields.push(`description = $${i++}`); vals.push(String(description)); }
    if (due_date !== undefined) { fields.push(`due_date = $${i++}`); vals.push(String(due_date)); }
    if (due_time !== undefined) { fields.push(`due_time = $${i++}`); vals.push(String(due_time)); }
    if (priority !== undefined && ['high','normal','low'].includes(priority)) { fields.push(`priority = $${i++}`); vals.push(priority); }
    if (is_completed !== undefined) { fields.push(`is_completed = $${i++}`); vals.push(is_completed ? 1 : 0); }
    if (is_archived !== undefined) { fields.push(`is_archived = $${i++}`); vals.push(is_archived ? 1 : 0); }
    if (sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(sort_order)); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    vals.push(req.params.id);
    await db.execute(`UPDATE checklists SET ${fields.join(', ')} WHERE id = $${i}`, vals);
    const row = await db.queryOne('SELECT * FROM checklists WHERE id = $1', [req.params.id]);
    res.json(row);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/checklists/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const cl = await db.queryOne('SELECT id FROM checklists WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!cl) return res.status(404).json({ error: 'Not found' });
    await db.execute('DELETE FROM checklists WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Checklist Items ───────────────────────────────────────────────────────────

app.get('/api/checklists/:id/items', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const cl = await db.queryOne('SELECT id FROM checklists WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!cl) return res.status(404).json({ error: 'Checklist not found' });
    const items = await db.queryAll('SELECT * FROM checklist_items WHERE checklist_id = $1 ORDER BY sort_order, created_at', [req.params.id]);
    res.json({ items });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/checklists/:id/items', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const cl = await db.queryOne('SELECT id FROM checklists WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!cl) return res.status(404).json({ error: 'Checklist not found' });
    const { title, notes = '', due_date = '', due_time = '', priority = 'normal' } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    const validPriority = ['high', 'normal', 'low'].includes(priority) ? priority : 'normal';
    const maxRow = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM checklist_items WHERE checklist_id = $1', [req.params.id]);
    const sortOrder = (Number(maxRow?.m) || 0) + 1;
    const id = uuidv4();
    await db.execute(
      'INSERT INTO checklist_items (id, checklist_id, user_id, title, notes, due_date, due_time, priority, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, req.params.id, uid, String(title).trim(), String(notes), String(due_date), String(due_time), validPriority, sortOrder]
    );
    const row = await db.queryOne('SELECT * FROM checklist_items WHERE id = $1', [id]);
    res.status(201).json(row);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.put('/api/checklists/:id/items/:itemId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const item = await db.queryOne('SELECT * FROM checklist_items WHERE id = $1 AND checklist_id = $2 AND user_id = $3', [req.params.itemId, req.params.id, uid]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    const { title, notes, due_date, due_time, priority, is_checked, sort_order } = req.body || {};
    const fields = [];
    const vals = [];
    let i = 1;
    if (title !== undefined) { fields.push(`title = $${i++}`); vals.push(String(title).trim()); }
    if (notes !== undefined) { fields.push(`notes = $${i++}`); vals.push(String(notes)); }
    if (due_date !== undefined) { fields.push(`due_date = $${i++}`); vals.push(String(due_date)); }
    if (due_time !== undefined) { fields.push(`due_time = $${i++}`); vals.push(String(due_time)); }
    if (priority !== undefined && ['high','normal','low'].includes(priority)) { fields.push(`priority = $${i++}`); vals.push(priority); }
    if (is_checked !== undefined) {
      fields.push(`is_checked = $${i++}`); vals.push(is_checked ? 1 : 0);
      fields.push(`completed_at = $${i++}`); vals.push(is_checked ? new Date().toISOString() : null);
    }
    if (sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(sort_order)); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    vals.push(req.params.itemId);
    await db.execute(`UPDATE checklist_items SET ${fields.join(', ')} WHERE id = $${i}`, vals);
    const row = await db.queryOne('SELECT * FROM checklist_items WHERE id = $1', [req.params.itemId]);
    res.json(row);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

app.delete('/api/checklists/:id/items/:itemId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const item = await db.queryOne('SELECT id FROM checklist_items WHERE id = $1 AND checklist_id = $2 AND user_id = $3', [req.params.itemId, req.params.id, uid]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    await db.execute('DELETE FROM checklist_items WHERE id = $1', [req.params.itemId]);
    res.json({ success: true });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Study Feature Routes ─────────────────────────────────────────────────────

// ── Study Subjects ──
app.get('/api/study/subjects', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const rows = await db.queryAll(
      'SELECT * FROM study_subjects WHERE user_id = $1 ORDER BY sort_order, created_at',
      [uid]
    );
    // Compute actual total study minutes from sessions
    const minutesMap = {};
    if (rows.length > 0) {
      const ids = rows.map(r => r.id);
      const mins = await db.queryAll(
        'SELECT subject_id, SUM(duration_minutes)::int AS total FROM study_sessions WHERE user_id = $1 AND subject_id = ANY($2::uuid[]) GROUP BY subject_id',
        [uid, ids]
      );
      for (const m of mins) minutesMap[m.subject_id] = m.total;
    }
    res.json({ subjects: rows.map(r => ({ ...studySubjectRow(r), totalStudyMinutes: minutesMap[r.id] || Number(r.total_study_minutes) })) });
  } catch (err) {
    console.error('GET /api/study/subjects error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/subjects', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { name, description, icon, color, target_date, notes } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    if (String(name).trim().length > 200) return res.status(400).json({ error: 'name too long (max 200)' });
    const id = uuidv4();
    const maxOrder = await db.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM study_subjects WHERE user_id = $1', [uid]);
    await db.execute(
      'INSERT INTO study_subjects (id, user_id, name, description, icon, color, target_date, notes, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, uid, String(name).trim(), description || null, icon || '📚', color || '#5856d6', target_date || null, notes || null, maxOrder.next]
    );
    const sub = await db.queryOne('SELECT * FROM study_subjects WHERE id = $1', [id]);
    res.json(studySubjectRow(sub));
  } catch (err) {
    console.error('POST /api/study/subjects error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/study/subjects/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const sub = await db.queryOne('SELECT * FROM study_subjects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!sub) return res.status(404).json({ error: 'Subject not found' });
    const nodes = await db.queryAll('SELECT * FROM study_roadmap_nodes WHERE subject_id = $1 ORDER BY sort_order, created_at', [req.params.id]);
    const minRow = await db.queryOne('SELECT COALESCE(SUM(duration_minutes),0)::int AS total FROM study_sessions WHERE user_id = $1 AND subject_id = $2', [uid, req.params.id]);
    res.json({ ...studySubjectRow(sub), totalStudyMinutes: minRow?.total || 0, nodes: nodes.map(studyNodeRow) });
  } catch (err) {
    console.error('GET /api/study/subjects/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/study/subjects/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const sub = await db.queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!sub) return res.status(404).json({ error: 'Subject not found' });
    const allowed = ['name', 'description', 'icon', 'color', 'status', 'target_date', 'notes', 'sort_order'];
    const fields = [];
    const params = [];
    let idx = 1;
    for (const k of allowed) {
      if (req.body[k] !== undefined) {
        fields.push(`${k} = $${idx++}`);
        params.push(req.body[k]);
      }
    }
    if (req.body.progress_percent !== undefined) {
      const pct = Math.max(0, Math.min(100, parseInt(req.body.progress_percent, 10) || 0));
      fields.push(`progress_percent = $${idx++}`);
      params.push(pct);
    }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    params.push(req.params.id);
    await db.execute(`UPDATE study_subjects SET ${fields.join(', ')} WHERE id = $${idx}`, params);
    const updated = await db.queryOne('SELECT * FROM study_subjects WHERE id = $1', [req.params.id]);
    res.json(studySubjectRow(updated));
  } catch (err) {
    console.error('PUT /api/study/subjects/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/subjects/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const sub = await db.queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!sub) return res.status(404).json({ error: 'Subject not found' });
    await db.execute('DELETE FROM study_subjects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/subjects/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Roadmap Nodes ──
app.get('/api/study/subjects/:id/nodes', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const sub = await db.queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!sub) return res.status(404).json({ error: 'Subject not found' });
    const nodes = await db.queryAll('SELECT * FROM study_roadmap_nodes WHERE subject_id = $1 ORDER BY sort_order, created_at', [req.params.id]);
    res.json({ nodes: nodes.map(studyNodeRow) });
  } catch (err) {
    console.error('GET /api/study/subjects/:id/nodes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/subjects/:id/nodes', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const sub = await db.queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!sub) return res.status(404).json({ error: 'Subject not found' });
    const { title, description, estimated_hours, resources } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    const maxOrder = await db.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM study_roadmap_nodes WHERE subject_id = $1', [req.params.id]);
    const id = uuidv4();
    const res_json = Array.isArray(resources) ? JSON.stringify(resources) : '[]';
    await db.execute(
      'INSERT INTO study_roadmap_nodes (id, subject_id, user_id, title, description, estimated_hours, resources, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, req.params.id, uid, String(title).trim(), description || null, estimated_hours || null, res_json, maxOrder.next]
    );
    const node = await db.queryOne('SELECT * FROM study_roadmap_nodes WHERE id = $1', [id]);
    res.json(studyNodeRow(node));
  } catch (err) {
    console.error('POST /api/study/subjects/:id/nodes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/study/nodes/:nodeId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const node = await db.queryOne('SELECT id, subject_id FROM study_roadmap_nodes WHERE id = $1 AND user_id = $2', [req.params.nodeId, uid]);
    if (!node) return res.status(404).json({ error: 'Node not found' });
    const fields = [];
    const params = [];
    let idx = 1;
    const allowed = ['title', 'description', 'status', 'sort_order'];
    for (const k of allowed) {
      if (req.body[k] !== undefined) {
        fields.push(`${k} = $${idx++}`);
        params.push(req.body[k]);
      }
    }
    if (req.body.estimated_hours !== undefined) {
      fields.push(`estimated_hours = $${idx++}`);
      params.push(req.body.estimated_hours === '' ? null : req.body.estimated_hours);
    }
    if (req.body.resources !== undefined) {
      fields.push(`resources = $${idx++}`);
      params.push(JSON.stringify(req.body.resources));
    }
    if (req.body.status === 'completed') {
      fields.push(`completed_at = $${idx++}`);
      params.push(new Date().toISOString());
    } else if (req.body.status && req.body.status !== 'completed') {
      fields.push(`completed_at = $${idx++}`);
      params.push(null);
    }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    params.push(req.params.nodeId);
    await db.execute(`UPDATE study_roadmap_nodes SET ${fields.join(', ')} WHERE id = $${idx}`, params);

    // Auto-recalculate subject progress
    const allNodes = await db.queryAll('SELECT status FROM study_roadmap_nodes WHERE subject_id = $1', [node.subject_id]);
    if (allNodes.length > 0) {
      const completed = allNodes.filter(n => n.status === 'completed').length;
      const pct = Math.round((completed / allNodes.length) * 100);
      await db.execute('UPDATE study_subjects SET progress_percent = $1, updated_at = NOW() WHERE id = $2', [pct, node.subject_id]);
    }

    const updated = await db.queryOne('SELECT * FROM study_roadmap_nodes WHERE id = $1', [req.params.nodeId]);
    res.json(studyNodeRow(updated));
  } catch (err) {
    console.error('PUT /api/study/nodes/:nodeId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/nodes/:nodeId', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const node = await db.queryOne('SELECT id FROM study_roadmap_nodes WHERE id = $1 AND user_id = $2', [req.params.nodeId, uid]);
    if (!node) return res.status(404).json({ error: 'Node not found' });
    await db.execute('DELETE FROM study_roadmap_nodes WHERE id = $1', [req.params.nodeId]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/nodes/:nodeId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Study Sessions ──
app.get('/api/study/sessions', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const { subject_id, limit = 50, offset = 0 } = req.query;
    let sql = 'SELECT ss.*, su.name AS subject_name FROM study_sessions ss LEFT JOIN study_subjects su ON ss.subject_id = su.id WHERE ss.user_id = $1';
    const params = [uid];
    let idx = 2;
    if (subject_id) { sql += ` AND ss.subject_id = $${idx++}`; params.push(subject_id); }
    sql += ` ORDER BY ss.session_date DESC, ss.created_at DESC LIMIT $${idx++} OFFSET $${idx}`;
    params.push(Math.min(200, parseInt(limit, 10) || 50), parseInt(offset, 10) || 0);
    const rows = await db.queryAll(sql, params);
    res.json({ sessions: rows.map(r => ({
      id: r.id, subjectId: r.subject_id, subjectName: r.subject_name,
      durationMinutes: Number(r.duration_minutes), notes: r.notes,
      sessionDate: r.session_date, startedAt: r.started_at, endedAt: r.ended_at,
      createdAt: r.created_at,
    })) });
  } catch (err) {
    console.error('GET /api/study/sessions error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/sessions', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { subject_id, duration_minutes, notes, session_date, started_at, ended_at } = req.body || {};
    if (!subject_id) return res.status(400).json({ error: 'subject_id is required' });
    const sub = await db.queryOne('SELECT id FROM study_subjects WHERE id = $1 AND user_id = $2', [subject_id, uid]);
    if (!sub) return res.status(404).json({ error: 'Subject not found' });
    const dur = Math.max(1, parseInt(duration_minutes, 10) || 0);
    const date = session_date || new Date().toISOString().split('T')[0];
    const id = uuidv4();
    await db.execute(
      'INSERT INTO study_sessions (id, user_id, subject_id, duration_minutes, notes, session_date, started_at, ended_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, uid, subject_id, dur, notes || null, date, started_at || null, ended_at || null]
    );
    await db.execute(
      'UPDATE study_subjects SET total_study_minutes = total_study_minutes + $1, updated_at = NOW() WHERE id = $2',
      [dur, subject_id]
    );
    const session = await db.queryOne('SELECT * FROM study_sessions WHERE id = $1', [id]);
    res.json({ id: session.id, subjectId: session.subject_id, durationMinutes: dur, sessionDate: session.session_date, createdAt: session.created_at });
  } catch (err) {
    console.error('POST /api/study/sessions error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/sessions/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const session = await db.queryOne('SELECT * FROM study_sessions WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    await db.execute('DELETE FROM study_sessions WHERE id = $1', [req.params.id]);
    // Deduct from subject total
    if (session.subject_id && session.duration_minutes) {
      await db.execute(
        'UPDATE study_subjects SET total_study_minutes = GREATEST(0, total_study_minutes - $1), updated_at = NOW() WHERE id = $2',
        [session.duration_minutes, session.subject_id]
      );
    }
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/sessions/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Quiz Sets ──
app.get('/api/study/quizzes', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const { subject_id } = req.query;
    let sql = 'SELECT * FROM quiz_sets WHERE user_id = $1';
    const params = [uid];
    if (subject_id) { sql += ' AND subject_id = $2'; params.push(subject_id); }
    sql += ' ORDER BY created_at DESC';
    const rows = await db.queryAll(sql, params);
    res.json({ quizzes: rows.map(studyQuizSetRow) });
  } catch (err) {
    console.error('GET /api/study/quizzes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/quizzes', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, description, subject_id, source_type = 'manual' } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    const id = uuidv4();
    await db.execute(
      'INSERT INTO quiz_sets (id, user_id, subject_id, title, description, source_type) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, uid, subject_id || null, String(title).trim(), description || null, source_type]
    );
    const quiz = await db.queryOne('SELECT * FROM quiz_sets WHERE id = $1', [id]);
    res.json(studyQuizSetRow(quiz));
  } catch (err) {
    console.error('POST /api/study/quizzes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/quizzes/generate', requireAuth, aiLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, source_text, subject_id, num_questions = 10, difficulty = 'mixed' } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    if (!source_text || !String(source_text).trim()) return res.status(400).json({ error: 'source_text is required' });
    const cfg = await getAiConfig();
    const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'AI not configured. Set OPENAI_API_KEY.' });
    const rt = pickRuntimeConfig(cfg, {});
    const result = await generateQuizWithAI({
      title: String(title).trim(),
      sourceText: String(source_text),
      numQuestions: Math.min(20, Math.max(5, parseInt(num_questions, 10) || 10)),
      difficulty,
      subjectId: subject_id || null,
      userId: uid,
      apiKey,
      model: rt.model,
    });
    res.json(result);
  } catch (err) {
    console.error('POST /api/study/quizzes/generate error:', err);
    res.status(500).json({ error: err.message || 'Failed to generate quiz' });
  }
});

app.get('/api/study/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const quiz = await db.queryOne('SELECT * FROM quiz_sets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const questions = await db.queryAll('SELECT * FROM quiz_questions WHERE quiz_set_id = $1 ORDER BY sort_order', [req.params.id]);
    const attempts = await db.queryAll('SELECT id, score, total, time_seconds, completed_at FROM quiz_attempts WHERE quiz_set_id = $1 ORDER BY completed_at DESC LIMIT 10', [req.params.id]);
    res.json({ ...studyQuizSetRow(quiz), questions: questions.map(studyQuestionRow), attempts });
  } catch (err) {
    console.error('GET /api/study/quizzes/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/quizzes/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const quiz = await db.queryOne('SELECT id FROM quiz_sets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    await db.execute('DELETE FROM quiz_sets WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/quizzes/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Quiz questions CRUD
app.post('/api/study/quizzes/:id/questions', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const quiz = await db.queryOne('SELECT id FROM quiz_sets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const { question, options, explanation, difficulty = 'medium' } = req.body || {};
    if (!question || !String(question).trim()) return res.status(400).json({ error: 'question is required' });
    if (!Array.isArray(options) || options.length < 2) return res.status(400).json({ error: 'At least 2 options required' });
    const maxOrder = await db.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM quiz_questions WHERE quiz_set_id = $1', [req.params.id]);
    const id = uuidv4();
    await db.execute(
      'INSERT INTO quiz_questions (id, quiz_set_id, user_id, question, options, explanation, difficulty, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, req.params.id, uid, String(question).trim(), JSON.stringify(options), explanation || null, difficulty, maxOrder.next]
    );
    // Update question_count
    await db.execute('UPDATE quiz_sets SET question_count = (SELECT COUNT(*) FROM quiz_questions WHERE quiz_set_id = $1), updated_at = NOW() WHERE id = $1', [req.params.id]);
    const q = await db.queryOne('SELECT * FROM quiz_questions WHERE id = $1', [id]);
    res.json(studyQuestionRow(q));
  } catch (err) {
    console.error('POST /api/study/quizzes/:id/questions error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/study/questions/:qid', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const q = await db.queryOne('SELECT id FROM quiz_questions WHERE id = $1 AND user_id = $2', [req.params.qid, uid]);
    if (!q) return res.status(404).json({ error: 'Question not found' });
    const fields = [];
    const params = [];
    let idx = 1;
    if (req.body.question !== undefined) { fields.push(`question = $${idx++}`); params.push(String(req.body.question).trim()); }
    if (req.body.options !== undefined) { fields.push(`options = $${idx++}`); params.push(JSON.stringify(req.body.options)); }
    if (req.body.explanation !== undefined) { fields.push(`explanation = $${idx++}`); params.push(req.body.explanation); }
    if (req.body.difficulty !== undefined) { fields.push(`difficulty = $${idx++}`); params.push(req.body.difficulty); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(req.params.qid);
    await db.execute(`UPDATE quiz_questions SET ${fields.join(', ')} WHERE id = $${idx}`, params);
    const updated = await db.queryOne('SELECT * FROM quiz_questions WHERE id = $1', [req.params.qid]);
    res.json(studyQuestionRow(updated));
  } catch (err) {
    console.error('PUT /api/study/questions/:qid error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/questions/:qid', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const q = await db.queryOne('SELECT id, quiz_set_id FROM quiz_questions WHERE id = $1 AND user_id = $2', [req.params.qid, uid]);
    if (!q) return res.status(404).json({ error: 'Question not found' });
    await db.execute('DELETE FROM quiz_questions WHERE id = $1', [req.params.qid]);
    await db.execute('UPDATE quiz_sets SET question_count = (SELECT COUNT(*) FROM quiz_questions WHERE quiz_set_id = $1), updated_at = NOW() WHERE id = $1', [q.quiz_set_id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/questions/:qid error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Quiz attempts
app.post('/api/study/quizzes/:id/attempts', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const quiz = await db.queryOne('SELECT id FROM quiz_sets WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const { score, total, time_seconds, answers } = req.body || {};
    const id = uuidv4();
    await db.execute(
      'INSERT INTO quiz_attempts (id, quiz_set_id, user_id, score, total, time_seconds, answers) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, req.params.id, uid, parseInt(score, 10) || 0, parseInt(total, 10) || 0, parseInt(time_seconds, 10) || 0, JSON.stringify(answers || [])]
    );
    // Update best score
    const scorePct = total > 0 ? Math.round((score / total) * 100 * 100) / 100 : 0;
    await db.execute(
      'UPDATE quiz_sets SET last_attempt_at = NOW(), best_score_pct = GREATEST(COALESCE(best_score_pct, 0), $1), updated_at = NOW() WHERE id = $2',
      [scorePct, req.params.id]
    );
    res.json({ id, score, total, scorePct });
  } catch (err) {
    console.error('POST /api/study/quizzes/:id/attempts error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Flashcard Decks ──
app.get('/api/study/flashcards', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const { subject_id } = req.query;
    let sql = 'SELECT fd.*, (SELECT COUNT(*)::int FROM flashcards f WHERE f.deck_id = fd.id) AS card_count, (SELECT COUNT(*)::int FROM flashcards f WHERE f.deck_id = fd.id AND f.next_review_at <= NOW()) AS due_count FROM flashcard_decks fd WHERE fd.user_id = $1';
    const params = [uid];
    if (subject_id) { sql += ' AND fd.subject_id = $2'; params.push(subject_id); }
    sql += ' ORDER BY fd.created_at DESC';
    const rows = await db.queryAll(sql, params);
    res.json({ decks: rows.map(r => ({ ...studyDeckRow(r), cardCount: Number(r.card_count), dueCount: Number(r.due_count) })) });
  } catch (err) {
    console.error('GET /api/study/flashcards error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/flashcards/decks', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, description, subject_id, source_type = 'manual' } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    const id = uuidv4();
    await db.execute(
      'INSERT INTO flashcard_decks (id, user_id, subject_id, title, description, source_type) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, uid, subject_id || null, String(title).trim(), description || null, source_type]
    );
    const deck = await db.queryOne('SELECT * FROM flashcard_decks WHERE id = $1', [id]);
    res.json(studyDeckRow(deck));
  } catch (err) {
    console.error('POST /api/study/flashcards/decks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/flashcards/generate', requireAuth, aiLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, source_text, subject_id, num_cards = 15 } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    if (!source_text || !String(source_text).trim()) return res.status(400).json({ error: 'source_text is required' });
    const cfg = await getAiConfig();
    const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'AI not configured. Set OPENAI_API_KEY.' });
    const rt = pickRuntimeConfig(cfg, {});
    const result = await generateFlashcardsWithAI({
      title: String(title).trim(),
      sourceText: String(source_text),
      numCards: Math.min(30, Math.max(5, parseInt(num_cards, 10) || 15)),
      subjectId: subject_id || null,
      userId: uid,
      apiKey,
      model: rt.model,
    });
    res.json(result);
  } catch (err) {
    console.error('POST /api/study/flashcards/generate error:', err);
    res.status(500).json({ error: err.message || 'Failed to generate flashcards' });
  }
});

app.get('/api/study/flashcards/decks/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const deck = await db.queryOne('SELECT * FROM flashcard_decks WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!deck) return res.status(404).json({ error: 'Deck not found' });
    const cards = await db.queryAll('SELECT * FROM flashcards WHERE deck_id = $1 ORDER BY sort_order, created_at', [req.params.id]);
    res.json({ ...studyDeckRow(deck), cards: cards.map(studyCardRow) });
  } catch (err) {
    console.error('GET /api/study/flashcards/decks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/study/flashcards/decks/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const deck = await db.queryOne('SELECT id FROM flashcard_decks WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!deck) return res.status(404).json({ error: 'Deck not found' });
    const fields = [];
    const params = [];
    let idx = 1;
    const allowed = ['title', 'description', 'subject_id'];
    for (const k of allowed) {
      if (req.body[k] !== undefined) { fields.push(`${k} = $${idx++}`); params.push(req.body[k]); }
    }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    params.push(req.params.id);
    await db.execute(`UPDATE flashcard_decks SET ${fields.join(', ')} WHERE id = $${idx}`, params);
    const updated = await db.queryOne('SELECT * FROM flashcard_decks WHERE id = $1', [req.params.id]);
    res.json(studyDeckRow(updated));
  } catch (err) {
    console.error('PUT /api/study/flashcards/decks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/flashcards/decks/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const deck = await db.queryOne('SELECT id FROM flashcard_decks WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!deck) return res.status(404).json({ error: 'Deck not found' });
    await db.execute('DELETE FROM flashcard_decks WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/flashcards/decks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Individual cards
app.post('/api/study/flashcards/decks/:id/cards', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const deck = await db.queryOne('SELECT id FROM flashcard_decks WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!deck) return res.status(404).json({ error: 'Deck not found' });
    const { front, back, hint, difficulty = 'medium', tags } = req.body || {};
    if (!front || !String(front).trim()) return res.status(400).json({ error: 'front is required' });
    if (!back || !String(back).trim()) return res.status(400).json({ error: 'back is required' });
    const maxOrder = await db.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM flashcards WHERE deck_id = $1', [req.params.id]);
    const id = uuidv4();
    await db.execute(
      'INSERT INTO flashcards (id, deck_id, user_id, front, back, hint, difficulty, tags, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, req.params.id, uid, String(front).trim(), String(back).trim(), hint || null, difficulty, Array.isArray(tags) ? tags : [], maxOrder.next]
    );
    await db.execute('UPDATE flashcard_decks SET card_count = (SELECT COUNT(*) FROM flashcards WHERE deck_id = $1), updated_at = NOW() WHERE id = $1', [req.params.id]);
    const card = await db.queryOne('SELECT * FROM flashcards WHERE id = $1', [id]);
    res.json(studyCardRow(card));
  } catch (err) {
    console.error('POST /api/study/flashcards/decks/:id/cards error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/study/flashcards/cards/:cid', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const card = await db.queryOne('SELECT id FROM flashcards WHERE id = $1 AND user_id = $2', [req.params.cid, uid]);
    if (!card) return res.status(404).json({ error: 'Card not found' });
    const fields = [];
    const params = [];
    let idx = 1;
    const allowed = ['front', 'back', 'hint', 'difficulty'];
    for (const k of allowed) {
      if (req.body[k] !== undefined) { fields.push(`${k} = $${idx++}`); params.push(req.body[k]); }
    }
    if (req.body.tags !== undefined) { fields.push(`tags = $${idx++}`); params.push(Array.isArray(req.body.tags) ? req.body.tags : []); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    fields.push(`updated_at = NOW()`);
    params.push(req.params.cid);
    await db.execute(`UPDATE flashcards SET ${fields.join(', ')} WHERE id = $${idx}`, params);
    const updated = await db.queryOne('SELECT * FROM flashcards WHERE id = $1', [req.params.cid]);
    res.json(studyCardRow(updated));
  } catch (err) {
    console.error('PUT /api/study/flashcards/cards/:cid error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/study/flashcards/cards/:cid', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const card = await db.queryOne('SELECT id, deck_id FROM flashcards WHERE id = $1 AND user_id = $2', [req.params.cid, uid]);
    if (!card) return res.status(404).json({ error: 'Card not found' });
    await db.execute('DELETE FROM flashcards WHERE id = $1', [req.params.cid]);
    await db.execute('UPDATE flashcard_decks SET card_count = (SELECT COUNT(*) FROM flashcards WHERE deck_id = $1), updated_at = NOW() WHERE id = $1', [card.deck_id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/flashcards/cards/:cid error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// SM-2 review endpoint
app.post('/api/study/flashcards/cards/:cid/review', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const card = await db.queryOne('SELECT * FROM flashcards WHERE id = $1 AND user_id = $2', [req.params.cid, uid]);
    if (!card) return res.status(404).json({ error: 'Card not found' });
    const rating = parseInt(req.body.rating, 10); // 0=Again, 1=Hard, 2=Good, 3=Easy
    if (isNaN(rating) || rating < 0 || rating > 3) return res.status(400).json({ error: 'rating must be 0-3' });
    const updates = studySm2Update(card, rating);
    await db.execute(
      'UPDATE flashcards SET interval_days=$1, easiness_factor=$2, repetitions=$3, next_review_at=$4, last_reviewed_at=$5, updated_at=NOW() WHERE id=$6',
      [updates.interval_days, updates.easiness_factor, updates.repetitions, updates.next_review_at, updates.last_reviewed_at, req.params.cid]
    );
    const updated = await db.queryOne('SELECT * FROM flashcards WHERE id = $1', [req.params.cid]);
    res.json(studyCardRow(updated));
  } catch (err) {
    console.error('POST /api/study/flashcards/cards/:cid/review error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Due cards for review
app.get('/api/study/flashcards/due', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const { deck_id, limit = 20 } = req.query;
    let sql = 'SELECT * FROM flashcards WHERE user_id = $1 AND next_review_at <= NOW()';
    const params = [uid];
    let idx = 2;
    if (deck_id) { sql += ` AND deck_id = $${idx++}`; params.push(deck_id); }
    sql += ` ORDER BY next_review_at LIMIT $${idx}`;
    params.push(Math.min(100, parseInt(limit, 10) || 20));
    const rows = await db.queryAll(sql, params);
    res.json({ cards: rows.map(studyCardRow), count: rows.length });
  } catch (err) {
    console.error('GET /api/study/flashcards/due error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Research Sessions ──
app.get('/api/study/research', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const rows = await db.queryAll(
      'SELECT id, subject_id, title, created_at, updated_at FROM study_research_sessions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50',
      [uid]
    );
    res.json({ sessions: rows.map(r => ({ id: r.id, subjectId: r.subject_id, title: r.title, messages: [], createdAt: r.created_at, updatedAt: r.updated_at })) });
  } catch (err) {
    console.error('GET /api/study/research error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/research', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title = 'Research Session', subject_id } = req.body || {};
    const id = uuidv4();
    await db.execute(
      'INSERT INTO study_research_sessions (id, user_id, subject_id, title) VALUES ($1,$2,$3,$4)',
      [id, uid, subject_id || null, String(title).slice(0, 200)]
    );
    const session = await db.queryOne('SELECT * FROM study_research_sessions WHERE id = $1', [id]);
    res.json({ id: session.id, title: session.title, subjectId: session.subject_id, messages: [], createdAt: session.created_at, updatedAt: session.updated_at });
  } catch (err) {
    console.error('POST /api/study/research error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/study/research/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const session = await db.queryOne('SELECT * FROM study_research_sessions WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!session) return res.status(404).json({ error: 'Research session not found' });
    const messages = Array.isArray(session.messages) ? session.messages : (typeof session.messages === 'string' ? JSON.parse(session.messages || '[]') : []);
    res.json({ id: session.id, title: session.title, subjectId: session.subject_id, messages, createdAt: session.created_at, updatedAt: session.updated_at });
  } catch (err) {
    console.error('GET /api/study/research/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/study/research/:id/chat', requireAuth, aiLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const session = await db.queryOne('SELECT * FROM study_research_sessions WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!session) return res.status(404).json({ error: 'Research session not found' });
    const { message } = req.body || {};
    if (!message || !String(message).trim()) return res.status(400).json({ error: 'message is required' });

    const cfg = await getAiConfig();
    const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'AI not configured. Set OPENAI_API_KEY.' });
    const rt = pickRuntimeConfig(cfg, {});

    const existingMessages = Array.isArray(session.messages) ? session.messages : (typeof session.messages === 'string' ? JSON.parse(session.messages || '[]') : []);
    const newUserMsg = { role: 'user', content: String(message).trim(), created_at: new Date().toISOString() };
    const history = [...existingMessages, newUserMsg];

    // Build messages for OpenAI (last 20 for context)
    const recentHistory = history.slice(-20);
    const openaiMessages = [
      {
        role: 'system',
        content: `You are an expert Research and Study Agent. Your job is to help users deeply understand topics through:
1. Clear, structured explanations with examples
2. Breaking down complex concepts into digestible parts
3. Suggesting learning paths and resources
4. Answering questions at the appropriate depth level
5. Creating summaries, mind-map structures, and key takeaways
6. Connecting concepts to real-world applications
7. Identifying knowledge gaps and suggesting next steps

Always provide well-structured, educational responses using markdown formatting.
Use headers, bullet points, code blocks (when relevant), and emphasis to improve readability.
If asked to research a topic, provide: overview, key concepts, practical applications, learning resources, and common misconceptions.
ALWAYS reply in the same language the user uses (Vietnamese or English).`,
      },
      ...recentHistory.map(m => ({ role: m.role, content: m.content })),
    ];

    const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: rt.model || 'gpt-5.4-mini',
        messages: openaiMessages,
        temperature: 0.4,
        max_tokens: 4000,
      }),
      signal: AbortSignal.timeout(60000),
    });

    if (!aiRes.ok) {
      const errText = await aiRes.text().catch(() => '');
      return res.status(502).json({ error: `AI request failed: ${aiRes.status} ${errText.slice(0, 200)}` });
    }

    const aiData = await aiRes.json();
    const aiContent = aiData.choices?.[0]?.message?.content || '';
    const assistantMsg = { role: 'assistant', content: aiContent, created_at: new Date().toISOString() };
    const updatedHistory = [...history, assistantMsg];

    // Persist messages
    await db.execute(
      'UPDATE study_research_sessions SET messages = $1, updated_at = NOW() WHERE id = $2',
      [JSON.stringify(updatedHistory), req.params.id]
    );

    res.json({ message: assistantMsg, model: rt.model });
  } catch (err) {
    console.error('POST /api/study/research/:id/chat error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.delete('/api/study/research/:id', requireAuth, writeLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const session = await db.queryOne('SELECT id FROM study_research_sessions WHERE id = $1 AND user_id = $2', [req.params.id, uid]);
    if (!session) return res.status(404).json({ error: 'Research session not found' });
    await db.execute('DELETE FROM study_research_sessions WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/study/research/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Study Stats ──
app.get('/api/study/stats', requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;
    const subjectCount = await db.queryOne('SELECT COUNT(*)::int AS n FROM study_subjects WHERE user_id = $1', [uid]);
    const sessionStats = await db.queryOne(
      'SELECT COUNT(*)::int AS sessions, COALESCE(SUM(duration_minutes),0)::int AS total_minutes FROM study_sessions WHERE user_id = $1',
      [uid]
    );
    const quizCount = await db.queryOne('SELECT COUNT(*)::int AS n FROM quiz_sets WHERE user_id = $1', [uid]);
    const cardCount = await db.queryOne('SELECT COUNT(*)::int AS n FROM flashcards WHERE user_id = $1', [uid]);
    const dueCards = await db.queryOne('SELECT COUNT(*)::int AS n FROM flashcards WHERE user_id = $1 AND next_review_at <= NOW()', [uid]);
    const recentSessions = await db.queryAll(
      'SELECT session_date::text, SUM(duration_minutes)::int AS minutes FROM study_sessions WHERE user_id = $1 AND session_date >= CURRENT_DATE - INTERVAL \'30 days\' GROUP BY session_date ORDER BY session_date',
      [uid]
    );
    const streakData = await db.queryAll(
      'SELECT DISTINCT session_date::text FROM study_sessions WHERE user_id = $1 AND session_date >= CURRENT_DATE - INTERVAL \'60 days\' ORDER BY session_date DESC',
      [uid]
    );
    // Calculate streak
    let streak = 0;
    const today = new Date();
    for (let i = 0; i < streakData.length; i++) {
      const d = new Date(streakData[i].session_date);
      const expected = new Date(today);
      expected.setDate(expected.getDate() - i);
      if (d.toISOString().split('T')[0] === expected.toISOString().split('T')[0]) streak++;
      else break;
    }
    res.json({
      subjects: subjectCount?.n || 0,
      totalSessions: sessionStats?.sessions || 0,
      totalMinutes: sessionStats?.total_minutes || 0,
      quizSets: quizCount?.n || 0,
      flashcards: cardCount?.n || 0,
      dueFlashcards: dueCards?.n || 0,
      recentActivity: recentSessions,
      currentStreak: streak,
    });
  } catch (err) {
    console.error('GET /api/study/stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

async function main() {
  const cluster = require('cluster');
  // Only init schema on first worker or non-clustered to avoid migration races
  if (!cluster.isWorker || cluster.worker.id === 1) {
    await db.initSchema();
    logPoolConfigOnce();
  } else {
    // Other workers wait briefly for schema init to complete
    await new Promise(r => setTimeout(r, 2000));
  }
  // Only run schedulers on worker #1 to avoid duplicate notifications/backups
  if (!cluster.isWorker || cluster.worker.id === 1) {
    startReminderScheduler();
    startAutoBackup();
    startTelegramConnectorWorkers();
  }
  const http = require('http');
  const server = http.createServer(app);
  _serverRef = server;
  attachWebSocket(server);
  server.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  console.error('[FATAL] Failed to start server:', err);
  process.exit(1);
});
