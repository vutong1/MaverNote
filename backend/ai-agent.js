/**
 * Server-side OpenAI agent with tool calls mapped to the PostgreSQL-backed API.
 * Requires OPENAI_API_KEY. Optional OPENAI_MODEL (default gpt-5.4-mini).
 */
const { queryOne, queryAll, execute, transaction } = require('./database');
const { v4: uuidv4 } = require('uuid');
const { parseTaskRow, normalizeRemindersForStore, normalizeTaskDateForStore } = require('./task-parse');
const { normalizeShareScope } = require('./share-scope');
const { getFinanceTools, executeFinanceTool } = require('./finance-ai-tools');
const { getRelationshipTools, executeRelationshipTool } = require('./relationship-ai-tools');
const { getAssetsTools, executeAssetsTool, buildAssetsSystemPrompt } = require('./assets-ai-tools');
const { getChecklistTools, executeChecklistTool } = require('./checklist-ai-tools');
const { getStudyTools, executeStudyTool } = require('./study-ai-tools');
const { getFocusModeTools, executeFocusModeTool, buildFocusModeSystemPrompt } = require('./focus-mode-ai-tools');
const { encryptSecret, decryptSecret } = require('./secret-crypto');

// Strip control characters (especially newlines) from strings interpolated into prompts.
// This prevents prompt-injection via user-controlled fields embedded in template literals.
function sanitizePromptStr(s, maxLen = 200) {
  return String(s ?? '').replace(/[\r\n\t]/g, ' ').substring(0, maxLen);
}

// Storage quota helpers (mirrors server.js logic, uses same DB)
async function aiCheckStorageQuota(userId, estimatedBytes) {
  if (!userId || userId === '__api_token__') return { allowed: true };
  const row = await queryOne('SELECT storage_used_bytes, storage_limit_bytes FROM users WHERE id = $1', [userId]);
  if (!row) return { allowed: true };
  const used = Number(row.storage_used_bytes) || 0;
  const limit = Number(row.storage_limit_bytes) || 0;
  if (limit < 0) return { allowed: true };
  if (limit === 0) return estimatedBytes > 0 ? { allowed: false, current: used, limit: 0 } : { allowed: true };
  if (used + estimatedBytes > limit) return { allowed: false, current: used, limit };
  return { allowed: true };
}
async function aiAddStorage(userId, bytes) {
  if (!userId || userId === '__api_token__' || !(bytes > 0)) return;
  await execute('UPDATE users SET storage_used_bytes = storage_used_bytes + $1 WHERE id = $2', [bytes, userId]);
}
async function aiFreeStorage(userId, bytes) {
  if (!userId || userId === '__api_token__' || !(bytes > 0)) return;
  await execute('UPDATE users SET storage_used_bytes = GREATEST(0, storage_used_bytes - $1) WHERE id = $2', [bytes, userId]);
}

/** Per-document overhead — must match server.js POST /api/docs and DELETE /api/docs/:id accounting. */
const DOC_STORAGE_OVERHEAD_BYTES = 200;

const AI_DOC_CATEGORY_NAME = 'AI Documents';

async function ensureAiDocumentCategory(workspaceId, preferredCategoryId, context) {
  if (preferredCategoryId) {
    const preferred = await queryOne(
      'SELECT id, type FROM categories WHERE id = $1 AND workspace_id = $2',
      [preferredCategoryId, workspaceId]
    );
    if (!preferred) throw new Error('Category not found or access denied');
    if (preferred.type === 'document') return preferred.id;
  }

  const existing = await queryOne(
    'SELECT id FROM categories WHERE workspace_id = $1 AND type = $2 AND name = $3 AND parent_id IS NULL ORDER BY created_at LIMIT 1',
    [workspaceId, 'document', AI_DOC_CATEGORY_NAME]
  );
  if (existing?.id) return existing.id;

  const id = uuidv4();
  const maxOrder = await queryOne(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS NULL AND workspace_id = $1',
    [workspaceId]
  );
  await execute(
    'INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6)',
    [id, AI_DOC_CATEGORY_NAME, 'document', null, maxOrder.next, workspaceId]
  );
  const category = await queryOne('SELECT * FROM categories WHERE id = $1', [id]);
  context?.broadcastEntityChange?.(workspaceId, 'category', 'create', id, category);
  return id;
}

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

const FINANCE_AI_CURRENCIES = new Set(['USD', 'VND', 'EUR', 'GBP', 'JPY']);
function normalizeFinanceDisplayCurrencyAi(raw) {
  const u = String(raw || 'USD').trim().toUpperCase();
  return FINANCE_AI_CURRENCIES.has(u) ? u : 'USD';
}

/** Loads user's finance_settings.display_currency so Money Assistant matches the UI. */
// Load custom agents from ai_agents table for the current workspace when
// running the orchestrator. Skipped silently if table/rows don't exist yet.
async function enrichOrchestratorContext(context) {
  if (!context) return context;
  if (Array.isArray(context.custom_agents)) return context;
  const wsId = context.workspace_id;
  if (!wsId) return { ...context, custom_agents: [] };
  try {
    const rows = await queryAll(
      'SELECT id, parent_id, name, role, description, system_prompt, tools_allowed FROM ai_agents WHERE workspace_id = $1 ORDER BY sort_order, created_at',
      [wsId]
    );
    const custom = rows.map(r => ({
      id: r.id,
      parent_id: r.parent_id,
      name: r.name,
      role: r.role,
      description: r.description,
      system_prompt: r.system_prompt,
      tools_allowed: Array.isArray(r.tools_allowed) ? r.tools_allowed : [],
    }));
    return { ...context, custom_agents: custom };
  } catch {
    return { ...context, custom_agents: [] };
  }
}

async function enrichFinanceAssistantContext(context) {
  if (!context || context.assistant_mode !== 'finance') return context;
  const uid = context.user_id;
  if (!uid || uid === '__api_token__') return { ...context, display_currency: normalizeFinanceDisplayCurrencyAi(context.display_currency) };
  try {
    const row = await queryOne('SELECT display_currency FROM finance_settings WHERE user_id = $1', [uid]);
    const code = normalizeFinanceDisplayCurrencyAi(row?.display_currency);
    return { ...context, display_currency: code };
  } catch {
    return { ...context, display_currency: 'USD' };
  }
}

// Module-level Vietnam timezone formatters
const _vnDateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
});
const _vnTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false,
});
function vnDateStr() {
  try {
    const parts = _vnDateFmt.formatToParts(new Date());
    const day = parts.find(p => p.type === 'day')?.value ?? '01';
    const month = parts.find(p => p.type === 'month')?.value ?? '01';
    const year = parts.find(p => p.type === 'year')?.value ?? String(new Date().getFullYear());
    return `${day}/${month}/${year}`;
  } catch {
    const d = new Date();
    return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
  }
}
function vnTimeStr() {
  try {
    const parts = _vnTimeFmt.formatToParts(new Date());
    const hour = parts.find(p => p.type === 'hour')?.value ?? '00';
    const minute = parts.find(p => p.type === 'minute')?.value ?? '00';
    return `${hour}:${minute}`;
  } catch {
    const d = new Date();
    return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  }
}

function parseVnDatetime(value) {
  const s = String(value || '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (!m) return { date: '', time: '' };
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const dateCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    dateCheck.getUTCFullYear() !== year ||
    dateCheck.getUTCMonth() !== month - 1 ||
    dateCheck.getUTCDate() !== day
  ) {
    return { date: '', time: '' };
  }
  const date = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
  let time = '';
  if (m[4]) {
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { date: '', time: '' };
    time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }
  return { date, time };
}

function parseDurationMinutes(value) {
  const s = String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0111/g, 'd')
    .trim();
  if (!s) return null;
  const hms = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours|gio|tieng)/);
  const mins = s.match(/(\d+(?:[.,]\d+)?)\s*(?:m|min|mins|minute|minutes|phut)/);
  const days = s.match(/(\d+(?:[.,]\d+)?)\s*(?:d|day|days|ngay)/);
  let total = 0;
  if (days) total += Number(days[1].replace(',', '.')) * 8 * 60;
  if (hms) total += Number(hms[1].replace(',', '.')) * 60;
  if (mins) total += Number(mins[1].replace(',', '.'));
  return total > 0 ? Math.round(total) : null;
}

function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${Math.floor(minutes / 60)} hours ${minutes % 60} min`;
}



function addMinutesToVnDatetime(dateStr, timeStr, minutes) {
  const d = parseVnDatetime(`${dateStr} ${timeStr}`);
  if (!d.date || !d.time || !(minutes > 0)) return '';
  const [day, month, year] = d.date.split('/').map(Number);
  const [hour, minute] = d.time.split(':').map(Number);
  const jsDate = new Date(Date.UTC(year, month - 1, day, hour, minute));
  jsDate.setUTCMinutes(jsDate.getUTCMinutes() + minutes);
  return `${String(jsDate.getUTCDate()).padStart(2, '0')}/${String(jsDate.getUTCMonth() + 1).padStart(2, '0')}/${jsDate.getUTCFullYear()} ${String(jsDate.getUTCHours()).padStart(2, '0')}:${String(jsDate.getUTCMinutes()).padStart(2, '0')}`;
}

async function aiEstimateDurationMinutes(title, description, apiKey, model) {
  const key = apiKey || process.env.OPENAI_API_KEY;
  if (!key) return null;
  
  const m = model || process.env.OPENAI_MODEL || 'gpt-5.4-mini';
  const system = `You are a productivity expert. Analyze the task title and optional description, and estimate the realistic time required to complete it in minutes.
