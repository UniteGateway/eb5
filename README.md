# GoEB5 — goeb5.in

EB-5 US investor-visa website for GoEB5, powered by Unite Group, Inc. Static HTML/CSS/JS — no framework or server needed.

## Pages (18)

Home · About Unite Group · Why USA · EB-5 Program · Texas Solar Project · Investments · Gallery · Process · Partners & Advisors · FAQ & Resources · Contact / Apply · Investor Portal · News & Insights · Social & Connect · Privacy Policy · Terms of Use · Investment Disclaimer · Sitemap

## Standalone application and CRM (no COLLABIZ needed)

`app/` holds a standalone GO EB5 CRM. It covers the online application, the leads pipeline, consultations, tasks, reports, team roles and two-step sign-in. It runs on **Vercel**, using `api/index.js` with Postgres, or on any Node server. Every enquiry is sent to **info@goeb5.com**. See [`app/README.md`](app/README.md) for the Vercel steps, email setup and local runs. The same forms also work with the GO EB5 module inside COLLABIZ.

## Structure

```
*.html          built pages (upload these with assets/ and img/)
assets/site.css shared styles
assets/site.js  shared features: projects, country flags, calculator,
                eligibility check, booking slots, forms, gallery, social links
img/            logo and photos (Unsplash License)
src/home-v2.html approved home-page content the build preserves
build.py        generates every page from shared header/footer
app/            CRM and API server code, CRM screens (app/crm), tests
api/index.js    Vercel serverless entry point
vercel.json     Vercel build, routes, headers and daily email-retry job
```

## Editing

1. Change page content in `build.py` (or shared styles/scripts in `assets/`).
2. Run `python3 build.py` to regenerate the `.html` files.
3. Commit the changes.

`build.py` also writes `spa/index.html`, a single-file preview used inside Claude (ignored by git).

## Before going live

- **Forms** are checked in the browser and sent to the GO EB5 CRM in COLLABIZ, which records each one as a protected lead and emails a short notice to **info@goeb5.com**. To switch sending on, set `window.GOEB5_API` at the top of `assets/site.js` to the CRM API address (for example `https://<collabiz-host>/api/v1`) and add this site's address to the CRM's `CORS_ORIGINS`. Until then, forms ask visitors to email info@goeb5.com.
- **Online application** (`apply.html`) matches the CRM's Preliminary Consultancy Application (sections A–J). It asks for no passport numbers or documents; those are collected later in the secure client portal.
- **Social profiles:** paste profile URLs into `window.SOCIAL` in `assets/site.js`; icons then open those pages.
- **Investor portal** is a placeholder until a backend (auth, database, document room) is built.
- **Legal pages** are drafts for review by counsel.
- **Texas project:** EB-5 eligibility, TEA status and regional-center sponsorship are still under evaluation; keep the disclaimers until verified.

## Deploy

**Vercel (website + CRM):** follow [`app/README.md`](app/README.md#deploy-on-vercel). The build creates `public/` (site + `/crm`), and `/api/*` runs on one serverless function with Postgres.

**Static only (no CRM):** forms then ask visitors to email info@goeb5.com.
Upload all `.html` files plus the `assets/` and `img/` folders to the web root for goeb5.in (any static host: cPanel, Netlify, Vercel, GitHub Pages).
