import { createHash, pbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import bcrypt from 'bcrypt';

const derive = promisify(pbkdf2);
const longPrefix = 'bcrypt-sha384-v1$';
const nativeHash = /^\$2[ab]\$(?:0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/;

export function legacyHash(stored) {
  if (typeof stored !== 'string') return null;
  const match = /^pbkdf2-sha256\$([1-9]\d{0,5})\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/.exec(stored);
  if (!match) return null;
  const iterations = Number(match[1]);
  if (iterations > 100000 && iterations !== 310000) return null;
  const salt = Buffer.from(match[2], 'base64url');
  const digest = Buffer.from(match[3], 'base64url');
  if (salt.toString('base64url') !== match[2] || digest.toString('base64url') !== match[3]) return null;
  return { iterations, salt, digest };
}

export function supportedHash(stored) {
  return typeof stored === 'string' && (nativeHash.test(stored) ||
    (stored.startsWith(longPrefix) && nativeHash.test(stored.slice(longPrefix.length))) || Boolean(legacyHash(stored)));
}

function fullPasswordInput(password) {
  return createHash('sha384').update('zhejiang-exams/password/v1\0').update(password, 'utf8').digest('base64');
}

export async function verifyPassword(password, stored) {
  const legacy = legacyHash(stored);
  if (legacy) {
    const actual = await derive(password, legacy.salt, legacy.iterations, 32, 'sha256');
    if (!timingSafeEqual(actual, legacy.digest)) return { valid: false };
    const long = Buffer.byteLength(password) > 72;
    const hash = await bcrypt.hash(long ? fullPasswordInput(password) : password, 12);
    return { valid: true, upgrade: long ? longPrefix + hash : hash };
  }
  if (stored.startsWith(longPrefix)) {
    return { valid: await bcrypt.compare(fullPasswordInput(password), stored.slice(longPrefix.length)) };
  }
  return { valid: Buffer.byteLength(password) <= 72 && await bcrypt.compare(password, stored) };
}