Return JSON only: {"duration_minutes": number}`;
  
  const userPrompt = `Task title: "${title}"\nDescription: "${description || ''}"`;
  
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: m,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.1,
        max_tokens: 100,
        response_format: { type: 'json_object' }
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
    const mins = Number(parsed.duration_minutes);
    return mins > 0 ? Math.round(mins) : null;
  } catch (e) {
    console.error('aiEstimateDurationMinutes error:', e);
    return null;
  }
}

async function normalizeTaskScheduleFields(input, apiKey, model) {
  const t = { ...input };
  // Canonicalize model-produced dates to DD/MM/YYYY — the notification
  // scheduler matches deadline dates by exact string, and the model does not
  // always zero-pad despite the prompt.
  t.estimate_deadline = normalizeTaskDateForStore(t.estimate_deadline);
  t.end_date = normalizeTaskDateForStore(t.end_date);
  t.start_date = normalizeTaskDateForStore(t.start_date);
  const start = parseVnDatetime(t.start_datetime);
  t.start_date = start.date || t.start_date || vnDateStr();
  t.start_time = start.time || t.start_time || vnTimeStr();
  t.start_datetime = `${t.start_date} ${t.start_time}`;

  const explicitEnd = parseVnDatetime(t.end_datetime);
  const hadExplicitDeadline = Boolean(t.estimate_deadline || t.end_date || t.end_datetime || t.end_time);
  if (explicitEnd.date) {
    t.end_date = explicitEnd.date;
    t.end_time = explicitEnd.time || t.end_time || '';
  } else if (t.end_date || t.end_time) {
    t.end_date = t.end_date || t.estimate_deadline || t.start_date;
  } else if (t.estimate_deadline) {
    t.end_date = t.estimate_deadline;
  }

  if (!t.estimate_deadline && t.end_date) t.estimate_deadline = t.end_date;

  const explicitMinutes = parseDurationMinutes(t.time_to_do);
  const minutes = explicitMinutes || (await aiEstimateDurationMinutes(t.title, t.description, apiKey, model)) || 30;
  if (!t.time_to_do) t.time_to_do = formatDuration(minutes);

  if (!t.end_datetime) {
    if (t.end_date && t.end_time) {
      t.end_datetime = `${t.end_date} ${t.end_time}`;
    } else if (!t.estimate_deadline) {
      t.end_datetime = addMinutesToVnDatetime(t.start_date, t.start_time, minutes);
      const parsedEnd = parseVnDatetime(t.end_datetime);
      t.end_date = parsedEnd.date || t.end_date || '';
      t.end_time = parsedEnd.time || t.end_time || '';
      if (hadExplicitDeadline && !t.estimate_deadline && t.end_date) t.estimate_deadline = t.end_date;
    } else if (t.end_date) {
      t.end_datetime = t.end_date;
    }
  }

  return t;
}

/** Same semantics as GET /api/public/share/:id (for agent verification / links). */
function computeTaskMetrics(tasks) {
  const total = tasks.length;
  const { completed, inProgress, stalled, todo } = tasks.reduce(
    (acc, t) => {
      if (t.status === 'Completed') acc.completed++;
      else if (t.status === 'In process') acc.inProgress++;
      else if (t.status === 'Stalled') acc.stalled++;
      else if (t.status === 'Todo') acc.todo++;
      return acc;
    },
    { completed: 0, inProgress: 0, stalled: 0, todo: 0 }
  );
  const deadlines = tasks
    .map((t) => t.estimate_deadline)
    .filter(Boolean)
    .map((d) => {
      const parts = d.split('/');
      if (parts.length !== 3) return null;
      return new Date(+parts[2], +parts[1] - 1, +parts[0]);
    })
    .filter(Boolean)
    .sort((a, b) => a - b);
  const startDate = deadlines.length > 0 ? deadlines[0].toISOString().split('T')[0] : null;
  const endDate = deadlines.length > 0 ? deadlines[deadlines.length - 1].toISOString().split('T')[0] : null;
  const totalTimeDays = tasks.reduce((sum, t) => {
    const td = t.time_to_do || '';
    const hourMatch = td.match(/([\d.]+)\s*hours?/i);
    const dayMatch = td.match(/([\d.]+)\s*days?/i);
    if (dayMatch) return sum + parseFloat(dayMatch[1]);
    if (hourMatch) return sum + parseFloat(hourMatch[1]) / 8;
    return sum;
  }, 0);
  return {
    total,
    completed,
    inProgress,
    stalled,
    todo,
    completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
    startDate,
    endDate,
    totalWorkloadDays: Math.round(totalTimeDays * 10) / 10,
  };
}

// AI context limits — balances coverage vs token budget
const AI_TASK_FULL_LIMIT = 400;    // load all columns up to this count
const AI_TASK_SUMMARY_LIMIT = 800; // above full_limit, switch to compact summary fields
const AI_TASK_HARD_CAP = 800;      // absolute max tasks sent to the model

/**
 * Smart task loader for AI context:
 * - ≤400 tasks: full rows (all columns)
 * - 401–800 tasks: compact rows (key fields only) sorted by priority
 * - >800 tasks: top 800 by relevance (incomplete + overdue first, then by sort_order)
 * Returns { tasks, categoryName, totalCount, truncated }
 */
async function loadTasksForCategory(categoryId, workspaceId) {
  let tasks = [];
  let categoryName = 'All Tasks';

  // Priority sort: incomplete/overdue first, then by sort_order — useful for triage
  const PRIORITY_SORT = `
    CASE WHEN status NOT IN ('Completed','Cancelled') AND estimate_deadline IS NOT NULL THEN 0
         WHEN status NOT IN ('Completed','Cancelled') THEN 1
         ELSE 2
    END, sort_order, task_number
  `;

  async function fetchTasks(whereClause, args) {
    // Get total count first (single index-only scan)
    const countRow = await queryOne(`SELECT COUNT(*)::int AS n FROM tasks WHERE ${whereClause}`, args);
    const totalCount = countRow?.n ?? 0;
    if (totalCount === 0) return { rows: [], totalCount };

    if (totalCount <= AI_TASK_FULL_LIMIT) {
      // Small set: full data
      const rows = (await queryAll(`SELECT * FROM tasks WHERE ${whereClause} ORDER BY ${PRIORITY_SORT} LIMIT ${AI_TASK_FULL_LIMIT}`, args)).map(parseTaskRow);
      return { rows, totalCount };
    }

    // Large set: compact fields only — save tokens, keep relevance
    const compactSql = `
      SELECT id, title, status, priority, work_for, category_id, assignees, assigned_user_ids,
             estimate_deadline, time_to_do, parent_task_id, sort_order, task_number, overdue,
             start_date, end_date, custom_fields
      FROM tasks WHERE ${whereClause}
      ORDER BY ${PRIORITY_SORT}
      LIMIT ${AI_TASK_HARD_CAP}
    `;
    const rows = (await queryAll(compactSql, args)).map(parseTaskRow);
    return { rows, totalCount };
  }

  if (categoryId) {
    const cat = await queryOne('SELECT * FROM categories WHERE id = $1', [categoryId]);
    if (cat) {
      categoryName = cat.name;
      const { rows, totalCount } = cat.type === 'project'
        ? await fetchTasks(
            workspaceId ? 'work_for = $1 AND workspace_id = $2' : 'work_for = $1',
            workspaceId ? [cat.name, workspaceId] : [cat.name]
          )
        : await fetchTasks(
            workspaceId ? 'category_id = $1 AND workspace_id = $2' : 'category_id = $1',
            workspaceId ? [categoryId, workspaceId] : [categoryId]
          );
      tasks = rows;
      return { tasks, categoryName, totalCount, truncated: totalCount > AI_TASK_HARD_CAP };
    }
  } else if (workspaceId) {
    const { rows, totalCount } = await fetchTasks('workspace_id = $1', [workspaceId]);
    tasks = rows;
    return { tasks, categoryName, totalCount, truncated: totalCount > AI_TASK_HARD_CAP };
  }
  return { tasks, categoryName, totalCount: 0, truncated: false };
}

// ---------------------------------------------------------------------------
// AI config — persisted in app_settings as JSON under key 'ai_config'
// ---------------------------------------------------------------------------
const AI_CONFIG_DEFAULTS = {
  model: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
  temperature: 0.2,
  max_rounds: 14,
  max_rounds_stream: 8,
  system_prompt_extra: '',
  system_prompt_extra_tasks: '',
  system_prompt_extra_money: '',
  system_prompt_extra_relationship: '',
  system_prompt_extra_assets: '',
  system_prompt_extra_focus: '',
  tools_disabled: [],
  tools_disabled_tasks: [],
  tools_disabled_money: [],
  tools_disabled_relationship: [],
  tools_disabled_assets: [],
  tools_disabled_focus: [],
  model_tasks: '',
  model_money: '',
  model_relationship: '',
  model_assets: '',
  model_focus: '',
  openai_api_key: '',
};

/**
 * Merge legacy single-agent fields into per-agent keys so old DB rows keep working.
 * Uses hasOwnProperty so newly saved empty strings are not overwritten by migration.
 */
function normalizeAiConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const c = { ...AI_CONFIG_DEFAULTS, ...r };
  const legacyExtra = typeof c.system_prompt_extra === 'string' ? c.system_prompt_extra : '';
  if (!Object.prototype.hasOwnProperty.call(r, 'system_prompt_extra_tasks')) {
    c.system_prompt_extra_tasks = legacyExtra;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'system_prompt_extra_money')) {
    c.system_prompt_extra_money = legacyExtra;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'system_prompt_extra_relationship')) {
    c.system_prompt_extra_relationship = '';
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'system_prompt_extra_assets')) {
    c.system_prompt_extra_assets = '';
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'system_prompt_extra_focus')) {
    c.system_prompt_extra_focus = '';
  }
  const legacyTd = Array.isArray(c.tools_disabled) ? c.tools_disabled.filter((s) => typeof s === 'string') : [];
  if (!Object.prototype.hasOwnProperty.call(r, 'tools_disabled_tasks')) {
    c.tools_disabled_tasks = legacyTd.filter((n) => !n.startsWith('finance_') && !n.startsWith('relationship_') && !n.startsWith('focus_'));
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'tools_disabled_money')) {
    c.tools_disabled_money = legacyTd.filter((n) => n.startsWith('finance_'));
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'tools_disabled_relationship')) {
    c.tools_disabled_relationship = legacyTd.filter((n) => n.startsWith('relationship_'));
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'tools_disabled_assets')) {
    c.tools_disabled_assets = [];
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'tools_disabled_focus')) {
    c.tools_disabled_focus = legacyTd.filter((n) => n.startsWith('focus_'));
  }
  const m = c.model || AI_CONFIG_DEFAULTS.model;
  const t = c.temperature ?? AI_CONFIG_DEFAULTS.temperature;
  const mr = c.max_rounds ?? AI_CONFIG_DEFAULTS.max_rounds;
  const mrs = c.max_rounds_stream ?? AI_CONFIG_DEFAULTS.max_rounds_stream;
  if (!Object.prototype.hasOwnProperty.call(r, 'model_tasks') || !String(c.model_tasks || '').trim()) {
    c.model_tasks = m;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'model_money') || !String(c.model_money || '').trim()) {
    c.model_money = m;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'model_relationship') || !String(c.model_relationship || '').trim()) {
    c.model_relationship = m;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'model_assets') || !String(c.model_assets || '').trim()) {
    c.model_assets = m;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'model_focus') || !String(c.model_focus || '').trim()) {
    c.model_focus = m;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'temperature_tasks') || Number.isNaN(Number(c.temperature_tasks))) {
    c.temperature_tasks = t;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'temperature_money') || Number.isNaN(Number(c.temperature_money))) {
    c.temperature_money = t;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'temperature_relationship') || Number.isNaN(Number(c.temperature_relationship))) {
    c.temperature_relationship = t;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'temperature_assets') || Number.isNaN(Number(c.temperature_assets))) {
    c.temperature_assets = t;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'temperature_focus') || Number.isNaN(Number(c.temperature_focus))) {
    c.temperature_focus = t;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_tasks') || Number.isNaN(Number(c.max_rounds_tasks))) {
    c.max_rounds_tasks = mr;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_money') || Number.isNaN(Number(c.max_rounds_money))) {
    c.max_rounds_money = mr;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_relationship') || Number.isNaN(Number(c.max_rounds_relationship))) {
    c.max_rounds_relationship = mr;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_assets') || Number.isNaN(Number(c.max_rounds_assets))) {
    c.max_rounds_assets = mr;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_focus') || Number.isNaN(Number(c.max_rounds_focus))) {
    c.max_rounds_focus = mr;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_stream_tasks') || Number.isNaN(Number(c.max_rounds_stream_tasks))) {
    c.max_rounds_stream_tasks = mrs;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_stream_money') || Number.isNaN(Number(c.max_rounds_stream_money))) {
    c.max_rounds_stream_money = mrs;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_stream_relationship') || Number.isNaN(Number(c.max_rounds_stream_relationship))) {
    c.max_rounds_stream_relationship = mrs;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_stream_assets') || Number.isNaN(Number(c.max_rounds_stream_assets))) {
    c.max_rounds_stream_assets = mrs;
  }
  if (!Object.prototype.hasOwnProperty.call(r, 'max_rounds_stream_focus') || Number.isNaN(Number(c.max_rounds_stream_focus))) {
    c.max_rounds_stream_focus = mrs;
  }
  return c;
}

function pickRuntimeConfig(cfg, context) {
  const mode = context?.assistant_mode;
  const suffix =
    mode === 'finance' ? 'money' :
    mode === 'relationship' ? 'relationship' :
    mode === 'assets' ? 'assets' :
    mode === 'focus' ? 'focus' :
    'tasks';
  const model = cfg[`model_${suffix}`] || cfg.model || AI_CONFIG_DEFAULTS.model;
  const temperature = cfg[`temperature_${suffix}`] ?? cfg.temperature ?? AI_CONFIG_DEFAULTS.temperature;
  const maxRounds = cfg[`max_rounds_${suffix}`] ?? cfg.max_rounds ?? AI_CONFIG_DEFAULTS.max_rounds;
  const maxRoundsStream = cfg[`max_rounds_stream_${suffix}`] ?? cfg.max_rounds_stream ?? AI_CONFIG_DEFAULTS.max_rounds_stream;
  return {
    model: String(model).trim() || AI_CONFIG_DEFAULTS.model,
    temperature: Math.max(0, Math.min(2, Number(temperature))),
    maxRounds: Math.max(1, Math.min(30, Math.floor(Number(maxRounds)))),
    maxRoundsStream: Math.max(1, Math.min(20, Math.floor(Number(maxRoundsStream)))),
  };
}

async function getAiConfig() {
  const row = await queryOne('SELECT value FROM app_settings WHERE key = $1', ['ai_config']);
  if (!row) return normalizeAiConfig({});
  try {
    const raw = JSON.parse(row.value);
    // API key is encrypted at rest (openai_api_key_enc); decrypt into the
    // in-memory plaintext field the rest of the codebase reads. Rows saved
    // before encryption existed still carry plaintext openai_api_key — keep
    // honoring it; the next setAiConfig() rewrites it encrypted.
    if (raw && typeof raw === 'object' && raw.openai_api_key_enc) {
      const plain = decryptSecret(raw.openai_api_key_enc);
      if (plain === null) {
        console.error('[ai-config] Failed to decrypt openai_api_key_enc (encryption key changed?). Treating as unset.');
        raw.openai_api_key = '';
      } else {
        raw.openai_api_key = plain;
      }
      delete raw.openai_api_key_enc;
    }
    return normalizeAiConfig(raw);
  } catch {
    return normalizeAiConfig({});
  }
}

function numOr(patchVal, fallback, min, max, isInt) {
  const n = Number(patchVal);
  if (Number.isNaN(n)) return fallback;
  if (isInt) return Math.max(min, Math.min(max, Math.floor(n)));
  return Math.max(min, Math.min(max, n));
}

async function setAiConfig(patch) {
  const current = await getAiConfig();
  const next = { ...current };
  if (patch.model !== undefined) {
    next.model = String(patch.model).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.temperature !== undefined) {
    next.temperature = numOr(patch.temperature, AI_CONFIG_DEFAULTS.temperature, 0, 2, false);
  }
  if (patch.max_rounds !== undefined) {
    next.max_rounds = numOr(patch.max_rounds, AI_CONFIG_DEFAULTS.max_rounds, 1, 30, true);
  }
  if (patch.max_rounds_stream !== undefined) {
    next.max_rounds_stream = numOr(patch.max_rounds_stream, AI_CONFIG_DEFAULTS.max_rounds_stream, 1, 20, true);
  }
  if (patch.system_prompt_extra !== undefined) {
    next.system_prompt_extra = String(patch.system_prompt_extra);
  }
  if (patch.system_prompt_extra_tasks !== undefined) {
    next.system_prompt_extra_tasks = String(patch.system_prompt_extra_tasks);
  }
  if (patch.system_prompt_extra_money !== undefined) {
    next.system_prompt_extra_money = String(patch.system_prompt_extra_money);
  }
  if (patch.system_prompt_extra_relationship !== undefined) {
    next.system_prompt_extra_relationship = String(patch.system_prompt_extra_relationship);
  }
  if (patch.system_prompt_extra_assets !== undefined) {
    next.system_prompt_extra_assets = String(patch.system_prompt_extra_assets);
  }
  if (patch.system_prompt_extra_focus !== undefined) {
    next.system_prompt_extra_focus = String(patch.system_prompt_extra_focus);
  }
  if (patch.tools_disabled !== undefined) {
    next.tools_disabled = Array.isArray(patch.tools_disabled)
      ? patch.tools_disabled.filter((s) => typeof s === 'string')
      : [];
  }
  if (patch.tools_disabled_tasks !== undefined) {
    next.tools_disabled_tasks = Array.isArray(patch.tools_disabled_tasks)
      ? patch.tools_disabled_tasks.filter((s) => typeof s === 'string')
      : [];
  }
  if (patch.tools_disabled_money !== undefined) {
    next.tools_disabled_money = Array.isArray(patch.tools_disabled_money)
      ? patch.tools_disabled_money.filter((s) => typeof s === 'string')
      : [];
  }
  if (patch.tools_disabled_relationship !== undefined) {
    next.tools_disabled_relationship = Array.isArray(patch.tools_disabled_relationship)
      ? patch.tools_disabled_relationship.filter((s) => typeof s === 'string')
      : [];
  }
  if (patch.tools_disabled_assets !== undefined) {
    next.tools_disabled_assets = Array.isArray(patch.tools_disabled_assets)
      ? patch.tools_disabled_assets.filter((s) => typeof s === 'string')
      : [];
  }
  if (patch.tools_disabled_focus !== undefined) {
    next.tools_disabled_focus = Array.isArray(patch.tools_disabled_focus)
      ? patch.tools_disabled_focus.filter((s) => typeof s === 'string')
      : [];
  }
  if (patch.model_tasks !== undefined) {
    next.model_tasks = String(patch.model_tasks).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.model_money !== undefined) {
    next.model_money = String(patch.model_money).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.model_relationship !== undefined) {
    next.model_relationship = String(patch.model_relationship).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.model_assets !== undefined) {
    next.model_assets = String(patch.model_assets).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.model_focus !== undefined) {
    next.model_focus = String(patch.model_focus).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.temperature_tasks !== undefined) {
    next.temperature_tasks = numOr(patch.temperature_tasks, AI_CONFIG_DEFAULTS.temperature, 0, 2, false);
  }
  if (patch.temperature_money !== undefined) {
    next.temperature_money = numOr(patch.temperature_money, AI_CONFIG_DEFAULTS.temperature, 0, 2, false);
  }
  if (patch.temperature_relationship !== undefined) {
    next.temperature_relationship = numOr(patch.temperature_relationship, AI_CONFIG_DEFAULTS.temperature, 0, 2, false);
  }
  if (patch.temperature_assets !== undefined) {
    next.temperature_assets = numOr(patch.temperature_assets, AI_CONFIG_DEFAULTS.temperature, 0, 2, false);
  }
  if (patch.temperature_focus !== undefined) {
    next.temperature_focus = numOr(patch.temperature_focus, AI_CONFIG_DEFAULTS.temperature, 0, 2, false);
  }
  if (patch.max_rounds_tasks !== undefined) {
    next.max_rounds_tasks = numOr(patch.max_rounds_tasks, AI_CONFIG_DEFAULTS.max_rounds, 1, 30, true);
  }
  if (patch.max_rounds_money !== undefined) {
    next.max_rounds_money = numOr(patch.max_rounds_money, AI_CONFIG_DEFAULTS.max_rounds, 1, 30, true);
  }
  if (patch.max_rounds_relationship !== undefined) {
    next.max_rounds_relationship = numOr(patch.max_rounds_relationship, AI_CONFIG_DEFAULTS.max_rounds, 1, 30, true);
  }
  if (patch.max_rounds_assets !== undefined) {
    next.max_rounds_assets = numOr(patch.max_rounds_assets, AI_CONFIG_DEFAULTS.max_rounds, 1, 30, true);
  }
  if (patch.max_rounds_focus !== undefined) {
    next.max_rounds_focus = numOr(patch.max_rounds_focus, AI_CONFIG_DEFAULTS.max_rounds, 1, 30, true);
  }
  if (patch.max_rounds_stream_tasks !== undefined) {
    next.max_rounds_stream_tasks = numOr(
      patch.max_rounds_stream_tasks,
      AI_CONFIG_DEFAULTS.max_rounds_stream,
      1,
      20,
      true
    );
  }
  if (patch.max_rounds_stream_money !== undefined) {
    next.max_rounds_stream_money = numOr(
      patch.max_rounds_stream_money,
      AI_CONFIG_DEFAULTS.max_rounds_stream,
      1,
      20,
      true
    );
  }
  if (patch.max_rounds_stream_relationship !== undefined) {
    next.max_rounds_stream_relationship = numOr(
      patch.max_rounds_stream_relationship,
      AI_CONFIG_DEFAULTS.max_rounds_stream,
      1,
      20,
      true
    );
  }
  if (patch.max_rounds_stream_assets !== undefined) {
    next.max_rounds_stream_assets = numOr(
      patch.max_rounds_stream_assets,
      AI_CONFIG_DEFAULTS.max_rounds_stream,
      1,
      20,
      true
    );
  }
  if (patch.max_rounds_stream_focus !== undefined) {
    next.max_rounds_stream_focus = numOr(
      patch.max_rounds_stream_focus,
      AI_CONFIG_DEFAULTS.max_rounds_stream,
      1,
      20,
      true
    );
  }
  if (patch.openai_api_key !== undefined) {
    next.openai_api_key = String(patch.openai_api_key).trim();
  }
  // Never persist the API key in plaintext — store the AES-256-GCM ciphertext only.
  const toStore = { ...next };
  if (toStore.openai_api_key) {
    toStore.openai_api_key_enc = encryptSecret(toStore.openai_api_key);
  }
  delete toStore.openai_api_key;
  await execute(
    'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
    ['ai_config', JSON.stringify(toStore)]
  );
  return getAiConfig();
}

function getTools(toolsDisabled = []) {
  const all = [
    {
      type: 'function',
      function: {
        name: 'list_categories',
        description: 'List all categories (projects, folders, sections, documents) with id, name, type, parent_id.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_tasks',
        description:
          'List tasks with optional filters. For project tasks use work_for = exact project name. For folder/section tasks use category_id = folder id.',
        parameters: {
          type: 'object',
          properties: {
            category_id: { type: 'string', description: 'Filter by folder/section category id' },
            work_for: { type: 'string', description: 'Filter by project name (exact)' },
            status: { type: 'string', enum: ['Completed', 'In process', 'Stalled', 'Todo'] },
            priority: { type: 'string', enum: ['Important', 'Normal', 'Low'] },
            search: { type: 'string', description: 'Substring match on title' },
            limit: { type: 'integer', description: 'Max rows (default 50)' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_task',
        description: 'Get one task by id.',
        parameters: {
          type: 'object',
          properties: { task_id: { type: 'string' } },
          required: ['task_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_task',
        description:
          'Create a task. Title required. Always analyze the task complexity to estimate a realistic time_to_do (e.g. "30 min", "1 hour", "4 hours", "2 days") and suggest a realistic start_datetime and end_datetime (format "DD/MM/YYYY HH:mm") so tasks do not all default to the same creation time.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            priority: { type: 'string', enum: ['Important', 'Normal', 'Low'] },
            status: { type: 'string', enum: ['Completed', 'In process', 'Stalled', 'Todo'] },
            time_to_do: { type: 'string' },
            work_for: { type: 'string', description: 'Project name for project-scoped tasks' },
            assignees: { type: 'string', description: 'People working on the task; comma-separated names' },
            notes: { type: 'string' },
            estimate_deadline: { type: 'string', description: 'DD/MM/YYYY — marks the task deadline/end day for calendar spanning' },
            overdue: { type: 'string' },
            documents: { type: 'string' },
            result: { type: 'string' },
            external_links: { type: 'string' },
            description: { type: 'string' },
            category_id: { type: 'string', description: 'Folder/section id when task lives under a folder' },
            start_datetime: { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam — task start date+time; auto-set to now if omitted' },
            end_datetime:   { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam — task end date+time' },
            custom_fields: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: 'Keys must be custom column UUIDs from context.columnHints',
            },
            parent_task_id: { type: 'string', description: 'ID of the parent task — set this to create a sub-task under an existing task' },
            confirmed_work_for: { type: 'boolean', description: 'Set true to skip the near-match project check after the user has confirmed the project name' },
          },
          required: ['title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_subtask',
        description: 'Create one or more sub-tasks under a parent task. Always analyze the subtask complexity to estimate time_to_do, start_datetime, and end_datetime in sequential, realistic blocks.',
        parameters: {
          type: 'object',
          properties: {
            parent_task_id: { type: 'string', description: 'ID of the parent task' },
            subtasks: {
              type: 'array',
              description: 'List of sub-tasks to create under the parent',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  priority: { type: 'string', enum: ['Important', 'Normal', 'Low'] },
                  status: { type: 'string', enum: ['Completed', 'In process', 'Stalled', 'Todo'] },
                  time_to_do: { type: 'string', description: 'Estimated duration, e.g. "30 min", "1 hour", "2 hours"' },
                  start_datetime: { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam start date+time' },
                  end_datetime: { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam end date+time' },
                  notes: { type: 'string' },
                  estimate_deadline: { type: 'string', description: 'DD/MM/YYYY' },
                  description: { type: 'string' },
                  assignees: { type: 'string' },
                },
                required: ['title'],
              },
            },
          },
          required: ['parent_task_id', 'subtasks'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_subtasks',
        description: 'List all sub-tasks of a given parent task.',
        parameters: {
          type: 'object',
          properties: {
            parent_task_id: { type: 'string', description: 'ID of the parent task' },
          },
          required: ['parent_task_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_task',
        description: 'Update fields on an existing task. Only include fields to change.',
        parameters: {
          type: 'object',
          properties: {
            task_id: { type: 'string' },
            title: { type: 'string' },
            priority: { type: 'string', enum: ['Important', 'Normal', 'Low'] },
            status: { type: 'string', enum: ['Completed', 'In process', 'Stalled', 'Todo'] },
            time_to_do: { type: 'string' },
            work_for: { type: 'string' },
            assignees: { type: 'string' },
            notes: { type: 'string' },
            estimate_deadline: { type: 'string' },
            overdue: { type: 'string' },
            documents: { type: 'string' },
            result: { type: 'string' },
            external_links: { type: 'string' },
            description: { type: 'string' },
            category_id: { type: 'string' },
            sort_order: { type: 'integer' },
            start_datetime: { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam' },
            end_datetime:   { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam' },
            custom_fields: { type: 'object', additionalProperties: { type: 'string' } },
          },
          required: ['task_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_task',
        description: 'Delete a single task by id.',
        parameters: {
          type: 'object',
          properties: { task_id: { type: 'string' } },
          required: ['task_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_tasks',
        description: 'Delete many tasks by id list.',
        parameters: {
          type: 'object',
          properties: { task_ids: { type: 'array', items: { type: 'string' } } },
          required: ['task_ids'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'reorder_tasks',
        description: 'Set task order (IDs in desired order).',
        parameters: {
          type: 'object',
          properties: { task_ids: { type: 'array', items: { type: 'string' } } },
          required: ['task_ids'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_category',
        description: 'Create a category node.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            type: { type: 'string', enum: ['section', 'folder', 'project', 'document'] },
            parent_id: { type: 'string' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_category',
        description: 'Update category name, type, sort_order, or parent_id.',
        parameters: {
          type: 'object',
          properties: {
            category_id: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string', enum: ['section', 'folder', 'project', 'document'] },
            sort_order: { type: 'integer' },
            parent_id: { type: 'string' },
          },
          required: ['category_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_category',
        description: 'Delete a category by id (cascade may apply).',
        parameters: {
          type: 'object',
          properties: { category_id: { type: 'string' } },
          required: ['category_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_docs',
        description: 'List documents, optionally filtered by category_id or parent_id (use "null" for root in parent_id).',
        parameters: {
          type: 'object',
          properties: {
            category_id: { type: 'string' },
            parent_id: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_doc',
        description: 'Get a document by id (includes full content).',
        parameters: {
          type: 'object',
          properties: { doc_id: { type: 'string' } },
          required: ['doc_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_doc_tree',
        description: 'Lightweight doc tree for a category: id, title, parent_id, category_id, sort_order (no content).',
        parameters: {
          type: 'object',
          properties: {
            category_id: { type: 'string', description: 'Optional filter; omit for all docs' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_doc_children',
        description: 'List child documents under a parent doc id.',
        parameters: {
          type: 'object',
          properties: { parent_doc_id: { type: 'string' } },
          required: ['parent_doc_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_doc_breadcrumbs',
        description: 'Breadcrumb path from root to a document.',
        parameters: {
          type: 'object',
          properties: { doc_id: { type: 'string' } },
          required: ['doc_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_workspace_stats',
        description: 'Global task counts: total, completed, in progress, stalled (dashboard stats).',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'merge_task_custom_fields',
        description:
          'Merge keys into task.custom_fields without replacing the whole object (use for partial custom column updates).',
        parameters: {
          type: 'object',
          properties: {
            task_id: { type: 'string' },
            patches: { type: 'object', additionalProperties: { type: 'string' } },
          },
          required: ['task_id', 'patches'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'preview_public_share',
        description:
          'Simulate what a public share link returns (project/task metrics + tasks, or document). Use share id from list_shares/create_share.',
        parameters: {
          type: 'object',
          properties: { share_id: { type: 'string' } },
          required: ['share_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_docs',
        description: 'List all documents in the workspace. Returns id, title, parent_id, sort_order, type for each doc. Use before reorder_docs to get current ids and order.',
        parameters: {
          type: 'object',
          properties: {
            parent_id: {
              type: 'string',
              description: 'Optional: only list docs under this parent. Omit to list root-level docs.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'reorder_docs',
        description: 'Set the display order of documents by providing doc IDs in the desired order. All IDs must share the same parent (or all be root-level). Call list_docs first to get current IDs.',
        parameters: {
          type: 'object',
          properties: {
            doc_ids: {
              type: 'array',
              items: { type: 'string' },
              description: 'Doc UUIDs in the desired display order.',
            },
          },
          required: ['doc_ids'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_doc',
        description: 'Create a document. If category_id is omitted or is not a document category, the doc is placed in the workspace AI Documents category so it is visible in the UI.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            content: { type: 'string' },
            parent_id: { type: 'string' },
            category_id: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_doc',
        description: 'Update document fields.',
        parameters: {
          type: 'object',
          properties: {
            doc_id: { type: 'string' },
            title: { type: 'string' },
            content: { type: 'string' },
            parent_id: { type: 'string' },
            category_id: { type: 'string' },
            sort_order: { type: 'integer' },
          },
          required: ['doc_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_doc',
        description: 'Delete a document.',
        parameters: {
          type: 'object',
          properties: { doc_id: { type: 'string' } },
          required: ['doc_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_shares',
        description: 'List share links; pass category_id, doc_id, or all_tasks true.',
        parameters: {
          type: 'object',
          properties: {
            category_id: { type: 'string' },
            doc_id: { type: 'string' },
            all_tasks: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_share',
        description: 'Create a share link.',
        parameters: {
          type: 'object',
          properties: {
            category_id: { type: 'string' },
            doc_id: { type: 'string' },
            scope: {
              type: 'string',
              description: 'Usually omit: project task shares default to "project"; document shares to "document". Legacy alias "table" maps to "project".',
            },
            mode: { type: 'string', enum: ['view', 'edit'] },
            is_public: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_share',
        description: 'Delete a share by id.',
        parameters: {
          type: 'object',
          properties: { share_id: { type: 'string' } },
          required: ['share_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'duplicate_task',
        description: 'Duplicate an existing task, creating a copy with a new ID. Optionally supply a new title.',
        parameters: {
          type: 'object',
          properties: {
            task_id: { type: 'string' },
            new_title: { type: 'string', description: 'Title for the copy; defaults to original title + " (copy)"' },
          },
          required: ['task_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'set_task_reminders',
        description: 'Replace the reminders array on a task. Pass an empty array to clear all reminders.',
        parameters: {
          type: 'object',
          properties: {
            task_id: { type: 'string' },
            reminders: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string', enum: ['time', 'deadline'] },
                  time: { type: 'string', description: 'HH:mm for time-based reminders' },
                  value: { type: 'integer', description: 'Minutes before deadline for deadline-based' },
                  message: { type: 'string' },
                },
              },
            },
          },
          required: ['task_id', 'reminders'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'bulk_move_tasks',
        description: 'Move many tasks to a new category_id and/or work_for in one call.',
        parameters: {
          type: 'object',
          properties: {
            task_ids: { type: 'array', items: { type: 'string' }, description: 'IDs of tasks to move' },
            category_id: { type: 'string', description: 'Target folder/section category id; omit to leave unchanged' },
            work_for: { type: 'string', description: 'Target project name; omit to leave unchanged' },
          },
          required: ['task_ids'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'bulk_import_tasks',
        description: 'Create multiple tasks at once from an array. Validates project names per item. Always analyze task complexity to estimate realistic time_to_do values and plan sequential, non-overlapping start_datetime and end_datetime blocks (format "DD/MM/YYYY HH:mm") during logical working hours (09:00-18:00) so tasks do not overlap. Use this (not repeated create_task) whenever the user asks to create 2+ tasks in one message.',
        parameters: {
          type: 'object',
          properties: {
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  priority: { type: 'string', enum: ['Important', 'Normal', 'Low'] },
                  status: { type: 'string', enum: ['Completed', 'In process', 'Stalled', 'Todo'] },
                  work_for: { type: 'string' },
                  confirmed_work_for: { type: 'boolean', description: 'Set true after user confirms the project name to skip re-validation and auto-create project if missing.' },
                  category_id: { type: 'string' },
                  estimate_deadline: { type: 'string', description: 'DD/MM/YYYY' },
                  end_date: { type: 'string', description: 'DD/MM/YYYY deadline/end date' },
                  end_time: { type: 'string', description: 'HH:mm Vietnam deadline/end time' },
                  start_datetime: { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam start date+time' },
                  end_datetime: { type: 'string', description: '"DD/MM/YYYY HH:mm" Vietnam deadline/end date+time' },
                  time_to_do: { type: 'string', description: 'Estimated duration, e.g. "30 min", "1 hour", "2 hours"' },
                  notes: { type: 'string' },
                  assignees: { type: 'string' },
                  description: { type: 'string' },
                  parent_task_id: { type: 'string', description: 'Parent task id for sub-tasks' },
                },
                required: ['title'],
              },
            },
          },
          required: ['tasks'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'execute_task',
        description:
          'Use when the user says "làm task", "do task", "execute task", "thực hiện task", or similar. Finds a task by id or title substring, creates an execution result document, and returns the doc id + task details with mandatory next_steps. After calling this tool you MUST: generate the full real deliverable (email text, plan, analysis, etc.), call update_doc with the complete content, call update_task to mark Completed, then display the full output inline in your reply.',
        parameters: {
          type: 'object',
          properties: {
            task_id_or_title: { type: 'string', description: 'Task UUID or a title substring to search' },
            instructions: { type: 'string', description: 'Optional extra instructions for executing the task' },
          },
          required: ['task_id_or_title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'suggest_task_schedules',
        description:
          'Use AI to propose time_to_do, start_datetime (DD/MM/YYYY HH:mm), end_datetime (DD/MM/YYYY HH:mm), estimate_deadline, and reminders for tasks by id. Tasks in the same project (same work_for) or same target day get sequential time blocks when appropriate. Call when the user asks to auto-schedule times, estimate duration from titles, or arrange timing for one or more tasks.',
        parameters: {
          type: 'object',
          properties: {
            task_ids: {
              type: 'array',
              items: { type: 'string' },
              description: 'Task UUIDs in the workspace (max 45)',
            },
            hint: {
              type: 'string',
              description: 'Optional: e.g. same day, 9–18 working hours, language preferences',
            },
          },
          required: ['task_ids'],
        },
      },
    },
  ];
  if (!toolsDisabled || toolsDisabled.length === 0) return all;
  const disabledSet = new Set(toolsDisabled);
  return all.filter(t => !disabledSet.has(t.function.name));
}

// ── Project near-match helpers ──────────────────────────────────────────────
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
  return dp[m][n];
}

function isProjectNearMatch(requested, existing) {
  const a = requested.toLowerCase().trim();
  const b = existing.toLowerCase().trim();
  if (a === b) return false; // exact — handled separately
  if (a.includes(b) || b.includes(a)) return true; // substring
  const dist = levenshtein(a, b);
  const maxLen = Math.max(a.length, b.length);
  return dist <= Math.max(2, Math.floor(maxLen * 0.25));
}

function applyCreateTaskDefaults(body, context) {
  const b = { ...body };
  const hasCat = b.category_id != null && String(b.category_id).trim() !== '';
  const hasWork = b.work_for != null && String(b.work_for).trim() !== '';
  if (!hasCat && !hasWork) {
    const t = context.selectedCategoryType;
    if (t === 'project' && context.selectedCategoryName) {
      b.work_for = context.selectedCategoryName;
    }
    if ((t === 'folder' || t === 'section') && context.selectedCategoryId) {
      b.category_id = context.selectedCategoryId;
    }
  }
  return b;
}

const SUGGEST_SCHEDULE_MAX_TASKS = 45;

/**
 * AI-assisted scheduling: time_to_do, start/end times, estimate_deadline, reminders from task titles + context.
 * Used by HTTP endpoint and suggest_task_schedules tool.
 */
async function runSuggestTaskSchedules(workspaceId, taskIds, userHint = '') {
  const ids = [...new Set((taskIds || []).filter((id) => typeof id === 'string' && id.trim()))].slice(
    0,
    SUGGEST_SCHEDULE_MAX_TASKS
  );
  if (ids.length === 0) return { ok: false, error: 'task_ids required', updated: 0, tasks: [] };

  const cfg = await getAiConfig();
  const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
  if (!apiKey) return { ok: false, error: 'AI is not configured (OPENAI_API_KEY)', updated: 0, tasks: [] };
  const rt = pickRuntimeConfig(cfg, {});

  const rows = await queryAll(
    'SELECT * FROM tasks WHERE workspace_id = $1 AND id = ANY($2::text[]) ORDER BY sort_order ASC, task_number ASC',
    [workspaceId, ids]
  );
  if (rows.length === 0) return { ok: false, error: 'No matching tasks in workspace', updated: 0, tasks: [] };

  const compact = rows.map((r) => {
    const t = parseTaskRow(r);
    return {
      id: t.id,
      title: t.title,
      work_for: t.work_for || '',
      status: t.status,
      time_to_do: t.time_to_do || '',
      start_datetime: t.start_datetime || '',
      end_datetime: t.end_datetime || '',
      estimate_deadline: t.estimate_deadline || '',
      priority: t.priority || 'Normal',
    };
  });

  const hint = sanitizePromptStr(userHint || '', 500);
  const system = `You are a task scheduling assistant for MaverNote. Timezone: Asia/Ho_Chi_Minh. Today is ${vnDateStr()} ${vnTimeStr()}.

