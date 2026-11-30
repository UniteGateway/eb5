/* GoEB5 shared script — every feature runs only if its section exists on the page.
   window.goInit() is re-run by the single-page preview router after each page swap. */

/* GO EB5 CRM connection. Every form on this site is sent to the COLLABIZ CRM, which stores the enquiry as a protected
   lead and emails a short notice to the team inbox (info@goeb5.com, set in CRM → GO EB5 → Settings).
   Set this to the CRM's API address, e.g. 'https://crm.goeb5.com/api/v1', and add this site's address to the CRM's
   CORS_ORIGINS. While it is empty, forms are checked but nothing is sent. */
window.GOEB5_API = window.GOEB5_API || document.querySelector('meta[name="goeb5-api"]')?.content || ''; /* the GO EB5 app server (app/) adds this tag automatically */
window.goSend = async (path, body) => {
  const base = (window.GOEB5_API || '').replace(/\/$/, '');
  if (!base) return { ok: false, error: 'Online sending is not switched on yet. Please email info@goeb5.com and we will reply.' };
  try {
    const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data };
    if (r.status === 400) return { ok: false, issues: data.issues, error: data.message || 'Please check the form and try again.' };
    if (r.status === 429) return { ok: false, error: 'Too many attempts from this connection. Please wait a minute and try again.' };
    if (r.status === 404) return { ok: false, error: 'Online applications are not open yet. Please email info@goeb5.com.' };
    return { ok: false, error: 'Something went wrong on our side. Please try again later or email info@goeb5.com.' };
  } catch (e) { return { ok: false, error: 'We could not reach GO EB5. Check your connection and try again, or email info@goeb5.com.' }; }
};
window.goInit=function(){
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const fmt=n=>'$'+n.toLocaleString('en-US');

/* countdown to the 1 Jan 2027 inflation adjustment (US Eastern) */
const cd=$('#cd');
if(cd){clearInterval(window._cdI);const end=new Date('2027-01-01T00:00:00-05:00');const tick=()=>{const d=Math.max(0,end-new Date());cd.innerHTML=`<div>${Math.floor(d/864e5)}<small>days</small></div><div>${Math.floor(d/36e5)%24}<small>hours</small></div><div>${Math.floor(d/6e4)%60}<small>min</small></div>`};tick();window._cdI=setInterval(tick,30000)}

/* projects */
const P=[
 {t:'solar',img:'p1',feat:1,n:'Unite Texas Solar — McAllen Area',loc:'112-acre site, Hidalgo County area, Texas',cat:'Under evaluation',min:0,jobs:0,raise:0,funded:0,open:2,href:'texas-solar.html',d:'Proposed solar development with potential battery storage, promoted by Unite Group Inc., USA with local partner 112 Citrus LLC. EB-5 structuring under evaluation.'},
 {t:'solar',img:'p2',n:'Arizona Community Solar Portfolio',loc:'Pinal County, Arizona',cat:'Rural TEA',min:800000,jobs:310,raise:18,funded:41,open:1,d:'Twelve distributed solar sites serving schools, farms and municipal buildings under 20-year contracts.'},
 {t:'solar',img:'p3',n:'Nevada Solar Park & BESS 120 MW',loc:'Nye County, Nevada',cat:'Rural TEA',min:800000,jobs:560,raise:40,funded:100,open:0,d:'Utility-scale solar with 4-hour storage. Fully subscribed; shown for track record.'},
 {t:'infra',img:'p4',n:'South Texas Freight Rail Corridor',loc:'Rio Grande Valley, Texas',cat:'Infrastructure set-aside',min:800000,jobs:380,raise:30,funded:35,open:1,d:'Public-private short-line rail upgrade and cross-border freight terminal sponsored by a regional transport authority.'},
 {t:'infra',img:'p5',n:'Gulf Coast Logistics & Rail Hub',loc:'Houston, Texas',cat:'High-unemployment TEA',min:800000,jobs:640,raise:45,funded:58,open:1,d:'Intermodal rail yard, cold-chain warehouses and truck terminal next to the port corridor.'},
 {t:'infra',img:'p6',n:'EV Charging Corridor I-10',loc:'Texas · New Mexico · Arizona',cat:'Infrastructure set-aside',min:800000,jobs:290,raise:20,funded:22,open:1,d:'Fast-charging hubs with on-site solar canopies along a 1,200-mile interstate corridor.'}];
const pg=$('#pgrid');
if(pg){let pf='all';
 const card=p=>{const tag=`<span class="tag ${p.t=='solar'?'s':'i'}">${p.t=='solar'?'Solar':'Infrastructure'}</span>`;
  const nums=p.open==2?`<div class="kv"><div><b>112 acres</b>Proposed site</div><div><b>Texas</b>Location</div><div><b>EB-5</b>Pathway</div></div><span class="note">Feasibility and EB-5 eligibility being verified</span>`:`<div class="kv"><div><b>${fmt(p.min)}</b>Minimum</div><div><b>${p.jobs}</b>Est. jobs</div><div><b>$${p.raise}M</b>EB-5 raise</div></div><div><div class="bar"><i style="width:${p.funded}%"></i></div><span class="note">${p.funded}% subscribed${p.open?'':' · closed'}</span></div>`;
  const btn=p.open==2?`<a class="btn navy" href="${p.href}">Explore project</a>`:`<a class="btn ${p.open?'':'ghost'}" href="contact.html" data-pn="${p.n}">${p.open?'Request brochure':'View case study'}</a>`;
  return `<article class="proj"><div class="pimg"><img src="img/${p.img}.jpg" alt="${p.n}">${tag}</div><div class="in"><div><span class="tag">${p.cat}</span>${p.feat?'<span class="gold" style="font-size:11px;padding:3px 10px">Featured · Unite</span>':''}</div><h3 style="margin:0">${p.n}</h3><span class="note">${p.loc}</span><p style="margin:0;font-size:15px">${p.d}</p>${nums}${btn}</div></article>`};
 const lim=+(pg.dataset.limit||0);
 const render=()=>{const L=P.filter(p=>pf=='all'||(pf=='open'?p.open:p.t==pf));pg.innerHTML=(lim?L.slice(0,lim):L).map(card).join('')||'<p>No projects in this view.</p>'};
 $$('[data-f]').forEach(b=>b.onclick=()=>{pf=b.dataset.f;$$('[data-f]').forEach(x=>x.setAttribute('aria-pressed',x==b));render()});
 pg.addEventListener('click',e=>{const a=e.target.closest('[data-pn]');if(a){try{sessionStorage.setItem('goeb5project',a.dataset.pn)}catch(_){}}});
 render()}

/* countries — every ISO country with its flag */
const R={'Asia':'AF AM AZ BH BD BT BN KH CN CY GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE','Europe':'AL AD AT BY BE BA BG HR CZ DK EE FI FR DE GR HU IS IE IT XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH UA GB VA','Africa':'DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW','Americas':'AG AR BS BB BZ BO BR CA CL CO CR CU DM DO EC SV GD GT GY HT HN JM MX NI PA PY PE PR KN LC VC SR TT US UY VE','Oceania':'AU FJ KI MH FM NR NZ PW PG WS SB TO TV VU'};
let dn;try{dn=new Intl.DisplayNames(['en'],{type:'region'})}catch(e){dn={of:c=>c}}
const flag=c=>c.replace(/./g,ch=>String.fromCodePoint(127397+ch.charCodeAt(0)));
const C=Object.entries(R).flatMap(([r,s])=>s.split(' ').map(c=>({c,r,n:c=='XK'?'Kosovo':dn.of(c)}))).sort((a,b)=>a.n.localeCompare(b.n));
$$('select.country').forEach(s=>{s.innerHTML=C.map(x=>`<option value="${x.c}">${flag(x.c)} ${x.n}</option>`).join('');s.value='IN'});
const fl=$('#flags');
if(fl){const note={IN:'Unreserved EB-5 is backlogged for India, but rural, high-unemployment and infrastructure set-aside visas are currently available. H-1B and F-1 holders in the US may file I-485 concurrently.',CN:'Mainland-China-born investors face a long unreserved backlog; set-aside categories are currently available.',VN:'Vietnam-born investors should check the monthly Visa Bulletin; set-aside categories offer a faster route.',US:'US citizens are not eligible, but we work with US-based families sponsoring relatives abroad.'};
 let reg='All',sel='IN';
 $('#regions').innerHTML=['All',...Object.keys(R)].map(r=>`<button data-r="${r}" aria-pressed="${r=='All'}">${r}</button>`).join('');
 const render=()=>{const q=$('#csearch').value.trim().toLowerCase();const L=C.filter(x=>(reg=='All'||x.r==reg)&&(!q||x.n.toLowerCase().includes(q)));fl.innerHTML=L.map(x=>`<button data-c="${x.c}" aria-pressed="${x.c==sel}"><span class="f">${flag(x.c)}</span>${x.n}</button>`).join('')||'<p>No country matches.</p>'};
 const show=c=>{sel=c;const x=C.find(y=>y.c==c);$('#cinfo').innerHTML=`<span class="f">${flag(c)}</span><div><h3 style="margin:0 0 4px">${x.n}</h3><span class="note">${note[c]||`Investors from ${x.n} can apply for EB-5 at the current minimums. Visa numbers for ${x.n}-born applicants are generally current; we help prepare source-of-funds evidence and consular processing at the nearest US embassy.`}</span></div>`;$$('select.country').forEach(s=>s.value=c);render()};
 $('#regions').onclick=e=>{const b=e.target.closest('[data-r]');if(!b)return;reg=b.dataset.r;$$('[data-r]').forEach(x=>x.setAttribute('aria-pressed',x==b));render()};
 fl.onclick=e=>{const b=e.target.closest('[data-c]');if(b)show(b.dataset.c)};
 $('#csearch').oninput=render;render()}

/* cost calculator */
if($('#amt')){const calc=()=>{const a=+$('#amt').value,ad=+$('#adm').value||0,l=+$('#leg').value||0,fx=+$('#fx').value||0,f=+$('#fam').value;const t=a+ad+l;$('#tUSD').textContent=fmt(t)+' · '+fmt(a)+' at-risk capital';$('#tINR').textContent='₹'+Math.round(t*fx/1e5).toLocaleString('en-IN')+' lakh';const y=Math.ceil(t/(250000*f));$('#lrs').textContent=`With ${f} family member${f>1?'s':''} remitting under LRS, about ${y} financial year${y>1?'s':''} needed at $250,000 each.`;try{localStorage.setItem('goeb5calc',JSON.stringify({fx,ad,l}))}catch(e){}};
 try{const s=JSON.parse(localStorage.getItem('goeb5calc'));if(s){$('#fx').value=s.fx;$('#adm').value=s.ad;$('#leg').value=s.l}}catch(e){}
 ['amt','adm','leg','fx','fam'].forEach(id=>$('#'+id).addEventListener('input',calc));calc()}

/* eligibility check */
const qz=$('#quiz');
if(qz){const Q=['Are you 18 or older?','Can you invest at least $800,000 plus fees?','Can you document the lawful source of these funds?','Are you free of serious criminal or immigration-fraud history?','Do you accept that the capital is at risk for several years?'];const A=Array(Q.length).fill(null);
 qz.innerHTML=Q.map((q,i)=>`<div class="q"><span>${q}</span><div class="yn"><button type="button" data-q="${i}" data-v="1" aria-pressed="false">Yes</button><button type="button" data-q="${i}" data-v="0" aria-pressed="false">No</button></div></div>`).join('');
 qz.onclick=e=>{const b=e.target.closest('[data-q]');if(!b)return;A[+b.dataset.q]=+b.dataset.v;b.parentNode.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x==b));const done=A.filter(x=>x!==null).length,yes=A.filter(x=>x===1).length;
  $('#qres').innerHTML=done<Q.length?`${done} of ${Q.length} answered.`:yes==Q.length?'<strong style="color:var(--ok)">You look like a strong EB-5 candidate.</strong> <a href="contact.html">Book a consultation</a> to match a project and start your source-of-funds file.':A[2]===0?'<strong>Source of funds is the key hurdle.</strong> Gifts, property sales and loans can all qualify with the right paperwork — talk to us.':'<strong>Some points need review.</strong> An advisor can tell you whether they can be resolved before you file.'}}

