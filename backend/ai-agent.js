/**
 * Server-side OpenAI agent with tool calls mapped to the SQLite-backed API.
 * Requires OPENAI_API_KEY. Optional OPENAI_MODEL (default gpt-5.4-mini).
 */
const db = require('./database');
const { v4: uuidv4 } = require('uuid');
const { parseTaskRow, normalizeRemindersForStore } = require('./task-parse');
const { normalizeShareScope } = require('./share-scope');

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

/** Same semantics as GET /api/public/share/:id (for agent verification / links). */
function computeTaskMetrics(tasks) {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const inProgress = tasks.filter((t) => t.status === 'In process').length;
  const stalled = tasks.filter((t) => t.status === 'Stalled').length;
  const todo = tasks.filter((t) => t.status === 'Todo').length;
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

function loadTasksForCategory(categoryId) {
  let tasks = [];
  let categoryName = 'All Tasks';
  if (categoryId) {
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId);
    if (cat) {
      categoryName = cat.name;
      if (cat.type === 'project') {
        tasks = db
          .prepare('SELECT * FROM tasks WHERE work_for = ? ORDER BY sort_order, task_number')
          .all(cat.name)
          .map(parseTaskRow);
      } else {
        tasks = db
          .prepare('SELECT * FROM tasks WHERE category_id = ? ORDER BY sort_order, task_number')
          .all(categoryId)
          .map(parseTaskRow);
      }
    }
  } else {
    tasks = db.prepare('SELECT * FROM tasks ORDER BY sort_order, task_number').all().map(parseTaskRow);
  }
  return { tasks, categoryName };
}

