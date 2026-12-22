/* Approved days are read from the private archive, not copied into editable shift records. */
function makeHolidays({client,root,modal,say,roster,hasConflict,preview,redraw,ready,organization}) {
  let site=null, manager=false, year=new Date().getFullYear(), data=null, approved=new Set(), version=0, busy=false, failure='';
  const t=new Intl.DateTimeFormat('it-IT',{weekday:'short',day:'numeric',month:'long',timeZone:'Europe/Rome'});
  const date=d=>t.format(new Date(d+'T12:00:00Z'));
  const today=()=>new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Rome'}).format(new Date());
  const stateName={pending:'In attesa',approved:'Approvata',declined:'Rifiutata',withdrawn:'Ritirata',revoked:'Revocata'};
  const key=(id,d)=>id+'/'+d;
  const isApproved=(id,d)=>approved.has(key(id,d));
  const accept=dataIn=>{data=dataIn;approved=new Set(data.approved.map(x=>key(x.person_id,x.day)))};
  async function listSites(){
    if(!client.rpc)return [];
    const {data,error}=await client.rpc('turni_holidays_read',{p_site:null,p_year:year});
    return error||!Array.isArray(data)?[]:data;
  }
  async function load(){
    if(!client.rpc||!site)return;
    const token=++version;
    busy=true;failure='';redraw();
    try {
      const result=await client.rpc('turni_holidays_read',{p_site:site.id,p_year:year});
      if(token!==version)return;
      if(result.error||!result.data)throw Error();
      accept(result.data);
    } catch { if(token===version)failure='Non sono riuscito a caricare le festività.'; }
    finally { if(token===version){busy=false;redraw();} }
  }
  function reset(){
    version++;site=null;data=null;approved.clear();failure='';busy=false;
  }
  function open(s,m){
    reset();site=s;manager=m;year=Number(today().slice(0,4));return load();
  }
  async function change(action,args,el){
    if((busy||!data)||!ready())return;
    if(el)el.disabled=true;
    const token=++version;
    busy=true;
    const fallback='Non sono riuscito a salvare. Riprova.';
    try{
      const result=await client.rpc('turni_holidays_change',{p_site:site.id,p_year:year,p_action:action,p_data:args});
      if(token!==version)return;
      if(result.error||!result.data)throw Error(result.error?.code==='P0001'?result.error.message:fallback);
      accept(result.data);
      busy=false;failure='';redraw();say('Salvato online.');
    }catch(error){
      if(token!==version)return;
      busy=false;const msg=error instanceof Error?error.message:fallback;
      const feedback=root.querySelector('[data-holiday-feedback]');
      if(feedback)feedback.textContent=msg;else say(msg);
      if(el?.isConnected)el.disabled=false;
    }
  }
  const action=(id,label,style='')=>'<button type="button" class="'+style+'" data-holiday-action="'+id+'">'+label+'</button>';
  function markup(){
    const heading=manager?'Festività':'Le mie festività';
    const intro=manager?'Approva le richieste della sede, scegli il limite annuale e aggiungi le date locali.':'Scegli quando preferiresti stare a casa. La richiesta non è un riposo finché non viene approvata.';
    const lead='<div class="lead"><div><div class="kicker">'+esc(site?.name||'')+'</div><h1>'+heading+'</h1><p class="muted">'+intro+'</p></div><div class="actions"><label class="sr-only" for="holiday-year">Anno</label><select id="holiday-year">'+Array.from({length:80},(_,i)=>i+2020).map(y=>'<option '+(y===year?'selected':'')+'>'+y+'</option>').join('')+'</select>'+action('load','Aggiorna')+'</div></div>';
    const feedback='<p class="holiday-feedback" data-holiday-feedback role="alert">'+esc(failure)+'</p>';
    if(busy||!data||failure)return lead+feedback+(busy?'<p role="status">Carico le festività…</p>':'');
    const team=new Map(roster().map(x=>[x.id,x]));
    const mine=new Map(data.requests.map(r=>[r.day,r]));
    const tally=new Map();
    for(const r of data.requests)if(r.status==='approved')tally.set(r.person_id,(tally.get(r.person_id)||0)+1);
    const personName=id=>esc(team.get(id)?.name||'Persona archiviata');
    const status=r=>'<span class="holiday-badge status-'+r.status+'">'+stateName[r.status]+'</span>';
    const section=(title,body)=>'<section class="card holiday-card"><h2>'+title+'</h2>'+body+'</section>';
    const row=(body,buttons,attrs='')=>'<li class="holiday-row" '+attrs+'><div>'+body+'</div><div class="actions">'+buttons+'</div></li>';
    const list=rows=>'<ul class="holiday-list">'+rows.join('')+'</ul>';
    const managerRequests=data.requests.toSorted((a,b)=>(a.status==='pending'?0:1)-(b.status==='pending'?0:1)||a.day.localeCompare(b.day));
    const requests=manager?list(managerRequests.map((r,i)=>{
      const conflict=r.status==='pending'&&hasConflict(r.person_id,r.day);
      return row('<strong>'+personName(r.person_id)+' · '+esc(r.holiday)+'</strong><small>'+date(r.day)+' · '+(tally.get(r.person_id)||0)+(data.quota===null?' approvate':' / '+data.quota+' approvate')+'</small>'+(conflict?'<small class="holiday-feedback">Nel calendario c’è già un turno, ferie o un’assenza.</small>':''),
      status(r)+(r.status==='pending'?(conflict?action('calendar','Apri giorno'):r.day>=today()?action('approve','Approva','primary'):'')+action('decline','Rifiuta'):r.status==='approved'&&r.day>=today()?action('revoke','Revoca'):''),
      'data-holiday-request="'+i+'"');
    })):null;
    const holidays=list(data.holidays.map(h=>{
      const r=mine.get(h.day), past=h.day<today();
      return row('<strong>'+esc(h.name)+'</strong><small>'+date(h.day)+(h.custom?' · Festività della sede':'')+'</small>',
        manager?'':r&&r.status!=='withdrawn'?status(r)+(r.status==='pending'&&!past?action('withdraw','Ritira'):''):past?'<small>Passata</small>':action('request','Chiedi riposo','primary'),
        'data-holiday-day="'+esc(h.day)+'"');
    }));
    if(!manager)return lead+feedback+section('Calendario '+year,'<p class="example">'+(tally.size?[...tally.values()][0]:0)+' approvate'+(data.quota===null?' · Nessun limite':' su '+data.quota)+'</p>'+holidays);
    const settings=section('Regole della sede',
      '<form data-holiday-form="quota" class="holiday-form"><label>Massimo di riposi approvati a persona nel '+year+'<input name="quota" type="number" min="0" max="366" placeholder="Nessun limite" value="'+(data.quota??'')+'"></label><button>Salva limite</button></form><p class="example">Vuoto = senza limite. Le richieste in attesa non contano.</p>'+
      '<form data-holiday-form="custom" class="holiday-form"><label>Nome festività<input name="name" maxlength="80" required placeholder="Es. Santo patrono"></label><label>Data<input name="day" type="date" min="'+(year===Number(today().slice(0,4))?today():year+'-01-01')+'" max="'+year+'-12-31" required></label><button>Aggiungi festività</button></form>');
    const links=organization?.()?'':section('Accessi dei dipendenti',
      '<p class="example">Collega un account già creato e confermato a una persona in Squadra. Il dipendente vedrà solo le proprie richieste.</p>'+
      '<form data-holiday-form="link" class="holiday-form"><label>Dipendente<select name="person_id" required><option value="">Scegli…</option>'+[...team.values()].filter(p=>!data.linked.includes(p.id)&&(!p.end||p.end>=today())).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('')+'</select></label><label>Email dell’account<input type="email" name="email" required></label><button>Collega</button></form>'+
      list(data.linked.map(id=>row('<strong>'+personName(id)+'</strong>',action('unlink','Scollega'),'data-holiday-person="'+esc(id)+'"'))));
    return lead+feedback+section('Richieste '+year, data.requests.length?requests:'<p class="muted">Nessuna richiesta per questo anno.</p>')+
      '<div class="holiday-grid">'+settings+section('Festività '+year,holidays)+links+'</div>';
  }
  root.addEventListener('change',e=>{if(e.target.id!=='holiday-year')return;year=+e.target.value;data=null;load();});
  root.addEventListener('click',e=>{
    const button=e.target.closest('[data-holiday-action]');if(!button)return;
    const a=button.dataset.holidayAction;
    if(a==='load'){load();return;}
    if(!data||busy)return;
    const day=button.closest('[data-holiday-day]')?.dataset.holidayDay;
    if(day){change(a,{day},button);return;}
    const holder=button.closest('[data-holiday-request]');
    if(holder){
      const r=data.requests.toSorted((a,b)=>(a.status==='pending'?0:1)-(b.status==='pending'?0:1)||a.day.localeCompare(b.day))[+holder.dataset.holidayRequest];
      if(!r)return;
      if(a==='calendar'){preview(r.day,true);return;}
      if(a==='approve'&&hasConflict(r.person_id,r.day))return say('Sistema prima il calendario di quel giorno.');
      if(a==='approve'&&preview(r.day,false)&&!confirm('La copertura risulta sotto il minimo. Approvare comunque il riposo?'))return;
      if(a==='revoke'&&!confirm('Revocare questo riposo? Non verrà aggiunto un turno automaticamente.'))return;
      change(a,{day:r.day,person_id:r.person_id},button);return;
    }
    const pid=button.closest('[data-holiday-person]')?.dataset.holidayPerson;
    if(a==='unlink'&&pid&&confirm('Togliere l’accesso a questa persona? I riposi già approvati restano.'))change(a,{person_id:pid},button);
  });
  root.addEventListener('submit',e=>{
    const a=e.target.dataset.holidayForm;if(!a)return;
    e.preventDefault();
    const args=Object.fromEntries(new FormData(e.target));
    if(a==='quota')args.quota=args.quota===''?null:Number(args.quota);
    change(a,args,e.target.querySelector('button'));
  });
  return {open,reset,listSites,markup,isApproved};
}
