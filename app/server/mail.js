/**
 * Email through an outbox table. Every message is stored first, then delivered over SMTP when SMTP_URL is set.
 * Failures stay `pending` and are retried every minute (5 attempts). Without SMTP the messages stay in the outbox
 * (status `not_configured`) and can be read in CRM → Settings → Email outbox.
 */
import nodemailer from 'nodemailer';
import { config } from './config.js';

let transport = null;
const transporter = () => (config.smtpUrl ? (transport ??= nodemailer.createTransport(config.smtpUrl)) : null);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendMail(db, to, subject, body) {
  if (!to || !EMAIL.test(to)) return null;
  const status = transporter() ? 'pending' : 'not_configured';
  const { lastInsertRowid: id } = db.prepare('insert into outbox (recipient, subject, body, status) values (?, ?, ?, ?)').run(to, subject, body, status);
  if (status === 'pending') await deliver(db, Number(id));
  return Number(id);
}

async function deliver(db, id) {
  const m = db.prepare('select * from outbox where id = ?').get(id);
  if (!m || m.status !== 'pending' || !transporter()) return;
  try {
    await transporter().sendMail({ from: config.mailFrom, to: m.recipient, subject: m.subject, text: m.body });
    db.prepare("update outbox set status = 'sent', sent_at = datetime('now'), attempts = attempts + 1, error = null where id = ?").run(id);
  } catch (e) {
    const attempts = m.attempts + 1;
    db.prepare('update outbox set attempts = ?, status = ?, error = ? where id = ?').run(attempts, attempts >= 5 ? 'failed' : 'pending', String(e.message).slice(0, 300), id);
  }
}

export function startMailRetry(db) {
  const t = setInterval(async () => {
    for (const { id } of db.prepare("select id from outbox where status = 'pending' order by id limit 50").all()) await deliver(db, id);
  }, 60_000);
  t.unref();
  return t;
}
