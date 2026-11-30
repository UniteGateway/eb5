/**
 * GO EB5 rules: pipeline stages, form validation and CSV. The public application and enquiry shapes match the COLLABIZ
 * GO EB5 module, so the website can post to either backend unchanged.
 */
import { z } from 'zod';

export const BRAND = 'GO EB5';
export const ENTITY = 'CITRUS360 LLC';

export const STAGES = [
  'New Inquiry', 'Contact Attempted', 'Contacted', 'Consultation Scheduled', 'Consultation Completed', 'Eligibility Review',
  'Consultancy Proposal', 'Agreement Sent', 'Agreement Signed', 'Commencement Payment Pending', 'Commencement Payment Verified',
  'Consultancy Active', 'Attorney Review', 'Project Due Diligence', 'Formal EB-5 Process', 'Closed / Not Interested',
];
export const CLOSED = STAGES.length - 1;
/** Pipeline columns on the board. */
export const STAGE_GROUPS = [['New', [0, 1, 2]], ['Consultation', [3, 4, 5]], ['Proposal & agreement', [6, 7, 8]], ['Payment', [9, 10]], ['Active', [11, 12, 13, 14]], ['Closed', [15]]];
export const ROLES = ['admin', 'manager', 'consultant', 'viewer'];
export const ROLE_LABELS = { admin: 'Administrator', manager: 'GO EB5 manager', consultant: 'Consultant', viewer: 'Read-only' };
/** What each role may do. Checked on the server for every request. */
export const PERMISSIONS = {
  'leads.view': ['admin', 'manager', 'consultant', 'viewer'],
  'leads.contact': ['admin', 'manager', 'consultant'], // see email / phone / application content
  'leads.edit': ['admin', 'manager', 'consultant'],
  'leads.import': ['admin', 'manager'],
  'leads.export': ['admin', 'manager'],
  'applications.review': ['admin', 'manager'],
  'consultations.manage': ['admin', 'manager', 'consultant'],
  'tasks.manage': ['admin', 'manager', 'consultant'],
  'users.manage': ['admin'],
  'settings.manage': ['admin'],
  'audit.view': ['admin'],
};
export const can = (role, p) => (PERMISSIONS[p] || []).includes(role);

export const READINESS = ['Exploring', 'Funds identified', 'Funds ready', 'Not sure'];
export const TIMELINES = ['Within 3 months', '3–6 months', '6–12 months', 'Over 12 months'];
export const CONTACT_PREFS = ['Email', 'Phone', 'WhatsApp', 'Video call'];
export const SOURCES = ['website', 'application', 'manual', 'import', 'referral', 'event'];
export const CONSENT_TEXT = 'The prospect agreed to be contacted by GO EB5 (CITRUS360 LLC) about EB-5 consultancy services.';

const opt = (n) => z.string().trim().max(n).optional();
const yn = z.boolean({ message: 'Answer yes or no' });

export const LeadSchema = z.object({
  fullName: z.string().trim().min(3, 'Full name').max(120), country: z.string().trim().min(2, 'Country').max(60), city: opt(80),
  email: z.string().trim().toLowerCase().email('Valid email').optional(), phone: z.string().trim().min(7, 'Phone with country code').max(20).optional(),
  family: opt(200), readiness: z.enum(READINESS).default('Not sure'), timeline: z.enum(TIMELINES).default('6–12 months'),
  contactPref: z.enum(CONTACT_PREFS).default('Email'), notes: opt(2000), priority: z.enum(['low', 'normal', 'high']).default('normal'),
  source: z.enum(SOURCES).default('manual'),
  consent: z.literal(true, { message: 'The prospect must have agreed to be contacted by GO EB5' }),
}).refine((x) => x.email || x.phone, { message: 'Give an email or a phone number', path: ['email'] });

