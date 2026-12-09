const fs = require('node:fs/promises');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { tryLock } = require('fs-native-extensions');
const { types } = require('pg');
const { prepareValue } = require('pg/lib/utils');

// Look up codecs by the type OIDs PostgreSQL reports for each statement.
const queryOptions = {
  parsers: new Proxy({}, { get: (_, oid) => types.getTypeParser(Number(oid)) }),
  serializers: new Proxy({}, { get: () => prepareValue }),
};

function withRowCount(result) {
  return { ...result, rowCount: result.rowCount ?? null };
}

function createLocalDatabase(dataDir) {
  let database;
  let lockFile;
  let pending = Promise.resolve();
  let closing;

  // A SQL dump uses the same PostgreSQL session as queries and transactions.
  function enqueue(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  async function open() {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    // Keep the OS lock until the database closes or the process exits.
    const file = await fs.open(path.join(dataDir, '.pglite.lock'), 'a+', 0o600);
    try {
      if (!tryLock(file.fd)) throw new Error(`Local database is already in use: ${dataDir}`);
      database = await PGlite.create(path.join(dataDir, 'postgres'));
      lockFile = file;
      console.log(`[db] Using local PostgreSQL data in ${dataDir}`);
    } catch (err) {
      await file.close();
      throw err;
    }
  }

  async function query(connection, sql, params = []) {
    try {
      if (params.length) return withRowCount(await connection.query(sql, params, queryOptions));
      // Match pg's result shape for simple queries, including migration batches.
      const results = await connection.exec(sql, queryOptions);
      if (results.length > 1) return results.map(withRowCount);
      return withRowCount(results[0] ?? { rows: [] });
    } catch (err) {
      // The backend also logs database errors. Keep driver diagnostics and SQLSTATE.
      delete err.params;
      delete err.query;
      delete err.queryOptions;
      throw err;
    }
  }

  function withDatabase(operation) {
    if (closing) return Promise.reject(new Error('Local database is shutting down'));
    return enqueue(async () => {
      if (!database) await open();
      return operation(database);
    });
  }

  return {
    query: (sql, params) => withDatabase((db) => query(db, sql, params)),
    transaction: (fn) => withDatabase((db) =>
      db.transaction((tx) => fn({ query: (sql, params) => query(tx, sql, params) }))),
    dump: () => withDatabase(async (db) => {
      const { pgDump } = require('@electric-sql/pglite-tools');
      const dump = await pgDump({ pg: db, args: ['--no-owner', '--no-privileges'] });
      // transaction_timeout was introduced after PostgreSQL 16 (Docker Compose).
      const sql = (await dump.text()).replace(/^SET transaction_timeout = 0;$/m,
        `SELECT pg_catalog.set_config('transaction_timeout', '0', false)
WHERE pg_catalog.current_setting('transaction_timeout', true) IS NOT NULL;`);
      return Buffer.from(sql, 'utf8');
    }),
    end() {
      closing ??= enqueue(async () => {
        if (!database) return;
        await database.close();
        await lockFile.close();
      });
      return closing;
    },
  };
}

module.exports = { createLocalDatabase };