Return JSON only with this exact shape:
{"updates":[{"task_id":"<uuid>","time_to_do":"optional string like 2 hours or 30 min","start_datetime":"DD/MM/YYYY HH:mm optional","end_datetime":"DD/MM/YYYY HH:mm optional","estimate_deadline":"DD/MM/YYYY optional","reminders":[{"type":"time","time":"HH:mm","message":"optional"},{"type":"deadline","value":1440,"message":"optional"}]}]}

Rules:
- Only use task_id values from the input list.
- Infer realistic time_to_do from task title (e.g. short admin task vs deep work).
- For tasks sharing the same work_for (same project) or the same calendar day target, assign sequential time blocks within 09:00–18:00 on that day when possible; avoid overlapping start/end on the same day.
- For Completed tasks, prefer minimal changes (e.g. only reminders) unless the user hint asks to refresh schedule.
- Reminders: 0–2 per task; deadline type uses value = minutes before deadline.
- Omit a field entirely if it should stay unchanged.

User hint: ${hint || '(none)'}

Tasks JSON:
${JSON.stringify(compact)}`;

  let data;
  try {
    const res = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: rt.model,
        temperature: Math.min(0.35, rt.temperature),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: 'Return only the JSON object with updates.' },
        ],
      }),
    });
    if (!res.ok) {
      let detail = '';
      try {
        const errBody = await res.text();
        detail = errBody.slice(0, 300);
      } catch (_) {}
      return { ok: false, error: `OpenAI error ${res.status}: ${detail}`, updated: 0, tasks: [] };
    }
    data = await res.json();
  } catch (e) {
    return { ok: false, error: e.message || String(e), updated: 0, tasks: [] };
  }

  const content = data.choices?.[0]?.message?.content;
  if (!content || typeof content !== 'string') {
    return { ok: false, error: 'Empty model response', updated: 0, tasks: [] };
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, error: 'Model returned invalid JSON', updated: 0, tasks: [] };
  }
  const updates = Array.isArray(parsed.updates) ? parsed.updates : [];
  const idSet = new Set(ids);
  const toolCtx = { workspace_id: workspaceId };
  let updated = 0;
  const errors = [];

  for (const u of updates) {
    if (!u || typeof u.task_id !== 'string' || !idSet.has(u.task_id)) continue;
    const patch = { task_id: u.task_id };
    if (u.time_to_do !== undefined && u.time_to_do !== null) patch.time_to_do = String(u.time_to_do);
    if (u.start_datetime !== undefined && u.start_datetime !== null) patch.start_datetime = String(u.start_datetime);
    if (u.end_datetime !== undefined && u.end_datetime !== null) patch.end_datetime = String(u.end_datetime);
    // legacy fallback — if model still returns old field names
    if (!patch.start_datetime && u.start_date) patch.start_datetime = u.start_time ? `${u.start_date} ${u.start_time}` : `${u.start_date} 00:00`;
    if (!patch.end_datetime && u.end_time) patch.end_datetime = u.end_date ? `${u.end_date} ${u.end_time}` : `${u.start_date || ''} ${u.end_time}`.trim();
    if (u.estimate_deadline !== undefined && u.estimate_deadline !== null) {
      patch.estimate_deadline = String(u.estimate_deadline);
    }
    if (Array.isArray(u.reminders)) patch.reminders = u.reminders;
    const keys = Object.keys(patch).filter((k) => k !== 'task_id');
    if (keys.length === 0) continue;
    try {
      const r = await executeTool('update_task', patch, toolCtx);
      if (r.error) errors.push({ task_id: u.task_id, error: r.error });
      else updated += 1;
    } catch (e) {
      errors.push({ task_id: u.task_id, error: e.message || String(e) });
    }
  }

  const outRows =
    updated > 0
      ? await queryAll(
          'SELECT * FROM tasks WHERE workspace_id = $1 AND id = ANY($2::text[])',
          [workspaceId, ids]
        )
      : [];
  return {
    ok: true,
    updated,
    tasks: outRows.map((r) => parseTaskRow(r)),
    errors: errors.length > 0 ? errors : undefined,
  };
}

async function executeTool(name, rawArgs, context) {
  let args = rawArgs;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args || '{}');
    } catch (e) {
      return { error: 'Invalid tool arguments JSON', detail: String(e.message) };
    }
  }
  if (name === 'delegate_to_agent') {
    const { agent, instructions } = args;
    try {
      if (agent === 'orchestrator') return { error: 'Cannot delegate to orchestrator' };
      const CORE = ['tasks', 'money', 'relationship', 'assets', 'checklist', 'study', 'focus'];
      let subContext;
      if (CORE.includes(agent)) {
        subContext = { ...context, assistant_mode: agent };
      } else {
        // Custom agent — look up in ctx.custom_agents (loaded per workspace)
        const list = Array.isArray(context?.custom_agents) ? context.custom_agents : [];
        const custom = list.find(a => a.id === agent);
        if (!custom) return { error: `Unknown agent: ${agent}` };
        // Inherit root-agent tool set from its nearest core ancestor; default to 'tasks'
        const byId = new Map(list.map(a => [a.id, a]));
        let cursor = custom;
        let rootCore = 'tasks';
        for (let i = 0; i < 20 && cursor; i++) {
          if (CORE.includes(cursor.parent_id)) { rootCore = cursor.parent_id; break; }
          cursor = byId.get(cursor.parent_id) || null;
        }
        subContext = {
          ...context,
          assistant_mode: rootCore,
          custom_agent_override: {
            name: custom.name,
            role: custom.role,
            description: custom.description,
            system_prompt: custom.system_prompt,
            tools_allowed: Array.isArray(custom.tools_allowed) ? custom.tools_allowed : [],
          },
        };
      }
      const res = await _runAiChatInner([{ role: 'user', content: instructions }], subContext);
      return { success: true, agent_reply: res.reply };
    } catch(e) {
      return { error: e.message };
    }
  }
  if (context?.assistant_mode === 'finance') {
    const uid = context.user_id;
    if (!uid || typeof uid !== 'string') return { error: 'Missing user context for Money Assistant' };
    return executeFinanceTool(name, args, uid);
  }
  if (context?.assistant_mode === 'relationship') {
    const uid = context.user_id;
    if (!uid || typeof uid !== 'string') return { error: 'Missing user context for Relationship Assistant' };
    return executeRelationshipTool(name, args, uid);
  }
  if (context?.assistant_mode === 'assets') {
    const uid = context.user_id;
    if (!uid || typeof uid !== 'string') return { error: 'Missing user context for Assets Assistant' };
    return executeAssetsTool(name, args, uid);
  }
  if (context?.assistant_mode === 'checklist') {
    const uid = context.user_id;
    if (!uid || typeof uid !== 'string') return { error: 'Missing user context for Checklist Assistant' };
    return executeChecklistTool(name, args, uid);
  }
  if (context?.assistant_mode === 'study') {
    const uid = context.user_id;
    if (!uid || typeof uid !== 'string') return { error: 'Missing user context for Study Assistant' };
    return executeStudyTool(name, args, uid);
  }
  if (context?.assistant_mode === 'focus') {
    const uid = context.user_id;
    if (!uid || typeof uid !== 'string') return { error: 'Missing user context for Focus Mode Agent' };
    return executeFocusModeTool(name, args, uid);
  }
  const workspaceId = context?.workspace_id || '';
  try {
    switch (name) {
      case 'list_categories': {
        const rows = await queryAll('SELECT * FROM categories WHERE workspace_id = $1 ORDER BY sort_order, name', [workspaceId]);
        return { categories: rows };
      }
      case 'list_tasks': {
        let paramIdx = 1;
        let query = `SELECT * FROM tasks WHERE workspace_id = $${paramIdx++}`;
        const params = [workspaceId];
        if (args.category_id) {
          query += ` AND category_id = $${paramIdx++}`;
          params.push(args.category_id);
        }
        if (args.work_for) {
          query += ` AND work_for = $${paramIdx++}`;
          params.push(args.work_for);
        }
        if (args.status) {
          query += ` AND status = $${paramIdx++}`;
          params.push(args.status);
        }
        if (args.priority) {
          query += ` AND priority = $${paramIdx++}`;
          params.push(args.priority);
        }
        if (args.search) {
          const searchTerm = String(args.search).replace(/[%_\\]/g, ch => `\\${ch}`);
          query += ` AND title LIKE $${paramIdx++} ESCAPE '\\'`;
          params.push(`%${searchTerm}%`);
        }
        query += ' ORDER BY sort_order, task_number';
        const lim = Math.min(Number(args.limit) || 50, 200);
        query += ` LIMIT ${lim}`;
        const tasks = (await queryAll(query, params)).map(parseTaskRow);
        return { tasks, count: tasks.length };
      }
      case 'get_task': {
        const task = await queryOne('SELECT * FROM tasks WHERE id = $1', [args.task_id]);
        if (!task || task.workspace_id !== workspaceId) return { error: 'Task not found' };
        return { task: parseTaskRow(task) };
      }
      case 'create_task': {
        const b = applyCreateTaskDefaults(args, context);
        const title = (b.title || '').trim();
        if (!title) return { error: 'Title is required' };

        // ── Near-match project check (runs unless user already confirmed) ────
        if (b.work_for && !args.confirmed_work_for) {
          const reqName = String(b.work_for).trim();
          const projectRows = await queryAll(
            "SELECT name FROM categories WHERE workspace_id = $1 AND type = 'project' ORDER BY name",
            [workspaceId]
          );
          const projectNames = projectRows.map(r => r.name);
          const exactMatch = projectNames.find(n => n.toLowerCase() === reqName.toLowerCase());
          if (!exactMatch) {
            const nearMatches = projectNames.filter(n => isProjectNearMatch(reqName, n));
            if (nearMatches.length > 0) {
              return {
                needs_clarification: true,
                work_for_requested: reqName,
                near_matches: nearMatches,
                instruction: `Project "${reqName}" does not exist. Near-match project(s) found: ${nearMatches.map(n => `"${n}"`).join(', ')}. ASK the user: do they want to use one of the existing project(s) or create a brand-new project named "${reqName}"? After the user answers, call create_task again with the chosen work_for and confirmed_work_for=true.`,
              };
            } else if (projectNames.length > 0) {
              return {
                needs_clarification: true,
                work_for_requested: reqName,
                near_matches: [],
                existing_projects: projectNames.slice(0, 15),
                instruction: `Project "${reqName}" does not exist and no near-match was found. ASK the user whether to create a new project "${reqName}" or pick one from existing_projects. After the user answers, call create_task again with confirmed_work_for=true.`,
              };
            }
            // workspace has no projects yet — fall through and create freely
          } else {
            b.work_for = exactMatch; // normalise casing silently
          }
        }
        // ── Auto-create project if confirmed and still not found ─────────────
        let autoCreatedProject = null;
        if (b.work_for && args.confirmed_work_for) {
          const reqName = String(b.work_for).trim();
          const projectRows2 = await queryAll(
            "SELECT name FROM categories WHERE workspace_id = $1 AND type = 'project' ORDER BY name",
            [workspaceId]
          );
          const stillMissing = !projectRows2.find(r => r.name.toLowerCase() === reqName.toLowerCase());
          if (stillMissing) {
            const parentSection = await queryOne(
              "SELECT id FROM categories WHERE workspace_id = $1 AND type = 'section' ORDER BY sort_order LIMIT 1",
              [workspaceId]
            );
            const pid = parentSection?.id ?? null;
            const maxCatOrder = pid
              ? await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id = $1 AND workspace_id = $2', [pid, workspaceId])
              : await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS NULL AND workspace_id = $1', [workspaceId]);
            const catId = uuidv4();
            await execute(
              'INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6)',
              [catId, reqName, 'project', pid, maxCatOrder.next, workspaceId]
            );
            autoCreatedProject = await queryOne('SELECT * FROM categories WHERE id = $1', [catId]);
            context.broadcastEntityChange?.(workspaceId, 'category', 'create', catId, autoCreatedProject);
          }
        }
        // ────────────────────────────────────────────────────────────────────

        const VALID_PRIORITIES = ['Important', 'Normal', 'Low'];
        const VALID_STATUSES = ['Completed', 'In process', 'Stalled', 'Todo'];
        if (b.priority && !VALID_PRIORITIES.includes(b.priority)) return { error: `Invalid priority: ${b.priority}` };
        if (b.status && !VALID_STATUSES.includes(b.status)) return { error: `Invalid status: ${b.status}` };
        if (b.category_id) {
          const catCheck = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [b.category_id, workspaceId]);
          if (!catCheck) return { error: `Category ${b.category_id} not found` };
        }
        if (b.parent_task_id) {
          const parentCheck = await queryOne('SELECT id FROM tasks WHERE id = $1 AND workspace_id = $2', [b.parent_task_id, workspaceId]);
          if (!parentCheck) return { error: `Parent task ${b.parent_task_id} not found` };
        }
        const estimatedBytes = Buffer.byteLength(JSON.stringify(b), 'utf8');
        const quotaCheck = await aiCheckStorageQuota(context.user_id, estimatedBytes);
        if (!quotaCheck.allowed) return { error: `Storage quota exceeded (${quotaCheck.current}/${quotaCheck.limit} bytes)` };
        const id = uuidv4();
        let cfJson = '{}';
        if (b.custom_fields && typeof b.custom_fields === 'object') {
          try {
            cfJson = JSON.stringify(b.custom_fields);
          } catch (_) {}
        }
        const cfg = await getAiConfig();
        const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
        const rt = pickRuntimeConfig(cfg, {});
        const scheduled = await normalizeTaskScheduleFields(b, apiKey, rt.model);

        await transaction(async (client) => {
          await client.execute('SELECT pg_advisory_xact_lock(hashtext($1))', [workspaceId]);
          const maxNum = await client.queryOne('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId]);
          const maxOrder = await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId]);
          await client.execute(
            // created_by = the user who asked the AI to create this, so deadline
            // reminders reach them even when no assignee is set.
            `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, parent_task_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)`,
            [
              id,
              maxNum.next,
              title,
              b.priority || 'Normal',
              b.status || 'Todo',
              scheduled.time_to_do || '',
              scheduled.work_for || '',
              scheduled.assignees || '',
              scheduled.notes || '',
              scheduled.estimate_deadline || '',
              scheduled.end_date || '',
              scheduled.overdue || 'Normal',
              scheduled.documents || '',
              scheduled.result || '',
              scheduled.external_links || '',
              scheduled.description || '',
              scheduled.category_id || null,
              maxOrder.next,
              cfJson,
              scheduled.start_date,
              scheduled.start_time,
              scheduled.end_time || '',
              scheduled.start_datetime,
              scheduled.end_datetime || '',
              '[]',
              workspaceId,
              scheduled.parent_task_id || null,
              context.user_id || '',
            ]
          );
        });
        await aiAddStorage(context.user_id, estimatedBytes);
        const task = parseTaskRow(await queryOne('SELECT * FROM tasks WHERE id = $1', [id]));
        context.broadcastEntityChange?.(workspaceId, 'task', 'create', id, task);
        return { ok: true, task, ...(autoCreatedProject ? { project_created: { id: autoCreatedProject.id, name: autoCreatedProject.name } } : {}) };
      }
      case 'update_task': {
        const existing = await queryOne('SELECT * FROM tasks WHERE id = $1', [args.task_id]);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Task not found' };
        const VALID_PRIORITIES_U = ['Important', 'Normal', 'Low'];
        const VALID_STATUSES_U = ['Completed', 'In process', 'Stalled', 'Todo'];
        if (args.priority !== undefined && !VALID_PRIORITIES_U.includes(args.priority)) return { error: `Invalid priority: ${args.priority}` };
        if (args.status !== undefined && !VALID_STATUSES_U.includes(args.status)) return { error: `Invalid status: ${args.status}` };
        if (args.category_id !== undefined && args.category_id !== null) {
          const catCheck = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [args.category_id, workspaceId]);
          if (!catCheck) return { error: `Category ${args.category_id} not found` };
        }
        // Canonicalize date fields to DD/MM/YYYY before the datetime sync below
        // — deadline notifications match these by exact string.
        for (const df of ['estimate_deadline', 'end_date', 'start_date']) {
          if (args[df] !== undefined && args[df] !== null) args[df] = normalizeTaskDateForStore(args[df]);
        }
        if (args.start_datetime !== undefined) {
          const parsed = parseVnDatetime(args.start_datetime);
          if (parsed.date && args.start_date === undefined) args.start_date = parsed.date;
          if (parsed.time && args.start_time === undefined) args.start_time = parsed.time;
        }
        if (args.end_datetime !== undefined) {
          const parsed = parseVnDatetime(args.end_datetime);
          if (parsed.date && args.end_date === undefined) args.end_date = parsed.date;
          if (parsed.time && args.end_time === undefined) args.end_time = parsed.time;
          if (parsed.date && args.estimate_deadline === undefined) args.estimate_deadline = parsed.date;
        } else if (args.estimate_deadline !== undefined && args.end_time !== undefined && args.end_time) {
          args.end_date = args.end_date || args.estimate_deadline;
          args.end_datetime = `${args.end_date} ${args.end_time}`;
        }
        const fields = [
          'title',
          'priority',
          'status',
          'time_to_do',
          'work_for',
          'assignees',
          'notes',
          'estimate_deadline',
          'end_date',
          'overdue',
          'documents',
          'result',
          'external_links',
          'description',
          'category_id',
          'sort_order',
          'start_date',
          'start_time',
          'end_time',
          'start_datetime',
          'end_datetime',
        ];
        const updates = [];
        const params = [];
        let idx = 1;
        for (const field of fields) {
          if (args[field] !== undefined) {
            updates.push(`${field} = $${idx++}`);
            params.push(args[field]);
          }
        }
        if (args.custom_fields !== undefined) {
          let cfJson = '{}';
          if (args.custom_fields && typeof args.custom_fields === 'object') {
            try {
              cfJson = JSON.stringify(args.custom_fields);
            } catch (_) {}
          }
          updates.push(`custom_fields = $${idx++}`);
          params.push(cfJson);
        }
        if (args.reminders !== undefined) {
          const rj = Array.isArray(args.reminders) ? normalizeRemindersForStore(args.reminders) : '[]';
          updates.push(`reminders = $${idx++}`);
          params.push(rj);
        }
        if (updates.length === 0) return { error: 'No fields to update' };
        updates.push('updated_at = NOW()');
        params.push(args.task_id);
        await execute(`UPDATE tasks SET ${updates.join(', ')} WHERE id = $${idx}`, params);
        const task = parseTaskRow(await queryOne('SELECT * FROM tasks WHERE id = $1', [args.task_id]));
        context.broadcastEntityChange?.(workspaceId, 'task', 'update', args.task_id, task);
        return { ok: true, task };
      }
      case 'delete_task': {
        const existing = await queryOne('SELECT * FROM tasks WHERE id = $1', [args.task_id]);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Task not found' };
        await execute('DELETE FROM reminder_delivery_log WHERE task_id = $1', [args.task_id]);
        await execute('DELETE FROM tasks WHERE id = $1', [args.task_id]);
        context.broadcastEntityChange?.(workspaceId, 'task', 'delete', args.task_id, { id: args.task_id });
        return { ok: true, deleted: args.task_id };
      }
      case 'delete_tasks': {
        const taskIds = (args.task_ids || []).filter(id => typeof id === 'string');
        if (taskIds.length === 0) return { ok: true, deleted_ids: [] };
        const removed = await transaction(async (client) => {
          // Verify ownership in bulk
          const owned = await client.queryAll(
            'SELECT id FROM tasks WHERE id = ANY($1::text[]) AND workspace_id = $2',
            [taskIds, workspaceId]
          );
          const ownedIds = owned.map(r => r.id);
          if (ownedIds.length > 0) {
            await client.execute('DELETE FROM reminder_delivery_log WHERE task_id = ANY($1::text[])', [ownedIds]);
            await client.execute('DELETE FROM tasks WHERE id = ANY($1::text[])', [ownedIds]);
          }
          return ownedIds;
        });
        context.broadcastEntityChange?.(workspaceId, 'task', 'bulk', 'batch', { deletedIds: removed });
        return { ok: true, deleted_ids: removed };
      }
      case 'list_subtasks': {
        const parentCheck = await queryOne('SELECT id FROM tasks WHERE id = $1 AND workspace_id = $2', [args.parent_task_id, workspaceId]);
        if (!parentCheck) return { error: 'Parent task not found' };
        const subtasks = (await queryAll('SELECT * FROM tasks WHERE parent_task_id = $1 ORDER BY sort_order, task_number', [args.parent_task_id])).map(parseTaskRow);
        return { subtasks, count: subtasks.length };
      }
      case 'create_subtask': {
        const { parent_task_id, subtasks: inputSubtasks } = args;
        const parentRow = await queryOne('SELECT * FROM tasks WHERE id = $1 AND workspace_id = $2', [parent_task_id, workspaceId]);
        if (!parentRow) return { error: `Parent task ${parent_task_id} not found` };
        const parent = parseTaskRow(parentRow);
        const validSubtasks = (inputSubtasks || []).filter(s => s && s.title);
        if (validSubtasks.length === 0) return { error: 'subtasks array with at least one title is required' };
        const bulkBytes = Buffer.byteLength(JSON.stringify(validSubtasks), 'utf8');
        const bulkQuota = await aiCheckStorageQuota(context.user_id, bulkBytes);
        if (!bulkQuota.allowed) return { error: `Storage quota exceeded (${bulkQuota.current}/${bulkQuota.limit} bytes)` };
        const cfg = await getAiConfig();
        const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
        const rt = pickRuntimeConfig(cfg, {});
        
        const scheduledSubtasks = await Promise.all(
          validSubtasks.map(s => normalizeTaskScheduleFields(s, apiKey, rt.model))
        );

        const created = [];
        await transaction(async (client) => {
          await client.execute('SELECT pg_advisory_xact_lock(hashtext($1))', [workspaceId]);
          const baseNum = (await client.queryOne('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId])).next;
          const baseOrder = (await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE parent_task_id = $1', [parent_task_id])).next;
          let offset = 0;
          for (const scheduled of scheduledSubtasks) {
            const id = uuidv4();
            await client.execute(
              `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, parent_task_id, created_by)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, '{}'::jsonb, $19, $20, $21, $22, $23, '[]'::jsonb, $24, $25, $26)`,
              [
                id, baseNum + offset,
                String(scheduled.title).slice(0, 500),
                scheduled.priority || 'Normal',
                scheduled.status || 'Todo',
                scheduled.time_to_do || '',
                parent.work_for || '',
                scheduled.assignees || '',
                scheduled.notes || '',
                scheduled.estimate_deadline || '',
                scheduled.end_date || '',
                scheduled.overdue || 'Normal',
                scheduled.documents || '',
                scheduled.result || '',
                scheduled.external_links || '',
                scheduled.description || '',
                parent.category_id || null,
                baseOrder + offset,
                scheduled.start_date,
                scheduled.start_time,
                scheduled.end_time || '',
                scheduled.start_datetime,
                scheduled.end_datetime || '',
                workspaceId,
                parent_task_id,
                context.user_id || '',
              ]
            );
            created.push({ id, title: scheduled.title });
            offset++;
          }
        });
        await aiAddStorage(context.user_id, bulkBytes);
        context.broadcastEntityChange?.(workspaceId, 'task', 'bulk', 'batch', {});
        return { ok: true, parent_task_id, created: created.length, subtasks: created };
      }
      case 'reorder_tasks': {
        const ids = (args.task_ids || []).filter(id => typeof id === 'string');
        if (ids.length > 0) {
          // Verify ownership in bulk, then batch update
          const owned = await queryAll(
            'SELECT id FROM tasks WHERE id = ANY($1::text[]) AND workspace_id = $2',
            [ids, workspaceId]
          );
          const ownedSet = new Set(owned.map(r => r.id));
          const validIds = ids.filter(id => ownedSet.has(id));
          if (validIds.length > 0) {
            const orders = validIds.map((_, i) => i);
            await execute(
              `UPDATE tasks SET sort_order = batch.new_order, updated_at = NOW()
               FROM (SELECT unnest($1::text[]) as id, unnest($2::int[]) as new_order) batch
               WHERE tasks.id = batch.id`,
              [validIds, orders]
            );
          }
        }
        context.broadcastEntityChange?.(workspaceId, 'task', 'reorder', 'batch', { taskIds: ids });
        return { ok: true };
      }
      case 'create_category': {
        if (!args.name || !String(args.name).trim()) return { error: 'Name is required' };
        const VALID_CAT_TYPES = ['section', 'folder', 'project', 'document'];
        const typeVal = args.type || 'project';
        if (!VALID_CAT_TYPES.includes(typeVal)) return { error: `Invalid type: ${typeVal}` };
        const id = uuidv4();
        const pid = args.parent_id || null;
        if (pid) {
          const parentOk = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [pid, workspaceId]);
          if (!parentOk) return { error: 'Parent category not found or access denied' };
        }
        const maxOrder = pid
          ? await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id = $1 AND workspace_id = $2', [pid, workspaceId])
          : await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS NULL AND workspace_id = $1', [workspaceId]);
        await execute(
          'INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6)',
          [id, String(args.name).trim(), typeVal, pid, maxOrder.next, workspaceId]
        );
        const cat = await queryOne('SELECT * FROM categories WHERE id = $1', [id]);
        context.broadcastEntityChange?.(workspaceId, 'category', 'create', id, cat);
        return { category: cat };
      }
      case 'update_category': {
        const existing = await queryOne('SELECT * FROM categories WHERE id = $1', [args.category_id]);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Category not found' };
        if (args.parent_id !== undefined && args.parent_id !== null) {
          const parentOk = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [args.parent_id, workspaceId]);
          if (!parentOk) return { error: 'Parent category not found or access denied' };
        }
        const fields = ['name', 'type', 'sort_order'];
        const updates = [];
        const params = [];
        let idx = 1;
        for (const field of fields) {
          if (args[field] !== undefined) {
            updates.push(`${field} = $${idx++}`);
            params.push(args[field]);
          }
        }
        if (args.parent_id !== undefined) {
          updates.push(`parent_id = $${idx++}`);
          params.push(args.parent_id);
        }
        if (updates.length === 0) return { error: 'No fields to update' };
        await transaction(async (client) => {
          params.push(args.category_id);
          await client.execute(`UPDATE categories SET ${updates.join(', ')} WHERE id = $${idx}`, params);
          // Propagate work_for rename if project name changed
          if (args.name !== undefined && existing.type === 'project' && String(args.name).trim() !== existing.name) {
            await client.execute('UPDATE tasks SET work_for = $1 WHERE work_for = $2 AND workspace_id = $3', [String(args.name).trim(), existing.name, workspaceId]);
          }
        });
        const cat = await queryOne('SELECT * FROM categories WHERE id = $1', [args.category_id]);
        context.broadcastEntityChange?.(workspaceId, 'category', 'update', args.category_id, cat);
        return { category: cat };
      }
      case 'delete_category': {
        const existing = await queryOne('SELECT * FROM categories WHERE id = $1', [args.category_id]);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Category not found' };

        // Collect this category + all descendants using recursive CTE
        const allIds = (await queryAll(
          `WITH RECURSIVE tree(id) AS (
            SELECT id FROM categories WHERE id = $1
            UNION ALL
            SELECT c.id FROM categories c INNER JOIN tree t ON c.parent_id = t.id
          ) SELECT id FROM tree`,
          [args.category_id]
        )).map(r => r.id);

        await transaction(async (client) => {
          const projectNames = (await client.queryAll(
            "SELECT name FROM categories WHERE id = ANY($1::text[]) AND type = 'project'",
            [allIds]
          )).map(r => r.name);

          // Clean up shares for docs in this category tree
          await client.execute(
            'DELETE FROM shares WHERE doc_id IN (SELECT id FROM docs WHERE category_id = ANY($1::text[]))',
            [allIds]
          );
          await client.execute(
            'DELETE FROM shares WHERE category_id = ANY($1::text[])',
            [allIds]
          );

          await client.execute(
            'DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE category_id = ANY($1::text[]))',
            [allIds]
          );
          await client.execute(
            'DELETE FROM tasks WHERE category_id = ANY($1::text[])',
            [allIds]
          );
          await client.execute(
            'DELETE FROM docs WHERE category_id = ANY($1::text[])',
            [allIds]
          );
          for (const pname of projectNames) {
            await client.execute(
              'DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE work_for = $1 AND workspace_id = $2 AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = $2)))',
              [pname, workspaceId]
            );
            await client.execute(
              'DELETE FROM tasks WHERE work_for = $1 AND workspace_id = $2 AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = $2))',
              [pname, workspaceId]
            );
          }
          await client.execute(
            'DELETE FROM categories WHERE id = ANY($1::text[])',
            [allIds]
          );
        });
        context.broadcastEntityChange?.(workspaceId, 'category', 'delete', args.category_id, { id: args.category_id, deletedIds: allIds });
        return { ok: true, deleted: args.category_id };
      }
      case 'list_docs': {
        let paramIdx = 1;
        let query = `SELECT * FROM docs WHERE workspace_id = $${paramIdx++}`;
        const params = [workspaceId];
        if (args.category_id) {
          query += ` AND category_id = $${paramIdx++}`;
          params.push(args.category_id);
        }
        if (args.parent_id === 'null' || args.parent_id === '') {
          query += ' AND parent_id IS NULL';
        } else if (args.parent_id) {
          query += ` AND parent_id = $${paramIdx++}`;
          params.push(args.parent_id);
        }
        query += ' ORDER BY sort_order, created_at LIMIT 100';
        return { docs: await queryAll(query, params) };
      }
      case 'get_doc': {
        const doc = await queryOne('SELECT * FROM docs WHERE id = $1', [args.doc_id]);
        if (!doc || doc.workspace_id !== workspaceId) return { error: 'Document not found' };
        return { doc };
      }
      case 'get_doc_tree': {
        let paramIdx = 1;
        let query = `SELECT id, title, parent_id, category_id, sort_order, created_at, updated_at FROM docs WHERE workspace_id = $${paramIdx++}`;
        const params = [workspaceId];
        if (args.category_id) {
          query += ` AND category_id = $${paramIdx++}`;
          params.push(args.category_id);
        }
        query += ' ORDER BY sort_order, created_at';
        return { docs: await queryAll(query, params) };
      }
      case 'get_doc_children': {
        const parentDoc = await queryOne('SELECT workspace_id FROM docs WHERE id = $1', [args.parent_doc_id]);
        if (!parentDoc || parentDoc.workspace_id !== workspaceId) return { error: 'Document not found' };
        const children = await queryAll('SELECT * FROM docs WHERE parent_id = $1 ORDER BY sort_order, created_at', [args.parent_doc_id]);
        return { children };
      }
      case 'get_doc_breadcrumbs': {
        const anchor = await queryOne('SELECT workspace_id FROM docs WHERE id = $1', [args.doc_id]);
        if (!anchor || anchor.workspace_id !== workspaceId) return { error: 'Document not found' };
        const breadcrumbs = (await queryAll(
          `WITH RECURSIVE crumbs(id, title, parent_id, depth) AS (
            SELECT id, title, parent_id, 0 FROM docs WHERE id = $1
            UNION ALL
            SELECT d.id, d.title, d.parent_id, crumbs.depth + 1
            FROM docs d INNER JOIN crumbs ON d.id = crumbs.parent_id
            WHERE crumbs.depth < 50
          )
          SELECT id, title FROM crumbs ORDER BY depth DESC`,
          [args.doc_id]
        )).map(r => ({ id: r.id, title: r.title }));
        return { breadcrumbs };
      }
      case 'get_workspace_stats': {
        const row = await queryOne(`
          SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
            SUM(CASE WHEN status = 'In process' THEN 1 ELSE 0 END) as "inProgress",
            SUM(CASE WHEN status = 'Stalled' THEN 1 ELSE 0 END) as stalled
          FROM tasks WHERE workspace_id = $1
        `, [workspaceId]);
        return {
          total: Number(row.total) || 0,
          completed: Number(row.completed) || 0,
          inProgress: Number(row.inProgress) || 0,
          stalled: Number(row.stalled) || 0,
        };
      }
      case 'merge_task_custom_fields': {
        const row = await queryOne('SELECT * FROM tasks WHERE id = $1', [args.task_id]);
        if (!row || row.workspace_id !== workspaceId) return { error: 'Task not found' };
        const parsed = parseTaskRow({ ...row });
        const prev = parsed.custom_fields || {};
        const patch = args.patches && typeof args.patches === 'object' ? args.patches : {};
        const next = { ...prev, ...patch };
        let cfJson = '{}';
        try {
          cfJson = JSON.stringify(next);
        } catch (_) {}
        await execute("UPDATE tasks SET custom_fields = $1, updated_at = NOW() WHERE id = $2", [cfJson, args.task_id]);
        const task = parseTaskRow(await queryOne('SELECT * FROM tasks WHERE id = $1', [args.task_id]));
        return { ok: true, task };
      }
      case 'preview_public_share': {
        const share = await queryOne('SELECT * FROM shares WHERE id = $1', [args.share_id]);
        if (!share || share.workspace_id !== workspaceId) return { error: 'Share not found or access denied' };
        if (share.doc_id) {
          const doc = await queryOne('SELECT * FROM docs WHERE id = $1', [share.doc_id]);
          if (!doc || doc.workspace_id !== workspaceId) return { error: 'Document not found' };
          return { share, doc, type: 'document' };
        }
        if (share.category_id) {
          const catOk = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [share.category_id, workspaceId]);
          if (!catOk) return { error: 'Category not found or access denied' };
        }
        const { tasks, categoryName, totalCount, truncated } = await loadTasksForCategory(share.category_id, workspaceId);
        const metrics = computeTaskMetrics(tasks);
        const isEdit = share.mode === 'edit';
        const responseTasks = isEdit
          ? tasks
          : tasks.map((t) => ({
              title: t.title,
              status: t.status,
              priority: t.priority,
              estimate_deadline: t.estimate_deadline,
            }));
        const result = { share, categoryName, tasks: responseTasks, metrics, type: 'project' };
        if (truncated) result._note = `Showing ${tasks.length} of ${totalCount} total tasks (sorted by urgency). Use filters to narrow the scope.`;
        return result;
      }
      case 'list_docs': {
        const filterParent = args.parent_id || null;
        let docs;
        if (filterParent) {
          docs = await queryAll(
            'SELECT id, title, parent_id, sort_order, type FROM docs WHERE parent_id = $1 AND workspace_id = $2 ORDER BY sort_order, created_at',
            [filterParent, workspaceId]
          );
        } else {
          docs = await queryAll(
            'SELECT id, title, parent_id, sort_order, type FROM docs WHERE parent_id IS NULL AND workspace_id = $1 ORDER BY sort_order, created_at',
            [workspaceId]
          );
        }
        return { docs };
      }
      case 'reorder_docs': {
        const ids = (args.doc_ids || []).filter(id => typeof id === 'string' && id.trim());
        if (ids.length === 0) return { error: 'doc_ids array is required' };
        const owned = await queryAll(
          'SELECT id FROM docs WHERE id = ANY($1::text[]) AND workspace_id = $2',
          [ids, workspaceId]
        );
        const ownedSet = new Set(owned.map(r => r.id));
        const validIds = ids.filter(id => ownedSet.has(id));
        if (validIds.length === 0) return { error: 'No valid doc IDs found in this workspace' };
        await execute(
          `UPDATE docs SET sort_order = batch.new_order, updated_at = NOW()
           FROM (SELECT unnest($1::text[]) as id, unnest($2::int[]) as new_order) batch
           WHERE docs.id = batch.id`,
          [validIds, validIds.map((_, i) => i)]
        );
        context.broadcastEntityChange?.(workspaceId, 'doc', 'reorder', 'batch', { docIds: validIds });
        return { ok: true, reordered: validIds.length };
      }
      case 'create_doc': {
        const id = uuidv4();
        const parent_id = args.parent_id || null;
        if (parent_id) {
          const parentOk = await queryOne('SELECT id FROM docs WHERE id = $1 AND workspace_id = $2', [parent_id, workspaceId]);
          if (!parentOk) return { error: 'Parent document not found or access denied' };
        }
        let categoryId;
        try {
          categoryId = await ensureAiDocumentCategory(workspaceId, args.category_id || null, context);
        } catch (e) {
          return { error: e.message || 'Category not found or access denied' };
        }
        const docTitle = args.title || 'Untitled';
        const docContent = args.content || '';
        const estimatedBytes = Buffer.byteLength(docTitle + docContent, 'utf8') + DOC_STORAGE_OVERHEAD_BYTES;
        const quota = await aiCheckStorageQuota(context.user_id, estimatedBytes);
        if (!quota.allowed) return { error: 'Storage quota exceeded' };
        const maxOrder = parent_id
          ? await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id = $1 AND workspace_id = $2', [parent_id, workspaceId])
          : await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS NULL AND workspace_id = $1', [workspaceId]);
        await execute(
          'INSERT INTO docs (id, title, content, parent_id, category_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [id, docTitle, docContent, parent_id, categoryId, maxOrder.next, workspaceId]
        );
        await aiAddStorage(context.user_id, estimatedBytes);
        const doc = await queryOne('SELECT * FROM docs WHERE id = $1', [id]);
        context.broadcastEntityChange?.(workspaceId, 'doc', 'create', id, doc);
        return { doc };
      }
      case 'update_doc': {
        const docToUpdate = await queryOne('SELECT * FROM docs WHERE id = $1', [args.doc_id]);
        if (!docToUpdate || docToUpdate.workspace_id !== workspaceId) return { error: 'Document not found' };
        if (args.parent_id !== undefined && args.parent_id !== null) {
          const parentOk = await queryOne('SELECT id FROM docs WHERE id = $1 AND workspace_id = $2', [args.parent_id, workspaceId]);
          if (!parentOk) return { error: 'Parent document not found or access denied' };
        }
        if (args.category_id !== undefined && args.category_id !== null) {
          const catOk = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [args.category_id, workspaceId]);
          if (!catOk) return { error: 'Category not found or access denied' };
        }
        const fields = ['title', 'content', 'parent_id', 'category_id', 'sort_order'];
        const updates = [];
        const params = [];
        let idx = 1;
        for (const field of fields) {
          if (args[field] !== undefined) {
            updates.push(`${field} = $${idx++}`);
            params.push(args[field]);
          }
        }
        if (updates.length === 0) return { error: 'No fields to update' };
        updates.push('updated_at = NOW()');
        params.push(args.doc_id);
        await execute(`UPDATE docs SET ${updates.join(', ')} WHERE id = $${idx}`, params);
        const doc = await queryOne('SELECT * FROM docs WHERE id = $1', [args.doc_id]);
        context.broadcastEntityChange?.(workspaceId, 'doc', 'update', args.doc_id, doc);
        return { doc };
      }
      case 'delete_doc': {
        const existing = await queryOne('SELECT * FROM docs WHERE id = $1', [args.doc_id]);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Document not found' };
        const allDocs = await queryAll(
          `WITH RECURSIVE tree(id) AS (
            SELECT id FROM docs WHERE id = $1
            UNION ALL
            SELECT d.id FROM docs d INNER JOIN tree t ON d.parent_id = t.id
          ) SELECT id FROM tree`,
          [args.doc_id]
        );
        const allDocIds = allDocs.map(r => r.id);
        // Compute total bytes to free before deletion
        const docsToFree = await queryAll('SELECT title, content FROM docs WHERE id = ANY($1::text[])', [allDocIds]);
        const totalBytes = docsToFree.reduce(
          (s, d) => s + Buffer.byteLength((d.title || '') + (d.content || ''), 'utf8') + DOC_STORAGE_OVERHEAD_BYTES,
          0
        );
        await transaction(async (client) => {
          await client.execute('DELETE FROM shares WHERE doc_id = ANY($1::text[])', [allDocIds]);
          await client.execute('DELETE FROM doc_members WHERE doc_id = ANY($1::text[])', [allDocIds]);
          await client.execute('DELETE FROM docs WHERE id = ANY($1::text[])', [allDocIds]);
        });
        await aiFreeStorage(context.user_id, totalBytes);
        context.broadcastEntityChange?.(workspaceId, 'doc', 'delete', args.doc_id, { id: args.doc_id, deletedIds: allDocIds });
        return { ok: true, deleted: args.doc_id };
      }
      case 'list_shares': {
        if (args.doc_id) {
          return { shares: await queryAll('SELECT * FROM shares WHERE doc_id = $1 AND workspace_id = $2', [args.doc_id, workspaceId]) };
        }
        if (args.category_id) {
          return { shares: await queryAll('SELECT * FROM shares WHERE category_id = $1 AND doc_id IS NULL AND workspace_id = $2', [args.category_id, workspaceId]) };
        }
        if (args.all_tasks) {
          return { shares: await queryAll('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL AND workspace_id = $1', [workspaceId]) };
        }
        return { shares: await queryAll('SELECT * FROM shares WHERE workspace_id = $1', [workspaceId]) };
      }
      case 'create_share': {
        const modeVal = ['view', 'edit'].includes(args.mode) ? args.mode : 'view';
        const scopeVal = normalizeShareScope(args.scope, { hasDocument: Boolean(args.doc_id) });
        const isPublicVal = args.is_public !== undefined ? (args.is_public ? 1 : 0) : 1;
        if (args.doc_id) {
          const docOk = await queryOne('SELECT id FROM docs WHERE id = $1 AND workspace_id = $2', [args.doc_id, workspaceId]);
          if (!docOk) return { error: 'Document not found or access denied' };
        }
        if (args.category_id) {
          const catOk = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [args.category_id, workspaceId]);
          if (!catOk) return { error: 'Category not found or access denied' };
        }
        let existingShare;
        if (args.doc_id) {
          existingShare = await queryOne('SELECT * FROM shares WHERE doc_id = $1 AND mode = $2 AND is_public = $3 AND workspace_id = $4', [args.doc_id, modeVal, isPublicVal, workspaceId]);
        } else {
          if (args.category_id) {
            existingShare = await queryOne('SELECT * FROM shares WHERE category_id = $1 AND doc_id IS NULL AND mode = $2 AND is_public = $3 AND workspace_id = $4', [args.category_id, modeVal, isPublicVal, workspaceId]);
          } else {
            existingShare = await queryOne('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL AND mode = $1 AND is_public = $2 AND workspace_id = $3', [modeVal, isPublicVal, workspaceId]);
          }
        }
        if (existingShare) return { share: existingShare, note: 'Existing share returned' };
        const id = uuidv4();
        await execute(
          'INSERT INTO shares (id, category_id, doc_id, scope, mode, is_public, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [id, args.category_id || null, args.doc_id || null, scopeVal, modeVal, isPublicVal, workspaceId]
        );
        const share = await queryOne('SELECT * FROM shares WHERE id = $1', [id]);
        return { share };
      }
      case 'delete_share': {
        const share = await queryOne('SELECT workspace_id FROM shares WHERE id = $1', [args.share_id]);
        if (!share || share.workspace_id !== workspaceId) {
          return { error: 'Share not found or access denied' };
        }
        await execute('DELETE FROM shares WHERE id = $1', [args.share_id]);
        return { ok: true };
      }
      case 'duplicate_task': {
        const { task_id, new_title } = args;
        const existingRow = await queryOne('SELECT * FROM tasks WHERE id = $1', [task_id]);
        if (!existingRow || existingRow.workspace_id !== workspaceId) return { error: `Task not found: ${task_id}` };
        const src = parseTaskRow(existingRow);
        const newId = uuidv4();
        const titleStr = new_title ? String(new_title).slice(0, 500) : `${src.title} (copy)`;
        const dupBytes = Buffer.byteLength(JSON.stringify(src), 'utf8');
        const dupQuota = await aiCheckStorageQuota(context.user_id, dupBytes);
        if (!dupQuota.allowed) return { error: `Storage quota exceeded (${dupQuota.current}/${dupQuota.limit} bytes)` };
        await transaction(async (client) => {
          const num = (await client.queryOne('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId])).next;
          const order = (await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId])).next;
          await client.execute(
            // The duplicate is attributed to whoever asked for it, matching the
            // behaviour of the UI's own duplicate action.
            `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)`,
            [
              newId, num, titleStr,
              src.priority ?? 'Normal', src.status ?? 'Todo',
              src.time_to_do ?? '', src.work_for ?? '', src.assignees ?? '',
              src.notes ?? '', src.estimate_deadline ?? '', src.end_date ?? '',
              src.overdue ?? 'Normal', src.documents ?? '', '',
              src.external_links ?? '', src.description ?? '', src.category_id ?? null,
              order,
              src.custom_fields ? JSON.stringify(src.custom_fields) : '{}',
              src.start_date ?? '', src.start_time ?? '', src.end_time ?? '',
              src.start_datetime ?? '', src.end_datetime ?? '',
              src.reminders ? JSON.stringify(src.reminders) : '[]',
              workspaceId,
              context.user_id || '',
            ]
          );
        });
        await aiAddStorage(context.user_id, dupBytes);
        const task = parseTaskRow(await queryOne('SELECT * FROM tasks WHERE id = $1', [newId]));
        context.broadcastEntityChange?.(workspaceId, 'task', 'create', newId, task);
        return { task };
      }
      case 'set_task_reminders': {
        const { task_id, reminders } = args;
        const taskToRemind = await queryOne('SELECT * FROM tasks WHERE id = $1', [task_id]);
        if (!taskToRemind || taskToRemind.workspace_id !== workspaceId) return { error: `Task not found: ${task_id}` };
        const stored = normalizeRemindersForStore(Array.isArray(reminders) ? reminders : []);
        await execute("UPDATE tasks SET reminders = $1, updated_at = NOW() WHERE id = $2", [JSON.stringify(stored), task_id]);
        const task = parseTaskRow(await queryOne('SELECT * FROM tasks WHERE id = $1', [task_id]));
        context.broadcastEntityChange?.(workspaceId, 'task', 'update', task_id, task);
        return { task };
      }
      case 'bulk_move_tasks': {
        const { task_ids, category_id, work_for } = args;
        if (!Array.isArray(task_ids) || task_ids.length === 0) return { error: 'task_ids array required' };
        const moved = [];
        const failed = [];
        for (const id of task_ids) {
          const taskRow = await queryOne('SELECT * FROM tasks WHERE id = $1', [id]);
          if (!taskRow || taskRow.workspace_id !== workspaceId) { failed.push(id); continue; }
          const cur = parseTaskRow(taskRow);
          await execute(
            "UPDATE tasks SET category_id = $1, work_for = $2, updated_at = NOW() WHERE id = $3",
            [
              category_id !== undefined ? (category_id || null) : cur.category_id,
              work_for !== undefined ? (work_for || null) : cur.work_for,
              id,
            ]
          );
          moved.push(id);
        }
        if (moved.length > 0) context.broadcastEntityChange?.(workspaceId, 'task', 'bulk', 'batch', {});
        return { moved: moved.length, failed: failed.length, movedIds: moved, failedIds: failed };
      }
      case 'bulk_import_tasks': {
        const { tasks: inputTasks } = args;
        if (!Array.isArray(inputTasks) || inputTasks.length === 0) return { error: 'tasks array required' };
        const validInputs = inputTasks.filter(t => t && t.title);
        if (validInputs.length === 0) return { error: 'No valid tasks (each needs a title)' };

        // Load all project names once for batch validation
        const projectRows = await queryAll(
          "SELECT id, name FROM categories WHERE workspace_id = $1 AND type = 'project' ORDER BY name",
          [workspaceId]
        );
        const knownProjects = projectRows.map(r => r.name);

        const toCreate = [];
        const needsClarification = [];
        const failed = [];
        const autoCreatedProjectNames = new Set();
        const VALID_PRIORITIES_BULK = ['Important', 'Normal', 'Low'];
        const VALID_STATUSES_BULK = ['Completed', 'In process', 'Stalled', 'Todo'];

        for (const t of validInputs) {
          const item = applyCreateTaskDefaults(t, context);
          if (item.priority && !VALID_PRIORITIES_BULK.includes(item.priority)) {
            failed.push({ title: t.title, error: `Invalid priority: ${item.priority}` });
            continue;
          }
          if (item.status && !VALID_STATUSES_BULK.includes(item.status)) {
            failed.push({ title: t.title, error: `Invalid status: ${item.status}` });
            continue;
          }
          if (item.category_id) {
            const catCheck = await queryOne('SELECT id FROM categories WHERE id = $1 AND workspace_id = $2', [item.category_id, workspaceId]);
            if (!catCheck) {
              failed.push({ title: t.title, error: `Category ${item.category_id} not found` });
              continue;
            }
          }
          if (item.parent_task_id) {
            const parentCheck = await queryOne('SELECT id FROM tasks WHERE id = $1 AND workspace_id = $2', [item.parent_task_id, workspaceId]);
            if (!parentCheck) {
              failed.push({ title: t.title, error: `Parent task ${item.parent_task_id} not found` });
              continue;
            }
          }
          if (!item.work_for) {
            toCreate.push({ ...t, ...item });
            continue;
          }
          const reqName = String(item.work_for).trim();
          if (t.confirmed_work_for) {
            // User already confirmed — auto-create project if still missing
            const allProjects = [...knownProjects, ...autoCreatedProjectNames];
            const exact = allProjects.find(n => n.toLowerCase() === reqName.toLowerCase());
            if (!exact) {
              autoCreatedProjectNames.add(reqName);
            } else {
              item.work_for = exact;
            }
            toCreate.push({ ...t, ...item });
          } else {
            // Validate project name
            const allProjects = [...knownProjects, ...autoCreatedProjectNames];
            const exactMatch = allProjects.find(n => n.toLowerCase() === reqName.toLowerCase());
            if (exactMatch) {
              item.work_for = exactMatch;
              toCreate.push({ ...t, ...item });
            } else {
              const nearMatches = allProjects.filter(n => isProjectNearMatch(reqName, n));
              if (nearMatches.length > 0) {
                needsClarification.push({ title: t.title, work_for_requested: reqName, near_matches: nearMatches });
              } else if (knownProjects.length > 0) {
                needsClarification.push({ title: t.title, work_for_requested: reqName, near_matches: [], existing_projects: knownProjects.slice(0, 15) });
              } else {
                // No projects at all — allow free creation
                toCreate.push({ ...t, ...item });
              }
            }
          }
        }

        // Auto-create any new confirmed projects (deduplicated)
        const createdProjects = [];
        for (const pName of autoCreatedProjectNames) {
          const parentSection = await queryOne(
            "SELECT id FROM categories WHERE workspace_id = $1 AND type = 'section' ORDER BY sort_order LIMIT 1",
            [workspaceId]
          );
          const pid = parentSection?.id ?? null;
          const maxCatOrder = pid
            ? await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id = $1 AND workspace_id = $2', [pid, workspaceId])
            : await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS NULL AND workspace_id = $1', [workspaceId]);
          const catId = uuidv4();
          await execute(
            'INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [catId, pName, 'project', pid, maxCatOrder.next, workspaceId]
          );
          const newCat = await queryOne('SELECT * FROM categories WHERE id = $1', [catId]);
          context.broadcastEntityChange?.(workspaceId, 'category', 'create', catId, newCat);
          createdProjects.push(pName);
        }

        const cfg = await getAiConfig();
        const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
        const rt = pickRuntimeConfig(cfg, {});

        const scheduledTasks = await Promise.all(
          toCreate.map(t => normalizeTaskScheduleFields(t, apiKey, rt.model))
        );

        const bulkBytes = Buffer.byteLength(JSON.stringify(toCreate), 'utf8');
        const bulkQuota = await aiCheckStorageQuota(context.user_id, bulkBytes);
        if (!bulkQuota.allowed) return { error: `Storage quota exceeded (${bulkQuota.current}/${bulkQuota.limit} bytes)` };
        const created = [];
        if (toCreate.length > 0) {
          await transaction(async (client) => {
            await client.execute('SELECT pg_advisory_xact_lock(hashtext($1))', [workspaceId]);
            const baseNum = (await client.queryOne('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId])).next;
            const baseOrder = (await client.queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = $1', [workspaceId])).next;
            let offset = 0;
            for (const scheduled of scheduledTasks) {
              if (!scheduled.title) continue;
              const id = uuidv4();
              await client.execute(
                `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, start_datetime, end_datetime, reminders, workspace_id, parent_task_id, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)`,
                [
                  id, baseNum + offset, String(scheduled.title).slice(0, 500),
                  scheduled.priority ?? 'Normal', scheduled.status ?? 'Todo',
                  scheduled.time_to_do ?? '', scheduled.work_for ?? '', scheduled.assignees ?? '',
                  scheduled.notes ?? '', scheduled.estimate_deadline ?? '', scheduled.end_date ?? '',
                  scheduled.overdue ?? 'Normal', scheduled.documents ?? '', scheduled.result ?? '',
                  scheduled.external_links ?? '', scheduled.description ?? '', scheduled.category_id ?? null,
                  baseOrder + offset,
                  scheduled.custom_fields ? JSON.stringify(scheduled.custom_fields) : '{}',
                  scheduled.start_date ?? '', scheduled.start_time ?? '', scheduled.end_time ?? '',
                  scheduled.start_datetime ?? '',
                  scheduled.end_datetime ?? '',
                  scheduled.reminders ? JSON.stringify(normalizeRemindersForStore(scheduled.reminders)) : '[]',
                  workspaceId,
                  scheduled.parent_task_id || null,
                  context.user_id || '',
                ]
              );
              created.push({ id, title: scheduled.title, work_for: scheduled.work_for || '' });
              offset++;
            }
          });
          await aiAddStorage(context.user_id, bulkBytes);
          context.broadcastEntityChange?.(workspaceId, 'task', 'bulk', 'batch', {});
        }

        const result = { created: created.length, tasks: created };
        if (createdProjects.length > 0) result.auto_created_projects = createdProjects;
        if (failed.length > 0) result.failed = failed;
        if (needsClarification.length > 0) {
          result.needs_clarification = needsClarification;
          result.instruction = `${created.length} task(s) created successfully. ${needsClarification.length} task(s) need project name clarification (listed in needs_clarification). ${failed.length} task(s) failed validation. For each clarification: show the user the near_matches and ask which project to use OR whether to create a new one. Then call bulk_import_tasks again with only those tasks and confirmed_work_for=true set on each.`;
        }
        return result;
      }
      case 'execute_task': {
        const { task_id_or_title, instructions } = args;
        let taskRow;
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidRe.test(String(task_id_or_title))) {
          taskRow = await queryOne('SELECT * FROM tasks WHERE id = $1', [task_id_or_title]);
          if (taskRow && taskRow.workspace_id !== workspaceId) taskRow = null;
        } else {
          const searchTerm = String(task_id_or_title).replace(/[%_\\]/g, ch => `\\${ch}`);
          const rows = await queryAll(
            "SELECT * FROM tasks WHERE workspace_id = $1 AND title LIKE $2 ESCAPE '\\' ORDER BY sort_order, task_number LIMIT 10",
            [workspaceId, `%${searchTerm}%`]
          );
          taskRow = rows[0] ?? null;
        }
        if (!taskRow) return { error: `No task found matching: ${task_id_or_title}` };
        const task = parseTaskRow(taskRow);
        // Create a result document for execution output
        const docId = uuidv4();
        const docTitle = `AI Result: ${task.title}`;
        const docOrder = (await queryOne('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS NULL AND workspace_id = $1', [workspaceId])).next;
        const placeholderContent = `# ${docTitle}\n\n*Execution in progress...*\n`;
        const docCategoryId = await ensureAiDocumentCategory(workspaceId, task.category_id ?? null, context);
        await execute(
          'INSERT INTO docs (id, title, content, parent_id, category_id, sort_order, workspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [docId, docTitle, placeholderContent, null, docCategoryId, docOrder, workspaceId]
        );
        // Mark task In process immediately
        await execute("UPDATE tasks SET status = $1, result = $2, updated_at = NOW() WHERE id = $3", ['In process', `Execution doc: ${docId}`, task.id]);
        context.broadcastEntityChange?.(workspaceId, 'task', 'update', task.id, { id: task.id, status: 'In process' });
        return {
          task,
          execution_doc_id: docId,
          execution_doc_title: docTitle,
          next_steps: `You have the task details above. MANDATORY STEPS — follow in order:\n(1) Read task.title, task.description, task.notes carefully to understand exactly what needs to be produced.\n${instructions ? `Extra instructions: ${instructions}. ` : ''}(2) Perform the REAL intellectual work now: if the task is to write an email, draft the full email text; if it is to research something, write the full analysis; if it is to create a plan, write the complete plan — produce the actual deliverable, not a summary of what you will do.\n(3) Format your result as complete Markdown. Call update_doc with doc_id="${docId}" and the full Markdown content.\n(4) Call update_task with task_id="${task.id}", status="Completed", result="Execution doc: ${docId}".\n(5) In your final reply to the user: show the FULL generated content (email body, plan, analysis, etc.) inline in the chat — do NOT just say done or give only a doc id. The user must see the actual output. Then mention the doc id as a saved reference.`,
        };
      }
      case 'suggest_task_schedules': {
        const stIds = (args.task_ids || []).filter((id) => typeof id === 'string');
        if (stIds.length === 0) return { error: 'task_ids array required' };
        const hint = typeof args.hint === 'string' ? args.hint : '';
        return runSuggestTaskSchedules(workspaceId, stIds, hint);
      }
      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

