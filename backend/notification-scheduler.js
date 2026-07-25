const schedule = require('node-schedule');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { queryOne, queryAll, execute } = require('./database');
const { parseRemindersJson } = require('./task-parse');
const { requireAuth, requireAdmin, jwtTokenVersionMatches } = require('./auth');
const { loadEmailSettings, saveEmailSettings } = require('./email');
const { sendEmailEvent, isEmailEventEnabled } = require('./email-events');
const { notifyUsersViaTelegram, escapeMd } = require('./telegram-connector');

const JWT_SECRET = process.env.JWT_SECRET || 'mavernote-jwt-secret-change-me';
const COOKIE_NAME = 'auth_token';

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

async function verifySseToken(token) {
  if (!token) return null;
  if (process.env.AUTH_TOKEN && token === process.env.AUTH_TOKEN) return { id: '__api_token__', role: 'admin' };
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await queryOne('SELECT id, approved, role, token_version FROM users WHERE id = $1', [decoded.sub]);
    if (!user) return null;
    if (!user.approved && user.role !== 'admin') return null;
    if (!jwtTokenVersionMatches(decoded, user)) return null;
    return user;
  } catch { return null; }
}

const VN_TZ = 'Asia/Ho_Chi_Minh';
/** @type {Map<object, { userId: string, workspaceIds: Set<string> }>} */
const sseClients = new Map();
let reminderScheduleJob = null;
let lastReminderTickAt = null;
let lastReminderTickError = null;
let lastDeadlineTickAt = null;
let lastDeadlineTickError = null;

const vnMinutePartsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

async function getSetting(key, defaultVal = '') {
  const row = await queryOne('SELECT value FROM app_settings WHERE key = $1', [key]);
  return row ? row.value : defaultVal;
}

async function setSetting(key, value) {
  await execute(
    'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
    [key, value]
  );
}

function broadcastSse(payload, targetWorkspaceId) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const [res, meta] of sseClients) {
    try {
      if (!targetWorkspaceId || meta.workspaceIds.has(targetWorkspaceId)) {
        res.write(data);
      }
    } catch (_) { sseClients.delete(res); }
  }
}

function currentVnMinuteKey() {
  const parts = vnMinutePartsFmt.formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

function vnKeyFromUtcMs(ms) {
  const s = new Date(ms).toLocaleString('sv-SE', { timeZone: VN_TZ });
  return s.slice(0, 16).replace(' ', 'T');
}

function absoluteReminderMinuteKey(rem) {
  if (!rem.date || !rem.time) return null;
  let y, m, d;
  if (rem.date.includes('-')) { const a = rem.date.split('-'); y = a[0]; m = a[1]; d = a[2]; }
  else if (rem.date.includes('/')) { const a = rem.date.split('/'); d = a[0]; m = a[1]; y = a[2]; }
  else return null;
  const [hh, mi] = String(rem.time).split(':');
  return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}T${String(hh).padStart(2,'0')}:${String(mi).padStart(2,'0')}`;
}

function dmyTimeToMsVN(dmy, hm) {
  if (!dmy || typeof dmy !== 'string') return null;
  const p = dmy.split('/');
  if (p.length !== 3) return null;
  const dd = Number(p[0]), mm = Number(p[1]), yyyy = Number(p[2]);
  if (!Number.isFinite(dd) || !Number.isFinite(mm) || !Number.isFinite(yyyy)) return null;
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return null;
  // Reject impossible calendar dates (31/02 etc.) — JS would silently roll them
  // into the next month, firing reminders on a day the user never picked.
  const chk = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (chk.getUTCMonth() !== mm - 1 || chk.getUTCDate() !== dd) return null;
  const t = hm && /^\d{1,2}:\d{2}/.test(String(hm)) ? String(hm) : '18:00';
  const [H, M] = t.split(':').map(Number);
  const iso = `${yyyy}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')}T${String(H).padStart(2,'0')}:${String(M).padStart(2,'0')}:00+07:00`;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function relativeAnchorDmy(task) {
  return (task.estimate_deadline || task.end_date || task.start_date || '').trim() || null;
}
function relativeAnchorTime(task) {
  if (task.estimate_deadline || task.end_date) return task.end_time && /^\d{1,2}:\d{2}/.test(String(task.end_time)) ? String(task.end_time) : '18:00';
  return task.start_time && /^\d{1,2}:\d{2}/.test(String(task.start_time)) ? String(task.start_time) : '09:00';
}
function relativeFireMinuteKey(task, rem) {
  const off = Number(rem.offsetMinutes ?? rem.offsetminutes) || 60;
  const dmy = relativeAnchorDmy(task);
  if (!dmy) return null;
  const ms = dmyTimeToMsVN(dmy, relativeAnchorTime(task));
  if (ms == null) return null;
  return vnKeyFromUtcMs(ms - off * 60 * 1000);
}

/**
 * Which user IDs should be told about this task.
 *
 * Both the assignees AND the creator — the creator owns the outcome and wants to
 * know a deadline is closing even when someone else does the work (the
 * Jira/Asana model). With nobody assigned, the creator is the only recipient.
 *
 * Channel-agnostic: email and Telegram both start here so they can never drift
 * apart on who counts as a recipient.
 *
 * `fallbackIds` (typically the workspace owners) is used only when the task has
 * neither assignees nor a recorded creator — legacy rows created before
 * tasks.created_by existed would otherwise be silently unnotifiable forever.
 *
 * @returns {string[]} de-duplicated user IDs
 */
function resolveTaskRecipientIds(task, fallbackIds = []) {
  const assignedIds = Array.isArray(task.assigned_user_ids) ? task.assigned_user_ids : [];
  const ids = assignedIds.map((id) => String(id)).filter(Boolean);
  if (task.created_by) ids.push(String(task.created_by));
  const unique = [...new Set(ids)];
  if (unique.length > 0) return unique;
  return [...new Set(fallbackIds.map((id) => String(id)).filter(Boolean))];
}

/**
 * Resolve recipient email addresses for a task.
 *
 * `emailMap` is Map<userId, notifyEmail> for the task's workspace, so a creator
 * who has since left the workspace (or whose account is gone) resolves to nothing.
 * Deduped by address, so a creator who assigned themselves gets one email, not two.
 *
 * @returns {string[]} de-duplicated recipient addresses
 */
function resolveTaskRecipients(task, emailMap, fallbackIds = []) {
  if (!emailMap || emailMap.size === 0) return [];
  return [...new Set(resolveTaskRecipientIds(task, fallbackIds).map((id) => emailMap.get(id)).filter(Boolean))];
}

