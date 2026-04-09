require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const nodemailer = require('nodemailer');
const db = require('./database');
const { v4: uuidv4 } = require('uuid');
const { runAiChat, runAiChatStream, getAiConfig, setAiConfig, getTools, buildSystemPrompt } = require('./ai-agent');
const { parseTaskRow, normalizeRemindersForStore } = require('./task-parse');
const { attachNotificationRoutes, startReminderScheduler } = require('./notification-scheduler');
const { normalizeShareScope } = require('./share-scope');
const { startAutoBackup, runBackup } = require('./backup-scheduler');
const { authRouter, requireAuth, requireAdmin } = require('./auth');

// Warn prominently if JWT_SECRET is missing (publicly-known fallback is insecure)
if (!process.env.JWT_SECRET && !process.env.AUTH_TOKEN) {
  console.warn(
    '[SECURITY WARNING] Neither JWT_SECRET nor AUTH_TOKEN env var is set.\n' +
    '  Tokens are signed with the default fallback secret — anyone who reads the source can forge tokens.\n' +
    '  Set JWT_SECRET to a random 32+ character string in your .env / docker-compose.'
  );
}

const app = express();
const PORT = 4000;

function safeJsonParse(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    // Allow server-to-server requests and same-origin requests without an Origin header.
    if (!origin) return callback(null, true);
    if (allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true, // Required so browsers include / accept the httpOnly auth cookie
};

app.use(cors(corsOptions));
app.options('/{*path}', cors(corsOptions));
app.use(express.json({ limit: '10mb' }));

// ── Rate limiting ──
const generalLimiter = rateLimit({
  windowMs: 60 * 1000,      // 1 minute
  max: 300,                  // 300 req/min per IP for general API
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
  skip: (req) => req.path === '/api/health', // health check always allowed
});
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,                   // 60 writes/min per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many write requests, please slow down.' },
});
app.use('/api', generalLimiter);

// Prevent crash on unexpected errors — Docker will restart if process exits
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('[WARN] Unhandled promise rejection:', reason);
});

// Optional bearer token authentication
const AUTH_TOKEN = process.env.AUTH_TOKEN;
function isPublicPath(path) {
  if (path.startsWith('/public/')) return true;   // share endpoints
  if (path.startsWith('/auth/')) return true;      // login/register/logout
  if (path === '/notifications/stream') return true; // SSE — EventSource can't send headers
  if (path === '/health') return true;             // Docker health check
  return false;
}

// Always use requireAuth — it handles both JWT and AUTH_TOKEN bearer correctly (sets req.user)
app.use('/api', (req, res, next) => {
  if (isPublicPath(req.path)) return next();
  return requireAuth(req, res, next);
});
if (AUTH_TOKEN) {
  console.log('[boot] Bearer token authentication enabled (JWT + API token)');
} else {
  console.log('[boot] JWT authentication enabled');
}

// Mount auth routes (login, register, me, profile, admin)
app.use('/api/auth', authRouter);
app.use('/api', authRouter); // admin routes at /api/admin/*

// ── Health check (used by Docker HEALTHCHECK)
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

attachNotificationRoutes(app);
console.log('[boot] /api/notifications/* and reminder settings routes attached');

startAutoBackup();

// ── Storage quota helpers ──────────────────────────────────────────────────
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/**
 * Check whether adding `estimatedBytes` would exceed the user's storage quota.
 * Returns { allowed: true } for API-token users (no quota) and for users
 * where storage_limit_bytes <= 0 (unlimited).
 */
// Pre-compiled statements for hot storage accounting paths (called on every create/delete)
const stmtGetUserStorage = db.prepare(
  'SELECT storage_used_bytes, storage_limit_bytes FROM users WHERE id = ?'
);
const stmtAddStorageBytes = db.prepare(
  'UPDATE users SET storage_used_bytes = storage_used_bytes + ? WHERE id = ?'
);
const stmtFreeStorageBytes = db.prepare(
  'UPDATE users SET storage_used_bytes = MAX(0, storage_used_bytes - ?) WHERE id = ?'
);

function checkStorageQuota(userId, estimatedBytes) {
  if (userId === '__api_token__') return { allowed: true };
  const row = stmtGetUserStorage.get(userId);
  if (!row || row.storage_limit_bytes <= 0) return { allowed: true };
  const after = row.storage_used_bytes + estimatedBytes;
  if (after > row.storage_limit_bytes) {
    return { allowed: false, current: row.storage_used_bytes, limit: row.storage_limit_bytes };
  }
  return { allowed: true };
}

function addStorage(userId, bytes) {
  if (userId === '__api_token__' || !(bytes > 0)) return;
  stmtAddStorageBytes.run(bytes, userId);
}

function freeStorage(userId, bytes) {
  if (userId === '__api_token__' || !(bytes > 0)) return;
  stmtFreeStorageBytes.run(bytes, userId);
}

// ── Workspace access helpers ──────────────────────────────────────────────

/**
 * Verify that userId is a member of workspaceId. Returns the member's role string,
 * or throws an Error with a `httpStatus` property (400 or 403) if access is denied.
 */
function assertWorkspaceAccess(userId, workspaceId) {
  if (!workspaceId || typeof workspaceId !== 'string') {
    throw Object.assign(new Error('workspace_id is required'), { httpStatus: 400 });
  }
  if (userId === '__api_token__') return 'owner'; // API bearer token has full workspace access
  const member = db.prepare(
    'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?'
  ).get(workspaceId, userId);
  if (!member) {
    throw Object.assign(new Error('Workspace not found or access denied'), { httpStatus: 403 });
  }
  return member.role;
}

// ── Workspaces ──