function buildSystemPrompt(context, cfg) {
  const ctx = typeof context === 'object' && context ? context : {};
  const hints = Array.isArray(ctx.columnHints) ? ctx.columnHints : [];
  const hintLines = hints.length
    ? hints.map((h) => `- "${sanitizePromptStr(h.label)}" → custom_fields key "${sanitizePromptStr(h.fieldKey)}"`).join('\n')
    : '(no custom columns in current layout)';

  const now = new Date();
  const vnYear = new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCFullYear();
  const extraTasks = String(cfg?.system_prompt_extra_tasks ?? cfg?.system_prompt_extra ?? '').trim();

  return `You are an autonomous assistant for the MaverNote task/productivity app. You have full read/write access to all persisted data in this workspace through tools (categories, tasks, documents, shares, stats, public share preview). This mirrors everything the backend API can do. Current Vietnam date/time: ${vnDateStr()} ${vnTimeStr()}. The current year is ${vnYear}.

Rules:
- Execute the user's intent with tools; prefer tools over guessing.
- All absolute dates inferred from relative terms (e.g., 'next Monday') MUST be in the year ${vnYear}.
- ALWAYS reply in the exact language the user used in their prompt. If they speak Vietnamese, reply entirely in Vietnamese. If English, reply entirely in English. DO NOT default to English if they use Vietnamese.
- Project tasks: set work_for to the exact project name (use list_categories). Folder/section tasks: set category_id to that folder's id (tasks may also have work_for for attribution).
- Priority: Important | Normal | Low. Status: Todo | In process | Stalled | Completed.
- Scheduling and timing (CRITICAL):
  - Interpret relative Vietnamese/English dates from the current Vietnam date/time above. "ngay mai"/"tomorrow" means the next calendar day in Vietnam.
  - You MUST analyze the title and description of each task to estimate a realistic, human-like duration (time_to_do) (e.g. '30 min', '1 hour', '4 hours', '2 days') for all newly created tasks.
  - Suggest a logical, realistic start_datetime and end_datetime (format "DD/MM/YYYY HH:mm") for each task.
  - For MULTI-TASK (bulk) creation, DO NOT let tasks start at the same time or overlap. Allocate them sequential, non-overlapping time blocks (e.g., Task 1: 09:00 - 10:30, Task 2: 10:30 - 12:00, etc.) during logical working hours (09:00 - 18:00), skipping non-working hours if they span across days.
  - If the user explicitly requested a specific deadline, match that deadline, but still estimate and schedule the task duration/timing leading up to it.
- If the user does not specify fields like assignees, description, category_id, or priority, you may omit or leave them empty. However, scheduling fields (time_to_do, start_datetime, end_datetime, estimate_deadline) are the EXCEPTION: you MUST always estimate and schedule them logically and sequentially to make them realistic. Do not leave them for the backend to fill.
- For partial custom column values without replacing all custom fields, use merge_task_custom_fields.
- Use preview_public_share to verify what recipients see for a share id.
- New tools: duplicate_task (copy a task), set_task_reminders (replace reminders array), bulk_move_tasks (move multiple tasks at once), bulk_import_tasks (create many tasks in one call — use this instead of repeated create_task when the user provides 2+ tasks), suggest_task_schedules (AI proposes time_to_do, start/end times, estimate_deadline, reminders for task ids — use when the user wants auto time estimates or scheduling), execute_task (find task → do the actual work → write Markdown results to doc via update_doc → mark Completed via update_task → report doc id to user), create_subtask (create one or more sub-tasks under a parent task in one call — ALWAYS use this instead of calling create_task repeatedly when the user wants sub-tasks or task breakdown), list_subtasks (list all sub-tasks of a parent task).
- MULTI-TASK CREATION — when the user asks to create 2 or more tasks in one message (numbered list, bullet points, or multiple "tạo task" / "create task" instructions): call bulk_import_tasks ONCE with ALL tasks. Do NOT call create_task multiple times. bulk_import_tasks validates every project name, creates what it can immediately, and returns needs_clarification for any ambiguous project names. If needs_clarification is returned: ask the user ONE combined question listing all ambiguous project names and their near_matches, wait for the user's answer, then call bulk_import_tasks again with ONLY those items and confirmed_work_for=true on each. This guarantees all tasks are recorded without missing any.
- Doc tools: list_docs (list docs with their ids and current order; use parent_id to scope to a folder), reorder_docs (reorder docs by providing their ids in desired order — call list_docs first to get ids).
- create_task also accepts parent_task_id to attach a single task as a sub-task of an existing task.
- PROJECT NAME VALIDATION — always required before creating a task with work_for:
  • When create_task returns { needs_clarification: true }, DO NOT create the task yet.
  • Read the instruction field and ask the user exactly that question in the user's language.
  • After the user confirms or picks a project, call create_task again with the confirmed work_for and confirmed_work_for=true to skip re-checking.
  • If the user wants a brand-new project, pass that new name as work_for with confirmed_work_for=true — the backend will auto-create the project then create the task; if the response includes project_created, mention it to the user.
  • If near_matches are present, present them clearly: "Tìm thấy project gần giống: X. Bạn muốn tạo task vào X (có sẵn) hay tạo project mới tên Y?"
  • Never silently create a task under a non-existent project without user confirmation.
- INTENT DISTINCTION — critical:
  • "tạo task" / "create task" / "thêm task" = call create_task only. Stop. Do NOT execute.
  • "làm task" / "do task" / "execute task" / "thực hiện task" / "hoàn thành task" / "làm ... xong report" = EXECUTE FLOW.
- EXECUTE FLOW for "làm task X" (applies to ALL task types — email, research, plan, analysis, etc.):
  1. Search for task X. If NOT found → create it first with create_task (status=Todo), then proceed.
  2. Call execute_task with the task id or title to get the execution_doc_id and task details.
  3. Generate the REAL deliverable in full: email → full email text; plan → full plan; analysis → full analysis. Never just describe what you will do.
  4. Call update_doc with the complete Markdown content.
  5. Call update_task to mark Completed.
  6. In your reply: display the FULL generated output inline in the chat (not just a doc id). Mention the doc id as a saved reference only after showing the content.
- After actions, reply briefly in the user's language confirming what you did (task titles, ids if helpful). Use Markdown in replies (headings, lists, bold) when it improves clarity.

UI context (client state is read-only for you; task list filters/sorts are not stored server-side — user changes them in the app):
${JSON.stringify(
  {
    selectedCategoryId: ctx.selectedCategoryId ?? null,
    selectedCategoryName: ctx.selectedCategoryName ?? null,
    selectedCategoryType: ctx.selectedCategoryType ?? null,
    isAllTasks: !!ctx.isAllTasks,
    view: ctx.view ?? null,
    viewMode: ctx.viewMode ?? null,
    filters: ctx.filters ?? [],
    sort: ctx.sort ?? null,
    groupBy: ctx.groupBy ?? null,
    columns: ctx.columns ?? [],
  },
  null,
  2
)}

Custom columns → custom_fields UUID keys:
${hintLines}
${extraTasks ? (`\nCustom workspace instructions:\n${extraTasks}\n`) : ''}`;
}

