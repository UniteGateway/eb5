/**
 * Vercel serverless entry point. vercel.json rewrites every /api/* request here; Express routes it by the original path.
 * Static files (website and /crm screens) are built into public/ by `npm run build`.
 */
import { createApp } from '../app/server/index.js';
import { openDb } from '../app/server/db.js';

const db = openDb();
export default createApp(db, { serveSite: false });
