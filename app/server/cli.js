/**
 * Admin command line.
 *   npm run create-user -- --email a@goeb5.com --name "A Person" --role admin
 * The password comes from the GOEB5_PASSWORD environment variable, or a strong one is generated and printed once.
 */
import { randomBytes } from 'node:crypto';
import { audit, openDb } from './db.js';
import { hashPassword, strongPassword } from './security.js';
import { ROLES } from './rules.js';

const [, , cmd, ...rest] = process.argv;
const arg = (k) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };

if (cmd !== 'create-user') { console.log('Usage: npm run create-user -- --email you@goeb5.com --name "Your Name" --role admin|manager|consultant|viewer'); process.exit(1); }
const email = arg('email')?.trim().toLowerCase(); const name = arg('name')?.trim(); const role = arg('role') || 'admin';
if (!email || !/^\S+@\S+\.\S+$/.test(email) || !name || !ROLES.includes(role)) { console.error('Give --email, --name and --role (admin, manager, consultant or viewer).'); process.exit(1); }
let password = process.env.GOEB5_PASSWORD; let generated = false;
if (!password) { password = randomBytes(12).toString('base64url') + '7!'; generated = true; }
if (!strongPassword(password)) { console.error('Password must be at least 12 characters, with letters and a number or symbol.'); process.exit(1); }
const db = openDb();
if (db.prepare('select 1 from users where email = ?').get(email)) { console.error('That email already has an account.'); process.exit(1); }
const r = db.prepare('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?)').run(email, name, role, hashPassword(password));
audit(db, { action: 'user.created_cli', object: 'user', objectId: r.lastInsertRowid, detail: { role } });
console.log(`Created ${role} ${email}.`);
if (generated) console.log(`Temporary password (shown once — change it after signing in): ${password}`);
if (role === 'admin') console.log('Administrators set up an authenticator app (two-step sign-in) on first sign-in.');
