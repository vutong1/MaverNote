const FOCUS_XP_PER_TASK = 10;
const FOCUS_AI_TASK_LIMIT = 8;
const FOCUS_PRIORITIES = new Set(['high', 'normal', 'low']);
const FOCUS_GOAL_TYPES = new Set(['short', 'long']);
const FOCUS_STATUSES = new Set(['active', 'completed', 'archived']);

function normalizeFocusDate(raw) {
  const s = String(raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const iso = d.toISOString().slice(0, 10);
  return iso === s ? iso : null;
}

function focusLevelForXp(xp) {
  return Math.floor(Math.max(0, Number(xp) || 0) / 100) + 1;
}

function daysBetweenIso(a, b) {
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  return Math.round((db - da) / 86400000);
}

function cleanPlanningAnswers(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    const k = String(key).slice(0, 80);
    out[k] = String(val ?? '').slice(0, 2000);
  }
  return out;
}

function cleanFocusPriority(raw) {
  const p = String(raw || 'normal').toLowerCase();
  return FOCUS_PRIORITIES.has(p) ? p : 'normal';
}

function extractJsonArray(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.tasks)) return parsed.tasks;
  } catch (_) {
    const match = raw.match(/\[[\s\S]*\]/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
  }
  return [];
}

function attachFocusModeRoutes(app, deps) {
  const { db, requireAuth, writeLimiter, aiLimiter, getAiConfig, pickRuntimeConfig, uuidv4 } = deps;

  async function assertFocusPlan(userId, planId) {
    const plan = await db.queryOne('SELECT * FROM focus_plans WHERE id = $1 AND user_id = $2', [planId, userId]);
    if (!plan) {
      const err = new Error('Plan not found');
      err.httpStatus = 404;
      throw err;
    }
    return plan;
  }

  async function ensureFocusStats(client, userId) {
    await client.execute('INSERT INTO focus_stats (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
    return client.queryOne('SELECT * FROM focus_stats WHERE user_id = $1', [userId]);
  }

  async function awardFocusXp(client, userId, activeDate) {
    const current = await ensureFocusStats(client, userId);
    const lastDate = current?.last_active_date ? String(current.last_active_date).slice(0, 10) : '';
    let nextStreak = 1;
    if (lastDate === activeDate) nextStreak = Number(current.streak_count) || 1;
    else if (lastDate && daysBetweenIso(lastDate, activeDate) === 1) nextStreak = (Number(current.streak_count) || 0) + 1;
    const nextXp = (Number(current.total_xp) || 0) + FOCUS_XP_PER_TASK;
    await client.execute(
      `UPDATE focus_stats
       SET total_xp = $1, level = $2, streak_count = $3, last_active_date = $4, updated_at = NOW()
       WHERE user_id = $5`,
      [nextXp, focusLevelForXp(nextXp), nextStreak, activeDate, userId]
    );
  }

  async function loadFocusStats(userId) {
    await db.execute('INSERT INTO focus_stats (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
    return db.queryOne('SELECT * FROM focus_stats WHERE user_id = $1', [userId]);
  }

  app.get('/api/focus-mode/plans', requireAuth, async (req, res) => {
    try {
      const uid = req.user.id;
      const archived = req.query.archived === 'true' ? undefined : 0;
      const rows = archived === undefined
        ? await db.queryAll('SELECT * FROM focus_plans WHERE user_id = $1 ORDER BY sort_order, created_at', [uid])
        : await db.queryAll('SELECT * FROM focus_plans WHERE user_id = $1 AND is_archived = 0 ORDER BY sort_order, created_at', [uid]);
      res.json({ plans: rows });
    } catch (err) {
      console.error('GET /api/focus-mode/plans error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/focus-mode/plans', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      const { name, color = '#007aff', icon = 'target' } = req.body || {};
      if (!name || !String(name).trim()) return res.status(400).json({ error: 'name is required' });
      const maxRow = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_plans WHERE user_id = $1', [uid]);
      const id = uuidv4();
      await db.execute(
        'INSERT INTO focus_plans (id, user_id, name, color, icon, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, uid, String(name).trim().slice(0, 200), String(color).slice(0, 32), String(icon).slice(0, 40), (Number(maxRow?.m) || 0) + 1]
      );
      const row = await db.queryOne('SELECT * FROM focus_plans WHERE id = $1', [id]);
      res.status(201).json(row);
    } catch (err) {
      console.error('POST /api/focus-mode/plans error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/focus-mode/plans/:id', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const { name, color, icon, is_archived, sort_order, planning_answers } = req.body || {};
      const fields = [];
      const vals = [];
      let i = 1;
      if (name !== undefined) { fields.push(`name = $${i++}`); vals.push(String(name).trim().slice(0, 200)); }
      if (color !== undefined) { fields.push(`color = $${i++}`); vals.push(String(color).slice(0, 32)); }
      if (icon !== undefined) { fields.push(`icon = $${i++}`); vals.push(String(icon).slice(0, 40)); }
      if (is_archived !== undefined) { fields.push(`is_archived = $${i++}`); vals.push(is_archived ? 1 : 0); }
      if (sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(sort_order)); }
      if (planning_answers !== undefined) { fields.push(`planning_answers = $${i++}`); vals.push(JSON.stringify(cleanPlanningAnswers(planning_answers))); }
      if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
      fields.push('updated_at = NOW()');
      vals.push(req.params.id);
      await db.execute(`UPDATE focus_plans SET ${fields.join(', ')} WHERE id = $${i}`, vals);
      const row = await db.queryOne('SELECT * FROM focus_plans WHERE id = $1', [req.params.id]);
      res.json(row);
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('PUT /api/focus-mode/plans/:id error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/focus-mode/plans/:id/planning-answers', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const planningAnswers = cleanPlanningAnswers(req.body?.planning_answers);
      await db.execute('UPDATE focus_plans SET planning_answers = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(planningAnswers), req.params.id]);
      const row = await db.queryOne('SELECT * FROM focus_plans WHERE id = $1', [req.params.id]);
      res.json(row);
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('PUT /api/focus-mode/plans/:id/planning-answers error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/focus-mode/plans/:id', requireAuth, writeLimiter, async (req, res) => {
    try {
      await assertFocusPlan(req.user.id, req.params.id);
      await db.execute('DELETE FROM focus_plans WHERE id = $1', [req.params.id]);
      res.json({ success: true });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('DELETE /api/focus-mode/plans/:id error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/focus-mode/plans/:id/goals', requireAuth, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const rows = await db.queryAll(
        'SELECT * FROM focus_goals WHERE plan_id = $1 AND user_id = $2 AND status <> $3 ORDER BY goal_type, sort_order, created_at',
        [req.params.id, uid, 'archived']
      );
      res.json({ goals: rows });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('GET /api/focus-mode/plans/:id/goals error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/focus-mode/plans/:id/goals', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const { title, description = '', goal_type = 'short' } = req.body || {};
      if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
      const type = FOCUS_GOAL_TYPES.has(goal_type) ? goal_type : 'short';
      const maxRow = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_goals WHERE plan_id = $1 AND goal_type = $2', [req.params.id, type]);
      const id = uuidv4();
      await db.execute(
        'INSERT INTO focus_goals (id, plan_id, user_id, title, description, goal_type, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [id, req.params.id, uid, String(title).trim().slice(0, 500), String(description).slice(0, 2000), type, (Number(maxRow?.m) || 0) + 1]
      );
      const row = await db.queryOne('SELECT * FROM focus_goals WHERE id = $1', [id]);
      res.status(201).json(row);
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/focus-mode/plans/:id/goals error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/focus-mode/goals/:goalId', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      const goal = await db.queryOne('SELECT * FROM focus_goals WHERE id = $1 AND user_id = $2', [req.params.goalId, uid]);
      if (!goal) return res.status(404).json({ error: 'Goal not found' });
      const { title, description, goal_type, status, sort_order } = req.body || {};
      const fields = [];
      const vals = [];
      let i = 1;
      if (title !== undefined) { fields.push(`title = $${i++}`); vals.push(String(title).trim().slice(0, 500)); }
      if (description !== undefined) { fields.push(`description = $${i++}`); vals.push(String(description).slice(0, 2000)); }
      if (goal_type !== undefined && FOCUS_GOAL_TYPES.has(goal_type)) { fields.push(`goal_type = $${i++}`); vals.push(goal_type); }
      if (status !== undefined && FOCUS_STATUSES.has(status)) {
        fields.push(`status = $${i++}`); vals.push(status);
        fields.push(`completed_at = $${i++}`); vals.push(status === 'completed' ? new Date().toISOString() : null);
      }
      if (sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(sort_order)); }
      if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
      fields.push('updated_at = NOW()');
      vals.push(req.params.goalId);
      await db.execute(`UPDATE focus_goals SET ${fields.join(', ')} WHERE id = $${i}`, vals);
      const row = await db.queryOne('SELECT * FROM focus_goals WHERE id = $1', [req.params.goalId]);
      res.json(row);
    } catch (err) {
      console.error('PUT /api/focus-mode/goals/:goalId error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/focus-mode/goals/:goalId', requireAuth, writeLimiter, async (req, res) => {
    try {
      const goal = await db.queryOne('SELECT id FROM focus_goals WHERE id = $1 AND user_id = $2', [req.params.goalId, req.user.id]);
      if (!goal) return res.status(404).json({ error: 'Goal not found' });
      await db.execute('DELETE FROM focus_goals WHERE id = $1', [req.params.goalId]);
      res.json({ success: true });
    } catch (err) {
      console.error('DELETE /api/focus-mode/goals/:goalId error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/focus-mode/plans/:id/tasks', requireAuth, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const date = normalizeFocusDate(req.query.date);
      if (!date) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      const rows = await db.queryAll(
        'SELECT * FROM focus_daily_tasks WHERE plan_id = $1 AND user_id = $2 AND task_date = $3 ORDER BY sort_order, created_at',
        [req.params.id, uid, date]
      );
      res.json({ tasks: rows });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('GET /api/focus-mode/plans/:id/tasks error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/focus-mode/plans/:id/tasks', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const { title, notes = '', priority = 'normal', goal_id = null, task_date } = req.body || {};
      const date = normalizeFocusDate(task_date);
      if (!date) return res.status(400).json({ error: 'task_date must be YYYY-MM-DD' });
      if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
      if (goal_id) {
        const goal = await db.queryOne('SELECT id FROM focus_goals WHERE id = $1 AND plan_id = $2 AND user_id = $3', [goal_id, req.params.id, uid]);
        if (!goal) return res.status(400).json({ error: 'goal_id is invalid' });
      }
      const maxRow = await db.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_daily_tasks WHERE plan_id = $1 AND task_date = $2', [req.params.id, date]);
      const id = uuidv4();
      await db.execute(
        `INSERT INTO focus_daily_tasks (id, plan_id, goal_id, user_id, task_date, title, notes, priority, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, req.params.id, goal_id || null, uid, date, String(title).trim().slice(0, 500), String(notes).slice(0, 2000), cleanFocusPriority(priority), (Number(maxRow?.m) || 0) + 1]
      );
      const row = await db.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [id]);
      res.status(201).json(row);
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/focus-mode/plans/:id/tasks error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/focus-mode/plans/:id/tasks/bulk', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const date = normalizeFocusDate(req.body?.task_date);
      const incoming = Array.isArray(req.body?.tasks) ? req.body.tasks.slice(0, FOCUS_AI_TASK_LIMIT) : [];
      if (!date) return res.status(400).json({ error: 'task_date must be YYYY-MM-DD' });
      if (incoming.length === 0) return res.status(400).json({ error: 'tasks array is required' });
      const created = await db.transaction(async (client) => {
        const rows = [];
        const maxRow = await client.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_daily_tasks WHERE plan_id = $1 AND task_date = $2', [req.params.id, date]);
        let order = Number(maxRow?.m) || 0;
        for (const item of incoming) {
          const title = String(item?.title || '').trim().slice(0, 500);
          if (!title) continue;
          const id = uuidv4();
          order += 1;
          await client.execute(
            `INSERT INTO focus_daily_tasks (id, plan_id, user_id, task_date, title, notes, priority, source, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'ai',$8)`,
            [id, req.params.id, uid, date, title, String(item?.notes || '').slice(0, 2000), cleanFocusPriority(item?.priority), order]
          );
          rows.push(await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [id]));
        }
        return rows;
      });
      res.status(201).json({ tasks: created });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/focus-mode/plans/:id/tasks/bulk error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/focus-mode/tasks/:taskId', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      const { title, notes, priority, is_completed, sort_order, goal_id } = req.body || {};
      const updated = await db.transaction(async (client) => {
        const task = await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1 AND user_id = $2 FOR UPDATE', [req.params.taskId, uid]);
        if (!task) throw Object.assign(new Error('Task not found'), { httpStatus: 404 });
        const fields = [];
        const vals = [];
        let i = 1;
        const awardXp = is_completed !== undefined && Boolean(is_completed) && !task.is_completed && !task.xp_awarded_at;
        if (title !== undefined) { fields.push(`title = $${i++}`); vals.push(String(title).trim().slice(0, 500)); }
        if (notes !== undefined) { fields.push(`notes = $${i++}`); vals.push(String(notes).slice(0, 2000)); }
        if (priority !== undefined) { fields.push(`priority = $${i++}`); vals.push(cleanFocusPriority(priority)); }
        if (goal_id !== undefined) {
          if (goal_id) {
            const goal = await client.queryOne('SELECT id FROM focus_goals WHERE id = $1 AND plan_id = $2 AND user_id = $3', [goal_id, task.plan_id, uid]);
            if (!goal) throw Object.assign(new Error('goal_id is invalid'), { httpStatus: 400 });
          }
          fields.push(`goal_id = $${i++}`); vals.push(goal_id || null);
        }
        if (is_completed !== undefined) {
          const completed = Boolean(is_completed);
          fields.push(`is_completed = $${i++}`); vals.push(completed ? 1 : 0);
          fields.push(`completed_at = $${i++}`); vals.push(completed ? new Date().toISOString() : null);
          if (awardXp) {
            fields.push(`xp_awarded_at = $${i++}`); vals.push(new Date().toISOString());
          }
        }
        if (sort_order !== undefined) { fields.push(`sort_order = $${i++}`); vals.push(Number(sort_order)); }
        if (fields.length === 0) throw Object.assign(new Error('No fields to update'), { httpStatus: 400 });
        fields.push('updated_at = NOW()');
        vals.push(req.params.taskId);
        await client.execute(`UPDATE focus_daily_tasks SET ${fields.join(', ')} WHERE id = $${i}`, vals);
        if (awardXp) await awardFocusXp(client, uid, String(task.task_date).slice(0, 10));
        return client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [req.params.taskId]);
      });
      res.json(updated);
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('PUT /api/focus-mode/tasks/:taskId error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/focus-mode/tasks/:taskId', requireAuth, writeLimiter, async (req, res) => {
    try {
      const task = await db.queryOne('SELECT id FROM focus_daily_tasks WHERE id = $1 AND user_id = $2', [req.params.taskId, req.user.id]);
      if (!task) return res.status(404).json({ error: 'Task not found' });
      await db.execute('DELETE FROM focus_daily_tasks WHERE id = $1', [req.params.taskId]);
      res.json({ success: true });
    } catch (err) {
      console.error('DELETE /api/focus-mode/tasks/:taskId error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/focus-mode/plans/:id/rollover', requireAuth, writeLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      await assertFocusPlan(uid, req.params.id);
      const date = normalizeFocusDate(req.body?.date);
      if (!date) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      const moved = await db.transaction(async (client) => {
        const pending = await client.queryAll(
          `SELECT * FROM focus_daily_tasks
           WHERE plan_id = $1 AND user_id = $2 AND task_date < $3 AND is_completed = 0 AND rolled_over_to IS NULL
           ORDER BY task_date, sort_order, created_at
           LIMIT 50`,
          [req.params.id, uid, date]
        );
        const maxRow = await client.queryOne('SELECT COALESCE(MAX(sort_order),0) AS m FROM focus_daily_tasks WHERE plan_id = $1 AND task_date = $2', [req.params.id, date]);
        let order = Number(maxRow?.m) || 0;
        const created = [];
        for (const oldTask of pending) {
          const exists = await client.queryOne(
            `SELECT id FROM focus_daily_tasks
             WHERE plan_id = $1 AND user_id = $2 AND task_date = $3
               AND (rolled_from_task_id = $4 OR LOWER(title) = LOWER($5))
             LIMIT 1`,
            [req.params.id, uid, date, oldTask.id, oldTask.title]
          );
          await client.execute('UPDATE focus_daily_tasks SET rolled_over_to = $1, updated_at = NOW() WHERE id = $2', [date, oldTask.id]);
          if (exists) continue;
          const id = uuidv4();
          order += 1;
          await client.execute(
            `INSERT INTO focus_daily_tasks
             (id, plan_id, goal_id, user_id, task_date, title, notes, priority, source, rolled_from_task_id, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [id, req.params.id, oldTask.goal_id || null, uid, date, oldTask.title, oldTask.notes || '', oldTask.priority, oldTask.source || 'manual', oldTask.id, order]
          );
          created.push(await client.queryOne('SELECT * FROM focus_daily_tasks WHERE id = $1', [id]));
        }
        return created;
      });
      res.json({ moved });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/focus-mode/plans/:id/rollover error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/focus-mode/stats', requireAuth, async (req, res) => {
    try {
      const stats = await loadFocusStats(req.user.id);
      res.json(stats);
    } catch (err) {
      console.error('GET /api/focus-mode/stats error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/focus-mode/plans/:id/ai/daily-tasks', requireAuth, aiLimiter, async (req, res) => {
    try {
      const uid = req.user.id;
      const plan = await assertFocusPlan(uid, req.params.id);
      const date = normalizeFocusDate(req.body?.date);
      if (!date) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      const goals = await db.queryAll(
        'SELECT title, description, goal_type, status FROM focus_goals WHERE plan_id = $1 AND user_id = $2 AND status = $3 ORDER BY goal_type, sort_order, created_at',
        [req.params.id, uid, 'active']
      );
      const existingTasks = await db.queryAll(
        'SELECT title, priority, is_completed FROM focus_daily_tasks WHERE plan_id = $1 AND user_id = $2 AND task_date = $3 ORDER BY sort_order, created_at',
        [req.params.id, uid, date]
      );
      const planningAnswers = plan.planning_answers && typeof plan.planning_answers === 'object' ? plan.planning_answers : {};
      const hasContext = goals.length > 0 || Object.values(planningAnswers).some(v => String(v || '').trim());
      if (!hasContext) return res.status(400).json({ error: 'Add at least one goal or planning answer before using AI Gen.' });
      const cfg = await getAiConfig();
      const apiKey = cfg.openai_api_key || process.env.OPENAI_API_KEY;
      if (!apiKey) return res.status(503).json({ error: 'AI not configured. Set OPENAI_API_KEY.' });
      const rt = pickRuntimeConfig(cfg, { assistant_mode: 'focus' });
      const prompt = [
        'Return only JSON. Create 5 to 8 practical daily tasks for this focus plan.',
        'Each task must have: title, notes, priority. priority must be high, normal, or low.',
        'Tasks should be concrete, doable today, and should not duplicate existing tasks.',
        `Plan: ${plan.name}`,
        `Date: ${date}`,
        `Goals: ${JSON.stringify(goals).slice(0, 8000)}`,
        `Planning answers: ${JSON.stringify(planningAnswers).slice(0, 8000)}`,
        `Existing tasks: ${JSON.stringify(existingTasks).slice(0, 4000)}`,
        'JSON shape: [{"title":"...","notes":"...","priority":"normal"}]'
      ].join('\n');
      const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: rt.model,
          temperature: 0.35,
          messages: [
            { role: 'system', content: 'You are a concise planning assistant. Return valid JSON only.' },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!aiRes.ok) {
        const errText = await aiRes.text().catch(() => '');
        return res.status(502).json({ error: `AI request failed: ${aiRes.status} ${errText.slice(0, 200)}` });
      }
      const data = await aiRes.json();
      const content = data.choices?.[0]?.message?.content || '';
      const seen = new Set(existingTasks.map(t => String(t.title || '').trim().toLowerCase()));
      const drafts = extractJsonArray(content)
        .map(item => ({
          title: String(item?.title || '').trim().slice(0, 160),
          notes: String(item?.notes || '').trim().slice(0, 500),
          priority: cleanFocusPriority(item?.priority),
        }))
        .filter(item => {
          const key = item.title.toLowerCase();
          if (!item.title || seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, FOCUS_AI_TASK_LIMIT);
      res.json({ drafts, model: rt.model });
    } catch (err) {
      if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message });
      console.error('POST /api/focus-mode/plans/:id/ai/daily-tasks error:', err);
      res.status(500).json({ error: err.message || 'Failed to generate daily task drafts' });
    }
  });
}

module.exports = { attachFocusModeRoutes };
