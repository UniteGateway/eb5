/**
 * Public API for the GO EB5 website — same paths and responses as the COLLABIZ GO EB5 module, so the website's
 * window.GOEB5_API can point at either backend.
 *   GET  /api/v1/eb5/public/info
 *   POST /api/v1/eb5/public/enquiries      (5 per minute per IP)
 *   POST /api/v1/eb5/public/applications   (3 per minute per IP)
 */
import { Router } from 'express';
import { audit, nextCode } from './db.js';
import { HttpError, parse, rateLimit, wrap } from './http.js';
import { addActivity, notifyTeam, registerLead } from './leads.js';
import { sendMail } from './mail.js';
import { encrypt } from './security.js';
import { ApplicationSchema, BRAND, CLOSED, ENQUIRY_LABELS, ENTITY, EnquirySchema } from './rules.js';

export function publicRouter(db) {
  const r = Router();

  r.get('/info', (_req, res) => res.json({ brand: BRAND, entity: ENTITY, termsApproved: false }));

  r.post('/enquiries', rateLimit(db, { key: 'enq', limit: 5, windowMs: 60_000 }), wrap(async (req, res) => {
    const b = parse(EnquirySchema, req.body);
    const notes = [ENQUIRY_LABELS[b.kind], b.interest && `Interest: ${b.interest}`, b.readiness && `Readiness: ${b.readiness}`, b.timeline && `Timeline: ${b.timeline}`,
      b.family && `Family: ${b.family}`, b.currentlyInUs && `In the US: ${b.currentlyInUs}`, b.language && `Language: ${b.language}`,
      b.preferredDate && `Preferred date: ${b.preferredDate}`, b.message && `Message: ${b.message}`].filter(Boolean).join('\n');
    const readiness = /now/i.test(b.readiness ?? '') ? 'Funds ready' : /6/.test(b.readiness ?? '') ? 'Funds identified' : 'Exploring';
    const lead = await db.tx((t) => registerLead(t, { fullName: b.fullName, country: b.country, email: b.email, phone: b.phone, readiness, timeline: '6–12 months',
      contactPref: b.phone ? 'WhatsApp' : 'Email', family: b.family, priority: b.kind === 'consultation' ? 'high' : 'normal' }, { source: 'website', ip: req.ip, note: notes.slice(0, 2000) }));
    await notifyTeam(db, lead.duplicate ? `Website enquiry from an existing prospect (${lead.duplicateOf})` : `New website enquiry ${lead.code}`,
      [`Name: ${b.fullName}`, `Country: ${b.country}`, `Request: ${ENQUIRY_LABELS[b.kind]}`, b.interest && `Interest: ${b.interest}`, lead.duplicate && `Matches existing lead ${lead.duplicateOf}.`],
      `/leads/${lead.duplicate ? lead.duplicateOfId : lead.id}`);
    res.status(201).json({ received: true, reference: lead.duplicate ? null : lead.code, message: 'Thank you. The GO EB5 team will contact you. This is not legal advice and no fee is due for this enquiry.' });
  }));

  r.post('/applications', rateLimit(db, { key: 'app', limit: 3, windowMs: 60_000 }), wrap(async (req, res) => {
    const b = parse(ApplicationSchema, req.body);
    const { website: _hp, ...data } = b; void _hp;
    const timeline = { Immediate: 'Within 3 months', 'Within 3 months': 'Within 3 months', 'Within 6 months': '3–6 months', 'Within 12 months': '6–12 months', 'Exploring opportunities': 'Over 12 months' }[b.readiness.timeline];
    const readiness = b.readiness.budgetBand === 'Require financial planning' ? 'Not sure' : b.readiness.budgetBand === 'Below $800,000' ? 'Exploring' : 'Funds identified';
    const out = await db.tx(async (t) => {
      const lead = await registerLead(t, { fullName: b.fullName, country: b.personal.countryOfResidence, city: b.personal.cityState, email: b.personal.email, phone: b.personal.mobile,
        family: b.family.familyMembersProposed, readiness, timeline, contactPref: b.preferences.meetingMode === 'Video call' ? 'Video call' : 'Phone', priority: 'high' }, { source: 'application', ip: req.ip });
      const code = await nextCode(t, 'application_code_seq', 'EB5A');
      const leadId = lead.duplicate ? lead.duplicateOfId : lead.id;
      const app = await t.run('insert into applications (code, lead_id, data_enc) values (?, ?, ?) returning id', code, leadId, encrypt(data));
      await addActivity(t, leadId, 'application', `Online application ${code} submitted${lead.duplicate ? ' (applicant already known)' : ''}`);
      await t.run(`update leads set stage = greatest(stage, 5), updated_at = now() where id = ? and stage < ${CLOSED}`, leadId); // Eligibility Review
      await audit(t, { action: 'application.submitted', object: 'application', objectId: app.id, ip: req.ip, detail: { code } });
      return { lead, code, appId: app.id };
    });
    await notifyTeam(db, `New online application ${out.code}`, [`Name: ${b.fullName}`, `Country of residence: ${b.personal.countryOfResidence}`, `Lead: ${out.lead.duplicate ? out.lead.duplicateOf : out.lead.code}`,
      `Preferred meeting: ${b.preferences.meetingMode}`, out.lead.duplicate && 'The applicant was already in the CRM; the application is attached to the existing lead.'], `/applications/${out.appId}`);
    await sendMail(db, b.personal.email, 'Your GO EB5 application', [`Dear ${b.fullName},`, '', `Thank you. We received your preliminary consultancy application ${out.code}.`,
      'A GO EB5 advisor will contact you to arrange a consultation.', '', 'This is a preliminary enquiry. It is not a USCIS petition, an investment or a binding engagement, and no visa approval, timeline or return is guaranteed.',
      'Please do not send passport copies or financial records by email.', '', 'GO EB5 · CITRUS360 LLC'].join('\n'));
    res.status(201).json({ received: true, reference: out.code, message: 'Thank you. Your preliminary application has been received and a confirmation email is on its way. This is not a USCIS petition or an investment agreement.' });
  }));

  r.use(() => { throw new HttpError(404, 'Not found'); });
  return r;
}
