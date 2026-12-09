/**
 * PostgreSQL database layer for MaverNote.
 *
 * Exports:
 *   db.queryOne(sql, params)  - first row or null
 *   db.queryAll(sql, params)  - array of rows
 *   db.execute(sql, params)   - { rowCount }
 *   db.transaction(fn)        - runs fn(client) inside BEGIN/COMMIT
 *   db.pool                   - raw pg.Pool
 *   db.initSchema()           - creates tables, indexes, seeds admin
 */

const { Pool, types } = require('pg');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');

// Return timestamps and dates as ISO strings instead of Date objects
types.setTypeParser(types.builtins.TIMESTAMPTZ, (val) => val);
types.setTypeParser(types.builtins.TIMESTAMP, (val) => val);
types.setTypeParser(types.builtins.DATE, (val) => val);

const pool = new Pool({
  // Without DATABASE_URL, pg reads PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
  connectionString: process.env.DATABASE_URL || undefined,
  // When running under cluster.js each worker gets its own pool.
  // DB_POOL_MAX is the *total* target; we divide by CLUSTER_WORKERS so we
  // don't exceed postgres max_connections (default 100).
  // Override with DB_POOL_MAX_PER_WORKER to set the per-worker ceiling directly.
  max: parseInt(process.env.DB_POOL_MAX_PER_WORKER || '0', 10) ||
    Math.max(5, Math.floor(
      parseInt(process.env.DB_POOL_MAX || '80', 10) /
      Math.max(1, parseInt(process.env.CLUSTER_WORKERS || '0', 10) || require('os').cpus().length)
    )),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
});

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err.message);
});

pool.on('connect', () => {
  // Log pool size on first connect so we can verify the effective max in logs
  const max = pool.options?.max ?? pool.totalCount;
  if (pool.totalCount === 1) console.log(`[db] Pool connected — max=${max} connections per worker`);
});

async function queryOne(sql, params = []) {
  const { rows } = await pool.query(sql, params);
  return rows[0] || null;
}

async function queryAll(sql, params = []) {
  const { rows } = await pool.query(sql, params);
  return rows;
}

async function execute(sql, params = []) {
  const result = await pool.query(sql, params);
  return { rowCount: result.rowCount, rows: result.rows };
}

async function transaction(fn) {
  const client = await pool.connect();
  client.queryOne = async (sql, params = []) => {
    const { rows } = await client.query(sql, params);
    return rows[0] || null;
  };
  client.queryAll = async (sql, params = []) => {
    const { rows } = await client.query(sql, params);
    return rows;
  };
  client.execute = async (sql, params = []) => {
    const result = await client.query(sql, params);
    return { rowCount: result.rowCount, rows: result.rows };
  };
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* suppress rollback error */ }
    throw err;
  } finally {
    client.release();
  }
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'project',
  parent_id TEXT REFERENCES categories(id) ON DELETE CASCADE,
  sort_order INTEGER DEFAULT 0, workspace_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, task_number INTEGER, title TEXT NOT NULL,
  priority TEXT DEFAULT 'Normal' CHECK(priority IN ('Important','Normal','Low')),
  status TEXT DEFAULT 'Todo' CHECK(status IN ('Completed','In process','Stalled','Todo')),
  time_to_do TEXT DEFAULT '', work_for TEXT DEFAULT '', assignees TEXT NOT NULL DEFAULT '',
  notes TEXT DEFAULT '', estimate_deadline TEXT DEFAULT '', end_date TEXT DEFAULT '',
  overdue TEXT DEFAULT 'Normal', documents TEXT DEFAULT '', result TEXT DEFAULT '',
  external_links TEXT DEFAULT '', description TEXT DEFAULT '',
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  sort_order INTEGER DEFAULT 0, custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  start_date TEXT DEFAULT '', start_time TEXT DEFAULT '', end_time TEXT DEFAULT '',
  start_datetime TEXT NOT NULL DEFAULT '', end_datetime TEXT NOT NULL DEFAULT '',
  reminders JSONB NOT NULL DEFAULT '[]'::jsonb, workspace_id TEXT NOT NULL DEFAULT '',
  parent_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  recurrence TEXT NOT NULL DEFAULT '', sprint_id TEXT,
  assigned_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT DEFAULT '',
  parent_id TEXT REFERENCES docs(id) ON DELETE CASCADE,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  sort_order INTEGER DEFAULT 0, workspace_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS task_doc_links (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (task_id, doc_id)
);
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY, category_id TEXT REFERENCES categories(id) ON DELETE CASCADE,
  doc_id TEXT REFERENCES docs(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'project', mode TEXT NOT NULL DEFAULT 'view',
  is_public INTEGER NOT NULL DEFAULT 1, workspace_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS reminder_delivery_log (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL, reminder_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL, fired_at_ms BIGINT NOT NULL,
  UNIQUE(task_id, reminder_id, dedupe_key)
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user')),
  approved INTEGER NOT NULL DEFAULT 0, storage_used_bytes BIGINT NOT NULL DEFAULT 0,
  storage_limit_bytes BIGINT NOT NULL DEFAULT 1073741824,
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh', email_notify TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0,
  totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0,
  last_login_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#007aff', icon TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
  joined_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (workspace_id, user_id)
);
CREATE TABLE IF NOT EXISTS workspace_invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email_normalized TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS category_members (
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member','viewer')),
  joined_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (category_id, user_id)
);
CREATE TABLE IF NOT EXISTS task_comments (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
  parent_comment_id TEXT REFERENCES task_comments(id) ON DELETE CASCADE,
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb, workspace_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS doc_comments (
  id TEXT PRIMARY KEY, doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
  parent_comment_id TEXT REFERENCES doc_comments(id) ON DELETE CASCADE,
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb, workspace_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS doc_members (
  doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK(role IN ('editor','viewer')),
  joined_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (doc_id, user_id)
);
CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#007aff',
  workspace_id TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workspace_id, name)
);
CREATE TABLE IF NOT EXISTS task_tags (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT '', PRIMARY KEY (task_id, tag_id)
);
CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
  duration_minutes INTEGER, note TEXT NOT NULL DEFAULT '',
  workspace_id TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL DEFAULT '', user_id TEXT NOT NULL DEFAULT '',
  user_name TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT '',
  entity_type TEXT NOT NULL DEFAULT '', entity_id TEXT NOT NULL DEFAULT '',
  entity_title TEXT NOT NULL DEFAULT '', meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS task_dependencies (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'blocks' CHECK(type IN ('blocks','relates_to')),
  workspace_id TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(task_id, depends_on_id, type)
);
CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  config JSONB NOT NULL DEFAULT '{}'::jsonb, is_shared INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS sprints (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', start_date TEXT, end_date TEXT,
  status TEXT NOT NULL DEFAULT 'planning',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'mention',
  title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  entity_type TEXT, entity_id TEXT, read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD',
  interval TEXT NOT NULL DEFAULT 'month' CHECK(interval IN ('month','year')),
  workspace_limit INTEGER NOT NULL DEFAULT 1, storage_limit_bytes BIGINT NOT NULL DEFAULT 1073741824,
  features JSONB NOT NULL DEFAULT '[]'::jsonb, active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES billing_plans(id), status TEXT NOT NULL DEFAULT 'inactive',
  current_period_start TIMESTAMPTZ, current_period_end TIMESTAMPTZ,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workspace_id)
);
CREATE TABLE IF NOT EXISTS billing_payments (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  subscription_id TEXT REFERENCES billing_subscriptions(id) ON DELETE SET NULL,
  user_id TEXT NOT NULL DEFAULT '', plan_id TEXT NOT NULL REFERENCES billing_plans(id),
  amount_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'pending', merchant_reference TEXT NOT NULL UNIQUE,
  windcave_session_id TEXT, windcave_session_url TEXT, windcave_hpp_url TEXT,
  windcave_transaction_id TEXT, raw_response JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS doc_yjs_state (
  doc_id TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE,
  state BYTEA NOT NULL DEFAULT ''::bytea, updated_at TIMESTAMPTZ DEFAULT NOW()
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='fts_vector') THEN
    ALTER TABLE tasks ADD COLUMN fts_vector TSVECTOR;
  END IF;
  -- Computed deadline_date column: eliminates to_date() at query time on billions of rows
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='deadline_date') THEN
    ALTER TABLE tasks ADD COLUMN deadline_date DATE;
  END IF;
  -- Unified datetime columns (migration for DBs created before commit 1b3862a)
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='start_date') THEN
    ALTER TABLE tasks ADD COLUMN start_date TEXT DEFAULT '';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='start_time') THEN
    ALTER TABLE tasks ADD COLUMN start_time TEXT DEFAULT '';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='end_time') THEN
    ALTER TABLE tasks ADD COLUMN end_time TEXT DEFAULT '';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='start_datetime') THEN
    ALTER TABLE tasks ADD COLUMN start_datetime TEXT NOT NULL DEFAULT '';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='end_datetime') THEN
    ALTER TABLE tasks ADD COLUMN end_datetime TEXT NOT NULL DEFAULT '';
  END IF;
