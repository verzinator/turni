const root=document.querySelector('#root'),modal=document.querySelector('#modal'),toast=document.querySelector('#toast'),key='turni-planner-v1';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=()=>dateKey(new Date()).slice(0,7);
const format=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const hm=m=>Math.floor(Math.abs(m)/60)+'h'+(Math.abs(m)%60?' '+Math.abs(m)%60+'m':'');
const nice=d=>new Intl.DateTimeFormat('it',{day:'numeric',month:'short'}).format(new Date(d+'T12:00:00'));
const defaultBase=Array.from({length:7},(_,i)=>[{a:540,b:1140,n:i>=5?3:2}]);
const demo=()=>({people:[['Persona A',40],['Persona B',36],['Persona C',32],['Persona D',30],['Persona E',24],['Persona F',20]].map(([name,hours],i)=>({id:'demo'+i,name,hours,rest:2,sat:0,sun:0,fixed:[],absent:[]})),base:defaultBase,exceptions:{},templates:[{name:'Mattina',t:'09:00-14:00'},{name:'Pomeriggio',t:'14:00-19:00'},{name:'Lungo',t:'09:00-17:00'},{name:'Spezzato',t:'09:00-13:00 + 14:00-18:00'},{name:'Chiusura',t:'11:00-19:00'}],plans:{}});
let state;try{state=JSON.parse(localStorage.getItem(key))||demo()}catch{state=demo()}
let month=stamp(),tab='plan',week=0,view='week',timer;
try{const v=JSON.parse(localStorage.getItem(key+'-vista'));if(v&&/^\d{4}-\d{2}$/.test(v.month)){month=v.month;week=Math.max(0,Number(v.week)||0);view=v.view==='month'?'month':'week'}}catch{}
function rememberView(){try{localStorage.setItem(key+'-vista',JSON.stringify({month,week,view}))}catch{}}

