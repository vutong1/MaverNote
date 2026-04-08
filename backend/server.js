require('dotenv').config();
const express = require('express');
const cors = require('cors');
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

if (AUTH_TOKEN) {
  app.use('/api', (req, res, next) => {
    if (isPublicPath(req.path)) return next();
    const auth = req.headers.authorization;
    if (!auth || auth !== `Bearer ${AUTH_TOKEN}`) {
      // Try JWT validation instead of failing immediately
      return requireAuth(req, res, next);
    }
    next();
  });
  console.log('[boot] Bearer token authentication enabled (JWT + API token)');
} else {
  // No AUTH_TOKEN — still require JWT for protected routes
  app.use('/api', (req, res, next) => {
    if (isPublicPath(req.path)) return next();
    return requireAuth(req, res, next);
  });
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

// ── Categories ──

const VALID_CAT_TYPES = new Set(['section', 'folder', 'project', 'document']);

app.get('/api/categories', (req, res) => {
  try {
    const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
    res.json(categories);
  } catch (err) {
    console.error('GET /api/categories error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/categories', (req, res) => {
  try {
    const { name, type, parent_id } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name is required' });
    if (String(name).trim().length > 200) return res.status(400).json({ error: 'Name too long (max 200 chars)' });
    const typeVal = type || 'project';
    if (!VALID_CAT_TYPES.has(typeVal)) return res.status(400).json({ error: `Invalid type: ${typeVal}` });
    if (parent_id) {
      const parentExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(parent_id);
      if (!parentExists) return res.status(400).json({ error: 'Parent category not found' });
    }
    const id = uuidv4();
    const insertCategory = db.transaction(() => {
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS ?').get(parent_id || null);
      db.prepare('INSERT INTO categories (id, name, type, parent_id, sort_order) VALUES (?, ?, ?, ?, ?)').run(id, name.trim(), typeVal, parent_id || null, maxOrder.next);
    });
    insertCategory();
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    res.json(cat);
  } catch (err) {
    console.error('POST /api/categories error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/categories/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found' });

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
        db.prepare('UPDATE tasks SET work_for = ? WHERE work_for = ?').run(req.body.name.trim(), existing.name);
      }
    });
    updateCategory();
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    res.json(cat);
  } catch (err) {
    console.error('PUT /api/categories/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/categories/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found' });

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
        db.prepare('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE work_for = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories)))').run(name);
        db.prepare('DELETE FROM tasks WHERE work_for = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories))').run(name);
      }

      db.prepare(`DELETE FROM categories WHERE id IN (${placeholders})`).run(...allIds);
    });
    deleteCategory();
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/categories/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Tasks ──

const VALID_STATUSES = new Set(['Completed', 'In process', 'Stalled', 'Todo']);
const VALID_PRIORITIES = new Set(['Important', 'Normal', 'Low']);

