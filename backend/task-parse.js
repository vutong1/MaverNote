const { v4: uuidv4 } = require('uuid');

/** Ensure every reminder object has a stable id (avoids broken dedupe / nag counts). */
function normalizeRemindersForStore(arr) {
  if (!Array.isArray(arr)) return '[]';
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue;
    const id = r.id && String(r.id).trim() ? String(r.id).trim() : uuidv4();
    out.push({ ...r, id });
  }
  try {
    return JSON.stringify(out);
  } catch (e) {
    console.error('[task-parse] Failed to serialize reminders, preserving as empty:', e);
    return '[]';
  }
}

/** Normalize task row from SQLite (JSON columns → objects/arrays). */

function parseTaskRow(task) {
  if (!task) return task;
  // Shallow copy to avoid mutating the original SQLite row object
  const t = { ...task };
  try {
    t.custom_fields =
      typeof t.custom_fields === 'string' ? JSON.parse(t.custom_fields) : t.custom_fields || {};
  } catch (_) {
    t.custom_fields = {};
  }
  try {
    const raw = t.reminders;
    if (typeof raw === 'string') {
      t.reminders = JSON.parse(raw || '[]');
    } else if (!Array.isArray(raw)) {
      t.reminders = [];
    }
  } catch (_) {
    t.reminders = [];
  }
  remindersFromLegacyCustomFields(t);
  return t;
}

/** If reminders were only in custom_fields (older clients), merge into task.reminders. */
function remindersFromLegacyCustomFields(task) {
  try {
    const cf = task.custom_fields;
    if (!cf || typeof cf !== 'object') return;
    const legacy = cf.__reminders_json;
    if (typeof legacy === 'string' && legacy.trim().startsWith('[')) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed) && parsed.length && (!task.reminders || task.reminders.length === 0)) {
        task.reminders = parsed;
      }
    }
  } catch (_) {
    /* ignore */
  }
}

/** Fast path for cron: reminders JSON only (no custom_fields parse). */
function parseRemindersJson(str) {
  if (str == null) return [];
  if (typeof str !== 'string') return Array.isArray(str) ? str : [];
  try {
    const a = JSON.parse(str || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

/**
 * Normalize a user-supplied date string to the app's canonical zero-padded
 * "DD/MM/YYYY".
 *
 * The notification scheduler matches deadline dates by exact string equality
 * against zero-padded DD/MM/YYYY, so any other spelling ("5/7/2026",
 * "05-07-2026", "2026-07-05") makes the task permanently invisible to every
 * deadline email. All task write paths must funnel date fields through here.
 *
 * Accepts d/m/yyyy, d-m-yyyy, d.m.yyyy and ISO-ordered yyyy-mm-dd / yyyy/mm/dd
 * (detected by the 4-digit leading year). A trailing time part is discarded.
 * Ambiguous-order input is always read day-first, matching the app convention.
 *
 * @returns {string|null} canonical "DD/MM/YYYY", or null when the input is not
 *   a real calendar date (callers should keep the original string — never
 *   destroy data we cannot interpret).
 */
function normalizeDmyDate(input) {
  if (input == null) return null;
  const s = String(input).trim();
  if (!s) return null;
  const datePart = s.split(/[\sT]/)[0];
  let d, m, y;
  let match = datePart.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (match) { y = +match[1]; m = +match[2]; d = +match[3]; }
  else {
    match = datePart.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!match) return null;
    d = +match[1]; m = +match[2]; y = +match[3];
  }
  if (y < 1970 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  // Reject impossible calendar dates (e.g. 31/02) instead of letting JS Date
  // roll them into the next month.
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

/**
 * Write-path convenience: canonical DD/MM/YYYY when the value parses as a
 * date, the original (trimmed) string otherwise. Empty-ish input becomes ''.
 */
function normalizeTaskDateForStore(value) {
  if (value == null) return '';
  const s = String(value).trim();
  if (!s) return '';
  return normalizeDmyDate(s) || s;
}

module.exports = { parseTaskRow, parseRemindersJson, normalizeRemindersForStore, normalizeDmyDate, normalizeTaskDateForStore };
