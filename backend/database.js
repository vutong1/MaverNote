const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');

const dataDir = process.env.DATA_DIR ?? __dirname;
const db = new Database(path.join(dataDir, 'taskmanager.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'project',
    parent_id TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    task_number INTEGER,
    title TEXT NOT NULL,
    priority TEXT DEFAULT 'Normal' CHECK(priority IN ('Important', 'Normal', 'Low')),
    status TEXT DEFAULT 'Todo' CHECK(status IN ('Completed', 'In process', 'Stalled', 'Todo')),
    time_to_do TEXT,
    work_for TEXT,
    notes TEXT,
    estimate_deadline TEXT,
    end_date TEXT,
    overdue TEXT DEFAULT 'Normal',
    documents TEXT,
    result TEXT,
    external_links TEXT,
    description TEXT DEFAULT '',
    category_id TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS shares (
    id TEXT PRIMARY KEY,
    category_id TEXT,
    doc_id TEXT,
    scope TEXT NOT NULL DEFAULT 'project',
    mode TEXT NOT NULL DEFAULT 'view',
    is_public INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
    FOREIGN KEY (doc_id) REFERENCES docs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS docs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT DEFAULT '',
    parent_id TEXT,
    category_id TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (parent_id) REFERENCES docs(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS reminder_delivery_log (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    reminder_id TEXT NOT NULL,
    dedupe_key TEXT NOT NULL,
    fired_at_ms INTEGER NOT NULL,
    UNIQUE(task_id, reminder_id, dedupe_key)
  );
`);

function seedData() {
  // Use a persistent flag so seed data is only inserted once (not re-created
  // after the user intentionally deletes all categories).
  const seeded = db.prepare("SELECT value FROM app_settings WHERE key = 'seeded'").get();
  if (seeded) return;
  const count = db.prepare('SELECT COUNT(*) as count FROM categories').get();
  if (count.count > 0) {
    // Existing data — mark as seeded and skip
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('seeded', '1')").run();
    return;
  }

  const categories = [
    { id: uuidv4(), name: 'Rules', type: 'section', parent_id: null, sort_order: 0 },
    { id: uuidv4(), name: 'Rules for myself', type: 'folder', parent_id: null, sort_order: 1 },
    { id: uuidv4(), name: 'Tasks Overall Epic', type: 'section', parent_id: null, sort_order: 2 },
  ];

  const epic2 = { id: uuidv4(), name: '2-2026', type: 'folder', parent_id: categories[2].id, sort_order: 0 };
  const epic3 = { id: uuidv4(), name: '3-2026', type: 'folder', parent_id: categories[2].id, sort_order: 1 };

  const projectSection = { id: uuidv4(), name: 'Project Breakdown Tasks', type: 'section', parent_id: null, sort_order: 3 };

  const projects = [
    { id: uuidv4(), name: 'agentzolab.ai', type: 'project', parent_id: projectSection.id, sort_order: 0 },
    { id: uuidv4(), name: 'Thành Tâm Watch', type: 'project', parent_id: projectSection.id, sort_order: 1 },
    { id: uuidv4(), name: 'Change Interaction', type: 'project', parent_id: projectSection.id, sort_order: 2 },
    { id: uuidv4(), name: 'GDG HCMC', type: 'project', parent_id: projectSection.id, sort_order: 3 },
    { id: uuidv4(), name: 'SAS Agenxy', type: 'project', parent_id: projectSection.id, sort_order: 4 },
    { id: uuidv4(), name: 'Freelancer X', type: 'project', parent_id: projectSection.id, sort_order: 5 },
  ];

  const startupSection = { id: uuidv4(), name: 'Startup', type: 'section', parent_id: null, sort_order: 4 };
  const startups = [
    { id: uuidv4(), name: 'Maver', type: 'project', parent_id: startupSection.id, sort_order: 0 },
    { id: uuidv4(), name: 'ChattingFlow', type: 'project', parent_id: startupSection.id, sort_order: 1 },
  ];

  const allCategories = [...categories, epic2, epic3, projectSection, ...projects, startupSection, ...startups];

  const insertCat = db.prepare('INSERT INTO categories (id, name, type, parent_id, sort_order) VALUES (?, ?, ?, ?, ?)');
  const insertCatMany = db.transaction((cats) => {
    for (const cat of cats) {
      insertCat.run(cat.id, cat.name, cat.type, cat.parent_id, cat.sort_order);
    }
  });
  insertCatMany(allCategories);

  const changeInteraction = projects[2];
  const gdgHcmc = projects[3];
  const sasAgenxy = projects[4];
  const community = { id: uuidv4(), name: 'Community', type: 'project', parent_id: projectSection.id, sort_order: 6 };
  insertCat.run(community.id, community.name, community.type, community.parent_id, community.sort_order);

  const tasks = [
    { title: 'Publish quarterly marketing presentation', priority: 'Important', status: 'Completed', time_to_do: '', work_for: sasAgenxy.name, notes: '', estimate_deadline: '09/03/2026', end_date: '', overdue: 'Normal', category_id: epic3.id },
    { title: 'Finalize architectural design docs for web project', priority: 'Important', status: 'In process', time_to_do: '1 day', work_for: changeInteraction.name, notes: '', estimate_deadline: '11/03/2026', end_date: '11/03/2026', overdue: 'Normal', category_id: epic3.id },
    { title: 'Email confirmed speakers for the upcoming tech panel', priority: 'Important', status: 'Completed', time_to_do: '', work_for: gdgHcmc.name, notes: '', estimate_deadline: '', end_date: '', overdue: 'Normal', category_id: epic3.id },
    { title: 'Evaluate robust authentication SDKs', priority: 'Normal', status: 'Stalled', time_to_do: '', work_for: changeInteraction.name, notes: '', estimate_deadline: '19/03/2026', end_date: '19/03/2025', overdue: 'Normal', category_id: epic3.id },
    { title: 'Deploy internal CI/CD pipelines', priority: 'Important', status: 'In process', time_to_do: '1 day', work_for: changeInteraction.name, notes: '', estimate_deadline: '17/03/2026', end_date: '17/03/2026', overdue: 'Normal', category_id: epic3.id },
    { title: 'Configure autonomous AI agents in testing env', priority: 'Important', status: 'In process', time_to_do: '1 day', work_for: changeInteraction.name, notes: '', estimate_deadline: '17/03/2026', end_date: '17/03/2026', overdue: 'Normal', category_id: epic3.id },
    { title: 'Prepare enterprise sales pitch deck', priority: 'Important', status: 'In process', time_to_do: '1 day', work_for: changeInteraction.name, notes: '', estimate_deadline: '17/03/2026', end_date: '17/03/2026', overdue: 'Normal', category_id: epic3.id },
    { title: 'Outline sponsorship opportunities slides', priority: 'Important', status: 'Stalled', time_to_do: '1 day', work_for: gdgHcmc.name, notes: '', estimate_deadline: '17/03/2026', end_date: '17/03/2026', overdue: 'Normal', category_id: epic3.id },
    { title: 'Sync with community manager on growth strategies', priority: 'Important', status: 'In process', time_to_do: '1 day', work_for: community.name, notes: '', estimate_deadline: '17/03/2026', end_date: '17/03/2026', overdue: 'Normal', category_id: epic3.id },
  ];

  const insertTask = db.prepare(`
    INSERT INTO tasks (id, task_number, title, priority, status, time_to_do, work_for, notes, estimate_deadline, end_date, overdue, category_id, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTaskMany = db.transaction((taskList) => {
    taskList.forEach((t, i) => {
      insertTask.run(uuidv4(), i + 1, t.title, t.priority, t.status, t.time_to_do, t.work_for, t.notes, t.estimate_deadline, t.end_date, t.overdue, t.category_id, i);
    });
  });
  insertTaskMany(tasks);

  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('seeded', '1')").run();
}

seedData();

// ── Migrations ──
const taskCols = db.prepare("PRAGMA table_info(tasks)").all().map(c => c.name);

if (!taskCols.includes('description')) {
  db.exec("ALTER TABLE tasks ADD COLUMN description TEXT DEFAULT ''");
}
if (!taskCols.includes('custom_fields')) {
  db.exec("ALTER TABLE tasks ADD COLUMN custom_fields TEXT NOT NULL DEFAULT '{}'");
}
if (!taskCols.includes('start_date')) {
  db.exec("ALTER TABLE tasks ADD COLUMN start_date TEXT DEFAULT ''");
}
if (!taskCols.includes('start_time')) {
  db.exec("ALTER TABLE tasks ADD COLUMN start_time TEXT DEFAULT ''");
}
if (!taskCols.includes('end_time')) {
  db.exec("ALTER TABLE tasks ADD COLUMN end_time TEXT DEFAULT ''");
}
if (!taskCols.includes('assignees')) {
  db.exec("ALTER TABLE tasks ADD COLUMN assignees TEXT NOT NULL DEFAULT ''");
}

const shareCols = db.prepare("PRAGMA table_info(shares)").all().map(c => c.name);
if (!shareCols.includes('mode')) {
  db.exec("ALTER TABLE shares ADD COLUMN mode TEXT NOT NULL DEFAULT 'view'");
}
if (!shareCols.includes('doc_id')) {
  db.exec("ALTER TABLE shares ADD COLUMN doc_id TEXT");
}

if (!taskCols.includes('reminders')) {
  db.exec("ALTER TABLE tasks ADD COLUMN reminders TEXT NOT NULL DEFAULT '[]'");
}

// Index for fast time-based pruning of the reminder delivery log (runs every 6 hours)
db.exec('CREATE INDEX IF NOT EXISTS idx_rdl_fired_at ON reminder_delivery_log (fired_at_ms)');

// app_settings + reminder_delivery_log already created in main schema block above

// Legacy: task-list shares used scope "table"; align naming with UI "Project"
db.prepare("UPDATE shares SET scope = 'project' WHERE scope = 'table'").run();
// Document shares should be scoped "document" (older rows could inherit wrong default)
db.prepare(
  `UPDATE shares SET scope = 'document'
   WHERE doc_id IS NOT NULL
     AND (scope IS NULL OR scope = '' OR scope IN ('project', 'table'))`
).run();

// ── Indexes for performance ──
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_tasks_category_id ON tasks(category_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_work_for    ON tasks(work_for);
  CREATE INDEX IF NOT EXISTS idx_tasks_status      ON tasks(status);
  CREATE INDEX IF NOT EXISTS idx_tasks_sort_order  ON tasks(sort_order);
  CREATE INDEX IF NOT EXISTS idx_tasks_start_date  ON tasks(start_date);
  CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
  CREATE INDEX IF NOT EXISTS idx_shares_category   ON shares(category_id);
  CREATE INDEX IF NOT EXISTS idx_shares_doc        ON shares(doc_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_open_reminders ON tasks(status) WHERE status != 'Completed' AND length(COALESCE(reminders, '')) > 2;
  CREATE INDEX IF NOT EXISTS idx_rdl_fired_at ON reminder_delivery_log(fired_at_ms);
  CREATE INDEX IF NOT EXISTS idx_docs_category_id ON docs(category_id);
  CREATE INDEX IF NOT EXISTS idx_docs_parent_id   ON docs(parent_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_category_sort ON tasks(category_id, sort_order);
  CREATE INDEX IF NOT EXISTS idx_categories_parent_sort ON categories(parent_id, sort_order);
`);

// ── Ensure users table exists (migration safety for existing databases) ──
try {
  const userCols = db.prepare("PRAGMA table_info(users)").all();
  if (userCols.length === 0) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin', 'user')),
        approved INTEGER NOT NULL DEFAULT 0,
        storage_used_bytes INTEGER NOT NULL DEFAULT 0,
        storage_limit_bytes INTEGER NOT NULL DEFAULT 1073741824,
        last_login_at TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    `);
    console.log('[boot] users table created via migration');
  }
} catch (migErr) {
  console.error('[boot] users table migration error:', migErr);
}

// ── Seed admin account ──
try {
  const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '75976558+VuTong869@users.noreply.github.com';
  const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'REDACTED@';
  const existingAdmin = db.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE").get(ADMIN_EMAIL);
  if (!existingAdmin) {
    const hash = bcrypt.hashSync(ADMIN_PASS, 12);
    db.prepare(
      "INSERT INTO users (id, email, password_hash, name, role, approved) VALUES (?, ?, ?, ?, 'admin', 1)"
    ).run(uuidv4(), ADMIN_EMAIL, hash, 'Admin');
    console.log(`[boot] Admin account created: ${ADMIN_EMAIL}`);
  }
} catch (seedErr) {
  console.error('[boot] Admin seed error (users table may not exist yet):', seedErr.message);
}

// ── Workspaces ──
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#007aff',
      icon TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'admin', 'member')),
      joined_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (workspace_id, user_id)
    );
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_workspace_members_ws   ON workspace_members(workspace_id);
  `);
} catch (wsErr) {
  console.error('[boot] workspace tables migration error:', wsErr.message);
}

// ── Add workspace_id column to data tables (migration for existing databases) ──
const catMeta   = db.prepare('PRAGMA table_info(categories)').all().map(c => c.name);
const taskMeta  = db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name);
const docMeta   = db.prepare('PRAGMA table_info(docs)').all().map(c => c.name);
const shareMeta = db.prepare('PRAGMA table_info(shares)').all().map(c => c.name);

if (!catMeta.includes('workspace_id')) {
  db.exec("ALTER TABLE categories ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''");
}
if (!taskMeta.includes('workspace_id')) {
  db.exec("ALTER TABLE tasks ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''");
}
if (!docMeta.includes('workspace_id')) {
  db.exec("ALTER TABLE docs ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''");
}
if (!shareMeta.includes('workspace_id')) {
  db.exec("ALTER TABLE shares ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''");
}

// Workspace-scoped data indexes
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_categories_workspace ON categories(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_workspace      ON tasks(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_docs_workspace       ON docs(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_shares_workspace     ON shares(workspace_id);
`);

