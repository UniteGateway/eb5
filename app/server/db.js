/** SQLite database (Node's built-in node:sqlite). Migrations are numbered, additive and run once each. */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';

const MIGRATIONS = [
  `create table users (
     id integer primary key, email text not null unique collate nocase, name text not null,
     role text not null check (role in ('admin','manager','consultant','viewer')),
     pass_hash text not null, totp_secret text, active integer not null default 1,
     failed_logins integer not null default 0, locked_until text, created_at text not null default (datetime('now')));
   create table sessions (
     id text primary key, user_id integer not null references users(id), mfa_ok integer not null default 0,
     expires_at text not null, created_at text not null default (datetime('now')), ip text);
   create table leads (
     id integer primary key, code text not null unique, full_name text not null, contact_enc text not null,
     email_hash text, phone_hash text, country text not null, city text, source text not null,
     stage integer not null default 0, priority text not null default 'normal' check (priority in ('low','normal','high')),
     owner_id integer references users(id), follow_up_on text, readiness text, timeline text, contact_pref text,
     family text, consent_at text not null, consent_text text not null, duplicate_of integer references leads(id),
     closed_reason text, created_at text not null default (datetime('now')), updated_at text not null default (datetime('now')));
   create index leads_email on leads(email_hash); create index leads_phone on leads(phone_hash); create index leads_stage on leads(stage);
   create table activities (
     id integer primary key, lead_id integer not null references leads(id), at text not null default (datetime('now')),
     user_id integer references users(id), kind text not null, text text not null);
   create index act_lead on activities(lead_id);
   create table applications (
     id integer primary key, code text not null unique, lead_id integer not null references leads(id), data_enc text not null,
     status text not null default 'submitted' check (status in ('submitted','under_review','needs_info','accepted','declined')),
     review_note text, reviewed_by integer references users(id), reviewed_at text, created_at text not null default (datetime('now')));
   create table consultations (
     id integer primary key, lead_id integer not null references leads(id), scheduled_at text not null, timezone text not null,
     duration_min integer not null default 45, mode text not null, meeting_link text, consultant_id integer references users(id),
     status text not null default 'scheduled' check (status in ('scheduled','completed','no_show','cancelled')),
     outcome text, created_by integer references users(id), created_at text not null default (datetime('now')));
   create table tasks (
     id integer primary key, lead_id integer references leads(id), title text not null, due_on text not null,
     assignee_id integer references users(id), done_at text, created_by integer references users(id), created_at text not null default (datetime('now')));
   create table settings (key text primary key, value text not null);
   create table audit (
     id integer primary key, at text not null default (datetime('now')), user_id integer, action text not null,
     object text, object_id text, ip text, detail text);
   create table outbox (
     id integer primary key, recipient text not null, subject text not null, body text not null,
     status text not null default 'pending', attempts integer not null default 0, error text,
     created_at text not null default (datetime('now')), sent_at text);`,
];

export function openDb(file = config.dbFile) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;');
  db.exec('create table if not exists schema_migrations (n integer primary key, at text not null default (datetime(\'now\')))');
  const done = new Set(db.prepare('select n from schema_migrations').all().map((r) => r.n));
  MIGRATIONS.forEach((sql, i) => {
    if (done.has(i + 1)) return;
    db.exec('begin');
    try { db.exec(sql); db.prepare('insert into schema_migrations (n) values (?)').run(i + 1); db.exec('commit'); } catch (e) { db.exec('rollback'); throw e; }
  });
  return db;
}

/** Run fn inside a transaction. */
export function tx(db, fn) {
  db.exec('begin');
  try { const r = fn(); db.exec('commit'); return r; } catch (e) { db.exec('rollback'); throw e; }
}

export function getSetting(db, key, fallback) {
  const r = db.prepare('select value from settings where key = ?').get(key);
  return r ? JSON.parse(r.value) : fallback;
}
export function setSetting(db, key, value) {
  db.prepare('insert into settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value').run(key, JSON.stringify(value));
}

export function audit(db, { userId = null, action, object = null, objectId = null, ip = null, detail = null }) {
  db.prepare('insert into audit (user_id, action, object, object_id, ip, detail) values (?, ?, ?, ?, ?, ?)')
    .run(userId, action, object, objectId == null ? null : String(objectId), ip, detail ? JSON.stringify(detail) : null);
}

/** Reference codes like EB5L-2026-000042. */
export function nextCode(db, table, prefix) {
  const { n } = db.prepare(`select count(*) as n from ${table}`).get();
  return `${prefix}-${new Date().getFullYear()}-${String(Number(n) + 1).padStart(6, '0')}`;
}
