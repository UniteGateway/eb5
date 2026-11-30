/** Configuration from environment variables (see app/.env.example). Secrets never live in code. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SITE_DIR = join(APP_DIR, '..');

// Load app/.env if present (KEY=value lines; real environment variables win).
const envFile = join(APP_DIR, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = process.env;
const production = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
const vercelUrl = env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;
export const config = {
  production,
  serverless: !!env.VERCEL,
  port: Number(env.PORT || 8080),
  /** Public address of the site, used in email links. */
  baseUrl: (env.BASE_URL || (vercelUrl ? `https://${vercelUrl}` : `http://localhost:${env.PORT || 8080}`)).replace(/\/$/, ''),
  /** Postgres connection string. Vercel Postgres / Neon set POSTGRES_URL or DATABASE_URL. */
  databaseUrl: env.DATABASE_URL || env.POSTGRES_URL || '',
  /** 64 hex characters (32 bytes). Encrypts contact details and application content. Losing it loses that data. */
  dataKey: env.DATA_KEY || '',
  /** Team inbox for new enquiry and application notices. Can be changed in CRM → Settings. */
  notifyEmail: env.NOTIFY_EMAIL || 'info@goeb5.com',
  smtpUrl: env.SMTP_URL || '',
  mailFrom: env.MAIL_FROM || 'GO EB5 <info@goeb5.com>',
  /** Secret Vercel Cron sends to /api/cron/mail (retries emails that failed). */
  cronSecret: env.CRON_SECRET || '',
  /** Extra origins allowed to post the public forms (only if the website is hosted elsewhere). Comma-separated. */
  corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  /** Administrators must use an authenticator app (TOTP). Keep on in production. */
  requireAdminMfa: env.REQUIRE_ADMIN_MFA !== 'false',
  trustProxy: env.TRUST_PROXY === 'true' || !!env.VERCEL,
};

if (!/^[0-9a-f]{64}$/i.test(config.dataKey)) {
  if (production) throw new Error('DATA_KEY must be 64 hex characters. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  config.dataKey = '0'.repeat(64); // development only
  if (env.NODE_ENV !== 'test') console.warn('[goeb5] DATA_KEY not set — using an insecure development key. Never do this in production.');
}
