# GO EB5 — standalone online application and CRM

A self-contained GO EB5 application and CRM with **no dependency on COLLABIZ**. One Node.js server runs:

| Address | What it is |
|---|---|
| `/` | The GO EB5 website (the pages in the repository root). Its forms are switched on automatically. |
| `/apply.html` | The online Preliminary Consultancy Application (sections A–J) |
| `/crm` | The staff CRM (sign-in required) |
| `/api/v1/eb5/public/*` | Public form endpoints. These are the same as in COLLABIZ, so the website works with either backend. |
| `/api/crm/*` | CRM API (sign-in required) |

Every new enquiry and application creates a lead in the CRM and sends a short notice to the team inbox, **info@goeb5.com** (changeable in CRM → Settings). The notice contains the reference, name, country and a CRM link. Contact and financial details stay in the CRM. Applicants also get a confirmation email.

## What's included

**Website and application**
- Online application with validation, a saved draft, review and print.
- Consultation, brochure, project-update and portal-interest forms.
- Spam trap and rate limits.
- No passport numbers or documents are collected.

**Leads**
- 16-stage pipeline (New Inquiry → Closed / Not Interested), with a board view and a list view.
- Filters by stage, country, source, owner and priority. Search by name, reference, city, email or phone.
- Duplicate detection by email and phone: a duplicate is kept and linked to the original, and the person is not contacted twice.
- Owner assignment: new leads go to the manager with the fewest open leads, and the owner gets a first-contact task automatically.
- Lead page: priority, follow-up dates, consent record, activity timeline (notes, calls, WhatsApp, email, meetings), stage history.
- Wording guard: notes cannot promise visas, approvals or returns.
- CSV import (check first; consent required on every row) and CSV export (formula-safe; contact details only for managers who ask for them).

**Applications**
- Queue of applications from the website.
- A4 printable view with the logo and a passport-photo box; save as PDF from the browser.
- Administrative review: under review / needs information / accepted / declined.

**Consultations**
- Booking with time zone, length, mode and an `https` video link.
- Outcomes: completed, no-show or cancelled.
- Bookings and completions move the pipeline forward automatically.

**Tasks and follow-ups**
- "Mine" and "everyone" views, with overdue items highlighted.

**Dashboard and reports**
- Dashboard: enquiries, open leads, upcoming consultations, applications to review, overdue tasks and follow-ups, possible duplicates, conversion, stage and country charts, lead sources.
- Reports: lead sources, country conversion, team performance, pipeline aging, consultation and application status. Print to PDF.

**Team and security**
- Four roles: Administrator, GO EB5 manager, Consultant (sees only their own leads), Read-only (no contact details).
- Two-step sign-in with an authenticator app; administrators must turn it on.
- Account lockout after 5 failed passwords.
- Passwords hashed with scrypt.
- Contact details and applications encrypted with AES-256-GCM. Duplicate checks use keyed hashes.
- Session cookies are httpOnly, SameSite=Strict, and Secure in production. A header check blocks cross-site requests.
- Security headers and a Content-Security-Policy.
- Audit log of sign-ins, views of contact details and applications, changes and exports. Personal details are not written to the log.
- Settings: team inbox and an email outbox showing delivery status.

## Not in this version
These parts of the full GO EB5 specification exist in the COLLABIZ module but are not built here yet:
- consultancy agreements and e-signing
- CITRUS360 invoices and payment verification
- a secure document vault and client portal
- EB-5 case milestones
- the project directory
- partner network, referral compliance and I-956K records
- calendar invitations
- SMS and WhatsApp sending
- AI assistance

Fees are not handled at all.

## Run it locally
Requires Node.js 22.13 or newer (it uses Node's built-in SQLite, which Node still marks as experimental).

```bash
cd app
npm install
DB_FILE=data/demo.db npm run demo    # optional: fictional records, all labelled DEMO, in a separate database
DB_FILE=data/demo.db npm start       # http://localhost:8080  ·  CRM: http://localhost:8080/crm
```
Demo sign-ins (password `Demo-password-2026`):
- `manager@demo.goeb5.example`
- `consultant@demo.goeb5.example`
- `viewer@demo.goeb5.example`
- `admin@demo.goeb5.example` (sets up two-step sign-in at first sign-in)

Tests: `npm test`. These are end-to-end API tests on an in-memory database.

## Go live
1. Get a server with Node.js 22.13 or newer, behind HTTPS. For example, Caddy or Nginx in front of port 8080.
2. Copy the whole repository to the server, then:
   ```bash
   cd app
   npm ci --omit=dev
   cp .env.example .env
   ```
   Then fill in `.env`:
   - `DATA_KEY`: generate it, and back it up somewhere other than the server.
   - `BASE_URL`
   - `SMTP_URL` and `MAIL_FROM`: use the info@goeb5.com mailbox or an email service.
3. Create the first administrator:
   ```bash
   npm run create-user -- --email you@goeb5.com --name "Your Name" --role admin
   ```
   A temporary password is printed once. At first sign-in, set up the authenticator app, then change the password under *My account*.
4. Start the server with `npm start` under a process manager (systemd, pm2 or Docker), with `NODE_ENV=production`.
5. Point the domain at the server. Then send a test enquiry from `/contact.html` and check that it reaches info@goeb5.com and appears in the CRM.
6. Back up `DB_FILE` (and its `-wal` file) every day. Stop the app or use `sqlite3 .backup` for a consistent copy.

**Rollback.** Stop the app and restore the previous code and database backup. The website pages are still plain HTML: any static host can serve them without the app; the forms then show "email info@goeb5.com".

**Before launch, have counsel review:** the consent and declaration wording, the privacy policy (India DPDP Act and U.S.), and data retention periods.