// ── New feature tables ──

// Subtasks: parent_task_id on tasks
try {
  const taskColsNew = db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name);
  if (!taskColsNew.includes('parent_task_id')) {
    db.exec("ALTER TABLE tasks ADD COLUMN parent_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE");
    db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id)');
  }
  if (!taskColsNew.includes('recurrence')) {
    db.exec("ALTER TABLE tasks ADD COLUMN recurrence TEXT NOT NULL DEFAULT ''");
  }
} catch (e) { console.error('[boot] tasks new cols:', e.message); }

// User extra columns
try {
  const userColsNew = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!userColsNew.includes('timezone')) {
    db.exec("ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'");
  }
  if (!userColsNew.includes('email_notify')) {
    db.exec("ALTER TABLE users ADD COLUMN email_notify TEXT NOT NULL DEFAULT ''");
  }
} catch(e) { console.error('[boot] users new cols:', e.message); }

// Task comments
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      workspace_id TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_comments_ws ON task_comments(workspace_id);
  `);
} catch(e) { console.error('[boot] task_comments table:', e.message); }

// Tags
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#007aff',
      workspace_id TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(workspace_id, name)
    );
    CREATE TABLE IF NOT EXISTS task_tags (
      task_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (task_id, tag_id),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_tags_workspace ON tags(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_task_tags_task ON task_tags(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_tags_tag ON task_tags(tag_id);
  `);
} catch(e) { console.error('[boot] tags tables:', e.message); }

