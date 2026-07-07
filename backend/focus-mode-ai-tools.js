/**
 * AI tools for Focus Mode.
 * Provides user-scoped CRUD for long-term plans, goals, daily tasks, rollover,
 * and gamification stats.
 */
const { queryOne, queryAll, execute, transaction } = require('./database');
const { v4: uuidv4 } = require('uuid');

const XP_PER_TASK = 10;
const PRIORITIES = new Set(['high', 'normal', 'low']);
const GOAL_TYPES = new Set(['short', 'long']);
const STATUSES = new Set(['active', 'completed', 'archived']);
const ICONS = new Set(['target', 'rocket', 'brain', 'flame', 'star', 'trophy', 'gem', 'zap']);

function strictIsoDate(raw) {
  const s = String(raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  const iso = d.toISOString().slice(0, 10);
  return iso === s ? iso : '';
}

function todayIsoVietnam() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const year = parts.find(p => p.type === 'year')?.value || '1970';
    const month = parts.find(p => p.type === 'month')?.value || '01';
    const day = parts.find(p => p.type === 'day')?.value || '01';
    return `${year}-${month}-${day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function cleanPriority(raw) {
  const p = String(raw || 'normal').toLowerCase();
  return PRIORITIES.has(p) ? p : 'normal';
}

function cleanColor(raw) {
  const s = String(raw || '#007aff').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : '#007aff';
}

function cleanIcon(raw) {
  const s = String(raw || 'target').trim().toLowerCase();
  return ICONS.has(s) ? s : 'target';
}

function asBool(raw) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y';
}

function focusLevelForXp(xp) {
  return Math.floor(Math.max(0, Number(xp) || 0) / 100) + 1;
}

function daysBetweenIso(a, b) {
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  return Math.round((db - da) / 86400000);
}

async function ensureStats(client, userId) {
  await client.execute('INSERT INTO focus_stats (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  return client.queryOne('SELECT * FROM focus_stats WHERE user_id = $1', [userId]);
}

async function awardXp(client, userId, activeDate) {
  const current = await ensureStats(client, userId);
  const lastDate = current?.last_active_date ? String(current.last_active_date).slice(0, 10) : '';
  let nextStreak = 1;
  if (lastDate === activeDate) nextStreak = Number(current.streak_count) || 1;
  else if (lastDate && daysBetweenIso(lastDate, activeDate) === 1) nextStreak = (Number(current.streak_count) || 0) + 1;
  const nextXp = (Number(current.total_xp) || 0) + XP_PER_TASK;
  await client.execute(
    `UPDATE focus_stats
     SET total_xp = $1, level = $2, streak_count = $3, last_active_date = $4, updated_at = NOW()
     WHERE user_id = $5`,
    [nextXp, focusLevelForXp(nextXp), nextStreak, activeDate, userId]
  );
}

async function assertPlan(userId, planId) {
  const plan = await queryOne('SELECT * FROM focus_plans WHERE id = $1 AND user_id = $2', [planId, userId]);
  if (!plan) throw new Error('Plan not found.');
  return plan;
}

function getFocusModeTools(toolsDisabled = []) {
  const disabled = new Set(Array.isArray(toolsDisabled) ? toolsDisabled : []);
  const tools = [
    {
      type: 'function',
      function: {
        name: 'focus_get_overview',
        description: 'Get all active Focus Mode plans with goal/task counts, stats, and optional tasks for a date.',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'Optional YYYY-MM-DD. Defaults to today in Vietnam timezone.' },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_list_plans',
        description: 'List Focus Mode plans for the current user.',
        parameters: {
          type: 'object',
          properties: {
            include_archived: { type: 'boolean' },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_create_plan',
        description: 'Create a Focus Mode plan with name, color, and icon.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            color: { type: 'string', description: 'Hex color like #007aff.' },
            icon: { type: 'string', enum: Array.from(ICONS) },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_update_plan',
        description: 'Update a Focus Mode plan name, color, icon, order, or archived state.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            name: { type: 'string' },
            color: { type: 'string' },
            icon: { type: 'string', enum: Array.from(ICONS) },
            sort_order: { type: 'integer' },
            is_archived: { type: 'boolean' },
          },
          required: ['plan_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_delete_plan',
        description: 'Delete a Focus Mode plan and cascade its goals and daily tasks.',
        parameters: {
          type: 'object',
          properties: { plan_id: { type: 'string' } },
          required: ['plan_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_list_goals',
        description: 'List goals inside a Focus Mode plan.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            goal_type: { type: 'string', enum: ['short', 'long'] },
            include_archived: { type: 'boolean' },
          },
          required: ['plan_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_create_goal',
        description: 'Create a short-term or long-term goal in a Focus Mode plan.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            goal_type: { type: 'string', enum: ['short', 'long'] },
          },
          required: ['plan_id', 'title', 'goal_type'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_update_goal',
        description: 'Update a Focus Mode goal title, description, type, status, or order.',
        parameters: {
          type: 'object',
          properties: {
            goal_id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            goal_type: { type: 'string', enum: ['short', 'long'] },
            status: { type: 'string', enum: ['active', 'completed', 'archived'] },
            sort_order: { type: 'integer' },
          },
          required: ['goal_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_delete_goal',
        description: 'Delete a Focus Mode goal. Linked tasks keep existing but lose goal link.',
        parameters: {
          type: 'object',
          properties: { goal_id: { type: 'string' } },
          required: ['goal_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_list_daily_tasks',
        description: 'List daily checklist tasks for one plan and date.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
          },
          required: ['plan_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_create_daily_task',
        description: 'Create one Focus Mode daily checklist task.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
            title: { type: 'string' },
            notes: { type: 'string' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'] },
            goal_id: { type: 'string' },
          },
          required: ['plan_id', 'title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_create_daily_tasks_bulk',
        description: 'Create several Focus Mode daily tasks at once. Use for AI-planned daily checklists.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  notes: { type: 'string' },
                  priority: { type: 'string', enum: ['high', 'normal', 'low'] },
                  goal_id: { type: 'string' },
                },
                required: ['title'],
              },
            },
          },
          required: ['plan_id', 'tasks'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_update_daily_task',
        description: 'Update, complete, uncomplete, reorder, or relink one daily task. Completing awards XP once.',
        parameters: {
          type: 'object',
          properties: {
            task_id: { type: 'string' },
            title: { type: 'string' },
            notes: { type: 'string' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'] },
            is_completed: { type: 'boolean' },
            sort_order: { type: 'integer' },
            goal_id: { type: 'string' },
          },
          required: ['task_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_delete_daily_task',
        description: 'Delete one Focus Mode daily task.',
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
        name: 'focus_rollover_tasks',
        description: 'Move unfinished tasks before a selected date into that date once, without duplicates.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string' },
            date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
          },
          required: ['plan_id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'focus_get_stats',
        description: 'Get Focus Mode XP, level, streak, and last active date for the current user.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
  ];
  return tools.filter(t => !disabled.has(t.function.name));
}

async function executeFocusModeTool(name, rawArgs, userId) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  try {
    switch (name) {
      case 'focus_get_overview': {
        const date = strictIsoDate(args.date) || todayIsoVietnam();
        const plans = await queryAll(
          `SELECT p.*,
                  COUNT(DISTINCT g.id)::int AS goal_count,
                  COUNT(DISTINCT CASE WHEN g.status = 'completed' THEN g.id END)::int AS completed_goal_count,
                  COUNT(DISTINCT t.id)::int AS task_count,
                  COUNT(DISTINCT CASE WHEN t.is_completed = 1 THEN t.id END)::int AS completed_task_count
           FROM focus_plans p
           LEFT JOIN focus_goals g ON g.plan_id = p.id AND g.status <> 'archived'
           LEFT JOIN focus_daily_tasks t ON t.plan_id = p.id AND t.task_date = $2
           WHERE p.user_id = $1 AND p.is_archived = 0
           GROUP BY p.id
           ORDER BY p.sort_order, p.created_at`,
          [userId, date]
        );
        await execute('INSERT INTO focus_stats (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
        const stats = await queryOne('SELECT * FROM focus_stats WHERE user_id = $1', [userId]);
        return { date, plans, stats };
      }

      case 'focus_list_plans': {
        const rows = asBool(args.include_archived)
          ? await queryAll('SELECT * FROM focus_plans WHERE user_id = $1 ORDER BY sort_order, created_at', [userId])
          : await queryAll('SELECT * FROM focus_plans WHERE user_id = $1 AND is_archived = 0 ORDER BY sort_order, created_at', [userId]);
        return { plans: rows };
      }

      case 'focus_create_plan': {
        const nameValue = String(args.name || '').trim().slice(0, 200);
        if (!nameValue) return { error: 'Plan name is required.' };
        const maxRow = await queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_plans WHERE user_id = $1', [userId]);
        const id = uuidv4();
        await execute(
          'INSERT INTO focus_plans (id, user_id, name, color, icon, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
          [id, userId, nameValue, cleanColor(args.color), cleanIcon(args.icon), (Number(maxRow?.m) || 0) + 1]
        );
        return { success: true, plan: await queryOne('SELECT * FROM focus_plans WHERE id = $1', [id]) };
      }

      case 'focus_update_plan': {
        await assertPlan(userId, args.plan_id);
        const fields = [];
        const vals = [];
        let i = 1;
        if (args.name !== undefined) { fields.push(`name = $${i++}`); vals.push(String(args.name).trim().slice(0, 200) || 'Untitled plan'); }
        if (args.color !== undefined) { fields.push(`color = $${i++}`); vals.push(cleanColor(args.color)); }
        if (args.icon !== undefined) { fields.push(`icon = $${i++}`); vals.push(cleanIcon(args.icon)); }
        if (args.sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(args.sort_order)); }
        if (args.is_archived !== undefined) { fields.push(`is_archived = $${i++}`); vals.push(asBool(args.is_archived) ? 1 : 0); }
        if (fields.length === 0) return { error: 'No fields to update.' };
        fields.push('updated_at = NOW()');
        vals.push(args.plan_id);
        await execute(`UPDATE focus_plans SET ${fields.join(', ')} WHERE id = $${i}`, vals);
        return { success: true, plan: await queryOne('SELECT * FROM focus_plans WHERE id = $1', [args.plan_id]) };
      }

      case 'focus_delete_plan': {
        await assertPlan(userId, args.plan_id);
        await execute('DELETE FROM focus_plans WHERE id = $1', [args.plan_id]);
        return { success: true };
      }

      case 'focus_list_goals': {
        await assertPlan(userId, args.plan_id);
        const params = [args.plan_id, userId];
        let where = 'plan_id = $1 AND user_id = $2';
        if (!asBool(args.include_archived)) where += " AND status <> 'archived'";
        if (args.goal_type && GOAL_TYPES.has(args.goal_type)) {
          params.push(args.goal_type);
          where += ` AND goal_type = $${params.length}`;
        }
        const rows = await queryAll(`SELECT * FROM focus_goals WHERE ${where} ORDER BY goal_type, sort_order, created_at`, params);
        return { goals: rows };
      }

      case 'focus_create_goal': {
        await assertPlan(userId, args.plan_id);
        const title = String(args.title || '').trim().slice(0, 500);
        if (!title) return { error: 'Goal title is required.' };
        const type = GOAL_TYPES.has(args.goal_type) ? args.goal_type : 'short';
        const maxRow = await queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_goals WHERE plan_id = $1 AND goal_type = $2', [args.plan_id, type]);
        const id = uuidv4();
        await execute(
          'INSERT INTO focus_goals (id, plan_id, user_id, title, description, goal_type, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [id, args.plan_id, userId, title, String(args.description || '').slice(0, 2000), type, (Number(maxRow?.m) || 0) + 1]
        );
        return { success: true, goal: await queryOne('SELECT * FROM focus_goals WHERE id = $1', [id]) };
      }

      case 'focus_update_goal': {
        const goal = await queryOne('SELECT * FROM focus_goals WHERE id = $1 AND user_id = $2', [args.goal_id, userId]);
        if (!goal) return { error: 'Goal not found.' };
        const fields = [];
        const vals = [];
        let i = 1;
        if (args.title !== undefined) { fields.push(`title = $${i++}`); vals.push(String(args.title).trim().slice(0, 500) || goal.title); }
        if (args.description !== undefined) { fields.push(`description = $${i++}`); vals.push(String(args.description).slice(0, 2000)); }
        if (args.goal_type !== undefined && GOAL_TYPES.has(args.goal_type)) { fields.push(`goal_type = $${i++}`); vals.push(args.goal_type); }
        if (args.status !== undefined && STATUSES.has(args.status)) {
          fields.push(`status = $${i++}`); vals.push(args.status);
          fields.push(`completed_at = $${i++}`); vals.push(args.status === 'completed' ? new Date().toISOString() : null);
        }
        if (args.sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(args.sort_order)); }
        if (fields.length === 0) return { error: 'No fields to update.' };
        fields.push('updated_at = NOW()');
        vals.push(args.goal_id);
        await execute(`UPDATE focus_goals SET ${fields.join(', ')} WHERE id = $${i}`, vals);
        return { success: true, goal: await queryOne('SELECT * FROM focus_goals WHERE id = $1', [args.goal_id]) };
      }

      case 'focus_delete_goal': {
        const goal = await queryOne('SELECT id FROM focus_goals WHERE id = $1 AND user_id = $2', [args.goal_id, userId]);
        if (!goal) return { error: 'Goal not found.' };
        await execute('DELETE FROM focus_goals WHERE id = $1', [args.goal_id]);
        return { success: true };
      }

      case 'focus_list_daily_tasks': {
        await assertPlan(userId, args.plan_id);
        const date = strictIsoDate(args.date) || todayIsoVietnam();
        const rows = await queryAll(
          'SELECT * FROM focus_daily_tasks WHERE plan_id = $1 AND user_id = $2 AND task_date = $3 ORDER BY sort_order, created_at',
          [args.plan_id, userId, date]
        );
        return { date, tasks: rows };
      }

      case 'focus_create_daily_task': {
        await assertPlan(userId, args.plan_id);
        const date = strictIsoDate(args.date) || todayIsoVietnam();
        const title = String(args.title || '').trim().slice(0, 500);
        if (!title) return { error: 'Task title is required.' };
        if (args.goal_id) {
          const goal = await queryOne('SELECT id FROM focus_goals WHERE id = $1 AND plan_id = $2 AND user_id = $3', [args.goal_id, args.plan_id, userId]);
          if (!goal) return { error: 'goal_id is invalid.' };
        }
        const maxRow = await queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_daily_tasks WHERE plan_id = $1 AND task_date = $2', [args.plan_id, date]);
        const id = uuidv4();
        await execute(
          `INSERT INTO focus_daily_tasks (id, plan_id, goal_id, user_id, task_date, title, notes, priority, source, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ai',$9)`,
          [id, args.plan_id, args.goal_id || null, userId, date, title, String(args.notes || '').slice(0, 2000), cleanPriority(args.priority), (Number(maxRow?.m) || 0) + 1]
        );
        return { success: true, task: await queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [id]) };
      }

      case 'focus_create_daily_tasks_bulk': {
        await assertPlan(userId, args.plan_id);
        const date = strictIsoDate(args.date) || todayIsoVietnam();
        const incoming = Array.isArray(args.tasks) ? args.tasks.slice(0, 20) : [];
        if (incoming.length === 0) return { error: 'tasks array is required.' };
        const created = await transaction(async (client) => {
          const rows = [];
          const maxRow = await client.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_daily_tasks WHERE plan_id = $1 AND task_date = $2', [args.plan_id, date]);
          let order = Number(maxRow?.m) || 0;
          for (const item of incoming) {
            const title = String(item?.title || '').trim().slice(0, 500);
            if (!title) continue;
            if (item?.goal_id) {
              const goal = await client.queryOne('SELECT id FROM focus_goals WHERE id = $1 AND plan_id = $2 AND user_id = $3', [item.goal_id, args.plan_id, userId]);
              if (!goal) continue;
            }
            const id = uuidv4();
            order += 1;
            await client.execute(
              `INSERT INTO focus_daily_tasks (id, plan_id, goal_id, user_id, task_date, title, notes, priority, source, sort_order)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ai',$9)`,
              [id, args.plan_id, item?.goal_id || null, userId, date, title, String(item?.notes || '').slice(0, 2000), cleanPriority(item?.priority), order]
            );
            rows.push(await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [id]));
          }
          return rows;
        });
        return { success: true, date, tasks: created };
      }

      case 'focus_update_daily_task': {
        const updated = await transaction(async (client) => {
          const task = await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1 AND user_id = $2 FOR UPDATE', [args.task_id, userId]);
          if (!task) return { error: 'Task not found.' };
          const fields = [];
          const vals = [];
          let i = 1;
          const award = args.is_completed !== undefined && asBool(args.is_completed) && !task.is_completed && !task.xp_awarded_at;
          if (args.title !== undefined) { fields.push(`title = $${i++}`); vals.push(String(args.title).trim().slice(0, 500) || task.title); }
          if (args.notes !== undefined) { fields.push(`notes = $${i++}`); vals.push(String(args.notes).slice(0, 2000)); }
          if (args.priority !== undefined) { fields.push(`priority = $${i++}`); vals.push(cleanPriority(args.priority)); }
          if (args.goal_id !== undefined) {
            if (args.goal_id) {
              const goal = await client.queryOne('SELECT id FROM focus_goals WHERE id = $1 AND plan_id = $2 AND user_id = $3', [args.goal_id, task.plan_id, userId]);
              if (!goal) return { error: 'goal_id is invalid.' };
            }
            fields.push(`goal_id = $${i++}`); vals.push(args.goal_id || null);
          }
          if (args.is_completed !== undefined) {
            const completed = asBool(args.is_completed);
            fields.push(`is_completed = $${i++}`); vals.push(completed ? 1 : 0);
            fields.push(`completed_at = $${i++}`); vals.push(completed ? new Date().toISOString() : null);
            if (award) { fields.push(`xp_awarded_at = $${i++}`); vals.push(new Date().toISOString()); }
          }
          if (args.sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(args.sort_order)); }
          if (fields.length === 0) return { error: 'No fields to update.' };
          fields.push('updated_at = NOW()');
          vals.push(args.task_id);
          await client.execute(`UPDATE focus_daily_tasks SET ${fields.join(', ')} WHERE id = $${i}`, vals);
          if (award) await awardXp(client, userId, String(task.task_date).slice(0, 10));
          return { success: true, task: await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [args.task_id]) };
        });
        return updated;
      }

      case 'focus_delete_daily_task': {
        const task = await queryOne('SELECT id FROM focus_daily_tasks WHERE id = $1 AND user_id = $2', [args.task_id, userId]);
        if (!task) return { error: 'Task not found.' };
        await execute('DELETE FROM focus_daily_tasks WHERE id = $1', [args.task_id]);
        return { success: true };
      }

      case 'focus_rollover_tasks': {
        await assertPlan(userId, args.plan_id);
        const date = strictIsoDate(args.date) || todayIsoVietnam();
        const moved = await transaction(async (client) => {
          const pending = await client.queryAll(
            `SELECT * FROM focus_daily_tasks
             WHERE plan_id = $1 AND user_id = $2 AND task_date < $3 AND is_completed = 0 AND rolled_over_to IS NULL
             ORDER BY task_date, sort_order, created_at
             LIMIT 50`,
            [args.plan_id, userId, date]
          );
          const maxRow = await client.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_daily_tasks WHERE plan_id = $1 AND task_date = $2', [args.plan_id, date]);
          let order = Number(maxRow?.m) || 0;
          const created = [];
          for (const oldTask of pending) {
            const exists = await client.queryOne(
              `SELECT id FROM focus_daily_tasks
               WHERE plan_id = $1 AND user_id = $2 AND task_date = $3
                 AND (rolled_from_task_id = $4 OR LOWER(title) = LOWER($5))
               LIMIT 1`,
              [args.plan_id, userId, date, oldTask.id, oldTask.title]
            );
            await client.execute('UPDATE focus_daily_tasks SET rolled_over_to = $1, updated_at = NOW() WHERE id = $2', [date, oldTask.id]);
            if (exists) continue;
            const id = uuidv4();
            order += 1;
            await client.execute(
              `INSERT INTO focus_daily_tasks
               (id, plan_id, goal_id, user_id, task_date, title, notes, priority, source, rolled_from_task_id, sort_order)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
              [id, args.plan_id, oldTask.goal_id || null, userId, date, oldTask.title, oldTask.notes || '', oldTask.priority, oldTask.source || 'manual', oldTask.id, order]
            );
            created.push(await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [id]));
          }
          return created;
        });
        return { success: true, date, moved };
      }

      case 'focus_get_stats': {
        await execute('INSERT INTO focus_stats (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
        return { stats: await queryOne('SELECT * FROM focus_stats WHERE user_id = $1', [userId]) };
      }

      default:
        return { error: `Unknown Focus Mode tool: ${name}` };
    }
  } catch (err) {
    console.error(`[focus-mode-ai-tools] ${name}:`, err.message);
    return { error: err.message };
  }
}

function buildFocusModeSystemPrompt(context, cfg) {
  const extra = String(cfg?.system_prompt_extra_focus ?? '').trim();
  const today = todayIsoVietnam();
  const selectedPlanId = context?.focus_selected_plan_id ? String(context.focus_selected_plan_id).replace(/[\r\n\t]/g, ' ').slice(0, 80) : '';
  const selectedDate = strictIsoDate(context?.focus_selected_date);
  return `You are Focus Mode Agent, a long-term execution coach embedded in MaverNote.

Current date in Vietnam timezone: ${today}
${selectedPlanId ? `Current UI selected plan_id: ${selectedPlanId}\n` : ''}${selectedDate ? `Current UI selected date: ${selectedDate}\n` : ''}

You control the user's personal Focus Mode workspace:
- Plans: long-term or short-term life/business plans with custom name, color, and icon.
- Goals: short-term and long-term goals inside each plan.
- Daily checklist: date-based tasks that help the user execute goals.
- Rollover: unfinished past tasks can be moved into a selected date once.
- Gamification: completing tasks awards XP once per task and updates level/streak.

Core behavior:
- ALWAYS reply in the same language the user used.
- The user_id is fixed server-side; never ask for or invent a user_id.
- Use ISO dates (YYYY-MM-DD). If the user says today/tomorrow/yesterday, resolve relative to Vietnam date above.
- If the user names a plan but does not provide its id, list plans or use overview first, then choose the closest match.
- For new daily task plans, create a small realistic set: usually 3-8 tasks per day. Do not spam 20+ tasks unless explicitly requested.
- Keep tasks concrete, checkable, and doable today. Use priorities high/normal/low.
- Separate durable goals from daily execution: create goals in Column 2, and daily tasks in Column 3.
- Before deleting plans/goals/tasks, ask for confirmation unless the user clearly requested deletion.
- After mutations, briefly confirm what changed and show the next useful action.
- When asked to plan from goals, inspect plan goals first, then create daily tasks linked to goals when possible.
- When asked for progress, use overview/stats and summarize completed vs remaining work.
${extra ? `\nExtra instructions:\n${extra}\n` : ''}`;
}

module.exports = { getFocusModeTools, executeFocusModeTool, buildFocusModeSystemPrompt };
