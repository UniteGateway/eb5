/**
 * Fills a SEPARATE demo database with fictional records, every one labelled "DEMO". Refuses unless the database name contains "demo".
 *   DATABASE_URL=postgres://…/goeb5_demo npm run demo
 * Demo sign-ins (password Demo-password-2026): manager@demo.goeb5.example, consultant@demo.goeb5.example, viewer@demo.goeb5.example,
 * admin@demo.goeb5.example (sets up two-step sign-in on first sign-in).
 */
import { config } from './config.js';
import { openDb } from './db.js';
import { hashPassword } from './security.js';
import { addActivity, registerLead } from './leads.js';

const dbName = (() => { try { return new URL(config.databaseUrl).pathname.slice(1); } catch { return ''; } })();
if (!/demo/i.test(dbName)) { console.error(`Refusing: the database name must contain "demo" (got "${dbName}"). Demo data never goes into the live database.`); process.exit(1); }
const db = openDb();
await db.ready();
if ((await db.one('select count(*) as n from leads')).n) { console.log('Demo database already has data.'); await db.end(); process.exit(0); }
const PW = 'Demo-password-2026';
const ids = {};
for (const [k, email, name, role] of [['admin', 'admin@demo.goeb5.example', 'DEMO Admin', 'admin'], ['manager', 'manager@demo.goeb5.example', 'DEMO Priya Manager', 'manager'], ['consultant', 'consultant@demo.goeb5.example', 'DEMO Arun Consultant', 'consultant'], ['viewer', 'viewer@demo.goeb5.example', 'DEMO Read-only', 'viewer']])
  ids[k] = (await db.run('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?) returning id', email, name, role, hashPassword(PW))).id;

const people = [
  ['DEMO Rohan Kapoor', 'India', 'Mumbai', 'website', 3, 'high'], ['DEMO Ananya Reddy', 'India', 'Hyderabad', 'application', 5, 'high'], ['DEMO Vikram Shah', 'India', 'Ahmedabad', 'referral', 0, 'normal'],
  ['DEMO Meera Nair', 'India', 'Kochi', 'event', 1, 'normal'], ['DEMO Tran Minh', 'Vietnam', 'Ho Chi Minh City', 'website', 2, 'normal'], ['DEMO Chidi Okafor', 'Nigeria', 'Lagos', 'website', 4, 'normal'],
  ['DEMO Fatima Al Mansoori', 'United Arab Emirates', 'Dubai', 'referral', 6, 'high'], ['DEMO Li Wei', 'China', 'Shanghai', 'import', 0, 'low'], ['DEMO Sanjay Gupta', 'India', 'Delhi', 'manual', 8, 'normal'],
  ['DEMO Grace Wanjiru', 'Kenya', 'Nairobi', 'event', 15, 'low'], ['DEMO Arjun Mehta', 'India', 'Pune', 'application', 11, 'high'], ['DEMO Kavya Iyer', 'India', 'Chennai', 'website', 3, 'normal'],
];
await db.tx(async (t) => {
  for (const [i, [name, country, city, source, stage, priority]] of people.entries()) {
    const slug = name.replace(/^DEMO /, '').toLowerCase().replace(/\W+/g, '.');
    const r = await registerLead(t, { fullName: name, country, city, email: `${slug}@example.com`, phone: `+91 90000 ${String(10000 + i).slice(-5)}`, readiness: ['Exploring', 'Funds identified', 'Funds ready'][i % 3],
      timeline: ['Within 3 months', '3–6 months', '6–12 months'][i % 3], contactPref: ['WhatsApp', 'Email', 'Video call'][i % 3], priority, ownerId: i % 3 === 2 ? ids.consultant : ids.manager }, { source, userId: ids.manager });
    await t.run('update leads set stage = ?, follow_up_on = current_date + ?::int, closed_reason = ? where id = ?', stage, (i % 5) - 2, stage === 15 ? 'DEMO: not ready to invest this year' : null, r.id);
    if (stage) await addActivity(t, r.id, 'stage', `New Inquiry → stage ${stage + 1} (DEMO history)`, ids.manager);
    if (stage >= 3) await t.run("insert into consultations (lead_id, scheduled_at, timezone, mode, meeting_link, consultant_id, status, outcome, created_by) values (?, now() + ?::int * interval '1 day', 'Asia/Kolkata', 'Video call', 'https://meet.example.com/demo', ?, ?, ?, ?)",
      r.id, stage >= 4 ? -i : i, ids.consultant, stage >= 4 ? 'completed' : 'scheduled', stage >= 4 ? 'DEMO: discussed eligibility questions and source of funds; attorney review recommended.' : null, ids.manager);
  }
});
await db.end();
console.log(`Demo database ready. Sign in at ${config.baseUrl}/crm with manager@demo.goeb5.example / ${PW} (all names are labelled DEMO).`);
