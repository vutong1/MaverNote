/**
 * Server-side OpenAI agent with tool calls mapped to the SQLite-backed API.
 * Requires OPENAI_API_KEY. Optional OPENAI_MODEL (default gpt-5.4-mini).
 */
const db = require('./database');
const { v4: uuidv4 } = require('uuid');
const { parseTaskRow, normalizeRemindersForStore } = require('./task-parse');
const { normalizeShareScope } = require('./share-scope');

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

// --- Pre-compiled prepared statements (hoisted for performance) ---
// loadTasksForCategory
const stmtGetCategoryById   = db.prepare('SELECT * FROM categories WHERE id = ?');
const stmtTasksByWorkFor     = db.prepare('SELECT * FROM tasks WHERE work_for = ? ORDER BY sort_order, task_number');
const stmtTasksByCatId       = db.prepare('SELECT * FROM tasks WHERE category_id = ? ORDER BY sort_order, task_number');
const stmtAllTasks           = db.prepare('SELECT * FROM tasks ORDER BY sort_order, task_number');
// executeTool — list / get
const stmtListCategories     = db.prepare('SELECT * FROM categories ORDER BY sort_order, name');
const stmtGetTaskById        = db.prepare('SELECT * FROM tasks WHERE id = ?');
const stmtCheckCategoryId    = db.prepare('SELECT id FROM categories WHERE id = ?');
const stmtCheckTaskId        = db.prepare('SELECT id FROM tasks WHERE id = ?');
// executeTool — create_task
const stmtInsertTask         = db.prepare(
  `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, reminders, workspace_id)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
// executeTool — update_task
const stmtUpdateCustomFields = db.prepare("UPDATE tasks SET custom_fields = ?, updated_at = datetime('now') WHERE id = ?");
// executeTool — delete_task / delete_tasks
const stmtDeleteTaskLogs     = db.prepare('DELETE FROM reminder_delivery_log WHERE task_id = ?');
const stmtDeleteTask         = db.prepare('DELETE FROM tasks WHERE id = ?');
// executeTool — reorder_tasks
const stmtReorderTask        = db.prepare('UPDATE tasks SET sort_order = ? WHERE id = ?');
// executeTool — create_category
const stmtNextCatOrder       = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS ?');
const stmtInsertCategory     = db.prepare('INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id) VALUES (?, ?, ?, ?, ?, ?)');
const stmtDeleteOrphanTaskLogs = db.prepare('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE work_for = ? AND workspace_id = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = ?)))');
const stmtDeleteOrphanTasks    = db.prepare('DELETE FROM tasks WHERE work_for = ? AND workspace_id = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories WHERE workspace_id = ?))');
const stmtRenameWorkFor      = db.prepare('UPDATE tasks SET work_for = ? WHERE work_for = ? AND workspace_id = ?');
// executeTool — delete_category (recursive CTE)
const stmtCatDescendants     = db.prepare(`
  WITH RECURSIVE tree(id) AS (
    SELECT id FROM categories WHERE id = ?
    UNION ALL
    SELECT c.id FROM categories c INNER JOIN tree t ON c.parent_id = t.id
  )
  SELECT id FROM tree
`);
// executeTool — docs
const stmtGetDocById         = db.prepare('SELECT * FROM docs WHERE id = ?');
const stmtCheckDocId         = db.prepare('SELECT id FROM docs WHERE id = ?');
const stmtDocChildren        = db.prepare('SELECT * FROM docs WHERE parent_id = ? ORDER BY sort_order, created_at');
const stmtDocBreadcrumbs     = db.prepare(`
  WITH RECURSIVE crumbs(id, title, parent_id, depth) AS (
    SELECT id, title, parent_id, 0 FROM docs WHERE id = ?
    UNION ALL
    SELECT d.id, d.title, d.parent_id, crumbs.depth + 1
    FROM docs d INNER JOIN crumbs ON d.id = crumbs.parent_id
    WHERE crumbs.depth < 50
  )
  SELECT id, title FROM crumbs ORDER BY depth DESC
`);
// executeTool — create_doc
const stmtNextDocOrder       = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS ?');
const stmtInsertDoc          = db.prepare('INSERT INTO docs (id, title, content, parent_id, category_id, sort_order, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
// executeTool — delete_doc (recursive CTE)
const stmtDocDescendants     = db.prepare(`
  WITH RECURSIVE tree(id) AS (
    SELECT id FROM docs WHERE id = ?
    UNION ALL
    SELECT d.id FROM docs d INNER JOIN tree t ON d.parent_id = t.id
  )
  SELECT id FROM tree
`);
// executeTool — get_workspace_stats
const stmtGetShareById       = db.prepare('SELECT * FROM shares WHERE id = ?');
const stmtFindShareForDoc    = db.prepare('SELECT * FROM shares WHERE doc_id = ? AND mode = ? AND is_public = ?');
const stmtFindShareForCat    = db.prepare('SELECT * FROM shares WHERE category_id IS ? AND doc_id IS NULL AND mode = ? AND is_public = ?');
const stmtInsertShare        = db.prepare('INSERT INTO shares (id, category_id, doc_id, scope, mode, is_public, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
const stmtDeleteShare        = db.prepare('DELETE FROM shares WHERE id = ?');
// executeTool — set_task_reminders
const stmtUpdateTaskReminders    = db.prepare("UPDATE tasks SET reminders = ?, updated_at = datetime('now') WHERE id = ?");
// executeTool — bulk_move_tasks
const stmtBulkMoveTask           = db.prepare("UPDATE tasks SET category_id = ?, work_for = ?, updated_at = datetime('now') WHERE id = ?");
// executeTool — execute_task
const stmtSearchTasksByTitle     = db.prepare('SELECT * FROM tasks WHERE title LIKE ? ORDER BY sort_order, task_number LIMIT 10');
const stmtUpdateTaskStatusResult = db.prepare("UPDATE tasks SET status = ?, result = ?, updated_at = datetime('now') WHERE id = ?");
// ai_config stored in app_settings table
const stmtGetAiSetting     = db.prepare("SELECT value FROM app_settings WHERE key = ?");
const stmtSetAiSetting     = db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)");

// Module-level Vietnam timezone formatters
const _vnDateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
});
const _vnTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false,
});
function vnDateStr() {
  const parts = _vnDateFmt.formatToParts(new Date());
  return `${parts.find(p => p.type === 'day').value}/${parts.find(p => p.type === 'month').value}/${parts.find(p => p.type === 'year').value}`;
}
function vnTimeStr() {
  const parts = _vnTimeFmt.formatToParts(new Date());
  return `${parts.find(p => p.type === 'hour').value}:${parts.find(p => p.type === 'minute').value}`;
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

function loadTasksForCategory(categoryId, workspaceId) {
  let tasks = [];
  let categoryName = 'All Tasks';
  if (categoryId) {
    const cat = stmtGetCategoryById.get(categoryId);
    if (cat) {
      categoryName = cat.name;
      if (cat.type === 'project') {
        const q = workspaceId
          ? db.prepare('SELECT * FROM tasks WHERE work_for = ? AND workspace_id = ? ORDER BY sort_order, task_number')
          : stmtTasksByWorkFor;
        tasks = (workspaceId ? q.all(cat.name, workspaceId) : q.all(cat.name)).map(parseTaskRow);
      } else {
        const q = workspaceId
          ? db.prepare('SELECT * FROM tasks WHERE category_id = ? AND workspace_id = ? ORDER BY sort_order, task_number')
          : stmtTasksByCatId;
        tasks = (workspaceId ? q.all(categoryId, workspaceId) : q.all(categoryId)).map(parseTaskRow);
      }
    }
  } else if (workspaceId) {
    tasks = db.prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY sort_order, task_number').all(workspaceId).map(parseTaskRow);
  } else {
    tasks = stmtAllTasks.all().map(parseTaskRow);
  }
  return { tasks, categoryName };
}

// ---------------------------------------------------------------------------
// AI config — persisted in app_settings as JSON under key 'ai_config'
// ---------------------------------------------------------------------------
const AI_CONFIG_DEFAULTS = {
  model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  temperature: 0.2,
  max_rounds: 14,
  max_rounds_stream: 8,
  system_prompt_extra: '',
  tools_disabled: [],
  openai_api_key: '',
};

function getAiConfig() {
  const row = stmtGetAiSetting.get('ai_config');
  if (!row) return { ...AI_CONFIG_DEFAULTS };
  try {
    return { ...AI_CONFIG_DEFAULTS, ...JSON.parse(row.value) };
  } catch {
    return { ...AI_CONFIG_DEFAULTS };
  }
}

function setAiConfig(patch) {
  const current = getAiConfig();
  const next = { ...current };
  if (patch.model !== undefined) {
    next.model = String(patch.model).trim() || AI_CONFIG_DEFAULTS.model;
  }
  if (patch.temperature !== undefined) {
    const t = Number(patch.temperature);
    next.temperature = isNaN(t) ? AI_CONFIG_DEFAULTS.temperature : Math.max(0, Math.min(2, t));
  }
  if (patch.max_rounds !== undefined) {
    const r = Math.floor(Number(patch.max_rounds));
    next.max_rounds = isNaN(r) ? AI_CONFIG_DEFAULTS.max_rounds : Math.max(1, Math.min(30, r));
  }
  if (patch.max_rounds_stream !== undefined) {
    const r = Math.floor(Number(patch.max_rounds_stream));
    next.max_rounds_stream = isNaN(r) ? AI_CONFIG_DEFAULTS.max_rounds_stream : Math.max(1, Math.min(20, r));
  }
  if (patch.system_prompt_extra !== undefined) {
    next.system_prompt_extra = String(patch.system_prompt_extra);
  }
  if (patch.tools_disabled !== undefined) {
    next.tools_disabled = Array.isArray(patch.tools_disabled)
      ? patch.tools_disabled.filter(s => typeof s === 'string')
      : [];
  }
  if (patch.openai_api_key !== undefined) {
    next.openai_api_key = String(patch.openai_api_key).trim();
  }
  stmtSetAiSetting.run('ai_config', JSON.stringify(next));
  return next;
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
          'Create a task. Title required. Leave optional fields empty or omit if unknown. Dates as DD/MM/YYYY. Times as HH:mm (Vietnam timezone). start_date and start_time are auto-set to Vietnam now if omitted.',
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
            estimate_deadline: { type: 'string', description: 'DD/MM/YYYY — marks the task end day for calendar spanning' },
            end_date: { type: 'string', description: 'DD/MM/YYYY' },
            overdue: { type: 'string' },
            documents: { type: 'string' },
            result: { type: 'string' },
            external_links: { type: 'string' },
            description: { type: 'string' },
            category_id: { type: 'string', description: 'Folder/section id when task lives under a folder' },
            start_date: { type: 'string', description: 'DD/MM/YYYY — task start date; auto-set to today (Vietnam) if omitted' },
            start_time: { type: 'string', description: 'HH:mm Vietnam time — task start time; auto-set to now if omitted' },
            end_time: { type: 'string', description: 'HH:mm Vietnam time — task end time within a day' },
            custom_fields: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: 'Keys must be custom column UUIDs from context.columnHints',
            },
          },
          required: ['title'],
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
            end_date: { type: 'string' },
            overdue: { type: 'string' },
            documents: { type: 'string' },
            result: { type: 'string' },
            external_links: { type: 'string' },
            description: { type: 'string' },
            category_id: { type: 'string' },
            start_date: { type: 'string', description: 'DD/MM/YYYY' },
            start_time: { type: 'string', description: 'HH:mm Vietnam' },
            end_time: { type: 'string', description: 'HH:mm Vietnam' },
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
        name: 'create_doc',
        description: 'Create a document.',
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
        description: 'Create multiple tasks at once from an array. Each item follows the same schema as create_task.',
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
                  category_id: { type: 'string' },
                  estimate_deadline: { type: 'string', description: 'DD/MM/YYYY' },
                  notes: { type: 'string' },
                  assignees: { type: 'string' },
                  description: { type: 'string' },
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
          'Find a task by id or title substring, create an execution result document, complete the actual intellectual work required by the task (research, writing, analysis, drafting, etc.), write full Markdown findings to the doc via update_doc, and mark the task Completed via update_task. Returns task details and the new doc id.',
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
  ];
  if (!toolsDisabled || toolsDisabled.length === 0) return all;
  const disabledSet = new Set(toolsDisabled);
  return all.filter(t => !disabledSet.has(t.function.name));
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

function executeTool(name, rawArgs, context) {
  let args = rawArgs;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args || '{}');
    } catch (e) {
      return { error: 'Invalid tool arguments JSON', detail: String(e.message) };
    }
  }
  const workspaceId = context?.workspace_id || '';
  try {
    switch (name) {
      case 'list_categories': {
        const rows = db.prepare('SELECT * FROM categories WHERE workspace_id = ? ORDER BY sort_order, name').all(workspaceId);
        return { categories: rows };
      }
      case 'list_tasks': {
        let query = 'SELECT * FROM tasks WHERE workspace_id = ?';
        const params = [workspaceId];
        if (args.category_id) {
          query += ' AND category_id = ?';
          params.push(args.category_id);
        }
        if (args.work_for) {
          query += ' AND work_for = ?';
          params.push(args.work_for);
        }
        if (args.status) {
          query += ' AND status = ?';
          params.push(args.status);
        }
        if (args.priority) {
          query += ' AND priority = ?';
          params.push(args.priority);
        }
        if (args.search) {
          const searchTerm = String(args.search).replace(/[%_\\]/g, ch => `\\${ch}`);
          query += " AND title LIKE ? ESCAPE '\\'";
          params.push(`%${searchTerm}%`);
        }
        query += ' ORDER BY sort_order, task_number';
        const lim = Math.min(Number(args.limit) || 50, 200);
        query += ` LIMIT ${lim}`;
        const tasks = db.prepare(query).all(...params).map(parseTaskRow);
        return { tasks, count: tasks.length };
      }
      case 'get_task': {
        const task = stmtGetTaskById.get(args.task_id);
        if (!task || task.workspace_id !== workspaceId) return { error: 'Task not found' };
        return { task: parseTaskRow(task) };
      }
      case 'create_task': {
        const b = applyCreateTaskDefaults(args, context);
        const title = (b.title || '').trim();
        if (!title) return { error: 'Title is required' };
        const VALID_PRIORITIES = ['Important', 'Normal', 'Low'];
        const VALID_STATUSES = ['Completed', 'In process', 'Stalled', 'Todo'];
        if (b.priority && !VALID_PRIORITIES.includes(b.priority)) return { error: `Invalid priority: ${b.priority}` };
        if (b.status && !VALID_STATUSES.includes(b.status)) return { error: `Invalid status: ${b.status}` };
        if (b.category_id) {
          const catCheck = stmtCheckCategoryId.get(b.category_id);
          if (!catCheck) return { error: `Category ${b.category_id} not found` };
        }
        const id = uuidv4();
        let cfJson = '{}';
        if (b.custom_fields && typeof b.custom_fields === 'object') {
          try {
            cfJson = JSON.stringify(b.custom_fields);
          } catch (_) {}
        }
        const autoStartDate = b.start_date || vnDateStr();
        const autoStartTime = b.start_time || vnTimeStr();

        const insertTask = db.transaction(() => {
          const maxNum = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspaceId);
          const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspaceId);
          stmtInsertTask.run(
            id,
            maxNum.next,
            title,
            b.priority || 'Normal',
            b.status || 'Todo',
            b.time_to_do || '',
            b.work_for || '',
            b.assignees || '',
            b.notes || '',
            b.estimate_deadline || '',
            b.end_date || '',
            b.overdue || 'Normal',
            b.documents || '',
            b.result || '',
            b.external_links || '',
            b.description || '',
            b.category_id || null,
            maxOrder.next,
            cfJson,
            autoStartDate,
            autoStartTime,
            b.end_time || '',
            '[]',
            workspaceId
          );
        });
        insertTask();
        const task = parseTaskRow(stmtGetTaskById.get(id));
        return { ok: true, task };
      }
      case 'update_task': {
        const existing = stmtGetTaskById.get(args.task_id);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Task not found' };
        const VALID_PRIORITIES_U = ['Important', 'Normal', 'Low'];
        const VALID_STATUSES_U = ['Completed', 'In process', 'Stalled', 'Todo'];
        if (args.priority !== undefined && !VALID_PRIORITIES_U.includes(args.priority)) return { error: `Invalid priority: ${args.priority}` };
        if (args.status !== undefined && !VALID_STATUSES_U.includes(args.status)) return { error: `Invalid status: ${args.status}` };
        if (args.category_id !== undefined && args.category_id !== null) {
          const catCheck = stmtCheckCategoryId.get(args.category_id);
          if (!catCheck) return { error: `Category ${args.category_id} not found` };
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
        ];
        const updates = [];
        const params = [];
        for (const field of fields) {
          if (args[field] !== undefined) {
            updates.push(`${field} = ?`);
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
          updates.push('custom_fields = ?');
          params.push(cfJson);
        }
        if (args.reminders !== undefined) {
          const rj = Array.isArray(args.reminders) ? normalizeRemindersForStore(args.reminders) : '[]';
          updates.push('reminders = ?');
          params.push(rj);
        }
        if (updates.length === 0) return { error: 'No fields to update' };
        updates.push("updated_at = datetime('now')");
        params.push(args.task_id);
        db.prepare(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ?`).run(...params);
        const task = parseTaskRow(stmtGetTaskById.get(args.task_id));
        return { ok: true, task };
      }
      case 'delete_task': {
        const existing = stmtGetTaskById.get(args.task_id);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Task not found' };
        stmtDeleteTaskLogs.run(args.task_id);
        stmtDeleteTask.run(args.task_id);
        return { ok: true, deleted: args.task_id };
      }
      case 'delete_tasks': {
        const bulkDelete = db.transaction((ids) => {
          const removed = [];
          for (const tid of ids) {
            const t = stmtGetTaskById.get(tid);
            if (t && t.workspace_id === workspaceId) { stmtDeleteTaskLogs.run(tid); stmtDeleteTask.run(tid); removed.push(tid); }
          }
          return removed;
        });
        const removed = bulkDelete(args.task_ids || []);
        return { ok: true, deleted_ids: removed };
      }
      case 'reorder_tasks': {
        const tx = db.transaction(() => {
          (args.task_ids || []).forEach((id, index) => {
            const t = stmtGetTaskById.get(id);
            if (t && t.workspace_id === workspaceId) stmtReorderTask.run(index, id);
          });
        });
        tx();
        return { ok: true };
      }
      case 'create_category': {
        if (!args.name || !String(args.name).trim()) return { error: 'Name is required' };
        const VALID_CAT_TYPES = ['section', 'folder', 'project', 'document'];
        const typeVal = args.type || 'project';
        if (!VALID_CAT_TYPES.includes(typeVal)) return { error: `Invalid type: ${typeVal}` };
        const id = uuidv4();
        const pid = args.parent_id || null;
        const maxOrder = stmtNextCatOrder.get(pid);
        stmtInsertCategory.run(id, String(args.name).trim(), typeVal, pid, maxOrder.next, workspaceId);
        return { category: stmtGetCategoryById.get(id) };
      }
      case 'update_category': {
        const existing = stmtGetCategoryById.get(args.category_id);
        if (!existing) return { error: 'Category not found' };
        const fields = ['name', 'type', 'sort_order'];
        const updates = [];
        const params = [];
        for (const field of fields) {
          if (args[field] !== undefined) {
            updates.push(`${field} = ?`);
            params.push(args[field]);
          }
        }
        if (args.parent_id !== undefined) {
          updates.push('parent_id = ?');
          params.push(args.parent_id);
        }
        if (updates.length === 0) return { error: 'No fields to update' };
        const updateCat = db.transaction(() => {
          params.push(args.category_id);
          db.prepare(`UPDATE categories SET ${updates.join(', ')} WHERE id = ?`).run(...params);
          // Propagate work_for rename if project name changed
          if (args.name !== undefined && existing.type === 'project' && String(args.name).trim() !== existing.name) {
            stmtRenameWorkFor.run(String(args.name).trim(), existing.name, workspaceId);
          }
        });
        updateCat();
        return { category: stmtGetCategoryById.get(args.category_id) };
      }
      case 'delete_category': {
        const existing = stmtGetCategoryById.get(args.category_id);
        if (!existing) return { error: 'Category not found' };

        // Collect this category + all descendants using recursive CTE
        const allIds = stmtCatDescendants.all(args.category_id).map(r => r.id);

        const deleteCategory = db.transaction(() => {
          const placeholders = allIds.map(() => '?').join(',');
          const projectNames = db.prepare(
            `SELECT name FROM categories WHERE id IN (${placeholders}) AND type = 'project'`
          ).all(...allIds).map(r => r.name);

          // Clean up shares for docs in this category tree
          db.prepare(`DELETE FROM shares WHERE doc_id IN (SELECT id FROM docs WHERE category_id IN (${placeholders}))`).run(...allIds);
          db.prepare(`DELETE FROM shares WHERE category_id IN (${placeholders})`).run(...allIds);

          db.prepare(`DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE category_id IN (${placeholders}))`).run(...allIds);
          db.prepare(`DELETE FROM tasks WHERE category_id IN (${placeholders})`).run(...allIds);
          db.prepare(`DELETE FROM docs WHERE category_id IN (${placeholders})`).run(...allIds);
          for (const name of projectNames) {
            stmtDeleteOrphanTaskLogs.run(name, workspaceId, workspaceId);
            stmtDeleteOrphanTasks.run(name, workspaceId, workspaceId);
          }
          db.prepare(`DELETE FROM categories WHERE id IN (${placeholders})`).run(...allIds);
        });
        deleteCategory();
        return { ok: true, deleted: args.category_id };
      }
      case 'list_docs': {
        let query = 'SELECT * FROM docs WHERE workspace_id = ?';
        const params = [workspaceId];
        if (args.category_id) {
          query += ' AND category_id = ?';
          params.push(args.category_id);
        }
        if (args.parent_id === 'null' || args.parent_id === '') {
          query += ' AND parent_id IS NULL';
        } else if (args.parent_id) {
          query += ' AND parent_id = ?';
          params.push(args.parent_id);
        }
        query += ' ORDER BY sort_order, created_at LIMIT 100';
        return { docs: db.prepare(query).all(...params) };
      }
      case 'get_doc': {
        const doc = stmtGetDocById.get(args.doc_id);
        if (!doc || doc.workspace_id !== workspaceId) return { error: 'Document not found' };
        return { doc };
      }
      case 'get_doc_tree': {
        let query =
          'SELECT id, title, parent_id, category_id, sort_order, created_at, updated_at FROM docs WHERE workspace_id = ?';
        const params = [workspaceId];
        if (args.category_id) {
          query += ' AND category_id = ?';
          params.push(args.category_id);
        }
        query += ' ORDER BY sort_order, created_at';
        return { docs: db.prepare(query).all(...params) };
      }
      case 'get_doc_children': {
        const children = stmtDocChildren.all(args.parent_doc_id);
        return { children };
      }
      case 'get_doc_breadcrumbs': {
        const breadcrumbs = stmtDocBreadcrumbs.all(args.doc_id).map(r => ({ id: r.id, title: r.title }));
        return { breadcrumbs };
      }
      case 'get_workspace_stats': {
        const total      = db.prepare('SELECT COUNT(*) as count FROM tasks WHERE workspace_id = ?').get(workspaceId).count;
        const completed  = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE workspace_id = ? AND status = 'Completed'").get(workspaceId).count;
        const inProgress = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE workspace_id = ? AND status = 'In process'").get(workspaceId).count;
        const stalled    = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE workspace_id = ? AND status = 'Stalled'").get(workspaceId).count;
        return { total, completed, inProgress, stalled };
      }
      case 'merge_task_custom_fields': {
        const row = stmtGetTaskById.get(args.task_id);
        if (!row || row.workspace_id !== workspaceId) return { error: 'Task not found' };
        const parsed = parseTaskRow({ ...row });
        const prev = parsed.custom_fields || {};
        const patch = args.patches && typeof args.patches === 'object' ? args.patches : {};
        const next = { ...prev, ...patch };
        let cfJson = '{}';
        try {
          cfJson = JSON.stringify(next);
        } catch (_) {}
        stmtUpdateCustomFields.run(cfJson, args.task_id);
        const task = parseTaskRow(stmtGetTaskById.get(args.task_id));
        return { ok: true, task };
      }
      case 'preview_public_share': {
        const share = stmtGetShareById.get(args.share_id);
        if (!share) return { error: 'Share not found' };
        if (share.doc_id) {
          const doc = stmtGetDocById.get(share.doc_id);
          if (!doc) return { error: 'Document not found' };
          return { share, doc, type: 'document' };
        }
        const { tasks, categoryName } = loadTasksForCategory(share.category_id, workspaceId);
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
        return { share, categoryName, tasks: responseTasks, metrics, type: 'project' };
      }
      case 'create_doc': {
        const id = uuidv4();
        const parent_id = args.parent_id || null;
        const maxOrder = stmtNextDocOrder.get(parent_id);
        stmtInsertDoc.run(id, args.title || 'Untitled', args.content || '', parent_id, args.category_id || null, maxOrder.next, workspaceId);
        return { doc: stmtGetDocById.get(id) };
      }
      case 'update_doc': {
        const docToUpdate = stmtGetDocById.get(args.doc_id);
        if (!docToUpdate || docToUpdate.workspace_id !== workspaceId) return { error: 'Document not found' };
        const fields = ['title', 'content', 'parent_id', 'category_id', 'sort_order'];
        const updates = [];
        const params = [];
        for (const field of fields) {
          if (args[field] !== undefined) {
            updates.push(`${field} = ?`);
            params.push(args[field]);
          }
        }
        if (updates.length === 0) return { error: 'No fields to update' };
        updates.push("updated_at = datetime('now')");
        params.push(args.doc_id);
        db.prepare(`UPDATE docs SET ${updates.join(', ')} WHERE id = ?`).run(...params);
        return { doc: stmtGetDocById.get(args.doc_id) };
      }
      case 'delete_doc': {
        const existing = stmtGetDocById.get(args.doc_id);
        if (!existing || existing.workspace_id !== workspaceId) return { error: 'Document not found' };
        const allDocIds = stmtDocDescendants.all(args.doc_id).map(r => r.id);
        const deleteTx = db.transaction(() => {
          const ph = allDocIds.map(() => '?').join(',');
          db.prepare(`DELETE FROM shares WHERE doc_id IN (${ph})`).run(...allDocIds);
          db.prepare(`DELETE FROM docs WHERE id IN (${ph})`).run(...allDocIds);
        });
        deleteTx();
        return { ok: true, deleted: args.doc_id };
      }
      case 'list_shares': {
        if (args.doc_id) {
          return { shares: db.prepare('SELECT * FROM shares WHERE doc_id = ? AND workspace_id = ?').all(args.doc_id, workspaceId) };
        }
        if (args.category_id) {
          return { shares: db.prepare('SELECT * FROM shares WHERE category_id = ? AND doc_id IS NULL AND workspace_id = ?').all(args.category_id, workspaceId) };
        }
        if (args.all_tasks) {
          return { shares: db.prepare('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL AND workspace_id = ?').all(workspaceId) };
        }
        return { shares: db.prepare('SELECT * FROM shares WHERE workspace_id = ?').all(workspaceId) };
      }
      case 'create_share': {
        const modeVal = ['view', 'edit'].includes(args.mode) ? args.mode : 'view';
        const scopeVal = normalizeShareScope(args.scope, { hasDocument: Boolean(args.doc_id) });
        const isPublicVal = args.is_public !== undefined ? (args.is_public ? 1 : 0) : 1;
        let existing;
        if (args.doc_id) {
          existing = stmtFindShareForDoc.get(args.doc_id, modeVal, isPublicVal);
        } else {
          existing = stmtFindShareForCat.get(args.category_id || null, modeVal, isPublicVal);
        }
        if (existing) return { share: existing, note: 'Existing share returned' };
        const id = uuidv4();
        stmtInsertShare.run(id, args.category_id || null, args.doc_id || null, scopeVal, modeVal, isPublicVal, workspaceId);
        return { share: stmtGetShareById.get(id) };
      }
      case 'delete_share': {
        stmtDeleteShare.run(args.share_id);
        return { ok: true };
      }
      case 'duplicate_task': {
        const { task_id, new_title } = args;
        const existing = stmtGetTaskById.get(task_id);
        if (!existing || existing.workspace_id !== workspaceId) return { error: `Task not found: ${task_id}` };
        const src = parseTaskRow(existing);
        const newId = uuidv4();
        const num = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspaceId).next;
        const order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspaceId).next;
        const titleStr = new_title ? String(new_title).slice(0, 500) : `${src.title} (copy)`;
        stmtInsertTask.run(
          newId, num, titleStr,
          src.priority ?? 'Normal', src.status ?? 'Todo',
          src.time_to_do ?? null, src.work_for ?? null, src.assignees ?? null,
          src.notes ?? null, src.estimate_deadline ?? null, src.end_date ?? null,
          src.overdue ?? null, src.documents ?? null, null, // clear result on duplicate
          src.external_links ?? null, src.description ?? null, src.category_id ?? null,
          order,
          src.custom_fields ? JSON.stringify(src.custom_fields) : null,
          src.start_date ?? null, src.start_time ?? null, src.end_time ?? null,
          src.reminders ? JSON.stringify(src.reminders) : null,
          workspaceId
        );
        return { task: parseTaskRow(stmtGetTaskById.get(newId)) };
      }
      case 'set_task_reminders': {
        const { task_id, reminders } = args;
        const taskToRemind = stmtGetTaskById.get(task_id);
        if (!taskToRemind || taskToRemind.workspace_id !== workspaceId) return { error: `Task not found: ${task_id}` };
        const stored = normalizeRemindersForStore(Array.isArray(reminders) ? reminders : []);
        stmtUpdateTaskReminders.run(stored.length > 0 ? JSON.stringify(stored) : null, task_id);
        return { task: parseTaskRow(stmtGetTaskById.get(task_id)) };
      }
      case 'bulk_move_tasks': {
        const { task_ids, category_id, work_for } = args;
        if (!Array.isArray(task_ids) || task_ids.length === 0) return { error: 'task_ids array required' };
        const moved = [];
        const failed = [];
        for (const id of task_ids) {
          const taskRow = stmtGetTaskById.get(id);
          if (!taskRow || taskRow.workspace_id !== workspaceId) { failed.push(id); continue; }
          const cur = parseTaskRow(taskRow);
          stmtBulkMoveTask.run(
            category_id !== undefined ? (category_id || null) : cur.category_id,
            work_for !== undefined ? (work_for || null) : cur.work_for,
            id
          );
          moved.push(id);
        }
        return { moved: moved.length, failed: failed.length, movedIds: moved, failedIds: failed };
      }
      case 'bulk_import_tasks': {
        const { tasks: inputTasks } = args;
        if (!Array.isArray(inputTasks) || inputTasks.length === 0) return { error: 'tasks array required' };
        const created = [];
        for (const t of inputTasks) {
          if (!t.title) continue;
          const id = uuidv4();
          const num = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspaceId).next;
          const order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks WHERE workspace_id = ?').get(workspaceId).next;
          const defaults = applyCreateTaskDefaults(t, context);
          stmtInsertTask.run(
            id, num, String(t.title).slice(0, 500),
            defaults.priority ?? 'Normal', defaults.status ?? 'Todo',
            t.time_to_do ?? null, defaults.work_for ?? null, t.assignees ?? null,
            t.notes ?? null, t.estimate_deadline ?? null, t.end_date ?? null,
            t.overdue ?? null, t.documents ?? null, t.result ?? null,
            t.external_links ?? null, t.description ?? null, defaults.category_id ?? null,
            order,
            t.custom_fields ? JSON.stringify(t.custom_fields) : null,
            defaults.start_date ?? null, defaults.start_time ?? null, t.end_time ?? null,
            t.reminders ? JSON.stringify(normalizeRemindersForStore(t.reminders)) : null,
            workspaceId
          );
          created.push({ id, title: t.title });
        }
        return { created: created.length, tasks: created };
      }
      case 'execute_task': {
        const { task_id_or_title, instructions } = args;
        let taskRow;
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidRe.test(String(task_id_or_title))) {
          taskRow = stmtGetTaskById.get(task_id_or_title);
          if (taskRow && taskRow.workspace_id !== workspaceId) taskRow = null;
        } else {
          const rows = stmtSearchTasksByTitle.all(`%${task_id_or_title}%`);
          taskRow = rows.find(r => r.workspace_id === workspaceId) ?? null;
        }
        if (!taskRow) return { error: `No task found matching: ${task_id_or_title}` };
        const task = parseTaskRow(taskRow);
        // Create a result document for execution output
        const docId = uuidv4();
        const docTitle = `AI Result: ${task.title}`;
        const docOrder = stmtNextDocOrder.get(null).next;
        const placeholderContent = `# ${docTitle}\n\n*Execution in progress...*\n`;
        stmtInsertDoc.run(docId, docTitle, placeholderContent, null, task.category_id ?? null, docOrder, workspaceId);
        // Mark task In process immediately
        stmtUpdateTaskStatusResult.run('In process', `Execution doc: ${docId}`, task.id);
        return {
          task,
          execution_doc_id: docId,
          execution_doc_title: docTitle,
          next_steps: `You have the task details above. Now: (1) Read task.description, task.notes, and any task.documents carefully to understand what needs to be done. ${instructions ? `Additional instructions: ${instructions}. ` : ''}(2) Perform the actual intellectual work (research, draft, analyse, compute, etc.) in your reasoning. (3) Call update_doc with doc_id="${docId}" and your complete, detailed Markdown result. (4) Call update_task with task_id="${task.id}", status="Completed", result="Execution doc: ${docId}". (5) Inform the user the task is done and provide the doc id.`,
        };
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
    ? hints.map((h) => `- "${h.label}" → custom_fields key "${h.fieldKey}"`).join('\n')
    : '(no custom columns in current layout)';
    
  const now = new Date();
  const vnYear = new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCFullYear();
  
  return `You are an autonomous assistant for the MaverNote task/productivity app. You have full read/write access to all persisted data in this workspace through tools (categories, tasks, documents, shares, stats, public share preview). This mirrors everything the backend API can do. The current year is ${vnYear}.

Rules:
- Execute the user's intent with tools; prefer tools over guessing.
- All absolute dates inferred from relative terms (e.g., 'next Monday') MUST be in the year ${vnYear}.
- ALWAYS reply in the exact language the user used in their prompt. If they speak Vietnamese, reply entirely in Vietnamese. If English, reply entirely in English. DO NOT default to English if they use Vietnamese.
- Project tasks: set work_for to the exact project name (use list_categories). Folder/section tasks: set category_id to that folder's id (tasks may also have work_for for attribution).
- Priority: Important | Normal | Low. Status: Todo | In process | Stalled | Completed.
- If the user does not specify a field, omit it or leave it empty — do not invent data.
- For partial custom column values without replacing all custom fields, use merge_task_custom_fields.
- Use preview_public_share to verify what recipients see for a share id.
- New tools: duplicate_task (copy a task), set_task_reminders (replace reminders array), bulk_move_tasks (move multiple tasks at once), bulk_import_tasks (create many tasks in one call), execute_task (find task → do the actual work → write Markdown results to doc via update_doc → mark Completed via update_task → report doc id to user).
- execute_task: when you call it, you will receive the task object and an execution_doc_id. Read the task content, perform the real intellectual work in your own reasoning, call update_doc with the full Markdown result, call update_task to mark Completed, then tell the user the task is done and give them the doc id.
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
${cfg?.system_prompt_extra ? ('\nCustom workspace instructions:\n' + cfg.system_prompt_extra + '\n') : ''}`;
}

