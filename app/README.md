# GO EB5 — online application and CRM (standalone, no COLLABIZ)

The website, the online application and a staff CRM in one project. It runs on **Vercel** (static site plus one serverless function and Postgres) or on any Node.js server.

| Address | What it is |
|---|---|
| `/` | The GO EB5 website. Its forms send to the CRM automatically. |
| `/apply.html` | The online Preliminary Consultancy Application (sections A–J) |
| `/crm` | The staff CRM (sign-in required) |
| `/api/v1/eb5/public/*` | Public form endpoints. These are the same as in COLLABIZ, so the website works with either backend. |
| `/api/crm/*` | CRM API (sign-in required) |

Every new enquiry and application creates a lead in the CRM and sends a short notice to the team inbox, **info@goeb5.com** (changeable in CRM → Settings). The notice contains the reference, name, country and a CRM link. Contact and financial details stay in the CRM. Applicants also get a confirmation email.

## Deploy on Vercel
1. **Create the project.** In Vercel, choose **Add New → Project** and import `UniteGateway/eb5`, branch `claude/adoring-tesla-eho9kc` (or `main` once it's merged). Leave the framework preset as **Other**; the settings in `vercel.json` are used automatically.
2. **Add a database.** In the project, go to **Storage → Create → Postgres** (Neon) and connect it to the project. This sets `DATABASE_URL` / `POSTGRES_URL`. The tables are created automatically on the first request.
3. **Add environment variables** under **Settings → Environment Variables**, for Production:
   - `DATA_KEY`: 64 hex characters. Generate it with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. **Store a copy somewhere safe.** If it's lost, the encrypted contact details and applications can't be read.
   - `CRON_SECRET`: any long random string. It protects the daily email-retry job.
   - `SMTP_URL` and `MAIL_FROM`: to send email from info@goeb5.com, for example `smtps://info%40goeb5.com:APP_PASSWORD@smtp.gmail.com:465`. Any SMTP service works (Google Workspace, Zoho, Resend SMTP, Amazon SES). Without these, emails are kept in CRM → Settings → Email outbox and not sent.
   - `BASE_URL`: your domain, for example `https://goeb5.com`. Optional; it defaults to the Vercel address.
4. **Deploy.** Redeploy after adding the variables.
5. **Create the first administrator.** Run this on your own computer, using the Postgres connection string copied from Vercel:
   ```bash
   npm ci
   DATABASE_URL="postgres://…" DATA_KEY="(same as on Vercel)" npm run create-user -- --email you@goeb5.com --name "Your Name" --role admin
   ```
   It prints a temporary password. Sign in at `https://<your-domain>/crm`, set up the authenticator app, then change the password under *My account*.
6. **Add your domain** under **Settings → Domains**. Then send a test enquiry from `/contact.html` and check that it reaches info@goeb5.com and appears in the CRM.

Notes:
- Vercel's free plan runs the email-retry job once a day. Emails are normally sent at once; the job only retries failures.
- Rate limits and sign-in lockouts are stored in Postgres, so they work across Vercel's serverless instances.
- The CRM's server code is never served as a public file: only the files in `public/` (built by `npm run build`) are public.

## Run on your own computer
Requires Node.js 20 or newer and a Postgres database.
```bash
npm ci
createdb goeb5_demo
export DATABASE_URL=postgres://localhost/goeb5_demo
npm run demo     # fictional records, every one labelled DEMO; only runs on a database whose name contains "demo"
npm start        # http://localhost:8080  ·  CRM: http://localhost:8080/crm
```
Demo sign-ins (password `Demo-password-2026`):
- `manager@demo.goeb5.example`
- `consultant@demo.goeb5.example`
- `viewer@demo.goeb5.example`
- `admin@demo.goeb5.example` (sets up two-step sign-in at first sign-in)

Tests: `npm test`. These are end-to-end API tests against `TEST_DATABASE_URL`, default `postgres://postgres:postgres@localhost:5432/goeb5_test`, which is wiped on every run.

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
- Lead page: priority, follow-up dates, consent record, activity timeline, stage history.
- Wording guard: notes cannot promise visas, approvals or returns.
- CSV import (check first; consent required on every row) and formula-safe CSV export.

**Applications**
- Queue of applications from the website.
- A4 printable view with the logo and a passport-photo box.
- Administrative review: under review / needs information / accepted / declined.

**Consultations**
- Booking with time zone, length, mode and an `https` video link.
- Outcomes: completed, no-show or cancelled. Bookings and completions move the pipeline forward.

**Tasks and follow-ups**
- "Mine" and "everyone" views, with overdue items highlighted.

**Dashboard and reports**
- Dashboard: enquiries, open leads, consultations, applications, overdue items, duplicates, conversion, charts by stage, country and source.
- Reports: lead sources, country conversion, team performance, pipeline aging, consultation and application status. Print to PDF.

**Team and security**
- Four roles: Administrator, GO EB5 manager, Consultant (sees only their own leads), Read-only (no contact details).
- Two-step sign-in with an authenticator app; administrators must turn it on.
- Account lockout after 5 failed passwords.
- Passwords hashed with scrypt.
- Contact details and applications encrypted with AES-256-GCM.
- Session cookies are httpOnly, SameSite=Strict and Secure. A header check blocks cross-site requests.
- Security headers and a Content-Security-Policy.
- Audit log of sign-ins, views, changes and exports. Personal details are not written to the log.

## Not in this version
These parts of the full GO EB5 specification are not built here yet:
- consultancy agreements and e-signing
- CITRUS360 invoices and payment verification
- a secure document vault and client portal
- EB-5 case milestones
- the project directory
- partner network, referral compliance and I-956K records
- calendar invitations
- SMS and WhatsApp sending
- AI assistance

## Before launch
- Have counsel review the consent and declaration wording, the privacy policy (India DPDP Act and U.S.), and data retention periods.
- Turn on Postgres backups (point-in-time recovery on Neon) and keep `DATA_KEY` backed up separately.

**Rollback.** In Vercel, open **Deployments**, choose the previous deployment and select **Promote to Production**. Database changes are additive only.
