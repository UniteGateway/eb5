/**
 * Staff CRM API under /api/crm. Cookie session (httpOnly, SameSite=Strict, Secure in production); every state-changing
 * request must carry the header `X-GOEB5: 1` (blocks cross-site form posts). Permissions are checked here for every call.
 */
import { Router } from 'express';
import { z } from 'zod';
import { config } from './config.js';
import { audit, getSetting, setSetting } from './db.js';
import { HttpError, parse, rateLimit, wrap } from './http.js';
import { addActivity, notifyTeam, registerLead } from './leads.js';
import { decrypt, encrypt, hashPassword, lookupHash, newToken, newTotpSecret, normEmail, normPhone, strongPassword, tokenHash, totpUri, verifyPassword, verifyTotp } from './security.js';
import { CLOSED, ConsultationSchema, CONTACT_PREFS, FORBIDDEN_CLAIMS, IMPORT_COLUMNS, IMPORT_MAX, LeadSchema, PERMISSIONS, READINESS, ROLE_LABELS, ROLES, SOURCES, STAGE_GROUPS, STAGES, TIMELINES, can, importRows, parseCsv, toCsv } from './rules.js';

const COOKIE = 'goeb5_sid';
const SESSION_HOURS = 12;
const cookieOpts = () => ({ httpOnly: true, sameSite: 'strict', secure: config.production, path: '/', maxAge: SESSION_HOURS * 3600_000 });
const needsMfa = (u) => !!u.totp_secret || (u.role === 'admin' && config.requireAdminMfa);
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, roleLabel: ROLE_LABELS[u.role], mfaEnabled: !!u.totp_secret, active: !!u.active, createdAt: u.created_at });
const int = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found'); return n; };
const LIVE = 'duplicate_of is null';

