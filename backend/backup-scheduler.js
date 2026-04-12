const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const BACKUP_DIR = path.join(process.env.DATA_DIR ?? __dirname, 'backups');
const MAX_BACKUPS = 7;
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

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

      const dbUrl = process.env.DATABASE_URL || 'postgresql://mavernote:mavernote@postgres:5432/mavernote';
      const pgDumpBin = process.env.PG_DUMP_PATH || 'pg_dump';

      execFile(pgDumpBin, ['--format=custom', '--no-owner', '--no-privileges', dbUrl], { maxBuffer: 256 * 1024 * 1024, encoding: 'buffer', timeout: 600000 }, (err, stdout, stderr) => {
        if (err) {
          console.error('[Backup] pg_dump failed:', (stderr && stderr.toString()) || err.message);
          // Clean up incomplete tmp file if it exists
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
          return reject(err);
        }
        try {
          const dumpBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
          if (ENCRYPT) {
            const encrypted = encryptBuffer(dumpBuf);
            fs.writeFileSync(backupPath, encrypted);
          } else {
            fs.writeFileSync(backupPath, dumpBuf);
          }
          console.log(`[Backup] Successfully saved to: ${backupPath}`);
          cleanupOldBackups();
          resolve(backupPath);
        } catch (writeErr) {
          console.error('[Backup] Write error:', writeErr);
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
      .filter(f => f.startsWith('taskmanager_backup_') && (f.endsWith('.sql') || f.endsWith('.sql.enc')))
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
  console.log(`[boot] Auto-backup scheduler started (interval: 24h, max retention: ${MAX_BACKUPS}, encrypted: ${ENCRYPT})`);
  setInterval(() => {
    if (_backupRunning) { console.warn('[Backup] Previous backup still running, skipping'); return; }
    _backupRunning = true;
    console.log('[Backup] Running scheduled daily backup...');
    runBackup()
      .catch(err => console.error('[Backup] Scheduled backup failed:', err))
      .finally(() => { _backupRunning = false; });
  }, BACKUP_INTERVAL_MS);
}

module.exports = { runBackup, startAutoBackup, BACKUP_DIR };
