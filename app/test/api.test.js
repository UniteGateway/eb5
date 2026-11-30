/** End-to-end API tests on an in-memory database: public forms, team inbox notices, sign-in with MFA, roles, leads, import/export, consultations, tasks. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATA_KEY = 'a'.repeat(64);
process.env.NOTIFY_EMAIL = 'info@goeb5.com';
process.env.LOGIN_RATE_LIMIT = '200';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/goeb5_test';
const pg = (await import('pg')).default;
const { openDb } = await import('../server/db.js');
const { createApp } = await import('../server/index.js');
const { hashPassword, totp } = await import('../server/security.js');

let server; let base; let db;
const PW = 'Correct-horse-42';
before(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
  await c.query('drop schema public cascade; create schema public;'); await c.end(); // fresh test database every run
  db = openDb(); await db.ready();
  for (const [email, name, role] of [['admin@goeb5.test', 'Asha Admin', 'admin'], ['manager@goeb5.test', 'Manoj Manager', 'manager'], ['consult@goeb5.test', 'Chitra Consultant', 'consultant'], ['viewer@goeb5.test', 'Vik Viewer', 'viewer']])
    await db.run('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?)', email, name, role, hashPassword(PW));
  server = createApp(db).listen(0); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await db?.end(); });

const call = async (method, path, { body, cookie, csrf = true } = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(csrf && method !== 'GET' ? { 'X-GOEB5': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* csv or html */ }
  return { status: r.status, json, text, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
async function login(email) {
  const r = await call('POST', '/api/crm/login', { body: { email, password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  if (r.json.next === 'mfa_setup') {
    const s = await call('POST', '/api/crm/mfa/setup', { cookie: r.cookie });
    assert.equal((await call('POST', '/api/crm/mfa/enable', { cookie: r.cookie, body: { code: totp(s.json.secret) } })).status, 200);
  } else if (r.json.next === 'mfa') {
    const secret = (await db.one('select totp_secret from users where email = ?', email)).totp_secret;
    assert.equal((await call('POST', '/api/crm/login/mfa', { cookie: r.cookie, body: { code: totp(secret) } })).status, 200);
  }
  return r.cookie;
}
const application = { fullName: 'Lakshmi Iyer', personal: { dateOfBirth: '1979-02-02', nationality: 'India', countryOfResidence: 'India', cityState: 'Chennai, Tamil Nadu', residentialAddress: '4 Boat Club Road, Chennai', mobile: '+91 94444 11111', email: 'lakshmi.iyer@example.com' },
  professional: { occupation: 'Doctor' }, family: { maritalStatus: 'Married', numberOfChildren: 1 }, purpose: { objectives: ['Family relocation'] },
  readiness: { budgetBand: '$1,050,000 and above', timeline: 'Within 12 months', sourceOfFunds: ['Personal savings', 'Property sale'] },
  history: { visitedUsa: true, holdsUsVisa: false, appliedPermanentResidency: false, visaRefusal: false, workingWithOther: false }, preferences: { meetingMode: 'Video call' },
  consents: { preliminaryAssessment: true, authorizeContact: true, finalizeFeesBeforePaidServices: true }, signature: 'Lakshmi Iyer', datePlace: 'Chennai', website: '' };
const outbox = (to) => db.all('select subject, body, status from outbox where recipient = ? order by id', to);

describe('website', () => {
  it('serves the website pages and assets, never app files', async () => {
    assert.equal((await call('GET', '/')).status, 200);
    assert.match((await call('GET', '/apply.html')).text, /Preliminary Consultancy Application/);
    assert.equal((await call('GET', '/assets/site.js')).status, 200);
    for (const p of ['/app/server/config.js', '/app/.env', '/.git/config', '/build.py', '/app/data/x.db', '/crm/../server/config.js']) {
      const r = await call('GET', p); assert.ok(!/DATA_KEY|\[core\]|def shell|postgres:\/\//.test(r.text), p);
    }
    const r = await call('GET', '/crm/'); assert.equal(r.status, 200); assert.match(r.text, /GO EB5 CRM/);
  });
});

describe('public API (same contract as COLLABIZ)', () => {
  it('enquiry: validation, honeypot, consent; creates a lead and notifies info@goeb5.com without contact details', async () => {
    const enq = { kind: 'consultation', fullName: 'Website Visitor', email: 'visitor.web@example.com', phone: '+91 90909 80808', country: 'India', interest: 'Texas solar project', readiness: 'Funds available now', consent: true };
    assert.equal((await call('POST', '/api/v1/eb5/public/enquiries', { body: { ...enq, website: 'spam' }, csrf: false })).status, 400);
    const bad = await call('POST', '/api/v1/eb5/public/enquiries', { body: { ...enq, consent: false }, csrf: false });
    assert.equal(bad.status, 400); assert.equal(bad.json.issues[0].path, 'consent');
    const ok = await call('POST', '/api/v1/eb5/public/enquiries', { body: enq, csrf: false });
    assert.equal(ok.status, 201); assert.match(ok.json.reference, /^EB5L-\d{4}-\d{6}$/);
    const mail = await outbox('info@goeb5.com');
    assert.equal(mail.length, 1); assert.match(mail[0].subject, /^\[GO EB5\] New website enquiry EB5L-/);
    assert.equal(mail[0].status, 'not_configured');
    assert.ok(!/visitor\.web@|90909/.test(mail[0].body)); assert.match(mail[0].body, /\/crm\/#\/leads\/\d+/);
    const row = await db.one('select contact_enc, email_hash from leads where code = ?', ok.json.reference);
    assert.ok(!row.contact_enc.includes('visitor.web')); assert.ok(row.email_hash);
  });
  it('application: full validation, one team notice, applicant acknowledgement, duplicate attaches to the existing lead', async () => {
    const young = await call('POST', '/api/v1/eb5/public/applications', { body: { ...application, personal: { ...application.personal, dateOfBirth: '2015-01-01' } } });
    assert.equal(young.status, 400); assert.equal(young.json.issues[0].path, 'personal.dateOfBirth');
    const r = await call('POST', '/api/v1/eb5/public/applications', { body: application });
    assert.equal(r.status, 201, JSON.stringify(r.json)); assert.match(r.json.reference, /^EB5A-/);
    const notices = (await outbox('info@goeb5.com')).filter((m) => /application/i.test(m.subject));
    assert.equal(notices.length, 1); assert.ok(!/Boat Club|94444|Property sale|1,050,000/.test(notices[0].body));
    assert.equal((await outbox('lakshmi.iyer@example.com')).length, 1);
    const again = await call('POST', '/api/v1/eb5/public/applications', { body: application });
    assert.equal(again.status, 201);
    const lead = await db.one("select id, stage from leads where full_name = 'Lakshmi Iyer' and duplicate_of is null");
    assert.equal((await db.one('select count(*) as n from applications where lead_id = ?', lead.id)).n, 2);
    assert.equal(lead.stage, 5); // Eligibility Review
  });
  it('rate limits the public enquiry form', async () => {
    let last; for (let i = 0; i < 6; i++) last = await call('POST', '/api/v1/eb5/public/enquiries', { body: { kind: 'brochure', fullName: 'Rate Tester', email: `rate${i}@example.com`, country: 'Kenya', consent: true } });
    assert.equal(last.status, 429);
  });
});

describe('CRM sign-in and security', () => {
  it('needs sign-in, the CSRF header, and locks after repeated failures', async () => {
    assert.equal((await call('GET', '/api/crm/leads')).status, 401);
    const c = await login('manager@goeb5.test');
    assert.equal((await call('POST', '/api/crm/leads', { cookie: c, csrf: false, body: {} })).status, 403);
    for (let i = 0; i < 5; i++) await call('POST', '/api/crm/login', { body: { email: 'viewer@goeb5.test', password: 'wrong-password-1' } });
    assert.equal((await call('POST', '/api/crm/login', { body: { email: 'viewer@goeb5.test', password: PW } })).status, 423);
    await db.run("update users set locked_until = null where email = 'viewer@goeb5.test'");
  });
  it('administrators must set up an authenticator app before using the CRM', async () => {
    const r = await call('POST', '/api/crm/login', { body: { email: 'admin@goeb5.test', password: PW } });
    assert.equal(r.json.next, 'mfa_setup');
    assert.equal((await call('GET', '/api/crm/users', { cookie: r.cookie })).status, 401);
    assert.equal((await call('GET', '/api/crm/me', { cookie: r.cookie })).json.mfa, 'setup');
    const s = await call('POST', '/api/crm/mfa/setup', { cookie: r.cookie });
    assert.equal((await call('POST', '/api/crm/mfa/enable', { cookie: r.cookie, body: { code: '000000' } })).status, 400);
    assert.equal((await call('POST', '/api/crm/mfa/enable', { cookie: r.cookie, body: { code: totp(s.json.secret) } })).status, 200);
    assert.equal((await call('GET', '/api/crm/users', { cookie: r.cookie })).status, 200);
    const again = await call('POST', '/api/crm/login', { body: { email: 'admin@goeb5.test', password: PW } });
    assert.equal(again.json.next, 'mfa');
  });
  it('viewers see the pipeline but not contact details or applications', async () => {
    const v = await login('viewer@goeb5.test');
    const list = await call('GET', '/api/crm/leads', { cookie: v });
    assert.equal(list.status, 200); assert.ok(list.json.total >= 2);
    const d = await call('GET', `/api/crm/leads/${list.json.rows[0].id}`, { cookie: v });
    assert.equal(d.json.contact, null);
    assert.equal((await call('GET', '/api/crm/applications/1', { cookie: v })).status, 403);
    assert.equal((await call('POST', '/api/crm/leads', { cookie: v, body: {} })).status, 403);
    assert.equal((await call('GET', '/api/crm/leads/export.csv', { cookie: v })).status, 403);
  });
});

describe('CRM work', () => {
  it('manager: create lead, duplicate check, notes, stage, closing needs a reason, search by email', async () => {
    const m = await login('manager@goeb5.test');
    assert.equal((await call('POST', '/api/crm/leads', { cookie: m, body: { fullName: 'No Consent', country: 'India', email: 'nc@example.com' } })).status, 400);
    const l = await call('POST', '/api/crm/leads', { cookie: m, body: { fullName: 'Rohan Kapoor', country: 'India', city: 'Mumbai', email: 'rohan@example.com', consent: true, source: 'event' } });
    assert.equal(l.status, 201); assert.equal(l.json.duplicate, false);
    const dup = await call('POST', '/api/crm/leads', { cookie: m, body: { fullName: 'R Kapoor', country: 'India', email: 'ROHAN@example.com', consent: true } });
    assert.equal(dup.json.duplicate, true);
    assert.equal((await call('POST', `/api/crm/leads/${l.json.id}/notes`, { cookie: m, body: { text: 'Guaranteed green card in 18 months' } })).status, 400);
    assert.equal((await call('POST', `/api/crm/leads/${l.json.id}/notes`, { cookie: m, body: { text: 'Called, interested in Texas project', kind: 'call' } })).status, 201);
    assert.equal((await call('PATCH', `/api/crm/leads/${l.json.id}`, { cookie: m, body: { stage: 15 } })).status, 400);
    assert.equal((await call('PATCH', `/api/crm/leads/${l.json.id}`, { cookie: m, body: { stage: 5, note: 'Reviewed', followUpOn: '2030-01-10', priority: 'high' } })).status, 200);
    const d = (await call('GET', `/api/crm/leads/${l.json.id}`, { cookie: m })).json;
    assert.equal(d.stageLabel, 'Eligibility Review'); assert.equal(d.contact.email, 'rohan@example.com'); assert.equal(d.duplicates.length, 1);
    assert.ok(d.activities.some((a) => a.kind === 'call')); assert.ok(d.tasks.some((t) => /First contact/.test(t.title)));
    const found = (await call('GET', '/api/crm/leads?q=Rohan@Example.com', { cookie: m })).json;
    assert.equal(found.rows.length, 1);
  });
  it('CSV import (check first, consent per row) and export (formula-safe)', async () => {
    const m = await login('manager@goeb5.test');
    const csv = 'Full name,Country,Email,Consent,Readiness\nImran Sheikh,India,imran@example.com,yes,funds ready\nNo Consent,India,x@example.com,no,\n"=HYPERLINK(""x"")",India,f@example.com,yes,';
    const dry = (await call('POST', '/api/crm/leads/import', { cookie: m, body: { csv, dryRun: true } })).json;
    assert.equal(dry.valid, 2); assert.equal(dry.errors[0].row, 3);
    const r = (await call('POST', '/api/crm/leads/import', { cookie: m, body: { csv } })).json;
    assert.equal(r.created.length, 2);
    assert.equal((await call('POST', '/api/crm/leads/import', { cookie: m, body: { csv: 'name\nx' } })).status, 400);
    const exp = await call('GET', '/api/crm/leads/export.csv', { cookie: m });
    assert.equal(exp.status, 200); assert.match(exp.text, /Imran Sheikh/); assert.match(exp.text, /'=HYPERLINK/); assert.ok(!exp.text.includes('imran@example.com'));
    assert.ok((await outbox('info@goeb5.com')).some((x) => /CSV import: 2 new leads/.test(x.subject)));
  });
  it('consultations move the pipeline; consultants only see their own leads; tasks', async () => {
    const m = await login('manager@goeb5.test'); const c = await login('consult@goeb5.test');
    const consultantId = (await db.one("select id from users where role = 'consultant'")).id;
    const lead = await db.one("select id from leads where full_name = 'Imran Sheikh'");
    const other = await db.one("select id from leads where full_name = 'Rohan Kapoor' and duplicate_of is null");
    assert.equal((await call('GET', `/api/crm/leads/${lead.id}`, { cookie: c })).status, 404);
    const when = new Date(Date.now() + 86400_000).toISOString();
    assert.equal((await call('POST', '/api/crm/consultations', { cookie: m, body: { leadId: lead.id, scheduledAt: when, timezone: 'Asia/Kolkata', mode: 'Video call', meetingLink: 'http://insecure.example' } })).status, 400);
    const k = await call('POST', '/api/crm/consultations', { cookie: m, body: { leadId: lead.id, scheduledAt: when, timezone: 'Asia/Kolkata', mode: 'Video call', meetingLink: 'https://meet.example.com/abc', consultantId } });
    assert.equal(k.status, 201);
    assert.equal((await call('GET', `/api/crm/leads/${lead.id}`, { cookie: c })).status, 200); // now visible to the consultant
    assert.equal((await call('GET', `/api/crm/leads/${other.id}`, { cookie: c })).status, 404);
    assert.equal((await call('PATCH', `/api/crm/consultations/${k.json.id}`, { cookie: c, body: { status: 'completed', outcome: 'Discussed source of funds; attorney review next' } })).status, 200);
    assert.equal((await db.one('select stage from leads where id = ?', lead.id)).stage, 4);
    const t = await call('POST', '/api/crm/tasks', { cookie: m, body: { title: 'Send brochure', dueOn: '2020-01-01', leadId: lead.id, assigneeId: consultantId } });
    assert.equal(t.status, 201);
    assert.equal((await call('POST', `/api/crm/tasks/${t.json.id}/done`, { cookie: m })).status, 200);
    const dash = (await call('GET', '/api/crm/dashboard', { cookie: m })).json;
    assert.ok(dash.totals.enquiries >= 4); assert.equal(dash.byStage.length, 16); assert.ok(dash.byCountry.some((x) => x.label === 'India'));
    const rep = (await call('GET', '/api/crm/reports', { cookie: m })).json;
    assert.ok(rep.sourceConversion.length > 0); assert.ok(rep.pipelineAging.length > 0);
  });
  it('applications: managers review; admin manages users and the team inbox; audit log', async () => {
    const m = await login('manager@goeb5.test'); const a = await login('admin@goeb5.test');
    const app = (await call('GET', '/api/crm/applications', { cookie: m })).json[0];
    const full = (await call('GET', `/api/crm/applications/${app.id}`, { cookie: m })).json;
    assert.equal(full.data.personal.cityState, 'Chennai, Tamil Nadu');
    assert.equal((await call('POST', `/api/crm/applications/${app.id}/review`, { cookie: m, body: { status: 'accepted', note: 'Book consultation' } })).status, 200);
    assert.equal((await call('PUT', '/api/crm/settings', { cookie: m, body: { notifyEmail: 'x@y.com' } })).status, 403);
    assert.equal((await call('PUT', '/api/crm/settings', { cookie: a, body: { notifyEmail: 'not-an-email' } })).status, 400);
    assert.equal((await call('PUT', '/api/crm/settings', { cookie: a, body: { notifyEmail: 'info@goeb5.com' } })).status, 200);
    assert.equal((await call('POST', '/api/crm/users', { cookie: a, body: { email: 'new@goeb5.test', name: 'New Person', role: 'consultant', password: 'short' } })).status, 400);
    assert.equal((await call('POST', '/api/crm/users', { cookie: a, body: { email: 'new@goeb5.test', name: 'New Person', role: 'consultant', password: 'A-long-password-9' } })).status, 201);
    const adminId = (await db.one("select id from users where email = 'admin@goeb5.test'")).id;
    assert.equal((await call('PATCH', `/api/crm/users/${adminId}`, { cookie: a, body: { active: false } })).status, 400);
    const audit = (await call('GET', '/api/crm/audit', { cookie: a })).json;
    assert.ok(audit.some((x) => x.action === 'application.reviewed')); assert.ok(audit.some((x) => x.action === 'auth.failed'));
    assert.ok(!JSON.stringify(audit).includes('lakshmi.iyer@example.com'));
  });
});