const req=d=>state.exceptions[d]??state.base[dow(d)]??[];
let archive=null, holidays=null, publication=null, organization=null, transfers=null, rolePreview=null, consuntivi=null, reviews=null, tour=null;
const approved=(id,d)=>holidays?.isApproved(id,d);
function save(){if(archive)return archive.save();try{localStorage.setItem(key,JSON.stringify(state));return true}catch{say('Impossibile salvare in questo browser.');return false}}
function say(s){clearTimeout(timer);toast.textContent=s;timer=setTimeout(()=>toast.textContent='',3600)}
const num=(name,v,min,max)=>`<input name="${name}" type="number" step="${name==='hours'?'.25':'1'}" min="${min}" max="${max}" value="${v}" required>`;
const dateList=()=>days(month),plan=()=>state.plans[month]??{};
const dayPlans=(d)=>state.plans[d.slice(0,7)]?.[d]||{};
const safeDayPlans=(d)=>Object.fromEntries(Object.entries(dayPlans(d)).filter(([id])=>!approved(id,d)));
const meaningful=c=>!!(c?.t||c?.leave||c?.absence||c?.locked);
function rosterFor(dates){
  const first=dates[0], saved=new Set(dates.flatMap(d=>Object.entries(state.plans[d.slice(0,7)]?.[d]||{}).filter(([,c])=>meaningful(c)).map(([id])=>id)));
  const list=state.people.filter(p=>inTeam(p,first)||saved.has(p.id));
  const known=new Set(state.people.map(p=>p.id));
  for(const id of [...saved].filter(id=>!known.has(id)).sort()){
    const guest=dates.map(d=>dayPlans(d)[id]?.guest).find(Boolean);
    list.push({id,name:guest||'Persona archiviata · '+id.slice(-6),fixed:[],absent:[],historical:true,guest:Boolean(guest)});
  }
  return list;
}
const isDate=d=>/^20[2-9][0-9]-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
function title(a,b,c=''){return `<div class="lead"><div><div class="kicker">Planner di squadra</div><h1>${a}</h1><p class="muted">${b}</p></div><div class="actions">${c}</div></div>`}
function humanMonth(){return new Intl.DateTimeFormat('it',{month:'long',year:'numeric'}).format(new Date(month+'-01T12:00:00')).replace(/^./,z=>z.toUpperCase())}
function issue(i){switch(i.type){case 'coverage':return `${nice(i.d)} · ${format(i.a)}–${format(i.b)}: mancano ${i.missing} presenze contemporanee.`;case 'absence':return `${i.p.name} · ${nice(i.d)}: ${inTeam(i.p,i.d)?'turno in un giorno indisponibile':'turno dopo l’ultimo giorno in squadra'}.`;case 'week':return `${i.p.name} · settimana del ${nice(i.d)}: ${i.delta?(i.delta>0?'+':'−')+hm(i.delta)+' rispetto all’obiettivo':''}${i.delta&&i.miss?', ':''}${i.miss?'mancano '+i.miss+' riposi':''}.`;case 'weekend':return `${i.p.name} · nel mese mancano ${i.sat} sabati e ${i.sun} domeniche liberi.`}}
const monthName=(y,i)=>new Intl.DateTimeFormat('it',{month:'long'}).format(new Date(y,i,1)).replace(/^./,z=>z.toUpperCase());
function focusMonth(){root.querySelector('[data-action="choose-month"]').focus()}
function pickMonth(m,focus=true){month=m;week=0;rememberView();render();reviews?.refresh();if(focus)focusMonth()}
function stepMonth(n){const [y,m]=month.split('-').map(Number),d=new Date(y,m+n-1,1),k=dateKey(d).slice(0,7);if(k<'2020-01'||k>'2099-12')return;pickMonth(k)}
function chooseMonth(){let year=Number(month.slice(0,4));const paint=(focus)=>{const modalMonths=Array.from({length:12},(_,i)=>{const key=year+'-'+String(i+1).padStart(2,'0');return `<button type="button" data-choice="${key}" aria-pressed="${key===month}">${monthName(year,i)}</button>`}).join('');modal.innerHTML=`<h2>Scegli il mese</h2><div class="year-nav"><button type="button" data-year="-1" aria-label="Anno precedente" ${year<=2020?'disabled':''}>‹</button><strong aria-live="polite">${year}</strong><button type="button" data-year="1" aria-label="Anno successivo" ${year>=2099?'disabled':''}>›</button></div><div class="months">${modalMonths}</div><div class="actions"><button type="button" id="this-month">Questo mese</button><button type="button" data-close>Annulla</button></div>`;modal.querySelectorAll('[data-year]').forEach(b=>b.onclick=()=>{year+=Number(b.dataset.year);paint(b.dataset.year)});modal.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{modal.close();pickMonth(b.dataset.choice)});modal.querySelector('#this-month').onclick=()=>{modal.close();pickMonth(stamp())};modal.querySelector('[data-close]').onclick=()=>{modal.close();focusMonth()};if(focus){const target=modal.querySelector('[data-year="'+focus+'"]');(target.disabled?modal.querySelector('[data-year]:not(:disabled)'):target).focus()}};paint();modal.showModal();(modal.querySelector('[aria-pressed=true]')||modal.querySelector('[data-choice]')).focus()}
const criticalIssue=i=>i.type==='coverage'||i.type==='absence';
const lockedMark='<svg class="cell-lock" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
function calendarAlerts(items,label){
 if(!items.length)return '';
 const critical=items.some(criticalIssue),n=items.length;
 const description=critical?(n>1?n+' problemi':items[0].type==='coverage'?'Scoperto':inTeam(items[0].p,items[0].d)?'Turno su assenza':'Turno fuori squadra'):(n===1?'1 avviso':n+' avvisi');
 return `<details class="day-alert ${critical?'day-alert-critical':''}"><summary aria-label="${esc(label+': '+description)}"><span aria-hidden="true">!</span> ${description}</summary><ul>${items.map(i=>'<li>'+esc(issue(i))+'</li>').join('')}</ul></details>`;
}
function minuteLabel(m){return Math.floor(m/60)+' h'+(m%60?' '+String(m%60).padStart(2,'0')+' min':'')}
function monthReport(dates){
  const people=rosterFor(dates).filter(p=>!p.guest);
  if(!people.length)return '';
  const row=people.map(x=>{const t=turniTotals(x.id,dates,state.plans);return `<tr><th scope="row">${esc(x.name)}</th><td>${minuteLabel(t.worked)}</td><td>${minuteLabel(t.extra)}</td><td>${minuteLabel(t.leave)}</td></tr>`;}).join('');
  return `<section class="card month-report" aria-label="Riepilogo mensile"><h2>Riepilogo mensile</h2><p class="muted">Dai turni inseriti. Lo straordinario confermato è già compreso nelle ore lavorate; le ferie sono conteggiate a parte.</p><div class="tablewrap"><table><thead><tr><th>Persona</th><th>Ore lavorate</th><th>Di cui straordinario</th><th>Ferie</th></tr></thead><tbody>${row}</tbody></table></div></section>`;
}
function weekHours(active,x){
  if(x.guest)return '<td><small>In trasferta</small></td>';
  const all=Array.from({length:7},(_,i)=>shiftDate(active,i));
  const complete=all.every(d=>d.slice(0,7)===month||Object.hasOwn(state.plans,d.slice(0,7)));
  const total=turniTotals(x.id,all,state.plans), target=!x.historical&&all.some(d=>inTeam(x,d))?hoursOn(x,shiftDate(active,3)):null;
  return `<td><strong>${minuteLabel(total.worked)}</strong>${target===null?'':' / '+target+' h'} ${!complete?'<span class="week-partial" title="Manca il mese adiacente nell’archivio">Parziale</span>':''}${total.leave?`<small class="cell-duration">${minuteLabel(total.leave)} ferie</small>`:''}</td>`;
}
const overtimeMark='<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="8" r="5.25"/><path d="M7 5v3l2 1m3-6h3m-1.5-1.5v3"/></svg>';
function projectedOvertime(p,day){
  if(p.historical)return {};
  const start=weekKey(day), all=Array.from({length:7},(_,i)=>shiftDate(start,i));
  const records=all.map(d=>({d,c:state.plans[d.slice(0,7)]?.[d]?.[p.id]}));
  const sum=turniTotals(p.id,all,state.plans);
  // Use the month containing most days of this week, even when viewing the other month.
  const reference=all[3];
  let left=Math.max(0,sum.worked-Math.round(60*hoursOn(p,reference))-sum.extra);
  if(!left)return {};
  const out={};
  for(const {d,c} of records.filter(({c})=>c?.t&&c.addedAt&&!c.overtime).sort((a,b)=>b.c.addedAt-a.c.addedAt||a.d.localeCompare(b.d))){
    if(!left)break;
    const min=Math.min(left,turniWorked(c));out[d]=min;left-=min;
  }
  return out;
}
function addedWork(previous,t){
  if(!t)return {};
  const since=previous?.addedAt||(!previous?.t?Date.now():0);
  return since?{addedAt:since}:{};
}
const approvedRestLabel='<span class="approved-rest-label"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4"/></svg><span>Riposo approvato</span></span>';
function turniCellText(c,x,d,hasDay,estimate){
  if(approved(x.id,d))return approvedRestLabel;
  const bill=turniBreakdown(c);
  const label=c?.t||(c?.leave?'Ferie':!inTeam(x,d)||x.historical&&!meaningful(c)?'—':c?.absence||unavailable(x,d)?'Assente':hasDay?'Riposo':'—');
  const duration=bill.worked||bill.leave;
  const extra=bill.extra||estimate||0;
  const badge=extra?`<span class="extra-mark ${bill.extra?'extra-confirmed':'extra-estimate'}" title="${bill.extra?'Straordinario confermato':'Ore sopra l’obiettivo settimanale, da confermare'}">${overtimeMark}${minuteLabel(extra)} ${bill.extra?'straord.':'extra da confermare'}</span>`:'';
  return esc(label)+(c?.away?`<small class="cell-duration transfer-label">↗ ${esc(c.away)}</small>`:c?.guest?`<small class="cell-duration transfer-label">↘ Da ${esc(c.fromSite)}</small>`:'')+(duration?`<small class="cell-duration">${minuteLabel(duration)}</small>`:'')+badge;
}
function dayTimeline(d,cells) {
  const {rows,start,end,ticks,slices}=turniTimeline(cells,rosterFor([d]),req(d));
  if(!rows.length)return '<p class="muted">Aggiungi le persone alla squadra per vedere le fasce.</p>';
  const loc=m=>(m-start)*100/(end-start);
  const grid=ticks.map(t=>`<line x1="${loc(t)}" y1="0" x2="${loc(t)}" y2="24" class="timeline-line"/>`).join('');
  const gaps=slices.filter(s=>s.present<s.n).map(s=>`<rect x="${loc(s.a)}" y="0" width="${loc(s.b)-loc(s.a)}" height="24" class="timeline-short"/>`).join('');
  const draw=row=>{
    const times=row.ranges.map(([a,b])=>`${format(a)}–${format(b)}`).join(', ');
    const rest=row.cell?.away?'In altra sede: '+row.cell.away:approved(row.p.id,d)?'Riposo approvato':row.cell?.leave?'Ferie':unavailable(row.p,d)?'Assente':'Nessun turno';
    const bars=row.ranges.map(([a,b])=>`<rect x="${loc(a)}" y="5" width="${loc(b)-loc(a)}" height="14" rx=".8" class="timeline-bar"/>`).join('');
    return `<div class="timeline-row"><button type="button" class="timeline-name" data-action="day-cell" data-date="${d}" data-id="${row.p.id}" ${row.p.historical?'disabled':''} aria-label="${esc('Modifica turno di '+row.p.name)}">${esc(row.p.name)}${!times?`<small>${esc(rest)}</small>`:''}</button><svg class="timeline-track" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label="${esc(times||rest)}"><title>${esc(times||rest)}</title>${gaps}${grid}${bars}</svg></div>`;
  };
  return `<section class="day-timeline" aria-label="Fasce orarie"><div class="timeline-row timeline-head"><span>Fasce orarie</span><div class="timeline-time">${ticks.map((t,i)=>`<span data-tick="${i}">${format(t)}</span>`).join('')}</div></div>${rows.map(draw).join('')}<p class="example timeline-key"><span class="timeline-dot"></span> Al lavoro ${gaps?'<span class="timeline-dot shortage"></span> Sotto il minimo':''}</p></section>`;
}
function printCalendar(){
  const all=dateList(), planByDay=plan(), people=rosterFor(all), site=archive?.siteName();
  const weeks=[...new Set(all.map(weekKey))].map(k=>({key:k,days:all.filter(d=>weekKey(d)===k)}));
  const chunk=(list,size)=>Array.from({length:Math.ceil(list.length/size)},(_,i)=>list.slice(i*size,(i+1)*size));
  const groups=people.length?chunk(people,6):[[]], parts=chunk(weeks,2);
  const scope=group=>`<colgroup><col class="print-date-col">${group.map(()=>'<col>').join('')}</colgroup>`;
  const header=group=>`<thead><tr><th scope="col">Giorno</th>${group.map(x=>`<th scope="col">${esc(x.name)}</th>`).join('')}</tr></thead>`;
  const dayCell=(d,p)=>{
    if(approved(p.id,d))return `<td class="print-approved-rest">${approvedRestLabel}</td>`;
    const c=planByDay[d]?.[p.id], {worked,extra,leave}=turniBreakdown(c);
    if(worked){
      const times=ranges(c.t).map(([a,b])=>`<span>${format(a)}–${format(b)}</span>`).join('<span class="print-separator" aria-hidden="true"> / </span>');
      return `<td><strong class="print-times">${times}</strong><small>${minuteLabel(worked)}${c.away?' · ↗ '+esc(c.away):c.guest?' · ↘ Da '+esc(c.fromSite):''}${extra?` · <b class="print-overtime">${minuteLabel(extra)} straord.</b>`:''}</small></td>`;
    }
    const label=leave?'Ferie':!inTeam(p,d)||p.historical&&!meaningful(c)?'—':c?.absence||unavailable(p,d)?'Assenza':planByDay[d]?'Riposo':'—';
    return `<td><span class="print-status ${leave?'print-leave':''}">${label}</span>${leave?`<small>${minuteLabel(leave)}</small>`:''}</td>`;
  };
  const wk=(w,g)=>`<tbody class="print-week">${w.days.map(d=>`<tr class="${dow(d)>=5?'print-weekend':''}"><th scope="row"><span>${WEEK[dow(d)].slice(0,3)}</span> <b>${nice(d)}</b></th>${g.map(p=>dayCell(d,p)).join('')}</tr>`).join('')}
  <tr class="print-total"><th scope="row">Tot. settimana</th>${g.map(p=>weekHours(w.key,p)).join('')}</tr></tbody>`;
  const summary=group=>{const g=group.filter(p=>!p.guest);return g.length?`<section class="print-report"><h2>Riepilogo mensile</h2><table><thead><tr><th scope="col">Persona</th><th scope="col">Ore nei turni</th><th scope="col">Di cui straordinario</th><th scope="col">Ferie</th></tr></thead><tbody>${g.map(p=>{const t=turniTotals(p.id,all,state.plans);return `<tr><th scope="row">${esc(p.name)}</th><td><strong>${minuteLabel(t.worked)}</strong></td><td>${minuteLabel(t.extra)}</td><td>${minuteLabel(t.leave)}</td></tr>`}).join('')}</tbody></table></section>`:'';};
  return groups.flatMap((g,gi)=>parts.map((w,wi)=>{
    const first=w[0].days[0],last=w.at(-1).days.at(-1),page=gi*parts.length+wi+1,lastPage=wi===parts.length-1;
    return `<article class="print-sheet ${g.length===6?'print-dense':''}">
      <div class="print-top"><div><p class="print-eyebrow">PIANIFICAZIONE TURNI${site?' · '+esc(site):''}</p><h1>${humanMonth()}</h1></div><div class="print-meta"><strong>${nice(first)} – ${nice(last)}</strong><small>Pagina ${page} di ${parts.length*groups.length}${groups.length>1?` · Gruppo ${gi+1} di ${groups.length}`:''}</small></div></div>
      <table class="print-roster">${scope(g)}${header(g)}${w.map(x=>wk(x,g)).join('')}</table>
      ${lastPage?summary(g):''}
      ${lastPage?`<p class="print-note">${g.length?'Lo straordinario è compreso nelle ore dei turni; le ferie sono a parte. I totali settimanali includono i giorni del mese vicino se disponibili.':'Nessuna persona da stampare.'}</p>`:''}
    </article>`;
  })).join('');
}
const printRoot=document.querySelector('#print-root');
let titleBeforePrint=null;
function preparePrint(){
  if(!archive?.active()||rolePreview?.active()||!['plan','consuntivo'].includes(tab))return false;
  const paper=tab==='consuntivo'?consuntivi?.printable():rosterFor(dateList()).length?printCalendar():null;if(!paper)return false;
  printRoot.innerHTML=paper;
  if(titleBeforePrint===null)titleBeforePrint=document.title;
  document.title='Turni - '+humanMonth()+(archive.siteName()?' - '+archive.siteName():'');
  document.body.classList.add('print-ready');
  return true;
}
function finishPrint(){
  if(titleBeforePrint!==null)document.title=titleBeforePrint;
  titleBeforePrint=null;
  document.body.classList.remove('print-ready');
  printRoot.replaceChildren();
}
window.addEventListener('beforeprint',preparePrint);
window.addEventListener('afterprint',finishPrint);
function printMonth(){
  if(!preparePrint())return;
  try {window.print()}catch(err){finishPrint();say('Non sono riuscito ad aprire la stampa.')}
}
// The setup checklist is based on the actual site, roster and usable templates.
// Confirming the suggested coverage is only a local onboarding preference, never a schedule edit.
const reviewedCoverage=new Set();
function setupInfo(){
  const staff=state.people.filter(p=>inTeam(p,month===stamp()?dateKey(new Date()):month+'-01')).length;
  const usable=state.templates.some(t=>{try{return ranges(t.t).length>0}catch{return false}});
  const hasHistory=Object.values(state.plans).some(p=>p&&Object.keys(p).length);
  let acknowledged=reviewedCoverage.has(archive?.siteId());
  try{acknowledged=acknowledged||localStorage.getItem('turni-coverage-reviewed-v1-'+archive?.siteId())==='1'}catch{}
  const reviewed=acknowledged||hasHistory;
  return {staff,usable,reviewed,hasHistory,ready:staff>0&&usable,show:!hasHistory||!staff||!usable};
}
function checklist(info,hasPlan){
  if(!archive?.active()||!info.show)return '';
  const count=1+Number(info.staff>0)+Number(info.reviewed&&info.usable);
  const items=[
    {title:'Sede configurata',detail:archive.siteName(),ok:true,tab:organization?.isAdmin()?'organization':null},
    {title:'Aggiungi il personale',detail:info.staff?info.staff+' persone attive nel mese':'Nome, ore contrattuali e riposi',ok:info.staff>0,tab:'team'},
    {title:'Verifica la copertura',detail:info.reviewed&&info.usable?'Orari e turni utilizzabili verificati':'Controlla orari, minimo persone e fasce',ok:info.reviewed&&info.usable,tab:'rules'}
  ];
  const pending=!info.staff?'team':!info.usable||!info.reviewed?'rules':null;
  return '<section class="setup-card" aria-label="Prima configurazione"><div class="setup-heading"><div><div class="setup-eyebrow">Primi passi</div><h2>Prepara la tua sede</h2><p class="muted">Tre semplici passaggi prima di creare gli orari.</p></div><div class="setup-progress"><strong>'+count+'/3</strong><span>completati</span></div></div><div class="setup-progress-track"><span style="width:'+(count/3*100)+'%"></span></div><div class="setup-steps">'+items.map((item,i)=>'<div class="setup-step"><span class="setup-marker '+(item.ok?'done':'')+'" aria-label="'+(item.ok?'Completato':'Da completare')+'">'+(item.ok?'✓':i+1)+'</span><div class="setup-step-text"><strong>'+esc(item.title)+'</strong><span>'+esc(item.detail)+'</span></div>'+(item.tab?'<button type="button" class="'+(!hasPlan&&info.staff&&pending===item.tab?'primary':'')+'" data-tab="'+item.tab+'">'+(pending===item.tab?'Continua':item.ok?'Rivedi':'Apri')+'</button>':'')+'</div>').join('')+'</div>'+(pending?'':'<p class="setup-ready">Tutto pronto. Puoi generare il mese.</p>')+'</section>';
}
function monthNavigation(){return `<div class="month-nav" role="group" aria-label="Mese del calendario"><button data-action="month-prev" aria-label="Mese precedente" ${month==='2020-01'?'disabled':''}>‹</button><button data-action="choose-month" aria-haspopup="dialog">${humanMonth()}</button><button data-action="month-next" aria-label="Mese successivo" ${month==='2099-12'?'disabled':''}>›</button></div>`}
function emptyCalendar(info){return title('Calendario','Organizza gli orari della tua sede.',transfers?.pending()?'<button type="button" data-open-transfers>Cambi sede ('+transfers.pending()+')</button>':'')+`<section class="card empty-calendar" aria-label="Calendario vuoto"><div class="empty-calendar-toolbar">${monthNavigation()}</div><div class="empty-calendar-content"><span class="empty-calendar-icon" aria-hidden="true"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/></svg></span><h2>Per vedere il calendario, aggiungi una persona sul personale</h2><button class="primary" data-tab="team">Vai al personale</button></div></section>`+checklist(info,false)}
function calendar(){const all=dateList(),p=Object.fromEntries(Object.keys(plan()).map(d=>[d,safeDayPlans(d)])),people=rosterFor(all).filter(x=>!x.end||month<stamp()||x.end>=dateKey(new Date())||all.some(d=>meaningful(plan()[d]?.[x.id]))),ws=[...new Set(all.map(weekKey))];let active=ws[Math.min(week,ws.length-1)], flags=Object.keys(p).length||all.some(d=>people.some(x=>approved(x.id,d)))?evaluate(all,people,p,req).issues:[];const info=setupInfo(), hasPlan=Object.keys(plan()).length>0;if(!people.length)return emptyCalendar(info);const full=view==='month';const ds=full?all:all.filter(d=>weekKey(d)===active);const groupDays=all.filter(d=>weekKey(d)===active);const estimates=Object.fromEntries(people.map(x=>[x.id,Object.assign({},...ws.map(k=>projectedOvertime(x,k)))]));const amount=ds.reduce((t,d)=>t+people.reduce((s,x)=>s+(x.guest?0:hrs(ranges(p[d]?.[x.id]?.t||''))),0),0);
return title('Calendario','Genera una bozza per il mese, poi correggi i turni sulla griglia.',`<button data-action="generate" class="${!hasPlan&&info.ready&&(!info.show||info.reviewed)?'primary':''}" ${!info.ready?'disabled title="Aggiungi personale e turni utilizzabili"':''}>${hasPlan?'Rigenera il mese':'Genera il mese'}</button>${transfers?.available()?'<button type="button" data-open-transfers>Cambi sede'+(transfers.pending()?' ('+transfers.pending()+')':'')+'</button>':''}`)+
checklist(info,hasPlan)+(hasPlan||!info.show||info.ready&&info.reviewed?reviews?.toolbar()||'':'')+
`<div class="summary"><div class="stat"><strong>${people.length}</strong>Persone</div><div class="stat"><strong>${hm(amount)}</strong>Ore ${full?'nel mese':'nella settimana'}</div><div class="stat"><strong>${flags.length||Object.keys(p).length?flags.length:'—'}</strong>Avvisi nel mese${flags.some(criticalIssue)?'<small class="stat-critical">'+flags.filter(criticalIssue).length+' da sistemare</small>':''}</div></div>`+
`<div class="card"><div class="inside actions cal-toolbar"><div class="cal-controls">${monthNavigation()}<div class="switcher" role="group" aria-label="Vista del calendario"><button data-action="view-week" aria-pressed="${view==='week'}">Settimana</button><button data-action="view-month" aria-pressed="${view==='month'}">Mese</button></div></div>${full?'':`<div class="actions"><button aria-label="Settimana precedente" data-action="prev" ${week===0?'disabled':''}>‹</button><strong>${nice(groupDays[0])} – ${nice(groupDays.at(-1))}</strong><button aria-label="Settimana successiva" data-action="next" ${week>=ws.length-1?'disabled':''}>›</button></div>`}<button data-action="print">Stampa / PDF del mese</button></div><div class="tablewrap"><table><thead><tr><th>Giorno</th>${people.map(x=>'<th>'+esc(x.name)+'</th>').join('')}</tr></thead><tbody>${ds.map((d,i)=>`<tr class="${dow(d)>=5?'weekend ':''}${flags.some(i=>i.d===d&&criticalIssue(i))?'has-critical':''}"><td><button class="daylink" data-action="repair" data-date="${d}" aria-label="Copertura del ${nice(d)}"><strong>${WEEK[dow(d)].slice(0,3)}</strong> ${nice(d)}</button>${calendarAlerts(flags.filter(x=>x.d===d&&(x.type==='coverage'||x.type==='absence')),nice(d))}</td>${people.map(x=>{const c=p[d]?.[x.id],t=c?.t,extra=estimates[x.id]?.[d]||0,isApproved=approved(x.id,d);return `<td><button class="cell ${isApproved?'approved-rest':t?'':c?.leave?'leave-cell':'off'} ${c?.locked?'locked':''}" data-action="cell" data-id="${x.id}" data-date="${d}" ${isApproved?'disabled':x.historical||!inTeam(x,d)&&!meaningful(c)?'disabled':''} aria-label="${esc(x.name+', '+nice(d)+': '+(isApproved?'Riposo approvato':t||(c?.leave?'Ferie':'nessun turno'))+(c?.overtime?', '+minuteLabel(c.overtime)+' di straordinario confermato':extra?', '+minuteLabel(extra)+' extra da confermare':'')+(c?.locked?', bloccato':''))}">${turniCellText(c,x,d,!!p[d],extra)}${c?.locked?lockedMark:''}</button></td>`}).join('')}</tr>${i===ds.length-1||weekKey(ds[i+1])!==weekKey(d)?`<tr class="weekTotal"><td>Totale sett.${calendarAlerts(flags.filter(x=>x.type==='week'&&x.d===weekKey(d)),'Settimana del '+nice(weekKey(d)))}</td>${people.map(x=>weekHours(weekKey(d),x)).join('')}</tr>`:''}`).join('')}</tbody></table></div><p class="example" style="margin-top:10px">Tocca un turno per modificarlo. Tocca la data per vedere le fasce orarie e sistemare la copertura. ${archive?'Il mese si salva nell’archivio della sede.':'Il mese si salva da solo su questo browser.'}</p>${(full||week===ws.length-1)?calendarAlerts(flags.filter(x=>x.type==='weekend'),'Riposi nel mese'):''}</div>`+(full?monthReport(all):'')}
function otherSites(){return transfers?.sites()||[]}
function eligibleSites(p){return otherSites().filter(x=>!Array.isArray(p.workSites)||p.workSites.includes(x.id))}
function staffSites(p,d){const primary=archive?.siteName()||'Sede principale';return `<div class="staff-sites"><div class="staff-sites-heading"><strong>Sedi di lavoro</strong>${inTeam(p,d)?`<button type="button" class="staff-sites-edit" data-action="person-sites" data-id="${esc(p.id)}" aria-label="Modifica sedi di ${esc(p.name)}">Modifica</button>`:''}</div><div class="staff-site-list"><span class="staff-site main-site">${esc(primary)} <small>Principale</small></span>${eligibleSites(p).map(x=>`<span class="staff-site">${esc(x.name)}</span>`).join('')}</div></div>`}
function team(){
  const d=dateKey(new Date()), people=[...state.people].sort((a,b)=>a.name.localeCompare(b.name,'it'));
  const active=people.filter(p=>inTeam(p,d)), former=people.filter(p=>!inTeam(p,d));
  const card=p=>{
    const access=organization?.personAccess(p);
    const status=access==='active'?'Accesso attivo':access==='pending'?'Invito in attesa':'Non invitato';
    return `<article class="card staff-card"><div class="staff-main"><div class="staff-identity"><div><h2>${esc(p.name)}</h2>
      <p class="muted">${p.email?esc(p.email)+' · ':''}${hoursOn(p,month+'-01')} ore/settimana</p>
      ${p.end?`<p class="example">Ultimo giorno: ${esc(nice(p.end))} ${esc(p.end.slice(0,4))}</p>`:''}</div>
      ${organization?.available()?`<span class="staff-status" data-status="${esc(access)}">${status}</span>`:''}</div>
      <div class="actions"><button type="button" data-action="person" data-id="${esc(p.id)}">Apri scheda</button>
      ${organization?.available()&&inTeam(p,d)&&access!=='active'?`<button type="button" data-action="staff-invite" data-id="${esc(p.id)}">${access==='pending'?'Nuovo link':'Invita'}</button>`:''}
      ${inTeam(p,d)?`<button type="button" class="staff-remove" data-action="archive-person" data-id="${esc(p.id)}">Rimuovi</button>`:''}${p.end?`<button type="button" data-action="restore-person" data-id="${esc(p.id)}">${inTeam(p,d)?'Annulla rimozione':'Ripristina'}</button>`:''}</div></div>${staffSites(p,d)}</article>`;
  };
  return title('Personale',esc(archive?.siteName()||'Schede della squadra'),'<button class="primary" data-action="person">Aggiungi persona</button>')+
    (active.length?`<div class="staff-grid">${active.map(card).join('')}</div>`:'<div class="card"><p>Nessuna persona attiva. Aggiungi un profilo per iniziare a pianificare.</p></div>')+
    (former.length?`<details class="staff-archive"><summary>Storico del personale (${former.length})</summary><div class="staff-grid">${former.map(card).join('')}</div></details>`:'');
}
function rules(){const info=setupInfo();return title('Copertura','Imposta una settimana tipo e cambia solo i giorni che fanno eccezione.',info.show&&info.staff&&info.usable&&!info.reviewed?'<button class="primary" data-action="review-coverage">Conferma copertura</button>':'')+
`<div class="card"><h2>Quante persone servono?</h2><p class="muted">Imposta gli orari e il numero di persone per giorno. Se il numero cambia durante la giornata, puoi aggiungere un’altra fascia.</p><div class="coverdays">${WEEK.map((x,i)=>`<button data-action="simple-coverage" data-id="${i}"><strong>${x}</strong><span>${coverageLabel(state.base[i])}</span><span class="coveredit">Modifica</span></button>`).join('')}</div></div>
<div class="card"><h2>Eccezioni</h2><form id="new-exception" class="actions"><label>Data <input name="date" type="date" value="${month}-01" required></label><button>Imposta giorno</button></form><div class="actions" style="margin-top:10px">${Object.keys(state.exceptions).sort().map(d=>`<button data-action="simple-coverage" data-date="${d}">${nice(d)} ${d.slice(0,4)}</button>`).join('')}</div></div>
<div class="card"><div class="inside"><h2>Turni utilizzabili</h2><button data-action="template">Aggiungi un turno</button></div><p class="muted">Il generatore sceglie tra questi orari. Puoi usare orari diversi quando correggi una cella a mano.</p>${state.templates.map((t,i)=>`<div class="inside"><span><strong>${esc(t.name)}</strong> · ${esc(t.t)} · ${hm(hrs(ranges(t.t)))}</span><button data-action="template" data-id="${i}">Modifica</button></div>`).join('')}</div>`}
const navMore=document.querySelector('[data-nav-more]'), mainNav=document.querySelector('#main-nav');
const closeMore=()=>navMore.setAttribute('aria-expanded','false');
navMore.addEventListener('click',()=>navMore.setAttribute('aria-expanded',String(navMore.getAttribute('aria-expanded')!=='true')));
mainNav.addEventListener('click',e=>{const b=e.target.closest('button[data-tab]');if(!b)return;const fromMenu=!!b.closest('#nav-more-panel');closeMore();if(fromMenu&&matchMedia('(max-width:700px)').matches)navMore.focus({preventScroll:true});});
document.addEventListener('click',e=>{if(!e.target.closest('.nav-more-area'))closeMore();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&navMore.getAttribute('aria-expanded')==='true'){closeMore();navMore.focus();}});
function render(){document.querySelectorAll('nav button[data-tab]').forEach(b=>b.dataset.tab===tab?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));const inMore=mainNav.querySelector('#nav-more-panel [aria-current=page]');navMore.classList.toggle('nav-current',!!inMore);navMore.setAttribute('aria-label',inMore?'Altro, sezione attuale: '+inMore.textContent:'Altro');root.innerHTML=tab==='reviews'?reviews?.markup():tab==='organization'?organization?.markup():tab==='holidays'?holidays.markup():archive?.employee()?publication.markup():tab==='plan'?calendar():tab==='consuntivo'?consuntivi?.markup():tab==='team'?team():rules()}
function openDialog(body,fn,submit='Salva'){modal.innerHTML='<form>'+body+'<div class="actions"><button class="primary">'+submit+'</button><button type="button" data-close>Annulla</button></div><p id="err" role="alert"></p></form>';modal.querySelector('[data-close]').onclick=()=>modal.close();modal.querySelector('form').onsubmit=e=>{e.preventDefault();try{if(fn(new FormData(e.target))===false)return;save();modal.close();render()}catch(x){modal.querySelector('#err').textContent=x.message}};modal.showModal()}
function shiftEditor(value){return `<div class="time-editor" data-time-editor><div data-time-rows></div><button class="quiet-action" type="button" data-add-part>+ Aggiungi seconda fascia</button></div>`}
function setupShiftEditor(value){const box=modal.querySelector('[data-time-editor]'),rows=box.querySelector('[data-time-rows]'),add=box.querySelector('[data-add-part]');function row(part=[],i=0){const end=part[1]===1440?'00:00':part[1]==null?'':format(part[1]);return `<div class="time-part"><label>Dalle <input aria-label="Dalle, fascia ${i+1}" name="start" type="time" value="${part[0]==null?'':format(part[0])}"></label><label>Alle <input aria-label="Alle, fascia ${i+1}" name="end" type="time" value="${end}"></label>${i?'<button class="quiet-action remove-part" type="button" aria-label="Rimuovi fascia">×</button>':''}</div>`}
function refresh(){const n=rows.children.length;add.hidden=n>=2;add.textContent=n===1?'+ Aggiungi seconda fascia':'+ Aggiungi fascia'}
function set(v){const r=ranges(v||'');rows.innerHTML=(r.length?r:[[]]).map(row).join('');refresh()}
add.onclick=()=>{rows.insertAdjacentHTML('beforeend',row([],rows.children.length));refresh();rows.lastElementChild.querySelector('input').focus()};
rows.addEventListener('click',e=>{if(e.target.closest('.remove-part')){e.target.closest('.time-part').remove();refresh()}});set(value);return {set}}
function readShift(required=false){let result=[];for(const row of modal.querySelectorAll('.time-part')){const a=row.querySelector('[name=start]').value,b=row.querySelector('[name=end]');if(!a&&!b.value)continue;if(!a||!b.value)throw Error('Completa entrambi gli orari.');result.push(a+'-'+(b.value==='00:00'?'24:00':b.value))}const x=ranges(result.join(' + '));if(required&&!x.length)throw Error('Inserisci gli orari del turno.');return x.map(([a,b])=>format(a)+'-'+format(b)).join(' + ')}
function cell(id,d){
  const p=state.people.find(x=>x.id===id);
  if(!p)return;
  if(approved(id,d))return say('Il riposo è approvato. Gestiscilo in Festività.');
  const v=plan()[d]?.[id];if(v?.transfer)return transfers?.showList();if(!inTeam(p,d)&&!meaningful(v))return;
  const absent=(p.absent||[]).includes(d);
  const estimate=projectedOvertime(p,d)[d]||0;
  let sel=v?.leave?'leave':v?.t?'work':'rest';
  const switches=[['work','Turno'],['rest','Riposo'],['leave','Ferie']].map(([key,title])=>`<button type="button" data-mode="${key}" aria-pressed="${sel===key}" ${absent?'disabled':''}>${title}</button>`).join('');
  openDialog(`<h2>${esc(p.name)} · ${nice(d)}</h2><div class="switcher" role="group" aria-label="Tipo di giornata">${switches}</div><div id="work-fields" ${sel==='work'&&!absent?'':'hidden'}><label>Turno già pronto <select id="quick"><option value="">Scegli o imposta gli orari</option>${state.templates.map(t=>`<option value="${esc(t.t)}">${esc(t.name)}</option>`).join('')}</select></label>${shiftEditor()}<details class="hours-extra" ${v?.overtime||estimate?'open':''}><summary>Straordinario confermato</summary><label>Ore di straordinario <input name="overtime" type="number" step="any" min="0" max="24" value="${v?.overtime?Number((v.overtime/60).toFixed(4)):''}" placeholder="0"></label><p class="example">È già compreso nelle ore del turno.</p>${estimate?`<p class="example">${minuteLabel(estimate)} oltre l’obiettivo settimanale, da confermare.</p><button type="button" class="quiet-action" id="use-overtime-estimate">Usa ${minuteLabel(estimate)}</button>`:''}</details></div><div id="leave-fields" ${sel==='leave'&&!absent?'':'hidden'}><label>Ore di ferie <input name="leave" type="number" step="any" min="0" max="24" value="${v?.leave?Number((v.leave/60).toFixed(4)):''}"></label><p class="example">Non vengono sommate alle ore lavorate. Il giorno resta libero quando rigeneri il mese.</p></div>${absent?'<p class="example">Assenza già segnata.</p>':''}<label class="check" id="lock-option"><input type="checkbox" name="locked" ${v?.locked?'checked':''}>Mantieni questa scelta quando rigeneri</label><div class="actions">${absent?'<button type="button" id="restore-shift">Togli assenza</button>':inTeam(p,d)?'<button type="button" id="mark-absence">Segna assenza</button><button type="button" id="copy-turn">Copia turno</button>':''}${transfers?.canMove(v,d,p)?'<button type="button" id="transfer-turn">Cambia sede</button>':''}</div>`,f=>{
    if(absent)return;
    const t=sel==='work'?readShift(true):'';
    const fromHours=k=>Math.round(Number(f.get(k)||0)*60);
    const leave=sel==='leave'?fromHours('leave'):0, overtime=sel==='work'?fromHours('overtime'):0;
    if(t&&unavailable(p,d))throw Error('La persona è indisponibile. Modifica prima il riposo fisso o l’assenza.');
    if(leave&&!inTeam(p,d))throw Error('La persona è fuori squadra in questa data.');
    if(sel==='leave'&&(!Number.isInteger(leave)||leave<1||leave>1440))throw Error('Inserisci le ore di ferie del giorno.');
    if(!Number.isInteger(overtime)||overtime<0||overtime>turniWorked({t}))throw Error('Lo straordinario non può superare la durata del turno.');
    ((state.plans[month]??={})[d]??={})[id]={t,...addedWork(v,t),locked:!!leave||!!overtime||f.has('locked'),...(leave?{leave}:{}),...(overtime?{overtime}:{})};
  });
  const editor=setupShiftEditor(v?.t);
  const move=modal.querySelector('#transfer-turn');if(move)move.onclick=()=>transfers.move(p,d,v);
  const use=modal.querySelector('#use-overtime-estimate');if(use)use.onclick=()=>{const input=modal.querySelector('[name=overtime]');input.value=String(Number((estimate/60).toFixed(4)));input.focus()};
  const mode=k=>{sel=k;modal.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===k)));modal.querySelector('#work-fields').hidden=k!=='work'||absent;modal.querySelector('#leave-fields').hidden=k!=='leave'||absent;modal.querySelector('#lock-option').hidden=k==='leave'||absent;const copy=modal.querySelector('#copy-turn');if(copy)copy.hidden=k!=='work';const ot=modal.querySelector('[name=overtime]'),l=modal.querySelector('[name=leave]');ot.disabled=k!=='work'||absent;l.disabled=k!=='leave'||absent;};
  mode(sel);
  modal.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>mode(b.dataset.mode));
  modal.querySelector('#quick').onchange=e=>{if(e.target.value)editor.set(e.target.value)};
  const copy=modal.querySelector('#copy-turn');if(copy)copy.onclick=()=>{
    try {const t=readShift(true);modal.close();copyTurn(p,d,t)}
    catch(err){modal.querySelector('#err').textContent=err.message}
  };
  const mark=modal.querySelector('#mark-absence');if(mark)mark.onclick=()=>{if(v?.leave&&!confirm('Sostituire le ferie con un’assenza?'))return;if(v?.overtime&&!confirm('L’assenza sostituirà il turno e il suo straordinario. Continuare?'))return;markAbsence(p,d)};
  const restore=modal.querySelector('#restore-shift');if(restore)restore.onclick=()=>{p.absent=p.absent.filter(a=>a!==d);if(plan()[d]?.[p.id]?.absence)delete plan()[d][p.id];save();modal.close();render();say('Disponibilità ripristinata. Nessun turno aggiunto.')};
}