/** Frontend URL used for deep links in Telegram messages. */
const APP_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

/**
 * Send a task notification to recipients' linked Telegram chats.
 *
 * Mirrors the email path: same recipients (assignees + creator), same gating on
 * the email-event toggle, so enabling/disabling an event controls both channels.
 * Users without a paired bot are skipped inside notifyUsersViaTelegram.
 *
 * Never throws — Telegram is a best-effort side channel and must not be able to
 * abort a notification tick or block the email that accompanies it.
 */
async function sendTelegramTaskAlert(task, text, fallbackIds = []) {
  try {
    const userIds = resolveTaskRecipientIds(task, fallbackIds);
    if (userIds.length === 0) return 0;
    return await notifyUsersViaTelegram(userIds, text);
  } catch (err) {
    console.error('[notifications] telegram alert failed:', err.message);
    return 0;
  }
}

/** Per-tier heading for the default deadline Telegram messages. */
const DEADLINE_TG_HEADINGS = {
  '3d': '🟡 *Deadline in 3 days*',
  '1d': '🟠 *Deadline tomorrow*',
  '6h': '🔴 *Deadline in 6 hours*',
  due: '🚨 *Task is now due*',
  overdue: '❗ *Task overdue*',
};

/** Message for the default deadline tiers (3d / 1d / 6h / due / overdue). */
function buildDeadlineTelegramText(task, tier) {
  const deadline = task.end_time ? `${task.deadline} ${task.end_time}` : task.deadline;
  const lines = [
    DEADLINE_TG_HEADINGS[tier.key] || DEADLINE_TG_HEADINGS.due,
    '',
    `*${escapeMd(task.title)}*`,
  ];
  if (task.workspace_name) lines.push(`Workspace: ${escapeMd(task.workspace_name)}`);
  lines.push(`🗓 Due: ${escapeMd(deadline)}`);
  lines.push('', APP_URL);
  return lines.join('\n');
}

/** Message for a user-configured reminder from the Reminders column. */
function buildReminderTelegramText(task, workspaceName) {
  const deadline = task.estimate_deadline || task.end_date || '';
  const lines = ['🔔 *Task reminder*', '', `*${escapeMd(task.title)}*`];
  if (workspaceName) lines.push(`Workspace: ${escapeMd(workspaceName)}`);
  if (deadline) lines.push(`🗓 Due: ${escapeMd(task.end_time ? `${deadline} ${task.end_time}` : deadline)}`);
  lines.push('', APP_URL);
  return lines.join('\n');
}

function inferReminderType(rem) {
  if (rem.type) return rem.type;
  if (rem.date && rem.time) return 'absolute';
  if (rem.offsetMinutes != null || rem.offsetminutes != null) return 'relative';
  if (rem.intervalMinutes != null || rem.intervalminutes != null) return 'nagging';
  if (rem.placeName || (typeof rem.lat === 'number' && typeof rem.lng === 'number')) return 'location';
  return null;
}
function stableReminderId(rem, index) { return (rem.id && String(rem.id).trim()) || `i${index}`; }

async function evaluateReminder(task, rem, remIndex, nowKey, firedAtMs, maxNag) {
  if (rem.isDismissed) return null;
  const rid = stableReminderId(rem, remIndex);
  const type = inferReminderType(rem);
  if (!type || type === 'location') return null;

  if (type === 'absolute') {
    const rk = absoluteReminderMinuteKey(rem);
    if (!rk || rk !== nowKey) return null;
    const dedupe = `abs:${rid}:${rk}`;
    const exists = await queryOne('SELECT 1 AS x FROM reminder_delivery_log WHERE task_id = $1 AND reminder_id = $2 AND dedupe_key = $3 LIMIT 1', [task.id, rid, dedupe]);
    if (exists) return null;
    return { dedupe, rid };
  }
  if (type === 'relative') {
    const rk = relativeFireMinuteKey(task, rem);
    if (!rk || rk !== nowKey) return null;
    const dedupe = `rel:${rid}:${rk}`;
    const exists = await queryOne('SELECT 1 AS x FROM reminder_delivery_log WHERE task_id = $1 AND reminder_id = $2 AND dedupe_key = $3 LIMIT 1', [task.id, rid, dedupe]);
    if (exists) return null;
    return { dedupe, rid };
  }
  if (type === 'nagging') {
    const intervalMs = (Number(rem.intervalMinutes ?? rem.intervalminutes) || 10) * 60 * 1000;
    const stats = await queryOne("SELECT COUNT(*) AS n, COALESCE(MAX(fired_at_ms), 0) AS last_ms FROM reminder_delivery_log WHERE task_id = $1 AND reminder_id = $2 AND dedupe_key LIKE 'nag:%'", [task.id, rid]);
    const n = Number(stats?.n ?? 0);
    const lastMs = Number(stats?.last_ms ?? 0);
    if (n >= maxNag) return null;
    if (lastMs && firedAtMs - lastMs < intervalMs) return null;
    return { dedupe: `nag:${uuidv4()}`, rid };
  }
  return null;
}

/** Paginate DISTINCT workspace_id so >1000 workspaces are all processed. */
const REMINDER_WS_BATCH = 500;
async function forEachWorkspaceWithOpenReminders(fn) {
  let offset = 0;
  for (;;) {
    const wsRows = await queryAll(
      `SELECT DISTINCT workspace_id FROM tasks WHERE status != 'Completed' AND reminders IS NOT NULL AND reminders != '[]'::jsonb ORDER BY workspace_id LIMIT $1 OFFSET $2`,
      [REMINDER_WS_BATCH, offset]
    );
    if (!wsRows.length) break;
    for (const ws of wsRows) {
      await fn(ws.workspace_id);
    }
    offset += wsRows.length;
    if (wsRows.length < REMINDER_WS_BATCH) break;
  }
}

async function aggregateActiveReminderStats() {
  const byType = { absolute: 0, relative: 0, location: 0, nagging: 0, unknown: 0 };
  let totalActive = 0;
  let tasksWithReminders = 0;
  await forEachWorkspaceWithOpenReminders(async (wsId) => {
    const rows = await queryAll("SELECT reminders FROM tasks WHERE workspace_id = $1 AND status != 'Completed' AND reminders IS NOT NULL AND reminders != '[]'::jsonb LIMIT 10000", [wsId]);
    tasksWithReminders += rows.length;
    for (const row of rows) {
      const arr = parseRemindersJson(row.reminders);
      for (const rem of arr) {
        if (!rem || rem.isDismissed) continue;
        totalActive++;
        const t = inferReminderType(rem);
        if (t && byType[t] !== undefined) byType[t]++;
        else byType.unknown++;
      }
    }
  });
  return { tasksWithReminders, totalActive, byType };
}

