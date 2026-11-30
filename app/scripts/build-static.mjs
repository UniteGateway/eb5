/**
 * Builds public/ for Vercel (or any static host): the website pages, assets/, img/ and the CRM screens at /crm.
 * Each page gets <meta name="goeb5-api" content="/api/v1"> so its forms post to the GO EB5 API on the same domain.
 * Nothing from app/server, src/ or the build scripts is copied.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'public');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let pages = 0;
for (const f of readdirSync(ROOT).filter((x) => /^[a-z0-9-]+\.html$/.test(x))) {
  writeFileSync(join(OUT, f), readFileSync(join(ROOT, f), 'utf8').replace('<head>', '<head>\n<meta name="goeb5-api" content="/api/v1">'));
  pages++;
}
for (const d of ['assets', 'img']) if (existsSync(join(ROOT, d))) cpSync(join(ROOT, d), join(OUT, d), { recursive: true });
cpSync(join(ROOT, 'app', 'crm'), join(OUT, 'crm'), { recursive: true });
console.log(`public/ built: ${pages} pages, assets, img, crm`);