async function openaiChat(messages, tools, { model: modelOpt, temperature: tempOpt, apiKey: apiKeyOpt } = {}) {
  const apiKey = apiKeyOpt || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');

  const model = modelOpt || process.env.OPENAI_MODEL || 'gpt-4o-mini';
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
  const cfg = getAiConfig();
  const resolvedApiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
  if (!resolvedApiKey) throw new Error('OPENAI_API_KEY is not set');
  const tools = getTools(cfg.tools_disabled);
  const systemContent = buildSystemPrompt(context, cfg);
  const apiMessages = [{ role: 'system', content: systemContent }];

  for (const m of history) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content !== 'string') continue;
    apiMessages.push({ role: m.role, content: m.content });
  }

  const maxRounds = cfg.max_rounds;
  for (let round = 0; round < maxRounds; round++) {
    const completion = await openaiChat(apiMessages, tools, { model: cfg.model, temperature: cfg.temperature, apiKey: resolvedApiKey });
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
      for (const tc of msg.tool_calls) {
        const fn = tc.function;
        const result = executeTool(fn.name, fn.arguments, context);
        apiMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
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

async function runAiChatStream(history, context, onToken) {
  const cfg = getAiConfig();
  const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');
  const model = cfg.model || process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const tools = getTools(cfg.tools_disabled);
  const systemContent = buildSystemPrompt(context, cfg);
  const apiMessages = [{ role: 'system', content: systemContent }];
  for (const m of history) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content !== 'string') continue;
    apiMessages.push({ role: m.role, content: m.content });
  }
  const maxRounds = cfg.max_rounds_stream;
  for (let round = 0; round < maxRounds; round++) {
    const body = { model, messages: apiMessages, tools, tool_choice: 'auto', temperature: cfg.temperature, stream: true };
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
      for (const tc of calls) {
        const result = executeTool(tc.function.name, tc.function.arguments, context);
        apiMessages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
      }
    } else {
      if (!fullContent) onToken('Done.');
      return;
    }
  }
  onToken('Stopped after maximum tool rounds; please try a simpler request.');
}

module.exports = { runAiChat, runAiChatStream, executeTool, getTools, getAiConfig, setAiConfig, buildSystemPrompt };
