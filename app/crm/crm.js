/* GO EB5 CRM — single-page app (no build step). All data comes from /api/crm; the server checks every permission. */
const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
let me = null; let meta = null;

// ---------------------------------------------------------------- API
class ApiError extends Error { constructor(status, body) { super(body?.message || `Request failed (${status})`); this.status = status; this.body = body; } }
async function api(method, path, body) {
  const r = await fetch(`/api/crm${path}`, { method, credentials: 'same-origin', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-GOEB5': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) { if (r.status === 401 && !path.startsWith('/login') && !path.startsWith('/mfa') && path !== '/me') { me = null; boot(); } throw new ApiError(r.status, data); }
  return data;
}
const can = (p) => !!me?.permissions?.includes(p);

// ---------------------------------------------------------------- formatting
const dt = (s) => { if (!s) return '—'; const d = new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z'); return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const day = (s) => (s ? new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const today = () => new Date().toISOString().slice(0, 10);
const overdue = (d) => d && d < today();
const stageBadge = (i, label) => `<span class="badge ${i === 15 ? 'bad' : i >= 11 ? 'ok' : i >= 3 ? 'warn' : ''}">${esc(label ?? meta?.stages?.[i])}</span>`;
const prio = (p) => (p === 'high' ? '<span class="badge high">High priority</span>' : p === 'low' ? '<span class="badge">Low</span>' : '');
const statusBadge = (s) => `<span class="badge ${/accepted|completed|sent/.test(s) ? 'ok' : /declined|cancelled|no_show|failed/.test(s) ? 'bad' : 'warn'}">${esc(String(s).replace(/_/g, ' '))}</span>`;
const opts = (list, sel, blank) => (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') + list.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
const field = (name, label, input, hint) => `<div class="field"><label for="f_${name}">${label}</label>${input}${hint ? `<div class="hint">${hint}</div>` : ''}<div class="err" id="e_${name}"></div></div>`;
const inp = (name, attrs = '') => `<input id="f_${name}" name="${name}" ${attrs}>`;
const sel = (name, list, v, blank, attrs = '') => `<select id="f_${name}" name="${name}" ${attrs}>${opts(list, v, blank)}</select>`;
const area = (name, attrs = '') => `<textarea id="f_${name}" name="${name}" ${attrs}></textarea>`;
const formData = (f) => Object.fromEntries([...new FormData(f).entries()].map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
/** Show a server error on the form: alert + field messages from { issues: [{ path, message }] }. */
function showErr(form, e) {
  $$('[aria-invalid]', form).forEach((x) => x.removeAttribute('aria-invalid')); $$('.err', form).forEach((x) => (x.textContent = ''));
  const box = $('.formerr', form); const issues = e.body?.issues || [];
  for (const i of issues) { const k = i.path.split('.')[0]; const el = form.elements[k]; const er = $(`#e_${k}`, form); if (el) el.setAttribute('aria-invalid', 'true'); if (er) er.textContent = i.message; }
  if (box) { box.className = 'formerr alert bad'; box.textContent = issues.length ? 'Please check the highlighted fields.' : e.message; box.hidden = false; }
  (form.querySelector('[aria-invalid=true]') || box)?.focus?.();
}
const formErr = '<div class="formerr" role="alert" hidden tabindex="-1"></div>';
function flash(msg, kind = 'ok') { const box = $('#toasts'); if (!box) return; const el = document.createElement('div'); el.className = `alert ${kind}`; el.textContent = msg; box.append(el); setTimeout(() => el.remove(), 6000); }
async function submit(form, fn) { const b = $('button[type=submit]', form); if (b) b.disabled = true; try { return await fn(); } catch (e) { showErr(form, e); return undefined; } finally { if (b) b.disabled = false; } }

// ---------------------------------------------------------------- sign-in
function authPage(inner) { app.innerHTML = `<div class="auth"><main class="card"><img src="/img/logo.png" alt="GO EB5 — U.S. Investor Visa Program" width="300" height="100"><h1 style="text-align:center;font-size:20px">GO EB5 CRM</h1>${inner}</main></div>`; }
function loginView() {
  authPage(`<form id="login" novalidate>${formErr}${field('email', 'Email', inp('email', 'type="email" autocomplete="username" required'))}${field('password', 'Password', inp('password', 'type="password" autocomplete="current-password" required'))}<button class="btn" type="submit" style="width:100%">Sign in</button></form><p class="small muted" style="margin-top:16px">Staff only. Sign-ins are logged. Forgot your password? Ask a GO EB5 administrator to reset it.</p>`);
  const f = $('#login'); $('#f_email', f).focus();
  f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { const r = await api('POST', '/login', formData(f)); if (r.next === 'mfa') mfaView(); else if (r.next === 'mfa_setup') mfaSetupView(); else boot(); }); };
}
function mfaView() {
  authPage(`<form id="mfa" novalidate>${formErr}<p>Enter the 6-digit code from your authenticator app.</p>${field('code', 'Code', inp('code', 'inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required'))}<button class="btn" type="submit" style="width:100%">Verify</button></form><p class="small"><a href="#" id="back">Use a different account</a></p>`);
  const f = $('#mfa'); $('#f_code').focus(); $('#back').onclick = async (e) => { e.preventDefault(); await api('POST', '/logout').catch(() => {}); loginView(); };
  f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('POST', '/login/mfa', formData(f)); boot(); }); };
}
async function mfaSetupView(fromAccount) {
  const s = await api('POST', '/mfa/setup');
  const body = `<form id="mfas" novalidate>${formErr}<p>${fromAccount ? 'Turn on two-step sign-in.' : 'Administrators must turn on two-step sign-in before using the CRM.'}</p>
    <ol class="small"><li>Open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…).</li><li>Add an account and type this key, or <a href="${esc(s.uri)}">open it in the app</a> on this device:</li></ol>
    <div class="code" aria-label="Setup key">${esc(s.secret.replace(/(.{4})/g, '$1 ').trim())}</div>
    <p class="small">3. Enter the 6-digit code the app shows.</p>${field('code', 'Code', inp('code', 'inputmode="numeric" autocomplete="one-time-code" maxlength="6" required'))}<button class="btn" type="submit" style="width:100%">Turn on</button></form>`;
  if (fromAccount) { $('.main').innerHTML = `<div class="card" style="max-width:480px">${body}</div>`; } else authPage(body);
  const f = $('#mfas'); f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('POST', '/mfa/enable', formData(f)); if (fromAccount) { flash('Two-step sign-in is on.'); await refreshMe(); go('#/account'); } else boot(); }); };
}

// ---------------------------------------------------------------- shell
const NAV = [['#/dashboard', 'Dashboard', 'leads.view'], ['#/leads', 'Leads & pipeline', 'leads.view'], ['#/applications', 'Applications', 'leads.view'], ['#/consultations', 'Consultations', 'consultations.manage'],
  ['#/tasks', 'Tasks & follow-ups', 'tasks.manage'], ['#/reports', 'Reports', 'leads.view'], ['#/users', 'Team & roles', 'users.manage'], ['#/settings', 'Settings', 'settings.manage'], ['#/audit', 'Audit log', 'audit.view'], ['#/account', 'My account', null]];