app.get('/api/tasks', (req, res) => {
  try {
    const { category_id, status, priority, search, work_for } = req.query;
    let query = 'SELECT * FROM tasks WHERE 1=1';
    const params = [];

    if (category_id) { query += ' AND category_id = ?'; params.push(category_id); }
    if (status) { query += ' AND status = ?'; params.push(status); }
    if (priority) { query += ' AND priority = ?'; params.push(priority); }
    if (work_for) { query += ' AND work_for = ?'; params.push(work_for); }
    if (search) {
      const searchTerm = String(search).slice(0, 200).replace(/[%_\\]/g, ch => `\\${ch}`);
      query += " AND title LIKE ? ESCAPE '\\'"; params.push(`%${searchTerm}%`);
    }

    query += ' ORDER BY sort_order, task_number';
    const tasks = db.prepare(query).all(...params).map(parseTaskRow);
    res.json(tasks);
  } catch (err) {
    console.error('GET /api/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/tasks/:id', (req, res) => {
  try {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json(parseTaskRow(task));
  } catch (err) {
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

app.post('/api/tasks', (req, res) => {
  try {
    const { title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, custom_fields, start_date, start_time, end_time, reminders } = req.body;
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Title is required' });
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
      const maxNum = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks').get();
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks').get();
      db.prepare(`
        INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, reminders)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, maxNum.next, title.trim(), priorityVal, statusVal, time_to_do || '', work_for || '', assignees || '', notes || '', estimate_deadline || '', end_date || '', overdueVal, documents || '', result || '', external_links || '', description || '', category_id || null, maxOrder.next, cfJson, autoStartDate, autoStartTime, end_time || '', remindersJson);
    });
    insertTask();
    addStorage(req.user.id, estimatedBytes);

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    res.json(parseTaskRow(task));
  } catch (err) {
    console.error('POST /api/tasks error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/tasks/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Task not found' });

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

    const fields = ['title', 'priority', 'status', 'time_to_do', 'work_for', 'assignees', 'notes', 'estimate_deadline', 'end_date', 'overdue', 'documents', 'result', 'external_links', 'description', 'category_id', 'sort_order', 'start_date', 'start_time', 'end_time'];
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
    res.json(parseTaskRow(task));
  } catch (err) {
    console.error('PUT /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/tasks/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Task not found' });
    const taskBytes = Buffer.byteLength(JSON.stringify(existing), 'utf8');
    db.prepare('DELETE FROM reminder_delivery_log WHERE task_id = ?').run(req.params.id);
    db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
    freeStorage(req.user.id, taskBytes);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/tasks/reorder', (req, res) => {
  try {
    const { taskIds } = req.body;
    if (!Array.isArray(taskIds)) return res.status(400).json({ error: 'taskIds array required' });
    if (taskIds.some(id => typeof id !== 'string')) return res.status(400).json({ error: 'taskIds must be an array of strings' });
    if (taskIds.length === 0) return res.json({ success: true });
    if (taskIds.length > 5000) return res.status(400).json({ error: 'Too many task IDs (max 5000)' });
    // Filter to only IDs that actually exist to avoid silent no-ops for invalid IDs
    const placeholders = taskIds.map(() => '?').join(',');
    const existingIds = new Set(
      db.prepare(`SELECT id FROM tasks WHERE id IN (${placeholders})`).all(...taskIds).map(r => r.id)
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
    console.error('POST /api/tasks/reorder error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Documents ──

app.get('/api/docs', (req, res) => {
  try {
    const { category_id, parent_id } = req.query;
    let query = 'SELECT * FROM docs WHERE 1=1';
    const params = [];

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
    console.error('GET /api/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/tree', (req, res) => {
  try {
    const { category_id } = req.query;
    let query = 'SELECT id, title, parent_id, category_id, sort_order, created_at, updated_at FROM docs';
    const params = [];
    if (category_id) { query += ' WHERE category_id = ?'; params.push(category_id); }
    query += ' ORDER BY sort_order, created_at';
    res.json(db.prepare(query).all(...params));
  } catch (err) {
    console.error('GET /api/docs/tree error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id', (req, res) => {
  try {
    const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    res.json(doc);
  } catch (err) {
    console.error('GET /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/docs/:id/children', (req, res) => {
  try {
    res.json(db.prepare('SELECT * FROM docs WHERE parent_id = ? ORDER BY sort_order, created_at').all(req.params.id));
  } catch (err) {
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
    const breadcrumbs = stmtDocBreadcrumbs.all(req.params.id);
    if (breadcrumbs.length === 0) return res.status(404).json({ error: 'Document not found' });
    res.json(breadcrumbs);
  } catch (err) {
    console.error('GET /api/docs/:id/breadcrumbs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/docs', (req, res) => {
  try {
    const { title, content, parent_id, category_id } = req.body;
    if (title !== undefined && String(title).length > 500) {
      return res.status(400).json({ error: 'Title too long (max 500 chars)' });
    }
    if (parent_id) {
      const parentExists = db.prepare('SELECT id FROM docs WHERE id = ?').get(parent_id);
      if (!parentExists) return res.status(400).json({ error: 'Parent document not found' });
    }
    if (category_id) {
      const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(category_id);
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
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS ?').get(parent_id || null);
      db.prepare('INSERT INTO docs (id, title, content, parent_id, category_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, title || 'Untitled', content || '', parent_id || null, category_id || null, maxOrder.next);
    });
    insertDoc();
    addStorage(req.user.id, estimatedDocBytes);
    res.json(db.prepare('SELECT * FROM docs WHERE id = ?').get(id));
  } catch (err) {
    console.error('POST /api/docs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/docs/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT id, content FROM docs WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Document not found' });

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
    console.error('PUT /api/docs/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/docs/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT id FROM docs WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Document not found' });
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

function loadTasksForCategory(categoryId) {
  let tasks = [];
  let categoryName = 'All Tasks';
  if (categoryId) {
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId);
    if (cat) {
      categoryName = cat.name;
      if (cat.type === 'project') {
        tasks = db.prepare('SELECT * FROM tasks WHERE work_for = ? ORDER BY sort_order, task_number').all(cat.name).map(parseTaskRow);
      } else {
        tasks = db.prepare('SELECT * FROM tasks WHERE category_id = ? ORDER BY sort_order, task_number').all(categoryId).map(parseTaskRow);
      }
    }
  } else {
    tasks = db.prepare('SELECT * FROM tasks ORDER BY sort_order, task_number').all().map(parseTaskRow);
  }
  return { tasks, categoryName };
}

app.post('/api/shares', (req, res) => {
  try {
    const { category_id, doc_id, scope, mode, is_public } = req.body;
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
    db.prepare('INSERT INTO shares (id, category_id, doc_id, scope, mode, is_public) VALUES (?, ?, ?, ?, ?, ?)').run(id, category_id || null, doc_id || null, scopeVal, modeVal, isPublicVal);
    const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(id);
    res.json(share);
  } catch (err) {
    console.error('POST /api/shares error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/shares', (req, res) => {
  try {
    const { category_id, doc_id } = req.query;
    if (doc_id) {
      return res.json(db.prepare('SELECT * FROM shares WHERE doc_id = ?').all(doc_id));
    }
    if (category_id) {
      return res.json(db.prepare('SELECT * FROM shares WHERE category_id = ? AND doc_id IS NULL').all(category_id));
    }
    if (req.query.category_id === '' || req.query.all_tasks === '1') {
      return res.json(db.prepare('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL').all());
    }
    res.json(db.prepare('SELECT * FROM shares').all());
  } catch (err) {
    console.error('GET /api/shares error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/shares/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT id FROM shares WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Share not found' });
    db.prepare('DELETE FROM shares WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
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

    const { tasks, categoryName } = loadTasksForCategory(share.category_id);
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
    const row = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'In process' THEN 1 ELSE 0 END) as inProgress,
        SUM(CASE WHEN status = 'Stalled' THEN 1 ELSE 0 END) as stalled
      FROM tasks
    `).get();
    res.json({ total: row.total, completed: row.completed, inProgress: row.inProgress, stalled: row.stalled });
  } catch (err) {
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

app.put('/api/ai/config', (req, res) => {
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