function copyTurn(p,source,t){
  const why=d=>{
    const c=plan()[d]?.[p.id];
    if(!inTeam(p,d))return ['Fuori squadra',true];
    if(approved(p.id,d))return ['Riposo approvato',true];
    if(c?.leave)return ['Ferie',true];
    if(c?.transfer||c?.absence||unavailable(p,d))return ['Assenza o riposo fisso',true];
    if(c?.locked||c?.overtime)return ['Scelta protetta',true];
    if(c?.t===t)return ['Già uguale',true];
    if(c?.t)return ['Sostituisce '+c.t,false];
    return ['',false];
  };
  const targets=dateList().filter(d=>d!==source),meta=targets.map(d=>[d,...why(d)]);
  openDialog(`<h2>Copia turno · ${esc(p.name)}</h2><p><strong>${esc(t)}</strong></p><p class="example">Scegli i giorni di questo mese. Si copiano solo gli orari, non lo straordinario. Il giorno di partenza non cambia.</p><fieldset class="copy-days"><legend>Giorni di destinazione</legend>${meta.map(([d,n,disabled])=>`<label class="copy-day"><input type="checkbox" name="copy-date" value="${d}" ${disabled?'disabled':''}><span>${WEEK[dow(d)]} ${nice(d)}${n?`<small>${esc(n)}</small>`:''}</span></label>`).join('')}</fieldset>`,f=>{
    const selected=[...new Set(f.getAll('copy-date'))];
    if(!selected.length)throw Error('Scegli almeno un giorno.');
    if(selected.some(d=>!targets.includes(d)||why(d)[1]))throw Error('Uno dei giorni non è più disponibile.');
    const replace=selected.filter(d=>plan()[d]?.[p.id]?.t).length;
    if(replace&&!confirm('Sostituire '+replace+(replace===1?' turno esistente?':' turni esistenti?')))return false;
    const dest=state.plans[month]??={};
    for(const d of selected){const row=dest[d]??={};row[p.id]={t,...addedWork(row[p.id],t),locked:true}}
  },'Copia nei giorni scelti');
  modal.querySelector('[data-close]').onclick=()=>{modal.close();cell(p.id,source)};
}
function coverageLabel(list){const a=slotsFor(list||[],[]).reduce((o,x)=>{const prev=o.at(-1);if(prev&&prev.b===x.a&&prev.n===x.n)prev.b=x.b;else o.push({...x});return o},[]);return a.length?a.map(x=>format(x.a)+'–'+format(x.b)+': '+x.n+(x.n===1?' persona':' persone')).join(' · '):'Chiuso'}
function simpleCoverage(i,d){const a=d?req(d):state.base[i]||[],n=new Set(a.map(x=>x.n)),seg=slotsFor(a,[]),isSimple=!seg.length||n.size===1&&seg.every((x,j)=>!j||seg[j-1].b===x.a);if(!isSimple){coverage(i,d);return}
openDialog(`<h2>${d?nice(d):WEEK[i]}</h2><label>Quante persone servono? <input name="n" type="number" min="0" max="30" value="${a[0]?.n??0}" required></label><div class="grid"><label>Dalle <input name="a" type="time" value="${seg.length?format(seg[0].a):'09:00'}"></label><label>Alle <input name="b" type="time" value="${seg.length?format(seg.at(-1).b):'19:00'}"></label></div><p class="example">Metti 0 se quel giorno è chiuso.</p><div class="actions"><button type="button" id="more-fasce">Il numero cambia durante il giorno</button>${d&&state.exceptions[d]?'<button type="button" id="use-base">Usa la settimana tipo</button>':''}</div>`,f=>{const n=Number(f.get('n')),a=minutes(f.get('a')),b=minutes(f.get('b'));if(n&&(!Number.isFinite(a)||!Number.isFinite(b)||a>=b))throw Error('Controlla orario di inizio e fine.');const next=n?[{a,b,n}]:[];if(d)state.exceptions[d]=next;else state.base[i]=next});
modal.querySelector('#more-fasce').onclick=()=>{modal.close();coverage(i,d)};const reset=modal.querySelector('#use-base');if(reset)reset.onclick=()=>{delete state.exceptions[d];save();modal.close();render()}}
function markAbsence(p,d){const prev=plan()[d]?.[p.id]?.t||'';p.absent=[...new Set([...(p.absent||[]),d])];((state.plans[month]??={})[d]??={})[p.id]={t:'',locked:true,absence:true,previous:prev};save();modal.close();render();repair(d,prev)}
function diagnose(d,cells,candidateTimes=[]){const rs=rosterFor([d]).map(p=>ranges(cells[p.id]?.away?'':cells[p.id]?.t||''));const seg=slotsFor(req(d),rs.flat().concat(candidateTimes));let score=0,missing=[];for(const x of seg){const lack=Math.max(0,x.n-rs.filter(r=>covers(r,x.a,x.b)).length);if(!lack)continue;score+=(x.b-x.a)*lack;const prev=missing.at(-1);if(prev&&prev.b===x.a&&prev.lack===lack)prev.b=x.b;else missing.push({a:x.a,b:x.b,lack});}return {score,missing}}
function propose(d,lost,cells){const base=diagnose(d,cells);if(!base.score)return [];const templates=[...new Set([lost,...Object.values(cells).filter(c=>c.absence).map(c=>c.previous||''),...state.templates.map(t=>t.t)].filter(Boolean))];const result={swap:[],extra:[]};for(const p of state.people){const old=cells[p.id]||{},work=old.t||'';if(old.locked||unavailable(p,d)||approved(p.id,d))continue;const dates=dateList().filter(x=>weekKey(x)===weekKey(d)),other=dates.filter(x=>x!==d),w=other.filter(x=>plan()[x]?.[p.id]?.t).length;
if(!work&&w>=7-p.rest)continue;
if(!work&&dow(d)>=5){const free=dateList().filter(x=>x!==d&&dow(x)===dow(d)&&!plan()[x]?.[p.id]?.t).length;if(free<(dow(d)===5?p.sat:p.sun))continue}
const baseMinutes=other.reduce((sum,x)=>sum+hrs(ranges(plan()[x]?.[p.id]?.t||'')),0);
for(const t of templates){if(t===work)continue;const g=diagnose(d,{...cells,[p.id]:{t}},ranges(work));if(g.score>=base.score)continue;const createsGap=g.missing.some(x=>{const pts=[x.a,...base.missing.flatMap(y=>[y.a,y.b]).filter(z=>z>x.a&&z<x.b)];return pts.some(z=>(base.missing.find(y=>y.a<=z&&z<y.b)?.lack||0)<x.lack)});if(createsGap)continue;result[work?'swap':'extra'].push({p,from:work,t,g,delta:baseMinutes+hrs(ranges(t))-hoursOn(p,d)*60});}}
const choose=a=>a.sort((x,y)=>x.g.score-y.g.score||Math.abs(x.delta)-Math.abs(y.delta))[0];return [choose(result.swap),choose(result.extra)].filter(Boolean)}
function repair(d,lost=''){const cells=safeDayPlans(d),g=diagnose(d,cells),opts=propose(d,lost,cells);const show=x=>x.map(y=>format(y.a)+'–'+format(y.b)+': '+y.lack+(y.lack===1?' persona in meno':' persone in meno')).join(' · ');
modal.innerHTML=`<h2>${nice(d)} · Copertura</h2>${g.score?`<div class="gap coverage-critical"><span class="coverage-critical-icon" aria-hidden="true">!</span><div><strong>Copertura insufficiente</strong><ul>${g.missing.map(x=>`<li><b>${format(x.a)}–${format(x.b)}</b><span>${x.lack===1?'Manca 1 persona':'Mancano '+x.lack+' persone'}</span></li>`).join('')}</ul></div></div>`:''}${dayTimeline(d,cells)}${!g.score?'<p class="ok">Nessuna fascia scoperta.</p>':''}${opts.map((x,i)=>`<div class="repair-option"><strong>${x.from?'Cambia il turno':'Chiama una persona libera'}</strong><div>${esc(x.p.name)}: ${x.from?esc(x.from)+' → ':''}${esc(x.t)}</div><p class="example">${x.g.score?'Resta: '+esc(show(x.g.missing)):'Copre il buco.'}${x.delta>0?' · '+hm(x.delta)+' sopra l’obiettivo settimanale.':''}</p><button class="primary" data-choice="${i}">Applica questa scelta</button></div>`).join('')}${g.score&&!opts.length?'<p>Non ho trovato un cambio singolo che migliori la copertura senza aprire altri buchi. Puoi cambiare manualmente le celle di questo giorno.</p>':''}<div class="actions"><button type="button" data-close>Torna al calendario</button></div>`;
modal.querySelector('[data-close]').onclick=()=>modal.close();modal.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{const x=opts[+b.dataset.choice];((state.plans[month]??={})[d]??={})[x.p.id]={t:x.t,...addedWork(cells[x.p.id],x.t),locked:true};save();modal.close();render();say('Modificato solo il '+nice(d)+'.');if(x.g.score)repair(d)});modal.showModal()}
function siteFields(p,isNew=false){
 const choices=otherSites(), selected=Array.isArray(p.workSites)?p.workSites:isNew?[]:choices.map(x=>x.id);
 return `<fieldset class="person-sites-fields"><legend>Sedi di lavoro</legend><div class="person-primary-site"><span>${esc(archive?.siteName()||'Sede principale')}</span><span class="staff-site main-site">Principale</span></div><p class="example">Aggiungi le altre sedi in cui può coprire un turno. La sede principale e il suo monte ore non cambiano.</p>${choices.length?`<div class="site-options">${choices.map(x=>`<label class="site-option"><input type="checkbox" name="work-site" value="${esc(x.id)}" ${selected.includes(x.id)?'checked':''}><span>${esc(x.name)}</span></label>`).join('')}</div>`:'<p class="example">'+(transfers?.available()?'Non ci sono ancora altre sedi aziendali.':'Elenco delle altre sedi non disponibile.')+'</p>'}</fieldset>`
}
function archivePerson(id){
 const p=state.people.find(x=>x.id===id);if(!p)return;
 const today=dateKey(new Date());
 openDialog(`<h2>Rimuovi ${esc(p.name)}</h2><p>Non sarà più inclusa nei nuovi turni dopo l'ultimo giorno in squadra. I turni già salvati e lo storico restano disponibili.</p><label>Ultimo giorno in squadra<input name="end" type="date" min="2020-01-01" max="2099-12-31" required value="${esc(p.end||shiftDate(today,-1))}"></label><p class="example">L’eventuale accesso all’app è separato: puoi revocarlo in Organizzazione → Persone e accessi.</p>`,f=>{
 const end=String(f.get('end')||'');if(!isDate(end))throw Error('Scegli una data valida.');
 p.end=end;
 },'Rimuovi dalla squadra');
}
function restorePerson(id){
 const p=state.people.find(x=>x.id===id);if(!p?.end)return;
 openDialog(`<h2>Ripristina ${esc(p.name)}</h2><p>Annulla la rimozione dalla squadra. I turni già salvati non cambiano.</p>`,()=>{delete p.end},'Ripristina');
}
function person(id,focusSites=false){
 const p=state.people.find(x=>x.id===id)??{id:crypto.randomUUID(),name:'',first:'',last:'',email:'',hours:40,rest:2,sat:0,sun:0,fixed:[],absent:[]};
 openDialog(`<header class="person-dialog-heading"><div><h2 id="person-dialog-title">${id?'Modifica persona':'Nuova persona'}</h2><p class="muted">${id?esc(p.name):'Crea una scheda per la tua squadra'}</p></div><button type="button" data-person-close aria-label="Chiudi">×</button></header>
 <div class="person-form-grid"><div class="person-form-column">
 <section class="person-form-section"><h3>Dati personali</h3><div class="person-field-grid"><label>Nome<input name="first" autocomplete="given-name" value="${esc(p.first||p.name)}" maxlength="60" required></label><label>Cognome<input name="last" autocomplete="family-name" value="${esc(p.last||'')}" maxlength="60"></label></div><label>Email<input type="email" name="email" value="${esc(p.email||'')}" maxlength="254"></label><p class="example">Solo per chi gestisce il personale; non invia inviti e non modifica l’account.</p></section>
 <section class="person-form-section">${siteFields(p,!id)}</section>
</div>
 <div class="person-form-column"><section class="person-form-section"><h3>Orario e riposi</h3><div class="person-field-grid"><label>Ore a settimana ${num('hours',hoursOn(p,month+'-01'),0,84)}</label><label>Riposi minimi a settimana ${num('rest',p.rest,0,7)}</label><label>Sabati liberi al mese ${num('sat',p.sat,0,5)}</label><label>Domeniche libere al mese ${num('sun',p.sun,0,5)}</label></div><p class="example">0 = nessun weekend libero obbligatorio.${id?' Le nuove ore valgono da '+humanMonth()+'.':''}</p>
 <fieldset class="person-days"><legend>Riposo fisso ogni settimana</legend><div class="day-chips">${WEEK.map((x,i)=>`<label><input type="checkbox" name="fixed" value="${i}" ${p.fixed.includes(i)?'checked':''}><span aria-hidden="true">${x.slice(0,3)}</span><span class="sr-only">${x}</span></label>`).join('')}</div></fieldset></section><section class="person-form-section"><h3>Assenze</h3><label>Altre date di assenza<textarea name="absent" rows="2" placeholder="${month}-15">${esc(p.absent.join(', '))}</textarea></label><p class="example">Formato AAAA-MM-GG, separate da virgole.</p></section></div></div>`,
f=>{const a=String(f.get('absent')).split(/[ ,\n]+/).filter(Boolean);if(a.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||isNaN(Date.parse(d))||new Date(d+'T12:00:00Z').toISOString().slice(0,10)!==d))throw Error('Controlla le date: usa AAAA-MM-GG.');const first=String(f.get('first')).trim(),last=String(f.get('last')).trim(),email=String(f.get('email')).trim();const name=[first,last].filter(Boolean).join(' ');if(!first)throw Error('Inserisci un nome.');if(name.length>60)throw Error('Nome e cognome insieme: massimo 60 caratteri.');const end=p.end||'';
const hours=Number(f.get('hours'));if(!Number.isFinite(hours)||hours<0||hours>84)throw Error('Controlla le ore a settimana.');
const x={id:p.id,name,first,last,email,hours:id?p.hours:hours,rest:+f.get('rest'),sat:+f.get('sat'),sun:+f.get('sun'),fixed:f.getAll('fixed').map(Number),absent:a,...(end?{end}:{})};
const targets={...(p.targets||{})};if(id&&hours!==hoursOn(p,month+'-01'))targets[month]=hours;
if(Object.keys(targets).length)x.targets=targets;
const selected=f.getAll('work-site'),known=otherSites().map(s=>s.id);
if(selected.some(v=>!known.includes(v)))throw Error('Sede non disponibile.');
if(transfers?.available())x.workSites=[...new Set([...selected,...(p.workSites||[]).filter(v=>!known.includes(v)&&v!==archive?.siteId())])];
else if(Array.isArray(p.workSites))x.workSites=[...p.workSites];
else if(!id)x.workSites=[];

if(id)state.people=state.people.map(q=>q.id===id?x:q);else state.people.push(x)});
 modal.classList.add('person-dialog');modal.setAttribute('aria-labelledby','person-dialog-title');modal.querySelector('[data-person-close]').onclick=()=>modal.close();
 if(focusSites){const first=modal.querySelector('[name="work-site"]');if(first)first.focus();else modal.querySelector('.person-sites-fields').scrollIntoView({block:'nearest'});}
}
modal.addEventListener('close',()=>{modal.classList.remove('person-dialog');if(modal.getAttribute('aria-labelledby')==='person-dialog-title')modal.removeAttribute('aria-labelledby')});
function coverage(i,d){const a=d?req(d):state.base[i];function row(s){return `<div class="shiftrow"><label>Da<input type="time" name="a" value="${s?format(s.a):''}"></label><label>A<input type="time" name="b" value="${s?format(s.b):''}"></label><label>Minimo<input type="number" name="n" min="1" max="30" value="${s?.n??2}"></label><button type="button" data-rm aria-label="Rimuovi fascia">×</button></div>`}
openDialog(`<h2>${d?'Eccezione · '+nice(d):WEEK[i]}</h2><div id="rows">${a.map(row).join('')}</div><div class="actions"><button type="button" id="add-row">Aggiungi fascia</button>${d&&state.exceptions[d]?'<button type="button" id="remove-ex">Ripristina settimana tipo</button>':''}</div>`,f=>{const a=f.getAll('a'),b=f.getAll('b'),n=f.getAll('n');const next=a.map((v,j)=>({a:minutes(v),b:minutes(b[j]),n:+n[j]}));if(next.some(x=>!Number.isFinite(x.a)||!Number.isFinite(x.b)||x.a>=x.b||!Number.isInteger(x.n)||x.n<1||x.n>30))throw Error('Completa tutte le fasce o rimuovi quelle vuote.');if(d)state.exceptions[d]=next;else state.base[i]=next});
modal.querySelector('#rows').onclick=e=>{if(e.target.hasAttribute('data-rm'))e.target.closest('.shiftrow').remove()};modal.querySelector('#add-row').onclick=()=>modal.querySelector('#rows').insertAdjacentHTML('beforeend',row(null));const rm=modal.querySelector('#remove-ex');if(rm)rm.onclick=()=>{delete state.exceptions[d];save();modal.close();render()}}
function template(id){const t=id===undefined?null:state.templates[Number(id)];openDialog(`<h2>Fascia di lavoro</h2><label>Nome<input name="name" required value="${esc(t?.name)}"></label>${shiftEditor()}${t?'<button type="button" id="drop-template">Rimuovi fascia</button>':''}`,f=>{const time=readShift(true),name=String(f.get('name')).trim();if(!name)throw Error('Inserisci il nome.');if(id===undefined)state.templates.push({t:time,name});else state.templates[+id]={t:time,name}});setupShiftEditor(t?.t);if(t)modal.querySelector('#drop-template').onclick=()=>{state.templates.splice(+id,1);save();modal.close();render()}}

