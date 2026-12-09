const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createLocalDatabase } = require('./local-database');

test('local queries use the pg parameter and result types', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mavernote-db-test-'));
  const db = createLocalDatabase(directory);
  try {
    const { rows, rowCount } = await db.query(
      `SELECT $1::text AS label, $2::text[] AS tags, $3::bytea AS state,
              $4::numeric AS amount, 42::bigint AS count, INTERVAL '2 hours' AS duration`,
      [{ title: 'Đặng' }, ['Việt Nam', null, 'NULL', 'a,b'], Buffer.from([0, 255]), '1.2300'],
    );
    assert.equal(rowCount, 1);
    assert.equal(rows[0].label, '{"title":"Đặng"}');
    assert.deepEqual(rows[0].tags, ['Việt Nam', null, 'NULL', 'a,b']);
    assert.deepEqual(rows[0].state, Buffer.from([0, 255]));
    assert.equal(rows[0].amount, '1.2300');
    assert.equal(rows[0].count, '42');
    assert.equal(rows[0].duration.hours, 2);

    const batch = await db.query('CREATE TABLE sample (id INTEGER); SELECT * FROM sample;');
    assert.deepEqual(batch.map((result) => result.rowCount), [null, 0]);
    await assert.rejects(() => db.query('SELECT $1::boolean', [2]), (err) => {
      assert.equal(err.code, '22P02');
      assert.equal(err.params, undefined);
      return true;
    });
  } finally {
    await db.end();
    await rm(directory, { recursive: true, force: true });
  }
});

test('local storage rejects a second opener and exports portable SQL', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mavernote-db-test-'));
  const db = createLocalDatabase(directory);
  const second = createLocalDatabase(directory);
  const restored = await mkdtemp(path.join(tmpdir(), 'mavernote-db-restore-'));
  const restoreDb = createLocalDatabase(restored);
  try {
    await db.query('CREATE TABLE sample (name TEXT NOT NULL)');
    const name = 'Đặng\nSET transaction_timeout = 0;\nViệt Nam';
    await db.query('INSERT INTO sample VALUES ($1)', [name]);
    await assert.rejects(() => second.query('SELECT 1'), /Local database is already in use/);
    const dump = (await db.dump()).toString('utf8');
    assert.match(dump, /current_setting\('transaction_timeout', true\) IS NOT NULL/);
    await restoreDb.query(dump);
    await restoreDb.query('SET search_path TO public');
    assert.deepEqual((await restoreDb.query('SELECT name FROM sample')).rows, [{ name }]);
    await db.end();
    assert.deepEqual((await second.query('SELECT name FROM sample')).rows, [{ name }]);
  } finally {
    await Promise.all([db.end(), second.end(), restoreDb.end()]);
    await rm(directory, { recursive: true, force: true });
    await rm(restored, { recursive: true, force: true });
  }
});