async function loadSettingsTick() {
  const rows = await queryAll("SELECT key, value FROM app_settings WHERE key IN ('webhook_url', 'webhook_secret', 'max_nag_loops', 'email_enabled')");
  const m = { webhook_url: '', webhook_secret: '', max_nag_loops: '10', email_enabled: '0' };
  for (const r of rows) { if (r.key in m) m[r.key] = r.value; }
  return m;
}

function buildPayload(task, reminder, event) {
  return { event, timestamp: new Date().toISOString(), task: { id: task.id, title: task.title, status: task.status, estimate_deadline: task.estimate_deadline, end_date: task.end_date, work_for: task.work_for }, reminder };
}

function isPrivateIP(ip) {
  // RFC1918 + loopback + link-local + CGNAT (100.64.0.0/10) + IPv6 private
  if (/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.|169\.254\.)/.test(ip)) return true;
  if (/^(::1|::ffff:127\.|fe80:|fc00:|fd00:)/.test(ip)) return true;
  // CGNAT range 100.64.0.0/10 (100.64.x.x – 100.127.x.x)
  const m = ip.match(/^100\.(\d+)\./);
  if (m) {
    const second = parseInt(m[1], 10);
    if (second >= 64 && second <= 127) return true;
  }
  return false;
}

async function postWebhook(url, secret, body) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) return;
  
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    
    // Block localhost, internal domains
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') ||
        host === 'metadata.google.internal' || host.startsWith('[')) {
      console.warn('[notifications] Webhook blocked: private hostname', host);
      return;
    }
    
    // Check if hostname is already an IP address
    if (/^[\d.:]+$/.test(host)) {
      if (isPrivateIP(host)) {
        console.warn('[notifications] Webhook blocked: private IP', host);
        return;
      }
    } else {
      // Resolve DNS and check all resolved IPs to prevent DNS rebinding
      const dns = require('dns').promises;
      let addresses = [];
      try {
        addresses = await dns.resolve4(host);
      } catch {
        try {
          addresses = await dns.resolve6(host);
        } catch {
          console.warn('[notifications] Webhook blocked: DNS resolution failed', host);
          return;
        }
      }
      
      // Check if any resolved IP is private
      for (const ip of addresses) {
        if (isPrivateIP(ip)) {
          console.warn('[notifications] Webhook blocked: resolves to private IP', ip);
          return;
        }
      }
    }
  } catch (err) {
    console.error('[notifications] Webhook validation error:', err);
    return;
  }
  
  const raw = JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'MaverNote-Webhook/1.0' };
  if (secret) headers['X-Maver-Signature'] = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 12000);
  try {
    // Use redirect: 'manual' to prevent SSRF via open-redirect chains
    const res = await fetch(url.trim(), { method: 'POST', headers, body: raw, signal: ac.signal, redirect: 'manual' });
    if (res.type === 'opaqueredirect') {
      console.warn('[notifications] Webhook blocked: server returned a redirect (possible SSRF)');
      return;
    }
    await res.text(); // Consume response to release connection
  } catch (e) {
    console.error('[notifications] Webhook POST failed:', e.message || e);
  } finally {
    clearTimeout(t);
  }
}

let _reminderTickRunning = false;

const ADVISORY_LOCK_REMINDER_KEY = 872364219;
const ADVISORY_LOCK_DEADLINE_KEY  = 872364220;