document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const {tab:t,action:a,id,date}=b.dataset;if(t){if(t==='organization'&&!organization?.available()||t==='reviews'&&!reviews?.available())return;if(archive?.employee()&&!['published','holidays'].includes(t))return;tab=t;render();if(t==='reviews'||t==='plan')reviews?.refresh();return}if(archive?.employee())return;if(a==='month-prev')stepMonth(-1);if(a==='month-next')stepMonth(1);if(a==='choose-month')chooseMonth();if(a==='view-week'||a==='view-month'){view=a==='view-month'?'month':'week';rememberView();render()}if(a==='prev'){week--;rememberView();render()}if(a==='next'){week++;rememberView();render()}if(a==='repair')repair(date);if(a==='simple-coverage')simpleCoverage(Number(id),date);if(a==='person')person(id);if(a==='person-sites')person(id,true);if(a==='archive-person')archivePerson(id);if(a==='restore-person')restorePerson(id);if(a==='staff-invite')organization?.invitePerson(id);if(a==='coverage')coverage(Number(id),date);if(a==='cell')cell(id,date);if(a==='day-cell'){modal.close();cell(id,date);}if(a==='template')template(id);if(a==='print')printMonth();if(a==='review-coverage'){if(!archive?.active()||!setupInfo().usable)return;reviewedCoverage.add(archive.siteId());try{localStorage.setItem('turni-coverage-reviewed-v1-'+archive.siteId(),'1')}catch{};tab='plan';render();say('Copertura verificata.');return}if(a==='generate'){if(!state.people.some(p=>inTeam(p,month+'-01'))||!state.templates.length){say('Aggiungi almeno una persona e un turno utilizzabile.');return}if(Object.values(plan()).some(d=>Object.values(d).some(c=>!c.locked))&&!confirm('Rigenerare i turni non bloccati per il mese?'))return;b.disabled=true;b.textContent='Genero…';const requestedMonth=month;setTimeout(()=>{if(!b.isConnected||requestedMonth!==month)return;try{const previous=plan(), active=state.people.filter(p=>inTeam(p,month+'-01'));
const next=solve(dateList(),active.map(p=>({...p,absent:[...(p.absent||[]),...dateList().filter(d=>approved(p.id,d))]})),Object.fromEntries(Object.keys(previous).map(d=>[d,safeDayPlans(d)])),state.templates,req);
const byId=new Map(active.map(p=>[p.id,p]));
for(const [d,row] of Object.entries(previous))for(const [id,c] of Object.entries(row)){
 const p=byId.get(id);
 if(meaningful(c)&&(!p||!inTeam(p,d))) (next[d]??={})[id]=c;
}
state.plans[month]=next;if(save())say('Bozza generata. Controlla gli avvisi.');render()}catch(err){say(err.message);render()}},30)}});
document.addEventListener('submit',e=>{if(e.target.id==='new-exception'){e.preventDefault();simpleCoverage(0,String(new FormData(e.target).get('date')))}});
if(!window.supabase||!window.TURNI_ARCHIVE_CONFIG){
  document.querySelector('header nav').style.display='none';
  document.querySelector('.private').hidden=true;
  root.textContent='Non riesco ad aprire l’archivio. Ricarica la pagina.';
}else{
  const c=window.TURNI_ARCHIVE_CONFIG;
  const client=supabase.createClient(c.url,c.key,{auth:{storageKey:'turni-archive-auth',storage:sessionStorage,detectSessionInUrl:false}});
  holidays=makeHolidays({client,root,modal,say,roster:()=>state.people,organization:()=>organization?.available(),ready:()=>archive?.ready(),redraw:()=>{
    if(tab==='holidays'||root.querySelector('[data-action="generate"]')&&!modal.open)render();
  },hasConflict:(id,d)=>{const c=state.plans[d.slice(0,7)]?.[d]?.[id];return !!(c?.t||c?.leave||c?.absence);},
  preview:(d,open)=>{
    if(open){tab='plan';month=d.slice(0,7);week=[...new Set(dateList().map(weekKey))].indexOf(weekKey(d));rememberView();render();repair(d);return;}
    return dayPlans(d)&&Object.hasOwn(state.plans[d.slice(0,7)]||{},d)?diagnose(d,safeDayPlans(d)).score:0;
  }});
  publication=makePublication({client,root,modal,say,ready:()=>archive?.ready(),revision:p=>archive?.revision(p),getMonth:()=>month,redraw:()=>{if(archive?.employee()&&tab==='published')render();}});
  if(typeof makeOrganization==='function')organization=makeOrganization({client,root,modal,say,esc,roster:()=>state.people,
    ready:()=>archive?.ready(),redraw:()=>{if(tab==='organization')render()},team:()=>{tab='team';render()},
    refresh:(id,all)=>archive?.switchSite(id,all),enabledMail:c.inviteMail===true});
  if(typeof makeTransfers==='function')transfers=makeTransfers({client,root,modal,esc,say,
    ready:()=>archive?.ready(),revision:m=>archive?.revision(m),reload:()=>archive?.reload(),
    preview:(id,d)=>{const a=safeDayPlans(d),b={...a};delete b[id];return diagnose(d,b).score>diagnose(d,a).score;}});
  if(typeof makeRolePreview==='function')rolePreview=makeRolePreview({header:document.querySelector('body>header'),managerRoot:root,say});
  if(typeof makeConsuntivi==='function')consuntivi=makeConsuntivi({client,root,modal,esc,say,ready:()=>archive?.ready(),revision:p=>archive?.revision(p),getMonth:()=>month,redraw:()=>{if(tab==='consuntivo'&&!rolePreview?.active())render()},source:()=>turniConsuntivoSnapshot(dateList(),rosterFor(dateList()),plan(),approved),monthTitle:humanMonth,siteName:()=>archive?.siteName(),print:printMonth});
  reviews=makeReviews({client,root,modal,esc,say,getMonth:()=>month,ready:()=>archive?.ready(),revision:p=>archive?.revision(p),
    visible:()=>['plan','reviews'].includes(tab)&&!rolePreview?.active(),redraw:()=>{if(['plan','reviews'].includes(tab)&&!modal.open&&!rolePreview?.active())render()},
    refreshCalendar:()=>{if(tab==='plan'&&!modal.open&&!rolePreview?.active())archive?.reload()},
    openCalendar:async id=>{tab='plan';await archive?.switchSite(id,false);render();reviews.refresh()}});
  tour=makeTour({client,modal,eligible:()=>organization?.isAdmin()===true&&archive?.active()&&!rolePreview?.active(),navigate:t=>{tab=t;render();}});
  archive=makeArchive({
    client,holidays,publication,organization,transfers,rolePreview,consuntivi,reviews,tour,
    freshState:demo, getLocal:()=>{try{return JSON.parse(localStorage.getItem(key));}catch{return null;}}, getState:()=>state, setState:s=>{state=s;}, render, say, root, modal,
    resetView:employee=>{tab=employee?'published':'plan';week=0;}
  });
  document.querySelector('.private').hidden=true;
  archive.start();
  async function liveUpdate(){
    if(document.hidden||modal.open||tour?.active()||rolePreview?.active()||!archive.ready())return;
    if(tab==='plan'&&archive.active())await archive.poll();
    if(['plan','reviews'].includes(tab))await reviews.refresh();
  }
  setInterval(liveUpdate,5000);
  window.addEventListener('focus',liveUpdate);
}
