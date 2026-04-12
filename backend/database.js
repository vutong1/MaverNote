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

// Return timestamps as ISO strings instead of Date objects
types.setTypeParser(types.builtins.TIMESTAMPTZ, (val) => val);
types.setTypeParser(types.builtins.TIMESTAMP, (val) => val);

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    'postgresql://mavernote:mavernote@postgres:5432/mavernote',
  max: parseInt(process.env.DB_POOL_MAX || '100', 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err.message);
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
  reminders JSONB NOT NULL DEFAULT '[]'::jsonb, workspace_id TEXT NOT NULL DEFAULT '',
  parent_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  recurrence TEXT NOT NULL DEFAULT '', sprint_id TEXT,
  assigned_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT DEFAULT '',
  parent_id TEXT REFERENCES docs(id) ON DELETE CASCADE,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  sort_order INTEGER DEFAULT 0, workspace_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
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
  totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0,
  last_login_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW()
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
END $$;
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
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_parent_sort ON categories(parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_categories_workspace ON categories(workspace_id);
CREATE INDEX IF NOT EXISTS idx_docs_category_id ON docs(category_id);
CREATE INDEX IF NOT EXISTS idx_docs_parent_id ON docs(parent_id);
CREATE INDEX IF NOT EXISTS idx_docs_workspace ON docs(workspace_id);
CREATE INDEX IF NOT EXISTS idx_shares_category ON shares(category_id);
CREATE INDEX IF NOT EXISTS idx_shares_doc ON shares(doc_id);
CREATE INDEX IF NOT EXISTS idx_shares_workspace ON shares(workspace_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_ws ON workspace_members(workspace_id);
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
CREATE INDEX IF NOT EXISTS idx_tasks_ws_sortorder ON tasks(workspace_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_created ON tasks(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_updated ON tasks(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_sprint ON tasks(sprint_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_priority ON tasks(workspace_id, priority);

-- deadline_date indexes: eliminates to_date() at query time on 1B+ rows
CREATE INDEX IF NOT EXISTS idx_tasks_ws_deadline ON tasks(workspace_id, deadline_date) WHERE deadline_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_ws_overdue ON tasks(workspace_id, deadline_date) WHERE status != 'Completed' AND deadline_date IS NOT NULL;

-- BRIN indexes for time-range scans on billion-row tables (very small, very fast)
CREATE INDEX IF NOT EXISTS idx_tasks_created_brin ON tasks USING BRIN(created_at) WITH (pages_per_range = 32);
CREATE INDEX IF NOT EXISTS idx_tasks_updated_brin ON tasks USING BRIN(updated_at) WITH (pages_per_range = 32);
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
  await pool.query(SCHEMA_SQL);
  console.log('[db] Schema created / verified');
  await pool.query(INDEXES_SQL);
  console.log('[db] Indexes created / verified');
  // Existing deployments may predate users.timezone / users.email_notify — add if missing
  try {
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notify TEXT NOT NULL DEFAULT '';
    `);
  } catch (err) {
    console.error('[db] users timezone/email_notify migration:', err.message);
  }
  // Backfill migrations — non-fatal, idempotent
  try {
    await pool.query("UPDATE shares SET scope = 'project' WHERE scope = 'table'");
    await pool.query("UPDATE shares SET scope = 'document' WHERE doc_id IS NOT NULL AND (scope IS NULL OR scope = '' OR scope IN ('project','table'))");
    await pool.query("UPDATE tasks SET fts_vector = to_tsvector('english', COALESCE(title,'') || ' ' || COALESCE(notes,'') || ' ' || COALESCE(description,'') || ' ' || COALESCE(work_for,'') || ' ' || COALESCE(assignees,'')) WHERE fts_vector IS NULL");
    await pool.query(`
      UPDATE tasks SET deadline_date = to_date(estimate_deadline, 'DD/MM/YYYY')
      WHERE deadline_date IS NULL AND estimate_deadline IS NOT NULL AND estimate_deadline != ''
        AND estimate_deadline ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'
    `);
    await pool.query(`
      INSERT INTO task_assignees (task_id, assignee_name, workspace_id)
      SELECT t.id, TRIM(token), t.workspace_id
      FROM tasks t, unnest(string_to_array(t.assignees, ',')) AS token
      WHERE t.assignees IS NOT NULL AND t.assignees != '' AND TRIM(token) != ''
      ON CONFLICT DO NOTHING
    `);
  } catch (err) { console.error('[db] Backfill error (non-fatal):', err.message); }
  await seedAdmin();
  await seedData();
  // Clean up expired, unused password reset tokens
  await pool.query("DELETE FROM password_reset_tokens WHERE expires_at < NOW() AND used_at IS NULL");
  console.log('[db] Initialisation complete');
}

async function seedAdmin() {
  try {
    const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '75976558+VuTong869@users.noreply.github.com').toLowerCase();
    const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'REDACTED@';
    const existing = await queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [ADMIN_EMAIL]);
    if (!existing) {
      const hash = bcrypt.hashSync(ADMIN_PASS, 12);
      await execute("INSERT INTO users (id,email,password_hash,name,role,approved) VALUES ($1,$2,$3,$4,'admin',1)", [uuidv4(), ADMIN_EMAIL, hash, 'Admin']);
      console.log('[boot] Admin account created: ' + ADMIN_EMAIL);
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
    const cats = [
      { id: uuidv4(), name: 'Rules', type: 'section', parent_id: null, sort_order: 0 },
      { id: uuidv4(), name: 'Rules for myself', type: 'folder', parent_id: null, sort_order: 1 },
      { id: uuidv4(), name: 'Tasks Overall Epic', type: 'section', parent_id: null, sort_order: 2 },
    ];
    const epic2 = { id: uuidv4(), name: '2-2026', type: 'folder', parent_id: cats[2].id, sort_order: 0 };
    const epic3 = { id: uuidv4(), name: '3-2026', type: 'folder', parent_id: cats[2].id, sort_order: 1 };
    const ps = { id: uuidv4(), name: 'Project Breakdown Tasks', type: 'section', parent_id: null, sort_order: 3 };
    const projs = [
      { id: uuidv4(), name: 'agentzolab.ai', type: 'project', parent_id: ps.id, sort_order: 0 },
      { id: uuidv4(), name: 'Thanh Tam Watch', type: 'project', parent_id: ps.id, sort_order: 1 },
      { id: uuidv4(), name: 'Change Interaction', type: 'project', parent_id: ps.id, sort_order: 2 },
      { id: uuidv4(), name: 'GDG HCMC', type: 'project', parent_id: ps.id, sort_order: 3 },
      { id: uuidv4(), name: 'SAS Agenxy', type: 'project', parent_id: ps.id, sort_order: 4 },
      { id: uuidv4(), name: 'Freelancer X', type: 'project', parent_id: ps.id, sort_order: 5 },
    ];
    const ss = { id: uuidv4(), name: 'Startup', type: 'section', parent_id: null, sort_order: 4 };
    const startups = [
      { id: uuidv4(), name: 'Maver', type: 'project', parent_id: ss.id, sort_order: 0 },
      { id: uuidv4(), name: 'ChattingFlow', type: 'project', parent_id: ss.id, sort_order: 1 },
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
        { title: 'Publish quarterly marketing presentation', priority: 'Important', status: 'Completed', work_for: projs[4].name, estimate_deadline: '09/03/2026', category_id: epic3.id },
        { title: 'Finalize architectural design docs', priority: 'Important', status: 'In process', work_for: projs[2].name, estimate_deadline: '11/03/2026', category_id: epic3.id },
        { title: 'Email confirmed speakers for tech panel', priority: 'Important', status: 'Completed', work_for: projs[3].name, estimate_deadline: '', category_id: epic3.id },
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

module.exports = { pool, queryOne, queryAll, execute, transaction, initSchema, shutdown: () => pool.end() };