/* consultation slot picker */
const sl=$('#slots');
if(sl){const di=$('#bdate');const t=new Date();t.setDate(t.getDate()+1);di.min=t.toISOString().slice(0,10);di.value=di.min;
 const S=['10:00','11:00','12:00','14:30','15:30','16:30','18:00'];sl.innerHTML=S.map(s=>`<button type="button" data-s="${s}" aria-pressed="false">${s} IST</button>`).join('');
 sl.onclick=e=>{const b=e.target.closest('[data-s]');if(!b)return;$$('[data-s]').forEach(x=>x.setAttribute('aria-pressed',x==b));$('#btime').value=b.dataset.s}}


/* online application — same sections and rules as the GO EB5 CRM (COLLABIZ). Saves a draft on this device (never files);
   on submit it posts to the CRM, which records the lead, emails the applicant a portal link and notifies info@goeb5.com. */
const af=$('#appform');
if(af){const steps=$$('.step'),pr=$$('.prog li'),N=steps.length,KEY='goeb5app2';let cur=0;
 const cname=s=>(s.selectedOptions[0]?.textContent||'').replace(/^\S+\s/,'');
 const lab=i=>{const l=af.querySelector(`label[for="${i.id}"]`);if(l)return l.textContent.replace('(optional)','').trim();const g=i.closest('.q2');if(g)return g.querySelector('span').textContent;const f=i.closest('fieldset.checks');return f?f.querySelector('legend').textContent:i.name};
 const setPath=(o,p,v)=>{const k=p.split('.');let x=o;k.slice(0,-1).forEach(j=>x=x[j]=x[j]||{});x[k.at(-1)]=v};
 /* the payload the CRM expects (Eb5PublicApplicationSchema) */
 const payload=()=>{const o={};const seen=new Set();
  [...af.elements].forEach(i=>{const n=i.name;if(!n||n=='website')return;
   if(i.type=='checkbox'&&i.closest('fieldset.checks')){if(seen.has(n))return;seen.add(n);setPath(o,n,$$(`input[name="${n}"]:checked`).map(x=>x.value));return}
   if(i.type=='checkbox'){setPath(o,n,i.checked);return}
   if(i.type=='radio'){if(i.checked)setPath(o,n,i.value=='yes');return}
   const v=i.tagName=='SELECT'&&i.classList.contains('country')?cname(i):i.value.trim();
   if(i.type=='number'){setPath(o,n,v===''?0:Number(v));return}
   if(v!==''||i.required)setPath(o,n,v)});
  o.website=$('#website').value;return o};
 /* draft save / restore */
 const snap=()=>{const o={};[...af.elements].forEach(i=>{if(!i.name||i.name=='website')return;if(i.type=='checkbox'||i.type=='radio'){if(i.checked)(o[i.name]=o[i.name]||[]).push(i.value)}else o[i.name]=i.value});return o};
 let st,done=0;const put=()=>{if(done)return;try{const o=snap();o._step=cur;localStorage.setItem(KEY,JSON.stringify(o));$('#asaved').textContent='Draft saved on this device'}catch(e){}};
 const save=now=>{clearTimeout(st);now===1?put():st=setTimeout(put,400)};addEventListener('pagehide',put);
 let saved=null;try{saved=JSON.parse(localStorage.getItem(KEY))}catch(e){}
 if(saved){[...af.elements].forEach(i=>{const v=saved[i.name];if(!i.name||v==null)return;if(i.type=='checkbox'||i.type=='radio')i.checked=[].concat(v).includes(i.value);else i.value=v});cur=Math.min(saved._step||0,N-1)}
 af.addEventListener('input',()=>save());af.addEventListener('change',()=>save());
 /* validation — mirrors the CRM so most problems are caught before sending */
 const msg=$('.app .ok'),say=(t,bad)=>{msg.style.display=t?'block':'none';msg.style.color=bad?'var(--acc)':'';msg.innerHTML=t};
 const age=d=>{const b=new Date(d),n=new Date();let a=n.getFullYear()-b.getFullYear();if(n<new Date(n.getFullYear(),b.getMonth(),b.getDate()))a--;return a};
 const clear=st=>st.querySelectorAll('.bad').forEach(x=>{x.classList.remove('bad');x.removeAttribute('aria-invalid')});
 const fail=(i,t)=>{const el=i.closest('fieldset.checks')||i.closest('.q2')||i;el.classList.add('bad');i.setAttribute('aria-invalid','true');say(t,1);i.focus();return false};
 const check=s=>{const st=steps[s];clear(st);
  for(const i of st.querySelectorAll('input[required],select[required],textarea[required]')){
   if(i.type=='radio'){if(!st.querySelector(`input[name="${i.name}"]:checked`))return fail(i,'Please answer: '+lab(i));continue}
   if(i.type=='checkbox'?!i.checked:!i.value.trim())return fail(i,i.type=='checkbox'?'Please tick each declaration to submit.':'Please complete: '+lab(i)+'.')}
  for(const g of st.querySelectorAll('fieldset.checks'))if(!g.querySelector('input:checked'))return fail(g.querySelector('input'),g.dataset.group=='purpose.objectives'?'Choose at least one objective.':'Choose at least one source of funds.');
  for(const i of st.querySelectorAll('input[type=email]'))if(i.value&&!/^\S+@\S+\.\S+$/.test(i.value))return fail(i,'Please enter a valid email address.');
  for(const i of st.querySelectorAll('input[type=tel]'))if(i.value&&(i.value.replace(/\D/g,'').length<7||i.value.length>20))return fail(i,'Please enter a mobile number with country code.');
  if(s==0){const n=$('#fullName');if(n.value.trim().length<3)return fail(n,'Please enter your full name as in your passport.');const d=$('#personal_dateOfBirth');if(age(d.value)<18)return fail(d,'The applicant must be 18 or older.');if($('#personal_residentialAddress').value.trim().length<5)return fail($('#personal_residentialAddress'),'Please enter your full residential address.')}
  if(s==2){const c=$('#family_numberOfChildren');if(c.value!==''&&(+c.value<0||+c.value>15||!Number.isInteger(+c.value)))return fail(c,'Number of children must be a whole number from 0 to 15.')}
  if(s==N-1){const sg=$('#signature');if(sg.value.trim().length<3)return fail(sg,'Type your full name as your signature.');if($('#datePlace').value.trim().length<3)return fail($('#datePlace'),'Please enter the date and place.')}
  say('');return true};
 /* review */
 const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const review=()=>{$('#review').innerHTML=steps.slice(0,-1).map((st,s)=>{const rows=[];const seen=new Set();
   st.querySelectorAll('input,select,textarea').forEach(i=>{if(!i.name||seen.has(i.name))return;
    if(i.type=='checkbox'||i.type=='radio'){seen.add(i.name);const v=$$(`input[name="${i.name}"]:checked`).map(x=>x.type=='radio'?(x.value=='yes'?'Yes':'No'):x.value);if(v.length)rows.push([lab(i),v.join(', ')]);return}
    const v=i.tagName=='SELECT'?(i.classList.contains('country')?cname(i):i.value):i.value.trim();if(v)rows.push([lab(i),v])});
   return `<section><h3>${esc(pr[s].querySelector('em').textContent)}<button type="button" data-go="${s}">Edit</button></h3><dl>${rows.map(([a,b])=>`<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl></section>`}).join('')};
 $('#review').onclick=e=>{const b=e.target.closest('[data-go]');if(b)show(+b.dataset.go)};
 const show=(s,init)=>{cur=s;steps.forEach((x,i)=>x.hidden=i!=s);pr.forEach((x,i)=>{x.className=i<s?'done':i==s?'now':'';i==s?x.setAttribute('aria-current','step'):x.removeAttribute('aria-current')});
  $('#aprev').hidden=s==0;$('#anext').hidden=s==N-1;$('#asub').hidden=s!=N-1;if(s==N-1){review();if(!$('#signature').value)$('#signature').value=$('#fullName').value}say('');save(1);
  if(init)return;const h=steps[s].querySelector('h2');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}af.scrollIntoView({block:'start'})};
 $('#anext').onclick=()=>{if(check(cur))show(cur+1)};$('#aprev').onclick=()=>show(cur-1);
 const fieldFor=p=>af.querySelector(`[name="${p}"]`);
 af.addEventListener('submit',async e=>{e.preventDefault();for(let s=0;s<N;s++)if(!check(s)){show(s);check(s);return}
  const btn=$('#asub');btn.disabled=true;btn.textContent='Sending…';
  const r=await window.goSend('/eb5/public/applications',payload());
  btn.disabled=false;btn.textContent='Submit application';
  if(r.ok){done=1;clearTimeout(st);try{localStorage.removeItem(KEY)}catch(_){}
   $('#asub').hidden=$('#aprev').hidden=true;$('#asaved').textContent='';
   say(`<strong>${r.data.reference?`Application received — reference ${esc(r.data.reference)}.`:'Application received.'}</strong><br>${esc(r.data.message||'')} <a href="#" id="aprint">Print or save a copy</a>.`);
   $('#aprint').onclick=ev=>{ev.preventDefault();print()};return}
  if(r.issues){const first=r.issues[0];const i=first&&fieldFor(first.path);if(i){const s=steps.indexOf(i.closest('.step'));show(s);fail(i,`${esc(lab(i))}: ${esc(first.message)}`);return}}
  say(r.error,1)});
 show(cur,1);$('#asaved').textContent=saved?'Draft restored':''}

/* forms — checked in the page, then sent to the GO EB5 CRM (COLLABIZ), which records a protected lead and notifies
   info@goeb5.com. Set window.GOEB5_API (top of this file) to the CRM address to switch sending on. */
try{const p=sessionStorage.getItem('goeb5project');if(p&&$('#m'))$('#m').value='I would like the brochure for '+p+'.'}catch(e){}
const cname=s=>s?(s.selectedOptions[0]?.textContent||'').replace(/^\S+\s/,''):'';
const val=(f,ids)=>{for(const id of ids){const i=f.querySelector('#'+id);if(i)return i.tagName=='SELECT'&&i.classList.contains('country')?cname(i):i.value.trim()}return ''};
$$('form[data-form]').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const ok=f.querySelector('.ok');ok.style.display='block';
 const bad=t=>{ok.style.color='var(--acc)';ok.textContent=t};
 const miss=[...f.querySelectorAll('[required]')].find(i=>i.type=='checkbox'?!i.checked:!i.value.trim());
 const em=f.querySelector('input[type=email]');
 if(miss){bad(miss.type=='checkbox'?'Please tick the consent box so we can contact you.':'Please complete: '+(f.querySelector(`label[for="${miss.id}"]`)?.textContent.trim()||'required fields')+'.');miss.focus();return}
 if(em&&!/^\S+@\S+\.\S+$/.test(em.value)){bad('Please enter a valid email.');em.focus();return}
 if(f.querySelector('#btime')&&!f.querySelector('#btime').value){bad('Please choose a time slot.');return}
 const date=val(f,['bdate']),time=val(f,['btime']);
 const body={kind:f.dataset.kind||'consultation',fullName:val(f,['n','tn','fn','rn']),email:val(f,['e','te','fe','re']),phone:val(f,['p'])||undefined,country:val(f,['c','tc','fc','rc'])||'Not stated',
  interest:val(f,['i'])||({brochure:'Brochure request',project_updates:'Texas solar project updates',portal_interest:'Investor portal early access'})[f.dataset.kind]||undefined,
  readiness:val(f,['rd'])||undefined,timeline:val(f,['tl'])||undefined,family:val(f,['fm'])||undefined,currentlyInUs:val(f,['us'])||undefined,language:val(f,['lg'])||undefined,
  preferredDate:date?`${date}${time?' '+time+' IST':''}`:undefined,message:val(f,['m'])||undefined,consent:true,website:f.querySelector('[name=website]')?.value||''};
 const btn=f.querySelector('button[type=submit],button:not([type])');if(btn)btn.disabled=true;ok.style.color='';ok.textContent='Sending…';
 const r=await window.goSend('/eb5/public/enquiries',body);if(btn)btn.disabled=false;
 if(!r.ok){bad(r.issues?.[0]?`${r.issues[0].path}: ${r.issues[0].message}`:r.error);return}
 ok.style.color='';ok.textContent=`Thank you — ${f.dataset.form.toLowerCase()} received${r.data.reference?` (reference ${r.data.reference})`:''}. The GO EB5 team will contact you.`;
 f.querySelectorAll('input:not([type=checkbox]):not([type=hidden]),textarea').forEach(i=>{if(i.type!='date')i.value=''});f.querySelectorAll('input[type=checkbox]').forEach(i=>i.checked=false)}));

/* gallery lightbox */
const lb=$('#lb');
if(lb){$$('.gal button').forEach(b=>b.onclick=()=>{lb.querySelector('img').src=b.querySelector('img').src;lb.querySelector('img').alt=b.querySelector('img').alt;lb.querySelector('p').textContent=b.querySelector('span').textContent;lb.classList.add('on');lb.querySelector('.x').focus()});
 const close=()=>lb.classList.remove('on');lb.querySelector('.x').onclick=close;lb.onclick=e=>{if(e.target==lb)close()};document.onkeydown=e=>{if(e.key=='Escape')close()}}
};
{const m=document.querySelector('.menu'),l=document.getElementById('links');if(m&&l)m.onclick=()=>{const o=l.classList.toggle('open');m.setAttribute('aria-expanded',o);m.textContent=o?'Close':'Menu'}}

/* social share links (work without accounts); profile links come from SOCIAL below */
window.SOCIAL={facebook:'',instagram:'',linkedin:'',x:'',youtube:'',whatsapp:''}; /* paste profile URLs here when ready */
{const u=encodeURIComponent('https://goeb5.in'),t=encodeURIComponent('GoEB5 — US green card through EB-5 investment in solar and infrastructure');
 const share={facebook:`https://www.facebook.com/sharer/sharer.php?u=${u}`,linkedin:`https://www.linkedin.com/sharing/share-offsite/?url=${u}`,x:`https://twitter.com/intent/tweet?url=${u}&text=${t}`,whatsapp:`https://wa.me/?text=${t}%20${u}`,telegram:`https://t.me/share/url?url=${u}&text=${t}`,email:`mailto:?subject=${t}&body=${u}`};
 window.goSocial=()=>{document.querySelectorAll('[data-share]').forEach(a=>{a.href=share[a.dataset.share]});document.querySelectorAll('[data-follow]').forEach(a=>{const v=window.SOCIAL[a.dataset.follow];if(v){a.href=v;a.removeAttribute('data-spa')}})};}
if(!window.GO_SPA){goInit();goSocial()}
/* Apple-style scroll reveal */
window.goReveal=()=>{if(!('IntersectionObserver' in window))return;const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{rootMargin:'0px 0px -8% 0px'});
 document.querySelectorAll('main .band>.wrap>*:not(.rv)').forEach(el=>{if(el.getBoundingClientRect().top>innerHeight){el.classList.add('rv');io.observe(el)}})};
if(!window.GO_SPA)goReveal();
