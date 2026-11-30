/**
 * Admin command line (uses DATABASE_URL — for Vercel, copy it from the Vercel project's environment variables).
 *   npm run migrate
 *   npm run create-user -- --email a@goeb5.com --name "A Person" --role admin
 * The password comes from the GOEB5_PASSWORD environment variable, or a strong one is generated and printed once.
 */
import { randomBytes } from 'node:crypto';
import { audit, openDb } from './db.js';
import { hashPassword, strongPassword } from './security.js';
import { ROLES } from './rules.js';

const [, , cmd, ...rest] = process.argv;
const arg = (k) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
const db = openDb();
try {
  await db.ready();
  if (cmd === 'migrate') { console.log('Database is up to date.'); }
  else if (cmd === 'create-user') {
    const email = arg('email')?.trim().toLowerCase(); const name = arg('name')?.trim(); const role = arg('role') || 'admin';
    if (!email || !/^\S+@\S+\.\S+$/.test(email) || !name || !ROLES.includes(role)) throw new Error('Give --email, --name and --role (admin, manager, consultant or viewer).');
    let password = process.env.GOEB5_PASSWORD; let generated = false;
    if (!password) { password = randomBytes(12).toString('base64url') + '7!'; generated = true; }
    if (!strongPassword(password)) throw new Error('Password must be at least 12 characters, with letters and a number or symbol.');
    if (await db.one('select 1 as x from users where lower(email) = ?', email)) throw new Error('That email already has an account.');
    const r = await db.run('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?) returning id', email, name, role, hashPassword(password));
    await audit(db, { action: 'user.created_cli', object: 'user', objectId: r.id, detail: { role } });
    console.log(`Created ${role} ${email}.`);
    if (generated) console.log(`Temporary password (shown once — change it after signing in): ${password}`);
    if (role === 'admin') console.log('Administrators set up an authenticator app (two-step sign-in) on first sign-in.');
  } else {
    console.log('Usage:\n  npm run migrate\n  npm run create-user -- --email you@goeb5.com --name "Your Name" --role admin|manager|consultant|viewer');
    process.exitCode = 1;
  }
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.end(); }
