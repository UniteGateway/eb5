/**
 * Postgres (Vercel Postgres / Neon / any Postgres 13+). Queries use `?` placeholders, converted to $1, $2…
 *   await db.all(sql, ...args) → rows      await db.one(sql, ...args) → first row
 *   await db.run(sql, ...args) → { rowCount, id }  (add "returning id" to get the new id)
 *   await db.tx(async (t) => { … })        same methods inside one transaction
 * Migrations are numbered, additive and applied once each (under an advisory lock, so parallel cold starts are safe).
 */
import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(20, (v) => Number(v)); // bigint (counts, ids)
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
pg.types.setTypeParser(1082, (v) => v); // date → 'YYYY-MM-DD' (no time-zone shifts)
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString()); // timestamptz → ISO string
pg.types.setTypeParser(1114, (v) => new Date(`${v}Z`).toISOString());

const MIGRATIONS = [
  `create table users (
     id bigint generated always as identity primary key, email text not null unique, name text not null,
     role text not null check (role in ('admin','manager','consultant','viewer')),
     pass_hash text not null, totp_secret text, active boolean not null default true,
     failed_logins int not null default 0, locked_until timestamptz, created_at timestamptz not null default now());
   create table sessions (
     id text primary key, user_id bigint not null references users(id) on delete cascade, mfa_ok boolean not null default false,
     totp_pending text, expires_at timestamptz not null, created_at timestamptz not null default now(), ip text);
   create index sessions_user on sessions(user_id);
   create sequence lead_code_seq; create sequence application_code_seq;
   create table leads (
     id bigint generated always as identity primary key, code text not null unique, full_name text not null, contact_enc text not null,
     email_hash text, phone_hash text, country text not null, city text, source text not null,
     stage int not null default 0, priority text not null default 'normal' check (priority in ('low','normal','high')),
     owner_id bigint references users(id), follow_up_on date, readiness text, timeline text, contact_pref text,
     family text, consent_at timestamptz not null, consent_text text not null, duplicate_of bigint references leads(id),
     closed_reason text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
   create index leads_email on leads(email_hash); create index leads_phone on leads(phone_hash); create index leads_stage on leads(stage);
   create table activities (
     id bigint generated always as identity primary key, lead_id bigint not null references leads(id), at timestamptz not null default now(),
     user_id bigint references users(id), kind text not null, text text not null);
   create index act_lead on activities(lead_id);
   create table applications (
     id bigint generated always as identity primary key, code text not null unique, lead_id bigint not null references leads(id), data_enc text not null,
     status text not null default 'submitted' check (status in ('submitted','under_review','needs_info','accepted','declined')),
     review_note text, reviewed_by bigint references users(id), reviewed_at timestamptz, created_at timestamptz not null default now());
   create table consultations (
     id bigint generated always as identity primary key, lead_id bigint not null references leads(id), scheduled_at timestamptz not null, timezone text not null,
     duration_min int not null default 45, mode text not null, meeting_link text, consultant_id bigint references users(id),
     status text not null default 'scheduled' check (status in ('scheduled','completed','no_show','cancelled')),
     outcome text, created_by bigint references users(id), created_at timestamptz not null default now());
   create table tasks (
     id bigint generated always as identity primary key, lead_id bigint references leads(id), title text not null, due_on date not null,
     assignee_id bigint references users(id), done_at timestamptz, created_by bigint references users(id), created_at timestamptz not null default now());
   create table settings (key text primary key, value text not null);
   create table audit (
     id bigint generated always as identity primary key, at timestamptz not null default now(), user_id bigint, action text not null,
     object text, object_id text, ip text, detail text);
   create table outbox (
     id bigint generated always as identity primary key, recipient text not null, subject text not null, body text not null,
     status text not null default 'pending', attempts int not null default 0, error text,
     created_at timestamptz not null default now(), sent_at timestamptz);
   create table rate_hits (key text primary key, n int not null, reset_at timestamptz not null);`,
];

const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
const api = (query) => ({
  all: async (sql, ...a) => (await query(conv(sql), a)).rows,
  one: async (sql, ...a) => (await query(conv(sql), a)).rows[0],
  run: async (sql, ...a) => { const r = await query(conv(sql), a); return { rowCount: r.rowCount, id: r.rows[0]?.id, rows: r.rows }; },
});

async function migrate(pool) {
  const c = await pool.connect();
  try {
    await c.query('select pg_advisory_lock(424242)');
    await c.query('create table if not exists schema_migrations (n int primary key, at timestamptz not null default now())');
    const done = new Set((await c.query('select n from schema_migrations')).rows.map((r) => r.n));
    for (const [i, sql] of MIGRATIONS.entries()) {
      if (done.has(i + 1)) continue;
      await c.query('begin');
      try { await c.query(sql); await c.query('insert into schema_migrations (n) values ($1)', [i + 1]); await c.query('commit'); } catch (e) { await c.query('rollback'); throw e; }
    }
  } finally { await c.query('select pg_advisory_unlock(424242)').catch(() => {}); c.release(); }
}

export function openDb(url = config.databaseUrl) {
  if (!url) throw new Error('DATABASE_URL is not set (a Postgres connection string).');
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const pool = new pg.Pool({ connectionString: url, max: config.serverless ? 3 : 10, idleTimeoutMillis: 10_000, ...(local || /sslmode=disable/.test(url) ? {} : { ssl: { rejectUnauthorized: true } }) });
  pool.on('error', (e) => console.error('[goeb5] database connection error:', e.message));
  let ready = null;
  const db = {
    ...api((t, v) => pool.query(t, v)),
    /** Resolves once migrations are applied; retried on the next call if it failed. */
    ready() { return (ready ??= migrate(pool).catch((e) => { ready = null; throw e; })); },
    async tx(fn) {
      const c = await pool.connect();
      try { await c.query('begin'); const r = await fn(api((t, v) => c.query(t, v))); await c.query('commit'); return r; } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
    },
    end: () => pool.end(),
    pool,
  };
  return db;
}

export async function getSetting(db, key, fallback) {
  const r = await db.one('select value from settings where key = ?', key);
  return r ? JSON.parse(r.value) : fallback;
}
export const setSetting = (db, key, value) => db.run('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value', key, JSON.stringify(value));

export const audit = (db, { userId = null, action, object = null, objectId = null, ip = null, detail = null }) =>
  db.run('insert into audit (user_id, action, object, object_id, ip, detail) values (?, ?, ?, ?, ?, ?)', userId, action, object, objectId == null ? null : String(objectId), ip, detail ? JSON.stringify(detail) : null);

/** Reference codes like EB5L-2026-000042, from a sequence (safe under concurrency). */
export async function nextCode(db, seq, prefix) {
  const { n } = await db.one(`select nextval('${seq}') as n`);
  return `${prefix}-${new Date().getFullYear()}-${String(n).padStart(6, '0')}`;
}