export function crmRouter(db) {
  const r = Router();

  // ---- CSRF guard for anything that changes state
  r.use((req, _res, next) => { if (!['GET', 'HEAD'].includes(req.method) && req.get('X-GOEB5') !== '1') throw new HttpError(403, 'Missing request header'); next(); });

  /** Load the session. `allowPartial` lets a signed-in user who still owes two-step sign-in reach the MFA endpoints only. */
  async function session(req, allowPartial = false) {
    const t = req.cookies?.[COOKIE]; if (!t) throw new HttpError(401, 'Please sign in');
    const s = await db.one(`select s.id, s.mfa_ok, s.totp_pending, u.id as user_id, u.email, u.name, u.role, u.active, u.totp_secret, u.created_at
      from sessions s join users u on u.id = s.user_id where s.id = ? and s.expires_at > now()`, tokenHash(t));
    if (!s || !s.active) throw new HttpError(401, 'Your session has ended. Please sign in again.');
    const user = { id: s.user_id, email: s.email, name: s.name, role: s.role, active: s.active, totp_secret: s.totp_secret, created_at: s.created_at };
    if (!allowPartial && needsMfa(user) && !s.mfa_ok) throw new HttpError(401, 'Two-step sign-in required');
    req.user = user; req.sid = s.id; return s;
  }
  const need = (perm) => wrap(async (req, _res, next) => { await session(req); if (perm && !can(req.user.role, perm)) throw new HttpError(403, 'Your role does not allow this'); next(); });
  const log = (req, action, object, objectId, detail) => audit(db, { userId: req.user?.id ?? null, action, object, objectId, ip: req.ip, detail });

  // ================================================================ sign-in
  r.post('/login', rateLimit(db, { key: 'login', limit: () => Number(process.env.LOGIN_RATE_LIMIT || 10), windowMs: 60_000 }), wrap(async (req, res) => {
    const b = parse(z.object({ email: z.string().trim().min(3, 'Enter your email').max(200), password: z.string().min(1, 'Enter your password').max(200) }), req.body);
    const u = await db.one('select * from users where lower(email) = lower(?)', b.email);
    const bad = () => { throw new HttpError(401, 'Email or password is incorrect'); };
    if (!u || !u.active) { await audit(db, { action: 'auth.failed', ip: req.ip, detail: { reason: 'unknown_or_inactive' } }); return bad(); }
    if (u.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(423, 'Too many failed attempts. Try again in 15 minutes or ask an administrator.');
    if (!verifyPassword(b.password, u.pass_hash)) {
      const n = u.failed_logins + 1;
      await db.run("update users set failed_logins = ?, locked_until = case when ?::int >= 5 then now() + interval '15 minutes' else locked_until end where id = ?", n >= 5 ? 0 : n, n, u.id);
      await audit(db, { userId: u.id, action: 'auth.failed', ip: req.ip, detail: { attempt: n } }); return bad();
    }
    await db.run('update users set failed_logins = 0, locked_until = null where id = ?', u.id);
    const token = newToken();
    await db.run(`insert into sessions (id, user_id, mfa_ok, expires_at, ip) values (?, ?, ?, now() + interval '${SESSION_HOURS} hours', ?)`, tokenHash(token), u.id, !needsMfa(u), req.ip);
    await db.run('delete from sessions where expires_at < now()');
    await audit(db, { userId: u.id, action: 'auth.password_ok', ip: req.ip });
    res.cookie(COOKIE, token, cookieOpts());
    res.json({ next: u.totp_secret ? 'mfa' : needsMfa(u) ? 'mfa_setup' : 'done' });
  }));

  r.post('/login/mfa', rateLimit(db, { key: 'mfa', limit: 10, windowMs: 60_000 }), wrap(async (req, res) => {
    const s = await session(req, true);
    if (!req.user.totp_secret) throw new HttpError(400, 'Two-step sign-in is not set up');
    if (!verifyTotp(req.user.totp_secret, req.body?.code)) { await log(req, 'auth.mfa_failed'); throw new HttpError(401, 'That code is not right. Check your authenticator app and try again.'); }
    await db.run('update sessions set mfa_ok = true where id = ?', s.id); await log(req, 'auth.signed_in');
    res.json({ next: 'done' });
  }));

  /** Start authenticator setup: returns a secret and an otpauth:// link (type the key, or open the link on the phone). */
  r.post('/mfa/setup', wrap(async (req, res) => {
    await session(req, true);
    if (req.user.totp_secret) throw new HttpError(409, 'Two-step sign-in is already on');
    const secret = newTotpSecret();
    await db.run('update sessions set totp_pending = ? where id = ?', encrypt(secret), req.sid);
    res.json({ secret, uri: totpUri(secret, req.user.email) });
  }));
  r.post('/mfa/enable', wrap(async (req, res) => {
    const s = await session(req, true);
    if (!s.totp_pending) throw new HttpError(400, 'Start the setup again');
    const secret = decrypt(s.totp_pending);
    if (!verifyTotp(secret, req.body?.code)) throw new HttpError(400, 'That code is not right. Wait for a new code and try again.');
    await db.tx(async (t) => {
      await t.run('update users set totp_secret = ? where id = ?', secret, req.user.id);
      await t.run('update sessions set mfa_ok = false where user_id = ? and id <> ?', req.user.id, req.sid); // other sessions must re-verify
      await t.run('update sessions set mfa_ok = true, totp_pending = null where id = ?', req.sid);
    });
    await log(req, 'auth.mfa_enabled');
    res.json({ ok: true });
  }));

  r.post('/logout', wrap(async (req, res) => {
    const t = req.cookies?.[COOKIE]; if (t) await db.run('delete from sessions where id = ?', tokenHash(t));
    res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true });
  }));

  r.get('/me', wrap(async (req, res) => {
    const s = await session(req, true);
    const owesMfa = needsMfa(req.user) && !s.mfa_ok;
    res.json({ user: publicUser(req.user), mfa: owesMfa ? (req.user.totp_secret ? 'required' : 'setup') : 'ok',
      permissions: Object.keys(PERMISSIONS).filter((p) => can(req.user.role, p)) });
  }));

  r.post('/me/password', need(), wrap(async (req, res) => {
    const b = parse(z.object({ current: z.string(), next: z.string().refine(strongPassword, 'Use at least 12 characters, with letters and a number or symbol') }), req.body);
    const u = await db.one('select pass_hash from users where id = ?', req.user.id);
    if (!verifyPassword(b.current, u.pass_hash)) throw new HttpError(400, 'Your current password is not right');
    await db.run('update users set pass_hash = ? where id = ?', hashPassword(b.next), req.user.id);
    await db.run('delete from sessions where user_id = ? and id <> ?', req.user.id, req.sid);
    await log(req, 'auth.password_changed'); res.json({ ok: true });
  }));

  // ================================================================ reference data
  r.get('/meta', need(), wrap(async (_req, res) => res.json({
    stages: STAGES, stageGroups: STAGE_GROUPS, readiness: READINESS, timelines: TIMELINES, contactPrefs: CONTACT_PREFS, sources: SOURCES, roles: ROLES, roleLabels: ROLE_LABELS,
    importColumns: IMPORT_COLUMNS, importMax: IMPORT_MAX,
    users: await db.all('select id, name, role from users where active order by name'),
  })));

  // ================================================================ dashboard
  r.get('/dashboard', need('leads.view'), wrap(async (req, res) => {
    const n = async (sql, ...a) => Object.values(await db.one(sql, ...a))[0];
    const total = await n(`select count(*) from leads where ${LIVE}`);
    const reachedConsult = await n(`select count(*) from leads where ${LIVE} and stage >= 4 and stage < ${CLOSED}`);
    const byStageRows = await db.all(`select stage, count(*) as n from leads where ${LIVE} group by stage`);
    res.json({
      totals: {
        enquiries: total, newThisWeek: await n(`select count(*) from leads where ${LIVE} and created_at >= now() - interval '7 days'`),
        open: await n(`select count(*) from leads where ${LIVE} and stage < ${CLOSED}`),
        activeConsultants: await n("select count(*) from users where active and role in ('consultant','manager')"),
        upcomingConsultations: await n("select count(*) from consultations where status = 'scheduled' and scheduled_at >= now()"),
        applications: await n('select count(*) from applications'), applicationsToReview: await n("select count(*) from applications where status in ('submitted','under_review')"),
        overdueTasks: await n('select count(*) from tasks where done_at is null and due_on < current_date'),
        overdueFollowUps: await n(`select count(*) from leads where ${LIVE} and stage < ${CLOSED} and follow_up_on < current_date`),
        possibleDuplicates: await n('select count(*) from leads where duplicate_of is not null'),
        conversionPct: total ? Math.round((reachedConsult / total) * 100) : 0,
      },
      byStage: STAGES.map((name, i) => ({ name, n: byStageRows.find((x) => x.stage === i)?.n ?? 0 })),
      byCountry: await db.all(`select country as label, count(*) as n from leads where ${LIVE} group by country order by n desc, country limit 10`),
      bySource: await db.all(`select source as label, count(*) as n, sum(case when stage >= 4 and stage < ${CLOSED} then 1 else 0 end) as consulted from leads where ${LIVE} group by source order by n desc`),
      myTasks: await db.all('select t.id, t.title, t.due_on, t.lead_id, l.full_name as lead from tasks t left join leads l on l.id = t.lead_id where t.done_at is null and t.assignee_id = ? order by t.due_on limit 8', req.user.id),
      upcoming: await db.all("select c.id, c.scheduled_at, c.timezone, c.mode, l.full_name as lead, l.id as lead_id from consultations c join leads l on l.id = c.lead_id where c.status = 'scheduled' and c.scheduled_at >= now() order by c.scheduled_at limit 6"),
    });
  }));

  // ================================================================ leads
  /** Consultants see leads they own or consult on; other roles see all. */
  const scope = (req) => (req.user.role === 'consultant' ? { sql: ' and (l.owner_id = ? or exists (select 1 from consultations c where c.lead_id = l.id and c.consultant_id = ?))', args: [req.user.id, req.user.id] } : { sql: '', args: [] });
  const getLead = async (req, id) => {
    const s = scope(req);
    const l = await db.one(`select l.* from leads l where l.id = ?${s.sql}`, id, ...s.args);
    if (!l) throw new HttpError(404, 'Not found');
    return l;
  };
  const leadRow = (l) => ({ id: l.id, code: l.code, fullName: l.full_name, country: l.country, city: l.city, source: l.source, stage: l.stage, stageLabel: STAGES[l.stage],
    priority: l.priority, ownerId: l.owner_id, owner: l.owner ?? null, followUpOn: l.follow_up_on, readiness: l.readiness, timeline: l.timeline, createdAt: l.created_at, updatedAt: l.updated_at,
    duplicateOf: l.duplicate_of, closedReason: l.closed_reason });

  r.get('/leads', need('leads.view'), wrap(async (req, res) => {
    const q = req.query; const s = scope(req); const w = []; const a = [];
    w.push(q.duplicates === '1' ? 'l.duplicate_of is not null' : 'l.duplicate_of is null');
    if (q.stage !== undefined && q.stage !== '' && /^\d+$/.test(q.stage)) { w.push('l.stage = ?'); a.push(Number(q.stage)); }
    if (q.open === '1') w.push(`l.stage < ${CLOSED}`);
    if (q.country) { w.push('l.country = ?'); a.push(String(q.country)); }
    if (q.source) { w.push('l.source = ?'); a.push(String(q.source)); }
    if (q.owner) { if (q.owner === 'none') w.push('l.owner_id is null'); else { w.push('l.owner_id = ?'); a.push(int(q.owner)); } }
    if (q.priority) { w.push('l.priority = ?'); a.push(String(q.priority)); }
    if (q.overdue === '1') w.push('l.follow_up_on < current_date');
    if (q.q && String(q.q).trim().length > 1) {
      const t = String(q.q).trim();
      if (t.includes('@')) { w.push('l.email_hash = ?'); a.push(lookupHash(normEmail(t))); }
      else if (/^[+\d\s()-]{7,}$/.test(t)) { w.push('l.phone_hash = ?'); a.push(lookupHash(normPhone(t))); }
      else { w.push('(l.full_name ilike ? or l.code ilike ? or l.city ilike ?)'); a.push(`%${t}%`, `%${t}%`, `%${t}%`); }
    }
    const limit = Math.min(Number(q.limit) || 200, 500); const offset = Math.max(Number(q.offset) || 0, 0);
    const where = w.join(' and ') + s.sql;
    const rows = await db.all(`select l.*, u.name as owner from leads l left join users u on u.id = l.owner_id where ${where} order by l.updated_at desc, l.id desc limit ? offset ?`, ...a, ...s.args, limit, offset);
    const { n } = await db.one(`select count(*) as n from leads l where ${where}`, ...a, ...s.args);
    res.json({ total: n, rows: rows.map(leadRow), countries: (await db.all('select distinct country from leads order by country')).map((x) => x.country) });
  }));

  r.post('/leads', need('leads.edit'), wrap(async (req, res) => {
    const b = parse(LeadSchema, { ...req.body, source: req.body?.source || 'manual' });
    const out = await db.tx((t) => registerLead(t, b, { userId: req.user.id, ip: req.ip, source: b.source }));
    await notifyTeam(db, out.duplicate ? `Possible duplicate added by staff (${out.duplicateOf})` : `New lead ${out.code}`, [`Name: ${b.fullName}`, `Country: ${b.country}`, `Source: ${b.source} (added by ${req.user.name})`], `/leads/${out.id}`);
    res.status(201).json(out);
  }));

  r.get('/leads/export.csv', need('leads.export'), wrap(async (req, res) => {
    const rows = await db.all(`select l.*, u.name as owner from leads l left join users u on u.id = l.owner_id where l.${LIVE} order by l.id`);
    const withContact = can(req.user.role, 'leads.contact') && req.query.contact === '1';
    const head = ['code', 'fullName', 'country', 'city', 'source', 'stage', 'priority', 'owner', 'followUpOn', 'readiness', 'timeline', 'createdAt', ...(withContact ? ['email', 'phone'] : [])];
    const body = rows.map((l) => { const c = withContact ? decrypt(l.contact_enc) : null; return [l.code, l.full_name, l.country, l.city, l.source, STAGES[l.stage], l.priority, l.owner, l.follow_up_on, l.readiness, l.timeline, l.created_at, ...(c ? [c.email, c.phone] : [])]; });
    await log(req, 'leads.exported', 'lead', null, { rows: rows.length, withContact });
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="goeb5-leads-${new Date().toISOString().slice(0, 10)}.csv"`).send('﻿' + toCsv([head, ...body]));
  }));

  r.post('/leads/import', need('leads.import'), wrap(async (req, res) => {
    const b = parse(z.object({ csv: z.string().min(1, 'Choose a CSV file').max(2_000_000, 'The file is too large'), dryRun: z.boolean().optional() }), req.body);
    const p = importRows(parseCsv(b.csv));
    if (p.fatal) throw new HttpError(400, p.errors[0].message);
    if (b.dryRun) return res.json({ dryRun: true, valid: p.ok.length, errors: p.errors, max: IMPORT_MAX });
    const created = []; const duplicates = [];
    await db.tx(async (t) => { for (const { row, lead } of p.ok) { const o = await registerLead(t, lead, { userId: req.user.id, ip: req.ip, source: 'import' }); (o.duplicate ? duplicates : created).push({ row, id: o.id, code: o.code }); } });
    await log(req, 'leads.imported', 'lead', null, { created: created.length, duplicates: duplicates.length, rejected: p.errors.length });
    if (created.length || duplicates.length) await notifyTeam(db, `CSV import: ${created.length} new lead${created.length === 1 ? '' : 's'}`, [`New leads: ${created.length}`, `Possible duplicates kept for review: ${duplicates.length}`, `Rows rejected: ${p.errors.length}`, `Imported by ${req.user.name}`], '/leads');
    res.json({ dryRun: false, created, duplicates, errors: p.errors });
  }));

  r.get('/leads/:id', need('leads.view'), wrap(async (req, res) => {
    const l = await getLead(req, int(req.params.id));
    const seeContact = can(req.user.role, 'leads.contact');
    if (seeContact) await log(req, 'lead.viewed', 'lead', l.id);
    const owner = l.owner_id ? (await db.one('select name from users where id = ?', l.owner_id))?.name : null;
    res.json({
      ...leadRow({ ...l, owner }), contact: seeContact ? decrypt(l.contact_enc) : null, contactPref: l.contact_pref, family: l.family, consentAt: l.consent_at, consentText: l.consent_text,
      duplicateOfCode: l.duplicate_of ? (await db.one('select code from leads where id = ?', l.duplicate_of))?.code : null,
      duplicates: await db.all('select id, code, source, created_at from leads where duplicate_of = ? order by id', l.id),
      activities: await db.all('select a.id, a.at, a.kind, a.text, u.name as by from activities a left join users u on u.id = a.user_id where a.lead_id = ? order by a.id desc', l.id),
      applications: await db.all('select id, code, status, created_at from applications where lead_id = ? order by id desc', l.id),
      consultations: await db.all('select c.*, u.name as consultant from consultations c left join users u on u.id = c.consultant_id where c.lead_id = ? order by c.scheduled_at desc', l.id),
      tasks: await db.all('select t.*, u.name as assignee from tasks t left join users u on u.id = t.assignee_id where t.lead_id = ? order by t.done_at is not null, t.due_on', l.id),
    });
  }));

  r.patch('/leads/:id', need('leads.edit'), wrap(async (req, res) => {
    const l = await getLead(req, int(req.params.id));
    const b = parse(z.object({
      stage: z.number().int().min(0).max(CLOSED).optional(), note: z.string().trim().max(1000).optional(), closedReason: z.string().trim().max(300).optional(),
      ownerId: z.number().int().positive().nullable().optional(), followUpOn: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).nullable().optional(),
      priority: z.enum(['low', 'normal', 'high']).optional(), readiness: z.enum(READINESS).optional(), timeline: z.enum(TIMELINES).optional(),
      city: z.string().trim().max(80).optional(), country: z.string().trim().min(2).max(60).optional(), family: z.string().trim().max(200).optional(),
      email: z.union([z.literal(''), z.string().trim().toLowerCase().email()]).optional(), phone: z.union([z.literal(''), z.string().trim().min(7).max(20)]).optional(),
    }), req.body);
    if (b.stage === CLOSED && !b.closedReason && !l.closed_reason) throw new HttpError(400, 'Give a reason for closing the lead', { issues: [{ path: 'closedReason', message: 'Required when closing' }] });
    const newOwner = b.ownerId ? await db.one('select name from users where id = ? and active', b.ownerId) : null;
    if (b.ownerId && !newOwner) throw new HttpError(400, 'Choose an active team member');
    if ((b.email !== undefined || b.phone !== undefined) && !can(req.user.role, 'leads.contact')) throw new HttpError(403, 'Your role cannot change contact details');
    if (b.note && FORBIDDEN_CLAIMS.test(b.note)) throw new HttpError(400, 'Notes must not promise visas, approvals or returns', { issues: [{ path: 'note', message: 'Remove promises of visas, approvals or returns' }] });
    await db.tx(async (t) => {
      const set = []; const a = [];
      const put = (col, v) => { set.push(`${col} = ?`); a.push(v); };
      const stageChanged = b.stage !== undefined && b.stage !== l.stage;
      if (stageChanged) { put('stage', b.stage); await addActivity(t, l.id, 'stage', `${STAGES[l.stage]} → ${STAGES[b.stage]}${b.note ? ` — ${b.note}` : ''}`, req.user.id); }
      if (b.stage === CLOSED && b.closedReason) put('closed_reason', b.closedReason);
      if (b.ownerId !== undefined && b.ownerId !== l.owner_id) { put('owner_id', b.ownerId); await addActivity(t, l.id, 'assign', b.ownerId ? `Assigned to ${newOwner.name}` : 'Unassigned', req.user.id); }
      if (b.followUpOn !== undefined && (b.followUpOn || null) !== l.follow_up_on) { put('follow_up_on', b.followUpOn || null); if (b.followUpOn) await addActivity(t, l.id, 'follow_up', `Follow up on ${b.followUpOn}`, req.user.id); }
      for (const k of ['priority', 'readiness', 'timeline', 'city', 'country', 'family']) if (b[k] !== undefined) put(k, b[k] || null);
      if (b.email !== undefined || b.phone !== undefined) {
        const c = decrypt(l.contact_enc); const next = { email: b.email !== undefined ? b.email || null : c.email, phone: b.phone !== undefined ? b.phone || null : c.phone };
        if (!next.email && !next.phone) throw new HttpError(400, 'Keep an email or a phone number');
        put('contact_enc', encrypt(next)); put('email_hash', lookupHash(normEmail(next.email))); put('phone_hash', lookupHash(normPhone(next.phone)));
        await addActivity(t, l.id, 'contact', 'Contact details updated', req.user.id);
      }
      if (b.note && !stageChanged) await addActivity(t, l.id, 'note', b.note, req.user.id);
      if (set.length) { set.push('updated_at = now()'); await t.run(`update leads set ${set.join(', ')} where id = ?`, ...a, l.id); }
      await audit(t, { userId: req.user.id, ip: req.ip, action: 'lead.updated', object: 'lead', objectId: l.id, detail: { fields: Object.keys(b).filter((k) => !['email', 'phone', 'note'].includes(k)) } });
    });
    res.json({ ok: true });
  }));

  r.post('/leads/:id/notes', need('leads.edit'), wrap(async (req, res) => {
    const l = await getLead(req, int(req.params.id));
    const b = parse(z.object({ text: z.string().trim().min(2, 'Write a note').max(4000), kind: z.enum(['note', 'call', 'email', 'whatsapp', 'meeting']).default('note') }), req.body);
    if (FORBIDDEN_CLAIMS.test(b.text)) throw new HttpError(400, 'Notes must not promise visas, approvals or returns', { issues: [{ path: 'text', message: 'Remove promises of visas, approvals or returns' }] });
    await addActivity(db, l.id, b.kind, b.text, req.user.id);
    await db.run("update leads set updated_at = now(), stage = case when stage = 0 and ?::text in ('call','email','whatsapp','meeting') then 2 else stage end where id = ?", b.kind, l.id);
    res.status(201).json({ ok: true });
  }));

  // ================================================================ applications
  r.get('/applications', need('leads.view'), wrap(async (req, res) => {
    const s = scope(req); const st = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    res.json(await db.all(`select a.id, a.code, a.status, a.created_at, a.reviewed_at, l.id as lead_id, l.full_name, l.country, l.code as lead_code from applications a join leads l on l.id = a.lead_id where true${st ? ' and a.status = ?' : ''}${s.sql} order by a.id desc limit 500`, ...(st ? [st] : []), ...s.args));
  }));
  r.get('/applications/:id', need('leads.contact'), wrap(async (req, res) => {
    const a = await db.one('select a.*, l.full_name, l.code as lead_code, u.name as reviewer from applications a join leads l on l.id = a.lead_id left join users u on u.id = a.reviewed_by where a.id = ?', int(req.params.id));
    if (!a) throw new HttpError(404, 'Not found');
    await getLead(req, a.lead_id); // scope check
    await log(req, 'application.viewed', 'application', a.id);
    res.json({ id: a.id, code: a.code, status: a.status, createdAt: a.created_at, reviewNote: a.review_note, reviewer: a.reviewer, reviewedAt: a.reviewed_at, leadId: a.lead_id, leadCode: a.lead_code, data: decrypt(a.data_enc) });
  }));
  r.post('/applications/:id/review', need('applications.review'), wrap(async (req, res) => {
    const a = await db.one('select * from applications where id = ?', int(req.params.id)); if (!a) throw new HttpError(404, 'Not found');
    const b = parse(z.object({ status: z.enum(['under_review', 'needs_info', 'accepted', 'declined']), note: z.string().trim().min(3, 'Add a short note').max(1000) }), req.body);
    await db.tx(async (t) => {
      await t.run('update applications set status = ?, review_note = ?, reviewed_by = ?, reviewed_at = now() where id = ?', b.status, b.note, req.user.id, a.id);
      await addActivity(t, a.lead_id, 'application', `Application ${a.code}: ${b.status.replace('_', ' ')} — ${b.note}`, req.user.id);
      await audit(t, { userId: req.user.id, ip: req.ip, action: 'application.reviewed', object: 'application', objectId: a.id, detail: { status: b.status } });
    });
    res.json({ ok: true });
  }));

  // ================================================================ consultations
  r.get('/consultations', need('consultations.manage'), wrap(async (req, res) => {
    const mine = req.user.role === 'consultant'; const st = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    res.json(await db.all(`select c.*, l.full_name as lead, l.code as lead_code, u.name as consultant from consultations c join leads l on l.id = c.lead_id left join users u on u.id = c.consultant_id
      where true ${st ? 'and c.status = ?' : ''} ${mine ? 'and (c.consultant_id = ? or l.owner_id = ?)' : ''} order by c.scheduled_at ${st === 'scheduled' ? 'asc' : 'desc'} limit 500`,
      ...(st ? [st] : []), ...(mine ? [req.user.id, req.user.id] : [])));
  }));
  r.post('/consultations', need('consultations.manage'), wrap(async (req, res) => {
    const b = parse(ConsultationSchema, req.body);
    const l = await getLead(req, b.leadId);
    if (new Date(b.scheduledAt) < new Date(Date.now() - 5 * 60_000)) throw new HttpError(400, 'Choose a time in the future', { issues: [{ path: 'scheduledAt', message: 'Choose a time in the future' }] });
    if (b.consultantId && !(await db.one('select 1 as x from users where id = ? and active', b.consultantId))) throw new HttpError(400, 'Choose an active team member');
    const id = await db.tx(async (t) => {
      const r2 = await t.run('insert into consultations (lead_id, scheduled_at, timezone, duration_min, mode, meeting_link, consultant_id, outcome, created_by) values (?, ?, ?, ?, ?, ?, ?, ?, ?) returning id',
        l.id, new Date(b.scheduledAt).toISOString(), b.timezone, b.durationMin, b.mode, b.meetingLink || null, b.consultantId ?? req.user.id, b.agenda ? `Agenda: ${b.agenda}` : null, req.user.id);
      await t.run(`update leads set stage = greatest(stage, 3), updated_at = now() where id = ? and stage < ${CLOSED}`, l.id);
      let when; try { when = new Date(b.scheduledAt).toLocaleString('en-GB', { timeZone: b.timezone, dateStyle: 'medium', timeStyle: 'short' }); } catch { when = new Date(b.scheduledAt).toISOString(); }
      await addActivity(t, l.id, 'consultation', `Consultation booked for ${when} (${b.timezone}, ${b.mode})`, req.user.id);
      await audit(t, { userId: req.user.id, ip: req.ip, action: 'consultation.created', object: 'consultation', objectId: r2.id });
      return r2.id;
    });
    res.status(201).json({ id });
  }));
  r.patch('/consultations/:id', need('consultations.manage'), wrap(async (req, res) => {
    const c = await db.one('select * from consultations where id = ?', int(req.params.id)); if (!c) throw new HttpError(404, 'Not found');
    await getLead(req, c.lead_id);
    const b = parse(z.object({ status: z.enum(['scheduled', 'completed', 'no_show', 'cancelled']).optional(), outcome: z.string().trim().max(4000).optional(),
      scheduledAt: z.string().datetime({ offset: true }).optional(), timezone: z.string().trim().min(2).max(60).optional(),
      meetingLink: z.union([z.literal(''), z.string().url().refine((u) => u.startsWith('https://'), 'Use an https:// link')]).optional() }), req.body);
    if (b.outcome && FORBIDDEN_CLAIMS.test(b.outcome)) throw new HttpError(400, 'Notes must not promise visas, approvals or returns');
    await db.tx(async (t) => {
      await t.run('update consultations set status = coalesce(?, status), outcome = coalesce(?, outcome), scheduled_at = coalesce(?::timestamptz, scheduled_at), timezone = coalesce(?, timezone), meeting_link = case when ?::boolean then ? else meeting_link end where id = ?',
        b.status ?? null, b.outcome || null, b.scheduledAt ? new Date(b.scheduledAt).toISOString() : null, b.timezone ?? null, b.meetingLink !== undefined, b.meetingLink || null, c.id);
      if (b.status === 'completed') await t.run(`update leads set stage = greatest(stage, 4), updated_at = now() where id = ? and stage < ${CLOSED}`, c.lead_id);
      if (b.status && b.status !== c.status) await addActivity(t, c.lead_id, 'consultation', `Consultation ${b.status.replace('_', ' ')}${b.outcome ? ` — ${b.outcome}` : ''}`, req.user.id);
      else if (b.scheduledAt) await addActivity(t, c.lead_id, 'consultation', 'Consultation rescheduled', req.user.id);
      await audit(t, { userId: req.user.id, ip: req.ip, action: 'consultation.updated', object: 'consultation', objectId: c.id, detail: { status: b.status } });
    });
    res.json({ ok: true });
  }));

  // ================================================================ tasks
  r.get('/tasks', need('tasks.manage'), wrap(async (req, res) => {
    const who = req.query.all === '1' && req.user.role !== 'consultant' ? null : req.user.id;
    res.json(await db.all(`select t.*, l.full_name as lead, u.name as assignee from tasks t left join leads l on l.id = t.lead_id left join users u on u.id = t.assignee_id
      where ${req.query.done === '1' ? 't.done_at is not null' : 't.done_at is null'} ${who ? 'and t.assignee_id = ?' : ''} order by ${req.query.done === '1' ? 't.done_at desc' : 't.due_on, t.id'} limit 500`, ...(who ? [who] : [])));
  }));
  r.post('/tasks', need('tasks.manage'), wrap(async (req, res) => {
    const b = parse(z.object({ title: z.string().trim().min(3, 'Describe the task').max(200), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date'), leadId: z.number().int().positive().nullable().optional(), assigneeId: z.number().int().positive().nullable().optional() }), req.body);
    if (b.leadId) await getLead(req, b.leadId);
    if (b.assigneeId && !(await db.one('select 1 as x from users where id = ? and active', b.assigneeId))) throw new HttpError(400, 'Choose an active team member');
    const r2 = await db.run('insert into tasks (lead_id, title, due_on, assignee_id, created_by) values (?, ?, ?, ?, ?) returning id', b.leadId ?? null, b.title, b.dueOn, b.assigneeId ?? req.user.id, req.user.id);
    if (b.leadId) await addActivity(db, b.leadId, 'task', `Task: ${b.title} (due ${b.dueOn})`, req.user.id);
    res.status(201).json({ id: r2.id });
  }));
  r.post('/tasks/:id/done', need('tasks.manage'), wrap(async (req, res) => {
    const t = await db.one('select * from tasks where id = ?', int(req.params.id)); if (!t) throw new HttpError(404, 'Not found');
    if (req.user.role === 'consultant' && t.assignee_id !== req.user.id) throw new HttpError(403, 'Only the assignee can complete this task');
    await db.run('update tasks set done_at = now() where id = ? and done_at is null', t.id);
    if (t.lead_id) await addActivity(db, t.lead_id, 'task', `Done: ${t.title}`, req.user.id);
    res.json({ ok: true });
  }));

  // ================================================================ reports
  r.get('/reports', need('leads.view'), wrap(async (_req, res) => {
    const conv = (col) => db.all(`select ${col} as label, count(*) as leads, sum(case when stage >= 4 and stage < ${CLOSED} then 1 else 0 end) as consulted, sum(case when stage >= 8 and stage < ${CLOSED} then 1 else 0 end) as engaged from leads where ${LIVE} group by ${col} order by leads desc`);
    const aging = await db.all(`select stage, count(*) as n, round(avg(extract(epoch from now() - updated_at) / 86400)::numeric, 1) as "avgDays", floor(max(extract(epoch from now() - updated_at) / 86400)) as "maxDays" from leads where ${LIVE} group by stage order by stage`);
    res.json({
      countryConversion: await conv('country'), sourceConversion: await conv('source'),
      ownerPerformance: await db.all(`select coalesce(u.name, 'Unassigned') as label, count(l.id) as leads, sum(case when l.stage >= 4 and l.stage < ${CLOSED} then 1 else 0 end) as consulted,
        (select count(*) from consultations c where c.consultant_id = u.id and c.status = 'completed') as consultations from leads l left join users u on u.id = l.owner_id where l.${LIVE} group by u.id, u.name order by leads desc`),
      pipelineAging: aging.map((x) => ({ label: STAGES[x.stage], n: x.n, avgDays: x.avgDays, maxDays: x.maxDays })),
      consultations: await db.all('select status as label, count(*) as n from consultations group by status order by status'),
      applications: await db.all('select status as label, count(*) as n from applications group by status order by status'),
    });
  }));

  // ================================================================ users (admin)
  r.get('/users', need('users.manage'), wrap(async (_req, res) => res.json((await db.all('select * from users order by active desc, name')).map(publicUser))));
  r.post('/users', need('users.manage'), wrap(async (req, res) => {
    const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), name: z.string().trim().min(2).max(100), role: z.enum(ROLES), password: z.string().refine(strongPassword, 'Use at least 12 characters, with letters and a number or symbol') }), req.body);
    if (await db.one('select 1 as x from users where lower(email) = ?', b.email)) throw new HttpError(409, 'That email already has an account');
    const r2 = await db.run('insert into users (email, name, role, pass_hash) values (?, ?, ?, ?) returning id', b.email, b.name, b.role, hashPassword(b.password));
    await log(req, 'user.created', 'user', r2.id, { role: b.role });
    res.status(201).json({ id: r2.id });
  }));
  r.patch('/users/:id', need('users.manage'), wrap(async (req, res) => {
    const id = int(req.params.id); const u = await db.one('select * from users where id = ?', id); if (!u) throw new HttpError(404, 'Not found');
    const b = parse(z.object({ role: z.enum(ROLES).optional(), active: z.boolean().optional(), name: z.string().trim().min(2).max(100).optional(), resetMfa: z.boolean().optional(),
      password: z.string().refine(strongPassword, 'Use at least 12 characters, with letters and a number or symbol').optional() }), req.body);
    const losingAdmin = b.active === false || (b.role && b.role !== 'admin');
    if (id === req.user.id && losingAdmin) throw new HttpError(400, 'You cannot remove your own administrator access');
    if (losingAdmin && u.role === 'admin' && (await db.one("select count(*) as n from users where role = 'admin' and active")).n <= 1) throw new HttpError(400, 'Keep at least one active administrator');
    await db.run('update users set role = coalesce(?, role), active = coalesce(?, active), name = coalesce(?, name), pass_hash = coalesce(?, pass_hash), totp_secret = case when ?::boolean then null else totp_secret end, failed_logins = 0, locked_until = null where id = ?',
      b.role ?? null, b.active ?? null, b.name ?? null, b.password ? hashPassword(b.password) : null, !!b.resetMfa, id);
    if (b.active === false || b.password || b.resetMfa || b.role) await db.run('delete from sessions where user_id = ?', id);
    await log(req, 'user.updated', 'user', id, { role: b.role, active: b.active, passwordReset: !!b.password, mfaReset: !!b.resetMfa });
    res.json({ ok: true });
  }));

  // ================================================================ settings, outbox, audit (admin)
  r.get('/settings', need('settings.manage'), wrap(async (_req, res) => res.json({
    notifyEmail: await getSetting(db, 'notifyEmail', config.notifyEmail), smtpConfigured: !!config.smtpUrl, mailFrom: config.mailFrom, baseUrl: config.baseUrl,
    outbox: await db.all('select id, recipient, subject, status, attempts, error, created_at, sent_at from outbox order by id desc limit 50'),
  })));
  r.put('/settings', need('settings.manage'), wrap(async (req, res) => {
    const b = parse(z.object({ notifyEmail: z.union([z.literal(''), z.string().trim().toLowerCase().email('Enter a valid email address')]) }), req.body);
    await setSetting(db, 'notifyEmail', b.notifyEmail); await log(req, 'settings.updated', 'settings', 'notifyEmail', { notifyEmail: b.notifyEmail });
    res.json({ ok: true });
  }));
  r.get('/audit', need('audit.view'), wrap(async (req, res) => res.json(await db.all('select a.id, a.at, a.action, a.object, a.object_id, a.ip, a.detail, u.name as user from audit a left join users u on u.id = a.user_id order by a.id desc limit ?', Math.min(Number(req.query.limit) || 300, 2000)))));

  r.use(() => { throw new HttpError(404, 'Not found'); });
  return r;
}