export const OBJECTIVES = ['U.S. permanent residency through EB-5', "Children's education in the USA", 'Family relocation', 'Business establishment in USA', 'U.S. investment opportunities', 'Renewable energy investment', 'Federal programs / business incentives', 'Other'];
export const FUND_SOURCES = ['Business income', 'Personal savings', 'Property sale', 'Investment proceeds', 'Gift / inheritance', 'Borrowed funds', 'Other'];
export const BUDGET_BANDS = ['Below $800,000', '$800,000 - $1,049,999', '$1,050,000 and above', 'Require financial planning'];
export const APP_TIMELINES = ['Immediate', 'Within 3 months', 'Within 6 months', 'Within 12 months', 'Exploring opportunities'];
export const MEETING_MODES = ['In person', 'Video call', 'Telephone'];

/** GO EB5 Preliminary Consultancy Application, sections A–J (same as COLLABIZ `Eb5PublicApplicationSchema`). */
export const ApplicationSchema = z.object({
  fullName: z.string().trim().min(3, 'Full name as per passport').max(120),
  personal: z.object({
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth'), nationality: z.string().trim().min(2).max(60),
    countryOfResidence: z.string().trim().min(2).max(60), cityState: z.string().trim().min(2).max(120),
    residentialAddress: z.string().trim().min(5).max(400), mobile: z.string().trim().min(7, 'Mobile with country code').max(20), email: z.string().trim().email(),
  }),
  professional: z.object({ occupation: z.string().trim().min(2).max(100), designation: opt(100), companyName: opt(140), natureOfBusiness: opt(140), annualIncomeRange: opt(60), netWorth: opt(60) }),
  family: z.object({ maritalStatus: z.enum(['Single', 'Married', 'Other']), spouseName: opt(120), numberOfChildren: z.number().int().min(0).max(15), childrenAges: opt(80), familyMembersProposed: opt(200) }),
  purpose: z.object({ objectives: z.array(z.enum(OBJECTIVES)).min(1, 'Choose at least one objective'), otherObjectives: opt(1000) }),
  readiness: z.object({ budgetBand: z.enum(BUDGET_BANDS), timeline: z.enum(APP_TIMELINES), sourceOfFunds: z.array(z.enum(FUND_SOURCES)).min(1, 'Choose at least one source of funds'), otherSourceComments: opt(1000) }),
  history: z.object({ visitedUsa: yn, holdsUsVisa: yn, appliedPermanentResidency: yn, visaRefusal: yn, workingWithOther: yn, currentVisaCategory: opt(60), existingConsultant: opt(120) }),
  preferences: z.object({ meetingMode: z.enum(MEETING_MODES), preferredDateTime: opt(80), referralSource: opt(120) }),
  consents: z.object({ preliminaryAssessment: z.literal(true, { message: 'Required' }), authorizeContact: z.literal(true, { message: 'Required' }), finalizeFeesBeforePaidServices: z.literal(true, { message: 'Required' }) }),
  signature: z.string().trim().min(3, 'Type your full name as your signature').max(120),
  datePlace: z.string().trim().min(3, 'Date and place').max(120),
  website: z.string().max(0).optional(), // honeypot
}).refine((a) => {
  const d = new Date(a.personal.dateOfBirth); const now = new Date();
  return !Number.isNaN(d.getTime()) && d < now && now.getFullYear() - d.getFullYear() >= 18;
}, { message: 'The applicant must be 18 or older', path: ['personal', 'dateOfBirth'] });

/** Website forms: consultation booking, brochure, project updates, portal early access. `website` is a honeypot. */
export const EnquirySchema = z.object({
  kind: z.enum(['consultation', 'portal_interest', 'brochure', 'project_updates']), fullName: z.string().trim().min(3).max(120),
  email: z.string().trim().toLowerCase().email(), phone: z.string().trim().min(7).max(20).optional(), country: z.string().trim().min(2).max(60),
  interest: opt(80), readiness: opt(60), timeline: opt(60), family: opt(80), currentlyInUs: opt(60), language: opt(30), preferredDate: opt(40), message: opt(1000),
  consent: z.literal(true, { message: 'Consent to be contacted is required' }), website: z.string().max(0).optional(),
});
export const ENQUIRY_LABELS = { consultation: 'Consultation requested on the website', portal_interest: 'Registered interest in the investor portal', brochure: 'Brochure requested on the website', project_updates: 'Asked for project updates on the website' };

