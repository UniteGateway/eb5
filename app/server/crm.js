/**
 * Staff CRM API under /api/crm. Cookie session (httpOnly, SameSite=Strict, Secure in production); every state-changing
 * request must carry the header `X-GOEB5: 1` (blocks cross-site form posts). Permissions are checked here for every call.
 */
import { Router } from 'express';
import { z } from 'zod';
import { config } from './config.js';
import { audit, getSetting, setSetting, tx } from './db.js';
import { HttpError, parse, rateLimit, wrap } from './http.js';
import { addActivity, notifyTeam, registerLead } from './leads.js';
import { decrypt, encrypt, hashPassword, lookupHash, newToken, newTotpSecret, normEmail, normPhone, strongPassword, tokenHash, totpUri, verifyPassword, verifyTotp } from './security.js';
import { CLOSED, ConsultationSchema, CONTACT_PREFS, FORBIDDEN_CLAIMS, IMPORT_COLUMNS, IMPORT_MAX, LeadSchema, PERMISSIONS, READINESS, ROLE_LABELS, ROLES, SOURCES, STAGE_GROUPS, STAGES, TIMELINES, can, importRows, parseCsv, toCsv } from './rules.js';

const COOKIE = 'goeb5_sid';
const SESSION_HOURS = 12;
const pendingTotp = new Map(); // session id hash → secret being set up

const cookieOpts = () => ({ httpOnly: true, sameSite: 'strict', secure: config.production, path: '/', maxAge: SESSION_HOURS * 3600_000 });
const needsMfa = (u) => !!u.totp_secret || (u.role === 'admin' && config.requireAdminMfa);
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, roleLabel: ROLE_LABELS[u.role], mfaEnabled: !!u.totp_secret, active: !!u.active, createdAt: u.created_at });
const int = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found'); return n; };