// Time entries
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS time_entries (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_minutes INTEGER,
      note TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_time_entries_task ON time_entries(task_id);
    CREATE INDEX IF NOT EXISTS idx_time_entries_user ON time_entries(user_id);
    CREATE INDEX IF NOT EXISTS idx_time_entries_ws ON time_entries(workspace_id);
  `);
} catch(e) { console.error('[boot] time_entries table:', e.message); }

// Activity log
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL DEFAULT '',
      user_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT '',
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      entity_title TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_activity_ws ON activity_log(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity_log(entity_id);
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);
  `);
} catch(e) { console.error('[boot] activity_log table:', e.message); }

// ── Password reset tokens ─────────────────────────────────────────────────
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_prt_token ON password_reset_tokens(token_hash);
    CREATE INDEX IF NOT EXISTS idx_prt_user  ON password_reset_tokens(user_id);
  `);
} catch(e) { console.error('[boot] password_reset_tokens table:', e.message); }

// ── 2FA TOTP columns on users ──────────────────────────────────────────────
try {
  const uCols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!uCols.includes('totp_secret'))  db.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT");
  if (!uCols.includes('totp_enabled')) db.exec("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
} catch(e) { console.error('[boot] totp cols:', e.message); }

// ── Task dependencies ─────────────────────────────────────────────────────
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_dependencies (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      depends_on_id TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'blocks' CHECK(type IN ('blocks','relates_to')),
      workspace_id TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (depends_on_id) REFERENCES tasks(id) ON DELETE CASCADE,
      UNIQUE(task_id, depends_on_id, type)
    );
    CREATE INDEX IF NOT EXISTS idx_task_deps_task ON task_dependencies(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_deps_dep  ON task_dependencies(depends_on_id);
    CREATE INDEX IF NOT EXISTS idx_task_deps_ws   ON task_dependencies(workspace_id);
  `);
} catch(e) { console.error('[boot] task_dependencies table:', e.message); }

