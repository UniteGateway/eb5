/** Lead registration shared by the website forms, the CRM and CSV import: duplicate detection, consent record, timeline, team notice. */
import { audit, getSetting, nextCode } from './db.js';
import { sendMail } from './mail.js';
import { config } from './config.js';
import { encrypt, lookupHash, normEmail, normPhone } from './security.js';
import { CLOSED, CONSENT_TEXT } from './rules.js';

export const addActivity = (db, leadId, kind, text, userId = null) =>
  db.run('insert into activities (lead_id, kind, text, user_id) values (?, ?, ?, ?)', leadId, kind, text, userId);

/** Active managers get new leads first (fewest open leads wins); administrators only when there is no manager. */
async function pickOwner(db) {
  const r = await db.one(`select u.id from users u where u.active and u.role in ('manager','admin')
    order by case u.role when 'manager' then 0 else 1 end, (select count(*) from leads l where l.owner_id = u.id and l.stage < ${CLOSED}), u.id limit 1`);
  return r?.id ?? null;
}

/**
 * Register a prospect (call inside db.tx). A second record with the same email or phone is kept as a possible duplicate
 * (closed, linked to the original) so nothing is lost and nobody is contacted twice.
 */
export async function registerLead(db, lead, { userId = null, ip = null, source = lead.source || 'manual', note } = {}) {
  const eh = lookupHash(normEmail(lead.email)); const ph = lookupHash(normPhone(lead.phone));
  const dup = (eh || ph) ? await db.one('select id, code from leads where duplicate_of is null and ((email_hash = ?) or (phone_hash = ?)) order by id limit 1', eh, ph) : null;
  const code = await nextCode(db, 'lead_code_seq', 'EB5L');
  const ownerId = dup ? null : (lead.ownerId ?? await pickOwner(db));
  const { id } = await db.run(`insert into leads (code, full_name, contact_enc, email_hash, phone_hash, country, city, source, stage, priority, owner_id,
      readiness, timeline, contact_pref, family, consent_at, consent_text, duplicate_of, closed_reason)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), ?, ?, ?) returning id`,
    code, lead.fullName, encrypt({ email: lead.email ?? null, phone: lead.phone ?? null }), eh, ph, lead.country, lead.city ?? null, source,
    dup ? CLOSED : 0, lead.priority ?? 'normal', ownerId, lead.readiness ?? null, lead.timeline ?? null, lead.contactPref ?? null,
    lead.family ?? null, CONSENT_TEXT, dup?.id ?? null, dup ? `Possible duplicate of ${dup.code}` : null);
  await addActivity(db, id, 'created', dup ? `Possible duplicate of ${dup.code} — kept for review, not contacted` : `Lead created (${source})`, userId);
  if (note) await addActivity(db, id, 'note', note, userId);
  if (lead.notes) await addActivity(db, id, 'note', lead.notes, userId);
  if (dup) await addActivity(db, dup.id, 'duplicate', `New ${source} enquiry matched this lead (${code})`, userId);
  if (ownerId && !dup) await db.run("insert into tasks (lead_id, title, due_on, assignee_id, created_by) values (?, ?, current_date + 1, ?, ?)", id, `First contact: ${lead.fullName}`, ownerId, userId);
  await audit(db, { userId, ip, action: dup ? 'lead.duplicate' : 'lead.created', object: 'lead', objectId: id, detail: { code, source, duplicateOf: dup?.code ?? null } });
  return { id, code, duplicate: !!dup, duplicateOf: dup?.code ?? null, duplicateOfId: dup?.id ?? null, ownerId };
}

/**
 * Short notice to the team inbox (default info@goeb5.com). Reference, name, country and a CRM link only — contact and
 * financial details stay in the CRM behind sign-in. Never throws.
 */
export async function notifyTeam(db, subject, lines, path) {
  try {
    const to = await getSetting(db, 'notifyEmail', config.notifyEmail);
    if (!to) return;
    const body = [...lines.filter(Boolean), '', `Open in the GO EB5 CRM (sign-in required): ${config.baseUrl}/crm/#${path}`, '',
      'Contact and financial details are kept in the CRM and are not included in this email.'].join('\n');
    await sendMail(db, to, `[GO EB5] ${subject}`, body);
  } catch (e) { console.error('[goeb5] team notice failed:', e.message); }
}