app.get('/api/workspaces', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT w.*, wm.role, wm.joined_at,
             (SELECT COUNT(*) FROM workspace_members m2 WHERE m2.workspace_id = w.id) as member_count
      FROM workspaces w
      INNER JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
      ORDER BY w.created_at ASC
    `).all(req.user.id);
    res.json(rows);
  } catch (err) {
    console.error('GET /api/workspaces error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/workspaces', (req, res) => {
  try {
    const { name, description, color, icon } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name is required' });
    if (String(name).trim().length > 100) return res.status(400).json({ error: 'Name too long (max 100 chars)' });
    const id = uuidv4();
    const create = db.transaction(() => {
      db.prepare(
        'INSERT INTO workspaces (id, name, description, color, icon, created_by) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(id, String(name).trim(), description || '', color || '#007aff', icon || '', req.user.id);
      db.prepare(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'owner')"
      ).run(id, req.user.id);
    });
    create();
    const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id);
    res.json({ ...ws, role: 'owner', member_count: 1 });
  } catch (err) {
    console.error('POST /api/workspaces error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/workspaces/:id', (req, res) => {
  try {
    assertWorkspaceAccess(req.user.id, req.params.id);
    const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
    if (!ws) return res.status(404).json({ error: 'Workspace not found' });
    res.json(ws);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/workspaces/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/workspaces/:id', (req, res) => {
  try {
    const role = assertWorkspaceAccess(req.user.id, req.params.id);
    if (role !== 'owner' && role !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can update workspace settings' });
    }
    const { name, description, color, icon } = req.body || {};
    const updates = [];
    const params = [];
    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: 'Name cannot be empty' });
      updates.push('name = ?'); params.push(String(name).trim());
    }
    if (description !== undefined) { updates.push('description = ?'); params.push(description); }
    if (color !== undefined) { updates.push('color = ?'); params.push(color); }
    if (icon !== undefined) { updates.push('icon = ?'); params.push(icon); }
    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    updates.push("updated_at = datetime('now')");
    params.push(req.params.id);
    db.prepare(`UPDATE workspaces SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    res.json(db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/workspaces/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/workspaces/:id', (req, res) => {
  try {
    const role = assertWorkspaceAccess(req.user.id, req.params.id);
    if (role !== 'owner') return res.status(403).json({ error: 'Only the workspace owner can delete it' });
    const del = db.transaction(() => {
      db.prepare('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = ?)').run(req.params.id);
      db.prepare('DELETE FROM task_comments WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM time_entries WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM activity_log WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM tags WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM tasks WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM categories WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM docs WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM shares WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(req.params.id);
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(req.params.id);
    });
    del();
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/workspaces/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/workspaces/:id/members', (req, res) => {
  try {
    assertWorkspaceAccess(req.user.id, req.params.id);
    const members = db.prepare(`
      SELECT wm.workspace_id, wm.user_id, wm.role, wm.joined_at,
             u.name, u.email
      FROM workspace_members wm
      INNER JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = ?
      ORDER BY wm.joined_at ASC
    `).all(req.params.id);
    res.json(members);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/workspaces/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/workspaces/:id/members', (req, res) => {
  try {
    const role = assertWorkspaceAccess(req.user.id, req.params.id);
    if (role !== 'owner' && role !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can invite members' });
    }
    const { email, role: newRole = 'member' } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email is required' });
    if (!['owner', 'admin', 'member'].includes(newRole)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    const invitee = db.prepare('SELECT id FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
    if (!invitee) return res.status(404).json({ error: 'User not found with that email' });
    const existing = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(req.params.id, invitee.id);
    if (existing) return res.status(409).json({ error: 'User is already a member of this workspace' });
    db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)").run(req.params.id, invitee.id, newRole);
    res.json({ success: true, user_id: invitee.id, role: newRole });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/workspaces/:id/members error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/workspaces/:id/members/:userId', (req, res) => {
  try {
    const callerRole = assertWorkspaceAccess(req.user.id, req.params.id);
    if (callerRole !== 'owner' && callerRole !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can change member roles' });
    }
    const { role: newRole } = req.body || {};
    if (!['owner', 'admin', 'member'].includes(newRole)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    const target = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(req.params.id, req.params.userId);
    if (!target) return res.status(404).json({ error: 'Member not found' });
    if (target.role === 'owner' && callerRole !== 'owner') {
      return res.status(403).json({ error: 'Only owner can change another owner\'s role' });
    }
    db.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?').run(newRole, req.params.id, req.params.userId);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/workspaces/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/workspaces/:id/members/:userId', (req, res) => {
  try {
    const callerRole = assertWorkspaceAccess(req.user.id, req.params.id);
    const isSelf = req.params.userId === req.user.id;
    if (!isSelf && callerRole !== 'owner' && callerRole !== 'admin') {
      return res.status(403).json({ error: 'Only owner or admin can remove members' });
    }
    const target = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(req.params.id, req.params.userId);
    if (!target) return res.status(404).json({ error: 'Member not found' });
    if (target.role === 'owner' && !isSelf) {
      return res.status(403).json({ error: 'Cannot remove the workspace owner' });
    }
    db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(req.params.id, req.params.userId);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/workspaces/:id/members/:userId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Categories ──

const VALID_CAT_TYPES = new Set(['section', 'folder', 'project', 'document']);

app.get('/api/categories', (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const categories = db.prepare('SELECT * FROM categories WHERE workspace_id = ? ORDER BY sort_order').all(workspace_id);
    res.json(categories);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/categories error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/categories', writeLimiter, (req, res) => {
  try {
    const { name, type, parent_id, workspace_id } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name is required' });
    if (String(name).trim().length > 200) return res.status(400).json({ error: 'Name too long (max 200 chars)' });
    const typeVal = type || 'project';
    if (!VALID_CAT_TYPES.has(typeVal)) return res.status(400).json({ error: `Invalid type: ${typeVal}` });
    assertWorkspaceAccess(req.user.id, workspace_id);
    if (parent_id) {
      const parentExists = db.prepare('SELECT id FROM categories WHERE id = ? AND workspace_id = ?').get(parent_id, workspace_id);
      if (!parentExists) return res.status(400).json({ error: 'Parent category not found' });
    }
    const id = uuidv4();
    const insertCategory = db.transaction(() => {
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS ? AND workspace_id = ?').get(parent_id || null, workspace_id);
      db.prepare('INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, name.trim(), typeVal, parent_id || null, maxOrder.next, workspace_id);
    });
    insertCategory();
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    res.json(cat);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/categories error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/categories/:id', writeLimiter, (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);

    // Validate type change
    if (req.body.type !== undefined && !VALID_CAT_TYPES.has(req.body.type)) {
      return res.status(400).json({ error: `Invalid type: ${req.body.type}` });
    }
    if (req.body.name !== undefined && String(req.body.name).trim().length > 200) {
      return res.status(400).json({ error: 'Name too long (max 200 chars)' });
    }

    const fields = ['name', 'type', 'sort_order'];
    const updates = [];
    const params = [];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        params.push(req.body[field]);
      }
    }

    if (req.body.parent_id !== undefined) {
      // Prevent circular parent reference
      if (req.body.parent_id === req.params.id) {
        return res.status(400).json({ error: 'Category cannot be its own parent' });
      }
      updates.push('parent_id = ?');
      params.push(req.body.parent_id);
    }

    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });

    // If renaming a project, also update work_for on all related tasks
    const updateCategory = db.transaction(() => {
      params.push(req.params.id);
      db.prepare(`UPDATE categories SET ${updates.join(', ')} WHERE id = ?`).run(...params);
      if (req.body.name !== undefined && existing.type === 'project' && req.body.name.trim() !== existing.name) {
        db.prepare('UPDATE tasks SET work_for = ? WHERE work_for = ? AND workspace_id = ?').run(req.body.name.trim(), existing.name, existing.workspace_id);
      }
    });
    updateCategory();
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    res.json(cat);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/categories/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/categories/:id', writeLimiter, (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);

    // Use recursive CTE to collect this category + all descendants
    const allIds = db.prepare(`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM categories WHERE id = ?
        UNION ALL
        SELECT c.id FROM categories c INNER JOIN tree t ON c.parent_id = t.id
      )
      SELECT id FROM tree
    `).all(req.params.id).map(r => r.id);

    const deleteCategory = db.transaction(() => {
      const placeholders = allIds.map(() => '?').join(',');

      // Collect project names for work_for cleanup
      const projectNames = db.prepare(
        `SELECT name FROM categories WHERE id IN (${placeholders}) AND type = 'project'`
      ).all(...allIds).map(r => r.name);

      // Clean up shares for docs in this category tree
      db.prepare(`DELETE FROM shares WHERE doc_id IN (SELECT id FROM docs WHERE category_id IN (${placeholders}))`).run(...allIds);
      db.prepare(`DELETE FROM shares WHERE category_id IN (${placeholders})`).run(...allIds);

      // Delete tasks & docs belonging to this category tree
      db.prepare(`DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE category_id IN (${placeholders}))`).run(...allIds);
      db.prepare(`DELETE FROM tasks WHERE category_id IN (${placeholders})`).run(...allIds);
      db.prepare(`DELETE FROM docs WHERE category_id IN (${placeholders})`).run(...allIds);
      // Also delete tasks whose work_for matches any deleted project name
      for (const name of projectNames) {
        db.prepare('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE work_for = ? AND workspace_id = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = ?)))').run(name, existing.workspace_id, existing.workspace_id);
        db.prepare('DELETE FROM tasks WHERE work_for = ? AND workspace_id = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = ?))').run(name, existing.workspace_id, existing.workspace_id);
      }

      db.prepare(`DELETE FROM categories WHERE id IN (${placeholders})`).run(...allIds);
    });
    deleteCategory();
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

/**
 * Parse advanced search string into structured filters.
 * Tokens: `status:X`, `priority:Y`, `assignee:Z`, `tag:T`, `due:YYYY-MM-DD`
 * Everything else is treated as a keyword.
 *   e.g. "status:Completed priority:Important design review"
 */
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

app.get('/api/tasks', (req, res) => {
  try {
    const { category_id, status, priority, search, work_for, workspace_id, page, limit, sprint_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    let query = 'SELECT * FROM tasks WHERE workspace_id = ?';
    const params = [workspace_id];

    if (category_id) { query += ' AND category_id = ?'; params.push(category_id); }
    if (status) { query += ' AND status = ?'; params.push(status); }
    if (priority) { query += ' AND priority = ?'; params.push(priority); }
    if (work_for) { query += ' AND work_for = ?'; params.push(work_for); }
    if (sprint_id === 'none') {
      query += ' AND (sprint_id IS NULL OR sprint_id = "")';
    } else if (sprint_id) {
      query += ' AND sprint_id = ?'; params.push(sprint_id);
    }

    if (search) {
      const { operators, keyword } = parseSearchOperators(String(search).slice(0, 300));

      // Apply operator-based filters (override simple query params if present)
      if (operators.status) { query += ' AND status = ?'; params.push(operators.status); }
      if (operators.priority) { query += ' AND priority = ?'; params.push(operators.priority); }
      if (operators.assignee) { query += ' AND work_for = ?'; params.push(operators.assignee); }
      if (operators.due) { query += ' AND due_date = ?'; params.push(operators.due); }
      if (operators.tag) {
        query += ' AND id IN (SELECT task_id FROM task_tags tt INNER JOIN tags tg ON tg.id = tt.tag_id WHERE tg.name = ? AND tg.workspace_id = ?)';
        params.push(operators.tag, workspace_id);
      }

      // Keyword search via FTS5 with LIKE fallback
      if (keyword) {
        const term = keyword.slice(0, 200).trim();
        try {
          const ftsResults = db.prepare(
            `SELECT tasks.id FROM tasks INNER JOIN tasks_fts ON tasks.rowid = tasks_fts.rowid
             WHERE tasks_fts MATCH ? AND tasks.workspace_id = ?
             ORDER BY rank LIMIT 500`
          ).all(`${term}*`, workspace_id);
          if (ftsResults.length > 0) {
            const ids = ftsResults.map(r => r.id);
            const ph = ids.map(() => '?').join(',');
            query += ` AND tasks.id IN (${ph})`; params.push(...ids);
          } else {
            const like = `%${term.replace(/[%_\\]/g, ch => `\\${ch}`)}%`;
            query += " AND title LIKE ? ESCAPE '\\'"; params.push(like);
          }
        } catch (_ftsErr) {
          const searchTerm = term.replace(/[%_\\]/g, ch => `\\${ch}`);
          query += " AND title LIKE ? ESCAPE '\\'"; params.push(`%${searchTerm}%`);
        }
      }
    }

    query += ' ORDER BY sort_order, task_number';

    // Pagination: only activate when `limit` param is supplied
    if (limit) {
      const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
      const pg = Math.max(parseInt(page, 10) || 1, 1);
      const offset = (pg - 1) * lim;
      const total = db.prepare(`SELECT COUNT(*) as count FROM tasks WHERE workspace_id = ?${params.slice(1).map(() => '').join('')}`).get(workspace_id).count;
      // Use a proper count query based on the filtered query
      const countQuery = query.replace(/^SELECT \*/, 'SELECT COUNT(*) as count').replace(' ORDER BY sort_order, task_number', '');
      const totalFiltered = db.prepare(countQuery).get(...params).count;
      const tasks = db.prepare(`${query} LIMIT ? OFFSET ?`).all(...params, lim, offset).map(parseTaskRow);
      return res.json({ tasks, total: totalFiltered, page: pg, limit: lim, hasMore: offset + tasks.length < totalFiltered });
    }

    const tasks = db.prepare(query).all(...params).map(parseTaskRow);
    res.json(tasks);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/tasks/:id', (req, res) => {
  try {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    res.json(parseTaskRow(task));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Module-level Intl formatters — created once, reused on every request (Intl instantiation is expensive)
const vnDateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit', month: '2-digit', year: 'numeric',
});
const vnTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Current date/time in Vietnam timezone using Intl (works regardless of server TZ). */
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

app.post('/api/tasks', writeLimiter, (req, res) => {
  try {
    const { title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, custom_fields, start_date, start_time, end_time, reminders, workspace_id, parent_task_id } = req.body;
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Title is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    if (String(title).trim().length > 500) return res.status(400).json({ error: 'Title too long (max 500 chars)' });

    const priorityVal = priority || 'Normal';
    const statusVal = status || 'Todo';
    if (!VALID_PRIORITIES.has(priorityVal)) return res.status(400).json({ error: `Invalid priority: ${priorityVal}. Must be Important, Normal, or Low.` });
    if (!VALID_STATUSES.has(statusVal)) return res.status(400).json({ error: `Invalid status: ${statusVal}. Must be Completed, In process, Stalled, or Todo.` });

    // Validate category_id if provided
    if (category_id) {
      const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(category_id);
      if (!catExists) return res.status(400).json({ error: `Category ${category_id} not found` });
    }
    // Validate parent_task_id if provided
    if (parent_task_id) {
      const parentTask = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(parent_task_id);
      if (!parentTask) return res.status(400).json({ error: 'Parent task not found' });
      if (parentTask.workspace_id !== workspace_id) return res.status(400).json({ error: 'Parent task must be in the same workspace' });
    }

    const id = uuidv4();

    let cfJson = '{}';
    if (custom_fields && typeof custom_fields === 'object') {
      try { cfJson = JSON.stringify(custom_fields); } catch (_) { /* keep default */ }
    }

    const remindersJson = Array.isArray(reminders) ? normalizeRemindersForStore(reminders) : '[]';

    const autoStartDate = start_date || vietnamDateStr();
    const autoStartTime = start_time || vietnamTimeStr();
    const overdueVal = overdue === 'Overdue' ? 'Overdue' : 'Normal';

    // Estimate storage footprint of the new task and enforce per-user quota
    const estimatedBytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
    const quota = checkStorageQuota(req.user.id, estimatedBytes);
    if (!quota.allowed) {
      return res.status(413).json({
        error: `Storage quota exceeded (${formatBytes(quota.current)} used of ${formatBytes(quota.limit)}). Delete some content or ask an admin to increase your limit.`,
      });
    }

    const insertTask = db.transaction(() => {
      const maxNum = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspace_id || '');
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspace_id || '');
      db.prepare(`
        INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, reminders, workspace_id, parent_task_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, maxNum.next, title.trim(), priorityVal, statusVal, time_to_do || '', work_for || '', assignees || '', notes || '', estimate_deadline || '', end_date || '', overdueVal, documents || '', result || '', external_links || '', description || '', category_id || null, maxOrder.next, cfJson, autoStartDate, autoStartTime, end_time || '', remindersJson, workspace_id || '', parent_task_id || null);
    });
    insertTask();
    addStorage(req.user.id, estimatedBytes);

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    const user = req.user.id !== '__api_token__' ? db.prepare('SELECT name FROM users WHERE id = ?').get(req.user.id) : null;
    logActivity(workspace_id, req.user.id, user?.name || req.user.email || '', 'create', 'task', id, title.trim());
    res.json(parseTaskRow(task));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tasks/:id', writeLimiter, (req, res) => {
  try {
    const existing = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);

    // Validate enum fields if present
    if (req.body.priority !== undefined && !VALID_PRIORITIES.has(req.body.priority)) {
      return res.status(400).json({ error: `Invalid priority: ${req.body.priority}. Must be Important, Normal, or Low.` });
    }
    if (req.body.status !== undefined && !VALID_STATUSES.has(req.body.status)) {
      return res.status(400).json({ error: `Invalid status: ${req.body.status}. Must be Completed, In process, Stalled, or Todo.` });
    }
    if (req.body.category_id !== undefined && req.body.category_id !== null) {
      const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(req.body.category_id);
      if (!catExists) return res.status(400).json({ error: `Category ${req.body.category_id} not found` });
    }
    if (req.body.parent_task_id !== undefined && req.body.parent_task_id !== null) {
      if (req.body.parent_task_id === req.params.id) return res.status(400).json({ error: 'A task cannot be its own parent' });
      const parentTask = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.body.parent_task_id);
      if (!parentTask) return res.status(400).json({ error: 'Parent task not found' });
      if (parentTask.workspace_id !== existing.workspace_id) return res.status(400).json({ error: 'Parent task must be in the same workspace' });
    }

    const fields = ['title', 'priority', 'status', 'time_to_do', 'work_for', 'assignees', 'notes', 'estimate_deadline', 'end_date', 'overdue', 'documents', 'result', 'external_links', 'description', 'category_id', 'sort_order', 'start_date', 'start_time', 'end_time', 'parent_task_id', 'sprint_id'];
    const updates = [];
    const params = [];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        params.push(req.body[field]);
      }
    }

    if (req.body.custom_fields !== undefined) {
      let cfJson = '{}';
      if (req.body.custom_fields && typeof req.body.custom_fields === 'object') {
        try { cfJson = JSON.stringify(req.body.custom_fields); } catch (_) { /* keep default */ }
      }
      updates.push('custom_fields = ?');
      params.push(cfJson);
    }

    if (req.body.reminders !== undefined) {
      const rj = Array.isArray(req.body.reminders) ? normalizeRemindersForStore(req.body.reminders) : '[]';
      updates.push('reminders = ?');
      params.push(rj);
    }

    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });

    updates.push("updated_at = datetime('now')");
    params.push(req.params.id);

    db.prepare(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    const userU = req.user.id !== '__api_token__' ? db.prepare('SELECT name FROM users WHERE id = ?').get(req.user.id) : null;
    logActivity(existing.workspace_id, req.user.id, userU?.name || req.user.email || '', 'update', 'task', req.params.id, task.title);
    res.json(parseTaskRow(task));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id', writeLimiter, (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);
    const taskBytes = Buffer.byteLength(JSON.stringify(existing), 'utf8');
    db.prepare('DELETE FROM reminder_delivery_log WHERE task_id = ?').run(req.params.id);
    db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
    freeStorage(req.user.id, taskBytes);
    const userD = req.user.id !== '__api_token__' ? db.prepare('SELECT name FROM users WHERE id = ?').get(req.user.id) : null;
    logActivity(existing.workspace_id, req.user.id, userD?.name || req.user.email || '', 'delete', 'task', req.params.id, existing.title);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/reorder', writeLimiter, (req, res) => {
  try {
    const { taskIds, workspace_id } = req.body;
    if (!Array.isArray(taskIds)) return res.status(400).json({ error: 'taskIds array required' });
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    if (taskIds.some(id => typeof id !== 'string')) return res.status(400).json({ error: 'taskIds must be an array of strings' });
    if (taskIds.length === 0) return res.json({ success: true });
    if (taskIds.length > 5000) return res.status(400).json({ error: 'Too many task IDs (max 5000)' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    // Filter to only IDs that actually exist and belong to the workspace
    const placeholders = taskIds.map(() => '?').join(',');
    const existingQuery = `SELECT id FROM tasks WHERE id IN (${placeholders}) AND workspace_id = ?`;
    const queryArgs = [...taskIds, workspace_id];
    const existingIds = new Set(
      db.prepare(existingQuery).all(...queryArgs).map(r => r.id)
    );
    const update = db.prepare('UPDATE tasks SET sort_order = ? WHERE id = ?');
    const reorder = db.transaction(() => {
      let order = 0;
      for (const id of taskIds) {
        if (existingIds.has(id)) update.run(order++, id);
      }
    });
    reorder();
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/tasks/reorder error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Documents ──

app.get('/api/docs', (req, res) => {
  try {
    const { category_id, parent_id, workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    let query = 'SELECT * FROM docs WHERE workspace_id = ?';
    const params = [workspace_id];

    if (category_id) { query += ' AND category_id = ?'; params.push(category_id); }
    if (parent_id === 'null' || parent_id === '') {
      query += ' AND parent_id IS NULL';
    } else if (parent_id) {
      query += ' AND parent_id = ?';
      params.push(parent_id);
    }

    query += ' ORDER BY sort_order, created_at';
    res.json(db.prepare(query).all(...params));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/tree', (req, res) => {
  try {
    const { category_id, workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    let query = 'SELECT id, title, parent_id, category_id, sort_order, created_at, updated_at FROM docs WHERE workspace_id = ?';
    const params = [workspace_id];
    if (category_id) { query += ' AND category_id = ?'; params.push(category_id); }
    query += ' ORDER BY sort_order, created_at';
    res.json(db.prepare(query).all(...params));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/tree error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id', (req, res) => {
  try {
    const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    assertWorkspaceAccess(req.user.id, doc.workspace_id);
    res.json(doc);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/children', (req, res) => {
  try {
    const doc = db.prepare('SELECT id, workspace_id FROM docs WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    assertWorkspaceAccess(req.user.id, doc.workspace_id);
    res.json(db.prepare('SELECT * FROM docs WHERE parent_id = ? ORDER BY sort_order, created_at').all(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/children error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Single recursive CTE replaces the old N+1 while-loop (one DB round-trip regardless of depth)
const stmtDocBreadcrumbs = db.prepare(`
  WITH RECURSIVE tree(id, title, parent_id, depth) AS (
    SELECT id, title, parent_id, 0 FROM docs WHERE id = ?
    UNION ALL
    SELECT d.id, d.title, d.parent_id, t.depth + 1
    FROM docs d INNER JOIN tree t ON d.id = t.parent_id
  )
  SELECT id, title FROM tree ORDER BY depth DESC
`);

app.get('/api/docs/:id/breadcrumbs', (req, res) => {
  try {
    const doc = db.prepare('SELECT id, workspace_id FROM docs WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    assertWorkspaceAccess(req.user.id, doc.workspace_id);
    const breadcrumbs = stmtDocBreadcrumbs.all(req.params.id);
    if (breadcrumbs.length === 0) return res.status(404).json({ error: 'Document not found' });
    res.json(breadcrumbs);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/docs/:id/breadcrumbs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/docs', writeLimiter, (req, res) => {
  try {
    const { title, content, parent_id, category_id, workspace_id } = req.body;
    if (title !== undefined && String(title).length > 500) {
      return res.status(400).json({ error: 'Title too long (max 500 chars)' });
    }
    assertWorkspaceAccess(req.user.id, workspace_id);
    if (parent_id) {
      const parentExists = db.prepare('SELECT id FROM docs WHERE id = ? AND workspace_id = ?').get(parent_id, workspace_id);
      if (!parentExists) return res.status(400).json({ error: 'Parent document not found' });
    }
    if (category_id) {
      const catExists = db.prepare('SELECT id FROM categories WHERE id = ? AND workspace_id = ?').get(category_id, workspace_id);
      if (!catExists) return res.status(400).json({ error: 'Category not found' });
    }
    const id = uuidv4();
    const estimatedDocBytes = Buffer.byteLength((title || 'Untitled') + (content || ''), 'utf8') + 200;
    const docQuota = checkStorageQuota(req.user.id, estimatedDocBytes);
    if (!docQuota.allowed) {
      return res.status(413).json({
        error: `Storage quota exceeded (${formatBytes(docQuota.current)} used of ${formatBytes(docQuota.limit)}). Delete some content or ask an admin to increase your limit.`,
      });
    }
    const insertDoc = db.transaction(() => {
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS ? AND workspace_id = ?').get(parent_id || null, workspace_id || '');
      db.prepare('INSERT INTO docs (id, title, content, parent_id, category_id, sort_order, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, title || 'Untitled', content || '', parent_id || null, category_id || null, maxOrder.next, workspace_id || '');
    });
    insertDoc();
    addStorage(req.user.id, estimatedDocBytes);
    res.json(db.prepare('SELECT * FROM docs WHERE id = ?').get(id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/docs/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT id, content, workspace_id FROM docs WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Document not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);

    if (req.body.title !== undefined && String(req.body.title).length > 500) {
      return res.status(400).json({ error: 'Title too long (max 500 chars)' });
    }
    if (req.body.parent_id !== undefined && req.body.parent_id !== null) {
      if (req.body.parent_id === req.params.id) {
        return res.status(400).json({ error: 'Document cannot be its own parent' });
      }
      const parentExists = db.prepare('SELECT id, parent_id FROM docs WHERE id = ?').get(req.body.parent_id);
      if (!parentExists) return res.status(400).json({ error: 'Parent document not found' });
      // Check circular reference
      let check = parentExists;
      let depth = 0;
      while (check && check.parent_id && depth < 50) {
        if (check.parent_id === req.params.id) {
          return res.status(400).json({ error: 'Circular parent reference detected' });
        }
        check = db.prepare('SELECT id, parent_id FROM docs WHERE id = ?').get(check.parent_id);
        depth++;
      }
    }

    const fields = ['title', 'content', 'parent_id', 'category_id', 'sort_order'];
    const updates = [];
    const params = [];
    for (const field of fields) {
      if (req.body[field] !== undefined) { updates.push(`${field} = ?`); params.push(req.body[field]); }
    }
    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });

    // If content is growing, enforce storage quota for the delta
    let contentDeltaBytes = 0;
    if (req.body.content !== undefined) {
      const oldBytes = Buffer.byteLength(existing.content || '', 'utf8');
      const newBytes = Buffer.byteLength(req.body.content || '', 'utf8');
      contentDeltaBytes = newBytes - oldBytes;
      if (contentDeltaBytes > 0) {
        const quota = checkStorageQuota(req.user.id, contentDeltaBytes);
        if (!quota.allowed) {
          return res.status(413).json({
            error: `Storage quota exceeded (${formatBytes(quota.current)} used of ${formatBytes(quota.limit)}). Delete some content or ask an admin to increase your limit.`,
          });
        }
      }
    }

    updates.push("updated_at = datetime('now')");
    params.push(req.params.id);
    db.prepare(`UPDATE docs SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    if (contentDeltaBytes > 0) addStorage(req.user.id, contentDeltaBytes);
    else if (contentDeltaBytes < 0) freeStorage(req.user.id, -contentDeltaBytes);
    res.json(db.prepare('SELECT * FROM docs WHERE id = ?').get(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('PUT /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/docs/:id', writeLimiter, (req, res) => {
  try {
    const existing = db.prepare('SELECT id, workspace_id FROM docs WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Document not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);
    // Collect this doc + all descendant docs (recursive children)
    const allDocIds = db.prepare(`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM docs WHERE id = ?
        UNION ALL
        SELECT d.id FROM docs d INNER JOIN tree t ON d.parent_id = t.id
      )
      SELECT id FROM tree
    `).all(req.params.id).map(r => r.id);
    // Compute total size of all docs being deleted so we can free storage
    const ph = allDocIds.map(() => '?').join(',');
    const docsToDelete = db.prepare(`SELECT title, content FROM docs WHERE id IN (${ph})`).all(...allDocIds);
    const totalBytes = docsToDelete.reduce(
      (sum, d) => sum + Buffer.byteLength((d.title || '') + (d.content || ''), 'utf8') + 200, 0
    );
    const deleteDoc = db.transaction(() => {
      // Delete associated shares
      db.prepare(`DELETE FROM shares WHERE doc_id IN (${ph})`).run(...allDocIds);
      // Delete all docs in the subtree
      db.prepare(`DELETE FROM docs WHERE id IN (${ph})`).run(...allDocIds);
    });
    deleteDoc();
    freeStorage(req.user.id, totalBytes);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Shares ──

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

function loadTasksForCategory(categoryId, workspaceId) {
  let tasks = [];
  let categoryName = 'All Tasks';
  if (categoryId) {
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId);
    if (cat) {
      categoryName = cat.name;
      const wsFilter = workspaceId ? ' AND workspace_id = ?' : '';
      const wsArgs = workspaceId ? [workspaceId] : [];
      if (cat.type === 'project') {
        tasks = db.prepare(`SELECT * FROM tasks WHERE work_for = ?${wsFilter} ORDER BY sort_order, task_number`).all(cat.name, ...wsArgs).map(parseTaskRow);
      } else {
        tasks = db.prepare(`SELECT * FROM tasks WHERE category_id = ?${wsFilter} ORDER BY sort_order, task_number`).all(categoryId, ...wsArgs).map(parseTaskRow);
      }
    }
  } else if (workspaceId) {
    tasks = db.prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY sort_order, task_number').all(workspaceId).map(parseTaskRow);
  } else {
    tasks = db.prepare('SELECT * FROM tasks ORDER BY sort_order, task_number').all().map(parseTaskRow);
  }
  return { tasks, categoryName };
}

app.post('/api/shares', writeLimiter, (req, res) => {
  try {
    const { category_id, doc_id, scope, mode, is_public, workspace_id } = req.body;
    assertWorkspaceAccess(req.user.id, workspace_id);
    const modeVal = ['view', 'edit'].includes(mode) ? mode : 'view';
    const hasDoc = !!(doc_id && String(doc_id).trim());
    const scopeVal = normalizeShareScope(scope, { hasDocument: hasDoc });
    const isPublicVal = is_public !== undefined ? (is_public ? 1 : 0) : 1;

    let existing;
    if (doc_id) {
      existing = db.prepare('SELECT * FROM shares WHERE doc_id = ? AND mode = ? AND is_public = ?').get(doc_id, modeVal, isPublicVal);
    } else {
      existing = db.prepare('SELECT * FROM shares WHERE category_id IS ? AND doc_id IS NULL AND mode = ? AND is_public = ?').get(category_id || null, modeVal, isPublicVal);
    }
    if (existing) return res.json(existing);

    const id = uuidv4();
    db.prepare('INSERT INTO shares (id, category_id, doc_id, scope, mode, is_public, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, category_id || null, doc_id || null, scopeVal, modeVal, isPublicVal, workspace_id || '');
    const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(id);
    res.json(share);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('POST /api/shares error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/shares', (req, res) => {
  try {
    const { category_id, doc_id, workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    if (doc_id) {
      return res.json(db.prepare('SELECT * FROM shares WHERE doc_id = ? AND workspace_id = ?').all(doc_id, workspace_id));
    }
    if (category_id) {
      return res.json(db.prepare('SELECT * FROM shares WHERE category_id = ? AND doc_id IS NULL AND workspace_id = ?').all(category_id, workspace_id));
    }
    if (req.query.category_id === '' || req.query.all_tasks === '1') {
      return res.json(db.prepare('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL AND workspace_id = ?').all(workspace_id));
    }
    res.json(db.prepare('SELECT * FROM shares WHERE workspace_id = ?').all(workspace_id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/shares error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/shares/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT id, workspace_id FROM shares WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Share not found' });
    assertWorkspaceAccess(req.user.id, existing.workspace_id);
    db.prepare('DELETE FROM shares WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('DELETE /api/shares/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/public/share/:id', (req, res) => {
  try {
    const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(req.params.id);
    if (!share) return res.status(404).json({ error: 'Share not found' });
    if (!share.is_public) return res.status(403).json({ error: 'This share is private' });

    if (share.doc_id) {
      const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(share.doc_id);
      if (!doc) return res.status(404).json({ error: 'Document not found' });
      return res.json({ share, doc, type: 'document' });
    }

    const { tasks, categoryName } = loadTasksForCategory(share.category_id, share.workspace_id);
    const metrics = computeTaskMetrics(tasks);

    const isEdit = share.mode === 'edit';
    const responseTasks = isEdit
      ? tasks
      : tasks.map((t) => ({
          title: t.title,
          status: t.status,
          priority: t.priority,
          estimate_deadline: t.estimate_deadline,
          end_date: t.end_date || '',
          work_for: t.work_for || '',
          assignees: t.assignees || '',
        }));

    res.json({ share, categoryName, tasks: responseTasks, metrics, type: 'project' });
  } catch (err) {
    console.error('GET /api/public/share/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── System Backup ──

app.get('/api/system/backup/download', requireAdmin, async (req, res) => {
  try {
    // Require BACKUP_TOKEN env var for download auth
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

app.get('/api/stats', (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const row = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'In process' THEN 1 ELSE 0 END) as inProgress,
        SUM(CASE WHEN status = 'Stalled' THEN 1 ELSE 0 END) as stalled
      FROM tasks
      WHERE workspace_id = ?
    `).get(workspace_id);
    res.json({ total: row.total, completed: row.completed, inProgress: row.inProgress, stalled: row.stalled });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('GET /api/stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── AI quick parse task from natural language ──

app.post('/api/ai/parse-task', async (req, res) => {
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
- "quan trọng", "important", "high priority", "ưu tiên cao", "urgent", "gấp" → priority: "Important"
- "thấp", "low", "low priority" → priority: "Low"  
- "đang làm", "in process", "working on" → status: "In process"
- "ngày mai", "tomorrow" → estimate_deadline = tomorrow's date
- "hôm nay", "today" → estimate_deadline = ${today}
- Always extract the task NAME correctly, ignore instruction words like "tạo cho tôi task tên", "create task named", etc.
- Return valid JSON only, no markdown.
- IMPORTANT: All dates must strictly be in the year 2026 unless explicitly stated otherwise.
- IMPORTANT: Always respect the language in the user's prompt. Do not attempt to translate the title/notes.`;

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
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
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

    // Sanitize
    const VALID_PRIORITIES = ['Important', 'Normal', 'Low'];
    const VALID_STATUSES = ['Completed', 'In process', 'Stalled', 'Todo'];
    const out = {};
    if (parsed.title && typeof parsed.title === 'string') out.title = parsed.title.trim();
    if (parsed.priority && VALID_PRIORITIES.includes(parsed.priority)) out.priority = parsed.priority;
    if (parsed.status && VALID_STATUSES.includes(parsed.status)) out.status = parsed.status;
    if (parsed.estimate_deadline && typeof parsed.estimate_deadline === 'string') out.estimate_deadline = parsed.estimate_deadline;
    if (parsed.work_for && typeof parsed.work_for === 'string') out.work_for = parsed.work_for.trim();
    if (parsed.notes && typeof parsed.notes === 'string') out.notes = parsed.notes.trim();
    if (parsed.description && typeof parsed.description === 'string') out.description = parsed.description.trim();
    if (parsed.time_to_do && typeof parsed.time_to_do === 'string') out.time_to_do = parsed.time_to_do.trim();

    res.json(out);
  } catch (err) {
    console.error('POST /api/ai/parse-task error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// ── AI agent chat (OpenAI + tools; key from env only) ──

app.post('/api/ai/chat', async (req, res) => {
  try {
    const chatCfg = getAiConfig();
    if (!chatCfg.openai_api_key && !process.env.OPENAI_API_KEY) {
      return res.status(503).json({
        error: 'AI is not configured. Set OPENAI_API_KEY in the environment or via AI Agent → Config.',
      });
    }
    const { messages, context } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages array required' });
    }
    // Verify workspace membership if context contains workspace_id
    if (context?.workspace_id) {
      assertWorkspaceAccess(req.user.id, context.workspace_id);
    }
    const normalized = messages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content }))
      .slice(-10);
    if (normalized.length === 0) {
      return res.status(400).json({ error: 'No valid messages' });
    }
    const result = await runAiChat(normalized, context && typeof context === 'object' ? context : {});
    res.json(result);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    console.error('AI chat error:', err);
    res.status(500).json({ error: err.message || 'AI chat failed' });
  }
});

// ── AI agent chat – streaming (SSE) ──

app.post('/api/ai/chat/stream', async (req, res) => {
  const streamCfg = getAiConfig();
  if (!streamCfg.openai_api_key && !process.env.OPENAI_API_KEY) {
    return res.status(503).json({ error: 'AI is not configured. Set OPENAI_API_KEY in the environment or via AI Agent → Config.' });
  }
  const { messages, context } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages array required' });
  }
  // Verify workspace membership if context contains workspace_id
  try {
    if (context?.workspace_id) {
      assertWorkspaceAccess(req.user.id, context.workspace_id);
    }
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    throw err;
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
  try {
    await runAiChatStream(
      normalized,
      context && typeof context === 'object' ? context : {},
      (token) => { res.write(`data: ${JSON.stringify({ token })}\n\n`); },
    );
    res.write(`data: ${JSON.stringify({ model: streamCfg.model })}\n\n`);
  } catch (err) {
    console.error('AI chat stream error:', err);
    res.write(`data: ${JSON.stringify({ error: err.message || 'AI chat failed' })}\n\n`);
  }
  res.write('data: [DONE]\n\n');
  res.end();
});

// ── AI config management ──────────────────────────────────────────────────

app.get('/api/ai/config', (req, res) => {
  try {
    const cfg = getAiConfig();
    const { openai_api_key, ...safeCfg } = cfg;
    const allTools = getTools([]);
    const preview = buildSystemPrompt({}, cfg);
    res.json({
      ...safeCfg,
      openai_api_key_set: !!openai_api_key,
      openai_api_key_hint: openai_api_key ? `\u2022\u2022\u2022\u2022${openai_api_key.slice(-4)}` : '',
      all_tools: allTools.map(t => ({
        name: t.function.name,
        description: t.function.description,
      })),
      base_prompt_preview: preview,
    });
  } catch (err) {
    console.error('GET /api/ai/config error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/ai/config', requireAdmin, (req, res) => {
  try {
    const patch = req.body || {};
    const updated = setAiConfig(patch);
    const { openai_api_key, ...safeUpdated } = updated;
    const allTools = getTools([]);
    const preview = buildSystemPrompt({}, updated);
    res.json({
      ...safeUpdated,
      openai_api_key_set: !!openai_api_key,
      openai_api_key_hint: openai_api_key ? `\u2022\u2022\u2022\u2022${openai_api_key.slice(-4)}` : '',
      all_tools: allTools.map(t => ({
        name: t.function.name,
        description: t.function.description,
      })),
      base_prompt_preview: preview,
    });
  } catch (err) {
    console.error('PUT /api/ai/config error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Helper: log activity ──────────────────────────────────────────────────
function logActivity(workspaceId, userId, userName, action, entityType, entityId, entityTitle, meta = {}) {
  try {
    db.prepare(
      'INSERT INTO activity_log (id, workspace_id, user_id, user_name, action, entity_type, entity_id, entity_title, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(uuidv4(), workspaceId || '', userId || '', userName || '', action, entityType, entityId, entityTitle, JSON.stringify(meta));
  } catch (_) { /* non-fatal */ }
}

// ── Task Comments ─────────────────────────────────────────────────────────

app.get('/api/tasks/:id/comments', (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    const rows = db.prepare(`
      SELECT tc.*, u.name as user_name, u.email as user_email
      FROM task_comments tc
      LEFT JOIN users u ON u.id = tc.user_id
      WHERE tc.task_id = ?
      ORDER BY tc.created_at ASC
    `).all(req.params.id);
    res.json(rows);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

/** Extract @mention usernames from comment content and create notifications. */
function processMentions(content, workspaceId, actorId, taskId, taskTitle, commentId) {
  try {
    const mentioned = new Set();
    for (const m of String(content).matchAll(/@([\w.-]+)/g)) {
      mentioned.add(m[1].toLowerCase());
    }
    for (const username of mentioned) {
      const target = db.prepare('SELECT id FROM users WHERE (LOWER(name) = ? OR LOWER(email) = ?) AND id != ?').get(username, username, actorId);
      if (!target) continue;
      const isMember = db.prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(workspaceId, target.id);
      if (!isMember) continue;
      db.prepare(
        `INSERT OR IGNORE INTO notifications (id, user_id, workspace_id, type, title, body, entity_type, entity_id, created_at)
         VALUES (?, ?, ?, 'mention', 'You were mentioned', ?, 'task', ?, datetime('now'))`
      ).run(uuidv4(), target.id, workspaceId, `You were mentioned in a comment on "${taskTitle}"`, taskId);
    }
  } catch (_) { /* notification failures must not break the request */ }
}

app.post('/api/tasks/:id/comments', writeLimiter, (req, res) => {
  try {
    const task = db.prepare('SELECT id, title, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    const { content, content_html, parent_comment_id } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (String(content).trim().length > 10000) return res.status(400).json({ error: 'Comment too long (max 10000 chars)' });

    // Validate parent comment if threading
    if (parent_comment_id) {
      const parent = db.prepare('SELECT id FROM task_comments WHERE id = ? AND task_id = ?').get(parent_comment_id, req.params.id);
      if (!parent) return res.status(400).json({ error: 'Parent comment not found' });
    }

    const id = uuidv4();
    const plainContent = String(content).trim();
    const htmlContent = content_html ? String(content_html).slice(0, 50000) : '';
    db.prepare(
      'INSERT INTO task_comments (id, task_id, user_id, content, content_html, parent_comment_id, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, req.params.id, req.user.id, plainContent, htmlContent, parent_comment_id || null, task.workspace_id);

    const user = req.user.id !== '__api_token__' ? db.prepare('SELECT name FROM users WHERE id = ?').get(req.user.id) : null;
    logActivity(task.workspace_id, req.user.id, user?.name || req.user.email || '', 'comment', 'task', task.id, task.title);
    processMentions(plainContent, task.workspace_id, req.user.id, task.id, task.title, id);

    res.json(db.prepare('SELECT tc.*, u.name as user_name, u.email as user_email FROM task_comments tc LEFT JOIN users u ON u.id = tc.user_id WHERE tc.id = ?').get(id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/comments/:id', writeLimiter, (req, res) => {
  try {
    const comment = db.prepare('SELECT * FROM task_comments WHERE id = ?').get(req.params.id);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    assertWorkspaceAccess(req.user.id, comment.workspace_id);
    if (comment.user_id !== req.user.id && req.user.id !== '__api_token__') {
      return res.status(403).json({ error: 'Can only edit your own comments' });
    }
    const { content, content_html } = req.body || {};
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'content is required' });
    if (String(content).trim().length > 10000) return res.status(400).json({ error: 'Comment too long (max 10000 chars)' });

    const plainContent = String(content).trim();
    const htmlContent = content_html ? String(content_html).slice(0, 50000) : (comment.content_html || '');
    db.prepare('UPDATE task_comments SET content = ?, content_html = ?, updated_at = datetime(?) WHERE id = ?')
      .run(plainContent, htmlContent, new Date().toISOString(), req.params.id);

    res.json(db.prepare('SELECT tc.*, u.name as user_name, u.email as user_email FROM task_comments tc LEFT JOIN users u ON u.id = tc.user_id WHERE tc.id = ?').get(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/comments/:id', writeLimiter, (req, res) => {
  try {
    const comment = db.prepare('SELECT * FROM task_comments WHERE id = ?').get(req.params.id);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    assertWorkspaceAccess(req.user.id, comment.workspace_id);
    if (comment.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(comment.workspace_id, req.user.id);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Can only delete your own comments' });
      }
    }
    db.prepare('DELETE FROM task_comments WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Task Dependencies ─────────────────────────────────────────────────────

app.get('/api/tasks/:id/dependencies', requireAuth, (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);

    const blockedBy = db.prepare(`
      SELECT td.id, td.type, td.depends_on_id as dependency_id, t.title, t.status, t.priority, t.task_number
      FROM task_dependencies td INNER JOIN tasks t ON t.id = td.depends_on_id
      WHERE td.task_id = ?
    `).all(req.params.id);
    const blocks = db.prepare(`
      SELECT td.id, td.type, td.task_id as dependent_id, t.title, t.status, t.priority, t.task_number
      FROM task_dependencies td INNER JOIN tasks t ON t.id = td.task_id
      WHERE td.depends_on_id = ?
    `).all(req.params.id);

    res.json({ blocked_by: blockedBy, blocks });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/:id/dependencies', requireAuth, writeLimiter, (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);

    const { depends_on_id, type = 'blocks' } = req.body || {};
    if (!depends_on_id) return res.status(400).json({ error: 'depends_on_id is required' });
    if (!['blocks', 'relates_to'].includes(type)) return res.status(400).json({ error: 'type must be "blocks" or "relates_to"' });
    if (depends_on_id === req.params.id) return res.status(400).json({ error: 'A task cannot depend on itself' });

    const targetTask = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(depends_on_id);
    if (!targetTask) return res.status(404).json({ error: 'Dependency task not found' });
    if (targetTask.workspace_id !== task.workspace_id) return res.status(400).json({ error: 'Dependencies must be within the same workspace' });

    // Circular dependency check for 'blocks' type
    if (type === 'blocks') {
      const chain = db.prepare(
        'WITH RECURSIVE dep_chain(task_id) AS (SELECT task_id FROM task_dependencies WHERE depends_on_id = ? AND type = "blocks" UNION ALL SELECT td.task_id FROM task_dependencies td INNER JOIN dep_chain dc ON dc.task_id = td.depends_on_id WHERE td.type = "blocks") SELECT task_id FROM dep_chain WHERE task_id = ?'
      ).get(req.params.id, depends_on_id);
      if (chain) return res.status(400).json({ error: 'This would create a circular dependency' });
    }

    const id = uuidv4();
    try {
      db.prepare('INSERT INTO task_dependencies (id, task_id, depends_on_id, type, workspace_id) VALUES (?, ?, ?, ?, ?)')
        .run(id, req.params.id, depends_on_id, type, task.workspace_id);
    } catch (insertErr) {
      if (String(insertErr.message).includes('UNIQUE')) return res.status(409).json({ error: 'Dependency already exists' });
      throw insertErr;
    }
    res.status(201).json({ id, task_id: req.params.id, depends_on_id, type, workspace_id: task.workspace_id });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id/dependencies/:depId', requireAuth, writeLimiter, (req, res) => {
  try {
    const dep = db.prepare('SELECT * FROM task_dependencies WHERE id = ? AND task_id = ?').get(req.params.depId, req.params.id);
    if (!dep) return res.status(404).json({ error: 'Dependency not found' });
    assertWorkspaceAccess(req.user.id, dep.workspace_id);
    db.prepare('DELETE FROM task_dependencies WHERE id = ?').run(req.params.depId);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Saved Views ───────────────────────────────────────────────────────────

app.get('/api/views', requireAuth, (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    // Return views owned by the user OR shared views in the same workspace
    const views = db.prepare(
      'SELECT sv.*, u.name as owner_name FROM saved_views sv LEFT JOIN users u ON u.id = sv.user_id WHERE sv.workspace_id = ? AND (sv.user_id = ? OR sv.is_shared = 1) ORDER BY sv.created_at DESC'
    ).all(workspace_id, req.user.id);
    res.json(views.map(v => ({ ...v, config: safeJsonParse(v.config, {}) })));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/views', requireAuth, writeLimiter, (req, res) => {
  try {
    const { workspace_id, name, description, config, is_shared } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const id = uuidv4();
    const configJson = JSON.stringify(config || {});
    db.prepare(
      'INSERT INTO saved_views (id, workspace_id, user_id, name, description, config, is_shared) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, workspace_id, req.user.id, String(name).trim().slice(0, 100), description ? String(description).slice(0, 500) : '', configJson, is_shared ? 1 : 0);
    const view = db.prepare('SELECT * FROM saved_views WHERE id = ?').get(id);
    res.status(201).json({ ...view, config: safeJsonParse(view.config, {}) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/views/:id', requireAuth, writeLimiter, (req, res) => {
  try {
    const view = db.prepare('SELECT * FROM saved_views WHERE id = ?').get(req.params.id);
    if (!view) return res.status(404).json({ error: 'View not found' });
    assertWorkspaceAccess(req.user.id, view.workspace_id);
    if (view.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(view.workspace_id, req.user.id);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Only the view owner or workspace admins can edit it' });
      }
    }
    const { name, description, config, is_shared } = req.body || {};
    const updatedName = name !== undefined ? String(name).trim().slice(0, 100) : view.name;
    const updatedDesc = description !== undefined ? String(description).slice(0, 500) : view.description;
    const updatedConfig = config !== undefined ? JSON.stringify(config) : view.config;
    const updatedShared = is_shared !== undefined ? (is_shared ? 1 : 0) : view.is_shared;
    db.prepare('UPDATE saved_views SET name = ?, description = ?, config = ?, is_shared = ?, updated_at = datetime(?) WHERE id = ?')
      .run(updatedName, updatedDesc, updatedConfig, updatedShared, new Date().toISOString(), req.params.id);
    const updated = db.prepare('SELECT * FROM saved_views WHERE id = ?').get(req.params.id);
    res.json({ ...updated, config: safeJsonParse(updated.config, {}) });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/views/:id', requireAuth, writeLimiter, (req, res) => {
  try {
    const view = db.prepare('SELECT * FROM saved_views WHERE id = ?').get(req.params.id);
    if (!view) return res.status(404).json({ error: 'View not found' });
    assertWorkspaceAccess(req.user.id, view.workspace_id);
    if (view.user_id !== req.user.id && req.user.id !== '__api_token__') {
      const role = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(view.workspace_id, req.user.id);
      if (!role || (role.role !== 'owner' && role.role !== 'admin')) {
        return res.status(403).json({ error: 'Only the view owner or workspace admins can delete it' });
      }
    }
    db.prepare('DELETE FROM saved_views WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Sprints / Cycles ─────────────────────────────────────────────────────

app.get('/api/sprints', requireAuth, (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const sprints = db.prepare('SELECT * FROM sprints WHERE workspace_id = ? ORDER BY created_at DESC').all(workspace_id);
    // Attach task counts
    const withCounts = sprints.map(s => {
      const total = db.prepare('SELECT COUNT(*) as n FROM tasks WHERE sprint_id = ? AND workspace_id = ?').get(s.id, workspace_id).n;
      const done  = db.prepare('SELECT COUNT(*) as n FROM tasks WHERE sprint_id = ? AND workspace_id = ? AND status = ?').get(s.id, workspace_id, 'Completed').n;
      return { ...s, task_count: total, completed_count: done };
    });
    res.json(withCounts);
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sprints', requireAuth, writeLimiter, (req, res) => {
  try {
    const { workspace_id, name, goal, start_date, end_date, status } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    if (String(name).trim().length > 120) return res.status(400).json({ error: 'Sprint name too long (max 120)' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const validStatuses = new Set(['planning', 'active', 'completed']);
    const sp_status = validStatuses.has(status) ? status : 'planning';
    const id = uuidv4();
    db.prepare(
      'INSERT INTO sprints (id, workspace_id, name, goal, start_date, end_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, workspace_id, String(name).trim(), goal ? String(goal).slice(0, 500) : '', start_date || null, end_date || null, sp_status);
    res.status(201).json(db.prepare('SELECT * FROM sprints WHERE id = ?').get(id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/sprints/:id', requireAuth, writeLimiter, (req, res) => {
  try {
    const sprint = db.prepare('SELECT * FROM sprints WHERE id = ?').get(req.params.id);
    if (!sprint) return res.status(404).json({ error: 'Sprint not found' });
    assertWorkspaceAccess(req.user.id, sprint.workspace_id);
    const { name, goal, start_date, end_date, status } = req.body || {};
    const updates = [];
    const params = [];
    if (name !== undefined) {
      const n = String(name).trim();
      if (!n) return res.status(400).json({ error: 'name cannot be empty' });
      if (n.length > 120) return res.status(400).json({ error: 'Sprint name too long (max 120)' });
      updates.push('name = ?'); params.push(n);
    }
    if (goal !== undefined) { updates.push('goal = ?'); params.push(String(goal).slice(0, 500)); }
    if (start_date !== undefined) { updates.push('start_date = ?'); params.push(start_date || null); }
    if (end_date !== undefined) { updates.push('end_date = ?'); params.push(end_date || null); }
    if (status !== undefined) {
      const validStatuses = new Set(['planning', 'active', 'completed']);
      if (!validStatuses.has(status)) return res.status(400).json({ error: 'status must be planning, active, or completed' });
      updates.push('status = ?'); params.push(status);
    }
    if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
    updates.push("updated_at = datetime('now')");
    params.push(req.params.id);
    db.prepare(`UPDATE sprints SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    res.json(db.prepare('SELECT * FROM sprints WHERE id = ?').get(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/sprints/:id', requireAuth, writeLimiter, (req, res) => {
  try {
    const sprint = db.prepare('SELECT * FROM sprints WHERE id = ?').get(req.params.id);
    if (!sprint) return res.status(404).json({ error: 'Sprint not found' });
    assertWorkspaceAccess(req.user.id, sprint.workspace_id);
    // Unassign tasks from this sprint before deleting
    db.prepare('UPDATE tasks SET sprint_id = NULL WHERE sprint_id = ?').run(req.params.id);
    db.prepare('DELETE FROM sprints WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Tags ──────────────────────────────────────────────────────────────────

app.get('/api/tags', (req, res) => {
  try {
    const { workspace_id } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    res.json(db.prepare('SELECT * FROM tags WHERE workspace_id = ? ORDER BY name').all(workspace_id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tags', writeLimiter, (req, res) => {
  try {
    const { name, color, workspace_id } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
    if (String(name).trim().length > 50) return res.status(400).json({ error: 'Tag name too long (max 50)' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const id = uuidv4();
    try {
      db.prepare('INSERT INTO tags (id, name, color, workspace_id) VALUES (?, ?, ?, ?)').run(id, String(name).trim(), color || '#007aff', workspace_id);
    } catch (e) {
      if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Tag with this name already exists' });
      throw e;
    }
    res.json(db.prepare('SELECT * FROM tags WHERE id = ?').get(id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tags/:id', writeLimiter, (req, res) => {
  try {
    const tag = db.prepare('SELECT * FROM tags WHERE id = ?').get(req.params.id);
    if (!tag) return res.status(404).json({ error: 'Tag not found' });
    assertWorkspaceAccess(req.user.id, tag.workspace_id);
    const { name, color } = req.body || {};
    if (name === undefined && color === undefined) return res.status(400).json({ error: 'No fields to update' });
    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Tag name cannot be empty' });
      if (trimmed.length > 50) return res.status(400).json({ error: 'Tag name too long (max 50)' });
      try {
        db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(trimmed, req.params.id);
      } catch (e) {
        if (e.code === 'SQLITE_CONSTRAINT_UNIQUE' || (e.message && e.message.includes('UNIQUE'))) {
          return res.status(409).json({ error: 'A tag with this name already exists in this workspace' });
        }
        throw e;
      }
    }
    if (color !== undefined) {
      const colorVal = String(color).trim().slice(0, 30);
      db.prepare('UPDATE tags SET color = ? WHERE id = ?').run(colorVal, req.params.id);
    }
    res.json(db.prepare('SELECT * FROM tags WHERE id = ?').get(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tags/:id', writeLimiter, (req, res) => {
  try {
    const tag = db.prepare('SELECT * FROM tags WHERE id = ?').get(req.params.id);
    if (!tag) return res.status(404).json({ error: 'Tag not found' });
    assertWorkspaceAccess(req.user.id, tag.workspace_id);
    db.prepare('DELETE FROM tags WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/tasks/:id/tags', (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    res.json(db.prepare('SELECT t.* FROM tags t INNER JOIN task_tags tt ON tt.tag_id = t.id WHERE tt.task_id = ?').all(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tasks/:id/tags', writeLimiter, (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    const { tagIds } = req.body || {};
    if (!Array.isArray(tagIds)) return res.status(400).json({ error: 'tagIds array required' });
    const setTags = db.transaction(() => {
      db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(req.params.id);
      for (const tagId of tagIds) {
        const tag = db.prepare('SELECT id FROM tags WHERE id = ? AND workspace_id = ?').get(tagId, task.workspace_id);
        if (tag) db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id, workspace_id) VALUES (?, ?, ?)').run(req.params.id, tagId, task.workspace_id);
      }
    });
    setTags();
    res.json(db.prepare('SELECT t.* FROM tags t INNER JOIN task_tags tt ON tt.tag_id = t.id WHERE tt.task_id = ?').all(req.params.id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Time Entries ──────────────────────────────────────────────────────────

app.get('/api/tasks/:id/time-entries', (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    const rows = db.prepare(`
      SELECT te.*, u.name as user_name FROM time_entries te
      LEFT JOIN users u ON u.id = te.user_id
      WHERE te.task_id = ? ORDER BY te.started_at DESC`).all(req.params.id);
    const total = rows.reduce((s, r) => s + (r.duration_minutes || 0), 0);
    res.json({ entries: rows, total_minutes: total });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/:id/time-entries', writeLimiter, (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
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
    db.prepare('INSERT INTO time_entries (id, task_id, user_id, started_at, ended_at, duration_minutes, note, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, req.params.id, req.user.id, started_at, ended_at || null, durMins, note || '', task.workspace_id);
    res.json(db.prepare('SELECT te.*, u.name as user_name FROM time_entries te LEFT JOIN users u ON u.id = te.user_id WHERE te.id = ?').get(id));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/time-entries/:id', writeLimiter, (req, res) => {
  try {
    const entry = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(req.params.id);
    if (!entry) return res.status(404).json({ error: 'Time entry not found' });
    assertWorkspaceAccess(req.user.id, entry.workspace_id);
    db.prepare('DELETE FROM time_entries WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Subtasks ──────────────────────────────────────────────────────────────

app.get('/api/tasks/:id/subtasks', (req, res) => {
  try {
    const task = db.prepare('SELECT id, workspace_id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    assertWorkspaceAccess(req.user.id, task.workspace_id);
    res.json(db.prepare('SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY sort_order, task_number').all(req.params.id).map(parseTaskRow));
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Activity Log ──────────────────────────────────────────────────────────

app.get('/api/activity', (req, res) => {
  try {
    const { workspace_id, entity_id, limit = '50', offset = '0' } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const lim = Math.min(parseInt(limit, 10) || 50, 200);
    const off = parseInt(offset, 10) || 0;
    let query = 'SELECT * FROM activity_log WHERE workspace_id = ?';
    const params = [workspace_id];
    if (entity_id) { query += ' AND entity_id = ?'; params.push(entity_id); }
    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(lim, off);
    const rows = db.prepare(query).all(...params);
    res.json({ rows, limit: lim, offset: off });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Import / Export ───────────────────────────────────────────────────────

app.get('/api/export/tasks', (req, res) => {
  try {
    const { workspace_id, format = 'json' } = req.query;
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    const tasks = db.prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY sort_order, task_number').all(workspace_id).map(parseTaskRow);
    if (format === 'csv') {
      const cols = ['task_number','title','priority','status','work_for','assignees','estimate_deadline','end_date','start_date','time_to_do','notes','result','description','external_links','created_at','updated_at'];
      const lines = [cols.join(',')];
      for (const t of tasks) {
        lines.push(cols.map(c => {
          const raw = String(t[c] || '');
          // Escape double-quotes, then strip newlines/carriage-returns so a single
          // CSV cell can never span multiple lines (RFC 4180 compliant escaping)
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

app.post('/api/import/tasks', writeLimiter, (req, res) => {
  try {
    const { workspace_id, tasks: importTasks } = req.body || {};
    if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
    assertWorkspaceAccess(req.user.id, workspace_id);
    if (!Array.isArray(importTasks) || importTasks.length === 0) {
      return res.status(400).json({ error: 'tasks array is required and must not be empty' });
    }
    if (importTasks.length > 1000) return res.status(400).json({ error: 'Max 1000 tasks per import' });

    const created = [];
    const insertMany = db.transaction(() => {
      // Compute starting counters once outside the loop to avoid N+1 MAX queries
      let nextNum = (db.prepare('SELECT COALESCE(MAX(task_number), 0) as m FROM tasks WHERE workspace_id = ?').get(workspace_id).m || 0) + 1;
      let nextOrd = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM tasks WHERE workspace_id = ?').get(workspace_id).m || 0) + 1;
      for (const t of importTasks) {
        if (!t.title || !String(t.title).trim()) continue;
        const id = uuidv4();
        const priority = VALID_PRIORITIES.has(t.priority) ? t.priority : 'Normal';
        const status = VALID_STATUSES.has(t.status) ? t.status : 'Todo';
        db.prepare(`INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, description, external_links, result, category_id, sort_order, custom_fields, start_date, start_time, end_time, reminders, workspace_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, '', '', '[]', ?)`).run(
          id, nextNum++, String(t.title).trim(), priority, status,
          t.time_to_do || '', t.work_for || '', t.assignees || '', t.notes || '',
          t.estimate_deadline || '', t.end_date || '', t.description || '',
          t.external_links || '', t.result || '', t.category_id || null,
          nextOrd++, t.start_date || vietnamDateStr(), workspace_id
        );
        created.push(id);
      }
    });
    insertMany();
    res.json({ success: true, imported: created.length, ids: created });
  } catch (err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── User Timezone & Email Settings ────────────────────────────────────────

app.get('/api/auth/profile/settings', (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.json({ timezone: 'Asia/Ho_Chi_Minh', email_notify: '' });
    const user = db.prepare('SELECT timezone, email_notify FROM users WHERE id = ?').get(req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/auth/profile/settings', writeLimiter, (req, res) => {
  try {
    if (req.user.id === '__api_token__') return res.status(403).json({ error: 'Not available for API token users' });
    const { timezone, email_notify } = req.body || {};
    const allowed = ['Africa/Abidjan','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Sao_Paulo','Europe/London','Europe/Paris','Europe/Berlin','Europe/Moscow','Asia/Dubai','Asia/Kolkata','Asia/Dhaka','Asia/Bangkok','Asia/Ho_Chi_Minh','Asia/Shanghai','Asia/Tokyo','Asia/Seoul','Australia/Sydney','Pacific/Auckland'];
    const updates = [];
    const params = [];
    if (timezone !== undefined) {
      if (!allowed.includes(timezone)) return res.status(400).json({ error: 'Invalid timezone' });
      updates.push('timezone = ?'); params.push(timezone);
    }
    if (email_notify !== undefined) {
      updates.push('email_notify = ?'); params.push(String(email_notify).slice(0, 200));
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    params.push(req.user.id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    res.json(db.prepare('SELECT timezone, email_notify FROM users WHERE id = ?').get(req.user.id));
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Send email notification via SMTP ─────────────────────────────────────

app.post('/api/notifications/test-email', writeLimiter, (req, res) => {
  try {
    const smtpHost = process.env.SMTP_HOST;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    if (!smtpHost || !smtpUser || !smtpPass) {
      return res.status(503).json({ error: 'SMTP not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS env vars.' });
    }
    const user = db.prepare('SELECT email, email_notify FROM users WHERE id = ?').get(req.user.id);
    const toEmail = user?.email_notify || user?.email;
    if (!toEmail) return res.status(400).json({ error: 'No email address configured for this user' });

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: smtpUser, pass: smtpPass },
    });
    transporter.sendMail({
      from: smtpUser,
      to: toEmail,
      subject: 'MaverNote — Test Email Notification',
      text: 'This is a test email from MaverNote. Your email notifications are working correctly.',
      html: '<p>This is a test email from <b>MaverNote</b>. Your email notifications are working correctly.</p>',
    }).then(() => res.json({ ok: true, to: toEmail }))
      .catch(e => res.status(500).json({ error: e.message }));
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// Patch task create/update to emit activity log entries
// ────────────────────────────────────────────────────────────────────────────
// Re-wrap POST /api/tasks and PUT /api/tasks/:id to log activity events.
// (These patches run in the existing handlers via express middleware chain;
//  instead we handle it inline by overriding the original route handlers above
//  and adding logActivity calls inline in those handlers.)
//
// The logActivity calls are added directly into the POST /api/tasks and
// PUT /api/tasks/:id handlers below as lightweight non-breaking additions.

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

startReminderScheduler();

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
