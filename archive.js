/* A site is opened only after sign-in and membership verification by Postgres. */
function makeArchive({client, freshState, getState, setState, render, say, root, modal, resetView, getLocal, holidays, publication, organization, transfers, rolePreview, consuntivi, reviews, tour}) {
  const panel=document.querySelector('#archive-controls'), nav=document.querySelector('header nav');
  let user=null, tourSeen=false, sites=[], site=null, records=new Map(), baseline=new Map(), busy=false, blocked=false, queue=Promise.resolve(), pending=0;
  let epoch=0;
  const empty=()=>({...freshState(), people:[]});
  const validPeriod=p=>p==='settings'||/^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(p);
  function payloads(s) { const {plans,...settings}=s; return new Map([['settings',settings],...Object.entries(plans).map(([m,p])=>[m,{plan:p}])]); }
  const rec=o=>o&&typeof o==='object'&&!Array.isArray(o);
  const number=(x,max,def=0)=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=max?x:def;
  const text=(x,len)=>typeof x==='string'?x.slice(0,len):'';
  function date(d) {
    if(typeof d!=='string'||!/^20[2-9][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(d))return false;
    const value=new Date(d+'T12:00:00Z');
    return Number.isFinite(value.getTime())&&value.toISOString().slice(0,10)===d;
  }
  function shift(value) {
    if(typeof value!=='string'||value.length>90)return null;
    const t=value.trim();
    try { return ranges(t).length<=2?t:null; } catch { return null; }
  }
  const id=x=>typeof x==='string'&&/^[a-z0-9_-]{1,60}$/i.test(x)&&!['constructor','prototype','__proto__'].includes(x);
  const bands=a=>Array.isArray(a)?a.filter(b=>rec(b)&&Number.isInteger(b.a)&&Number.isInteger(b.b)&&Number.isInteger(b.n)&&b.a>=0&&b.a<b.b&&b.b<=1440&&b.n>=1&&b.n<=30).map(({a,b,n})=>({a,b,n})):[];
  function normalizeCell(c) {
    const t=shift(c.t), b=turniBreakdown({t:t??'',overtime:c.overtime,leave:c.leave});
    const previous=c.absence===true?shift(c.previous):null;
    return {t,...(typeof c.transfer==='string'&&/^[a-f0-9-]{36}$/.test(c.transfer)?{transfer:c.transfer,
      ...(c.away?{away:text(c.away,100)}:{}),...(c.guest?{guest:text(c.guest,60),fromSite:text(c.fromSite,100)}:{})}:{}),...(t&&Number.isSafeInteger(c.addedAt)&&c.addedAt>0?{addedAt:c.addedAt}:{}),locked:c.locked===true||!!b.leave||!!b.extra,...(b.leave?{leave:b.leave}:{}),...(b.extra?{overtime:b.extra}:{}),...(c.absence===true?{absence:true,previous:previous??''}:{})};
  }
  function clean(raw) {
    const out=empty();
    if(!rec(raw))return out;
    if(Array.isArray(raw.people))out.people=raw.people.filter(p=>rec(p)&&id(p.id)).slice(0,200).map(p=>({
      id:p.id,name:text(p.name,60),
      ...(p.first?{first:text(p.first,60)}:{}),...(p.last?{last:text(p.last,60)}:{}),
      ...(typeof p.email==='string'&&p.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)?{email:p.email}:{}),
      hours:number(p.hours,84,40),rest:number(p.rest,7,2),sat:number(p.sat,5),sun:number(p.sun,5),
      fixed:Array.isArray(p.fixed)?p.fixed.filter(n=>Number.isInteger(n)&&n>=0&&n<=6):[],
      absent:Array.isArray(p.absent)?p.absent.filter(date):[],
      ...(date(p.end)?{end:p.end}:{}),
      ...(Array.isArray(p.workSites)?{workSites:[...new Set(p.workSites.filter(x=>typeof x==='string'&&/^[a-z0-9_-]{1,60}$/i.test(x)))].slice(0,200)}:{}),
      ...(rec(p.targets)?{targets:Object.fromEntries(Object.entries(p.targets).filter(([m,n])=>m!=='settings'&&validPeriod(m)&&typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=84))}:{})
    }));
    if(Array.isArray(raw.base)&&raw.base.length===7)out.base=raw.base.map(bands);
    if(rec(raw.exceptions))out.exceptions=Object.fromEntries(Object.entries(raw.exceptions).filter(([d])=>date(d)).map(([d,b])=>[d,bands(b)]));
    if(Array.isArray(raw.templates))out.templates=raw.templates.filter(rec).slice(0,100).map(t=>({name:text(t.name,60),t:shift(t.t)})).filter(t=>t.name&&t.t);
    if(rec(raw.plans))for(const [period,plan] of Object.entries(raw.plans)){
      if(!validPeriod(period)||period==='settings'||!rec(plan))continue;
      out.plans[period]=Object.fromEntries(Object.entries(plan).filter(([d,row])=>date(d)&&d.startsWith(period+'-')&&rec(row)).map(([d,row])=>[d,Object.fromEntries(Object.entries(row).filter(([k,c])=>id(k)&&rec(c)).map(([k,c])=>[k,normalizeCell(c)]).filter(([,c])=>c.t!==null))]));
    }
    return out;
  }
  function apply(rows) {
    records=new Map(rows.map(r=>[r.period,r.revision]));
    const out={...rows.find(r=>r.period==='settings')?.payload,plans:{}};
    for(const {period,payload:p} of rows)if(period!=='settings'&&validPeriod(period)&&p?.plan)out.plans[period]=p.plan;
    const safe=clean(out);
    setState(safe);
    baseline=new Map([...payloads(safe)].map(([k,v])=>[k,JSON.stringify(v)]));
  }
  function hideApp() { tour?.interrupt(); rolePreview?.exit(); nav.hidden=true; nav.style.display='none'; panel.replaceChildren(); }
  function active() { return Boolean(site&&!site.employee&&!busy); }
  let syncMessage='Archivio privato';
  function status(msg) {
    syncMessage=msg;
    const label=panel.querySelector('[data-live]');
    if(label)label.textContent=msg;
    const button=panel.querySelector('[data-settings]');
    if(button)button.dataset.warning=String(msg==='Non salvato'||msg==='Importazione non riuscita');
    const el=modal.open&&modal.querySelector('[data-sync]');
    if(el)el.textContent=msg;
  }
  function logoutButton(node) { node.querySelector('[data-logout]').onclick=async()=>{if(pending||blocked){say('Prima risolvi il salvataggio in sospeso.');return;} if(modal.open)modal.close();await client.auth.signOut({scope:'local'});}; }
  const gear='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="m9.2 3.9.4-1.4h4.8l.4 1.4.3 1.4a7 7 0 0 1 1.2.7l1.4-.5 1.4-.4 2.4 4.1-1 1.1-1.1 1a7 7 0 0 1 0 1.4l1.1 1 1 1.1-2.4 4.1-1.4-.4-1.4-.5a7 7 0 0 1-1.2.7l-.3 1.4-.4 1.4H9.6l-.4-1.4-.3-1.4a7 7 0 0 1-1.2-.7l-1.4.5-1.4.4-2.4-4.1 1-1.1 1.1-1a7 7 0 0 1 0-1.4l-1.1-1-1-1.1 2.4-4.1 1.4.4 1.4.5a7 7 0 0 1 1.2-.7l.3-1.4Z"/></svg>';
  function chrome() {
    nav.hidden=false; nav.style.display=''; nav.dataset.employee=String(site.employee===true); nav.querySelector('[data-nav-more]')?.setAttribute('aria-expanded','false');
    for(const b of nav.querySelectorAll('button[data-tab]')) b.hidden=site.employee?!['published','holidays'].includes(b.dataset.tab):b.dataset.tab==='published'||b.dataset.tab==='organization'&&!organization?.available()||b.dataset.tab==='reviews'&&!reviews?.available();
    panel.innerHTML='<button class="archive-settings" type="button" data-settings aria-haspopup="dialog" aria-label="Impostazioni archivio" title="Impostazioni archivio">'+gear+'<span aria-hidden="true" class="archive-status-dot"></span></button><span data-live class="sr-only" role="status"></span>';
    const siteLabel=document.createElement('label');
    siteLabel.className='active-site-control';
    siteLabel.innerHTML='<span class="active-site-label">Sede</span><select data-active-site aria-label="Sede attiva"></select>';
    const siteSelect=siteLabel.querySelector('select');
    sites.forEach(x=>siteSelect.add(new Option(x.name,x.id,false,x.id===site.id)));
    siteSelect.disabled=sites.length<2;
    panel.prepend(siteLabel);
    siteSelect.onchange=()=>{
      if(pending||blocked||busy||modal.open||tour?.active()||rolePreview?.active()){
        siteSelect.value=site.id;say('Attendi il salvataggio o chiudi la finestra prima di cambiare sede.');return;
      }
      if(siteSelect.value!==site.id)selectSite(siteSelect.value,true);
    };
    const gearButton=panel.querySelector('[data-settings]');
    gearButton.onclick=()=>settings();
    if(!site.employee&&rolePreview){
      const label=document.createElement('label');
      label.className='role-preview-control';
      label.innerHTML='<span class="sr-only">Anteprima ruolo</span><select data-role-preview><option value="manager">'+(organization?.isAdmin()?'Amministratore':'Responsabile')+'</option><option value="employee">Dipendente normale</option></select>';
      const select=label.querySelector('select');
      siteLabel.after(label);
      select.onchange=()=>{
        if(pending||blocked||busy||modal.open){
          select.value=rolePreview.active()?'employee':'manager';
          say('Chiudi la finestra o attendi il salvataggio prima di cambiare vista.');
          return;
        }
        if(select.value==='employee')rolePreview.enter();else rolePreview.exit();
        gearButton.disabled=rolePreview.active();
        const example=siteSelect.querySelector('[value="__preview__"]');
        if(rolePreview.active()){
          if(!example)siteSelect.add(new Option('Sede di esempio','__preview__',false,true));
          siteSelect.value='__preview__';siteSelect.disabled=true;
        }else{example?.remove();siteSelect.value=site.id;siteSelect.disabled=sites.length<2;}

        gearButton.title=rolePreview.active()?'Torna a Responsabile per aprire le impostazioni':'Impostazioni archivio';
      };
    }
    status('Archivio privato');
  }
  function settings(){
    if(busy||!site)return;
    const wasOpen=modal.open;
    modal.setAttribute('aria-labelledby','archive-heading');
    modal.innerHTML='<section class="archive-dialog"><header class="archive-dialog-head"><div><h2 id="archive-heading">Archivio</h2><p data-sync class="muted" role="status"></p></div><button class="archive-close" type="button" data-close aria-label="Chiudi"><span aria-hidden="true">×</span></button></header><label>Sede <select aria-label="Sede"></select></label><div class="archive-menu"><button type="button" data-refresh>' + (site.employee?'Aggiorna richieste':'Aggiorna turni') + '</button><button type="button" data-change>Cambia password</button>'+(organization?.isAdmin()?'<button type="button" data-tour-start>Rivedi il tutorial</button>':'')+'<button type="button" class="archive-sign-out" data-logout>Esci</button></div></section>';
    modal.querySelector('[data-close]').onclick=()=>modal.close();
    const sel=modal.querySelector('select');
    sites.forEach(x=>sel.add(new Option(x.name,x.id,false,x.id===site.id)));
    sel.onchange=()=>{
      if(pending||blocked){sel.value=site.id;say('Prima risolvi il salvataggio in sospeso.');return;}
      if(sel.value!==site.id){const id=sel.value;modal.close();selectSite(id,true);}
    };
    const guide=modal.querySelector('[data-tour-start]');if(guide)guide.onclick=()=>{modal.close();tour?.start();};
    modal.querySelector('[data-refresh]').onclick=()=>{modal.close();reload();};
    modal.querySelector('[data-change]').onclick=()=>{
      modal.innerHTML='<form class="archive-dialog"><h2 id="archive-heading">Cambia password</h2><label>Nuova password <input type="password" name="password" autocomplete="new-password" minlength="12" required></label><p class="muted" role="status">Usa almeno 12 caratteri.</p><div class="actions"><button class="primary">Salva</button><button type="button" data-back>Indietro</button></div></form>';
      const form=modal.querySelector('form');
      form.querySelector('[data-back]').onclick=settings;
      form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button');button.disabled=true;const {error}=await client.auth.updateUser({password:new FormData(form).get('password')});if(error){form.querySelector('[role=status]').textContent='Password non aggiornata. Prova con una password diversa o rientra nell’app.';button.disabled=false;return;}if(modal.contains(form)){modal.close();say('Password aggiornata.');}};
      form.querySelector('input').focus();
    };
    logoutButton(modal);
    const local=getLocal();
    if(active()&&!records.size&&local&&Object.keys(local.plans||{}).length) {
      const button=document.createElement('button');
      button.type='button';button.textContent='Importa i mesi da questo browser';button.dataset.import='';
      modal.querySelector('.archive-menu').insertBefore(button,modal.querySelector('[data-logout]'));
      button.onclick=async()=>{
        if(pending||blocked||!site||records.size)return;
        if(!confirm('Importare tutti i mesi di questo browser in «'+site.name+'»? Saranno visibili ai responsabili di questa sede.'))return;
        const id=site.id, before=epoch, data=clean(local);
        button.disabled=true; pending++;status('Importazione…');
        try {
          const rows=[...payloads(data)].map(([period,payload])=>({site_id:id,period,payload}));
          const result=await client.from('turni_records').insert(rows).select('period,payload,revision');
          if(result.error||result.data.length!==rows.length)throw Error('import');
          if(before===epoch){if(modal.open&&modal.contains(button))modal.close();apply(result.data);chrome();render();say('Mesi importati. La copia originale è rimasta nel browser.');}
        }catch{button.disabled=false;status('Importazione non riuscita');}
        finally{pending--;}
      };
    }
    if(!wasOpen)modal.showModal();
    status(syncMessage);
    modal.querySelector('[data-close]').focus();
  }
  modal.addEventListener('close',()=>{if(!modal.open&&modal.getAttribute('aria-labelledby')==='archive-heading'){modal.removeAttribute('aria-labelledby');const field=modal.querySelector('input[type=password]');if(field)field.value='';}});
  function signedOut(message='') {
    hideApp(); site=null; setState(empty());
    root.innerHTML='<section class="card archive-login"><h1>Accedi a Turni</h1><p class="muted">Accedi con il tuo account per aprire i turni o le richieste.</p><form><label>Email <input name="email" type="email" autocomplete="username" required></label><label>Password <input name="password" type="password" autocomplete="current-password" required></label><p role="status"></p><button class="primary">Accedi</button></form></section>';
    const form=root.querySelector('form'), feedback=form.querySelector('[role=status]');
    feedback.textContent=message;
    form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button');button.disabled=true;feedback.textContent='Accesso in corso…';const f=new FormData(form);
      try{const {error}=await client.auth.signInWithPassword({email:String(f.get('email')).trim(),password:String(f.get('password'))});if(error)throw error;}catch{form.querySelector('[name=password]').value='';feedback.textContent='Accesso non riuscito. Controlla email e password.';button.disabled=false;}};
  }
  async function selectSite(id,reset=false) {
    busy=true;blocked=false;hideApp();if(modal.open)modal.close();
    const next=sites.find(x=>x.id===id);
    holidays?.reset();publication?.reset();organization?.reset();transfers?.reset();consuntivi?.reset();reviews?.reset();
    const attempt=epoch;
    root.textContent='Carico i turni…';
    try {
      const {data,error}=next.employee?{data:[],error:null}:await client.from('turni_records').select('period,payload,revision').eq('site_id',id);
      if(attempt!==epoch||!user)return;
      if(error)throw error;
      site=next;apply(data);consuntivi?.open(next);
      if(reset||next.employee)resetView(next.employee);
      busy=false;
      await Promise.all([holidays?.open(next,!next.employee),publication?.open(next),organization?.open(next),transfers?.open(next),reviews?.open(next)]);
      if(attempt===epoch){chrome();render();tour?.offer(user,tourSeen);}
    }catch{if(attempt!==epoch)return;busy=false;site=null;root.innerHTML='<section class="card"><p>Non sono riuscito ad aprire l’archivio.</p><button data-reload>Riprova</button> <button data-logout>Esci</button></section>';root.querySelector('[data-reload]').onclick=()=>selectSite(id,reset);logoutButton(root);}
  }
  async function openUser(session,force=false,preferred=null) {
    const current=session?.user?.id||null;
    if(!force&&user===current&&current)return;
    const attempt=++epoch;
    if(user!==current)tour?.reset();tourSeen=session?.user?.user_metadata?.turni_admin_tour_v1===true;user=current;site=null;blocked=false;holidays?.reset();publication?.reset();organization?.reset();transfers?.reset();consuntivi?.reset();reviews?.reset();if(modal.open)modal.close();setState(empty());
    if(!user){signedOut();return;}
    hideApp();root.textContent='Carico le sedi…';
    try{
      const {data,error}=await client.from('turni_sites').select('id,name').order('name');
      if(attempt!==epoch)return;
      if(error)throw error;
      const extra=await holidays?.listSites()||[];
      if(attempt!==epoch)return;
      sites=[...data,...extra.filter(e=>!data.some(s=>s.id===e.id)).map(e=>({...e,employee:true}))];
      if(!sites.length){root.innerHTML='<section class="card"><h1>Nessuna sede assegnata</h1><p class="muted">Chiedi a chi gestisce Turni di assegnarti una sede.</p><button data-reload>Riprova</button> <button data-logout>Esci</button></section>';root.querySelector('[data-reload]').onclick=()=>openUser(session,true);logoutButton(root);return;}
      await selectSite(sites.some(s=>s.id===preferred)?preferred:sites[0].id);
    }catch{if(attempt!==epoch)return;root.innerHTML='<section class="card"><p>Non sono riuscito a caricare le sedi.</p><button data-reload>Riprova</button> <button data-logout>Esci</button></section>';root.querySelector('[data-reload]').onclick=()=>openUser(session,true);logoutButton(root);}
  }
  function reload() {
    if(!site||busy||pending||modal.open)return;
    if(blocked&&!confirm('Ricaricare i turni online? Le modifiche non salvate in questa scheda andranno perse.'))return;
    return selectSite(site.id);
  }
  // Compare saved revisions before touching the local UI. A pending edit or open dialog is never replaced.
  let polling=false;
  async function poll(){
    if(!active()||!site||pending||blocked||modal.open||tour?.active()||rolePreview?.active()||polling)return;
    const where=site.id, attempt=epoch; polling=true;
    try{
      const r=await client.from('turni_records').select('period,revision').eq('site_id',where);
      if(r.error||!r.data||attempt!==epoch||site?.id!==where||pending||busy||blocked||modal.open||tour?.active()||rolePreview?.active())return;
      if(r.data.length!==records.size||r.data.some(x=>records.get(x.period)!==x.revision)){
        await selectSite(where);say('Turni aggiornati da un altro responsabile.');
      }
    }catch{}finally{polling=false;}
  }
  function save() {
    if(!active()||blocked){say('Archivio non salvato. Ricarica i dati prima di continuare.');return false;}
    const where=site.id, attempt=epoch;
    const changed=[...payloads(getState())].map(([period,payload])=>[period,JSON.stringify(payload)]).filter(([k,v])=>validPeriod(k)&&baseline.get(k)!==v);
    if(!changed.length)return true;
    changed.forEach(([k,v])=>baseline.set(k,v)); pending++;status('Salvataggio…');
    queue=queue.then(async()=>{
      if(blocked||attempt!==epoch)return;
      for(const [period,value] of changed){
        const revision=crypto.randomUUID(), prev=records.get(period), payload=JSON.parse(value);
        const q=client.from('turni_records');
        const result=await (prev?q.update({payload,revision,updated_at:new Date().toISOString()}).eq('site_id',where).eq('period',period).eq('revision',prev).select('revision').maybeSingle():q.insert({site_id:where,period,payload,revision}).select('revision').single());
        if(result.error||!result.data)throw Error('save');
        records.set(period,revision);
      }
    }).catch(()=>{blocked=true;say('Modifiche non salvate online: connessione assente o turno aggiornato da un altro responsabile.');}).finally(()=>{pending--;status(blocked?'Non salvato':pending?'Salvataggio…':'Salvato online');});
    return true;
  }
  window.addEventListener('beforeunload',e=>{if(pending||blocked){e.preventDefault();e.returnValue='';}});
  function start() {
    hideApp();root.textContent='Carico Turni…';
    client.auth.onAuthStateChange((_,session)=>setTimeout(()=>openUser(session),0));
  }
  return {start,save,active,reload,poll,switchSite:async(id,all)=>{if(!active()||pending||blocked)return;if(all){const {data}=await client.auth.getSession();if(data?.session)await openUser(data.session,true,id);}else if(sites.some(s=>s.id===id))await selectSite(id);},revision:p=>records.get(p),employee:()=>Boolean(site?.employee),ready:()=>!busy&&!pending&&!blocked,siteName:()=>site?.name||'',siteId:()=>site?.id||''};
}
