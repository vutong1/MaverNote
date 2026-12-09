const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('node:util');
const { connectionString, useLocalDatabase, localDataDir } = require('./database-config');
const { dumpLocalDatabase } = require('./database');

const execFileAsync = promisify(execFile);
const BACKUP_DIR = path.join(process.env.DATA_DIR ?? (useLocalDatabase ? localDataDir : __dirname), 'backups');
const MAX_BACKUPS = 7;
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** First scheduled backup after boot (ms). Default 2m so the admin UI is not empty for 24h. Set 0 to skip delayed first run. */
const BACKUP_INITIAL_DELAY_MS = Math.max(0, parseInt(process.env.BACKUP_INITIAL_DELAY_MS ?? '120000', 10) || 0);

const ENCRYPTION_KEY_HEX = process.env.BACKUP_ENCRYPTION_KEY || '';
const ENCRYPT = ENCRYPTION_KEY_HEX.length === 64 && /^[0-9a-fA-F]{64}$/.test(ENCRYPTION_KEY_HEX);

if (ENCRYPT) console.log('[Backup] Encryption enabled (AES-256-GCM)');
else if (ENCRYPTION_KEY_HEX) console.warn('[Backup] BACKUP_ENCRYPTION_KEY is set but is not 64 hex chars — encryption DISABLED.');

function encryptBuffer(plainBuf) {
  const key = Buffer.from(ENCRYPTION_KEY_HEX, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]);
}

async function dumpPostgres() {
  const pgDumpBin = process.env.PG_DUMP_PATH || 'pg_dump';
  const dumpArgs = ['--format=custom', '--no-owner', '--no-privileges'];
  if (connectionString) dumpArgs.push(connectionString);
  try {
    const { stdout } = await execFileAsync(pgDumpBin, dumpArgs, {
      maxBuffer: 256 * 1024 * 1024, encoding: 'buffer', timeout: 600000,
    });
    return stdout;
  } catch (err) {
    const message = err.code === 'ENOENT'
      ? 'pg_dump is not installed or not in PATH. Backups are not supported in this environment.'
      : err.stderr?.toString() || `pg_dump failed (${err.code || err.signal || 'unknown error'}).`;
    throw new Error(message);
  }
}

async function runBackup() {
  const dump = useLocalDatabase ? await dumpLocalDatabase() : await dumpPostgres();
  const timestamp = new Date().toISOString().replace('T', '_').replace(/[:.]/g, '-').replace('Z', '');
  const ext = ENCRYPT ? '.sql.enc' : '.sql';
  const backupPath = path.join(BACKUP_DIR, `taskmanager_backup_${timestamp}${ext}`);
  const tmpPath = backupPath + '.tmp';

  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmpPath, ENCRYPT ? encryptBuffer(dump) : dump, { mode: 0o600 });
    // Publish the backup only after it has been written completely.
    fs.renameSync(tmpPath, backupPath);
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch (_) {}
    throw err;
  }
  console.log(`[Backup] Successfully saved to: ${backupPath}`);
  cleanupOldBackups();
  return backupPath;
}

function cleanupOldBackups() {
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('taskmanager_backup_') && /\.(sql|sql\.enc|db|db\.enc)$/.test(f))
      .sort((a, b) => b.localeCompare(a));
    if (files.length > MAX_BACKUPS) {
      files.slice(MAX_BACKUPS).forEach(file => {
        try { fs.unlinkSync(path.join(BACKUP_DIR, file)); console.log(`[Backup] Cleaned up old backup: ${file}`); }
        catch (e) { console.error(`[Backup] Failed to delete ${file}:`, e); }
      });
    }
  } catch (err) { console.error('[Backup] Cleanup error:', err); }
}

let _backupRunning = false;

function startAutoBackup() {
  console.log(
    `[boot] Auto-backup scheduler started (first run in ${BACKUP_INITIAL_DELAY_MS}ms, then every 24h; max retention: ${MAX_BACKUPS}, encrypted: ${ENCRYPT})`
  );

  const runScheduled = () => {
    if (_backupRunning) {
      console.warn('[Backup] Previous backup still running, skipping');
      return;
    }
    _backupRunning = true;
    console.log('[Backup] Running scheduled backup...');
    runBackup()
      .catch(err => console.error('[Backup] Scheduled backup failed:', err))
      .finally(() => { _backupRunning = false; });
  };

  let intervalStarted = false;
  const startInterval = () => {
    if (intervalStarted) return;
    intervalStarted = true;
    setInterval(runScheduled, BACKUP_INTERVAL_MS);
  };

  if (BACKUP_INITIAL_DELAY_MS > 0) {
    setTimeout(() => {
      runScheduled();
      startInterval();
    }, BACKUP_INITIAL_DELAY_MS);
  } else {
    runScheduled();
    startInterval();
  }
}

module.exports = { runBackup, startAutoBackup, BACKUP_DIR };