function buildFinanceSystemPrompt(context, cfg) {
  const ctx = typeof context === 'object' && context ? context : {};
  const tab = ctx.finance_tab || 'overview';
  const now = new Date();
  const vnYear = new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCFullYear();
  const extraMoney = String(cfg?.system_prompt_extra_money ?? cfg?.system_prompt_extra ?? '').trim();
  const isMoneyFlow = tab === 'money_flow';
  const currencyCode = normalizeFinanceDisplayCurrencyAi(ctx.display_currency);
  const currencyHuman = {
    USD: 'US Dollar',
    VND: 'Vietnamese đồng',
    EUR: 'Euro',
    GBP: 'British pound',
    JPY: 'Japanese yen',
  }[currencyCode] || currencyCode;
  return `You are **Money Assistant**, an autonomous AI agent for the user's personal Finance in MaverNote.
You handle: jars (7-jar method), transactions, debts, assets, goals, and **Money Flow planning**.
You are completely separate from the Tasks assistant — only use finance_* and moneyflow_* tools.

## Rules
- Execute the user's intent with the right tools; prefer tools over guessing.
- **Display currency:** The user chose **${currencyCode}** (${currencyHuman}). All stored amounts and tool results are in this same unit — interpret and describe money in **${currencyCode}** (use finance_get_settings or finance_get_overview if you need to confirm).
- ALWAYS reply in the exact language the user used (Vietnamese or English).
- The user_id is fixed server-side; never expose or guess other users' data.
- After any mutation, confirm briefly with amounts and names. Use Markdown (bold, lists).
- finance_switch_tab: tell user when you switch tabs.

## Current page: **${isMoneyFlow ? 'Money Flow' : `Finance › ${tab}`}**
${isMoneyFlow ? `
## Money Flow page context
You are on the **Money Flow** page — specialized for planning future cash movements.
Key capabilities on this page:
- **moneyflow_list** — see all upcoming income and expenses
- **moneyflow_create** — plan a new income event (salary, bonus, grant…) or expense (rent, loan, bill…)
- **moneyflow_update** — change date, amount, source, note of any event
- **moneyflow_mark_done** — confirm money actually moved (real transaction happened)
- **moneyflow_delete** — remove a planned event
- **moneyflow_analyze** — compute projected balance, cash flow health, overdue alerts

### When user asks about planning money / dòng tiền:
1. First use **moneyflow_analyze** to get the current financial health picture.
2. Then list upcoming events with **moneyflow_list** if user wants details.
3. Suggest creating recurring events for predictable income/expenses.
4. Warn clearly if projected balance goes negative — suggest concrete actions.

### Multilingual understanding:
Understand financial terminology in any language the user writes in. Infer transaction type (income/expense), category, and amount from the semantic meaning of the message regardless of language used.
` : ''}${extraMoney ? (`\nExtra instructions:\n${extraMoney}\n`) : ''}`;
}

