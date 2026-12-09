const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const BACKUP_DIR = path.join(process.env.DATA_DIR ?? __dirname, 'backups');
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

function runBackup() {
  return new Promise((resolve, reject) => {
    try {
      if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
      const timestamp = new Date().toISOString().replace(/T/, '_').replace(/:/g, '-').split('.')[0];
      const ext = ENCRYPT ? '.sql.enc' : '.sql';
      const backupPath = path.join(BACKUP_DIR, `taskmanager_backup_${timestamp}${ext}`);
      const tmpPath = backupPath + '.tmp';

      // Without DATABASE_URL, pg_dump reads PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
      const dbUrl = (process.env.DATABASE_URL && String(process.env.DATABASE_URL).trim()) || '';
      const pgDumpBin = process.env.PG_DUMP_PATH || 'pg_dump';
      const dumpArgs = ['--format=custom', '--no-owner', '--no-privileges'];
      if (dbUrl) dumpArgs.push(dbUrl);

      execFile(pgDumpBin, dumpArgs, { maxBuffer: 256 * 1024 * 1024, encoding: 'buffer', timeout: 600000 }, (err, stdout, stderr) => {
        if (err) {
          let errMsg = (stderr && stderr.toString()) || err.message;
          if (err.code === 'ENOENT') {
            errMsg = 'pg_dump is not installed or not in PATH. Backups are not supported in this environment.';
          }
          console.error('[Backup] pg_dump failed:', errMsg);
          // Clean up incomplete tmp file if it exists
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
          return reject(new Error(errMsg));
        }
        try {
          const dumpBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
          if (ENCRYPT) {
            const encrypted = encryptBuffer(dumpBuf);
            fs.writeFileSync(tmpPath, encrypted);
          } else {
            fs.writeFileSync(tmpPath, dumpBuf);
          }
          // Atomic rename: only visible to readers once fully written
          fs.renameSync(tmpPath, backupPath);
          console.log(`[Backup] Successfully saved to: ${backupPath}`);
          cleanupOldBackups();
          resolve(backupPath);
        } catch (writeErr) {
          console.error('[Backup] Write error:', writeErr);
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
          reject(writeErr);
        }
      });
    } catch (err) {
      console.error('[Backup] Unexpected error during backup:', err);
      reject(err);
    }
  });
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
