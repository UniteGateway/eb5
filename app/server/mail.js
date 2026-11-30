/**
 * Email through an outbox table. Every message is stored first, then delivered over SMTP at once when SMTP_URL is set.
 * Failures stay `pending` and are retried by retryMail() (every minute on a normal server; by Vercel Cron on Vercel),
 * up to 5 attempts. Without SMTP the messages stay in the outbox (`not_configured`) — see CRM → Settings.
 */
import nodemailer from 'nodemailer';
import { config } from './config.js';

let transport = null;
const transporter = () => (config.smtpUrl ? (transport ??= nodemailer.createTransport(config.smtpUrl)) : null);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendMail(db, to, subject, body) {
  if (!to || !EMAIL.test(to)) return null;
  const status = transporter() ? 'pending' : 'not_configured';
  const { id } = await db.run('insert into outbox (recipient, subject, body, status) values (?, ?, ?, ?) returning id', to, subject, body, status);
  if (status === 'pending') await deliver(db, id);
  return id;
}

async function deliver(db, id) {
  const m = await db.one('select * from outbox where id = ?', id);
  if (!m || m.status !== 'pending' || !transporter()) return;
  try {
    await transporter().sendMail({ from: config.mailFrom, to: m.recipient, subject: m.subject, text: m.body });
    await db.run("update outbox set status = 'sent', sent_at = now(), attempts = attempts + 1, error = null where id = ?", id);
  } catch (e) {
    const attempts = m.attempts + 1;
    await db.run('update outbox set attempts = ?, status = ?, error = ? where id = ?', attempts, attempts >= 5 ? 'failed' : 'pending', String(e.message).slice(0, 300), id);
  }
}

export async function retryMail(db) {
  let n = 0;
  for (const { id } of await db.all("select id from outbox where status = 'pending' order by id limit 50")) { await deliver(db, id); n++; }
  return n;
}

export function startMailRetry(db) {
  const t = setInterval(() => retryMail(db).catch((e) => console.error('[goeb5] mail retry failed:', e.message)), 60_000);
  t.unref();
  return t;
}