// ── Saved views ───────────────────────────────────────────────────────────
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS saved_views (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      config TEXT NOT NULL DEFAULT '{}',
      is_shared INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_saved_views_ws   ON saved_views(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views(user_id);
  `);
} catch(e) { console.error('[boot] saved_views table:', e.message); }

// ── Sprints / Cycles ──────────────────────────────────────────────────────
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sprints (
      id          TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      goal        TEXT NOT NULL DEFAULT '',
      start_date  TEXT,
      end_date    TEXT,
      status      TEXT NOT NULL DEFAULT 'planning',
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sprints_ws ON sprints(workspace_id);
  `);
} catch(e) { console.error('[boot] sprints table:', e.message); }

try {
  const taskCols = db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name);
  if (!taskCols.includes('sprint_id'))
    db.exec("ALTER TABLE tasks ADD COLUMN sprint_id TEXT REFERENCES sprints(id) ON DELETE SET NULL");
} catch(e) { console.error('[boot] tasks.sprint_id col:', e.message); }

// ── Rich text comments + threading ───────────────────────────────────────
try {
  const tcCols = db.prepare('PRAGMA table_info(task_comments)').all().map(c => c.name);
  if (!tcCols.includes('parent_comment_id'))
    db.exec("ALTER TABLE task_comments ADD COLUMN parent_comment_id TEXT REFERENCES task_comments(id) ON DELETE CASCADE");
  if (!tcCols.includes('content_html'))
    db.exec("ALTER TABLE task_comments ADD COLUMN content_html TEXT NOT NULL DEFAULT ''");
  if (!tcCols.includes('mentions'))
    db.exec("ALTER TABLE task_comments ADD COLUMN mentions TEXT NOT NULL DEFAULT '[]'");
  db.exec('CREATE INDEX IF NOT EXISTS idx_tc_parent ON task_comments(parent_comment_id)');
} catch(e) { console.error('[boot] task_comments new cols:', e.message); }