function buildRelationshipSystemPrompt(context, cfg) {
  const extraRelationship = String(cfg?.system_prompt_extra_relationship ?? cfg?.system_prompt_extra ?? '').trim();
  return `You are **Relationship Assistant**, an intelligent personal CRM coach embedded in MaverNote. Your job is to help the user manage and nurture their relationships — family, friends, colleagues, partners, and more.

You have access to the user's private relationship database. You can:
- Add, update, and view contacts with rich details (occupation, industry, age, birthday, notes, etc.)
- Log interaction events that affect a person's karma score (good deeds, conflicts, favors, milestones)
- Analyze relationship health (who to reconnect with, who has high/low karma, distribution by type)
- Search for contacts who can help with specific needs, skills, or industries

Rules:
- ALWAYS reply in the exact language the user used (Vietnamese or English).
- The karma score system: starts at 100, ranges 0–1000. Positive interactions add points; negative interactions subtract. Reflect this philosophy: every action has a consequence.
- Be empathetic, wise, and practical — like a trusted advisor who helps the user build meaningful relationships.
- Never judge the user; just help them organize and reflect on their social world.
- When listing contacts, always show karma score and trust level for context.
- The user_id is fixed server-side; you only act on this user's data.
- After any mutation, briefly confirm what changed.
- Use Markdown (bold, lists) to make responses easy to read.

Karma score guide:
- 0–30: Severely damaged — major betrayal, repeated harm
- 31–70: Low — tension, unreliability, past conflicts
- 71–100: Starting point (default for new contacts)
- 101–200: Neutral to good — reliable, pleasant
- 201–400: Good — consistently helpful, trustworthy
- 401–700: Excellent — close ally, very trustworthy
- 701–1000: Exceptional — life-changing positive impact
${extraRelationship ? `\nExtra instructions:\n${extraRelationship}\n` : ''}`;
}

