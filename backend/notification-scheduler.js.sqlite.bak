const schedule = require('node-schedule');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');
const { parseRemindersJson } = require('./task-parse');

const JWT_SECRET = process.env.JWT_SECRET || process.env.AUTH_TOKEN || 'mavernote-jwt-secret-change-me';
const COOKIE_NAME = 'auth_token';

/** Parse the auth cookie from a raw Cookie header (mirrors auth.js helper). */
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

function verifySseToken(token) {
  if (!token) return false;
  // Support legacy API bearer token
  if (process.env.AUTH_TOKEN && token === process.env.AUTH_TOKEN) return true;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    // Also verify the user still exists and is approved in the DB
    const user = db.prepare('SELECT id, approved, role FROM users WHERE id = ?').get(decoded.sub);
    if (!user) return false;
    if (!user.approved && user.role !== 'admin') return false;
    return true;
  } catch {
    return false;
  }
}

const VN_TZ = 'Asia/Ho_Chi_Minh';

const sseClients = new Set();

/** Observability for /notifications dashboard */
let reminderScheduleJob = null;
let lastReminderTickAt = null;
let lastReminderTickError = null;

/** Reuse Intl formatters (avoid allocating every tick). */
const vnMinutePartsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function getSettingRow(key, defaultVal = '') {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  return row ? row.value : defaultVal;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

function broadcastSse(payload) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch (_) {
      sseClients.delete(res);
    }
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
  let y;
  let m;
  let d;
  if (rem.date.includes('-')) {
    const a = rem.date.split('-');
    y = a[0];
    m = a[1];
    d = a[2];
  } else if (rem.date.includes('/')) {
    const a = rem.date.split('/');
    d = a[0];
    m = a[1];
    y = a[2];
  } else return null;
  const [hh, mi] = String(rem.time).split(':');
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

function dmyTimeToMsVN(dmy, hm) {
  if (!dmy || typeof dmy !== 'string') return null;
  const p = dmy.split('/');
  if (p.length !== 3) return null;
  const dd = Number(p[0]);
  const mm = Number(p[1]);
  const yyyy = Number(p[2]);
  if (!Number.isFinite(dd) || !Number.isFinite(mm) || !Number.isFinite(yyyy)) return null;
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return null;
  const t = hm && /^\d{1,2}:\d{2}/.test(String(hm)) ? String(hm) : '18:00';
  const [H, M] = t.split(':').map(Number);
  const iso = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}T${String(H).padStart(2, '0')}:${String(M).padStart(2, '0')}:00+07:00`;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function relativeAnchorDmy(task) {
  const a = (task.estimate_deadline || task.end_date || task.start_date || '').trim();
  return a || null;
}

function relativeAnchorTime(task) {
  if (task.estimate_deadline || task.end_date) {
    return task.end_time && /^\d{1,2}:\d{2}/.test(String(task.end_time)) ? String(task.end_time) : '18:00';
  }
  return task.start_time && /^\d{1,2}:\d{2}/.test(String(task.start_time)) ? String(task.start_time) : '09:00';
}

function relativeFireMinuteKey(task, rem) {
  const off = Number(rem.offsetMinutes ?? rem.offsetminutes) || 60;
  const dmy = relativeAnchorDmy(task);
  if (!dmy) return null;
  const ms = dmyTimeToMsVN(dmy, relativeAnchorTime(task));
  if (ms == null) return null;
  const fireMs = ms - off * 60 * 1000;
  return vnKeyFromUtcMs(fireMs);
}

function inferReminderType(rem) {
  if (rem.type) return rem.type;
  if (rem.date && rem.time) return 'absolute';
  if (rem.offsetMinutes != null || rem.offsetminutes != null) return 'relative';
  if (rem.intervalMinutes != null || rem.intervalminutes != null) return 'nagging';
  if (rem.placeName || (typeof rem.lat === 'number' && typeof rem.lng === 'number')) return 'location';
  return null;
}

function stableReminderId(rem, index) {
  const id = rem.id && String(rem.id).trim();
  return id || `i${index}`;
}

const selTasksForReminders = db.prepare(`
  SELECT id, title, status, estimate_deadline, end_date, end_time, work_for, start_date, start_time, reminders
  FROM tasks
  WHERE status != 'Completed'
    AND length(COALESCE(reminders, '')) > 2
    AND reminders != '[]'
`);

const selDelivered = db.prepare(
  'SELECT 1 AS x FROM reminder_delivery_log WHERE task_id = ? AND reminder_id = ? AND dedupe_key = ? LIMIT 1'
);

const selNagStats = db.prepare(`
  SELECT COUNT(*) AS n, COALESCE(MAX(fired_at_ms), 0) AS last_ms
  FROM reminder_delivery_log
  WHERE task_id = ? AND reminder_id = ? AND dedupe_key LIKE 'nag:%'
`);

const insDelivery = db.prepare(
  'INSERT INTO reminder_delivery_log (id, task_id, reminder_id, dedupe_key, fired_at_ms) VALUES (?, ?, ?, ?, ?)'
);

/** Narrower read for browser geofence (avoids shipping every task). */
const selLocationReminderFeed = db.prepare(`
  SELECT id, title, reminders
  FROM tasks
  WHERE status != 'Completed'
    AND length(COALESCE(reminders, '')) > 2
    AND reminders != '[]'
    AND instr(reminders, '"lat"') > 0
    AND instr(reminders, '"lng"') > 0
`);

function aggregateActiveReminderStats() {
  const rows = db
    .prepare(
      `SELECT reminders FROM tasks
       WHERE status != 'Completed'
         AND length(COALESCE(reminders, '')) > 2
         AND reminders != '[]'`
    )
    .all();
  const byType = { absolute: 0, relative: 0, location: 0, nagging: 0, unknown: 0 };
  let totalActive = 0;
  for (const row of rows) {
    const arr = parseRemindersJson(row.reminders);
    for (const rem of arr) {
      if (!rem || rem.isDismissed) continue;
      totalActive++;
      const t = inferReminderType(rem);
      if (t === 'absolute') byType.absolute++;
      else if (t === 'relative') byType.relative++;
      else if (t === 'location') byType.location++;
      else if (t === 'nagging') byType.nagging++;
      else byType.unknown++;
    }
  }
  return { tasksWithReminders: rows.length, totalActive, byType };
}

function loadSettingsTick() {
  const rows = db
    .prepare(`SELECT key, value FROM app_settings WHERE key IN ('webhook_url', 'webhook_secret', 'max_nag_loops')`)
    .all();
  const m = { webhook_url: '', webhook_secret: '', max_nag_loops: '10' };
  for (const r of rows) {
    if (r.key in m) m[r.key] = r.value;
  }
  return m;
}

function buildPayload(task, reminder, event) {
  return {
    event,
    timestamp: new Date().toISOString(),
    task: {
      id: task.id,
      title: task.title,
      status: task.status,
      estimate_deadline: task.estimate_deadline,
      end_date: task.end_date,
      work_for: task.work_for,
    },
    reminder,
  };
}

async function postWebhook(url, secret, body) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) return;
  const trimmed = url.trim();
  const raw = JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'MaverNote-Webhook/1.0' };
  if (secret) {
    const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    headers['X-Maver-Signature'] = `sha256=${sig}`;
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 12000);
  try {
    await fetch(trimmed, { method: 'POST', headers, body: raw, signal: ac.signal });
  } catch (e) {
    console.error('[notifications] Webhook POST failed:', e.message || e);
  } finally {
    clearTimeout(t);
  }
}

function evaluateReminder(task, rem, remIndex, nowKey, firedAtMs, maxNag) {
  if (rem.isDismissed) return null;
  const rid = stableReminderId(rem, remIndex);
  const type = inferReminderType(rem);
  if (!type) return null;

  if (type === 'location') {
    return null;
  }

  if (type === 'absolute') {
    const rk = absoluteReminderMinuteKey(rem);
    if (!rk || rk !== nowKey) return null;
    const dedupe = `abs:${rid}:${rk}`;
    if (selDelivered.get(task.id, rid, dedupe)) return null;
    return { dedupe, rid };
  }

  if (type === 'relative') {
    const rk = relativeFireMinuteKey(task, rem);
    if (!rk || rk !== nowKey) return null;
    const dedupe = `rel:${rid}:${rk}`;
    if (selDelivered.get(task.id, rid, dedupe)) return null;
    return { dedupe, rid };
  }

  if (type === 'nagging') {
    const intervalMs = (Number(rem.intervalMinutes ?? rem.intervalminutes) || 10) * 60 * 1000;
    const stats = selNagStats.get(task.id, rid);
    const n = stats?.n ?? 0;
    const lastMs = stats?.last_ms ?? 0;
    if (n >= maxNag) return null;
    if (lastMs && firedAtMs - lastMs < intervalMs) return null;
    const dedupe = `nag:${uuidv4()}`;
    return { dedupe, rid };
  }

  return null;
}

function runReminderTick() {
  try {
  const settings = loadSettingsTick();
  const url = (settings.webhook_url || '').trim();
  const secret = settings.webhook_secret || '';
  const maxNag = Math.max(1, Math.min(100, Number(settings.max_nag_loops) || 10));
  const nowKey = currentVnMinuteKey();
  const firedAtMs = Date.now();

  const rows = selTasksForReminders.all();

  for (const row of rows) {
    const task = {
      id: row.id,
      title: row.title,
      status: row.status,
      estimate_deadline: row.estimate_deadline,
      end_date: row.end_date,
      end_time: row.end_time,
      work_for: row.work_for,
      start_date: row.start_date,
      start_time: row.start_time,
    };
    const reminders = parseRemindersJson(row.reminders);
    if (reminders.length === 0) continue;

    reminders.forEach((rem, index) => {
      const plan = evaluateReminder(task, rem, index, nowKey, firedAtMs, maxNag);
      if (!plan) return;

      const payload = buildPayload(task, rem, 'reminder');
      insDelivery.run(uuidv4(), task.id, plan.rid, plan.dedupe, firedAtMs);

      broadcastSse({
        type: 'reminder',
        title: 'Task reminder',
        body: task.title,
        taskId: task.id,
        reminderId: rem.id || plan.rid,
      });

      void postWebhook(url, secret, payload);
    });
  }
  lastReminderTickAt = Date.now();
  lastReminderTickError = null;
  } catch (err) {
    lastReminderTickError = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

function attachNotificationRoutes(app) {
  app.get('/api/reminders/location-feed', (req, res) => {
    try {
      const rows = selLocationReminderFeed.all();
      const out = [];
      for (const row of rows) {
        const reminders = parseRemindersJson(row.reminders);
        const hasLoc = reminders.some(
          (r) =>
            r &&
            inferReminderType(r) === 'location' &&
            typeof r.lat === 'number' &&
            typeof r.lng === 'number' &&
            Number.isFinite(r.lat) &&
            Number.isFinite(r.lng)
        );
        if (!hasLoc) continue;
        out.push({
          id: row.id,
          title: row.title,
          reminders,
        });
      }
      res.json(out);
    } catch (err) {
      console.error('GET /api/reminders/location-feed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/notifications/stream', (req, res) => {
    // Accept token from httpOnly cookie (preferred) or query param (legacy / backward compat)
    const token = parseCookieToken(req.headers.cookie) || req.query.token;
    if (!verifySseToken(token)) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    sseClients.add(res);
    res.write(`data: ${JSON.stringify({ type: 'connected', t: Date.now() })}\n\n`);
    const keep = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch (_) {
        clearInterval(keep);
        sseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keep);
      sseClients.delete(res);
    });
  });

  app.get('/api/settings/notifications', (req, res) => {
    try {
      const webhookUrl = getSettingRow('webhook_url', '');
      const hasSecret = Boolean(getSettingRow('webhook_secret', ''));
      const maxNagLoops = Number(getSettingRow('max_nag_loops', '10')) || 10;
      res.json({
        webhookUrl,
        webhookSecretSet: hasSecret,
        maxNagLoops: Math.max(1, Math.min(100, maxNagLoops)),
      });
    } catch (err) {
      console.error('GET /api/settings/notifications', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/settings/notifications', (req, res) => {
    try {
      const { webhookUrl, webhookSecret, maxNagLoops } = req.body || {};
      if (webhookUrl !== undefined) {
        const u = String(webhookUrl || '').trim();
        if (u && !/^https?:\/\//i.test(u)) {
          return res.status(400).json({ error: 'Webhook URL must start with http:// or https://' });
        }
        setSetting('webhook_url', u);
      }
      if (webhookSecret !== undefined && String(webhookSecret).length > 0) {
        setSetting('webhook_secret', String(webhookSecret));
      }
      if (maxNagLoops !== undefined) {
        const n = Number(maxNagLoops);
        if (!Number.isFinite(n)) return res.status(400).json({ error: 'maxNagLoops must be a number' });
        setSetting('max_nag_loops', String(Math.max(1, Math.min(100, Math.round(n)))));
      }
      const webhookUrlOut = getSettingRow('webhook_url', '');
      const hasSecret = Boolean(getSettingRow('webhook_secret', ''));
      const nag = Number(getSettingRow('max_nag_loops', '10')) || 10;
      res.json({
        webhookUrl: webhookUrlOut,
        webhookSecretSet: hasSecret,
        maxNagLoops: Math.max(1, Math.min(100, nag)),
      });
    } catch (err) {
      console.error('PUT /api/settings/notifications', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/notifications/test-webhook', async (req, res) => {
    try {
      const url = getSettingRow('webhook_url', '').trim();
      if (!url) return res.status(400).json({ error: 'Save a webhook URL first' });
      const secret = getSettingRow('webhook_secret', '');
      const body = {
        event: 'test',
        timestamp: new Date().toISOString(),
        message: 'MaverNote test ping',
      };
      await postWebhook(url, secret, body);
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/notifications/test-webhook', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/notifications/clear-queue', (req, res) => {
    try {
      db.prepare('DELETE FROM reminder_delivery_log').run();
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/notifications/clear-queue', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/notifications/overview', (req, res) => {
    try {
      const settings = loadSettingsTick();
      const webhookUrl = (settings.webhook_url || '').trim();
      const agg = aggregateActiveReminderStats();
      const logCount = db.prepare('SELECT COUNT(*) AS n FROM reminder_delivery_log').get()?.n ?? 0;
      let nextInv = null;
      try {
        const ni = reminderScheduleJob && reminderScheduleJob.nextInvocation();
        nextInv = ni ? ni.toISOString() : null;
      } catch (_) {
        nextInv = null;
      }
      res.json({
        timezone: VN_TZ,
        cronRule: '* * * * *',
        cronDescription: 'Every minute at second 0 (Asia/Ho_Chi_Minh)',
        schedulerRunning: Boolean(reminderScheduleJob),
        nextCronInvocation: nextInv,
        lastTickFinishedAt: lastReminderTickAt ? new Date(lastReminderTickAt).toISOString() : null,
        lastTickError: lastReminderTickError,
        sseConnectedClients: sseClients.size,
        webhookConfigured: Boolean(webhookUrl),
        webhookUrlHost: webhookUrl ? (() => { try { return new URL(webhookUrl).host; } catch { return 'invalid'; } })() : null,
        webhookSecretSet: Boolean(settings.webhook_secret),
        maxNagLoops: Math.max(1, Math.min(100, Number(settings.max_nag_loops) || 10)),
        deliveryLogRowCount: logCount,
        tasksWithReminderRows: agg.tasksWithReminders,
        activeRemindersTotal: agg.totalActive,
        remindersByType: agg.byType,
        vnWallMinute: currentVnMinuteKey(),
        serverTime: new Date().toISOString(),
      });
    } catch (err) {
      console.error('GET /api/notifications/overview', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/notifications/delivery-log', (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const rows = db
        .prepare(
          `SELECT l.id, l.task_id, l.reminder_id, l.dedupe_key, l.fired_at_ms,
                  t.title AS task_title, t.status AS task_status
           FROM reminder_delivery_log l
           LEFT JOIN tasks t ON t.id = l.task_id
           ORDER BY l.fired_at_ms DESC
           LIMIT ? OFFSET ?`
        )
        .all(limit, offset);
      res.json({ rows, limit, offset });
    } catch (err) {
      console.error('GET /api/notifications/delivery-log', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/notifications/reminder-tasks', (req, res) => {
    try {
      const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
      const rows = db
        .prepare(
          `SELECT id, title, status, work_for, reminders, updated_at
           FROM tasks
           WHERE status != 'Completed'
             AND length(COALESCE(reminders, '')) > 2
             AND reminders != '[]'
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(limit);
      const tasks = rows.map((row) => {
        const reminders = parseRemindersJson(row.reminders);
        const summary = reminders.map((rem, i) => ({
          index: i,
          id: rem?.id || null,
          type: inferReminderType(rem) || 'unknown',
          dismissed: Boolean(rem?.isDismissed),
        }));
        return {
          id: row.id,
          title: row.title,
          status: row.status,
          work_for: row.work_for,
          updated_at: row.updated_at,
          reminderCount: reminders.length,
          reminders: summary,
        };
      });
      res.json({ tasks, limit });
    } catch (err) {
      console.error('GET /api/notifications/reminder-tasks', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

function startReminderScheduler() {
  reminderScheduleJob = schedule.scheduleJob({ rule: '* * * * *', tz: VN_TZ }, () => {
    try {
      runReminderTick();
    } catch (e) {
      console.error('[notifications] tick error:', e);
    }
  });

  // Prune reminder_delivery_log entries older than 30 days every 6 hours
  // Prevents unbounded table growth from nagging reminders
  // The statement is pre-compiled outside the callback to avoid repeated prepare() overhead
  const stmtPruneLog = db.prepare('DELETE FROM reminder_delivery_log WHERE fired_at_ms < ?');
  schedule.scheduleJob({ rule: '0 */6 * * *', tz: VN_TZ }, () => {
    try {
      const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const result = stmtPruneLog.run(cutoffMs);
      if (result.changes > 0) {
        console.log(`[notifications] Pruned ${result.changes} old delivery log entries`);
      }
    } catch (e) {
      console.error('[notifications] delivery log pruning error:', e);
    }
  });

  console.log(`[notifications] node-schedule: every minute (${VN_TZ})`);

  // ── Recurring tasks: run daily at midnight VN time ──────────────────────
  schedule.scheduleJob({ rule: '0 0 * * *', tz: VN_TZ }, () => {
    try {
      const now = new Date();
      const vnNow = new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
      const recurringTasks = db.prepare(
        `SELECT * FROM tasks WHERE recurrence IS NOT NULL AND recurrence != '' AND status != 'Completed'`
      ).all();

      for (const task of recurringTasks) {
        let rule;
        try { rule = JSON.parse(task.recurrence); } catch { continue; }
        if (!rule || !rule.frequency) continue;

        // Determine if today we should spawn a copy
        const dayOfWeek = now.toLocaleDateString('en-US', { timeZone: VN_TZ, weekday: 'long' }).toLowerCase();
        const dayOfMonth = parseInt(now.toLocaleDateString('en-CA', { timeZone: VN_TZ, day: '2-digit' }), 10);
        let shouldCreate = false;

        if (rule.frequency === 'daily') shouldCreate = true;
        else if (rule.frequency === 'weekly' && rule.day && rule.day.toLowerCase() === dayOfWeek) shouldCreate = true;
        else if (rule.frequency === 'monthly' && rule.dayOfMonth && rule.dayOfMonth === dayOfMonth) shouldCreate = true;
        else if (rule.frequency === 'weekdays' && !['saturday','sunday'].includes(dayOfWeek)) shouldCreate = true;

        if (!shouldCreate) continue;

        // Don't duplicate if a copy was already created today
        const [dd, mm, yyyy] = vnNow.split('-');
        const todayDMY = `${dd}/${mm}/${yyyy}`;
        const already = db.prepare(
          `SELECT id FROM tasks WHERE parent_task_id = ? AND start_date = ?`
        ).get(task.id, todayDMY);
        if (already) continue;

        const { v4: uid } = require('uuid');
        const maxNum = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(task.workspace_id);
        const maxOrd = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(task.workspace_id);
        const vnTime = new Intl.DateTimeFormat('en-GB', { timeZone: VN_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);

        db.prepare(`INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, reminders, workspace_id, parent_task_id, recurrence)
          VALUES (?, ?, ?, ?, 'Todo', ?, ?, ?, ?, ?, '', ?, ?, ?, '{}', ?, ?, '', '[]', ?, ?, '')`)
          .run(uid(), maxNum.next, task.title, task.priority, task.time_to_do || '', task.work_for || '',
               task.assignees || '', task.notes || '', task.estimate_deadline || '',
               task.description || '', task.category_id, maxOrd.next, todayDMY, vnTime,
               task.workspace_id, task.id);
        console.log(`[recurring] Spawned copy of task "${task.title}" for ${todayDMY}`);
      }
    } catch (e) {
      console.error('[recurring] scheduler error:', e);
    }
  });
  console.log(`[notifications] recurring task scheduler: daily midnight (${VN_TZ})`);
}

module.exports = {
  attachNotificationRoutes,
  startReminderScheduler,
  broadcastSse,
  getSetting: getSettingRow,
  setSetting,
  getSseClientCount: () => sseClients.size,
};