export const ConsultationSchema = z.object({
  leadId: z.number().int().positive(), scheduledAt: z.string().datetime({ offset: true }), timezone: z.string().trim().min(2).max(60),
  durationMin: z.number().int().min(15).max(240).default(45), mode: z.enum(['Video call', 'Telephone', 'In person']),
  meetingLink: z.union([z.literal(''), z.string().trim().url('Meeting link must be a full https:// address').refine((u) => u.startsWith('https://'), 'Use an https:// link')]).optional(),
  consultantId: z.number().int().positive().nullable().optional(), agenda: opt(1000),
});

/** Wording the CRM must never send or publish. */
export const FORBIDDEN_CLAIMS = /(guarantee[ds]?|assured|100%)\s+(green card|visa|approval|return|returns)|guaranteed\s+(approval|returns?)|risk[- ]free/i;

// ---------------------------------------------------------------- CSV
/** RFC 4180 parser: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x));
}
/** CSV cell; neutralises spreadsheet formulas (=, +, -, @). */
export const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

export const IMPORT_COLUMNS = ['fullName', 'country', 'city', 'email', 'phone', 'family', 'readiness', 'timeline', 'contactPref', 'priority', 'notes', 'consent'];
export const IMPORT_MAX = 500;
const match = (list, v, fb) => list.find((x) => x.toLowerCase() === String(v).trim().toLowerCase()) ?? (String(v).trim() ? v : fb);
/** CSV rows (header first, any order, case-insensitive) → valid leads + per-row errors. Row numbers are as in the file. */
export function importRows(rows) {
  const [head, ...body] = rows;
  if (!head) return { ok: [], errors: [{ row: 1, message: 'The file is empty' }], fatal: true };
  const key = (h) => h.toLowerCase().replace(/[\s_-]/g, '');
  const idx = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c, head.findIndex((h) => key(h) === c.toLowerCase() || (c === 'contactPref' && key(h) === 'contactpreference'))]));
  const missing = ['fullName', 'country', 'consent'].filter((c) => idx[c] < 0);
  if (missing.length) return { ok: [], errors: [{ row: 1, message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}` }], fatal: true };
  if (body.length > IMPORT_MAX) return { ok: [], errors: [{ row: 1, message: `Import at most ${IMPORT_MAX} rows at a time` }], fatal: true };
  const ok = []; const errors = [];
  body.forEach((r, i) => {
    const g = (c) => (idx[c] >= 0 ? (r[idx[c]] ?? '').trim() : '');
    const cand = { fullName: g('fullName'), country: g('country'), city: g('city') || undefined, email: g('email') || undefined, phone: g('phone') || undefined,
      family: g('family') || undefined, readiness: match(READINESS, g('readiness'), 'Not sure'), timeline: match(TIMELINES, g('timeline'), '6–12 months'),
      contactPref: match(CONTACT_PREFS, g('contactPref'), g('phone') ? 'Phone' : 'Email'), priority: match(['low', 'normal', 'high'], g('priority'), 'normal'),
      notes: g('notes') || undefined, source: 'import', consent: /^(y|yes|true|1)$/i.test(g('consent')) ? true : undefined };
    const p = LeadSchema.safeParse(cand);
    if (p.success) ok.push({ row: i + 2, lead: p.data });
    else errors.push({ row: i + 2, message: p.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; ') });
  });
  return { ok, errors, fatal: false };
}

/** Zod error → { issues: [{ path, message }] } with dotted paths (same as COLLABIZ). */
export const issuesOf = (err) => err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
