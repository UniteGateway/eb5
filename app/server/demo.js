/**
 * Fills a SEPARATE demo database with fictional records, every one labelled "DEMO". Never run against the live database.
 *   DB_FILE=data/demo.db npm run demo
 * Demo sign-ins (password Demo-password-2026): admin@demo.goeb5.example (admin; two-step set-up on first sign-in), manager@demo.goeb5.example, consultant@demo.goeb5.example, viewer@demo.goeb5.example
 */
import { config } from './config.js';
import { openDb, tx } from './db.js';
import { hashPassword } from './security.js';
import { registerLead, addActivity } from './leads.js';

if (!/demo/i.test(config.dbFile)) { console.error(`Refusing: DB_FILE must contain "demo" (got ${config.dbFile}). Demo data never goes into the live database.`); process.exit(1); }
const db = openDb();
if (db.prepare('select count(*) as n from leads').get().n) { console.log('Demo database already has data.'); process.exit(0); }
const PW = 'Demo-password-2026';
const ids = {};
for (const [k, email, name, role] of [['admin', 'admin@demo.goeb5.example', 'DEMO Admin', 'admin'], ['manager', 'manager@demo.goeb5.example', 'DEMO Priya Manager', 'manager'], ['consultant', 'consultant@demo.goeb5.example', 'DEMO Arun Consultant', 'consultant'], ['viewer', 'viewer@demo.goeb5.example', 'DEMO Read-only', 'viewer']])
  ids[k] = Number(db.prepare('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?)').run(email, name, role, hashPassword(PW)).lastInsertRowid);

const people = [
  ['DEMO Rohan Kapoor', 'India', 'Mumbai', 'website', 3, 'high'], ['DEMO Ananya Reddy', 'India', 'Hyderabad', 'application', 5, 'high'], ['DEMO Vikram Shah', 'India', 'Ahmedabad', 'referral', 0, 'normal'],
  ['DEMO Meera Nair', 'India', 'Kochi', 'event', 1, 'normal'], ['DEMO Tran Minh', 'Vietnam', 'Ho Chi Minh City', 'website', 2, 'normal'], ['DEMO Chidi Okafor', 'Nigeria', 'Lagos', 'website', 4, 'normal'],
  ['DEMO Fatima Al Mansoori', 'United Arab Emirates', 'Dubai', 'referral', 6, 'high'], ['DEMO Li Wei', 'China', 'Shanghai', 'import', 0, 'low'], ['DEMO Sanjay Gupta', 'India', 'Delhi', 'manual', 8, 'normal'],
  ['DEMO Grace Wanjiru', 'Kenya', 'Nairobi', 'event', 15, 'low'], ['DEMO Arjun Mehta', 'India', 'Pune', 'application', 11, 'high'], ['DEMO Kavya Iyer', 'India', 'Chennai', 'website', 3, 'normal'],
];
tx(db, () => {
  people.forEach(([name, country, city, source, stage, priority], i) => {
    const slug = name.replace(/^DEMO /, '').toLowerCase().replace(/\W+/g, '.');
    const r = registerLead(db, { fullName: name, country, city, email: `${slug}@example.com`, phone: `+91 90000 ${String(10000 + i).slice(-5)}`, readiness: ['Exploring', 'Funds identified', 'Funds ready'][i % 3],
      timeline: ['Within 3 months', '3–6 months', '6–12 months'][i % 3], contactPref: ['WhatsApp', 'Email', 'Video call'][i % 3], priority, ownerId: i % 3 === 2 ? ids.consultant : ids.manager }, { source, userId: ids.manager });
    db.prepare("update leads set stage = ?, follow_up_on = date('now', ?), closed_reason = ? where id = ?").run(stage, `${(i % 5) - 2} days`, stage === 15 ? 'DEMO: not ready to invest this year' : null, r.id);
    if (stage) addActivity(db, r.id, 'stage', `New Inquiry → stage ${stage + 1} (DEMO history)`, ids.manager);
    if (stage >= 3) db.prepare("insert into consultations (lead_id, scheduled_at, timezone, mode, meeting_link, consultant_id, status, outcome, created_by) values (?, strftime('%Y-%m-%dT%H:%M:00.000Z', 'now', ?), 'Asia/Kolkata', 'Video call', 'https://meet.example.com/demo', ?, ?, ?, ?)")
      .run(r.id, stage >= 4 ? `-${i} days` : `+${i} days`, ids.consultant, stage >= 4 ? 'completed' : 'scheduled', stage >= 4 ? 'DEMO: discussed eligibility questions and source of funds; attorney review recommended.' : null, ids.manager);
  });
});
console.log(`Demo database ready at ${config.dbFile}. Sign in at ${config.baseUrl}/crm with manager@demo.goeb5.example / ${PW} (all names are labelled DEMO).`);