export function crmRouter(db) {
  const r = Router();

  // ---- CSRF guard for anything that changes state
  r.use((req, _res, next) => { if (!['GET', 'HEAD'].includes(req.method) && req.get('X-GOEB5') !== '1') throw new HttpError(403, 'Missing request header'); next(); });

  /** Load the session. `allowPartial` lets a signed-in user who still owes two-step sign-in reach the MFA endpoints only. */
  const session = (req, allowPartial = false) => {
    const t = req.cookies?.[COOKIE]; if (!t) throw new HttpError(401, 'Please sign in');
    const s = db.prepare("select s.*, u.email, u.name, u.role, u.active, u.totp_secret, u.created_at as user_created from sessions s join users u on u.id = s.user_id where s.id = ? and s.expires_at > datetime('now')").get(tokenHash(t));
    if (!s || !s.active) throw new HttpError(401, 'Your session has ended. Please sign in again.');
    const user = { id: s.user_id, email: s.email, name: s.name, role: s.role, active: s.active, totp_secret: s.totp_secret, created_at: s.user_created };
    if (!allowPartial && needsMfa(user) && !s.mfa_ok) throw new HttpError(401, 'Two-step sign-in required');
    req.user = user; req.sid = s.id; return s;
  };
  const need = (perm) => (req, _res, next) => { session(req); if (perm && !can(req.user.role, perm)) throw new HttpError(403, 'Your role does not allow this'); next(); };
  const log = (req, action, object, objectId, detail) => audit(db, { userId: req.user?.id ?? null, action, object, objectId, ip: req.ip, detail });

  // ================================================================ sign-in
  r.post('/login', rateLimit({ key: 'login', limit: Number(process.env.LOGIN_RATE_LIMIT || 10), windowMs: 60_000 }), wrap(async (req, res) => {
    const b = parse(z.object({ email: z.string().trim().min(3, 'Enter your email').max(200), password: z.string().min(1, 'Enter your password').max(200) }), req.body);
    const u = db.prepare('select * from users where email = ?').get(b.email);
    const bad = () => { throw new HttpError(401, 'Email or password is incorrect'); };
    if (!u || !u.active) { audit(db, { action: 'auth.failed', ip: req.ip, detail: { reason: 'unknown_or_inactive' } }); return bad(); }
    if (u.locked_until && new Date(u.locked_until + 'Z') > new Date()) throw new HttpError(423, 'Too many failed attempts. Try again in 15 minutes or ask an administrator.');
    if (!verifyPassword(b.password, u.pass_hash)) {
      const n = u.failed_logins + 1;
      db.prepare("update users set failed_logins = ?, locked_until = case when ? >= 5 then datetime('now', '+15 minutes') else locked_until end where id = ?").run(n >= 5 ? 0 : n, n, u.id);
      audit(db, { userId: u.id, action: 'auth.failed', ip: req.ip, detail: { attempt: n } }); return bad();
    }
    db.prepare('update users set failed_logins = 0, locked_until = null where id = ?').run(u.id);
    const token = newToken();
    db.prepare(`insert into sessions (id, user_id, mfa_ok, expires_at, ip) values (?, ?, ?, datetime('now', '+${SESSION_HOURS} hours'), ?)`).run(tokenHash(token), u.id, needsMfa(u) ? 0 : 1, req.ip);
    db.prepare("delete from sessions where expires_at < datetime('now')").run();
    audit(db, { userId: u.id, action: 'auth.password_ok', ip: req.ip });
    res.cookie(COOKIE, token, cookieOpts());
    res.json({ next: u.totp_secret ? 'mfa' : needsMfa(u) ? 'mfa_setup' : 'done' });
  }));

  r.post('/login/mfa', rateLimit({ key: 'mfa', limit: 10, windowMs: 60_000 }), wrap(async (req, res) => {
    const s = session(req, true);
    if (!req.user.totp_secret) throw new HttpError(400, 'Two-step sign-in is not set up');
    if (!verifyTotp(req.user.totp_secret, req.body?.code)) { log(req, 'auth.mfa_failed'); throw new HttpError(401, 'That code is not right. Check your authenticator app and try again.'); }
    db.prepare('update sessions set mfa_ok = 1 where id = ?').run(s.id); log(req, 'auth.signed_in');
    res.json({ next: 'done' });
  }));

  /** Start authenticator setup: returns a secret and an otpauth:// link (scan as QR or type the key). */
  r.post('/mfa/setup', wrap(async (req, res) => {
    session(req, true);
    if (req.user.totp_secret) throw new HttpError(409, 'Two-step sign-in is already on');
    const secret = newTotpSecret(); pendingTotp.set(req.sid, secret);
    res.json({ secret, uri: totpUri(secret, req.user.email) });
  }));
  r.post('/mfa/enable', wrap(async (req, res) => {
    session(req, true);
    const secret = pendingTotp.get(req.sid);
    if (!secret) throw new HttpError(400, 'Start the setup again');
    if (!verifyTotp(secret, req.body?.code)) throw new HttpError(400, 'That code is not right. Wait for a new code and try again.');
    db.prepare('update users set totp_secret = ? where id = ?').run(secret, req.user.id);
    db.prepare('update sessions set mfa_ok = 0 where user_id = ? and id <> ?').run(req.user.id, req.sid); // other sessions must re-verify
    db.prepare('update sessions set mfa_ok = 1 where id = ?').run(req.sid);
    pendingTotp.delete(req.sid); log(req, 'auth.mfa_enabled');
    res.json({ ok: true });
  }));

  r.post('/logout', wrap(async (req, res) => {
    const t = req.cookies?.[COOKIE]; if (t) db.prepare('delete from sessions where id = ?').run(tokenHash(t));
    res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true });
  }));

  r.get('/me', wrap(async (req, res) => {
    const s = session(req, true);
    const owesMfa = needsMfa(req.user) && !s.mfa_ok;
    res.json({ user: publicUser(req.user), mfa: owesMfa ? (req.user.totp_secret ? 'required' : 'setup') : 'ok',
      permissions: Object.keys(PERMISSIONS).filter((p) => can(req.user.role, p)) });
  }));

  r.post('/me/password', need(), wrap(async (req, res) => {
    const b = parse(z.object({ current: z.string(), next: z.string().refine(strongPassword, 'Use at least 12 characters, with letters and a number or symbol') }), req.body);
    const u = db.prepare('select pass_hash from users where id = ?').get(req.user.id);
    if (!verifyPassword(b.current, u.pass_hash)) throw new HttpError(400, 'Your current password is not right');
    db.prepare('update users set pass_hash = ? where id = ?').run(hashPassword(b.next), req.user.id);
    db.prepare('delete from sessions where user_id = ? and id <> ?').run(req.user.id, req.sid);
    log(req, 'auth.password_changed'); res.json({ ok: true });
  }));

  // ================================================================ reference data
  r.get('/meta', need(), (req, res) => res.json({
    stages: STAGES, stageGroups: STAGE_GROUPS, readiness: READINESS, timelines: TIMELINES, contactPrefs: CONTACT_PREFS, sources: SOURCES, roles: ROLES, roleLabels: ROLE_LABELS,
    importColumns: IMPORT_COLUMNS, importMax: IMPORT_MAX,
    users: db.prepare('select id, name, role from users where active = 1 order by name').all(),
  }));

  // ================================================================ dashboard
  r.get('/dashboard', need('leads.view'), (req, res) => {
    const one = (sql, ...a) => Object.values(db.prepare(sql).get(...a))[0];
    const live = 'duplicate_of is null';
    const total = one(`select count(*) from leads where ${live}`);
    const reachedConsult = one(`select count(*) from leads where ${live} and stage >= 4 and stage < ${CLOSED}`);
    res.json({
      totals: {
        enquiries: total, newThisWeek: one(`select count(*) from leads where ${live} and created_at >= datetime('now', '-7 days')`),
        open: one(`select count(*) from leads where ${live} and stage < ${CLOSED}`),
        activeConsultants: one("select count(*) from users where active = 1 and role in ('consultant','manager')"),
        upcomingConsultations: one("select count(*) from consultations where status = 'scheduled' and scheduled_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
        applications: one('select count(*) from applications'), applicationsToReview: one("select count(*) from applications where status in ('submitted','under_review')"),
        overdueTasks: one("select count(*) from tasks where done_at is null and due_on < date('now')"),
        overdueFollowUps: one(`select count(*) from leads where ${live} and stage < ${CLOSED} and follow_up_on is not null and follow_up_on < date('now')`),
        possibleDuplicates: one('select count(*) from leads where duplicate_of is not null'),
        conversionPct: total ? Math.round((reachedConsult / total) * 100) : 0,
      },
      byStage: STAGES.map((name, i) => ({ name, n: one(`select count(*) from leads where ${live} and stage = ?`, i) })),
      byCountry: db.prepare(`select country as label, count(*) as n from leads where ${live} group by country order by n desc limit 10`).all(),
      bySource: db.prepare(`select source as label, count(*) as n, sum(case when stage >= 4 and stage < ${CLOSED} then 1 else 0 end) as consulted from leads where ${live} group by source order by n desc`).all(),
      myTasks: db.prepare("select t.id, t.title, t.due_on, t.lead_id, l.full_name as lead from tasks t left join leads l on l.id = t.lead_id where t.done_at is null and t.assignee_id = ? order by t.due_on limit 8").all(req.user.id),
      upcoming: db.prepare("select c.id, c.scheduled_at, c.timezone, c.mode, l.full_name as lead, l.id as lead_id from consultations c join leads l on l.id = c.lead_id where c.status = 'scheduled' and c.scheduled_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now') order by c.scheduled_at limit 6").all(),
    });
  });

  // ================================================================ leads
  /** Consultants see leads they own or consult on; other roles see all. */
  const scope = (req) => (req.user.role === 'consultant' ? { sql: ' and (l.owner_id = ? or exists (select 1 from consultations c where c.lead_id = l.id and c.consultant_id = ?))', args: [req.user.id, req.user.id] } : { sql: '', args: [] });
  const getLead = (req, id) => {
    const s = scope(req);
    const l = db.prepare(`select l.* from leads l where l.id = ?${s.sql}`).get(id, ...s.args);
    if (!l) throw new HttpError(404, 'Not found');
    return l;
  };
  const leadRow = (l) => ({ id: l.id, code: l.code, fullName: l.full_name, country: l.country, city: l.city, source: l.source, stage: l.stage, stageLabel: STAGES[l.stage],
    priority: l.priority, ownerId: l.owner_id, owner: l.owner ?? null, followUpOn: l.follow_up_on, readiness: l.readiness, timeline: l.timeline, createdAt: l.created_at, updatedAt: l.updated_at,
    duplicateOf: l.duplicate_of, closedReason: l.closed_reason });

  r.get('/leads', need('leads.view'), (req, res) => {
    const q = req.query; const s = scope(req); const w = []; const a = [];
    if (q.duplicates === '1') w.push('l.duplicate_of is not null'); else w.push('l.duplicate_of is null');
    if (q.stage !== undefined && q.stage !== '' && /^\d+$/.test(q.stage)) { w.push('l.stage = ?'); a.push(Number(q.stage)); }
    if (q.open === '1') w.push(`l.stage < ${CLOSED}`);
    if (q.country) { w.push('l.country = ?'); a.push(String(q.country)); }
    if (q.source) { w.push('l.source = ?'); a.push(String(q.source)); }
    if (q.owner) { if (q.owner === 'none') w.push('l.owner_id is null'); else { w.push('l.owner_id = ?'); a.push(Number(q.owner)); } }
    if (q.priority) { w.push('l.priority = ?'); a.push(String(q.priority)); }
    if (q.overdue === '1') w.push("l.follow_up_on < date('now')");
    if (q.q && String(q.q).trim().length > 1) {
      const t = String(q.q).trim();
      if (t.includes('@')) { w.push('l.email_hash = ?'); a.push(lookupHash(normEmail(t))); }
      else if (/^[+\d\s()-]{7,}$/.test(t)) { w.push('l.phone_hash = ?'); a.push(lookupHash(normPhone(t))); }
      else { w.push('(l.full_name like ? or l.code like ? or l.city like ?)'); a.push(`%${t}%`, `%${t}%`, `%${t}%`); }
    }
    const limit = Math.min(Number(q.limit) || 200, 500); const offset = Math.max(Number(q.offset) || 0, 0);
    const where = w.join(' and ') + s.sql;
    const rows = db.prepare(`select l.*, u.name as owner from leads l left join users u on u.id = l.owner_id where ${where} order by l.updated_at desc, l.id desc limit ? offset ?`).all(...a, ...s.args, limit, offset);
    const { n } = db.prepare(`select count(*) as n from leads l where ${where}`).get(...a, ...s.args);
    res.json({ total: n, rows: rows.map(leadRow), countries: db.prepare('select distinct country from leads order by country').all().map((x) => x.country) });
  });

  r.post('/leads', need('leads.edit'), wrap(async (req, res) => {
    const b = parse(LeadSchema, { ...req.body, source: req.body?.source || 'manual' });
    const out = tx(db, () => registerLead(db, b, { userId: req.user.id, ip: req.ip, source: b.source }));
    await notifyTeam(db, out.duplicate ? `Possible duplicate added by staff (${out.duplicateOf})` : `New lead ${out.code}`, [`Name: ${b.fullName}`, `Country: ${b.country}`, `Source: ${b.source} (added by ${req.user.name})`], `/leads/${out.id}`);
    res.status(201).json(out);
  }));

  r.get('/leads/export.csv', need('leads.export'), (req, res) => {
    const rows = db.prepare('select l.*, u.name as owner from leads l left join users u on u.id = l.owner_id where l.duplicate_of is null order by l.id').all();
    const withContact = can(req.user.role, 'leads.contact') && req.query.contact === '1';
    const head = ['code', 'fullName', 'country', 'city', 'source', 'stage', 'priority', 'owner', 'followUpOn', 'readiness', 'timeline', 'createdAt', ...(withContact ? ['email', 'phone'] : [])];
    const body = rows.map((l) => { const c = withContact ? decrypt(l.contact_enc) : null; return [l.code, l.full_name, l.country, l.city, l.source, STAGES[l.stage], l.priority, l.owner, l.follow_up_on, l.readiness, l.timeline, l.created_at, ...(c ? [c.email, c.phone] : [])]; });
    log(req, 'leads.exported', 'lead', null, { rows: rows.length, withContact });
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="goeb5-leads-${new Date().toISOString().slice(0, 10)}.csv"`).send('﻿' + toCsv([head, ...body]));
  });

  r.post('/leads/import', need('leads.import'), wrap(async (req, res) => {
    const b = parse(z.object({ csv: z.string().min(1, 'Choose a CSV file').max(2_000_000, 'The file is too large'), dryRun: z.boolean().optional() }), req.body);
    const p = importRows(parseCsv(b.csv));
    if (p.fatal) throw new HttpError(400, p.errors[0].message);
    if (b.dryRun) return res.json({ dryRun: true, valid: p.ok.length, errors: p.errors, max: IMPORT_MAX });
    const created = []; const duplicates = [];
    tx(db, () => { for (const { row, lead } of p.ok) { const o = registerLead(db, lead, { userId: req.user.id, ip: req.ip, source: 'import' }); (o.duplicate ? duplicates : created).push({ row, id: o.id, code: o.code }); } });
    log(req, 'leads.imported', 'lead', null, { created: created.length, duplicates: duplicates.length, rejected: p.errors.length });
    if (created.length || duplicates.length) await notifyTeam(db, `CSV import: ${created.length} new lead${created.length === 1 ? '' : 's'}`, [`New leads: ${created.length}`, `Possible duplicates kept for review: ${duplicates.length}`, `Rows rejected: ${p.errors.length}`, `Imported by ${req.user.name}`], '/leads');
    res.json({ dryRun: false, created, duplicates, errors: p.errors });
  }));

  r.get('/leads/:id', need('leads.view'), (req, res) => {
    const l = getLead(req, int(req.params.id));
    const seeContact = can(req.user.role, 'leads.contact');
    if (seeContact) log(req, 'lead.viewed', 'lead', l.id);
    const owner = l.owner_id ? db.prepare('select name from users where id = ?').get(l.owner_id)?.name : null;
    res.json({
      ...leadRow({ ...l, owner }), contact: seeContact ? decrypt(l.contact_enc) : null, contactPref: l.contact_pref, family: l.family, consentAt: l.consent_at, consentText: l.consent_text,
      duplicateOfCode: l.duplicate_of ? db.prepare('select code from leads where id = ?').get(l.duplicate_of)?.code : null,
      duplicates: db.prepare('select id, code, source, created_at from leads where duplicate_of = ?').all(l.id),
      activities: db.prepare('select a.id, a.at, a.kind, a.text, u.name as by from activities a left join users u on u.id = a.user_id where a.lead_id = ? order by a.id desc').all(l.id),
      applications: db.prepare('select id, code, status, created_at from applications where lead_id = ? order by id desc').all(l.id),
      consultations: db.prepare('select c.*, u.name as consultant from consultations c left join users u on u.id = c.consultant_id where c.lead_id = ? order by c.scheduled_at desc').all(l.id),
      tasks: db.prepare('select t.*, u.name as assignee from tasks t left join users u on u.id = t.assignee_id where t.lead_id = ? order by t.done_at is not null, t.due_on').all(l.id),
    });
  });

  r.patch('/leads/:id', need('leads.edit'), wrap(async (req, res) => {
    const l = getLead(req, int(req.params.id));
    const b = parse(z.object({
      stage: z.number().int().min(0).max(CLOSED).optional(), note: z.string().trim().max(1000).optional(), closedReason: z.string().trim().max(300).optional(),
      ownerId: z.number().int().positive().nullable().optional(), followUpOn: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).nullable().optional(),
      priority: z.enum(['low', 'normal', 'high']).optional(), readiness: z.enum(READINESS).optional(), timeline: z.enum(TIMELINES).optional(),
      city: z.string().trim().max(80).optional(), country: z.string().trim().min(2).max(60).optional(), family: z.string().trim().max(200).optional(),
      email: z.union([z.literal(''), z.string().trim().toLowerCase().email()]).optional(), phone: z.union([z.literal(''), z.string().trim().min(7).max(20)]).optional(),
    }), req.body);
    if (b.stage === CLOSED && !b.closedReason && !l.closed_reason) throw new HttpError(400, 'Give a reason for closing the lead', { issues: [{ path: 'closedReason', message: 'Required when closing' }] });
    if (b.ownerId && !db.prepare('select 1 from users where id = ? and active = 1').get(b.ownerId)) throw new HttpError(400, 'Choose an active team member');
    tx(db, () => {
      const set = []; const a = [];
      const put = (col, v) => { set.push(`${col} = ?`); a.push(v); };
      if (b.stage !== undefined && b.stage !== l.stage) { put('stage', b.stage); addActivity(db, l.id, 'stage', `${STAGES[l.stage]} → ${STAGES[b.stage]}${b.note ? ` — ${b.note}` : ''}`, req.user.id); }
      if (b.stage === CLOSED && b.closedReason) put('closed_reason', b.closedReason);
      if (b.ownerId !== undefined && b.ownerId !== l.owner_id) { put('owner_id', b.ownerId); addActivity(db, l.id, 'assign', b.ownerId ? `Assigned to ${db.prepare('select name from users where id = ?').get(b.ownerId).name}` : 'Unassigned', req.user.id); }
      if (b.followUpOn !== undefined) { put('follow_up_on', b.followUpOn || null); if (b.followUpOn) addActivity(db, l.id, 'follow_up', `Follow up on ${b.followUpOn}`, req.user.id); }
      for (const [k, col] of [['priority', 'priority'], ['readiness', 'readiness'], ['timeline', 'timeline'], ['city', 'city'], ['country', 'country'], ['family', 'family']]) if (b[k] !== undefined) put(col, b[k] || null);
      if (b.email !== undefined || b.phone !== undefined) {
        if (!can(req.user.role, 'leads.contact')) throw new HttpError(403, 'Your role cannot change contact details');
        const c = decrypt(l.contact_enc); const next = { email: b.email !== undefined ? b.email || null : c.email, phone: b.phone !== undefined ? b.phone || null : c.phone };
        if (!next.email && !next.phone) throw new HttpError(400, 'Keep an email or a phone number');
        put('contact_enc', encrypt(next)); put('email_hash', lookupHash(normEmail(next.email))); put('phone_hash', lookupHash(normPhone(next.phone)));
        addActivity(db, l.id, 'contact', 'Contact details updated', req.user.id);
      }
      if (b.note && b.stage === undefined) addActivity(db, l.id, 'note', b.note, req.user.id);
      if (set.length) { set.push("updated_at = datetime('now')"); db.prepare(`update leads set ${set.join(', ')} where id = ?`).run(...a, l.id); }
      log(req, 'lead.updated', 'lead', l.id, { fields: Object.keys(b).filter((k) => !['email', 'phone', 'note'].includes(k)) });
    });
    res.json({ ok: true });
  }));

  r.post('/leads/:id/notes', need('leads.edit'), wrap(async (req, res) => {
    const l = getLead(req, int(req.params.id));
    const b = parse(z.object({ text: z.string().trim().min(2, 'Write a note').max(4000), kind: z.enum(['note', 'call', 'email', 'whatsapp', 'meeting']).default('note') }), req.body);
    if (FORBIDDEN_CLAIMS.test(b.text)) throw new HttpError(400, 'Notes must not promise visas, approvals or returns', { issues: [{ path: 'text', message: 'Remove promises of visas, approvals or returns' }] });
    addActivity(db, l.id, b.kind, b.text, req.user.id);
    db.prepare("update leads set updated_at = datetime('now'), stage = case when stage = 0 and ? in ('call','email','whatsapp','meeting') then 2 else stage end where id = ?").run(b.kind, l.id);
    res.status(201).json({ ok: true });
  }));

  // ================================================================ applications
  r.get('/applications', need('leads.view'), (req, res) => {
    const s = scope(req); const st = req.query.status;
    const rows = db.prepare(`select a.id, a.code, a.status, a.created_at, a.reviewed_at, l.id as lead_id, l.full_name, l.country, l.code as lead_code from applications a join leads l on l.id = a.lead_id where 1=1${st ? ' and a.status = ?' : ''}${s.sql} order by a.id desc limit 500`).all(...(st ? [st] : []), ...s.args);
    res.json(rows);
  });
  r.get('/applications/:id', need('leads.contact'), (req, res) => {
    const a = db.prepare('select a.*, l.full_name, l.code as lead_code, u.name as reviewer from applications a join leads l on l.id = a.lead_id left join users u on u.id = a.reviewed_by where a.id = ?').get(int(req.params.id));
    if (!a) throw new HttpError(404, 'Not found');
    getLead(req, a.lead_id); // scope check
    log(req, 'application.viewed', 'application', a.id);
    res.json({ id: a.id, code: a.code, status: a.status, createdAt: a.created_at, reviewNote: a.review_note, reviewer: a.reviewer, reviewedAt: a.reviewed_at, leadId: a.lead_id, leadCode: a.lead_code, data: decrypt(a.data_enc) });
  });
  r.post('/applications/:id/review', need('applications.review'), wrap(async (req, res) => {
    const a = db.prepare('select * from applications where id = ?').get(int(req.params.id)); if (!a) throw new HttpError(404, 'Not found');
    const b = parse(z.object({ status: z.enum(['under_review', 'needs_info', 'accepted', 'declined']), note: z.string().trim().min(3, 'Add a short note').max(1000) }), req.body);
    tx(db, () => {
      db.prepare("update applications set status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now') where id = ?").run(b.status, b.note, req.user.id, a.id);
      addActivity(db, a.lead_id, 'application', `Application ${a.code}: ${b.status.replace('_', ' ')} — ${b.note}`, req.user.id);
      log(req, 'application.reviewed', 'application', a.id, { status: b.status });
    });
    res.json({ ok: true });
  }));

  // ================================================================ consultations
  r.get('/consultations', need('consultations.manage'), (req, res) => {
    const mine = req.user.role === 'consultant';
    const rows = db.prepare(`select c.*, l.full_name as lead, l.code as lead_code, u.name as consultant from consultations c join leads l on l.id = c.lead_id left join users u on u.id = c.consultant_id
      where 1=1 ${req.query.status ? 'and c.status = ?' : ''} ${mine ? 'and (c.consultant_id = ? or l.owner_id = ?)' : ''} order by c.scheduled_at ${req.query.status === 'scheduled' ? 'asc' : 'desc'} limit 500`)
      .all(...(req.query.status ? [req.query.status] : []), ...(mine ? [req.user.id, req.user.id] : []));
    res.json(rows);
  });
  r.post('/consultations', need('consultations.manage'), wrap(async (req, res) => {
    const b = parse(ConsultationSchema, req.body);
    const l = getLead(req, b.leadId);
    if (new Date(b.scheduledAt) < new Date(Date.now() - 5 * 60_000)) throw new HttpError(400, 'Choose a time in the future', { issues: [{ path: 'scheduledAt', message: 'Choose a time in the future' }] });
    const id = tx(db, () => {
      const r2 = db.prepare('insert into consultations (lead_id, scheduled_at, timezone, duration_min, mode, meeting_link, consultant_id, outcome, created_by) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(l.id, new Date(b.scheduledAt).toISOString(), b.timezone, b.durationMin, b.mode, b.meetingLink || null, b.consultantId ?? req.user.id, b.agenda ? `Agenda: ${b.agenda}` : null, req.user.id);
      db.prepare("update leads set stage = max(stage, 3), updated_at = datetime('now') where id = ? and stage < 15").run(l.id);
      addActivity(db, l.id, 'consultation', `Consultation booked for ${new Date(b.scheduledAt).toLocaleString('en-GB', { timeZone: b.timezone, dateStyle: 'medium', timeStyle: 'short' })} (${b.timezone}, ${b.mode})`, req.user.id);
      log(req, 'consultation.created', 'consultation', r2.lastInsertRowid);
      return Number(r2.lastInsertRowid);
    });
    res.status(201).json({ id });
  }));
  r.patch('/consultations/:id', need('consultations.manage'), wrap(async (req, res) => {
    const c = db.prepare('select * from consultations where id = ?').get(int(req.params.id)); if (!c) throw new HttpError(404, 'Not found');
    getLead(req, c.lead_id);
    const b = parse(z.object({ status: z.enum(['scheduled', 'completed', 'no_show', 'cancelled']).optional(), outcome: z.string().trim().max(4000).optional(),
      scheduledAt: z.string().datetime({ offset: true }).optional(), timezone: z.string().trim().min(2).max(60).optional(), meetingLink: z.union([z.literal(''), z.string().url().refine((u) => u.startsWith('https://'), 'Use an https:// link')]).optional() }), req.body);
    if (b.outcome && FORBIDDEN_CLAIMS.test(b.outcome)) throw new HttpError(400, 'Notes must not promise visas, approvals or returns');
    tx(db, () => {
      db.prepare('update consultations set status = coalesce(?, status), outcome = coalesce(?, outcome), scheduled_at = coalesce(?, scheduled_at), timezone = coalesce(?, timezone), meeting_link = coalesce(?, meeting_link) where id = ?')
        .run(b.status ?? null, b.outcome ?? null, b.scheduledAt ? new Date(b.scheduledAt).toISOString() : null, b.timezone ?? null, b.meetingLink === undefined ? null : b.meetingLink || null, c.id);
      if (b.status === 'completed') db.prepare("update leads set stage = max(stage, 4), updated_at = datetime('now') where id = ? and stage < 15").run(c.lead_id);
      if (b.status && b.status !== c.status) addActivity(db, c.lead_id, 'consultation', `Consultation ${b.status.replace('_', ' ')}${b.outcome ? ` — ${b.outcome}` : ''}`, req.user.id);
      else if (b.scheduledAt) addActivity(db, c.lead_id, 'consultation', 'Consultation rescheduled', req.user.id);
      log(req, 'consultation.updated', 'consultation', c.id, { status: b.status });
    });
    res.json({ ok: true });
  }));

  // ================================================================ tasks
  r.get('/tasks', need('tasks.manage'), (req, res) => {
    const who = req.query.all === '1' && req.user.role !== 'consultant' ? null : req.user.id;
    res.json(db.prepare(`select t.*, l.full_name as lead, u.name as assignee from tasks t left join leads l on l.id = t.lead_id left join users u on u.id = t.assignee_id
      where ${req.query.done === '1' ? 't.done_at is not null' : 't.done_at is null'} ${who ? 'and t.assignee_id = ?' : ''} order by t.due_on, t.id limit 500`).all(...(who ? [who] : [])));
  });
  r.post('/tasks', need('tasks.manage'), wrap(async (req, res) => {
    const b = parse(z.object({ title: z.string().trim().min(3, 'Describe the task').max(200), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date'), leadId: z.number().int().positive().nullable().optional(), assigneeId: z.number().int().positive().nullable().optional() }), req.body);
    if (b.leadId) getLead(req, b.leadId);
    const r2 = db.prepare('insert into tasks (lead_id, title, due_on, assignee_id, created_by) values (?, ?, ?, ?, ?)').run(b.leadId ?? null, b.title, b.dueOn, b.assigneeId ?? req.user.id, req.user.id);
    if (b.leadId) addActivity(db, b.leadId, 'task', `Task: ${b.title} (due ${b.dueOn})`, req.user.id);
    res.status(201).json({ id: Number(r2.lastInsertRowid) });
  }));
  r.post('/tasks/:id/done', need('tasks.manage'), wrap(async (req, res) => {
    const t = db.prepare('select * from tasks where id = ?').get(int(req.params.id)); if (!t) throw new HttpError(404, 'Not found');
    if (req.user.role === 'consultant' && t.assignee_id !== req.user.id) throw new HttpError(403, 'Only the assignee can complete this task');
    db.prepare("update tasks set done_at = datetime('now') where id = ?").run(t.id);
    if (t.lead_id) addActivity(db, t.lead_id, 'task', `Done: ${t.title}`, req.user.id);
    res.json({ ok: true });
  }));

  // ================================================================ reports
  r.get('/reports', need('leads.view'), (req, res) => {
    const live = 'duplicate_of is null';
    res.json({
      countryConversion: db.prepare(`select country as label, count(*) as leads, sum(case when stage >= 4 and stage < ${CLOSED} then 1 else 0 end) as consulted, sum(case when stage >= 8 and stage < ${CLOSED} then 1 else 0 end) as engaged from leads where ${live} group by country order by leads desc`).all(),
      sourceConversion: db.prepare(`select source as label, count(*) as leads, sum(case when stage >= 4 and stage < ${CLOSED} then 1 else 0 end) as consulted, sum(case when stage >= 8 and stage < ${CLOSED} then 1 else 0 end) as engaged from leads where ${live} group by source order by leads desc`).all(),
      ownerPerformance: db.prepare(`select coalesce(u.name, 'Unassigned') as label, count(l.id) as leads, sum(case when l.stage >= 4 and l.stage < ${CLOSED} then 1 else 0 end) as consulted,
        (select count(*) from consultations c where c.consultant_id = u.id and c.status = 'completed') as consultations from leads l left join users u on u.id = l.owner_id where l.${live} group by u.id order by leads desc`).all(),
      pipelineAging: STAGES.map((name, i) => ({ label: name, ...db.prepare(`select count(*) as n, coalesce(round(avg(julianday('now') - julianday(updated_at)), 1), 0) as avgDays, coalesce(max(cast(julianday('now') - julianday(updated_at) as integer)), 0) as maxDays from leads where ${live} and stage = ?`).get(i) })).filter((x) => x.n > 0),
      consultations: db.prepare('select status as label, count(*) as n from consultations group by status').all(),
      applications: db.prepare('select status as label, count(*) as n from applications group by status').all(),
    });
  });

  // ================================================================ users (admin)
  r.get('/users', need('users.manage'), (_req, res) => res.json(db.prepare('select * from users order by active desc, name').all().map(publicUser)));
  r.post('/users', need('users.manage'), wrap(async (req, res) => {
    const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), name: z.string().trim().min(2).max(100), role: z.enum(ROLES), password: z.string().refine(strongPassword, 'Use at least 12 characters, with letters and a number or symbol') }), req.body);
    if (db.prepare('select 1 from users where email = ?').get(b.email)) throw new HttpError(409, 'That email already has an account');
    const r2 = db.prepare('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?)').run(b.email, b.name, b.role, hashPassword(b.password));
    log(req, 'user.created', 'user', r2.lastInsertRowid, { role: b.role });
    res.status(201).json({ id: Number(r2.lastInsertRowid) });
  }));
  r.patch('/users/:id', need('users.manage'), wrap(async (req, res) => {
    const id = int(req.params.id); const u = db.prepare('select * from users where id = ?').get(id); if (!u) throw new HttpError(404, 'Not found');
    const b = parse(z.object({ role: z.enum(ROLES).optional(), active: z.boolean().optional(), name: z.string().trim().min(2).max(100).optional(), resetMfa: z.boolean().optional(),
      password: z.string().refine(strongPassword, 'Use at least 12 characters, with letters and a number or symbol').optional() }), req.body);
    if (id === req.user.id && (b.active === false || (b.role && b.role !== 'admin'))) throw new HttpError(400, 'You cannot remove your own administrator access');
    if ((b.active === false || (b.role && b.role !== 'admin')) && u.role === 'admin' && db.prepare("select count(*) as n from users where role = 'admin' and active = 1").get().n <= 1) throw new HttpError(400, 'Keep at least one active administrator');
    db.prepare('update users set role = coalesce(?, role), active = coalesce(?, active), name = coalesce(?, name), pass_hash = coalesce(?, pass_hash), totp_secret = case when ? then null else totp_secret end, failed_logins = 0, locked_until = null where id = ?')
      .run(b.role ?? null, b.active === undefined ? null : b.active ? 1 : 0, b.name ?? null, b.password ? hashPassword(b.password) : null, b.resetMfa ? 1 : 0, id);
    if (b.active === false || b.password || b.resetMfa || b.role) db.prepare('delete from sessions where user_id = ?').run(id);
    log(req, 'user.updated', 'user', id, { role: b.role, active: b.active, passwordReset: !!b.password, mfaReset: !!b.resetMfa });
    res.json({ ok: true });
  }));

  // ================================================================ settings, outbox, audit (admin)
  r.get('/settings', need('settings.manage'), (_req, res) => res.json({
    notifyEmail: getSetting(db, 'notifyEmail', config.notifyEmail), smtpConfigured: !!config.smtpUrl, mailFrom: config.mailFrom, baseUrl: config.baseUrl,
    outbox: db.prepare('select id, recipient, subject, status, attempts, error, created_at, sent_at from outbox order by id desc limit 50').all(),
  }));
  r.put('/settings', need('settings.manage'), wrap(async (req, res) => {
    const b = parse(z.object({ notifyEmail: z.union([z.literal(''), z.string().trim().toLowerCase().email('Enter a valid email address')]) }), req.body);
    setSetting(db, 'notifyEmail', b.notifyEmail); log(req, 'settings.updated', 'settings', 'notifyEmail', { notifyEmail: b.notifyEmail });
    res.json({ ok: true });
  }));
  r.get('/audit', need('audit.view'), (req, res) => res.json(db.prepare('select a.id, a.at, a.action, a.object, a.object_id, a.ip, a.detail, u.name as user from audit a left join users u on u.id = a.user_id order by a.id desc limit ?').all(Math.min(Number(req.query.limit) || 300, 2000))));

  r.use(() => { throw new HttpError(404, 'Not found'); });
  return r;
}
