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

module.exports = db;