END $$;
-- Backfill unified datetime from legacy date+time for rows still missing it.
-- Idempotent: only touches rows where the unified value is still the default ''.
UPDATE tasks SET start_datetime = CASE
  WHEN start_date IS NOT NULL AND start_date <> '' AND start_time IS NOT NULL AND start_time <> '' THEN start_date || ' ' || start_time
  WHEN start_date IS NOT NULL AND start_date <> '' THEN start_date || ' 00:00'
  ELSE ''
END
WHERE start_datetime = '' AND start_date IS NOT NULL AND start_date <> '';
UPDATE tasks SET end_datetime = CASE
  WHEN end_date IS NOT NULL AND end_date <> '' AND end_time IS NOT NULL AND end_time <> '' THEN end_date || ' ' || end_time
  WHEN end_date IS NOT NULL AND end_date <> '' THEN end_date || ' 00:00'
  WHEN start_date IS NOT NULL AND start_date <> '' AND end_time IS NOT NULL AND end_time <> '' THEN start_date || ' ' || end_time
  ELSE ''
END
WHERE end_datetime = '' AND ((end_date IS NOT NULL AND end_date <> '') OR (end_time IS NOT NULL AND end_time <> ''));
CREATE OR REPLACE FUNCTION tasks_fts_update() RETURNS trigger AS $$
BEGIN
  -- Only rebuild tsvector when text columns actually change (skip sort_order-only updates etc.)
  IF TG_OP = 'INSERT' OR
     OLD.title IS DISTINCT FROM NEW.title OR
     OLD.notes IS DISTINCT FROM NEW.notes OR
     OLD.description IS DISTINCT FROM NEW.description OR
     OLD.work_for IS DISTINCT FROM NEW.work_for OR
     OLD.assignees IS DISTINCT FROM NEW.assignees THEN
    NEW.fts_vector := to_tsvector('english',
      COALESCE(NEW.title,'') || ' ' || COALESCE(NEW.notes,'') || ' ' ||
      COALESCE(NEW.description,'') || ' ' || COALESCE(NEW.work_for,'') || ' ' ||
      COALESCE(NEW.assignees,''));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS tasks_fts_trigger ON tasks;
CREATE TRIGGER tasks_fts_trigger BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION tasks_fts_update();

-- Keep deadline_date column in sync with estimate_deadline text
CREATE OR REPLACE FUNCTION tasks_deadline_date_sync() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.estimate_deadline IS DISTINCT FROM NEW.estimate_deadline THEN
    IF NEW.estimate_deadline IS NOT NULL AND NEW.estimate_deadline != '' THEN
      BEGIN
        NEW.deadline_date := to_date(NEW.estimate_deadline, 'DD/MM/YYYY');
      EXCEPTION WHEN OTHERS THEN
        NEW.deadline_date := NULL;
      END;
    ELSE
      NEW.deadline_date := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS tasks_deadline_date_trigger ON tasks;
CREATE TRIGGER tasks_deadline_date_trigger BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION tasks_deadline_date_sync();

-- Assignees junction table: eliminates LATERAL unnest on comma-separated strings
CREATE TABLE IF NOT EXISTS task_assignees (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  assignee_name TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (task_id, assignee_name)
);
CREATE INDEX IF NOT EXISTS idx_task_assignees_ws ON task_assignees(workspace_id, assignee_name);
CREATE INDEX IF NOT EXISTS idx_task_assignees_name ON task_assignees(assignee_name);

-- Keep task_assignees in sync with tasks.assignees text column
CREATE OR REPLACE FUNCTION tasks_assignees_sync() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.assignees IS DISTINCT FROM NEW.assignees THEN
    DELETE FROM task_assignees WHERE task_id = NEW.id;
    IF NEW.assignees IS NOT NULL AND NEW.assignees != '' THEN
      INSERT INTO task_assignees (task_id, assignee_name, workspace_id)
        SELECT NEW.id, TRIM(token), NEW.workspace_id
        FROM unnest(string_to_array(NEW.assignees, ',')) AS token
        WHERE TRIM(token) != ''
        ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS tasks_assignees_trigger ON tasks;
CREATE TRIGGER tasks_assignees_trigger AFTER INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION tasks_assignees_sync();