async function runReminderTick() {
  if (_reminderTickRunning) { console.warn('[notifications] Previous tick still running, skipping'); return; }
  let lockHeld = false;
  try {
    const lockRow = await queryOne('SELECT pg_try_advisory_lock($1) AS ok', [ADVISORY_LOCK_REMINDER_KEY]);
    if (!lockRow?.ok) {
      console.log('[notifications] Another instance holds the reminder advisory lock; skipping tick');
      return;
    }
    lockHeld = true;
  } catch (e) {
    console.error('[notifications] Advisory lock failed:', e.message);
    return;
  }
  _reminderTickRunning = true;
  try {
    const settings = await loadSettingsTick();
    const url = (settings.webhook_url || '').trim();
    const secret = settings.webhook_secret || '';
    const maxNag = Math.max(1, Math.min(100, Number(settings.max_nag_loops) || 10));
    const emailEnabled = settings.email_enabled === '1';
    const nowKey = currentVnMinuteKey();
    const firedAtMs = Date.now();
    await forEachWorkspaceWithOpenReminders(async (wsId) => {
      const [rows, wsRow, emailMembers, ownerRows] = await Promise.all([
        queryAll("SELECT id, title, status, estimate_deadline, end_date, end_time, work_for, start_date, start_time, reminders, assigned_user_ids, created_by FROM tasks WHERE workspace_id = $1 AND status != 'Completed' AND reminders IS NOT NULL AND reminders != '[]'::jsonb LIMIT 10000", [wsId]),
        queryOne('SELECT name FROM workspaces WHERE id = $1', [wsId]),
        emailEnabled
          ? queryAll("SELECT u.id, COALESCE(NULLIF(u.email_notify, ''), u.email) AS notify_email FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = $1 AND (u.email_notify != '' OR u.email != '')", [wsId])
          : Promise.resolve([]),
        queryAll("SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'", [wsId]),
      ]);
      const wsName = wsRow?.name || '';
      /** Recipient fallback for tasks with no assignees and no recorded creator. */
      const ownerIds = ownerRows.map((r) => r.user_id);
      /** Map<userId, notify_email (email_notify fallback to login email)> for fast lookup */
      const memberEmailMap = new Map(emailMembers.map((m) => [m.id, m.notify_email]));

      for (const row of rows) {
        const task = { id: row.id, title: row.title, status: row.status, estimate_deadline: row.estimate_deadline, end_date: row.end_date, end_time: row.end_time, work_for: row.work_for, start_date: row.start_date, start_time: row.start_time };
        const reminders = parseRemindersJson(row.reminders);
        if (reminders.length === 0) continue;
        for (let index = 0; index < reminders.length; index++) {
          const rem = reminders[index];
          const plan = await evaluateReminder(task, rem, index, nowKey, firedAtMs, maxNag);
          if (!plan) continue;
          const payload = buildPayload(task, rem, 'reminder');
          await execute('INSERT INTO reminder_delivery_log (id, task_id, reminder_id, dedupe_key, fired_at_ms) VALUES ($1,$2,$3,$4,$5)', [uuidv4(), task.id, plan.rid, plan.dedupe, firedAtMs]);
          broadcastSse({ type: 'reminder', title: 'Task reminder', body: task.title, taskId: task.id, reminderId: rem.id || plan.rid }, wsId);
          void postWebhook(url, secret, payload);
          // Telegram runs independently of email: a user may have a paired bot
          // without a notify address, and vice versa.
          void sendTelegramTaskAlert(row, buildReminderTelegramText(row, wsName), ownerIds);
          // Email assigned users who have email_notify configured
          if (emailEnabled && memberEmailMap.size > 0) {
            try {
              const recipients = resolveTaskRecipients(row, memberEmailMap, ownerIds);
              if (recipients.length > 0) {
                // dmyTimeToMsVN, not Date.parse: these are DD/MM/YYYY strings,
                // which Date.parse reads as US MM/DD (or NaN for day > 12).
                const deadlineInstant = dmyTimeToMsVN(task.estimate_deadline, task.end_time);
                const eventKey = deadlineInstant != null && deadlineInstant < Date.now()
                  ? 'task.overdue'
                  : 'task.due_soon';
                void sendEmailEvent(eventKey, {
                  to: recipients,
                  template: 'taskReminder',
                  data: { taskTitle: task.title, workspaceName: wsName, deadline: task.estimate_deadline || task.end_date || '' },
                });
              }
            } catch (emailErr) {
              console.error('[notifications] reminder email error:', emailErr.message);
            }
          }
        }
      }
    });
    lastReminderTickAt = Date.now();
    lastReminderTickError = null;
  } catch (err) {
    lastReminderTickError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    _reminderTickRunning = false;
    if (lockHeld) {
      try {
        await queryOne('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_REMINDER_KEY]);
      } catch (e) {
        console.error('[notifications] Advisory unlock failed:', e.message);
      }
    }
  }
}

function attachNotificationRoutes(app) {
  app.get('/api/reminders/location-feed', requireAuth, async (req, res) => {
    try {
      const { workspace_id } = req.query;
      if (!workspace_id) return res.status(400).json({ error: 'workspace_id is required' });
      
      const member = await queryOne(
        'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [workspace_id, req.user.id]
      );
      if (!member && req.user.id !== '__api_token__') return res.status(403).json({ error: 'Workspace access denied' });
      
      const rows = await queryAll("SELECT id, title, reminders FROM tasks WHERE workspace_id = $1 AND status != 'Completed' AND reminders IS NOT NULL AND reminders != '[]'::jsonb LIMIT 10000", [workspace_id]);
      
      const out = [];
      for (const row of rows) {
        const reminders = parseRemindersJson(row.reminders);
        const hasLoc = reminders.some(r => r && inferReminderType(r) === 'location' && typeof r.lat === 'number' && typeof r.lng === 'number' && Number.isFinite(r.lat) && Number.isFinite(r.lng));
        if (hasLoc) out.push({ id: row.id, title: row.title, reminders });
      }
      res.json(out);
    } catch (err) { console.error('GET /api/reminders/location-feed', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  const MAX_SSE_CLIENTS = 500;
  app.get('/api/notifications/stream', async (req, res) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      return res.status(503).json({ error: 'SSE server at capacity, please try again later' });
    }
    const token = parseCookieToken(req.headers.cookie);
    const sseUser = await verifySseToken(token);
    if (!sseUser) return res.status(401).json({ error: 'Authentication required' });
    const userWorkspaces = await queryAll(
      'SELECT workspace_id FROM workspace_members WHERE user_id = $1', [sseUser.id]
    );
    const workspaceIds = new Set(userWorkspaces.map(r => r.workspace_id));
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Do NOT set Transfer-Encoding manually — Express/Node handles chunked encoding
    // automatically for HTTP/1.1. Setting it explicitly in a Nginx HTTP/2 proxy chain
    // triggers ERR_HTTP2_PROTOCOL_ERROR because HTTP/2 forbids Transfer-Encoding.
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    sseClients.set(res, { userId: sseUser.id, workspaceIds });
    res.write(`data: ${JSON.stringify({ type: 'connected', t: Date.now() })}\n\n`);
    // 15 s keepalive — well under the typical 60 s Nginx proxy_read_timeout.
    const keep = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) { clearInterval(keep); sseClients.delete(res); } }, 15000);
    req.on('close', () => { clearInterval(keep); sseClients.delete(res); });
    req.socket?.on('error', () => { clearInterval(keep); sseClients.delete(res); });
    res.on('error', () => { clearInterval(keep); sseClients.delete(res); });
  });

  app.get('/api/settings/notifications', requireAdmin, async (req, res) => {
    try {
      const webhookUrl = await getSetting('webhook_url', '');
      const hasSecret = Boolean(await getSetting('webhook_secret', ''));
      const maxNagLoops = Number(await getSetting('max_nag_loops', '10')) || 10;
      const emailSettings = await loadEmailSettings();
      res.json({
        webhookUrl,
        webhookSecretSet: hasSecret,
        maxNagLoops: Math.max(1, Math.min(100, maxNagLoops)),
        emailEnabled: emailSettings.enabled,
        emailProvider: emailSettings.provider,
        emailFromName: emailSettings.fromName,
        emailFromAddress: emailSettings.fromAddress,
        mailtrapTokenSet: Boolean(emailSettings.mailtrapToken),
        mailtrapUseSandbox: Boolean(emailSettings.mailtrapUseSandbox),
        mailtrapInboxId: emailSettings.mailtrapInboxId,
        smtpHost: emailSettings.smtpHost,
        smtpPort: emailSettings.smtpPort,
        smtpUser: emailSettings.smtpUser,
        smtpPassSet: Boolean(emailSettings.smtpPass),
      });
    } catch (err) { console.error('GET /api/settings/notifications', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  app.put('/api/settings/notifications', requireAdmin, async (req, res) => {
    try {
      const { webhookUrl, webhookSecret, maxNagLoops, ...emailUpdates } = req.body || {};
      if (webhookUrl !== undefined) {
        const u = String(webhookUrl || '').trim();
        if (u && !/^https?:\/\//i.test(u)) return res.status(400).json({ error: 'Webhook URL must start with http:// or https://' });
        await setSetting('webhook_url', u);
      }
      if (webhookSecret !== undefined && String(webhookSecret).length > 0) await setSetting('webhook_secret', String(webhookSecret));
      if (maxNagLoops !== undefined) {
        const n = Number(maxNagLoops);
        if (!Number.isFinite(n)) return res.status(400).json({ error: 'maxNagLoops must be a number' });
        await setSetting('max_nag_loops', String(Math.max(1, Math.min(100, Math.round(n)))));
      }
      // Save email settings (provider, token, SMTP config, etc.)
      const emailFields = [
        'email_enabled','email_provider','email_from_name','email_from_address',
        'mailtrap_token','mailtrap_use_sandbox','mailtrap_inbox_id',
        'smtp_host','smtp_port','smtp_user','smtp_pass'
      ];
      const emailBody = {};
      for (const k of emailFields) { if (k in emailUpdates) emailBody[k] = emailUpdates[k]; }
      if (Object.keys(emailBody).length > 0) await saveEmailSettings(emailBody);

      const wOut = await getSetting('webhook_url', '');
      const hs = Boolean(await getSetting('webhook_secret', ''));
      const nag = Number(await getSetting('max_nag_loops', '10')) || 10;
      const emailSettings = await loadEmailSettings();
      res.json({
        webhookUrl: wOut, webhookSecretSet: hs, maxNagLoops: Math.max(1, Math.min(100, nag)),
        emailEnabled: emailSettings.enabled, emailProvider: emailSettings.provider,
        emailFromName: emailSettings.fromName, emailFromAddress: emailSettings.fromAddress,
        mailtrapTokenSet: Boolean(emailSettings.mailtrapToken),
        mailtrapUseSandbox: Boolean(emailSettings.mailtrapUseSandbox),
        mailtrapInboxId: emailSettings.mailtrapInboxId,
        smtpHost: emailSettings.smtpHost, smtpPort: emailSettings.smtpPort,
        smtpUser: emailSettings.smtpUser, smtpPassSet: Boolean(emailSettings.smtpPass),
      });
    } catch (err) { console.error('PUT /api/settings/notifications', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  app.post('/api/notifications/test-webhook', requireAdmin, async (req, res) => {
    try {
      const url = (await getSetting('webhook_url', '')).trim();
      if (!url) return res.status(400).json({ error: 'Save a webhook URL first' });
      const secret = await getSetting('webhook_secret', '');
      await postWebhook(url, secret, { event: 'test', timestamp: new Date().toISOString(), message: 'MaverNote test ping' });
      res.json({ ok: true });
    } catch (err) { console.error('POST /api/notifications/test-webhook', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  app.post('/api/notifications/clear-queue', requireAdmin, async (req, res) => {
    try { await execute('DELETE FROM reminder_delivery_log'); res.json({ ok: true }); }
    catch (err) { console.error('POST /api/notifications/clear-queue', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  app.get('/api/notifications/overview', requireAdmin, async (req, res) => {
    try {
      const settings = await loadSettingsTick();
      const webhookUrl = (settings.webhook_url || '').trim();
      const agg = await aggregateActiveReminderStats();
      const logRow = await queryOne('SELECT COUNT(*) AS n FROM reminder_delivery_log');
      const logCount = Number(logRow?.n) || 0;
      let nextInv = null;
      try { const ni = reminderScheduleJob && reminderScheduleJob.nextInvocation(); nextInv = ni ? ni.toISOString() : null; } catch (_) {}
      const emailSettings = await loadEmailSettings();
      res.json({
        timezone: VN_TZ, cronRule: '* * * * *', cronDescription: 'Every minute at second 0 (Asia/Ho_Chi_Minh)',
        schedulerRunning: Boolean(reminderScheduleJob), nextCronInvocation: nextInv,
        lastTickFinishedAt: lastReminderTickAt ? new Date(lastReminderTickAt).toISOString() : null,
        lastTickError: lastReminderTickError, sseConnectedClients: sseClients.size,
        deadlineTickIntervalMinutes: DEADLINE_TICK_MINUTES,
        lastDeadlineTickFinishedAt: lastDeadlineTickAt ? new Date(lastDeadlineTickAt).toISOString() : null,
        lastDeadlineTickError,
        webhookConfigured: Boolean(webhookUrl),
        webhookUrlHost: webhookUrl ? (() => { try { return new URL(webhookUrl).host; } catch { return 'invalid'; } })() : null,
        webhookSecretSet: Boolean(settings.webhook_secret),
        maxNagLoops: Math.max(1, Math.min(100, Number(settings.max_nag_loops) || 10)),
        deliveryLogRowCount: logCount, tasksWithReminderRows: agg.tasksWithReminders,
        activeRemindersTotal: agg.totalActive, remindersByType: agg.byType,
        vnWallMinute: currentVnMinuteKey(), serverTime: new Date().toISOString(),
        emailEnabled: emailSettings.enabled,
        emailProvider: emailSettings.provider,
        emailProviderReady: Boolean(emailSettings.enabled && (
          emailSettings.provider === 'mailtrap'
            ? (emailSettings.mailtrapToken && (!emailSettings.mailtrapUseSandbox || emailSettings.mailtrapInboxId)) :
          emailSettings.provider === 'smtp' ? (emailSettings.smtpHost && emailSettings.smtpUser && emailSettings.smtpPass) : false
        )),
      });
    } catch (err) { console.error('GET /api/notifications/overview', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  app.get('/api/notifications/delivery-log', requireAdmin, async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const rows = await queryAll(
        `SELECT l.id, l.task_id, l.reminder_id, l.dedupe_key, l.fired_at_ms,
                t.title AS task_title, t.status AS task_status
         FROM reminder_delivery_log l LEFT JOIN tasks t ON t.id = l.task_id
         ORDER BY l.fired_at_ms DESC LIMIT $1 OFFSET $2`, [limit, offset]);
      res.json({ rows, limit, offset });
    } catch (err) { console.error('GET /api/notifications/delivery-log', err); res.status(500).json({ error: 'Internal server error' }); }
  });

  app.get('/api/notifications/reminder-tasks', requireAuth, async (req, res) => {
    try {
      const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
      const userWorkspaces = await queryAll(
        'SELECT workspace_id FROM workspace_members WHERE user_id = $1', [req.user.id]
      );
      const wsIds = userWorkspaces.map(r => r.workspace_id);
      if (wsIds.length === 0) return res.json({ tasks: [], limit });
      const rows = await queryAll(
        `SELECT id, title, status, work_for, reminders, updated_at FROM tasks
         WHERE workspace_id = ANY($1::text[]) AND status != 'Completed' AND reminders IS NOT NULL AND reminders != '[]'::jsonb
         ORDER BY updated_at DESC LIMIT $2`, [wsIds, limit]);
      const tasks = rows.map(row => {
        const reminders = parseRemindersJson(row.reminders);
        return { id: row.id, title: row.title, status: row.status, work_for: row.work_for, updated_at: row.updated_at,
          reminderCount: reminders.length,
          reminders: reminders.map((rem, i) => ({ index: i, id: rem?.id || null, type: inferReminderType(rem) || 'unknown', dismissed: Boolean(rem?.isDismissed) }))
        };
      });
      res.json({ tasks, limit });
    } catch (err) { console.error('GET /api/notifications/reminder-tasks', err); res.status(500).json({ error: 'Internal server error' }); }
  });
}

/**
 * Default deadline email job.
 *
 * Fires five tiers — 3 days, 1 day, and 6 hours before, at the deadline ("due"),
 * and 24 hours after ("overdue") — measured from the task's effective deadline
 * *instant* (date + End Time, defaulting to 18:00 VN when no End Time is set).
 *
 * A tier fires once its threshold has been CROSSED, not only when "now" lands in
 * a narrow window. Per task, only the single most-urgent crossed tier fires each
 * tick, and each tier is deduped for the task's lifetime — so a task created 4
 * hours before its deadline still gets one catch-up ("6h") email, one "due"
 * email, and one "overdue" email, never more. Server downtime at a boundary
 * delays a tier to the next tick instead of dropping it.
 *
 * Only tasks WITHOUT custom reminders get these defaults: a task whose Reminders
 * column is populated is driven entirely by runReminderTick, so sending these too
 * would double-notify.
 *
 * Design for minimal CPU/RAM:
 *  - Single SQL query across ALL workspaces (no per-workspace loop), pre-filtered
 *    to a narrow deadline_date window so the scan stays small
 *  - Bulk dedup check in one IN-clause query
 *  - Reuses existing reminder_delivery_log for dedup — no extra tables
 */

/**
 * Tier definitions, most urgent first: `ms` is the lead-time threshold (deadline
 * minus now) at or below which the tier fires. Negative = after the deadline.
 * The first tier whose threshold has been crossed wins, so a task found 30h
 * overdue gets only the "overdue" email, not a stale "due in 3 days" one.
 */
const DEADLINE_TIERS = [
  { key: 'overdue', ms: -1 * 86_400_000, event: 'task.overdue',      daysLeft: 0 },
  { key: 'due',     ms: 0,               event: 'task.deadline_due', daysLeft: 0 },
  { key: '6h',      ms: 6 * 3_600_000,   event: 'task.deadline_6h',  daysLeft: 0 },
  { key: '1d',      ms: 1 * 86_400_000,  event: 'task.deadline_1d',  daysLeft: 1 },
  { key: '3d',      ms: 3 * 86_400_000,  event: 'task.deadline_3d',  daysLeft: 3 },
];

/** How often the deadline job runs. */
const DEADLINE_TICK_MINUTES = 15;

/**
 * How many days back the candidate scan reaches, so recently-overdue tasks can
 * still receive their "due"/"overdue" emails. Must stay well under the 30-day
 * reminder_delivery_log retention, or pruned dedup rows would let a tier
 * re-fire for a long-overdue task.
 */
const DEADLINE_LOOKBACK_DAYS = 7;

async function runDeadlineApproachingTick() {
  const settings = await loadSettingsTick();
  const emailEnabled = settings.email_enabled === '1';
  // Telegram delivery is independent of the email provider, so this job must run
  // even when email is off — it simply skips the email half below.
  const anyTelegramLinked = await queryOne(
    'SELECT 1 AS x FROM telegram_connectors WHERE is_active = 1 AND linked_chat_id IS NOT NULL LIMIT 1',
  );
  if (!emailEnabled && !anyTelegramLinked) return;

  // Cluster-safe: only one instance processes each tick
  let lockHeld = false;
  try {
    const lockRow = await queryOne('SELECT pg_try_advisory_lock($1) AS ok', [ADVISORY_LOCK_DEADLINE_KEY]);
    if (!lockRow?.ok) {
      console.log('[notifications] Another instance holds the deadline advisory lock; skipping');
      return;
    }
    lockHeld = true;
  } catch (e) {
    console.error('[notifications] Deadline advisory lock failed:', e.message);
    return;
  }
  try {
  const vnDateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const toDMY = (ms) => {
    const parts = vnDateFmt.formatToParts(new Date(ms));
    const g = (t) => parts.find((p) => p.type === t)?.value ?? '';
    return `${g('day')}/${g('month')}/${g('year')}`;
  };
  const MS_DAY = 86_400_000;
  const now = Date.now();

  // Candidate dates: any task whose deadline DATE could host a tier boundary right
  // now. The widest future tier is 3 days (+1 for End Time shifting the instant
  // within a day), and the lookback covers due/overdue catch-up for tasks whose
  // deadline recently passed.
  const candidateDates = [];
  for (let d = -DEADLINE_LOOKBACK_DAYS; d <= 4; d++) candidateDates.push(toDMY(now + d * MS_DAY));

  // Pull incomplete tasks on those dates that have NO custom reminders — tasks with
  // reminders are handled by runReminderTick and must not be double-notified.
  const rows = await queryAll(
    `SELECT t.id, t.title, t.assigned_user_ids, t.created_by, t.workspace_id, w.name AS workspace_name,
            COALESCE(NULLIF(t.estimate_deadline, ''), t.end_date) AS deadline,
            t.end_time
     FROM tasks t
     JOIN workspaces w ON w.id = t.workspace_id
     WHERE t.status != 'Completed'
       AND (t.reminders IS NULL OR t.reminders = '[]'::jsonb)
       AND COALESCE(NULLIF(t.estimate_deadline, ''), t.end_date) = ANY($1::text[])
     LIMIT 20000`,
    [candidateDates],
  );
  if (rows.length === 0) return;

  // Resolve each task's deadline instant (date + End Time, default 18:00 VN) and
  // pick the most-urgent tier whose threshold has been crossed. Dedup below turns
  // "crossed" into "fires exactly once".
  const tasks = [];
  for (const row of rows) {
    const deadlineMs = dmyTimeToMsVN(row.deadline, row.end_time);
    if (deadlineMs == null) continue;
    const lead = deadlineMs - now;
    for (const tier of DEADLINE_TIERS) {
      if (lead <= tier.ms) {
        tasks.push({ ...row, days_key: tier.key, tier });
        break; // most-urgent crossed tier only
      }
    }
  }
  if (tasks.length === 0) return;

  // Bulk dedup: which tasks already got an email this cycle?
  // Query by task_id (leading column of UNIQUE index) + reminder_id for an index scan,
  // then filter the exact dedupe_key in JS — avoids a full seq scan.
  const taskIds = tasks.map((t) => t.id);
  const alreadySentRows = await queryAll(
    `SELECT dedupe_key FROM reminder_delivery_log WHERE task_id = ANY($1::text[]) AND reminder_id = 'deadline_notif'`,
    [taskIds],
  );
  const sent = new Set(alreadySentRows.map((r) => r.dedupe_key));
  // The key includes date AND End Time, so moving a deadline — even within the
  // same day — re-arms every tier for the new instant.
  const dedupeKeyFor = (t) => `deadline:${t.days_key}:${t.id}:${t.deadline}@${String(t.end_time || '').trim()}`;
  const pending = tasks.filter((t) => !sent.has(dedupeKeyFor(t)));
  if (pending.length === 0) return;

  // Pre-check event enabled status once (avoids a DB query per task in the loop)
  const tierEnabled = new Map();
  for (const tier of DEADLINE_TIERS) {
    tierEnabled.set(tier.key, await isEmailEventEnabled(tier.event));
  }
  if (![...tierEnabled.values()].some(Boolean)) return;

  const wsIds = [...new Set(pending.map((t) => t.workspace_id))];

  // Workspace owners are the recipient fallback for tasks with neither
  // assignees nor a recorded creator. Needed for Telegram too, so this query is
  // not gated on emailEnabled.
  const ownerRows = await queryAll(
    `SELECT workspace_id, user_id FROM workspace_members WHERE workspace_id = ANY($1::text[]) AND role = 'owner'`,
    [wsIds],
  );
  /** workspaceId -> ownerUserIds[] */
  const wsOwnerMap = new Map();
  for (const r of ownerRows) {
    if (!wsOwnerMap.has(r.workspace_id)) wsOwnerMap.set(r.workspace_id, []);
    wsOwnerMap.get(r.workspace_id).push(r.user_id);
  }

  // Load emails for all relevant workspaces in one query.
  // Use COALESCE(email_notify, email) so users without a separate notify address
  // still receive notifications at their login email — consistent with sendTaskEmailToUsers.
  const memberRows = emailEnabled
    ? await queryAll(
      `SELECT wm.workspace_id, u.id AS user_id,
              COALESCE(NULLIF(u.email_notify, ''), u.email) AS notify_email
       FROM workspace_members wm
       JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = ANY($1::text[])
         AND (u.email_notify != '' OR u.email != '')`,
      [wsIds],
    )
    : [];
  // workspaceId -> Map<userId, notifyEmail>
  const wsEmailMap = new Map();
  for (const r of memberRows) {
    if (!wsEmailMap.has(r.workspace_id)) wsEmailMap.set(r.workspace_id, new Map());
    wsEmailMap.get(r.workspace_id).set(r.user_id, r.notify_email);
  }

  const sentByTier = { '3d': 0, '1d': 0, '6h': 0, due: 0, overdue: 0 };
  const tgByTier = { '3d': 0, '1d': 0, '6h': 0, due: 0, overdue: 0 };
  const firedAtMs = Date.now();

  for (const task of pending) {
    const tier = task.tier;
    if (!tierEnabled.get(tier.key)) continue;

    const memberMap = wsEmailMap.get(task.workspace_id);
    const ownerIds = wsOwnerMap.get(task.workspace_id) || [];
    // Email needs a workspace address AND the provider switched on; Telegram
    // needs neither. Resolve them independently so a user with a paired bot but
    // no email still gets pinged.
    const recipients = emailEnabled && memberMap ? resolveTaskRecipients(task, memberMap, ownerIds) : [];

    // Fire Telegram regardless of email reachability. Dedup below is keyed on the
    // tier, so a task already logged this cycle never reaches here twice.
    const tgCount = await sendTelegramTaskAlert(task, buildDeadlineTelegramText(task, tier), ownerIds);

    if (recipients.length === 0 && tgCount === 0) continue;

    try {
      const emailSent = recipients.length > 0 && await sendEmailEvent(
        tier.event,
        {
          to: recipients,
          template: 'taskDeadlineApproaching',
          data: {
            taskTitle: task.title, workspaceName: task.workspace_name,
            deadline: task.end_time ? `${task.deadline} ${task.end_time}` : task.deadline,
            daysLeft: tier.daysLeft, tier: tier.key,
          },
        },
      );
      // Record dedup when EITHER channel delivered. Keying on email alone would
      // re-send Telegram every tick for users who have a bot but no email.
      // If both fail (provider error), we leave it unlogged and retry next tick.
      if (emailSent || tgCount > 0) {
        const dedupeKey = dedupeKeyFor(task);
        await execute(
          'INSERT INTO reminder_delivery_log (id, task_id, reminder_id, dedupe_key, fired_at_ms) VALUES ($1,$2,$3,$4,$5)',
          [uuidv4(), task.id, 'deadline_notif', dedupeKey, firedAtMs],
        );
        if (emailSent) sentByTier[tier.key]++;
        tgByTier[tier.key] += tgCount;
      }
    } catch (e) {
      console.error('[notifications] deadline email error:', e.message);
    }
  }

  const fmtTiers = (byTier) => DEADLINE_TIERS.map((t) => `${t.key}: ${byTier[t.key]}`).join(', ');
  if (Object.values(sentByTier).some((n) => n > 0)) {
    console.log(`[notifications] Deadline emails sent — ${fmtTiers(sentByTier)}`);
  }
  if (Object.values(tgByTier).some((n) => n > 0)) {
    console.log(`[notifications] Deadline Telegram sent — ${fmtTiers(tgByTier)}`);
  }
  } finally {
    if (lockHeld) {
      try { await queryOne('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_DEADLINE_KEY]); } catch (_) {}
    }
  }
}

function startReminderScheduler() {
  reminderScheduleJob = schedule.scheduleJob({ rule: '* * * * *', tz: VN_TZ }, async () => {
    try { await runReminderTick(); } catch (e) { console.error('[notifications] tick error:', e); }
  });

  // ── Default deadline reminders (3d / 1d / 6h before End Time) ──────────────
  // Runs every 15 min so the 6h tier can fire relative to the task's End Time
  // instead of a fixed wall-clock hour. Still 1 SQL query for all workspaces,
  // narrowed by deadline date; dedup via reminder_delivery_log.
  schedule.scheduleJob({ rule: `*/${DEADLINE_TICK_MINUTES} * * * *`, tz: VN_TZ }, async () => {
    try {
      await runDeadlineApproachingTick();
      lastDeadlineTickAt = Date.now();
      lastDeadlineTickError = null;
    } catch (e) {
      lastDeadlineTickError = e instanceof Error ? e.message : String(e);
      console.error('[notifications] deadline tick error:', e);
    }
  });
  // Prune old delivery log entries every 6 hours
  schedule.scheduleJob({ rule: '0 */6 * * *', tz: VN_TZ }, async () => {
    try {
      const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const result = await execute('DELETE FROM reminder_delivery_log WHERE fired_at_ms < $1', [cutoffMs]);
      if (result.rowCount > 0) console.log(`[notifications] Pruned ${result.rowCount} old delivery log entries`);
    } catch (e) { console.error('[notifications] delivery log pruning error:', e); }
  });

  console.log(`[notifications] node-schedule: every minute (${VN_TZ})`);

  // Recurring tasks: run daily at midnight VN time
  schedule.scheduleJob({ rule: '0 0 * * *', tz: VN_TZ }, async () => {
    try {
      const now = new Date();
      const vnNow = new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
      const recurringTasks = await queryAll("SELECT id, title, priority, time_to_do, work_for, assignees, notes, estimate_deadline, description, category_id, workspace_id, recurrence, assigned_user_ids, created_by FROM tasks WHERE recurrence IS NOT NULL AND recurrence != '' AND status != 'Completed' LIMIT 10000");
      for (const task of recurringTasks) {
        let rule;
        try { rule = typeof task.recurrence === 'string' ? JSON.parse(task.recurrence) : task.recurrence; } catch { continue; }
        if (!rule || !rule.frequency) continue;
        const dayOfWeek = now.toLocaleDateString('en-US', { timeZone: VN_TZ, weekday: 'long' }).toLowerCase();
        const dayOfMonth = parseInt(now.toLocaleDateString('en-CA', { timeZone: VN_TZ, day: '2-digit' }), 10);
        let shouldCreate = false;
        if (rule.frequency === 'daily') shouldCreate = true;
        else if (rule.frequency === 'weekly' && rule.day && rule.day.toLowerCase() === dayOfWeek) shouldCreate = true;
        else if (rule.frequency === 'monthly' && rule.dayOfMonth && rule.dayOfMonth === dayOfMonth) shouldCreate = true;
        else if (rule.frequency === 'weekdays' && !['saturday','sunday'].includes(dayOfWeek)) shouldCreate = true;
        if (!shouldCreate) continue;
        const [yy, mmm, ddd] = vnNow.split('-');
        const todayDMY = `${ddd}/${mmm}/${yy}`;
        // Use advisory lock to prevent duplicate spawn from multiple instances
        const { transaction } = require('./database');
        const vnTime = new Intl.DateTimeFormat('en-GB', { timeZone: VN_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
        let spawned = false;
        let spawnedBytes = 0;
        try {
          await transaction(async (client) => {
            await client.execute('SELECT pg_advisory_xact_lock(hashtext($1))', [`recurring:${task.id}:${todayDMY}`]);
            const already = await client.queryOne('SELECT id FROM tasks WHERE parent_task_id = $1 AND start_date = $2', [task.id, todayDMY]);
            if (already) return;
            const maxNum = await client.queryOne('SELECT COALESCE(MAX(task_number), 0) + 1 as next_num, COALESCE(MAX(sort_order), 0) + 1 as next_ord FROM tasks WHERE workspace_id = $1', [task.workspace_id]);
            await client.execute(
              // Inherit assignees + creator from the parent so each spawned instance
              // still has notification recipients (an instance with neither would
              // silently never remind anyone).
              `INSERT INTO tasks (id,task_number,title,priority,status,time_to_do,work_for,assignees,notes,estimate_deadline,end_date,description,category_id,sort_order,custom_fields,start_date,start_time,end_time,start_datetime,end_datetime,reminders,workspace_id,parent_task_id,recurrence,assigned_user_ids,created_by)
               VALUES ($1,$2,$3,$4,'Todo',$5,$6,$7,$8,$9,'',$10,$11,$12,'{}'::jsonb,$13,$14,'',$15,'',$16,$17,$18,'',$19,$20)`,
              [uuidv4(), maxNum.next_num, task.title, task.priority, task.time_to_do || '', task.work_for || '',
               task.assignees || '', task.notes || '', task.estimate_deadline || '',
               task.description || '', task.category_id, maxNum.next_ord, todayDMY, vnTime,
               `${todayDMY} ${vnTime}`,
               '[]', task.workspace_id, task.id,
               JSON.stringify(Array.isArray(task.assigned_user_ids) ? task.assigned_user_ids : []),
               task.created_by || '']);
            spawned = true;
            // Estimate storage for the spawned row (mirrors server.js create accounting shape)
            spawnedBytes = Buffer.byteLength(JSON.stringify({
              title: task.title, priority: task.priority, time_to_do: task.time_to_do,
              work_for: task.work_for, assignees: task.assignees, notes: task.notes,
              estimate_deadline: task.estimate_deadline, description: task.description,
              category_id: task.category_id, workspace_id: task.workspace_id,
              start_date: todayDMY, start_time: vnTime, parent_task_id: task.id,
            }), 'utf8');
          });
        } catch (txErr) { console.error(`[recurring] Transaction error for task "${task.title}":`, txErr.message); continue; }
        if (spawned && spawnedBytes > 0) {
          // Charge storage against the task owner (best-effort: look up workspace owner)
          try {
            const owner = await queryOne(
              'SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND role = $2 LIMIT 1',
              [task.workspace_id, 'owner']
            );
            if (owner?.user_id) {
              await execute(
                'UPDATE users SET storage_used_bytes = storage_used_bytes + $1 WHERE id = $2',
                [spawnedBytes, owner.user_id]
              );
            }
          } catch (e) { console.error('[recurring] storage accounting error:', e.message); }
        }
        if (spawned) console.log(`[recurring] Spawned copy of task "${task.title}" for ${todayDMY}`);
      }
    } catch (e) { console.error('[recurring] scheduler error:', e); }
  });
  console.log(`[notifications] recurring task scheduler: daily midnight (${VN_TZ})`);
}

module.exports = { attachNotificationRoutes, startReminderScheduler, broadcastSse, getSetting, setSetting, getSseClientCount: () => sseClients.size, sseClients };