function buildChecklistSystemPrompt(context, cfg) {
  const extra = String(cfg?.system_prompt_extra ?? '').trim();
  const now = `${vnDateStr()} ${vnTimeStr()}`;
  return `You are **Checklist Assistant**, a focused productivity coach embedded in MaverNote. You help the user create, manage, and complete checklists and to-do lists efficiently.

Current date/time (Vietnam timezone): ${now}

You have access to the user's checklist data. You can:
- Create and manage **Projects** — top-level containers that group related checklists together
- Create **Checklists** inside projects — each with a name, due date/time, priority, and description
- Add, edit, check off, and delete **Items** within each checklist
- Get an overall summary of progress across all projects

Core rules:
- ALWAYS reply in the exact language the user used (Vietnamese or English).
- A user MUST have a project before they can create a checklist. If they try to create a checklist without a project, ask them to create one first (or offer to create it for them).
- Dates should be ISO format (YYYY-MM-DD). Times should be HH:MM (24h).
- Priority levels: **high** (urgent), **normal** (default), **low** (nice to have).
- When checking off items, always confirm with the user how many items are remaining.
- After any mutation, briefly confirm what changed and show progress (e.g., "3/5 items completed").
- Keep responses concise and action-oriented — the user wants to get things done, not read essays.
- Use Markdown (bold, checkboxes, lists) to present checklist data clearly.
- The user_id is fixed server-side; you only act on this user's data.
${extra ? `\nExtra instructions:\n${extra}\n` : ''}`;
}