-- ── Project Sync: link projects across workspaces so tasks mirror both ways ──
CREATE TABLE IF NOT EXISTS project_syncs (
  id TEXT PRIMARY KEY,
  left_category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  right_category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  left_workspace_id TEXT NOT NULL,
  right_workspace_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ,
  CHECK (left_category_id <> right_category_id)
);
CREATE TABLE IF NOT EXISTS task_sync_pairs (
  sync_id TEXT NOT NULL REFERENCES project_syncs(id) ON DELETE CASCADE,
  left_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  right_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (sync_id, left_task_id, right_task_id),
  CHECK (left_task_id <> right_task_id)
);
-- Comment pairs: needed to resolve parent_comment_id when mirroring threaded replies.
CREATE TABLE IF NOT EXISTS comment_sync_pairs (
  sync_id TEXT NOT NULL REFERENCES project_syncs(id) ON DELETE CASCADE,
  left_comment_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
  right_comment_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (sync_id, left_comment_id, right_comment_id),
  CHECK (left_comment_id <> right_comment_id)
);
-- Per-user Telegram bot connectors (BotFather tokens stored encrypted).
-- Each row is isolated to its user_id; the polling worker never leaks updates
-- across users because every lookup is scoped to the connector's user_id.
CREATE TABLE IF NOT EXISTS telegram_connectors (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  bot_id BIGINT,
  bot_username TEXT NOT NULL DEFAULT '',
  bot_name TEXT NOT NULL DEFAULT '',
  bot_token_enc TEXT NOT NULL,
  linked_chat_id BIGINT,
  linked_chat_name TEXT NOT NULL DEFAULT '',
  pair_code TEXT NOT NULL DEFAULT '',
  default_workspace_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_update_id BIGINT NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
`;

const INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_tasks_category_id ON tasks(category_id);
CREATE INDEX IF NOT EXISTS idx_tasks_work_for ON tasks(work_for);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_sort_order ON tasks(sort_order);
CREATE INDEX IF NOT EXISTS idx_tasks_start_date ON tasks(start_date);
CREATE INDEX IF NOT EXISTS idx_tasks_category_sort ON tasks(category_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_tasks_fts ON tasks USING GIN(fts_vector);
-- Supports "assigned_user_ids @> to_jsonb(<user>)" containment lookups
-- (admin user-activity view, per-user task queries). jsonb_path_ops is smaller
-- and faster than the default opclass for @> , which is all we use here.
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_gin ON tasks USING GIN(assigned_user_ids jsonb_path_ops);
CREATE INDEX IF NOT EXISTS idx_tasks_created_by ON tasks(created_by) WHERE created_by <> '';
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_parent_sort ON categories(parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_categories_workspace ON categories(workspace_id);
CREATE INDEX IF NOT EXISTS idx_docs_category_id ON docs(category_id);
CREATE INDEX IF NOT EXISTS idx_docs_parent_id ON docs(parent_id);
CREATE INDEX IF NOT EXISTS idx_docs_workspace ON docs(workspace_id);
CREATE INDEX IF NOT EXISTS idx_task_doc_links_task ON task_doc_links(task_id);
CREATE INDEX IF NOT EXISTS idx_task_doc_links_doc ON task_doc_links(doc_id);
CREATE INDEX IF NOT EXISTS idx_task_doc_links_ws ON task_doc_links(workspace_id);
CREATE INDEX IF NOT EXISTS idx_shares_category ON shares(category_id);
CREATE INDEX IF NOT EXISTS idx_shares_doc ON shares(doc_id);
CREATE INDEX IF NOT EXISTS idx_shares_workspace ON shares(workspace_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_ws ON workspace_members(workspace_id);
CREATE INDEX IF NOT EXISTS idx_workspace_invites_pending ON workspace_invites(email_normalized) WHERE accepted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_category_members_cat ON category_members(category_id);
CREATE INDEX IF NOT EXISTS idx_category_members_user ON category_members(user_id);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id);
CREATE INDEX IF NOT EXISTS idx_task_comments_ws ON task_comments(workspace_id);
CREATE INDEX IF NOT EXISTS idx_tc_parent ON task_comments(parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_doc_comments_doc ON doc_comments(doc_id);
CREATE INDEX IF NOT EXISTS idx_doc_comments_ws ON doc_comments(workspace_id);
CREATE INDEX IF NOT EXISTS idx_doc_members_doc ON doc_members(doc_id);
CREATE INDEX IF NOT EXISTS idx_doc_members_user ON doc_members(user_id);
CREATE INDEX IF NOT EXISTS idx_tags_workspace ON tags(workspace_id);
CREATE INDEX IF NOT EXISTS idx_task_tags_task ON task_tags(task_id);
CREATE INDEX IF NOT EXISTS idx_task_tags_tag ON task_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_time_entries_task ON time_entries(task_id);
CREATE INDEX IF NOT EXISTS idx_time_entries_user ON time_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_time_entries_ws ON time_entries(workspace_id);
CREATE INDEX IF NOT EXISTS idx_activity_ws ON activity_log(workspace_id);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity_log(entity_id);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_log(user_id);
CREATE INDEX IF NOT EXISTS idx_prt_token ON password_reset_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_prt_user ON password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_task_deps_task ON task_dependencies(task_id);
CREATE INDEX IF NOT EXISTS idx_task_deps_dep ON task_dependencies(depends_on_id);
CREATE INDEX IF NOT EXISTS idx_task_deps_ws ON task_dependencies(workspace_id);
CREATE INDEX IF NOT EXISTS idx_saved_views_ws ON saved_views(workspace_id);
CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views(user_id);
CREATE INDEX IF NOT EXISTS idx_sprints_ws ON sprints(workspace_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_notifications_ws ON notifications(workspace_id);
CREATE INDEX IF NOT EXISTS idx_evt_token ON email_verification_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_evt_user ON email_verification_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_workspace ON billing_subscriptions(workspace_id);
CREATE INDEX IF NOT EXISTS idx_billing_payments_workspace ON billing_payments(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_payments_session ON billing_payments(windcave_session_id);
CREATE INDEX IF NOT EXISTS idx_rdl_fired_at ON reminder_delivery_log(fired_at_ms);
CREATE INDEX IF NOT EXISTS idx_prt_expires ON password_reset_tokens(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_workspace_number ON tasks(workspace_id, task_number) WHERE task_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_open_reminders ON tasks(status)
  WHERE status != 'Completed' AND reminders IS NOT NULL AND reminders != '[]'::jsonb;

-- Composite indexes critical for 10M+ scale
CREATE INDEX IF NOT EXISTS idx_tasks_ws_status ON tasks(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_category ON tasks(workspace_id, category_id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_work_for ON tasks(workspace_id, work_for);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_tasknum ON tasks(workspace_id, task_number);
-- High-frequency sort / filter combos
CREATE INDEX IF NOT EXISTS idx_tasks_ws_sort ON tasks(workspace_id, sort_order, task_number);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_updated ON tasks(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_start ON tasks(workspace_id, start_date);
CREATE INDEX IF NOT EXISTS idx_activity_ws_created ON activity_log(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_docs_ws_updated ON docs(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_time_entries_ws_start ON time_entries(workspace_id, start_time DESC);
CREATE INDEX IF NOT EXISTS idx_task_comments_task_created ON task_comments(task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_sortorder ON tasks(workspace_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_created ON tasks(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_updated ON tasks(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_sprint ON tasks(sprint_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_priority ON tasks(workspace_id, priority);

-- deadline_date indexes: eliminates to_date() at query time on 1B+ rows
CREATE INDEX IF NOT EXISTS idx_tasks_ws_deadline ON tasks(workspace_id, deadline_date) WHERE deadline_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_ws_overdue ON tasks(workspace_id, deadline_date) WHERE status != 'Completed' AND deadline_date IS NOT NULL;

-- Missing indexes found via query audit
-- workspaces slug lookup: GET /api/workspaces/slug/:slug
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspaces_slug ON workspaces(slug) WHERE slug IS NOT NULL;
-- workspace_invites: check duplicate invite by (workspace + email + pending)
CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws_email ON workspace_invites(workspace_id, email_normalized) WHERE accepted_at IS NULL;
-- sprints list ordered by created_at DESC
CREATE INDEX IF NOT EXISTS idx_sprints_ws_created ON sprints(workspace_id, created_at DESC);
-- doc_comments list ordered by created_at ASC
CREATE INDEX IF NOT EXISTS idx_doc_comments_doc_created ON doc_comments(doc_id, created_at ASC);

-- Project sync lookup: find active syncs from either side + find paired tasks fast
CREATE INDEX IF NOT EXISTS idx_project_syncs_left ON project_syncs(left_category_id) WHERE active = 1;
CREATE INDEX IF NOT EXISTS idx_project_syncs_right ON project_syncs(right_category_id) WHERE active = 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_syncs_unique_pair
  ON project_syncs(LEAST(left_category_id, right_category_id), GREATEST(left_category_id, right_category_id))
  WHERE active = 1;
CREATE INDEX IF NOT EXISTS idx_task_sync_pairs_left ON task_sync_pairs(left_task_id);
CREATE INDEX IF NOT EXISTS idx_task_sync_pairs_right ON task_sync_pairs(right_task_id);
CREATE INDEX IF NOT EXISTS idx_comment_sync_pairs_left ON comment_sync_pairs(left_comment_id);
CREATE INDEX IF NOT EXISTS idx_comment_sync_pairs_right ON comment_sync_pairs(right_comment_id);
CREATE INDEX IF NOT EXISTS idx_comment_sync_pairs_sync ON comment_sync_pairs(sync_id);

-- ── User Settings (personal data per user, cross-device) ────────────────────
CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  life_calendar_birth_year INTEGER NOT NULL DEFAULT 1990,
  life_calendar_birth_month INTEGER NOT NULL DEFAULT 0,
  life_calendar_birth_day INTEGER NOT NULL DEFAULT 1,
  life_calendar_expectancy INTEGER NOT NULL DEFAULT 90,
  life_calendar_colors JSONB NOT NULL DEFAULT '{}'::jsonb,
  time_visual_segments JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Workspace Settings (config per workspace) ──────────────────────────────
CREATE TABLE IF NOT EXISTS workspace_settings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workspace_id, key)
);

-- ── Manifest: Bucket List ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS manifest_bucket_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'adventure',
  priority TEXT NOT NULL DEFAULT 'medium',
  completed INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  target_date TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '🌟',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Manifest: Life Goals ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS manifest_life_goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'personal',
  status TEXT NOT NULL DEFAULT 'not_started',
  priority TEXT NOT NULL DEFAULT 'medium',
  progress INTEGER NOT NULL DEFAULT 0,
  milestones JSONB NOT NULL DEFAULT '[]'::jsonb,
  target_date TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '🎯',
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Manifest: Affirmations ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS manifest_affirmations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Jars ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_jars (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🏺',
  percentage NUMERIC(5,2) NOT NULL DEFAULT 10,
  color TEXT NOT NULL DEFAULT '#007aff',
  description TEXT NOT NULL DEFAULT '',
  balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Transactions ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jar_id TEXT REFERENCES finance_jars(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'expense' CHECK(type IN ('income','expense')),
  amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  category TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Monthly Income setting ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  monthly_income NUMERIC(15,2) NOT NULL DEFAULT 0,
  display_currency TEXT NOT NULL DEFAULT 'USD',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Debts ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_debts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  creditor TEXT NOT NULL DEFAULT '',
  total_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  remaining_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  interest_rate NUMERIC(6,3) NOT NULL DEFAULT 0,
  minimum_payment NUMERIC(15,2) NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'loan',
  emoji TEXT NOT NULL DEFAULT '💳',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paid_off')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Assets ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'cash',
  current_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  purchase_value NUMERIC(15,2),
  purchase_date TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '💵',
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Goals ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  current_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  target_date TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '🎯',
  color TEXT NOT NULL DEFAULT '#ff9500',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','paused')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Finance: Money Flow Events ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance_money_flow (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'expense' CHECK(type IN ('income','expense')),
  name TEXT NOT NULL,
  amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  expected_date TEXT NOT NULL,
  recurrence TEXT NOT NULL DEFAULT 'once' CHECK(recurrence IN ('once','daily','weekly','monthly','yearly')),
  source TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  jar_id TEXT REFERENCES finance_jars(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  is_confirmed INTEGER NOT NULL DEFAULT 0,
  is_completed INTEGER NOT NULL DEFAULT 0,
  emoji TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#007aff',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_finance_money_flow_user ON finance_money_flow(user_id, expected_date ASC);

-- ── Time Visual: per-user per-day 8-8-8 schedule (tasks must belong to workspace) ──
CREATE TABLE IF NOT EXISTS time_visual_schedules (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  schedule_date TEXT NOT NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id, schedule_date)
);
CREATE INDEX IF NOT EXISTS idx_time_visual_ws_user ON time_visual_schedules(workspace_id, user_id);

-- BRIN indexes for time-range scans on billion-row tables (very small, very fast)
CREATE INDEX IF NOT EXISTS idx_tasks_created_brin ON tasks USING BRIN(created_at) WITH (pages_per_range = 32);
CREATE INDEX IF NOT EXISTS idx_tasks_updated_brin ON tasks USING BRIN(updated_at) WITH (pages_per_range = 32);

CREATE INDEX IF NOT EXISTS idx_workspace_settings_ws ON workspace_settings(workspace_id, key);
CREATE INDEX IF NOT EXISTS idx_manifest_bucket_user ON manifest_bucket_items(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manifest_goals_user ON manifest_life_goals(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manifest_affirmations_user ON manifest_affirmations(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_jars_user ON finance_jars(user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_finance_tx_user ON finance_transactions(user_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_finance_tx_jar ON finance_transactions(jar_id);
CREATE INDEX IF NOT EXISTS idx_finance_debts_user ON finance_debts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_assets_user ON finance_assets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_goals_user ON finance_goals(user_id, created_at DESC);

-- ── Relationships: Smart Contact Book ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS relationships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  relationship_type TEXT NOT NULL DEFAULT 'friend'
    CHECK(relationship_type IN ('family','spouse','parent','child','sibling','relative','colleague','friend','close_friend','partner','mentor','mentee','client','acquaintance','other')),
  age INTEGER,
  birthday TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '',
  years_known INTEGER NOT NULL DEFAULT 0,
  how_we_met TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  how_they_helped TEXT NOT NULL DEFAULT '',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  social_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  karma_score INTEGER NOT NULL DEFAULT 100,
  trust_level TEXT NOT NULL DEFAULT 'neutral'
    CHECK(trust_level IN ('high','medium','neutral','low','blocked')),
  importance TEXT NOT NULL DEFAULT 'medium'
    CHECK(importance IN ('critical','high','medium','low')),
  last_contact_at TIMESTAMPTZ,
  is_archived INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  birthday_reminder_days INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS relationship_interactions (
  id TEXT PRIMARY KEY,
  relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  interaction_type TEXT NOT NULL DEFAULT 'note'
    CHECK(interaction_type IN ('positive','negative','neutral','note','milestone','gift','favor_given','favor_received','conflict','resolved')),
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  karma_delta INTEGER NOT NULL DEFAULT 0,
  interaction_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_relationships_user ON relationships(user_id, is_archived, sort_order);
CREATE INDEX IF NOT EXISTS idx_relationships_user_type ON relationships(user_id, relationship_type);
CREATE INDEX IF NOT EXISTS idx_relationships_karma ON relationships(user_id, karma_score DESC);
-- "Overdue contacts" query: user_id, is_archived, importance, last_contact_at
CREATE INDEX IF NOT EXISTS idx_relationships_contact ON relationships(user_id, is_archived, last_contact_at ASC NULLS FIRST) WHERE is_archived = 0;
CREATE INDEX IF NOT EXISTS idx_rel_interactions_rel ON relationship_interactions(relationship_id, interaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_rel_interactions_user ON relationship_interactions(user_id, interaction_date DESC);

-- ── Notes (Notion-like pages) ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'Untitled',
  content TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  parent_id TEXT REFERENCES notes(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notes_workspace ON notes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_notes_parent ON notes(parent_id);
CREATE INDEX IF NOT EXISTS idx_notes_workspace_parent ON notes(workspace_id, parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_notes_created_by ON notes(created_by);

-- ── Note Comments ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS note_comments (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  parent_comment_id TEXT REFERENCES note_comments(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '',
  user_name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  is_edited INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_note_comments_note ON note_comments(note_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_note_comments_parent ON note_comments(parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_note_comments_user ON note_comments(user_id);

-- ── Note Shares ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS note_shares (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT '',
  token TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1,
  can_edit INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_note_shares_token ON note_shares(token);
CREATE UNIQUE INDEX IF NOT EXISTS idx_note_shares_note ON note_shares(note_id);
CREATE INDEX IF NOT EXISTS idx_note_shares_workspace ON note_shares(workspace_id);
-- ── Telegram connectors (per-user BotFather bots used to remote-control MaverNote) ──
CREATE INDEX IF NOT EXISTS idx_telegram_connectors_user ON telegram_connectors(user_id);
CREATE INDEX IF NOT EXISTS idx_telegram_connectors_active ON telegram_connectors(is_active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_connectors_bot_id ON telegram_connectors(bot_id);

-- ── AI Agents (custom agents on the workspace Org Chart) ──────────────────────
-- Core agents (ceo/tasks/money/relationship) stay hardcoded in code; this table
-- persists only user-created agents. parent_id points to either a core agent id
-- ('ceo', 'tasks', 'money', 'relationship') or to another row's id.
CREATE TABLE IF NOT EXISTS ai_agents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  parent_id TEXT NOT NULL DEFAULT 'ceo',
  name TEXT NOT NULL DEFAULT 'New Agent',
  role TEXT NOT NULL DEFAULT 'Specialist',
  description TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL DEFAULT '',
  gradient TEXT NOT NULL DEFAULT 'linear-gradient(135deg, #8b5cf6, #d946ef)',
  tools_allowed JSONB NOT NULL DEFAULT '[]'::jsonb,
  position_x REAL,
  position_y REAL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_agents_workspace ON ai_agents(workspace_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_ai_agents_parent ON ai_agents(workspace_id, parent_id);
`;

async function initSchema() {
  let retries = 15;
  while (retries > 0) {
    try { await pool.query('SELECT 1'); break; }
    catch (err) {
      retries--;
      if (retries === 0) throw err;
      console.log('[db] Waiting for PostgreSQL... (' + retries + ' retries left)');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  console.log('[db] Connected to PostgreSQL');

  // ── Run schema DDL as individual resilient statements ──
  // Split on statement boundaries so one failure can't block the rest.
  // We split on ';\n' but keep $$ blocks intact by processing line-by-line.
  const runSqlBatch = async (label, sql) => {
    // Split into individual statements (naive split on ;\n, works for our DDL style)
    const stmts = [];
    let buf = '';
    let dollarDepth = 0;
    for (const line of sql.split('\n')) {
      const trimmed = line.trim();
      // Track $$ quoting depth
      const ddMatches = (trimmed.match(/\$\$/g) || []).length;
      dollarDepth += ddMatches;
      buf += line + '\n';
      // Only split when outside $$ blocks and line ends a statement
      if (dollarDepth % 2 === 0 && trimmed.endsWith(';')) {
        const s = buf.trim();
        if (s && s !== ';') stmts.push(s);
        buf = '';
      }
    }
    if (buf.trim() && buf.trim() !== ';') stmts.push(buf.trim());

    let ok = 0, failed = 0;
    for (const stmt of stmts) {
      if (!stmt || !stmt.trim()) continue;
      try {
        await pool.query(stmt);
        ok++;
      } catch (err) {
        // Log but never throw — DDL failures are non-fatal for already-existing objects
        console.warn(`[db] ${label} stmt skipped (non-fatal): ${err.message.split('\n')[0]}`);
        failed++;
      }
    }
    console.log(`[db] ${label}: ${ok} ok, ${failed} skipped`);
  };

  await runSqlBatch('SCHEMA_SQL', SCHEMA_SQL);
  await runSqlBatch('INDEXES_SQL', INDEXES_SQL);
  // Existing deployments may predate users.timezone / users.email_notify — add if missing
  try {
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notify TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
    `);
  } catch (err) {
    console.error('[db] users timezone/email_notify/token_version migration:', err.message);
  }
  // tasks.created_by — used as the notification fallback when a task has no assignee
  try {
    await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS created_by TEXT NOT NULL DEFAULT '';`);
  } catch (err) {
    console.error('[db] tasks created_by migration:', err.message);
  }
  // Canonicalize legacy task date strings to zero-padded DD/MM/YYYY. The
  // notification scheduler matches deadline dates by exact string equality, so
  // an unpadded "5/7/2026" or ISO "2026-07-05" makes a task permanently
  // invisible to deadline emails. Write paths normalize new data; this heals
  // rows that predate that. Runs before backfillSteps so the deadline_date
  // backfill below sees the canonical values in the same boot.
  try {
    const { normalizeDmyDate } = require('./task-parse');
    for (const col of ['estimate_deadline', 'end_date', 'start_date']) {
      const res = await pool.query(
        `SELECT id, ${col} AS val FROM tasks WHERE ${col} IS NOT NULL AND ${col} != '' AND ${col} !~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' LIMIT 50000`
      );
      let fixed = 0;
      for (const row of res.rows) {
        const norm = normalizeDmyDate(row.val);
        if (norm && norm !== row.val) {
          await pool.query(`UPDATE tasks SET ${col} = $1 WHERE id = $2`, [norm, row.id]);
          fixed++;
        }
      }
      if (fixed > 0) console.log(`[db] Canonicalized ${fixed} tasks.${col} date strings to DD/MM/YYYY`);
    }
  } catch (err) {
    console.error('[db] task date canonicalization (non-fatal):', err.message);
  }
  // Backfill migrations — non-fatal, idempotent; each step runs independently
  const backfillSteps = [
    { name: 'shares scope project', sql: "UPDATE shares SET scope = 'project' WHERE scope = 'table'" },
    { name: 'shares scope document', sql: "UPDATE shares SET scope = 'document' WHERE doc_id IS NOT NULL AND (scope IS NULL OR scope = '' OR scope IN ('project','table'))" },
    { name: 'tasks fts_vector backfill', sql: "UPDATE tasks SET fts_vector = to_tsvector('english', COALESCE(title,'') || ' ' || COALESCE(notes,'') || ' ' || COALESCE(description,'') || ' ' || COALESCE(work_for,'') || ' ' || COALESCE(assignees,'')) WHERE fts_vector IS NULL" },
    { name: 'tasks deadline_date backfill', sql: `UPDATE tasks SET deadline_date = to_date(estimate_deadline, 'DD/MM/YYYY') WHERE deadline_date IS NULL AND estimate_deadline IS NOT NULL AND estimate_deadline != '' AND estimate_deadline ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'` },
    { name: 'task_assignees backfill', sql: `INSERT INTO task_assignees (task_id, assignee_name, workspace_id) SELECT t.id, TRIM(token), t.workspace_id FROM tasks t, unnest(string_to_array(t.assignees, ',')) AS token WHERE t.assignees IS NOT NULL AND t.assignees != '' AND TRIM(token) != '' ON CONFLICT DO NOTHING` },
    { name: 'ai documents category create', sql: `INSERT INTO categories (id, name, type, parent_id, sort_order, workspace_id)
      SELECT 'ai-documents-' || md5(d.workspace_id), 'AI Documents', 'document', NULL,
             COALESCE((SELECT MAX(c.sort_order) FROM categories c WHERE c.workspace_id = d.workspace_id AND c.parent_id IS NULL), 0) + 1,
             d.workspace_id
      FROM (SELECT DISTINCT workspace_id FROM docs WHERE category_id IS NULL AND workspace_id IS NOT NULL AND workspace_id != '') d
      WHERE NOT EXISTS (
        SELECT 1 FROM categories c
        WHERE c.workspace_id = d.workspace_id AND c.type = 'document' AND c.name = 'AI Documents' AND c.parent_id IS NULL
      )` },
    { name: 'orphan docs category backfill', sql: `UPDATE docs d SET category_id = c.id, updated_at = NOW()
      FROM categories c
      WHERE d.category_id IS NULL
        AND d.workspace_id = c.workspace_id
        AND c.type = 'document'
        AND c.name = 'AI Documents'
        AND c.parent_id IS NULL` },
  ];
  for (const step of backfillSteps) {
    try {
      await pool.query(step.sql);
    } catch (err) {
      console.error(`[db] Backfill step "${step.name}" failed (non-fatal):`, err.message);
    }
  }
  // Manifest & Finance tables migration for existing deployments
  try {
    await pool.query(`
      ALTER TABLE manifest_bucket_items ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE manifest_life_goals ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE finance_jars ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE finance_debts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE finance_assets ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE finance_goals ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS time_visual_segments JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS display_currency TEXT NOT NULL DEFAULT 'USD';
    `);
  } catch (err) {
    console.error('[db] manifest/finance migration (non-fatal):', err.message);
  }
  // Notes migration — add type column for sections support
  try {
    await pool.query(`
      ALTER TABLE notes ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'page';
    `);
  } catch (err) {
    console.error('[db] notes type column migration (non-fatal):', err.message);
  }
  // Relationships migration for existing deployments
  try {
    await pool.query(`
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS avatar TEXT NOT NULL DEFAULT '';
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS birthday TEXT NOT NULL DEFAULT '';
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS social_links JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE relationships ADD COLUMN IF NOT EXISTS birthday_reminder_days INTEGER NOT NULL DEFAULT 0;
    `);
  } catch (err) {
    console.error('[db] relationships migration (non-fatal):', err.message);
  }
  try {
    await pool.query(`
      CREATE OR REPLACE FUNCTION finance_tx_jar_must_match_user() RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.jar_id IS NULL THEN RETURN NEW; END IF;
        IF NOT EXISTS (SELECT 1 FROM finance_jars j WHERE j.id = NEW.jar_id AND j.user_id = NEW.user_id) THEN
          RAISE EXCEPTION 'finance_transactions.jar_id must belong to the same user as finance_transactions.user_id';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS tr_finance_tx_jar_user ON finance_transactions;
      CREATE TRIGGER tr_finance_tx_jar_user
        BEFORE INSERT OR UPDATE OF jar_id, user_id ON finance_transactions
        FOR EACH ROW EXECUTE PROCEDURE finance_tx_jar_must_match_user();
    `);
  } catch (err) {
    console.error('[db] finance_transactions jar/user trigger (non-fatal):', err.message);
  }

  // ── workspace_id FK integrity migrations ────────────────────────────────────
  // Orphaned rows (workspace_id not in workspaces) cause silent data corruption.
  // These are non-fatal, idempotent: add FK constraint only if workspace table is populated.
  const fkMigrations = [
    {
      name: 'categories workspace_id FK',
      constraint: 'fk_categories_workspace',
      table: 'categories',
      col: 'workspace_id',
      ref: 'workspaces(id)',
      // Null out orphaned workspace_ids first (existing data before workspaces table existed used '')
      cleanupSql: `UPDATE categories SET workspace_id = NULL WHERE workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id = categories.workspace_id)`,
      alterSql: `ALTER TABLE categories ADD COLUMN IF NOT EXISTS workspace_id TEXT`,
    },
    {
      name: 'tasks workspace_id FK',
      constraint: 'fk_tasks_workspace',
      table: 'tasks',
      col: 'workspace_id',
      ref: 'workspaces(id)',
      cleanupSql: `UPDATE tasks SET workspace_id = NULL WHERE workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id = tasks.workspace_id)`,
      alterSql: `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_id TEXT`,
    },
    {
      name: 'docs workspace_id FK',
      constraint: 'fk_docs_workspace',
      table: 'docs',
      col: 'workspace_id',
      ref: 'workspaces(id)',
      cleanupSql: `UPDATE docs SET workspace_id = NULL WHERE workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id = docs.workspace_id)`,
      alterSql: `ALTER TABLE docs ADD COLUMN IF NOT EXISTS workspace_id TEXT`,
    },
    {
      name: 'tags workspace_id FK',
      constraint: 'fk_tags_workspace',
      table: 'tags',
      col: 'workspace_id',
      ref: 'workspaces(id)',
      cleanupSql: `UPDATE tags SET workspace_id = NULL WHERE workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id = tags.workspace_id)`,
      alterSql: `ALTER TABLE tags ADD COLUMN IF NOT EXISTS workspace_id TEXT`,
    },
  ];
  for (const m of fkMigrations) {
    try {
      // Skip if constraint already exists
      const exists = await pool.query(
        `SELECT 1 FROM information_schema.table_constraints WHERE table_name = $1 AND constraint_name = $2`,
        [m.table, m.constraint]
      );
      if (exists.rows.length > 0) continue;
      // Only add FK if there are workspaces to reference (avoids breaking empty/legacy installs)
      const wsCount = await pool.query('SELECT COUNT(*)::int AS c FROM workspaces');
      if (!wsCount.rows[0] || wsCount.rows[0].c === 0) continue;
      // Null out orphaned rows to avoid FK violation on constraint add
      await pool.query(m.cleanupSql);
      // Add FK constraint (allow NULL for legacy rows with empty workspace_id)
      await pool.query(
        `ALTER TABLE ${m.table} ADD CONSTRAINT ${m.constraint} FOREIGN KEY (${m.col}) REFERENCES ${m.ref} ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED`
      );
      console.log(`[db] Added FK constraint: ${m.name}`);
    } catch (err) {
      console.error(`[db] FK migration "${m.name}" (non-fatal):`, err.message);
    }
  }

  // ── slug columns for users and workspaces ────────────────────────────────
  try {
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS slug TEXT;
      ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS slug TEXT;
    `);
    // Create unique index on users.slug (globally unique)
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_slug ON users (slug) WHERE slug IS NOT NULL`);
    // Create unique index on workspaces.slug per owner
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_workspaces_slug ON workspaces (created_by, slug) WHERE slug IS NOT NULL`);
  } catch (err) {
    console.error('[db] slug columns migration (non-fatal):', err.message);
  }
  // Backfill slugs for existing rows that have NULL slug
  try {
    const usersWithoutSlug = await pool.query(`SELECT id, name, email FROM users WHERE slug IS NULL`);
    for (const u of usersWithoutSlug.rows) {
      const base = generateSlug(u.name || u.email.split('@')[0]);
      const slug = await findUniqueUserSlug(base, u.id);
      await pool.query(`UPDATE users SET slug = $1 WHERE id = $2`, [slug, u.id]);
    }
    const wsWithoutSlug = await pool.query(`SELECT id, name, created_by FROM workspaces WHERE slug IS NULL`);
    for (const w of wsWithoutSlug.rows) {
      const base = generateSlug(w.name);
      const slug = await findUniqueWorkspaceSlug(base, w.created_by, w.id);
      await pool.query(`UPDATE workspaces SET slug = $1 WHERE id = $2`, [slug, w.id]);
    }
  } catch (err) {
    console.error('[db] slug backfill (non-fatal):', err.message);
  }

  // ── Checklists tables ─────────────────────────────────────────────────────
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS checklist_projects (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color       TEXT NOT NULL DEFAULT '#007aff',
        icon        TEXT NOT NULL DEFAULT '',
        sort_order  INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ DEFAULT NOW(),
        updated_at  TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_checklist_projects_user ON checklist_projects(user_id, is_archived, sort_order);

      CREATE TABLE IF NOT EXISTS checklists (
        id          TEXT PRIMARY KEY,
        project_id  TEXT NOT NULL REFERENCES checklist_projects(id) ON DELETE CASCADE,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        due_date    TEXT NOT NULL DEFAULT '',
        due_time    TEXT NOT NULL DEFAULT '',
        priority    TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('high','normal','low')),
        is_completed INTEGER NOT NULL DEFAULT 0,
        is_archived  INTEGER NOT NULL DEFAULT 0,
        sort_order   INTEGER NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ DEFAULT NOW(),
        updated_at  TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_checklists_project ON checklists(project_id, is_archived, sort_order);
      CREATE INDEX IF NOT EXISTS idx_checklists_user    ON checklists(user_id, is_archived);

      CREATE TABLE IF NOT EXISTS checklist_items (
        id           TEXT PRIMARY KEY,
        checklist_id TEXT NOT NULL REFERENCES checklists(id) ON DELETE CASCADE,
        user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title        TEXT NOT NULL,
        notes        TEXT NOT NULL DEFAULT '',
        is_checked   INTEGER NOT NULL DEFAULT 0,
        due_date     TEXT NOT NULL DEFAULT '',
        due_time     TEXT NOT NULL DEFAULT '',
        priority     TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('high','normal','low')),
        sort_order   INTEGER NOT NULL DEFAULT 0,
        completed_at TIMESTAMPTZ,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        updated_at   TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_checklist_items_checklist ON checklist_items(checklist_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_checklist_items_user      ON checklist_items(user_id);
    `);
  } catch (err) {
    console.error('[db] checklists tables migration (non-fatal):', err.message);
  }

  // Focus Mode tables
  try {
    await pool.query(`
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
    `);
  } catch (err) {
    console.error('[db] focus mode tables migration (non-fatal):', err.message);
  }

  // ── Assets management tables ──────────────────────────────────────────────
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_assets (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name            TEXT NOT NULL,
        category        TEXT NOT NULL DEFAULT 'other'
                          CHECK (category IN (
                            'real_estate','vehicle','investment','cash','crypto',
                            'business','collectible','equipment','intellectual_property','other'
                          )),
        status          TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active','sold','disposed','transferred')),
        current_value   NUMERIC(20,2) NOT NULL DEFAULT 0,
        purchase_value  NUMERIC(20,2),
        purchase_date   DATE,
        sold_value      NUMERIC(20,2),
        sold_date       DATE,
        currency        VARCHAR(10) NOT NULL DEFAULT 'USD',
        location        TEXT,
        serial_number   TEXT,
        insurance_info  TEXT,
        depreciation_rate NUMERIC(5,2),
        tags            TEXT[] DEFAULT '{}',
        notes           TEXT,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_user_assets_user_id   ON user_assets(user_id);
      CREATE INDEX IF NOT EXISTS idx_user_assets_category  ON user_assets(category);
      CREATE INDEX IF NOT EXISTS idx_user_assets_status    ON user_assets(status);

      CREATE TABLE IF NOT EXISTS user_asset_valuations (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        asset_id       UUID NOT NULL REFERENCES user_assets(id) ON DELETE CASCADE,
        user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        value          NUMERIC(20,2) NOT NULL,
        note           TEXT,
        valuation_date DATE NOT NULL DEFAULT CURRENT_DATE,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_asset_valuations_asset_id ON user_asset_valuations(asset_id);
      CREATE INDEX IF NOT EXISTS idx_asset_valuations_user_id  ON user_asset_valuations(user_id);
    `);
  } catch (err) {
    console.error('[db] assets management tables migration (non-fatal):', err.message);
  }

  // ── Study feature tables ──────────────────────────────────────────────────
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS study_subjects (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
        description      TEXT,
        icon             TEXT DEFAULT '📚',
        color            VARCHAR(20) DEFAULT '#5856d6',
        status           TEXT NOT NULL DEFAULT 'active'
                           CHECK (status IN ('active','completed','paused','archived')),
        progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
        target_date      DATE,
        total_study_minutes INTEGER NOT NULL DEFAULT 0,
        notes            TEXT,
        sort_order       INTEGER NOT NULL DEFAULT 0,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_study_subjects_user_id ON study_subjects(user_id);
      CREATE INDEX IF NOT EXISTS idx_study_subjects_status  ON study_subjects(user_id, status);

      CREATE TABLE IF NOT EXISTS study_roadmap_nodes (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subject_id       UUID NOT NULL REFERENCES study_subjects(id) ON DELETE CASCADE,
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title            TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
        description      TEXT,
        status           TEXT NOT NULL DEFAULT 'not_started'
                           CHECK (status IN ('not_started','in_progress','completed','skipped')),
        sort_order       INTEGER NOT NULL DEFAULT 0,
        estimated_hours  NUMERIC(6,1),
        completed_at     TIMESTAMPTZ,
        resources        JSONB DEFAULT '[]',
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_study_roadmap_subject ON study_roadmap_nodes(subject_id);
      CREATE INDEX IF NOT EXISTS idx_study_roadmap_user    ON study_roadmap_nodes(user_id);

      CREATE TABLE IF NOT EXISTS study_sessions (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_id       UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
        node_id          UUID REFERENCES study_roadmap_nodes(id) ON DELETE SET NULL,
        duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
        notes            TEXT,
        session_date     DATE NOT NULL DEFAULT CURRENT_DATE,
        started_at       TIMESTAMPTZ,
        ended_at         TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_study_sessions_user    ON study_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_study_sessions_subject ON study_sessions(subject_id);
      CREATE INDEX IF NOT EXISTS idx_study_sessions_date    ON study_sessions(user_id, session_date DESC);

      CREATE TABLE IF NOT EXISTS quiz_sets (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_id       UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
        title            TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
        description      TEXT,
        source_text      TEXT,
        source_type      TEXT NOT NULL DEFAULT 'manual'
                           CHECK (source_type IN ('manual','ai_text','ai_file')),
        question_count   INTEGER NOT NULL DEFAULT 0,
        best_score_pct   NUMERIC(5,2),
        last_attempt_at  TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_quiz_sets_user    ON quiz_sets(user_id);
      CREATE INDEX IF NOT EXISTS idx_quiz_sets_subject ON quiz_sets(subject_id);

      CREATE TABLE IF NOT EXISTS quiz_questions (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        quiz_set_id      UUID NOT NULL REFERENCES quiz_sets(id) ON DELETE CASCADE,
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        question         TEXT NOT NULL,
        options          JSONB NOT NULL DEFAULT '[]',
        explanation      TEXT,
        difficulty       TEXT NOT NULL DEFAULT 'medium'
                           CHECK (difficulty IN ('easy','medium','hard')),
        sort_order       INTEGER NOT NULL DEFAULT 0,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_quiz_questions_set  ON quiz_questions(quiz_set_id);
      CREATE INDEX IF NOT EXISTS idx_quiz_questions_user ON quiz_questions(user_id);

      CREATE TABLE IF NOT EXISTS quiz_attempts (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        quiz_set_id      UUID NOT NULL REFERENCES quiz_sets(id) ON DELETE CASCADE,
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        score            INTEGER NOT NULL DEFAULT 0,
        total            INTEGER NOT NULL DEFAULT 0,
        time_seconds     INTEGER NOT NULL DEFAULT 0,
        answers          JSONB NOT NULL DEFAULT '[]',
        completed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_set  ON quiz_attempts(quiz_set_id);
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user ON quiz_attempts(user_id, completed_at DESC);

      CREATE TABLE IF NOT EXISTS flashcard_decks (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_id       UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
        title            TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
        description      TEXT,
        source_text      TEXT,
        source_type      TEXT NOT NULL DEFAULT 'manual'
                           CHECK (source_type IN ('manual','ai_text','ai_file')),
        card_count       INTEGER NOT NULL DEFAULT 0,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_flashcard_decks_user    ON flashcard_decks(user_id);
      CREATE INDEX IF NOT EXISTS idx_flashcard_decks_subject ON flashcard_decks(subject_id);

      CREATE TABLE IF NOT EXISTS flashcards (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        deck_id          UUID NOT NULL REFERENCES flashcard_decks(id) ON DELETE CASCADE,
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        front            TEXT NOT NULL,
        back             TEXT NOT NULL,
        hint             TEXT,
        tags             TEXT[] DEFAULT '{}',
        difficulty       TEXT NOT NULL DEFAULT 'medium'
                           CHECK (difficulty IN ('easy','medium','hard')),
        interval_days    INTEGER NOT NULL DEFAULT 1,
        easiness_factor  NUMERIC(4,2) NOT NULL DEFAULT 2.5,
        repetitions      INTEGER NOT NULL DEFAULT 0,
        next_review_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_reviewed_at TIMESTAMPTZ,
        sort_order       INTEGER NOT NULL DEFAULT 0,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_flashcards_deck   ON flashcards(deck_id);
      CREATE INDEX IF NOT EXISTS idx_flashcards_user   ON flashcards(user_id);
      CREATE INDEX IF NOT EXISTS idx_flashcards_review ON flashcards(user_id, next_review_at);

      CREATE TABLE IF NOT EXISTS study_research_sessions (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_id       UUID REFERENCES study_subjects(id) ON DELETE SET NULL,
        title            TEXT NOT NULL DEFAULT 'Research Session',
        messages         JSONB NOT NULL DEFAULT '[]',
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_study_research_user    ON study_research_sessions(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_study_research_subject ON study_research_sessions(subject_id);
    `);
  } catch (err) {
    console.error('[db] study tables migration (non-fatal):', err.message);
  }

  await seedAdmin();
  await seedData();
  // Clean up expired, unused password reset tokens
  await pool.query("DELETE FROM password_reset_tokens WHERE expires_at < NOW() AND used_at IS NULL");
  console.log('[db] Initialisation complete');
}

