/** Field encryption (AES-256-GCM), password hashing (scrypt), TOTP two-step sign-in and session tokens. */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

const key = () => Buffer.from(config.dataKey, 'hex');

export function encrypt(value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}
export function decrypt(blob) {
  const [v, iv, tag, data] = blob.split('.');
  if (v !== 'v1') throw new Error('Unknown encryption format');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'));
}
/** Keyed hash for duplicate checks without storing contact details in clear. */
export const lookupHash = (v) => (v ? createHmac('sha256', key()).update(`lookup:${v}`).digest('hex') : null);
export const normEmail = (e) => (e ? String(e).trim().toLowerCase() : null);
export const normPhone = (p) => { const d = p ? String(p).replace(/\D/g, '') : ''; return d.length >= 7 ? d.slice(-10) : null; };

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(pw, salt, 64).toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(pw, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}
/** At least 12 characters with letters and a number or symbol. */
export const strongPassword = (pw) => typeof pw === 'string' && pw.length >= 12 && /[a-z]/i.test(pw) && /[^a-z]/i.test(pw);

// ---- TOTP (RFC 6238, 30-second steps, 6 digits, SHA-1 — what authenticator apps use)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const bytes = randomBytes(20); let bits = ''; let out = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(ch); if (v < 0) continue; bits += v.toString(2).padStart(5, '0'); }
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totp(secret, at = Date.now(), step = 0) {
  const counter = Math.floor(at / 30000) + step;
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', b32decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}
/** Accepts the current code and one step either side (clock drift). */
export const verifyTotp = (secret, code) => /^\d{6}$/.test(String(code || '')) && [-1, 0, 1].some((s) => totp(secret, Date.now(), s) === String(code));
export const totpUri = (secret, email) => `otpauth://totp/${encodeURIComponent(`GO EB5 CRM:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('GO EB5 CRM')}`;

export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (t) => createHash('sha256').update(t).digest('hex');
