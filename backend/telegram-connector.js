/**
 * Telegram connector — per-user BotFather bots used to remote-control MaverNote.
 *
 * Isolation contract:
 *   Every DB lookup triggered by an incoming Telegram update is scoped to the
 *   connector's `user_id`. A message that hits user A's bot can never read or
 *   mutate user B's data — see processUpdate().
 *
 * Storage:
 *   Bot tokens are encrypted at rest using AES-256-GCM. The encryption key
 *   is derived from `TELEGRAM_TOKEN_KEY` (or `JWT_SECRET` as fallback).
 */

const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');
const { requireAuth } = require('./auth');

// ── Crypto ─────────────────────────────────────────────────────────────────

const KEY_MATERIAL =
  process.env.TELEGRAM_TOKEN_KEY ||
  process.env.JWT_SECRET ||
  'mavernote-telegram-dev-key-change-me';
if (KEY_MATERIAL === 'mavernote-telegram-dev-key-change-me') {
  // Warn but do not crash — existing bot tokens encrypted under the dev key would be
  // unreadable after a forced restart, and operators need time to set TELEGRAM_TOKEN_KEY.
  const level = process.env.NODE_ENV === 'production' ? 'error' : 'warn';
  console[level]('[SECURITY WARNING] Telegram bot tokens are encrypted with the hardcoded dev key. Set TELEGRAM_TOKEN_KEY (or JWT_SECRET) in .env before storing real bot tokens.');
}
const KEY = crypto.createHash('sha256').update(KEY_MATERIAL).digest();

