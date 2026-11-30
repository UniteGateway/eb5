/**
 * GO EB5 standalone server: the public website, the public API (/api/v1/eb5/public/*) and the staff CRM (/crm, /api/crm/*).
 * No COLLABIZ dependency. Run: npm start  (see README.md for setup).
 */
import express from 'express';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { APP_DIR, SITE_DIR, config } from './config.js';
import { openDb } from './db.js';
import { errorHandler } from './http.js';
import { startMailRetry } from './mail.js';
import { publicRouter } from './public.js';
import { crmRouter } from './crm.js';

export function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  // Security headers. The site and CRM use only same-origin scripts; Google Fonts for type.
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    if (config.production) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api/') || req.path.startsWith('/crm')) res.set('Cache-Control', 'no-store');
    next();
  });
  // Cookies (tiny parser — only the session cookie is used).
  app.use((req, _res, next) => {
    req.cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter(([k, v]) => k && v).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
    next();
  });

  // Public API — optional cross-origin access for a website hosted elsewhere (CORS_ORIGINS).
  app.use('/api/v1/eb5/public', (req, res, next) => {
    const o = req.get('Origin');
    if (o && config.corsOrigins.includes(o)) res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  }, express.json({ limit: '100kb' }), publicRouter(db));
  app.use('/api/crm', express.json({ limit: '3mb' }), crmRouter(db));
  app.use('/api', (_req, res) => res.status(404).json({ statusCode: 404, message: 'Not found' }));

  // Staff CRM (single page app).
  app.use('/crm', express.static(join(APP_DIR, 'crm'), { index: 'index.html', fallthrough: false }));

  // Website: only the site's own pages and folders — never app/, .git, src/ or build files.
  const pages = new Set(readdirSync(SITE_DIR).filter((f) => f.endsWith('.html')));
  for (const dir of ['assets', 'img']) if (existsSync(join(SITE_DIR, dir))) app.use(`/${dir}`, express.static(join(SITE_DIR, dir), { maxAge: config.production ? '7d' : 0 }));
  app.get(/^\/([a-z0-9-]+\.html)?$/, (req, res, next) => {
    const f = req.params[0] || 'index.html';
    if (!pages.has(f)) return next();
    // Switch the website's forms on: point them at this server's public API.
    res.type('html').send(readFileSync(join(SITE_DIR, f), 'utf8').replace('<head>', '<head>\n<meta name="goeb5-api" content="/api/v1">'));
  });
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use((_req, res) => res.status(404).sendFile(join(SITE_DIR, 'index.html')));
  app.use(errorHandler);
  return app;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const db = openDb();
  startMailRetry(db);
  if (!db.prepare('select count(*) as n from users').get().n) console.log('[goeb5] No CRM users yet. Create the first administrator:\n  npm run create-user -- --email you@goeb5.com --name "Your Name" --role admin');
  createApp(db).listen(config.port, () => console.log(`[goeb5] GO EB5 running on ${config.baseUrl}  (website /, CRM /crm)${config.smtpUrl ? '' : '  · SMTP not configured: emails stay in the outbox'}`));
}
