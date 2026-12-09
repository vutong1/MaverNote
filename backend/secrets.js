/**
 * Server secrets, read once from the environment.
 *
 * Secrets never fall back to a value written in the source code. The
 * repository is public, so a built-in default would let anyone sign login
 * tokens or decrypt stored API keys on a server that forgot to set one.
 */
require('dotenv').config();
const crypto = require('crypto');

const MIN_LENGTH = 32;
const HINT = 'Generate one with: openssl rand -hex 32';

// Defaults that earlier versions of MaverNote shipped in source code.
const PUBLIC_DEFAULTS = new Set([
  'mavernote-jwt-secret-change-me',
  'mavernote-secret-dev-key-change-me',
  'mavernote-telegram-dev-key-change-me',
]);

function readSecret(name, { required = false } = {}) {
  const value = process.env[name];
  if (value == null || String(value).trim() === '') {
    if (required) throw new Error(`[SECURITY FATAL] ${name} is not set. ${HINT}`);
    return null;
  }
  if (PUBLIC_DEFAULTS.has(String(value).trim())) {
    throw new Error(`[SECURITY FATAL] ${name} uses a publicly known default value. ${HINT}`);
  }
  if (String(value).length < MIN_LENGTH) {
    console.warn(`[SECURITY WARNING] ${name} is only ${String(value).length} characters. Use at least ${MIN_LENGTH} random characters. ${HINT}`);
  }
  return String(value);
}

const JWT_SECRET = readSecret('JWT_SECRET', { required: true });

/** Compares two strings in constant time. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

module.exports = {
  JWT_SECRET,
  // Encryption keys default to JWT_SECRET, as in earlier versions, so data
  // already encrypted on a correctly configured server stays readable.
  SECRET_ENCRYPTION_KEY: readSecret('SECRET_ENCRYPTION_KEY') || JWT_SECRET,
  TELEGRAM_TOKEN_KEY: readSecret('TELEGRAM_TOKEN_KEY') || JWT_SECRET,
  AUTH_TOKEN: readSecret('AUTH_TOKEN'),
  BACKUP_TOKEN: readSecret('BACKUP_TOKEN'),
  safeEqual,
};
