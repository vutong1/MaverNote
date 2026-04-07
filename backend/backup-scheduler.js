const fs = require('fs');
const path = require('path');
const db = require('./database');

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
