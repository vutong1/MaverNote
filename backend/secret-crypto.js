/**
 * Shared AES-256-GCM encryption for secrets stored at rest (DB rows, JSON blobs).
 * Same construction as telegram-connector.js token encryption, but keyed
 * independently so the two can rotate separately.
 *
 * Key material: SECRET_ENCRYPTION_KEY, or JWT_SECRET when unset (see secrets.js).
 * Format: base64( iv[12] | authTag[16] | ciphertext ).
 */
const crypto = require('crypto');

const { SECRET_ENCRYPTION_KEY: KEY_MATERIAL } = require('./secrets');
const KEY = crypto.createHash('sha256').update(KEY_MATERIAL).digest();

function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

/** Returns the plaintext, or null when the payload is corrupt or the key changed. */
function decryptSecret(b64) {
  try {
    const buf = Buffer.from(String(b64), 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

module.exports = { encryptSecret, decryptSecret };
