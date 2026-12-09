const path = require('node:path');

const connectionString = process.env.DATABASE_URL?.trim() || undefined;
const pgConnectionVars = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSSLMODE'];
const useLocalDatabase = process.env.NODE_ENV !== 'production'
  && !connectionString
  && !pgConnectionVars.some((name) => process.env[name]?.trim());
const localDataDir = path.resolve(__dirname, process.env.LOCAL_DATA_DIR?.trim() || 'local-data');

module.exports = { connectionString, useLocalDatabase, localDataDir };