function encryptToken(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decryptToken(b64) {
  try {
    const buf = Buffer.from(String(b64), 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// Masked display token, e.g. "123456789:AAEhB…Qw"
function maskToken(tok) {
  if (!tok) return '';
  const parts = String(tok).split(':');
  if (parts.length !== 2) return '****';
  const [botId, secret] = parts;
  return `${botId}:${secret.slice(0, 4)}…${secret.slice(-2)}`;
}

// ── Telegram API helpers ───────────────────────────────────────────────────

const TG_API = 'https://api.telegram.org';

async function tgCall(token, method, params = {}, { timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${TG_API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) {
      const err = new Error(data.description || `telegram ${method} failed`);
      err.tgCode = data.error_code;
      throw err;
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

async function sendMessage(token, chatId, text, extra = {}) {
  if (!text) return;
  // Telegram caps messages at 4096 chars
  const trimmed = String(text).length > 4000 ? String(text).slice(0, 3990) + '\n…' : String(text);
  return tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: trimmed,
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
    ...extra,
  }).catch((err) => {
    // Retry without markdown if parse failed
    if (/parse|entities/i.test(err.message)) {
      return tgCall(token, 'sendMessage', { chat_id: chatId, text: trimmed, disable_web_page_preview: true });
    }
    throw err;
  });
}

// ── Workspace / task helpers scoped by user_id ─────────────────────────────

async function listAccessibleWorkspaces(userId) {
  return db.queryAll(
    `SELECT w.id, w.name FROM workspaces w
     JOIN workspace_members wm ON wm.workspace_id = w.id
     WHERE wm.user_id = $1 ORDER BY w.created_at ASC`,
    [userId],
  );
}

async function ensureUserCanAccessWorkspace(userId, workspaceId) {
  if (!workspaceId) return null;
  const row = await db.queryOne(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [workspaceId, userId],
  );
  return row ? row.role : null;
}

async function pickDefaultWorkspace(connector) {
  if (connector.default_workspace_id) {
    const role = await ensureUserCanAccessWorkspace(connector.user_id, connector.default_workspace_id);
    if (role) return connector.default_workspace_id;
  }
  const list = await listAccessibleWorkspaces(connector.user_id);
  return list[0]?.id || null;
}

async function createSimpleTask(userId, workspaceId, title) {
  const id = uuidv4();
  const trimmed = String(title || '').trim().slice(0, 500);
  if (!trimmed) throw new Error('Empty title');
  // Inline next task_number + sort_order via workspace row lock.
  await db.transaction(async (client) => {
    await client.execute('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [workspaceId]);
    const n = await client.queryOne(
      'SELECT COALESCE(MAX(task_number), 0) + 1 AS next FROM tasks WHERE workspace_id = $1',
      [workspaceId],
    );
    const o = await client.queryOne(
      'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM tasks WHERE workspace_id = $1',
      [workspaceId],
    );
    await client.execute(
      `INSERT INTO tasks (id, task_number, title, priority, status, sort_order, workspace_id, assigned_user_ids, created_by)
       VALUES ($1, $2, $3, 'Normal', 'Todo', $4, $5, $6::jsonb, $7)`,
      [id, n.next, trimmed, o.next, workspaceId, JSON.stringify([userId]), userId || ''],
    );
  });
  return db.queryOne('SELECT id, task_number, title FROM tasks WHERE id = $1', [id]);
}

async function listOpenTasks(userId, workspaceId, { todayOnly = false, limit = 15 } = {}) {
  const params = [workspaceId, userId];
  let sql = `SELECT id, task_number, title, status, priority, start_date, estimate_deadline
             FROM tasks
             WHERE workspace_id = $1
               AND status <> 'Completed'
               AND (assigned_user_ids @> to_jsonb($2::text) OR assigned_user_ids = '[]'::jsonb)`;
  if (todayOnly) {
    // Asia/Ho_Chi_Minh date — caller passes UTC date; use DB NOW() for simplicity.
    sql += ` AND (
      start_date = to_char((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD')
      OR estimate_deadline = to_char((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD')
    )`;
  }
  sql += ` ORDER BY priority DESC, estimate_deadline NULLS LAST, task_number ASC LIMIT $3`;
  params.push(limit);
  return db.queryAll(sql, params);
}

async function completeTaskByNumber(userId, workspaceId, taskNumber) {
  const row = await db.queryOne(
    'SELECT id, title FROM tasks WHERE workspace_id = $1 AND task_number = $2',
    [workspaceId, taskNumber],
  );
  if (!row) return null;
  // Ensure the user has access to the workspace before mutating.
  const role = await ensureUserCanAccessWorkspace(userId, workspaceId);
  if (!role) return null;
  await db.execute(
    "UPDATE tasks SET status = 'Completed', updated_at = NOW() WHERE id = $1",
    [row.id],
  );
  return row;
}

// ── Command router ─────────────────────────────────────────────────────────

function formatTaskList(tasks) {
  if (!tasks.length) return '_No open tasks._';
  return tasks
    .map((t) => {
      const pri = t.priority === 'Important' ? '🔴' : t.priority === 'Low' ? '⚪' : '🟡';
      const due = t.estimate_deadline ? ` · 📅 ${t.estimate_deadline}` : '';
      return `${pri} *#${t.task_number}* ${escapeMd(t.title)}${due}`;
    })
    .join('\n');
}

function escapeMd(s) {
  return String(s || '').replace(/([_*`\[\]])/g, '\\$1');
}

const HELP_TEXT =
  `*MaverNote bot commands*\n\n` +
  '`/start`  – connection info\n' +
  '`/pair <code>`  – link this chat to your account\n' +
  '`/whoami`  – show linked account + workspace\n' +
  '`/workspaces`  – list accessible workspaces\n' +
  '`/use <id>`  – set default workspace for this bot\n' +
  '`/today`  – tasks scheduled today\n' +
  '`/tasks`  – open tasks\n' +
  '`/addtask <title>`  – create a task\n' +
  '`/done <number>`  – mark task #N completed\n' +
  '`/help`  – this message';

async function handlePair(connector, token, chatId, fromName, arg) {
  const code = String(arg || '').trim();
  if (!connector.pair_code) {
    await sendMessage(token, chatId, '⚠️ No active pair code. Regenerate one from the Connector page.');
    return;
  }
  if (!code || code !== connector.pair_code) {
    await sendMessage(token, chatId, '❌ Invalid pair code.');
    return;
  }
  await db.execute(
    `UPDATE telegram_connectors
     SET linked_chat_id = $1, linked_chat_name = $2, pair_code = '', updated_at = NOW()
     WHERE id = $3`,
    [chatId, fromName || '', connector.id],
  );
  await sendMessage(
    token,
    chatId,
    `✅ Linked! This chat now controls the *${escapeMd(connector.label || connector.bot_username)}* bot.\nSend /help for commands.`,
  );
}

async function processCommand(connector, token, message) {
  const chatId = message.chat?.id;
  const text = String(message.text || '').trim();
  if (!text) return;
  const fromName = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(' ') || message.from?.username || '';

  // Parse "/cmd@botname args"
  const m = text.match(/^\/([a-zA-Z0-9_]+)(?:@\w+)?\s*(.*)$/s);
  if (!m) return; // ignore non-command messages
  const cmd = m[1].toLowerCase();
  const arg = m[2];

  // ── Pre-link: only /start, /pair, /help allowed ───────────────────────
  if (!connector.linked_chat_id) {
    if (cmd === 'start' || cmd === 'help') {
      await sendMessage(
        token,
        chatId,
        `👋 Hi ${escapeMd(fromName) || 'there'}!\n\nThis bot is not linked yet. Open the *Connector* page in MaverNote and copy the 6-digit pair code, then send:\n\n\`/pair 123456\``,
      );
      return;
    }
    if (cmd === 'pair') {
      await handlePair(connector, token, chatId, fromName, arg);
      return;
    }
    await sendMessage(token, chatId, '🔒 Not linked yet. Send `/pair <code>` first.');
    return;
  }

  // ── Post-link: enforce chat_id match ──────────────────────────────────
  if (String(chatId) !== String(connector.linked_chat_id)) {
    // Silently ignore messages from other chats — do not leak user data.
    return;
  }

  switch (cmd) {
    case 'start':
    case 'help':
      await sendMessage(token, chatId, HELP_TEXT);
      return;

    case 'whoami': {
      const u = await db.queryOne('SELECT email, name FROM users WHERE id = $1', [connector.user_id]);
      const wsId = await pickDefaultWorkspace(connector);
      const ws = wsId ? await db.queryOne('SELECT name FROM workspaces WHERE id = $1', [wsId]) : null;
      await sendMessage(
        token,
        chatId,
        `👤 ${escapeMd(u?.name || u?.email || 'user')}\n📂 Workspace: ${escapeMd(ws?.name || '—')}`,
      );
      return;
    }

    case 'workspaces': {
      const list = await listAccessibleWorkspaces(connector.user_id);
      if (!list.length) {
        await sendMessage(token, chatId, '_No workspaces._');
        return;
      }
      const body = list
        .map((w, i) => `${i + 1}. *${escapeMd(w.name)}*  \`${w.id}\``)
        .join('\n');
      await sendMessage(token, chatId, `*Workspaces:*\n${body}\n\nSend \`/use <id>\` to set default.`);
      return;
    }

    case 'use': {
      const wsId = arg.trim();
      const role = await ensureUserCanAccessWorkspace(connector.user_id, wsId);
      if (!role) {
        await sendMessage(token, chatId, '❌ Workspace not found or no access.');
        return;
      }
      await db.execute(
        'UPDATE telegram_connectors SET default_workspace_id = $1, updated_at = NOW() WHERE id = $2',
        [wsId, connector.id],
      );
      const ws = await db.queryOne('SELECT name FROM workspaces WHERE id = $1', [wsId]);
      await sendMessage(token, chatId, `✅ Default workspace: *${escapeMd(ws?.name || wsId)}*`);
      return;
    }

    case 'today':
    case 'tasks': {
      const wsId = await pickDefaultWorkspace(connector);
      if (!wsId) {
        await sendMessage(token, chatId, '❌ No accessible workspace.');
        return;
      }
      const rows = await listOpenTasks(connector.user_id, wsId, { todayOnly: cmd === 'today' });
      const header = cmd === 'today' ? '*Today*' : '*Open tasks*';
      await sendMessage(token, chatId, `${header}\n${formatTaskList(rows)}`);
      return;
    }

    case 'addtask':
    case 'add': {
      const title = arg.trim();
      if (!title) {
        await sendMessage(token, chatId, 'Usage: `/addtask <title>`');
        return;
      }
      const wsId = await pickDefaultWorkspace(connector);
      if (!wsId) {
        await sendMessage(token, chatId, '❌ No accessible workspace.');
        return;
      }
      try {
        const task = await createSimpleTask(connector.user_id, wsId, title);
        await sendMessage(token, chatId, `✅ Created *#${task.task_number}* — ${escapeMd(task.title)}`);
      } catch (err) {
        await sendMessage(token, chatId, `❌ ${escapeMd(err.message || 'Failed to create task')}`);
      }
      return;
    }

    case 'done':
    case 'complete': {
      const n = parseInt(arg.trim(), 10);
      if (!Number.isFinite(n)) {
        await sendMessage(token, chatId, 'Usage: `/done <task_number>`');
        return;
      }
      const wsId = await pickDefaultWorkspace(connector);
      if (!wsId) {
        await sendMessage(token, chatId, '❌ No accessible workspace.');
        return;
      }
      const row = await completeTaskByNumber(connector.user_id, wsId, n);
      if (!row) {
        await sendMessage(token, chatId, `❌ Task #${n} not found.`);
        return;
      }
      await sendMessage(token, chatId, `✅ Completed *#${n}* — ${escapeMd(row.title)}`);
      return;
    }

    default:
      await sendMessage(token, chatId, `Unknown command \`/${cmd}\`. Send /help.`);
  }
}

async function processUpdate(connector, token, update) {
  try {
    if (update.message) {
      await processCommand(connector, token, update.message);
    } else if (update.edited_message) {
      // Ignore edits
    }
  } catch (err) {
    console.error('[telegram] processUpdate error:', err.message);
    await db.execute(
      'UPDATE telegram_connectors SET last_error = $1 WHERE id = $2',
      [String(err.message || '').slice(0, 500), connector.id],
    ).catch(() => {});
  }
}

// ── Long-polling worker ────────────────────────────────────────────────────

// Keyed by connector.id. Value: { stop: () => void }
const workers = new Map();

function startWorkerFor(connector) {
  if (workers.has(connector.id)) return;
  let stopped = false;
  const handle = { stop: () => { stopped = true; } };
  workers.set(connector.id, handle);

  (async () => {
    // Refetch the full row (including encrypted token) to start.
    const fresh = await db.queryOne(
      'SELECT * FROM telegram_connectors WHERE id = $1',
      [connector.id],
    );
    if (!fresh) { workers.delete(connector.id); return; }
    const token = decryptToken(fresh.bot_token_enc);
    if (!token) {
      await db.execute(
        "UPDATE telegram_connectors SET last_error = 'decrypt_failed', is_active = 0 WHERE id = $1",
        [fresh.id],
      );
      workers.delete(connector.id);
      return;
    }

    let offset = Number(fresh.last_update_id || 0) + 1;
    console.log(`[telegram] worker start id=${fresh.id} bot=@${fresh.bot_username}`);

    while (!stopped) {
      // Re-read the connector row so edits (linked_chat_id, default workspace…)
      // take effect without restarting the worker.
      const cur = await db.queryOne(
        'SELECT * FROM telegram_connectors WHERE id = $1 AND is_active = 1',
        [connector.id],
      );
      if (!cur) break;

      try {
        const updates = await tgCall(
          token,
          'getUpdates',
          { offset, timeout: 25, allowed_updates: ['message'] },
          { timeoutMs: 35000 },
        );
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          await processUpdate(cur, token, u);
        }
        if (updates.length) {
          await db.execute(
            'UPDATE telegram_connectors SET last_update_id = $1, last_error = $2, updated_at = NOW() WHERE id = $3',
            [offset - 1, '', cur.id],
          );
        }
      } catch (err) {
        const msg = String(err.message || '');
        console.error(`[telegram] poll error id=${cur.id}: ${msg}`);
        await db.execute(
          'UPDATE telegram_connectors SET last_error = $1 WHERE id = $2',
          [msg.slice(0, 500), cur.id],
        ).catch(() => {});
        // 401/404 (Unauthorized / bot deleted) → deactivate so we stop spinning.
        if (/401|unauthorized|404|not found/i.test(msg)) {
          await db.execute(
            'UPDATE telegram_connectors SET is_active = 0 WHERE id = $1',
            [cur.id],
          );
          break;
        }
        await new Promise((r) => setTimeout(r, 5000));
      }
    }

    workers.delete(connector.id);
    console.log(`[telegram] worker stop id=${connector.id}`);
  })().catch((err) => {
    workers.delete(connector.id);
    console.error('[telegram] worker crashed:', err);
  });

  return handle;
}

function stopWorker(id) {
  const h = workers.get(id);
  if (h) h.stop();
}

async function reconcileWorkers() {
  try {
    const rows = await db.queryAll(
      'SELECT id, user_id, bot_username, last_update_id FROM telegram_connectors WHERE is_active = 1',
    );
    const activeIds = new Set(rows.map((r) => r.id));
    // Stop workers whose connector is no longer active.
    for (const id of workers.keys()) {
      if (!activeIds.has(id)) stopWorker(id);
    }
    // Start missing workers.
    for (const r of rows) {
      if (!workers.has(r.id)) startWorkerFor(r);
    }
  } catch (err) {
    console.error('[telegram] reconcile error:', err.message);
  }
}

let reconcileTimer = null;

function startTelegramConnectorWorkers() {
  reconcileWorkers();
  reconcileTimer = setInterval(reconcileWorkers, 15000);
  console.log('[telegram] polling supervisor started (15s reconcile)');
}

function stopTelegramConnectorWorkers() {
  if (reconcileTimer) clearInterval(reconcileTimer);
  reconcileTimer = null;
  for (const id of Array.from(workers.keys())) stopWorker(id);
}

// ── REST routes ────────────────────────────────────────────────────────────

function sanitizeRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    label: row.label || '',
    bot_id: row.bot_id ? Number(row.bot_id) : null,
    bot_username: row.bot_username || '',
    bot_name: row.bot_name || '',
    token_preview: row.bot_token_enc ? maskToken(decryptToken(row.bot_token_enc) || '') : '',
    linked_chat_id: row.linked_chat_id ? Number(row.linked_chat_id) : null,
    linked_chat_name: row.linked_chat_name || '',
    pair_code: row.pair_code || '',
    default_workspace_id: row.default_workspace_id || null,
    is_active: !!row.is_active,
    last_error: row.last_error || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function randomPairCode() {
  // 6-digit numeric code for easy typing on phone.
  return String(crypto.randomInt(100000, 1000000));
}

function attachTelegramConnectorRoutes(app) {
  const BASE = '/api/connectors/telegram';

  app.get(BASE, requireAuth, async (req, res) => {
    try {
      const rows = await db.queryAll(
        'SELECT * FROM telegram_connectors WHERE user_id = $1 ORDER BY created_at DESC',
        [req.user.id],
      );
      res.json(rows.map(sanitizeRow));
    } catch (err) {
      console.error('[telegram] list error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post(BASE, requireAuth, async (req, res) => {
    try {
      const { bot_token, label, default_workspace_id } = req.body || {};
      if (!bot_token || typeof bot_token !== 'string' || !/^\d+:[\w-]{20,}$/.test(bot_token.trim())) {
        return res.status(400).json({ error: 'Invalid bot token format. Expected "123456789:ABC..."' });
      }
      const token = bot_token.trim();
      // Validate with Telegram getMe
      let me;
      try {
        me = await tgCall(token, 'getMe', {}, { timeoutMs: 10000 });
      } catch (err) {
        return res.status(400).json({ error: `Token rejected by Telegram: ${err.message}` });
      }
      // Enforce unique bot per installation (same bot can't be added twice across users).
      const existing = await db.queryOne(
        'SELECT id, user_id FROM telegram_connectors WHERE bot_id = $1',
        [me.id],
      );
      if (existing) {
        if (existing.user_id !== req.user.id) {
          return res.status(409).json({ error: 'This bot is already linked to another MaverNote account.' });
        }
        return res.status(409).json({ error: 'This bot is already added to your connectors.' });
      }
      if (default_workspace_id) {
        const ok = await ensureUserCanAccessWorkspace(req.user.id, default_workspace_id);
        if (!ok) return res.status(400).json({ error: 'No access to default workspace' });
      }
      const id = uuidv4();
      const pairCode = randomPairCode();
      await db.execute(
        `INSERT INTO telegram_connectors
          (id, user_id, label, bot_id, bot_username, bot_name, bot_token_enc, pair_code, default_workspace_id, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)`,
        [
          id,
          req.user.id,
          String(label || '').slice(0, 120),
          me.id,
          me.username || '',
          [me.first_name, me.last_name].filter(Boolean).join(' ') || me.username || '',
          encryptToken(token),
          pairCode,
          default_workspace_id || null,
        ],
      );
      const row = await db.queryOne('SELECT * FROM telegram_connectors WHERE id = $1', [id]);
      // Kick off worker immediately on this process (supervisor will also pick it up elsewhere).
      startWorkerFor(row);
      res.json(sanitizeRow(row));
    } catch (err) {
      console.error('[telegram] create error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.patch(`${BASE}/:id`, requireAuth, async (req, res) => {
    try {
      const row = await db.queryOne(
        'SELECT * FROM telegram_connectors WHERE id = $1 AND user_id = $2',
        [req.params.id, req.user.id],
      );
      if (!row) return res.status(404).json({ error: 'Not found' });
      const patch = req.body || {};
      const sets = [];
      const params = [];
      let idx = 1;
      if (typeof patch.label === 'string') {
        sets.push(`label = $${idx++}`); params.push(patch.label.slice(0, 120));
      }
      if (typeof patch.is_active === 'boolean') {
        sets.push(`is_active = $${idx++}`); params.push(patch.is_active ? 1 : 0);
      }
      if ('default_workspace_id' in patch) {
        const ws = patch.default_workspace_id || null;
        if (ws) {
          const ok = await ensureUserCanAccessWorkspace(req.user.id, ws);
          if (!ok) return res.status(400).json({ error: 'No access to workspace' });
        }
        sets.push(`default_workspace_id = $${idx++}`); params.push(ws);
      }
      if (!sets.length) return res.json(sanitizeRow(row));
      sets.push('updated_at = NOW()');
      params.push(req.params.id);
      await db.execute(
        `UPDATE telegram_connectors SET ${sets.join(', ')} WHERE id = $${idx}`,
        params,
      );
      const fresh = await db.queryOne('SELECT * FROM telegram_connectors WHERE id = $1', [req.params.id]);
      // Reconcile immediately if activation changed
      if (fresh.is_active && !workers.has(fresh.id)) startWorkerFor(fresh);
      if (!fresh.is_active) stopWorker(fresh.id);
      res.json(sanitizeRow(fresh));
    } catch (err) {
      console.error('[telegram] update error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post(`${BASE}/:id/regenerate-pair`, requireAuth, async (req, res) => {
    try {
      const row = await db.queryOne(
        'SELECT id FROM telegram_connectors WHERE id = $1 AND user_id = $2',
        [req.params.id, req.user.id],
      );
      if (!row) return res.status(404).json({ error: 'Not found' });
      const code = randomPairCode();
      await db.execute(
        `UPDATE telegram_connectors
         SET pair_code = $1, linked_chat_id = NULL, linked_chat_name = '', updated_at = NOW()
         WHERE id = $2`,
        [code, row.id],
      );
      const fresh = await db.queryOne('SELECT * FROM telegram_connectors WHERE id = $1', [row.id]);
      res.json(sanitizeRow(fresh));
    } catch (err) {
      console.error('[telegram] regen-pair error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post(`${BASE}/:id/test`, requireAuth, async (req, res) => {
    try {
      const row = await db.queryOne(
        'SELECT * FROM telegram_connectors WHERE id = $1 AND user_id = $2',
        [req.params.id, req.user.id],
      );
      if (!row) return res.status(404).json({ error: 'Not found' });
      if (!row.linked_chat_id) return res.status(400).json({ error: 'Not linked yet' });
      const token = decryptToken(row.bot_token_enc);
      if (!token) return res.status(500).json({ error: 'Token decrypt failed' });
      await sendMessage(token, row.linked_chat_id, '🔔 Test message from MaverNote.');
      res.json({ success: true });
    } catch (err) {
      console.error('[telegram] test error:', err.message);
      res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  app.delete(`${BASE}/:id`, requireAuth, async (req, res) => {
    try {
      const row = await db.queryOne(
        'SELECT id FROM telegram_connectors WHERE id = $1 AND user_id = $2',
        [req.params.id, req.user.id],
      );
      if (!row) return res.status(404).json({ error: 'Not found' });
      stopWorker(row.id);
      await db.execute('DELETE FROM telegram_connectors WHERE id = $1', [row.id]);
      res.json({ success: true });
    } catch (err) {
      console.error('[telegram] delete error:', err.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

/**
 * Push a notification to users' linked Telegram chats.
 *
 * Only users who paired a bot via @BotFather AND completed /pair (so
 * linked_chat_id is set) can receive anything — everyone else is skipped
 * silently, which is what makes this safe to call for every task.
 *
 * One user may have several connectors (e.g. personal + team bot); each linked
 * one gets the message. Failures are logged and swallowed per connector so a
 * single revoked bot token can never break a notification tick.
 *
 * @param {string[]} userIds  recipients
 * @param {string}   text     Markdown message body
 * @returns {Promise<number>} how many chats were delivered to
 */
async function notifyUsersViaTelegram(userIds, text) {
  const ids = [...new Set((userIds || []).map((v) => String(v || '')).filter(Boolean))];
  if (ids.length === 0 || !text) return 0;

  const rows = await db.queryAll(
    `SELECT id, user_id, bot_token_enc, linked_chat_id
       FROM telegram_connectors
      WHERE user_id = ANY($1::text[])
        AND is_active = 1
        AND linked_chat_id IS NOT NULL`,
    [ids],
  );
  if (rows.length === 0) return 0;

  let delivered = 0;
  for (const row of rows) {
    try {
      const token = decryptToken(row.bot_token_enc);
      if (!token) continue;
      await sendMessage(token, row.linked_chat_id, text);
      delivered++;
    } catch (err) {
      console.error(`[telegram] notify failed for connector ${row.id}:`, err.message);
    }
  }
  return delivered;
}

module.exports = {
  attachTelegramConnectorRoutes,
  startTelegramConnectorWorkers,
  stopTelegramConnectorWorkers,
  notifyUsersViaTelegram,
  escapeMd,
};
