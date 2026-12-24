'use strict';
// Review state is server-owned; clients never write it directly.
function makeReviews({client,root,modal,esc,say,getMonth,ready,revision,redraw,openCalendar,visible,refreshCalendar}) {
  let site=null,data=null,loaded='',generation=0,loading=false,error='';
  const labels={draft:'Bozza',submitted:'Da approvare',approved:'Approvato',returned:'Da correggere',published:'Pubblicato'};
  const monthTitle=m=>new Intl.DateTimeFormat('it',{month:'long',year:'numeric'}).format(new Date(m+'-01T12:00:00'));
  const badge=r=>'<span class="review-badge review-'+esc(r.status)+'">'+esc(labels[r.status]||'Bozza')+'</span>';
  function reset(){generation++;site=null;data=null;loaded='';loading=false;error='';}
  function open(s){reset();if(!s.employee){site=s;return refresh(false);}}
  function rows(){return loaded===getMonth()?data?.rows||[]:[]}
  function current(){return rows().find(x=>x.id===site?.id)}
  async function refresh(paint=true){
    if(!site||loading||!ready()||modal.open)return;
    const token=generation, period=getMonth(), where=site.id;
    loading=true;
    try{
      const response=await client.rpc('turni_reviews_read',{p_site:where,p_period:period});
      if(token!==generation||period!==getMonth()||!ready()||modal.open)return;
      if(response.error||!response.data)throw Error();
      const old=loaded===period?data?.rows?.find(r=>r.id===where):null;
      const next=response.data.rows?.find(r=>r.id===where);
      const different=loaded!==period||JSON.stringify(data)!==JSON.stringify(response.data)||!!error;
      const hiddenChange=old&&next&&old.version!==next.version&&old.plan_revision===next.plan_revision&&old.settings_revision===next.settings_revision;
      loaded=period;data=response.data;error='';
      if(paint&&different&&visible())redraw();
      if(paint&&hiddenChange)refreshCalendar?.();
    }catch{if(token===generation&&period===getMonth()){const changed=!error;error='Approvazioni non disponibili. Riprova.';if(paint&&changed&&visible())redraw();}}
    finally{if(token===generation)loading=false;}
  }
  function button(action,label,cls=''){return '<button type="button" class="'+cls+'" data-review="'+action+'">'+label+'</button>'}
  function toolbar(){
    if(!site)return '';
    const r=current();
    if(!r||error)return '<section class="review-banner"><span>'+esc(error||'Carico lo stato del mese…')+'</span>'+button('refresh','Aggiorna')+'</section>';
    let actions='';
    if(r.has_plan){
      if(r.status==='draft'||r.status==='returned')actions=button('submit','Invia in approvazione','primary');
      if(r.status==='submitted')actions=data.admin?button('approve','Approva mese','primary')+button('return','Chiedi correzioni'):button('withdraw','Ritira invio');
      if(r.status==='approved'&&data.admin)actions='<button type="button" class="primary" data-pub="publish">Pubblica</button>'+button('return','Chiedi correzioni');
    }
    const explanation=r.stale?'La bozza è cambiata: serve una nuova approvazione.':r.status==='submitted'?(data.admin?'Prossimo passo: verifica e approva il mese.':'In attesa del responsabile generale.'):r.status==='approved'?(data.admin?'Prossimo passo: pubblica la versione approvata.':'Versione approvata. I dipendenti la vedranno dopo la pubblicazione.'):r.status==='published'?'Questa versione è visibile ai dipendenti. Se modifichi i turni, dovrai approvarli di nuovo.':r.status==='returned'?'Prossimo passo: correggi e invia nuovamente.':r.has_plan?'Prossimo passo: invia la bozza in approvazione.':'Prossimo passo: genera la bozza del mese.';
    return '<section class="review-banner"><div>'+badge(r)+' <strong>'+esc(site.name)+'</strong><p class="muted">'+esc(explanation)+(r.note?' · '+esc(r.note):'')+(r.published_at&&r.status!=='published'?' L’ultima versione pubblicata resta visibile.':'')+'</p></div><div class="actions">'+actions+'</div></section>';
  }
  function markup(){
    const list=rows();
    const counts=['draft','submitted','approved','published','returned'].map(k=>'<div class="stat"><strong>'+list.filter(x=>x.status===k).length+'</strong>'+labels[k]+'</div>').join('');
    return '<div class="page-title"><div><h1>Approvazioni</h1><p class="muted">'+(data?.admin?'Tutte le sedi · Controlla i mesi inviati dai responsabili.':'I mesi della tua sede e il loro stato.')+'</p></div>'+button('refresh','Aggiorna')+'</div><div class="card review-month"><div class="actions"><button type="button" data-action="month-prev" aria-label="Mese precedente">‹</button><button type="button" data-action="choose-month">'+esc(monthTitle(getMonth()))+'</button><button type="button" data-action="month-next" aria-label="Mese successivo">›</button></div><small class="muted">Aggiornamento automatico</small></div>'+
      (error?'<p role="alert">'+esc(error)+'</p>':loaded!==getMonth()?'<p role="status">Carico le sedi…</p>':'<div class="review-stats">'+counts+'</div><div class="review-sites">'+list.slice().sort((a,b)=>(b.status==='submitted')-(a.status==='submitted')||a.name.localeCompare(b.name,'it')).map(r=>'<section class="card review-site"><div><h2>'+esc(r.name)+'</h2>'+badge(r)+'<p class="muted">'+(r.stale?'Modifiche da riapprovare':!r.has_plan?'Nessun turno pianificato':r.status==='submitted'?'Pronto per la verifica':r.status==='approved'?'Pronto da pubblicare':r.status==='published'?'Visibile ai dipendenti':'Da completare')+'</p>'+(r.note?'<p>'+esc(r.note)+'</p>':'')+'</div><button type="button" data-review-site="'+esc(r.id)+'">'+(r.status==='submitted'?'Controlla turni':'Apri calendario')+'</button></section>').join('')+'</div>');
  }
  function action(kind){
    if(!site||!ready()||modal.open)return say('Attendi il salvataggio online.');
    const r=current(),period=getMonth(),where=site.id;
    if(!r||r.plan_revision!==revision(period)||r.settings_revision!==revision('settings')){say('I turni sono cambiati. Aggiorna il calendario.');return;}
    const names={submit:'Invia in approvazione',approve:'Approva questa versione',return:'Chiedi correzioni',withdraw:'Ritira invio'};
    const desc={submit:'Invii al responsabile generale la versione salvata. Se la modifichi, dovrà essere reinviata.',approve:'Confermi gli orari di questa versione. Non saranno visibili ai dipendenti fino alla pubblicazione.',return:'La sede dovrà correggere e reinviare i turni.',withdraw:'Il mese tornerà da correggere.'};
    modal.innerHTML='<form class="archive-dialog"><h2>'+names[kind]+'</h2><p><strong>'+esc(site.name+' · '+monthTitle(period))+'</strong></p><p>'+desc[kind]+'</p>'+(kind==='return'?'<label>Nota per lo store manager<textarea name="note" maxlength="500" rows="3" placeholder="Cosa sistemare?"></textarea></label>':'')+'<p role="alert"></p><div class="actions"><button class="primary">Conferma</button><button type="button" data-cancel>Annulla</button></div></form>';
    const f=modal.querySelector('form'); f.querySelector('[data-cancel]').onclick=()=>modal.close();
    f.onsubmit=async e=>{
      e.preventDefault();const submit=f.querySelector('.primary');submit.disabled=true;
      try{
        if(site?.id!==where||getMonth()!==period||!ready()||revision(period)!==r.plan_revision||revision('settings')!==r.settings_revision)throw Error('I turni sono cambiati. Chiudi e aggiorna.');
        const result=await client.rpc('turni_review_change',{p_site:where,p_period:period,p_version:r.version,p_action:kind,p_note:new FormData(f).get('note')||''});
        if(result.error||!result.data)throw Error(result.error?.message||'Operazione non riuscita.');
        if(site?.id===where&&modal.contains(f)){modal.close();say('Stato del mese aggiornato.');await refresh();}
      }catch(err){if(modal.contains(f)){f.querySelector('[role=alert]').textContent=err.message;submit.disabled=false;}}
    };
    modal.showModal();
  }
  root.addEventListener('click',e=>{
    const jump=e.target.closest('[data-review-site]');
    if(jump&&rows().some(r=>r.id===jump.dataset.reviewSite)&&ready()&&!modal.open){openCalendar(jump.dataset.reviewSite);return;}
    const cmd=e.target.closest('[data-review]')?.dataset.review;
    if(cmd==='refresh')refresh();else if(['submit','approve','return','withdraw'].includes(cmd))action(cmd);
  });
  return {open,reset,refresh,toolbar,markup,available:()=>!!site};
}
