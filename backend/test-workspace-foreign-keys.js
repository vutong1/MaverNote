const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const workspaceTables = ['categories', 'tasks', 'docs', 'tags'];

async function constraintStates(db) {
  const rows = await db.queryAll(`
    SELECT conname, convalidated FROM pg_constraint WHERE conname = ANY($1::text[])
  `, [workspaceTables.map((table) => `fk_${table}_workspace`)]);
  return Object.fromEntries(rows.map((row) => [row.conname, row.convalidated]));
}

test('workspace foreign keys migrate demo rows and preserve recoverable orphan IDs', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'mavernote-workspace-fk-test-'));
  Object.assign(process.env, {
    NODE_ENV: 'test', LOCAL_DATA_DIR: dataDir, DATABASE_URL: '',
    PGHOST: '', PGPORT: '', PGUSER: '', PGPASSWORD: '', PGDATABASE: '', PGSSLMODE: '',
    ADMIN_EMAIL: '', ADMIN_PASSWORD: '',
  });
  const db = require('./database');

  try {
    await db.initSchema();
    const valid = Object.fromEntries(workspaceTables.map((table) => [`fk_${table}_workspace`, true]));
    assert.deepEqual(await constraintStates(db), valid);

    const demo = await db.queryAll('SELECT id, title, category_id FROM tasks ORDER BY id');
    const demoCategories = await db.queryAll('SELECT id, name, parent_id FROM categories ORDER BY id');
    assert.equal(demo.length, 3);
    await db.execute("INSERT INTO workspaces (id, name, created_by) VALUES ('live', 'Live', 'owner')");
    await db.execute("INSERT INTO docs (id, title, workspace_id) VALUES ('doc', 'Document', 'live')");
    await db.execute("INSERT INTO tags (id, name, workspace_id) VALUES ('tag', 'Tag', 'live')");

    // Re-create the old layout, including docs and tags whose FKs had already been added.
    for (const table of ['categories', 'tasks']) {
      await db.execute(`ALTER TABLE ${table} DROP CONSTRAINT fk_${table}_workspace`);
      await db.execute(`UPDATE ${table} SET workspace_id = '' WHERE workspace_id IS NULL`);
    }
    for (const table of workspaceTables) {
      await db.execute(`ALTER TABLE ${table} ALTER COLUMN workspace_id SET NOT NULL,
        ALTER COLUMN workspace_id SET DEFAULT ''`);
    }
    await db.execute("UPDATE tasks SET assignees = 'Demo assignee' WHERE id = $1", [demo[0].id]);
    await db.execute("INSERT INTO tasks (id, title, workspace_id) VALUES ('parent', 'Parent', 'live')");
    await db.execute(`INSERT INTO tasks (id, title, assignees, workspace_id, parent_task_id)
      VALUES ('orphan', 'Recoverable', 'Example', '[]', 'parent')`);

    await db.initSchema();
    assert.deepEqual(await constraintStates(db), { ...valid, fk_tasks_workspace: false });
    assert.deepEqual(await db.queryAll('SELECT id, title, category_id FROM tasks WHERE workspace_id IS NULL ORDER BY id'), demo);
    assert.deepEqual(await db.queryAll(`
      SELECT id, name, parent_id FROM categories WHERE workspace_id IS NULL ORDER BY id
    `), demoCategories);
    assert.deepEqual(await db.queryOne("SELECT workspace_id, parent_task_id FROM tasks WHERE id = 'orphan'"), {
      workspace_id: '[]', parent_task_id: 'parent',
    });
    await assert.rejects(
      db.execute("INSERT INTO tasks (id, title, workspace_id) VALUES ('invalid', 'Invalid', 'missing')"),
      { code: '23503' },
    );
    assert.equal((await db.queryOne('SELECT workspace_id FROM task_assignees WHERE task_id = $1', [demo[0].id])).workspace_id, '');

    await db.execute("UPDATE tasks SET workspace_id = 'live' WHERE id = 'orphan'");
    await db.initSchema();
    assert.deepEqual(await constraintStates(db), valid);
    assert.equal((await db.queryOne("SELECT workspace_id FROM task_assignees WHERE task_id = 'orphan'")).workspace_id, 'live');

    await db.execute("DELETE FROM workspaces WHERE id = 'live'");
    for (const [table, id] of [['docs', 'doc'], ['tags', 'tag'], ['tasks', 'orphan']]) {
      assert.deepEqual(await db.queryOne(`SELECT workspace_id FROM ${table} WHERE id = $1`, [id]), { workspace_id: null });
    }
  } finally {
    await db.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});