function shell() {
  app.innerHTML = `<div class="mbar"><img src="/img/logo-mark.png" alt="GO EB5"><button class="btn ghost sm" id="menu" aria-expanded="false" aria-controls="side" style="color:#fff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.4)">Menu</button></div>
  <div class="shell"><aside class="side" id="side"><a class="brand" href="#/dashboard"><img src="/img/logo.png" alt="GO EB5 — U.S. Investor Visa Program" width="216" height="72"></a>
   <nav aria-label="CRM">${NAV.filter(([, , p]) => !p || can(p)).map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}</nav>
   <div class="who"><b>${esc(me.user.name)}</b>${esc(me.user.roleLabel)}<br><button class="btn ghost sm" id="logout">Sign out</button></div></aside>
   <main class="main" id="main" tabindex="-1"></main></div><div id="toasts" class="toasts" role="status" aria-live="polite"></div>`;
  $('#logout').onclick = async () => { await api('POST', '/logout').catch(() => {}); me = null; location.hash = ''; loginView(); };
  const m = $('#menu'); m.onclick = () => { const o = $('#side').classList.toggle('open'); m.setAttribute('aria-expanded', o); };
  $('#side').addEventListener('click', (e) => { if (e.target.closest('nav a')) { $('#side').classList.remove('open'); m.setAttribute('aria-expanded', false); } });
}
const page = (eyebrow, title, sub, actions = '') => `<div class="top"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="row">${actions}</div></div>`;
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };

// ---------------------------------------------------------------- views
const V = {};
V.dashboard = async () => {
  const d = await api('GET', '/dashboard'); const t = d.totals;
  const maxStage = Math.max(1, ...d.byStage.map((s) => s.n)); const maxC = Math.max(1, ...d.byCountry.map((s) => s.n));
  const bars = (rows, max, href) => rows.length ? `<div class="bars">${rows.map((r) => `<div class="bar"><span>${href ? `<a href="${href(r)}">${esc(r.label ?? r.name)}</a>` : esc(r.label ?? r.name)}</span><span class="t"><i style="width:${Math.round((r.n / max) * 100)}%"></i></span><b>${r.n}</b></div>`).join('')}</div>` : '<p class="empty">No data yet.</p>';
  return page('GO EB5 · CITRUS360 LLC', 'Dashboard', 'Live figures from CRM records.', can('leads.edit') ? '<a class="btn red" href="#/leads/new">New lead</a>' : '') + `
  <div class="grid g4">
    <a class="card kpi" href="#/leads"><span>Total enquiries</span><b>${t.enquiries}</b><small>${t.newThisWeek} new this week</small></a>
    <a class="card kpi" href="#/leads?open=1"><span>Open leads</span><b>${t.open}</b><small>${t.conversionPct}% reached a consultation</small></a>
    <a class="card kpi" href="#/consultations"><span>Upcoming consultations</span><b>${t.upcomingConsultations}</b><small>${t.activeConsultants} active consultants</small></a>
    <a class="card kpi" href="#/applications"><span>Applications</span><b>${t.applications}</b><small>${t.applicationsToReview} to review</small></a>
  </div>
  <div class="grid g4" style="margin-top:14px">
    <a class="card kpi" href="#/tasks"><span>Overdue tasks</span><b style="color:${t.overdueTasks ? 'var(--bad)' : 'inherit'}">${t.overdueTasks}</b></a>
    <a class="card kpi" href="#/leads?overdue=1"><span>Overdue follow-ups</span><b style="color:${t.overdueFollowUps ? 'var(--bad)' : 'inherit'}">${t.overdueFollowUps}</b></a>
    <a class="card kpi" href="#/leads?duplicates=1"><span>Possible duplicates</span><b>${t.possibleDuplicates}</b><small>Kept for review, not contacted</small></a>
    <div class="card kpi"><span>Lead → consultation</span><b>${t.conversionPct}%</b></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <section class="card"><h2>Pipeline by stage</h2>${bars(d.byStage.filter((s) => s.n), maxStage, (r) => `#/leads?stage=${meta.stages.indexOf(r.name)}`)}</section>
    <section class="card"><h2>Enquiries by country</h2>${bars(d.byCountry, maxC, (r) => `#/leads?country=${encodeURIComponent(r.label)}`)}</section>
    <section class="card"><h2>My open tasks</h2>${d.myTasks.length ? `<ul class="tl">${d.myTasks.map((x) => `<li><time${overdue(x.due_on) ? ' style="color:var(--bad)"' : ''}>${day(x.due_on)}${overdue(x.due_on) ? ' · overdue' : ''}</time><p>${esc(x.title)}${x.lead_id ? ` — <a href="#/leads/${x.lead_id}">${esc(x.lead)}</a>` : ''}</p></li>`).join('')}</ul>` : '<p class="empty">Nothing due. </p>'}</section>
    <section class="card"><h2>Next consultations</h2>${d.upcoming.length ? `<ul class="tl">${d.upcoming.map((c) => `<li><time>${dt(c.scheduled_at)}</time><p><a href="#/leads/${c.lead_id}">${esc(c.lead)}</a> · ${esc(c.mode)}</p></li>`).join('')}</ul>` : '<p class="empty">None booked.</p>'}</section>
    <section class="card"><h2>Lead sources</h2>${d.bySource.length ? `<table><thead><tr><th>Source</th><th>Leads</th><th>Reached consultation</th></tr></thead><tbody>${d.bySource.map((s) => `<tr><td>${esc(s.label)}</td><td>${s.n}</td><td>${s.consulted}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No leads yet.</p>'}</section>
    <section class="card"><h2>Reminder</h2><p class="small">GO EB5 coordinates consultancy for CITRUS360 LLC. It is not a law firm. Never promise a green card, approval, timeline or investment return. Eligibility is decided by U.S. immigration counsel and USCIS.</p></section>
  </div>`;
};

V.leads = async (q) => {
  const p = new URLSearchParams(q); const view = p.get('view') || (can('leads.edit') ? 'board' : 'list');
  const params = new URLSearchParams([...p].filter(([k, v]) => v && k !== 'view')); if (view === 'board' && !p.get('duplicates')) params.set('limit', '500');
  const d = await api('GET', `/leads?${params}`);
  const f = (k) => p.get(k) || '';
  const filters = `<form class="filters" id="lf" role="search"><div class="q"><label for="f_q">Search</label><input id="f_q" name="q" value="${esc(f('q'))}" placeholder="Name, reference, city, email or phone"></div>
    <div><label for="f_stage">Stage</label>${sel('stage', meta.stages.map((s, i) => [i, s]), f('stage'), 'All stages')}</div>
    <div><label for="f_country">Country</label>${sel('country', d.countries, f('country'), 'All countries')}</div>
    <div><label for="f_source">Source</label>${sel('source', meta.sources, f('source'), 'All sources')}</div>
    <div><label for="f_owner">Owner</label>${sel('owner', [['none', 'Unassigned'], ...meta.users.map((u) => [u.id, u.name])], f('owner'), 'Anyone')}</div>
    <div><label for="f_priority">Priority</label>${sel('priority', [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']], f('priority'), 'Any')}</div>
    <input type="hidden" name="view" value="${esc(view)}"><input type="hidden" name="duplicates" value="${esc(f('duplicates'))}"><input type="hidden" name="overdue" value="${esc(f('overdue'))}"><input type="hidden" name="open" value="${esc(f('open'))}">
    <div style="flex:0 0 auto"><button class="btn" type="submit">Apply</button> <a class="btn ghost" href="#/leads">Clear</a></div></form>`;
  const seg = `<div class="seg" role="group" aria-label="View"><button type="button" data-v="board" aria-pressed="${view === 'board'}">Pipeline</button><button type="button" data-v="list" aria-pressed="${view === 'list'}">List</button></div>`;
  const card = (l) => `<a class="lcard ${l.priority}" href="#/leads/${l.id}"><b>${esc(l.fullName)}</b><span>${esc(l.code)} · ${esc(l.country)}</span><span>${esc(l.stageLabel)}</span><span>${esc(l.owner || 'Unassigned')}${l.followUpOn ? ` · <span style="${overdue(l.followUpOn) ? 'color:var(--bad)' : ''}">follow up ${day(l.followUpOn)}</span>` : ''}</span></a>`;
  const board = `<div class="board" role="list" aria-label="Pipeline">${meta.stageGroups.map(([name, st]) => { const ls = d.rows.filter((l) => st.includes(l.stage)); return `<section class="col" role="listitem" aria-label="${esc(name)}: ${ls.length}"><h3><span>${esc(name)}</span><span>${ls.length}</span></h3>${ls.slice(0, 60).map(card).join('') || '<p class="small muted" style="margin:4px">Empty</p>'}${ls.length > 60 ? `<p class="small muted">+${ls.length - 60} more — use the list view</p>` : ''}</section>`; }).join('')}</div>`;
  const list = `<div class="card tablewrap"><table class="stack"><caption class="sr">Leads</caption><thead><tr><th>Lead</th><th>Stage</th><th>Owner</th><th>Follow-up</th><th>Source</th><th>Updated</th></tr></thead><tbody>${d.rows.map((l) => `<tr>
    <td data-l="Lead"><a href="#/leads/${l.id}"><b>${esc(l.fullName)}</b></a><br><span class="small muted">${esc(l.code)} · ${esc(l.country)}${l.city ? `, ${esc(l.city)}` : ''}</span> ${prio(l.priority)}</td>
    <td data-l="Stage">${stageBadge(l.stage, l.stageLabel)}${l.duplicateOf ? '<br><span class="small muted">Possible duplicate</span>' : ''}</td><td data-l="Owner">${esc(l.owner || 'Unassigned')}</td>
    <td data-l="Follow-up" style="${overdue(l.followUpOn) ? 'color:var(--bad)' : ''}">${day(l.followUpOn)}</td><td data-l="Source">${esc(l.source)}</td><td data-l="Updated">${dt(l.updatedAt)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No leads match.</td></tr>'}</tbody></table></div>`;
  const actions = [can('leads.import') && '<a class="btn ghost" href="#/leads/import">Import CSV</a>', can('leads.export') && '<a class="btn ghost" href="/api/crm/leads/export.csv" download>Export CSV</a>', can('leads.edit') && '<a class="btn red" href="#/leads/new">New lead</a>'].filter(Boolean).join('');
  const title = f('duplicates') ? 'Possible duplicates' : f('overdue') ? 'Overdue follow-ups' : 'Leads & pipeline';
  return { html: page('GO EB5', title, `${d.total} lead${d.total === 1 ? '' : 's'}${f('duplicates') ? ' kept for review. They are linked to the original record and are not contacted.' : '.'}`, actions) + filters + `<div class="row" style="margin-bottom:12px">${seg}</div>` + (view === 'board' && !f('duplicates') ? board : list),
    bind() {
      $('#lf').onsubmit = (e) => { e.preventDefault(); const q2 = new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v)); go(`#/leads?${q2}`); };
      $$('.seg button').forEach((b) => (b.onclick = () => { p.set('view', b.dataset.v); go(`#/leads?${p}`); }));
    } };
};

V.newLead = async () => ({
  html: page('GO EB5 · Leads', 'New lead', 'Only add people who agreed to be contacted by GO EB5. Duplicates are detected by email and phone.') + `<form class="card" id="nl" novalidate style="max-width:820px">${formErr}
   <div class="grid g2">${field('fullName', 'Full name', inp('fullName', 'required autocomplete="off"'))}${field('country', 'Country', inp('country', 'required list="countries"'))}
   ${field('email', 'Email', inp('email', 'type="email"'))}${field('phone', 'Phone / WhatsApp', inp('phone', 'type="tel" placeholder="+91 …"'), 'Give an email or a phone number.')}
   ${field('city', 'City', inp('city'))}${field('family', 'Family applying', inp('family', 'placeholder="e.g. Spouse and 2 children"'))}
   ${field('readiness', 'Investment readiness', sel('readiness', meta.readiness, 'Not sure'))}${field('timeline', 'Timeline', sel('timeline', meta.timelines, '6–12 months'))}
   ${field('contactPref', 'Preferred contact', sel('contactPref', meta.contactPrefs, 'Email'))}${field('source', 'Source', sel('source', meta.sources.filter((s) => !['website', 'application', 'import'].includes(s)), 'manual'))}
   ${field('priority', 'Priority', sel('priority', [['normal', 'Normal'], ['high', 'High'], ['low', 'Low']], 'normal'))}</div>
   ${field('notes', 'Notes', area('notes'))}
   <div class="field"><label style="display:flex;gap:8px;font-weight:500"><input type="checkbox" name="consent" id="f_consent"> The prospect agreed to be contacted by GO EB5 (CITRUS360 LLC) about EB-5 consultancy.</label><div class="err" id="e_consent"></div></div>
   <button class="btn red" type="submit">Create lead</button></form><datalist id="countries">${['India', 'United States', 'United Arab Emirates', 'United Kingdom', 'Vietnam', 'China', 'Nigeria', 'Kenya', 'Brazil', 'Taiwan', 'South Korea', 'Japan', 'Canada', 'Australia'].map((c) => `<option value="${c}">`).join('')}</datalist>`,
  bind() {
    const f = $('#nl'); f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => {
      const b = formData(f); for (const k of Object.keys(b)) if (b[k] === '') delete b[k]; b.consent = f.elements.consent.checked ? true : undefined;
      const r = await api('POST', '/leads', b);
      flash(r.duplicate ? `Saved as a possible duplicate of ${r.duplicateOf}. It will not be contacted twice.` : `Lead ${r.code} created.`, r.duplicate ? 'warn' : 'ok');
      go(`#/leads/${r.id}`);
    }); };
  } });

V.importLeads = async () => {
  const tpl = `${meta.importColumns.join(',')}\nAsha Rao,India,Hyderabad,asha@example.com,+91 90000 00000,"Spouse, 1 child",Funds identified,6–12 months,WhatsApp,normal,Met at Hyderabad seminar,yes\n`;
  return { html: page('GO EB5 · Leads', 'Import leads from CSV', 'Check the file first. Nothing is saved until you import.', '<button class="btn ghost" id="tpl">Download template</button>') + `
    <div class="grid g2"><form class="card" id="imp" novalidate>${formErr}${field('file', `CSV file (UTF-8, up to ${meta.importMax} rows)`, '<input type="file" id="f_file" accept=".csv,text/csv">', 'Required columns: fullName, country, consent (yes), and an email or phone. Others are optional; columns can be in any order.')}
      <div class="row"><button class="btn ghost" type="submit" id="check" disabled>Check file</button><button class="btn red" type="button" id="go" disabled>Import</button></div></form>
      <section class="card"><h2>Allowed values</h2><dl class="kv small"><dt>readiness</dt><dd>${esc(meta.readiness.join(' · '))}</dd><dt>timeline</dt><dd>${esc(meta.timelines.join(' · '))}</dd><dt>contactPref</dt><dd>${esc(meta.contactPrefs.join(' · '))}</dd><dt>priority</dt><dd>low · normal · high</dd><dt>consent</dt><dd>yes — rows without it are rejected</dd></dl></section></div><div id="res" style="margin-top:14px"></div>`,
    bind() {
      let csv = ''; const f = $('#imp');
      $('#tpl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([tpl], { type: 'text/csv' })); a.download = 'goeb5-leads-template.csv'; a.click(); URL.revokeObjectURL(a.href); };
      $('#f_file').onchange = async (e) => { const file = e.target.files[0]; csv = ''; $('#go').disabled = true; $('#res').innerHTML = ''; $('#e_file').textContent = '';
        if (!file) return; if (file.size > 2_000_000) { $('#e_file').textContent = 'Choose a file under 2 MB, or split it.'; return; } csv = await file.text(); $('#check').disabled = false; };
      const rows = (t, list) => (list.length ? `<section class="card" style="margin-top:12px"><h2>${t}</h2><table class="stack"><thead><tr><th>Row</th><th>${t === 'Rows skipped' ? 'Problem' : 'Lead'}</th></tr></thead><tbody>${list.map((r) => `<tr><td data-l="Row">${r.row}</td><td data-l="">${r.message ? esc(r.message) : `<a href="#/leads/${r.id}">${esc(r.code)}</a>`}</td></tr>`).join('')}</tbody></table></section>` : '');
      f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { const r = await api('POST', '/leads/import', { csv, dryRun: true });
        $('#res').innerHTML = `<div class="alert ${r.errors.length ? 'warn' : 'ok'}"><b>${r.valid} row${r.valid === 1 ? '' : 's'} ready to import.</b> ${r.errors.length ? `${r.errors.length} will be skipped — see below.` : 'All rows passed.'}</div>${rows('Rows skipped', r.errors)}`;
        $('#go').disabled = !r.valid; $('#go').textContent = `Import ${r.valid} lead${r.valid === 1 ? '' : 's'}`; }); };
      $('#go').onclick = () => submit(f, async () => { $('#go').disabled = true; const r = await api('POST', '/leads/import', { csv });
        $('#res').innerHTML = `<div class="alert ok"><b>${r.created.length} lead${r.created.length === 1 ? '' : 's'} imported.</b> ${r.duplicates.length ? `${r.duplicates.length} matched existing prospects and were kept as possible duplicates.` : ''} <a href="#/leads">Open the pipeline</a></div>${rows('New leads', r.created)}${rows('Rows skipped', r.errors)}`; });
    } };
};

V.lead = async (id) => {
  const l = await api('GET', `/leads/${id}`);
  const staffOpts = meta.users.map((u) => [u.id, `${u.name} (${meta.roleLabels[u.role]})`]);
  const edit = can('leads.edit');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const html = page(`GO EB5 · ${l.code}`, l.fullName, `${stageBadge(l.stage, l.stageLabel)} ${prio(l.priority)} · ${esc(l.country)}${l.city ? `, ${esc(l.city)}` : ''} · source ${esc(l.source)}`, `<a class="btn ghost" href="#/leads">All leads</a>`) +
  (l.duplicateOfCode ? `<div class="alert warn">Possible duplicate of <a href="#/leads/${l.duplicateOf}">${esc(l.duplicateOfCode)}</a>. Kept for the record; work on the original lead.</div>` : '') +
  (l.duplicates.length ? `<div class="alert">Later enquiries from the same person: ${l.duplicates.map((x) => `<a href="#/leads/${x.id}">${esc(x.code)}</a> (${esc(x.source)}, ${dt(x.created_at)})`).join(', ')}</div>` : '') + `
  <div class="grid g2" style="align-items:start"><div class="stack">
   <section class="card"><h2>Contact</h2>${l.contact ? `<dl class="kv"><dt>Email</dt><dd>${l.contact.email ? `<a href="mailto:${esc(l.contact.email)}">${esc(l.contact.email)}</a>` : '—'}</dd><dt>Phone</dt><dd>${l.contact.phone ? `<a href="tel:${esc(l.contact.phone.replace(/\s/g, ''))}">${esc(l.contact.phone)}</a>${/\d{7,}/.test(l.contact.phone.replace(/\D/g, '')) ? ` · <a href="https://wa.me/${esc(l.contact.phone.replace(/\D/g, ''))}" rel="noopener" target="_blank">WhatsApp</a>` : ''}` : '—'}</dd>` : '<p class="small muted">Your role does not show contact details.</p><dl class="kv">'}
     <dt>Preferred contact</dt><dd>${esc(l.contactPref || '—')}</dd><dt>Family</dt><dd>${esc(l.family || '—')}</dd><dt>Readiness</dt><dd>${esc(l.readiness || '—')}</dd><dt>Timeline</dt><dd>${esc(l.timeline || '—')}</dd>
     <dt>Owner</dt><dd>${esc(l.owner || 'Unassigned')}</dd><dt>Follow up</dt><dd style="${overdue(l.followUpOn) ? 'color:var(--bad)' : ''}">${day(l.followUpOn)}</dd><dt>Created</dt><dd>${dt(l.createdAt)}</dd>
     <dt>Consent</dt><dd class="small">${dt(l.consentAt)} — ${esc(l.consentText)}</dd>${l.closedReason ? `<dt>Closed because</dt><dd>${esc(l.closedReason)}</dd>` : ''}</dl></section>
   ${edit ? `<form class="card" id="upd" novalidate><h2>Update</h2>${formErr}<div class="grid g2">${field('stage', 'Stage', sel('stage', meta.stages.map((s, i) => [i, `${i + 1}. ${s}`]), l.stage))}${field('ownerId', 'Owner', sel('ownerId', staffOpts, l.ownerId, 'Unassigned'))}
     ${field('followUpOn', 'Follow up on', inp('followUpOn', `type="date" value="${esc(l.followUpOn || '')}"`))}${field('priority', 'Priority', sel('priority', [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']], l.priority))}</div>
     <div id="closewrap" ${l.stage === 15 ? '' : 'hidden'}>${field('closedReason', 'Reason for closing', inp('closedReason', `value="${esc(l.closedReason || '')}"`))}</div>${field('note', 'Note for the timeline (optional)', inp('note'))}<button class="btn" type="submit">Save</button></form>` : ''}
   <section class="card"><div class="row"><h2>Applications</h2></div>${l.applications.length ? `<ul class="tl">${l.applications.map((a) => `<li class="application"><time>${dt(a.created_at)}</time><p><a href="#/applications/${a.id}">${esc(a.code)}</a> ${statusBadge(a.status)}</p></li>`).join('')}</ul>` : '<p class="small muted">No online application yet. The client can apply at <a href="/apply.html" target="_blank">/apply.html</a>.</p>'}</section>
  </div><div class="stack">
   ${edit ? `<form class="card" id="note" novalidate><h2>Log activity</h2>${formErr}<div class="row" style="align-items:flex-start"><div style="flex:0 0 140px">${field('kind', 'Type', sel('kind', [['note', 'Note'], ['call', 'Call'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['meeting', 'Meeting']], 'note'))}</div><div style="flex:1 1 220px">${field('text', 'What happened', area('text', 'required rows="2"'))}</div></div><button class="btn" type="submit">Add to timeline</button></form>` : ''}
   <section class="card"><div class="row"><h2>Consultations</h2>${can('consultations.manage') ? '<button class="btn sm ghost right" id="book">Book consultation</button>' : ''}</div>
     ${can('consultations.manage') ? `<form id="cf" novalidate hidden style="margin-bottom:12px">${formErr}<div class="grid g2">${field('when', `Date and time (${esc(tz)})`, inp('when', 'type="datetime-local" required'))}${field('timezone', "Client's time zone", inp('timezone', `value="${esc(tz)}" list="tzs"`), 'Shown to the team with the booking.')}
       ${field('mode', 'Mode', sel('mode', ['Video call', 'Telephone', 'In person'], 'Video call'))}${field('consultantId', 'Consultant', sel('consultantId', staffOpts, me.user.id))}${field('durationMin', 'Minutes', inp('durationMin', 'type="number" min="15" max="240" value="45"'))}${field('meetingLink', 'Video link', inp('meetingLink', 'type="url" placeholder="https://meet.google.com/…"'))}</div>
       ${field('agenda', 'Agenda', inp('agenda'))}<button class="btn" type="submit">Book</button></form><datalist id="tzs">${['Asia/Kolkata', 'Asia/Dubai', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Asia/Singapore', 'Asia/Ho_Chi_Minh', 'Africa/Lagos', 'Africa/Nairobi'].map((z) => `<option value="${z}">`).join('')}</datalist>` : ''}
     ${l.consultations.length ? `<ul class="tl">${l.consultations.map((c) => `<li><time>${dt(c.scheduled_at)} · ${esc(c.timezone)}</time><p>${esc(c.mode)} with ${esc(c.consultant || '—')} ${statusBadge(c.status)}${c.meeting_link ? ` · <a href="${esc(c.meeting_link)}" target="_blank" rel="noopener">Join link</a>` : ''}${c.outcome ? `<br><span class="small">${esc(c.outcome)}</span>` : ''}</p></li>`).join('')}</ul>` : '<p class="small muted">None yet.</p>'}</section>
   <section class="card"><div class="row"><h2>Tasks</h2>${can('tasks.manage') ? '<button class="btn sm ghost right" id="addtask">Add task</button>' : ''}</div>
     ${can('tasks.manage') ? `<form id="tf" novalidate hidden style="margin-bottom:12px">${formErr}<div class="grid g2">${field('title', 'Task', inp('title', 'required'))}${field('dueOn', 'Due', inp('dueOn', `type="date" value="${today()}" required`))}${field('assigneeId', 'Assign to', sel('assigneeId', staffOpts, me.user.id))}</div><button class="btn" type="submit">Add</button></form>` : ''}
     ${l.tasks.length ? `<ul class="tl">${l.tasks.map((t) => `<li><time style="${!t.done_at && overdue(t.due_on) ? 'color:var(--bad)' : ''}">${t.done_at ? `Done ${dt(t.done_at)}` : `Due ${day(t.due_on)}`} · ${esc(t.assignee || '—')}</time><p>${t.done_at ? `<s>${esc(t.title)}</s>` : esc(t.title)} ${!t.done_at && can('tasks.manage') ? `<button class="btn sm ghost" data-done="${t.id}">Done</button>` : ''}</p></li>`).join('')}</ul>` : '<p class="small muted">No tasks.</p>'}</section>
   <section class="card"><h2>Timeline</h2><ul class="tl">${l.activities.map((a) => `<li class="${esc(a.kind)}"><time>${dt(a.at)} · ${esc(a.by || 'System')} · ${esc(a.kind.replace('_', ' '))}</time><p>${esc(a.text)}</p></li>`).join('')}</ul></section>
  </div></div>`;
  return { html, bind() {
    const reload = () => route();
    const u = $('#upd'); if (u) {
      u.elements.stage.onchange = () => { $('#closewrap').hidden = u.elements.stage.value !== '15'; };
      u.onsubmit = (e) => { e.preventDefault(); submit(u, async () => { const b = formData(u); const body = { stage: Number(b.stage), ownerId: b.ownerId ? Number(b.ownerId) : null, followUpOn: b.followUpOn || '', priority: b.priority };
        if (b.note) body.note = b.note; if (b.closedReason && body.stage === 15) body.closedReason = b.closedReason; await api('PATCH', `/leads/${id}`, body); flash('Saved.'); reload(); }); };
    }
    const n = $('#note'); if (n) n.onsubmit = (e) => { e.preventDefault(); submit(n, async () => { await api('POST', `/leads/${id}/notes`, formData(n)); reload(); }); };
    const cf = $('#cf'); if (cf) { $('#book').onclick = () => { cf.hidden = !cf.hidden; if (!cf.hidden) $('#f_when', cf).focus(); };
      cf.onsubmit = (e) => { e.preventDefault(); submit(cf, async () => { const b = formData(cf); if (!b.when) throw new ApiError(400, { issues: [{ path: 'when', message: 'Choose a date and time' }] });
        await api('POST', '/consultations', { leadId: Number(id), scheduledAt: new Date(b.when).toISOString(), timezone: b.timezone, mode: b.mode, consultantId: Number(b.consultantId), durationMin: Number(b.durationMin || 45), meetingLink: b.meetingLink || '', agenda: b.agenda || undefined });
        flash('Consultation booked.'); reload(); }); }; }
    const tf = $('#tf'); if (tf) { $('#addtask').onclick = () => { tf.hidden = !tf.hidden; if (!tf.hidden) $('#f_title', tf).focus(); };
      tf.onsubmit = (e) => { e.preventDefault(); submit(tf, async () => { const b = formData(tf); await api('POST', '/tasks', { title: b.title, dueOn: b.dueOn, leadId: Number(id), assigneeId: Number(b.assigneeId) }); reload(); }); }; }
    $$('[data-done]').forEach((b) => (b.onclick = async () => { await api('POST', `/tasks/${b.dataset.done}/done`); reload(); }));
  } };
};

V.applications = async (q) => {
  const p = new URLSearchParams(q); const st = p.get('status') || '';
  const rows = await api('GET', `/applications${st ? `?status=${st}` : ''}`);
  return { html: page('GO EB5', 'Applications', 'Preliminary consultancy applications from the website (<a href="/apply.html" target="_blank">/apply.html</a>).') +
    `<div class="filters"><div style="flex:0 1 240px"><label for="f_st">Status</label>${sel('st', [['submitted', 'Submitted'], ['under_review', 'Under review'], ['needs_info', 'Needs information'], ['accepted', 'Accepted'], ['declined', 'Declined']], st, 'All')}</div></div>
    <div class="card tablewrap"><table class="stack"><thead><tr><th>Application</th><th>Applicant</th><th>Status</th><th>Received</th></tr></thead><tbody>${rows.map((a) => `<tr><td data-l="Application">${can('leads.contact') ? `<a href="#/applications/${a.id}">${esc(a.code)}</a>` : esc(a.code)}</td><td data-l="Applicant"><a href="#/leads/${a.lead_id}">${esc(a.full_name)}</a><br><span class="small muted">${esc(a.lead_code)} · ${esc(a.country)}</span></td><td data-l="Status">${statusBadge(a.status)}</td><td data-l="Received">${dt(a.created_at)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No applications.</td></tr>'}</tbody></table></div>`,
    bind() { $('#f_st').onchange = (e) => go(`#/applications${e.target.value ? `?status=${e.target.value}` : ''}`); } };
};

const yesno = (v) => (v === true ? 'Yes' : v === false ? 'No' : '—');
V.application = async (id) => {
  const a = await api('GET', `/applications/${id}`); const d = a.data;
  const kv = (rows) => `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v === undefined || v === '' || v === null ? '—' : v)}</dd>`).join('')}</dl>`;
  return { html: page(`GO EB5 · ${a.leadCode}`, `Application ${a.code}`, `${statusBadge(a.status)}${a.reviewer ? ` · reviewed by ${esc(a.reviewer)} ${dt(a.reviewedAt)}` : ''}`, `<a class="btn ghost" href="#/leads/${a.leadId}">Open lead</a><button class="btn ghost" onclick="print()">Print / save PDF</button>`) +
    (can('applications.review') ? `<form class="card noprint" id="rv" novalidate style="margin-bottom:14px">${formErr}<div class="row" style="align-items:flex-end"><div style="flex:0 1 220px">${field('status', 'Decision', sel('status', [['under_review', 'Under review'], ['needs_info', 'Needs information'], ['accepted', 'Accepted for consultation'], ['declined', 'Declined']], a.status === 'submitted' ? 'under_review' : a.status))}</div><div style="flex:1 1 300px">${field('note', 'Note', inp('note', `value="${esc(a.reviewNote || '')}" required`))}</div><div class="field"><button class="btn" type="submit">Save review</button></div></div><p class="small muted" style="margin:0">Internal administrative review only — not an eligibility determination. Eligibility is decided by U.S. immigration counsel.</p></form>` : '') +
    `<article class="a4" aria-label="Application ${esc(a.code)}"><header><div><img src="/img/logo.png" alt="GO EB5" width="180" height="60"><h1>Preliminary Consultancy Application</h1><div class="small">Reference <b>${esc(a.code)}</b> · received ${dt(a.createdAt)}</div></div><div style="text-align:right"><div class="small"><b>CITRUS360 LLC</b><br>PRIVATE &amp; CONFIDENTIAL</div><div class="photo" style="margin-top:8px">Passport-size photograph<br>35 × 45 mm</div></div></header>
    <h2>Applicant</h2>${kv([['Full name (as per passport)', d.fullName]])}
    <h2>A · Personal information</h2>${kv([['Date of birth', d.personal.dateOfBirth], ['Nationality', d.personal.nationality], ['Country of residence', d.personal.countryOfResidence], ['City / State', d.personal.cityState], ['Residential address', d.personal.residentialAddress], ['Mobile / WhatsApp', d.personal.mobile], ['Email', d.personal.email]])}
    <h2>B · Professional profile</h2>${kv([['Occupation', d.professional.occupation], ['Designation', d.professional.designation], ['Company', d.professional.companyName], ['Nature of business', d.professional.natureOfBusiness], ['Annual income range', d.professional.annualIncomeRange], ['Net worth', d.professional.netWorth]])}
    <h2>C · Family</h2>${kv([['Marital status', d.family.maritalStatus], ['Spouse', d.family.spouseName], ['Number of children', d.family.numberOfChildren], ["Children's ages", d.family.childrenAges], ['Family members proposed', d.family.familyMembersProposed]])}
    <h2>D · Purpose</h2>${kv([['Objectives', d.purpose.objectives.join('; ')], ['Other', d.purpose.otherObjectives]])}
    <h2>E · Investment readiness</h2>${kv([['Budget', d.readiness.budgetBand], ['Timeline', d.readiness.timeline], ['Source of funds', d.readiness.sourceOfFunds.join('; ')], ['Comments', d.readiness.otherSourceComments]])}
    <h2>F · Immigration history</h2>${kv([['Visited the USA', yesno(d.history.visitedUsa)], ['Holds a U.S. visa', yesno(d.history.holdsUsVisa)], ['Applied for U.S. permanent residency', yesno(d.history.appliedPermanentResidency)], ['U.S. visa refusal', yesno(d.history.visaRefusal)], ['Working with another consultant/attorney', yesno(d.history.workingWithOther)], ['Current visa category', d.history.currentVisaCategory], ['Existing consultant', d.history.existingConsultant]])}
    <h2>G · Consultation preferences</h2>${kv([['Meeting', d.preferences.meetingMode], ['Preferred date/time', d.preferences.preferredDateTime], ['Heard about us', d.preferences.referralSource]])}
    <h2>H–J · Declaration and signature</h2>${kv([['Preliminary assessment requested', yesno(d.consents.preliminaryAssessment)], ['Contact authorised', yesno(d.consents.authorizeContact)], ['Fees agreed in writing before paid services', yesno(d.consents.finalizeFeesBeforePaidServices)], ['Signature (typed)', d.signature], ['Date and place', d.datePlace]])}
    <h2>K · Office use</h2>${kv([['Status', a.status.replace('_', ' ')], ['Review note', a.reviewNote], ['Reviewed by', a.reviewer]])}
    <footer>This application is a preliminary enquiry, not a binding engagement, investment subscription or immigration petition. Eligibility, project selection and immigration filings require independent professional assessment. No visa approval, timeline, investment return or capital repayment is guaranteed. EB-5 capital is at risk. GO EB5 · CITRUS360 LLC.</footer></article>`,
    bind() { const f = $('#rv'); if (f) f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('POST', `/applications/${id}/review`, formData(f)); flash('Review saved.'); route(); }); }; } };
};

V.consultations = async (q) => {
  const st = new URLSearchParams(q).get('status') ?? 'scheduled';
  const rows = await api('GET', `/consultations${st ? `?status=${st}` : ''}`);
  return { html: page('GO EB5', 'Consultations', 'Book a consultation from a lead. Times show in your time zone; the client’s zone is listed.') +
    `<div class="filters"><div style="flex:0 1 240px"><label for="f_cs">Show</label>${sel('cs', [['scheduled', 'Upcoming'], ['completed', 'Completed'], ['no_show', 'No-show'], ['cancelled', 'Cancelled']], st, 'All')}</div></div>
    <div class="card tablewrap"><table class="stack"><thead><tr><th>When</th><th>Client</th><th>Mode</th><th>Consultant</th><th>Status</th><th>Outcome</th><th></th></tr></thead><tbody>${rows.map((c) => `<tr><td data-l="When">${dt(c.scheduled_at)}<br><span class="small muted">${esc(c.timezone)} · ${c.duration_min} min</span></td><td data-l="Client"><a href="#/leads/${c.lead_id}">${esc(c.lead)}</a></td><td data-l="Mode">${esc(c.mode)}${c.meeting_link ? `<br><a class="small" href="${esc(c.meeting_link)}" target="_blank" rel="noopener">Join link</a>` : ''}</td><td data-l="Consultant">${esc(c.consultant || '—')}</td><td data-l="Status">${statusBadge(c.status)}</td><td data-l="Outcome" class="small">${esc(c.outcome || '')}</td>
      <td>${c.status === 'scheduled' ? `<form class="cx row" data-id="${c.id}" novalidate><select name="status" aria-label="Result"><option value="completed">Completed</option><option value="no_show">No-show</option><option value="cancelled">Cancelled</option></select><input name="outcome" aria-label="Outcome" placeholder="Outcome / notes"><button class="btn sm" type="submit">Save</button></form>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Nothing here.</td></tr>'}</tbody></table></div>`,
    bind() {
      $('#f_cs').onchange = (e) => go(`#/consultations?status=${e.target.value}`);
      $$('form.cx').forEach((f) => (f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('PATCH', `/consultations/${f.dataset.id}`, formData(f)); flash('Consultation updated.'); route(); }).then(() => {}); }));
    } };
};

V.tasks = async (q) => {
  const p = new URLSearchParams(q); const all = p.get('all') === '1'; const done = p.get('done') === '1';
  const rows = await api('GET', `/tasks?all=${all ? 1 : 0}&done=${done ? 1 : 0}`);
  return { html: page('GO EB5', 'Tasks & follow-ups', 'New leads get a first-contact task automatically, assigned to their owner.') +
    `<div class="row" style="margin-bottom:12px"><div class="seg" role="group" aria-label="Whose tasks"><button data-q="all=0&done=${done ? 1 : 0}" aria-pressed="${!all}">Mine</button>${me.user.role !== 'consultant' ? `<button data-q="all=1&done=${done ? 1 : 0}" aria-pressed="${all}">Everyone</button>` : ''}</div><div class="seg" role="group" aria-label="Status"><button data-q="all=${all ? 1 : 0}&done=0" aria-pressed="${!done}">Open</button><button data-q="all=${all ? 1 : 0}&done=1" aria-pressed="${done}">Done</button></div></div>
    <div class="card tablewrap"><table class="stack"><thead><tr><th>Due</th><th>Task</th><th>Lead</th><th>Assignee</th><th></th></tr></thead><tbody>${rows.map((t) => `<tr><td data-l="Due" style="${!t.done_at && overdue(t.due_on) ? 'color:var(--bad);font-weight:600' : ''}">${day(t.due_on)}${!t.done_at && overdue(t.due_on) ? ' · overdue' : ''}</td><td data-l="Task">${esc(t.title)}</td><td data-l="Lead">${t.lead_id ? `<a href="#/leads/${t.lead_id}">${esc(t.lead)}</a>` : '—'}</td><td data-l="Assignee">${esc(t.assignee || '—')}</td><td>${t.done_at ? `<span class="small muted">Done ${dt(t.done_at)}</span>` : `<button class="btn sm ghost" data-done="${t.id}">Mark done</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No tasks.</td></tr>'}</tbody></table></div>`,
    bind() { $$('[data-q]').forEach((b) => (b.onclick = () => go(`#/tasks?${b.dataset.q}`))); $$('[data-done]').forEach((b) => (b.onclick = async () => { await api('POST', `/tasks/${b.dataset.done}/done`); route(); })); } };
};

V.reports = async () => {
  const r = await api('GET', '/reports');
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const conv = (rows, h) => `<table class="stack"><thead><tr><th>${h}</th><th>Leads</th><th>Reached consultation</th><th>Engaged (agreement signed+)</th><th>Conversion</th></tr></thead><tbody>${rows.map((x) => `<tr><td data-l="${h}">${esc(x.label)}</td><td data-l="Leads">${x.leads}</td><td data-l="Consultation">${x.consulted}</td><td data-l="Engaged">${x.engaged}</td><td data-l="Conversion">${pct(x.consulted, x.leads)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No data.</td></tr>'}</tbody></table>`;
  return page('GO EB5', 'Reports', 'From live CRM records. Use Print to save as PDF; use Leads → Export CSV for the raw list.', '<button class="btn ghost" onclick="print()">Print / save PDF</button>') + `<div class="stack">
    <section class="card tablewrap"><h2>Lead source analysis</h2>${conv(r.sourceConversion, 'Source')}</section>
    <section class="card tablewrap"><h2>Country-wise conversion</h2>${conv(r.countryConversion, 'Country')}</section>
    <section class="card tablewrap"><h2>Team performance</h2><table class="stack"><thead><tr><th>Owner</th><th>Leads</th><th>Reached consultation</th><th>Consultations completed</th></tr></thead><tbody>${r.ownerPerformance.map((x) => `<tr><td data-l="Owner">${esc(x.label)}</td><td data-l="Leads">${x.leads}</td><td data-l="Consultation">${x.consulted}</td><td data-l="Completed">${x.consultations ?? 0}</td></tr>`).join('')}</tbody></table></section>
    <section class="card tablewrap"><h2>Pipeline aging</h2><p class="small muted">Days since each lead was last updated, by stage.</p><table class="stack"><thead><tr><th>Stage</th><th>Leads</th><th>Average days</th><th>Oldest</th></tr></thead><tbody>${r.pipelineAging.map((x) => `<tr><td data-l="Stage">${esc(x.label)}</td><td data-l="Leads">${x.n}</td><td data-l="Average">${x.avgDays}</td><td data-l="Oldest" style="${x.maxDays > 14 ? 'color:var(--bad)' : ''}">${x.maxDays}</td></tr>`).join('')}</tbody></table></section>
    <div class="grid g2"><section class="card"><h2>Consultations</h2>${r.consultations.map((x) => `<div class="row"><span>${statusBadge(x.label)}</span><b class="right">${x.n}</b></div>`).join('') || '<p class="empty">None yet.</p>'}</section>
    <section class="card"><h2>Applications</h2>${r.applications.map((x) => `<div class="row"><span>${statusBadge(x.label)}</span><b class="right">${x.n}</b></div>`).join('') || '<p class="empty">None yet.</p>'}</section></div></div>`;
};

V.users = async () => {
  const rows = await api('GET', '/users');
  return { html: page('GO EB5 · Admin', 'Team & roles', 'Administrators must use two-step sign-in. Removing access signs the person out everywhere.') + `<div class="grid g2" style="align-items:start">
    <section class="card tablewrap"><table class="stack"><thead><tr><th>Person</th><th>Role</th><th>Two-step</th><th></th></tr></thead><tbody>${rows.map((u) => `<tr><td data-l="Person"><b>${esc(u.name)}</b><br><span class="small muted">${esc(u.email)}</span>${u.active ? '' : ' <span class="badge bad">No access</span>'}</td>
      <td data-l="Role"><select data-role="${u.id}" aria-label="Role for ${esc(u.name)}">${opts(meta.roles.map((r) => [r, meta.roleLabels[r]]), u.role)}</select></td><td data-l="Two-step">${u.mfaEnabled ? '<span class="badge ok">On</span>' : '<span class="badge">Off</span>'}</td>
      <td><div class="row">${u.active ? `<button class="btn sm ghost" data-off="${u.id}">Remove access</button>` : `<button class="btn sm ghost" data-on="${u.id}">Restore</button>`}${u.mfaEnabled ? `<button class="btn sm ghost" data-mfa="${u.id}">Reset two-step</button>` : ''}<button class="btn sm ghost" data-pw="${u.id}">Set password</button></div></td></tr>`).join('')}</tbody></table></section>
    <form class="card" id="nu" novalidate><h2>Add a team member</h2>${formErr}${field('name', 'Name', inp('name', 'required'))}${field('email', 'Work email', inp('email', 'type="email" required'))}${field('role', 'Role', sel('role', meta.roles.map((r) => [r, meta.roleLabels[r]]), 'consultant'))}${field('password', 'Temporary password', inp('password', 'type="text" autocomplete="off" required'), 'At least 12 characters with letters and a number or symbol. Share it privately; they should change it after signing in.')}<button class="btn" type="submit">Add</button>
    <h3 style="margin-top:18px">Roles</h3><dl class="kv small"><dt>Administrator</dt><dd>Everything, including team, settings and audit log.</dd><dt>GO EB5 manager</dt><dd>All leads, import/export, application review, consultations, tasks, reports.</dd><dt>Consultant</dt><dd>Leads they own or consult on; consultations and tasks.</dd><dt>Read-only</dt><dd>Pipeline and reports, without contact details or application content.</dd></dl></form></div>`,
    bind() {
      const patch = async (id, body, msg) => { try { await api('PATCH', `/users/${id}`, body); flash(msg); } catch (e) { flash(e.message, 'bad'); } route(); };
      $$('[data-role]').forEach((s) => (s.onchange = () => patch(s.dataset.role, { role: s.value }, 'Role changed. They will need to sign in again.')));
      $$('[data-off]').forEach((b) => (b.onclick = () => confirm('Remove this person’s access? They are signed out immediately.') && patch(b.dataset.off, { active: false }, 'Access removed.')));
      $$('[data-on]').forEach((b) => (b.onclick = () => patch(b.dataset.on, { active: true }, 'Access restored.')));
      $$('[data-mfa]').forEach((b) => (b.onclick = () => confirm('Reset two-step sign-in? They will set it up again at next sign-in.') && patch(b.dataset.mfa, { resetMfa: true }, 'Two-step sign-in reset.')));
      $$('[data-pw]').forEach((b) => (b.onclick = () => { const pw = prompt('New temporary password (12+ characters, letters and a number or symbol):'); if (pw) patch(b.dataset.pw, { password: pw }, 'Password set. Share it privately.'); }));
      const f = $('#nu'); f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('POST', '/users', formData(f)); flash('Team member added.'); meta = await api('GET', '/meta'); route(); }); };
    } };
};

V.settings = async () => {
  const s = await api('GET', '/settings');
  return { html: page('GO EB5 · Admin', 'Settings', '') + `<div class="grid g2" style="align-items:start">
    <form class="card" id="st" novalidate><h2>Team inbox</h2>${formErr}${field('notifyEmail', 'Send new enquiry notices to', inp('notifyEmail', `type="email" value="${esc(s.notifyEmail)}"`), 'Every website enquiry, online application, new lead and CSV import sends a short notice here: reference, name, country and a CRM link. Contact and financial details stay in the CRM. Leave empty to stop.')}<button class="btn" type="submit">Save</button></form>
    <section class="card"><h2>Email delivery</h2>${s.smtpConfigured ? `<div class="alert ok">SMTP is configured. Sending as ${esc(s.mailFrom)}.</div>` : '<div class="alert warn"><b>Email is not being delivered yet.</b> Messages are kept in the outbox below. Set SMTP_URL on the server (see README) to send them.</div>'}<p class="small muted">Links in emails point to ${esc(s.baseUrl)}.</p></section></div>
    <section class="card tablewrap" style="margin-top:14px"><h2>Email outbox (latest 50)</h2><table class="stack"><thead><tr><th>Created</th><th>To</th><th>Subject</th><th>Status</th></tr></thead><tbody>${s.outbox.map((m) => `<tr><td data-l="Created">${dt(m.created_at)}</td><td data-l="To">${esc(m.recipient)}</td><td data-l="Subject">${esc(m.subject)}</td><td data-l="Status">${statusBadge(m.status)}${m.error ? `<br><span class="small muted">${esc(m.error)}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No emails yet.</td></tr>'}</tbody></table></section>`,
    bind() { const f = $('#st'); f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('PUT', '/settings', formData(f)); flash('Saved.'); route(); }); }; } };
};

V.audit = async () => {
  const rows = await api('GET', '/audit');
  return page('GO EB5 · Admin', 'Audit log', 'Sign-ins, views of contact details and applications, changes and exports. Personal details are not written here.') +
    `<div class="card tablewrap"><table class="stack"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>IP</th></tr></thead><tbody>${rows.map((a) => `<tr><td data-l="When">${dt(a.at)}</td><td data-l="Who">${esc(a.user || 'System / public')}</td><td data-l="Action">${esc(a.action)}</td><td data-l="Record" class="small">${a.object ? `${esc(a.object)} ${esc(a.object_id ?? '')}` : ''}${a.detail ? `<br><span class="muted">${esc(a.detail)}</span>` : ''}</td><td data-l="IP" class="small">${esc(a.ip || '')}</td></tr>`).join('')}</tbody></table></div>`;
};

V.account = async () => ({
  html: page('GO EB5', 'My account', `${esc(me.user.name)} · ${esc(me.user.email)} · ${esc(me.user.roleLabel)}`) + `<div class="grid g2" style="align-items:start">
   <form class="card" id="pw" novalidate><h2>Change password</h2>${formErr}${field('current', 'Current password', inp('current', 'type="password" autocomplete="current-password" required'))}${field('next', 'New password', inp('next', 'type="password" autocomplete="new-password" required'), 'At least 12 characters, with letters and a number or symbol. Other sessions are signed out.')}<button class="btn" type="submit">Change password</button></form>
   <section class="card"><h2>Two-step sign-in</h2>${me.user.mfaEnabled ? '<p><span class="badge ok">On</span> You sign in with a code from your authenticator app.</p><p class="small muted">Lost your phone? Ask an administrator to reset it.</p>' : '<p>Protect your account with a code from an authenticator app.</p><button class="btn" id="mfa">Turn on</button>'}</section></div>`,
  bind() {
    const f = $('#pw'); f.onsubmit = (e) => { e.preventDefault(); submit(f, async () => { await api('POST', '/me/password', formData(f)); f.reset(); flash('Password changed.'); }); };
    const m = $('#mfa'); if (m) m.onclick = () => mfaSetupView(true);
  } });

// ---------------------------------------------------------------- router
async function route() {
  if (!me) return;
  const [path, query = ''] = (location.hash.slice(1) || '/dashboard').split('?');
  const parts = path.split('/').filter(Boolean);
  const main = $('#main'); if (!main) return;
  $$('.side nav a').forEach((a) => (a.getAttribute('href') === `#/${parts[0]}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  main.innerHTML = '<p class="empty">Loading…</p>';
  try {
    let v;
    if (parts[0] === 'leads' && parts[1] === 'new') v = await V.newLead();
    else if (parts[0] === 'leads' && parts[1] === 'import') v = await V.importLeads();
    else if (parts[0] === 'leads' && parts[1]) v = await V.lead(Number(parts[1]));
    else if (parts[0] === 'applications' && parts[1]) v = await V.application(Number(parts[1]));
    else v = await (V[parts[0]] || V.dashboard)(query);
    const { html, bind } = typeof v === 'string' ? { html: v } : v;
    main.innerHTML = html; bind?.();
    const h1 = $('h1', main); document.title = `${h1?.textContent || 'CRM'} · GO EB5 CRM`;
    main.focus({ preventScroll: true }); window.scrollTo(0, 0);
  } catch (e) {
    if (e.status === 401) return;
    main.innerHTML = page('GO EB5', e.status === 404 ? 'Not found' : e.status === 403 ? 'Not allowed' : 'Something went wrong', esc(e.message), '<a class="btn" href="#/dashboard">Dashboard</a>');
  }
}
async function refreshMe() { me = await api('GET', '/me'); }
async function boot() {
  try { await refreshMe(); } catch { return loginView(); }
  if (me.mfa === 'required') return mfaView();
  if (me.mfa === 'setup') return mfaSetupView();
  meta = await api('GET', '/meta'); shell(); route();
}
addEventListener('hashchange', route);
boot();