function getTools() {
  return [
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
  ];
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
  try {
    switch (name) {
      case 'list_categories': {
        const rows = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all();
        return { categories: rows };
      }
      case 'list_tasks': {
        let query = 'SELECT * FROM tasks WHERE 1=1';
        const params = [];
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
        const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(args.task_id);
        if (!task) return { error: 'Task not found' };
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
          const catCheck = db.prepare('SELECT id FROM categories WHERE id = ?').get(b.category_id);
          if (!catCheck) return { error: `Category ${b.category_id} not found` };
        }
        const id = uuidv4();
        let cfJson = '{}';
        if (b.custom_fields && typeof b.custom_fields === 'object') {
          try {
            cfJson = JSON.stringify(b.custom_fields);
          } catch (_) {}
        }
        // Vietnam timezone using Intl
        function vnDateStr() {
          const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(new Date());
          const d = parts.find(p => p.type === 'day').value;
          const m = parts.find(p => p.type === 'month').value;
          const y = parts.find(p => p.type === 'year').value;
          return `${d}/${m}/${y}`;
        }
        function vnTimeStr() {
          const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
          const h = parts.find(p => p.type === 'hour').value;
          const min = parts.find(p => p.type === 'minute').value;
          return `${h}:${min}`;
        }
        const autoStartDate = b.start_date || vnDateStr();
        const autoStartTime = b.start_time || vnTimeStr();

        const insertTask = db.transaction(() => {
          const maxNum = db.prepare('SELECT COALESCE(MAX(task_number), 0) + 1 as next FROM tasks').get();
          const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM tasks').get();
          db.prepare(
            `INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, assignees, notes, estimate_deadline, end_date, overdue, documents, result, external_links, description, category_id, sort_order, custom_fields, start_date, start_time, end_time, reminders)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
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
            '[]'
          );
        });
        insertTask();
        const task = parseTaskRow(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
        return { ok: true, task };
      }
      case 'update_task': {
        const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(args.task_id);
        if (!existing) return { error: 'Task not found' };
        const VALID_PRIORITIES_U = ['Important', 'Normal', 'Low'];
        const VALID_STATUSES_U = ['Completed', 'In process', 'Stalled', 'Todo'];
        if (args.priority !== undefined && !VALID_PRIORITIES_U.includes(args.priority)) return { error: `Invalid priority: ${args.priority}` };
        if (args.status !== undefined && !VALID_STATUSES_U.includes(args.status)) return { error: `Invalid status: ${args.status}` };
        if (args.category_id !== undefined && args.category_id !== null) {
          const catCheck = db.prepare('SELECT id FROM categories WHERE id = ?').get(args.category_id);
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
        const task = parseTaskRow(db.prepare('SELECT * FROM tasks WHERE id = ?').get(args.task_id));
        return { ok: true, task };
      }
      case 'delete_task': {
        const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(args.task_id);
        if (!existing) return { error: 'Task not found' };
        db.prepare('DELETE FROM reminder_delivery_log WHERE task_id = ?').run(args.task_id);
        db.prepare('DELETE FROM tasks WHERE id = ?').run(args.task_id);
        return { ok: true, deleted: args.task_id };
      }
      case 'delete_tasks': {
        const del = db.prepare('DELETE FROM tasks WHERE id = ?');
        const delLog = db.prepare('DELETE FROM reminder_delivery_log WHERE task_id = ?');
        const check = db.prepare('SELECT id FROM tasks WHERE id = ?');
        const bulkDelete = db.transaction((ids) => {
          const removed = [];
          for (const tid of ids) {
            if (check.get(tid)) { delLog.run(tid); del.run(tid); removed.push(tid); }
          }
          return removed;
        });
        const removed = bulkDelete(args.task_ids || []);
        return { ok: true, deleted_ids: removed };
      }
      case 'reorder_tasks': {
        const update = db.prepare('UPDATE tasks SET sort_order = ? WHERE id = ?');
        const tx = db.transaction(() => {
          (args.task_ids || []).forEach((id, index) => update.run(index, id));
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
        const maxOrder = db.prepare(
          'SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM categories WHERE parent_id IS ?'
        ).get(pid);
        db.prepare('INSERT INTO categories (id, name, type, parent_id, sort_order) VALUES (?, ?, ?, ?, ?)').run(
          id,
          String(args.name).trim(),
          typeVal,
          pid,
          maxOrder.next
        );
        return { category: db.prepare('SELECT * FROM categories WHERE id = ?').get(id) };
      }
      case 'update_category': {
        const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(args.category_id);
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
            db.prepare('UPDATE tasks SET work_for = ? WHERE work_for = ?').run(String(args.name).trim(), existing.name);
          }
        });
        updateCat();
        return { category: db.prepare('SELECT * FROM categories WHERE id = ?').get(args.category_id) };
      }
      case 'delete_category': {
        const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(args.category_id);
        if (!existing) return { error: 'Category not found' };

        // Collect this category + all descendants using recursive CTE
        const allIds = db.prepare(`
          WITH RECURSIVE tree(id) AS (
            SELECT id FROM categories WHERE id = ?
            UNION ALL
            SELECT c.id FROM categories c INNER JOIN tree t ON c.parent_id = t.id
          )
          SELECT id FROM tree
        `).all(args.category_id).map(r => r.id);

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
            db.prepare('DELETE FROM reminder_delivery_log WHERE task_id IN (SELECT id FROM tasks WHERE work_for = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories)))').run(name);
            db.prepare('DELETE FROM tasks WHERE work_for = ? AND (category_id IS NULL OR category_id NOT IN (SELECT id FROM categories))').run(name);
          }
          db.prepare(`DELETE FROM categories WHERE id IN (${placeholders})`).run(...allIds);
        });
        deleteCategory();
        return { ok: true, deleted: args.category_id };
      }
      case 'list_docs': {
        let query = 'SELECT * FROM docs WHERE 1=1';
        const params = [];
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
        const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(args.doc_id);
        if (!doc) return { error: 'Document not found' };
        return { doc };
      }
      case 'get_doc_tree': {
        let query =
          'SELECT id, title, parent_id, category_id, sort_order, created_at, updated_at FROM docs WHERE 1=1';
        const params = [];
        if (args.category_id) {
          query += ' AND category_id = ?';
          params.push(args.category_id);
        }
        query += ' ORDER BY sort_order, created_at';
        return { docs: db.prepare(query).all(...params) };
      }
      case 'get_doc_children': {
        const children = db
          .prepare('SELECT * FROM docs WHERE parent_id = ? ORDER BY sort_order, created_at')
          .all(args.parent_doc_id);
        return { children };
      }
      case 'get_doc_breadcrumbs': {
        const breadcrumbs = [];
        let current = db.prepare('SELECT id, title, parent_id FROM docs WHERE id = ?').get(args.doc_id);
        let depth = 0;
        while (current && depth < 50) {
          breadcrumbs.unshift({ id: current.id, title: current.title });
          if (current.parent_id) {
            current = db.prepare('SELECT id, title, parent_id FROM docs WHERE id = ?').get(current.parent_id);
          } else {
            current = null;
          }
          depth++;
        }
        return { breadcrumbs };
      }
      case 'get_workspace_stats': {
        const total = db.prepare('SELECT COUNT(*) as count FROM tasks').get().count;
        const completed = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE status = 'Completed'").get().count;
        const inProgress = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE status = 'In process'").get().count;
        const stalled = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE status = 'Stalled'").get().count;
        return { total, completed, inProgress, stalled };
      }
      case 'merge_task_custom_fields': {
        const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(args.task_id);
        if (!row) return { error: 'Task not found' };
        const parsed = parseTaskRow({ ...row });
        const prev = parsed.custom_fields || {};
        const patch = args.patches && typeof args.patches === 'object' ? args.patches : {};
        const next = { ...prev, ...patch };
        let cfJson = '{}';
        try {
          cfJson = JSON.stringify(next);
        } catch (_) {}
        db.prepare("UPDATE tasks SET custom_fields = ?, updated_at = datetime('now') WHERE id = ?").run(cfJson, args.task_id);
        const task = parseTaskRow(db.prepare('SELECT * FROM tasks WHERE id = ?').get(args.task_id));
        return { ok: true, task };
      }
      case 'preview_public_share': {
        const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(args.share_id);
        if (!share) return { error: 'Share not found' };
        if (share.doc_id) {
          const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(share.doc_id);
          if (!doc) return { error: 'Document not found' };
          return { share, doc, type: 'document' };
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
            }));
        return { share, categoryName, tasks: responseTasks, metrics, type: 'project' };
      }
      case 'create_doc': {
        const id = uuidv4();
        const parent_id = args.parent_id || null;
        const maxOrder = db.prepare(
          'SELECT COALESCE(MAX(sort_order), 0) + 1 as next FROM docs WHERE parent_id IS ?'
        ).get(parent_id);
        db.prepare(
          'INSERT INTO docs (id, title, content, parent_id, category_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(id, args.title || 'Untitled', args.content || '', parent_id, args.category_id || null, maxOrder.next);
        return { doc: db.prepare('SELECT * FROM docs WHERE id = ?').get(id) };
      }
      case 'update_doc': {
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
        return { doc: db.prepare('SELECT * FROM docs WHERE id = ?').get(args.doc_id) };
      }
      case 'delete_doc': {
        const existing = db.prepare('SELECT id FROM docs WHERE id = ?').get(args.doc_id);
        if (!existing) return { error: 'Document not found' };
        const allDocIds = db.prepare(`
          WITH RECURSIVE tree(id) AS (
            SELECT id FROM docs WHERE id = ?
            UNION ALL
            SELECT d.id FROM docs d INNER JOIN tree t ON d.parent_id = t.id
          )
          SELECT id FROM tree
        `).all(args.doc_id).map(r => r.id);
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
          return { shares: db.prepare('SELECT * FROM shares WHERE doc_id = ?').all(args.doc_id) };
        }
        if (args.category_id) {
          return {
            shares: db.prepare('SELECT * FROM shares WHERE category_id = ? AND doc_id IS NULL').all(args.category_id),
          };
        }
        if (args.all_tasks) {
          return { shares: db.prepare('SELECT * FROM shares WHERE category_id IS NULL AND doc_id IS NULL').all() };
        }
        return { shares: db.prepare('SELECT * FROM shares').all() };
      }
      case 'create_share': {
        const modeVal = ['view', 'edit'].includes(args.mode) ? args.mode : 'view';
        const scopeVal = normalizeShareScope(args.scope, { hasDocument: Boolean(args.doc_id) });
        const isPublicVal = args.is_public !== undefined ? (args.is_public ? 1 : 0) : 1;
        let existing;
        if (args.doc_id) {
          existing = db.prepare('SELECT * FROM shares WHERE doc_id = ? AND mode = ? AND is_public = ?').get(
            args.doc_id,
            modeVal,
            isPublicVal
          );
        } else {
          existing = db
            .prepare('SELECT * FROM shares WHERE category_id IS ? AND doc_id IS NULL AND mode = ? AND is_public = ?')
            .get(args.category_id || null, modeVal, isPublicVal);
        }
        if (existing) return { share: existing, note: 'Existing share returned' };
        const id = uuidv4();
        db.prepare(
          'INSERT INTO shares (id, category_id, doc_id, scope, mode, is_public) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(id, args.category_id || null, args.doc_id || null, scopeVal, modeVal, isPublicVal);
        return { share: db.prepare('SELECT * FROM shares WHERE id = ?').get(id) };
      }
      case 'delete_share': {
        db.prepare('DELETE FROM shares WHERE id = ?').run(args.share_id);
        return { ok: true };
      }
      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

function buildSystemPrompt(context) {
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
`;
}

async function openaiChat(messages, tools) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const body = {
    model,
    messages,
    tools,
    tool_choice: 'auto',
    temperature: 0.2,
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
  const tools = getTools();
  const systemContent = buildSystemPrompt(context);
  const apiMessages = [{ role: 'system', content: systemContent }];

  for (const m of history) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content !== 'string') continue;
    apiMessages.push({ role: m.role, content: m.content });
  }

  const maxRounds = 14;
  for (let round = 0; round < maxRounds; round++) {
    const completion = await openaiChat(apiMessages, tools);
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

module.exports = { runAiChat, executeTool, getTools };
