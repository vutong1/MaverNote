const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./database');

const BACKUP_DIR = path.join(process.env.DATA_DIR ?? __dirname, 'backups');
const MAX_BACKUPS = 7;
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

// AES-256-GCM encryption: key must be a 32-byte (64 hex chars) string from env.
// If not set, backups are stored unencrypted (existing behaviour, no regression).
const ENCRYPTION_KEY_HEX = process.env.BACKUP_ENCRYPTION_KEY || '';
const ENCRYPT = ENCRYPTION_KEY_HEX.length === 64;

if (ENCRYPT) {
  console.log('[Backup] Encryption enabled (AES-256-GCM)');
} else if (ENCRYPTION_KEY_HEX) {
  console.warn('[Backup] BACKUP_ENCRYPTION_KEY is set but is not 64 hex chars — encryption DISABLED. Provide a valid 32-byte hex key.');
}

/**
 * Encrypt `plainBuf` with AES-256-GCM.
 * Output layout: 12-byte IV | 16-byte auth-tag | ciphertext
 */
function encryptBuffer(plainBuf) {
  const key = Buffer.from(ENCRYPTION_KEY_HEX, 'hex');
  const iv  = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]);
}

function runBackup() {
  return new Promise((resolve, reject) => {
    try {
      if (!fs.existsSync(BACKUP_DIR)) {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
      }

      const timestamp = new Date()
        .toISOString()
        .replace(/T/, '_')
        .replace(/:/g, '-')
        .split('.')[0];

      const ext = ENCRYPT ? '.db.enc' : '.db';
      const backupPath = path.join(BACKUP_DIR, `taskmanager_backup_${timestamp}${ext}`);

      // SQLite online backup safely copies without halting operations
      db.backup(backupPath + '.tmp')
        .then(() => {
          if (ENCRYPT) {
            const plain = fs.readFileSync(backupPath + '.tmp');
            const encrypted = encryptBuffer(plain);
            fs.writeFileSync(backupPath, encrypted);
            fs.unlinkSync(backupPath + '.tmp'); // remove plaintext temp
          } else {
            fs.renameSync(backupPath + '.tmp', backupPath);
          }
          console.log(`[Backup] Successfully saved to: ${backupPath}`);
          cleanupOldBackups();
          resolve(backupPath);
        })
        .catch((err) => {
          // Clean up temp file on error
          try { if (fs.existsSync(backupPath + '.tmp')) fs.unlinkSync(backupPath + '.tmp'); } catch (_) {}
          console.error('[Backup] Failed to create database backup:', err);
          reject(err);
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
      .filter((file) => file.startsWith('taskmanager_backup_') && (file.endsWith('.db') || file.endsWith('.db.enc')))
      .sort((a, b) => b.localeCompare(a)); // Sort descending (newest first)

    if (files.length > MAX_BACKUPS) {
      const toDelete = files.slice(MAX_BACKUPS);
      toDelete.forEach((file) => {
        const filePath = path.join(BACKUP_DIR, file);
        try {
          fs.unlinkSync(filePath);
          console.log(`[Backup] Cleaned up old backup: ${file}`);
        } catch (e) {
          console.error(`[Backup] Failed to delete old backup ${file}:`, e);
        }
      });
    }
  } catch (err) {
    console.error('[Backup] Failed during old backup cleanup:', err);
  }
}

function startAutoBackup() {
  console.log(`[boot] Auto-backup scheduler started (interval: 24h, max retention: ${MAX_BACKUPS}, encrypted: ${ENCRYPT})`);
  setInterval(() => {
    console.log('[Backup] Running scheduled daily backup...');
    runBackup().catch((err) => console.error('[Backup] Scheduled backup failed:', err));
  }, BACKUP_INTERVAL_MS);
}

module.exports = {
  startAutoBackup,
  runBackup,
};


const BACKUP_DIR = path.join(process.env.DATA_DIR ?? __dirname, 'backups');
const MAX_BACKUPS = 7;
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

function runBackup() {
  return new Promise((resolve, reject) => {
    try {
      if (!fs.existsSync(BACKUP_DIR)) {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
      }

      const timestamp = new Date()
        .toISOString()
        .replace(/T/, '_')
        .replace(/:/g, '-')
        .split('.')[0];
      
      const backupPath = path.join(BACKUP_DIR, `taskmanager_backup_${timestamp}.db`);

      // SQLite online backup safely copies without halting operations
      db.backup(backupPath)
        .then(() => {
          console.log(`[Backup] Successfully saved database to: ${backupPath}`);
          cleanupOldBackups();
          resolve(backupPath);
        })
        .catch((err) => {
          console.error('[Backup] Failed to create database backup:', err);
          reject(err);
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
      .filter((file) => file.startsWith('taskmanager_backup_') && file.endsWith('.db'))
      .sort((a, b) => b.localeCompare(a)); // Sort descending (newest first)

    if (files.length > MAX_BACKUPS) {
      const toDelete = files.slice(MAX_BACKUPS);
      toDelete.forEach((file) => {
        const filePath = path.join(BACKUP_DIR, file);
        try {
          fs.unlinkSync(filePath);
          console.log(`[Backup] Cleaned up old backup: ${file}`);
        } catch (e) {
          console.error(`[Backup] Failed to delete old backup ${file}:`, e);
        }
      });
    }
  } catch (err) {
    console.error('[Backup] Failed during old backup cleanup:', err);
  }
}

function startAutoBackup() {
  console.log(`[boot] Auto-backup scheduler started (interval: 24h, max retention: ${MAX_BACKUPS})`);
  setInterval(() => {
    console.log('[Backup] Running scheduled daily backup...');
    runBackup().catch((err) => console.error('[Backup] Scheduled backup failed:', err));
  }, BACKUP_INTERVAL_MS);
}

module.exports = {
  startAutoBackup,
  runBackup
};