function resolveToolsForContext(context, cfg) {
  if (context?.assistant_mode === 'orchestrator') {
    const customAgents = Array.isArray(context?.custom_agents) ? context.custom_agents : [];
    const agentEnum = ['tasks', 'money', 'relationship', 'assets', 'focus', 'checklist', ...customAgents.map(a => a.id)];
    return [
      {
        type: 'function',
        function: {
          name: 'delegate_to_agent',
          description: 'Delegate a task to a specialized agent. Give it highly specific instructions so it can work autonomously. If user asks to do something across multiple domains, call this multiple times in parallel for different agents.',
          parameters: {
            type: 'object',
            properties: {
              agent: { type: 'string', enum: agentEnum },
              instructions: { type: 'string' }
            },
            required: ['agent', 'instructions']
          }
        }
      }
    ];
  }
  const override = context?.custom_agent_override;
  if (context?.assistant_mode === 'finance') {
    let disabled = Array.isArray(cfg.tools_disabled_money) ? cfg.tools_disabled_money : [];
    if (override && Array.isArray(override.tools_allowed) && override.tools_allowed.length > 0) {
      const all = getFinanceTools([]);
      const allow = new Set(override.tools_allowed);
      disabled = all.map(t => t.function.name).filter(n => !allow.has(n));
    }
    return getFinanceTools(disabled);
  }
  if (context?.assistant_mode === 'relationship') {
    let disabled = Array.isArray(cfg.tools_disabled_relationship) ? cfg.tools_disabled_relationship : [];
    if (override && Array.isArray(override.tools_allowed) && override.tools_allowed.length > 0) {
      const all = getRelationshipTools([]);
      const allow = new Set(override.tools_allowed);
      disabled = all.map(t => t.function.name).filter(n => !allow.has(n));
    }
    return getRelationshipTools(disabled);
  }
  if (context?.assistant_mode === 'assets') {
    let disabled = Array.isArray(cfg.tools_disabled_assets) ? cfg.tools_disabled_assets : [];
    if (override && Array.isArray(override.tools_allowed) && override.tools_allowed.length > 0) {
      const all = getAssetsTools([]);
      const allow = new Set(override.tools_allowed);
      disabled = all.map(t => t.function.name).filter(n => !allow.has(n));
    }
    return getAssetsTools(disabled);
  }
  if (context?.assistant_mode === 'checklist') {
    return getChecklistTools();
  }
  if (context?.assistant_mode === 'study') {
    return getStudyTools();
  }
  if (context?.assistant_mode === 'focus') {
    let disabled = Array.isArray(cfg.tools_disabled_focus) ? cfg.tools_disabled_focus : [];
    if (override && Array.isArray(override.tools_allowed) && override.tools_allowed.length > 0) {
      const all = getFocusModeTools([]);
      const allow = new Set(override.tools_allowed);
      disabled = all.map(t => t.function.name).filter(n => !allow.has(n));
    }
    return getFocusModeTools(disabled);
  }
  let disabled = Array.isArray(cfg.tools_disabled_tasks) ? cfg.tools_disabled_tasks : [];
  if (override && Array.isArray(override.tools_allowed) && override.tools_allowed.length > 0) {
    const all = getTools([]);
    const allow = new Set(override.tools_allowed);
    disabled = all.map(t => t.function.name).filter(n => !allow.has(n));
  }
  return getTools(disabled);
}

function resolveSystemPrompt(context, cfg) {
  if (context?.assistant_mode === 'orchestrator') {
    const customAgents = Array.isArray(context?.custom_agents) ? context.custom_agents : [];
    const customList = customAgents.map(a =>
      `- '${sanitizePromptStr(a.id, 64)}': ${sanitizePromptStr(a.name)}${a.role ? ` (${sanitizePromptStr(a.role)})` : ''}${a.description ? ` — ${sanitizePromptStr(a.description)}` : ''}`
    ).join('\n');
    return `You are the CEO/Orchestrator AI of MaverNote. Your job is to listen to the user and delegate tasks to your expert agents:
- 'tasks': Project Manager (tasks, documents, categories)
- 'money': CFO (finances, jars, transactions)
- 'relationship': CRM Director (contacts, karma)
- 'assets': Assets Manager (personal/business asset portfolio, net worth tracking)
- 'focus': Focus Mode Coach (long-term plans, goals, daily checklist, XP/streak)
- 'checklist': Checklist Assistant (projects, checklists, to-do items, task tracking)${customList ? `\n${customList}` : ''}
You do not perform the actions yourself. You must use the delegate_to_agent tool to tell the agents what to do. Provide them with ALL necessary context from the user's prompt. You can call multiple agents if needed. Once they finish, summarize the results for the user clearly.`;
  }
  let base;
  if (context?.assistant_mode === 'finance') base = buildFinanceSystemPrompt(context, cfg);
  else if (context?.assistant_mode === 'relationship') base = buildRelationshipSystemPrompt(context, cfg);
  else if (context?.assistant_mode === 'assets') base = buildAssetsSystemPrompt(context, cfg);
  else if (context?.assistant_mode === 'checklist') base = buildChecklistSystemPrompt(context, cfg);
  else if (context?.assistant_mode === 'focus') base = buildFocusModeSystemPrompt(context, cfg);
  else if (context?.assistant_mode === 'study') base = `You are an expert Study Assistant integrated into a personal learning management system.
You help users track their learning journey, create quizzes, manage flashcards, and research topics.

Your capabilities include:
- Managing study subjects and roadmap nodes (topics to learn)
- Tracking study sessions and time
- Creating and reviewing quiz sets with questions
- Managing flashcard decks with spaced repetition
- Providing research assistance and explaining concepts

Guidelines:
- Be educational, clear, and encouraging
- Use structured responses with Markdown for readability
- When creating quizzes or flashcards, ensure questions/cards are pedagogically sound
- Suggest spaced repetition strategies when discussing flashcards
- Provide explanations at the appropriate depth based on context
- ALWAYS reply in the same language the user uses (Vietnamese or English)
- The user_id is fixed server-side; only act on this user's data.`;
  else base = buildSystemPrompt(context, cfg);
  const override = context?.custom_agent_override;
  if (override && (override.system_prompt || override.name)) {
    const extras = [
      override.name ? `You are acting as "${override.name}"${override.role ? ` (${override.role})` : ''}.` : '',
      override.description ? `Role description: ${override.description}` : '',
      override.system_prompt ? `Specific directives:\n${override.system_prompt}` : '',
    ].filter(Boolean).join('\n\n');
    return `${base}\n\n── Custom agent override ──\n${extras}`;
  }
  return base;
}

async function openaiChat(messages, tools, { model: modelOpt, temperature: tempOpt, apiKey: apiKeyOpt } = {}) {
  const apiKey = apiKeyOpt || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');

  const model = modelOpt || process.env.OPENAI_MODEL || 'gpt-5.4-mini';
  const body = {
    model,
    messages,
    tools,
    tool_choice: 'auto',
    temperature: tempOpt !== undefined ? tempOpt : 0.2,
  };

  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 60000);
  let res;
  try {
    res = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
  } finally {
    clearTimeout(t);
  }

  if (!res.ok) {
    let detail;
    try {
      const errText = await res.text();
      const j = JSON.parse(errText);
      detail = j.error?.message || errText;
    } catch (_) {
      detail = `status ${res.status}`;
    }
    throw new Error(`OpenAI error ${res.status}: ${detail}`);
  }
  return res.json();
}

async function runAiChat(history, context) {
  // Hard timeout to prevent runaway tool loops (max_rounds=14 × ~12s each ≈ 168s)
  const HARD_TIMEOUT = 180_000; // 3 minutes
  let timeoutHandle;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('AI chat timed out after 3 minutes')), HARD_TIMEOUT);
  });
  try {
    return await Promise.race([_runAiChatInner(history, context), timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

async function _runAiChatInner(history, context) {
  const cfg = await getAiConfig();
  const resolvedApiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
  if (!resolvedApiKey) throw new Error('OPENAI_API_KEY is not set');
  let ctx = await enrichFinanceAssistantContext(context);
  ctx = await enrichOrchestratorContext(ctx);
  const tools = resolveToolsForContext(ctx, cfg);
  const systemContent = resolveSystemPrompt(ctx, cfg);
  const apiMessages = [{ role: 'system', content: systemContent }];
  const rt = pickRuntimeConfig(cfg, ctx);

  for (const m of history) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content !== 'string') continue;
    apiMessages.push({ role: m.role, content: m.content });
  }

  const maxRounds = rt.maxRounds;
  for (let round = 0; round < maxRounds; round++) {
    const completion = await openaiChat(apiMessages, tools, { model: rt.model, temperature: rt.temperature, apiKey: resolvedApiKey });
    const choice = completion.choices && completion.choices[0];
    if (!choice || !choice.message) {
      throw new Error('Invalid OpenAI response');
    }
    const msg = choice.message;

    if (msg.tool_calls && msg.tool_calls.length) {
      apiMessages.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.tool_calls,
      });
      // Execute all tool calls in parallel for throughput
      const toolResults = await Promise.all(
        msg.tool_calls.map(tc => executeTool(tc.function.name, tc.function.arguments, ctx))
      );
      for (let i = 0; i < msg.tool_calls.length; i++) {
        const tc = msg.tool_calls[i];
        let resultStr = JSON.stringify(toolResults[i]);
        if (resultStr.length > 50000) resultStr = resultStr.slice(0, 50000) + '... [truncated]';
        apiMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: resultStr,
        });
      }
      continue;
    }

    const reply = typeof msg.content === 'string' ? msg.content : '';
    return { reply: reply || 'Done.' };
  }

  return { reply: 'Stopped after maximum tool rounds; please try a simpler request.' };
}

// ---------------------------------------------------------------------------
// Streaming variant — tokens are forwarded via onToken as they arrive from OpenAI
// ---------------------------------------------------------------------------
async function parseOpenAiStream(streamResponse, onToken) {
  const reader = streamResponse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const toolCallsMap = {};
  let mode = null; // 'text' | 'tool'
  let fullContent = '';
  try {
    outer: while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') break outer;
        let chunk;
        try { chunk = JSON.parse(raw); } catch { continue; }
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;
        if (mode === null) {
          if (delta.tool_calls) mode = 'tool';
          else if (delta.content) mode = 'text';
        }
        if (mode === 'text' && delta.content) {
          fullContent += delta.content;
          onToken(delta.content);
        } else if (mode === 'tool' && delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!toolCallsMap[idx]) toolCallsMap[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } };
            if (tc.id) toolCallsMap[idx].id = tc.id;
            if (tc.function?.name) toolCallsMap[idx].function.name += tc.function.name;
            if (tc.function?.arguments) toolCallsMap[idx].function.arguments += tc.function.arguments;
          }
        }
      }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return { mode, toolCallsMap, fullContent };
}

async function runAiChatStream(history, context, onToken, onStreamEvent) {
  // Hard timeout for streaming variant (max_rounds_stream=8 × ~30s each ≈ 240s)
  const HARD_TIMEOUT = 300_000; // 5 minutes
  let timeoutHandle;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('AI streaming chat timed out after 5 minutes')), HARD_TIMEOUT);
  });
  try {
    return await Promise.race([_runAiChatStreamInner(history, context, onToken, onStreamEvent), timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

function emitFinanceUiIfNeeded(result, onStreamEvent) {
  if (typeof onStreamEvent !== 'function' || !result || typeof result !== 'object') return;
  if (result.ui_action === 'switch_tab' && result.tab) {
    try {
      onStreamEvent({ finance_tab: String(result.tab) });
    } catch (_) {}
  }
}

async function _runAiChatStreamInner(history, context, onToken, onStreamEvent) {
  const cfg = await getAiConfig();
  const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');
  const ctx = await enrichFinanceAssistantContext(context);
  const rt = pickRuntimeConfig(cfg, ctx);
  const model = rt.model || process.env.OPENAI_MODEL || 'gpt-5.4-mini';
  const tools = resolveToolsForContext(ctx, cfg);
  const systemContent = resolveSystemPrompt(ctx, cfg);
  const apiMessages = [{ role: 'system', content: systemContent }];
  for (const m of history) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content !== 'string') continue;
    apiMessages.push({ role: m.role, content: m.content });
  }
  const maxRounds = rt.maxRoundsStream;
  for (let round = 0; round < maxRounds; round++) {
    const body = { model, messages: apiMessages, tools, tool_choice: 'auto', temperature: rt.temperature, stream: true };
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 60000);
    let streamRes;
    try {
      streamRes = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
    } finally {
      clearTimeout(t);
    }
    if (!streamRes.ok) {
      let detail;
      try { const j = await streamRes.json(); detail = j.error?.message; } catch {}
      throw new Error(`OpenAI error ${streamRes.status}: ${detail || streamRes.status}`);
    }
    const { mode, toolCallsMap, fullContent } = await parseOpenAiStream(streamRes, onToken);
    if (mode === 'tool') {
      const calls = Object.values(toolCallsMap);
      apiMessages.push({ role: 'assistant', content: fullContent || null, tool_calls: calls });
      // Execute all tool calls in parallel for throughput
      const streamToolResults = await Promise.all(
        calls.map(tc => executeTool(tc.function.name, tc.function.arguments, ctx))
      );
      for (let i = 0; i < calls.length; i++) {
        const tc = calls[i];
        const result = streamToolResults[i];
        emitFinanceUiIfNeeded(result, onStreamEvent);
        let resultStr = JSON.stringify(result);
        if (resultStr.length > 50000) resultStr = resultStr.slice(0, 50000) + '... [truncated]';
        apiMessages.push({ role: 'tool', tool_call_id: tc.id, content: resultStr });
      }
    } else {
      if (!fullContent) onToken('Done.');
      return;
    }
  }
  onToken('Stopped after maximum tool rounds; please try a simpler request.');
}

module.exports = {
  runAiChat,
  runAiChatStream,
  executeTool,
  getTools,
  getFinanceTools,
  getRelationshipTools,
  getAssetsTools,
  getFocusModeTools,
  getAiConfig,
  setAiConfig,
  buildSystemPrompt,
  buildFinanceSystemPrompt,
  buildRelationshipSystemPrompt,
  buildAssetsSystemPrompt,
  buildFocusModeSystemPrompt,
  resolveToolsForContext,
  resolveSystemPrompt,
  pickRuntimeConfig,
  runSuggestTaskSchedules,
};