async function seedAdmin() {
  try {
    const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const ADMIN_PASS = process.env.ADMIN_PASSWORD != null ? String(process.env.ADMIN_PASSWORD) : '';
    if (!ADMIN_EMAIL || !ADMIN_PASS) {
      const anyUser = await queryOne('SELECT 1 FROM users LIMIT 1');
      if (!anyUser) {
        console.warn('[boot] No ADMIN_EMAIL/ADMIN_PASSWORD set and no accounts yet: the first account to register will become the administrator. Register it before exposing this server.');
      }
      return;
    }
    const existing = await queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [ADMIN_EMAIL]);
    if (!existing) {
      const hash = await bcrypt.hash(ADMIN_PASS, 12);
      const adminId = uuidv4();
      const adminSlug = await findUniqueUserSlug('admin', adminId);
      await execute("INSERT INTO users (id,email,password_hash,name,slug,role,approved) VALUES ($1,$2,$3,$4,$5,'admin',1)", [adminId, ADMIN_EMAIL, hash, 'Admin', adminSlug]);
      console.log('[boot] Admin account created:', ADMIN_EMAIL);
    }
  } catch (err) { console.error('[boot] Admin seed error:', err.message); }
}

async function seedData() {
  try {
    const seeded = await queryOne("SELECT value FROM app_settings WHERE key = 'seeded'");
    if (seeded) return;
    const count = await queryOne('SELECT COUNT(*) as count FROM categories');
    if (count && Number(count.count) > 0) {
      await execute("INSERT INTO app_settings (key,value) VALUES ('seeded','1') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
      return;
    }
    // Demo categories and tasks for a new install. All names are fictional.
    const cats = [
      { id: uuidv4(), name: 'Team Guidelines', type: 'section', parent_id: null, sort_order: 0 },
      { id: uuidv4(), name: 'Personal Rules', type: 'folder', parent_id: null, sort_order: 1 },
      { id: uuidv4(), name: 'Monthly Goals', type: 'section', parent_id: null, sort_order: 2 },
    ];
    const epic2 = { id: uuidv4(), name: 'This month', type: 'folder', parent_id: cats[2].id, sort_order: 0 };
    const epic3 = { id: uuidv4(), name: 'Next month', type: 'folder', parent_id: cats[2].id, sort_order: 1 };
    const ps = { id: uuidv4(), name: 'Projects', type: 'section', parent_id: null, sort_order: 3 };
    const projs = [
      { id: uuidv4(), name: 'Website Redesign', type: 'project', parent_id: ps.id, sort_order: 0 },
      { id: uuidv4(), name: 'Mobile App', type: 'project', parent_id: ps.id, sort_order: 1 },
      { id: uuidv4(), name: 'Product Documentation', type: 'project', parent_id: ps.id, sort_order: 2 },
      { id: uuidv4(), name: 'Community Meetup', type: 'project', parent_id: ps.id, sort_order: 3 },
      { id: uuidv4(), name: 'Marketing Campaign', type: 'project', parent_id: ps.id, sort_order: 4 },
      { id: uuidv4(), name: 'Client Work', type: 'project', parent_id: ps.id, sort_order: 5 },
    ];
    const ss = { id: uuidv4(), name: 'Side Projects', type: 'section', parent_id: null, sort_order: 4 };
    const startups = [
      { id: uuidv4(), name: 'Blog', type: 'project', parent_id: ss.id, sort_order: 0 },
      { id: uuidv4(), name: 'Open Source Library', type: 'project', parent_id: ss.id, sort_order: 1 },
    ];
    const community = { id: uuidv4(), name: 'Community', type: 'project', parent_id: ps.id, sort_order: 6 };
    const allCats = [...cats, epic2, epic3, ps, ...projs, ss, ...startups, community];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const c of allCats) {
        await client.query('INSERT INTO categories (id,name,type,parent_id,sort_order) VALUES ($1,$2,$3,$4,$5)', [c.id, c.name, c.type, c.parent_id, c.sort_order]);
      }
      const tasks = [
        { title: 'Publish the campaign launch post', priority: 'Important', status: 'Completed', work_for: projs[4].name, estimate_deadline: '', category_id: epic2.id },
        { title: 'Write the getting started guide', priority: 'Important', status: 'In process', work_for: projs[2].name, estimate_deadline: '', category_id: epic2.id },
        { title: 'Confirm speakers for the meetup', priority: 'Important', status: 'Completed', work_for: projs[3].name, estimate_deadline: '', category_id: epic3.id },
      ];
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        await client.query('INSERT INTO tasks (id,task_number,title,priority,status,work_for,estimate_deadline,category_id,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [uuidv4(), i+1, t.title, t.priority, t.status, t.work_for, t.estimate_deadline, t.category_id, i]);
      }
      await client.query("INSERT INTO app_settings (key,value) VALUES ('seeded','1') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
      await client.query('COMMIT');
      console.log('[boot] Seed data created');
    } catch (err) { await client.query('ROLLBACK'); console.error('[boot] Seed error:', err.message); }
    finally { client.release(); }
  } catch (err) { console.error('[boot] seedData error:', err.message); }
}