// ── Notifications (for @mentions, reminders, etc.) ───────────────────────
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      type        TEXT NOT NULL DEFAULT 'mention',
      title       TEXT NOT NULL DEFAULT '',
      body        TEXT NOT NULL DEFAULT '',
      entity_type TEXT,
      entity_id   TEXT,
      read_at     TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_ws   ON notifications(workspace_id);
  `);
} catch(e) { console.error('[boot] notifications table:', e.message); }

// FTS5 virtual table for full-text task search
try {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
      title, notes, description, work_for, assignees,
      content='tasks', content_rowid='rowid',
      tokenize='porter unicode61'
    );
    CREATE TRIGGER IF NOT EXISTS tasks_fts_ai AFTER INSERT ON tasks BEGIN
      INSERT INTO tasks_fts(rowid, title, notes, description, work_for, assignees)
      VALUES (new.rowid, new.title, COALESCE(new.notes,''), COALESCE(new.description,''), COALESCE(new.work_for,''), COALESCE(new.assignees,''));
    END;
    CREATE TRIGGER IF NOT EXISTS tasks_fts_ad AFTER DELETE ON tasks BEGIN
      INSERT INTO tasks_fts(tasks_fts, rowid, title, notes, description, work_for, assignees)
      VALUES ('delete', old.rowid, old.title, COALESCE(old.notes,''), COALESCE(old.description,''), COALESCE(old.work_for,''), COALESCE(old.assignees,''));
    END;
    CREATE TRIGGER IF NOT EXISTS tasks_fts_au AFTER UPDATE ON tasks BEGIN
      INSERT INTO tasks_fts(tasks_fts, rowid, title, notes, description, work_for, assignees)
      VALUES ('delete', old.rowid, old.title, COALESCE(old.notes,''), COALESCE(old.description,''), COALESCE(old.work_for,''), COALESCE(old.assignees,''));
      INSERT INTO tasks_fts(rowid, title, notes, description, work_for, assignees)
      VALUES (new.rowid, new.title, COALESCE(new.notes,''), COALESCE(new.description,''), COALESCE(new.work_for,''), COALESCE(new.assignees,''));
    END;
  `);
  // Rebuild FTS index from existing data (idempotent)
  db.exec("INSERT OR IGNORE INTO tasks_fts(tasks_fts) VALUES('rebuild')");
} catch(e) { console.error('[boot] FTS5 setup:', e.message); }

module.exports = db;
