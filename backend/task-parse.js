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

module.exports = { parseTaskRow, parseRemindersJson, normalizeRemindersForStore };