/**
 * Convert a display name into a URL-safe slug.
 * e.g. "My Cool Project!" -> "my-cool-project"
 */
function generateSlug(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .replace(/[^a-z0-9]+/g, '-')     // non-alphanumeric to hyphens
    .replace(/^-+|-+$/g, '')          // trim leading/trailing hyphens
    .substring(0, 60)                 // max 60 chars
    || 'user';
}

/** Find a globally unique slug for a user, appending -2, -3 etc on collision. */
async function findUniqueUserSlug(base, excludeId) {
  let candidate = base || 'user';
  let i = 2;
  while (true) {
    const row = await pool.query(
      `SELECT id FROM users WHERE slug = $1 AND id != $2`,
      [candidate, excludeId || '']
    );
    if (row.rows.length === 0) return candidate;
    candidate = `${base}-${i++}`;
  }
}

/** Find a unique slug for a workspace within the same owner, appending -2, -3 etc on collision. */
async function findUniqueWorkspaceSlug(base, ownerId, excludeId) {
  let candidate = base || 'workspace';
  let i = 2;
  while (true) {
    const row = await pool.query(
      `SELECT id FROM workspaces WHERE created_by = $1 AND slug = $2 AND id != $3`,
      [ownerId, candidate, excludeId || '']
    );
    if (row.rows.length === 0) return candidate;
    candidate = `${base}-${i++}`;
  }
}

module.exports = { pool, queryOne, queryAll, execute, transaction, initSchema, generateSlug, findUniqueUserSlug, findUniqueWorkspaceSlug, shutdown: () => pool.end() };
