/** Lead registration shared by the website forms, the CRM and CSV import: duplicate detection, consent record, timeline, team notice. */
import { audit, getSetting, nextCode } from './db.js';
import { sendMail } from './mail.js';
import { config } from './config.js';
import { encrypt, lookupHash, normEmail, normPhone } from './security.js';
import { CONSENT_TEXT, STAGES } from './rules.js';

export const addActivity = (db, leadId, kind, text, userId = null) =>
  db.prepare('insert into activities (lead_id, kind, text, user_id) values (?, ?, ?, ?)').run(leadId, kind, text, userId);

/** Least-loaded active manager gets new leads (round robin by open-lead count). */
function pickOwner(db) {
  const r = db.prepare(`select u.id from users u where u.active = 1 and u.role in ('manager','admin')
    order by case u.role when 'manager' then 0 else 1 end, (select count(*) from leads l where l.owner_id = u.id and l.stage < ${STAGES.length - 1}), u.id limit 1`).get();
  return r?.id ?? null;
}

/**
 * Register a prospect. A second record with the same email or phone is kept as a possible duplicate (closed, linked to the
 * original) so nothing is lost and nobody gets contacted twice.
 */
export function registerLead(db, lead, { userId = null, ip = null, source = lead.source || 'manual', note } = {}) {
  const eh = lookupHash(normEmail(lead.email)); const ph = lookupHash(normPhone(lead.phone));
  const dup = (eh || ph) ? db.prepare('select id, code from leads where duplicate_of is null and ((? is not null and email_hash = ?) or (? is not null and phone_hash = ?)) order by id limit 1').get(eh, eh, ph, ph) : null;
  const code = nextCode(db, 'leads', 'EB5L');
  const ownerId = dup ? null : (lead.ownerId ?? pickOwner(db));
  const r = db.prepare(`insert into leads (code, full_name, contact_enc, email_hash, phone_hash, country, city, source, stage, priority, owner_id,
      readiness, timeline, contact_pref, family, consent_at, consent_text, duplicate_of, closed_reason)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?)`).run(
    code, lead.fullName, encrypt({ email: lead.email ?? null, phone: lead.phone ?? null }), eh, ph, lead.country, lead.city ?? null, source,
    dup ? STAGES.length - 1 : 0, lead.priority ?? 'normal', ownerId, lead.readiness ?? null, lead.timeline ?? null, lead.contactPref ?? null,
    lead.family ?? null, CONSENT_TEXT, dup?.id ?? null, dup ? `Possible duplicate of ${dup.code}` : null);
  const id = Number(r.lastInsertRowid);
  addActivity(db, id, 'created', dup ? `Possible duplicate of ${dup.code} — kept for review, not contacted` : `Lead created (${source})`, userId);
  if (note) addActivity(db, id, 'note', note, userId);
  if (lead.notes) addActivity(db, id, 'note', lead.notes, userId);
  if (dup) addActivity(db, dup.id, 'duplicate', `New ${source} enquiry matched this lead (${code})`, userId);
  if (ownerId && !dup) db.prepare("insert into tasks (lead_id, title, due_on, assignee_id, created_by) values (?, ?, date('now', '+1 day'), ?, ?)").run(id, `First contact: ${lead.fullName}`, ownerId, userId);
  audit(db, { userId, ip, action: dup ? 'lead.duplicate' : 'lead.created', object: 'lead', objectId: id, detail: { code, source, duplicateOf: dup?.code ?? null } });
  return { id, code, duplicate: !!dup, duplicateOf: dup?.code ?? null, ownerId };
}

/**
 * Short notice to the team inbox (default info@goeb5.com). Reference, name, country and a CRM link only — contact and
 * financial details stay in the CRM behind sign-in. Never throws.
 */
export async function notifyTeam(db, subject, lines, path) {
  try {
    const to = getSetting(db, 'notifyEmail', config.notifyEmail);
    if (!to) return;
    const body = [...lines.filter(Boolean), '', `Open in the GO EB5 CRM (sign-in required): ${config.baseUrl}/crm/#${path}`, '',
      'Contact and financial details are kept in the CRM and are not included in this email.'].join('\n');
    await sendMail(db, to, `[GO EB5] ${subject}`, body);
  } catch (e) { console.error('[goeb5] team notice failed:', e.message); }
}
