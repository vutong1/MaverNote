-- Focus Mode Migration
-- Long-term plans, goals, date-based daily tasks, AI task drafts, and gamification stats.

CREATE TABLE IF NOT EXISTS focus_plans (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  color            TEXT NOT NULL DEFAULT '#007aff',
  icon             TEXT NOT NULL DEFAULT 'target',
  planning_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  is_archived      INTEGER NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_focus_plans_user ON focus_plans(user_id, is_archived, sort_order);

CREATE TABLE IF NOT EXISTS focus_goals (
  id           TEXT PRIMARY KEY,
  plan_id      TEXT NOT NULL REFERENCES focus_plans(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  goal_type    TEXT NOT NULL DEFAULT 'short' CHECK(goal_type IN ('short','long')),
  status       TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','archived')),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_focus_goals_plan ON focus_goals(plan_id, goal_type, status, sort_order);
CREATE INDEX IF NOT EXISTS idx_focus_goals_user ON focus_goals(user_id, status);

CREATE TABLE IF NOT EXISTS focus_daily_tasks (
  id                  TEXT PRIMARY KEY,
  plan_id             TEXT NOT NULL REFERENCES focus_plans(id) ON DELETE CASCADE,
  goal_id             TEXT REFERENCES focus_goals(id) ON DELETE SET NULL,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_date           DATE NOT NULL,
  title               TEXT NOT NULL,
  notes               TEXT NOT NULL DEFAULT '',
  priority            TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('high','normal','low')),
  is_completed        INTEGER NOT NULL DEFAULT 0,
  source              TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','ai')),
  rolled_from_task_id TEXT REFERENCES focus_daily_tasks(id) ON DELETE SET NULL,
  rolled_over_to      DATE,
  xp_awarded_at       TIMESTAMPTZ,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_focus_daily_tasks_plan_date ON focus_daily_tasks(plan_id, task_date, sort_order);
CREATE INDEX IF NOT EXISTS idx_focus_daily_tasks_user_date ON focus_daily_tasks(user_id, task_date);
CREATE INDEX IF NOT EXISTS idx_focus_daily_tasks_rollover ON focus_daily_tasks(plan_id, rolled_over_to) WHERE rolled_over_to IS NULL;

CREATE TABLE IF NOT EXISTS focus_stats (
  user_id          TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_xp         INTEGER NOT NULL DEFAULT 0,
  level            INTEGER NOT NULL DEFAULT 1,
  streak_count     INTEGER NOT NULL DEFAULT 0,
  last_active_date DATE,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);
