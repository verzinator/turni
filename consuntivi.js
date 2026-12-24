'use strict';
// Times are integer minutes. The baseline is a separate, immutable snapshot of the saved plan.
function turniConsuntivoSnapshot(dates,people,plan,approved) {
  const baseline=people.filter(p=>!p.guest).map(p=>({id:p.id,name:p.name,days:dates.filter(d=>inTeam(p,d)&&!p.historical||meaningfulCell(plan[d]?.[p.id])).map(d=>{
    const c=plan[d]?.[p.id],b=approved(p.id,d)?{worked:0,extra:0,leave:0}:turniBreakdown(c);
    return {d,p:b.worked,px:b.extra,pf:b.leave,known:!!plan[d]||!!approved(p.id,d),site:c?.away||''};
  })})).filter(p=>p.days.length);
  const actual=Object.fromEntries(baseline.map(p=>[p.id,Object.fromEntries(p.days.map(d=>[d.d,{w:d.p,x:d.px,f:d.pf,r:0}]))]));
  return {baseline,actual};
}
function meaningfulCell(c){return !!(c?.t||c?.leave||c?.absence||c?.locked)}
function turniConsuntivoTotals(p,actual){
  return p.days.reduce((a,d)=>{const e=actual[p.id][d.d];a.p+=d.p;a.w+=e.w;a.x+=e.x;a.f+=e.f;a.r+=e.r;return a},{p:0,w:0,x:0,f:0,r:0});
}
function makeConsuntivi({client,root,modal,esc,say,ready,revision,getMonth,redraw,source,monthTitle,siteName,print}){
  let site=null,record=null,period=null,loading=false,error='',epoch=0;
  const label=m=>Math.floor(Math.abs(m)/60)+' h'+(Math.abs(m)%60?' '+Math.abs(m)%60+' min':'');
  const diff=m=>(m>0?'+':m<0?'−':'')+label(m);
  const fmt=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  const current=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit'}).format(new Date());
  function reset(){epoch++;site=null;record=null;period=null;loading=false;error=''}
  function open(s){reset();if(!s.employee)site=s;}
  async function load(m=getMonth()){
    if(!site)return;
    const token=++epoch;period=m;record=null;loading=true;error='';
    try{const res=await client.rpc('turni_consuntivo_read',{p_site:site.id,p_period:m});if(token!==epoch)return;if(res.error)throw res.error;record=res.data;}
    catch{if(token===epoch)error='Non riesco a caricare il consuntivo.'}
    finally{if(token===epoch){loading=false;redraw();}}
  }
  async function write(action,data={},after){
    if(!site||!ready()||loading||period!==getMonth()){say('Attendi il salvataggio o aggiorna l’archivio.');return;}
    const token=epoch,m=period,siteId=site.id,rev=record?.revision||null;
    loading=true;const pendingControl=modal.open?modal.querySelectorAll('button'):[];pendingControl.forEach(b=>b.disabled=true);
    if(!modal.open)redraw();
    try{
      const res=await client.rpc('turni_consuntivo_write',{p_site:siteId,p_period:m,p_revision:rev,p_action:action,p_data:data});
      if(token!==epoch)return;
      if(res.error||!res.data)throw res.error||Error();
      record=res.data;error='';if(after)after();say(action==='close'?'Mese chiuso e salvato.':action==='reopen'?'Mese riaperto.':'Consuntivo salvato online.');
    }catch(e){if(token===epoch){const msg='Salvataggio non riuscito. '+(e?.message?.startsWith('Consuntivo aggiornato')?'Un altro responsabile ha modificato il mese. Aggiorna.':'Riprova o aggiorna l’archivio.');if(modal.open)modal.querySelector('[data-close-error]').textContent=msg;else error=msg;say(msg);}}
    finally{if(token===epoch){loading=false;pendingControl.forEach(b=>b.disabled=false);redraw();}}
  }
  function table(r,printing=false){
    const rows=r.baseline.map(p=>{
      const t=turniConsuntivoTotals(p,r.actual),verified=r.checked.includes(p.id);
      return '<tr><th scope="row">'+esc(p.name)+'</th><td>'+label(t.p)+'</td><td><strong>'+label(t.w)+'</strong><small class="account-ordinary">'+label(t.w-t.x)+' ord.</small></td><td class="'+(t.w<t.p?'account-negative':t.w>t.p?'account-positive':'')+'">'+diff(t.w-t.p)+'</td><td>'+label(t.x)+'</td><td>'+label(t.f)+'</td><td>'+label(t.r)+'</td><td>'+ (verified?'Verificato':'Da verificare')+'</td>'+(!printing?'<td><button type="button" data-consuntivo="person" data-person="'+esc(p.id)+'">'+(r.closed_at?'Dettagli':'Verifica')+'</button></td>':'')+'</tr>';
    }).join('');
    return '<table class="account-table"><thead><tr><th>Persona</th><th>Previste</th><th>Effettive</th><th>Differenza</th><th>Di cui straord.</th><th>Ferie</th><th>Recuperi</th><th>Stato</th>'+(!printing?'<th></th>':'')+'</tr></thead><tbody>'+rows+'</tbody></table>';
  }
  function markup(){
    const m=getMonth();
    const header='<div class="lead"><div><div class="kicker">Archivio · '+esc(siteName())+'</div><h1>Consuntivo</h1><p class="muted">Controlla le ore effettive e chiudi il mese.</p></div><div class="actions"><button data-consuntivo="refresh" '+(loading?'disabled':'')+'>Aggiorna</button></div></div><div class="card inside account-toolbar"><div class="month-nav"><button data-action="month-prev" aria-label="Mese precedente">‹</button><button data-action="choose-month">'+esc(monthTitle())+'</button><button data-action="month-next" aria-label="Mese successivo">›</button></div><span class="account-status">'+(period===m&&record?.closed_at?'Mese chiuso':period===m&&record?'Da chiudere':'Non avviato')+'</span></div>';
    if(!site)return header+'<div class="card">Consuntivo non disponibile.</div>';
    if(period!==m){queueMicrotask(()=>{if(site&&period!==getMonth())load()});return header+'<div class="card">Caricamento…</div>';}
    if(loading&&!record)return header+'<div class="card">Caricamento…</div>';
    const feedback=error?'<p role="alert" class="account-negative">'+esc(error)+'</p>':'';
    if(!record)return header+'<div class="card"><h2>Inizia il consuntivo</h2>'+feedback+'<p class="muted">Copia le ore dal calendario salvato come punto di partenza. Potrai correggere solo le ore effettive, senza cambiare il calendario.</p><button class="primary" data-consuntivo="start" '+(error||loading?'disabled':'')+'>Inizia dai turni salvati</button></div>';
    const r=record,counts=r.checked.length,all=r.baseline.length;
    const totals=r.baseline.reduce((a,p)=>{const t=turniConsuntivoTotals(p,r.actual);a.p+=t.p;a.w+=t.w;return a},{p:0,w:0});
    const stamp=new Date(r.created_at).toLocaleDateString('it-IT',{timeZone:'Europe/Rome'});
    const stale=r.plan_revision!==revision(m);
    return header+feedback+'<div class="summary"><div class="stat"><strong>'+label(totals.p)+'</strong>Ore previste</div><div class="stat"><strong>'+label(totals.w)+'</strong>Ore effettive inserite</div><div class="stat"><strong>'+counts+' / '+all+'</strong>Persone verificate</div></div><div class="card"><div class="inside"><div><h2>Riepilogo del mese</h2><p class="muted">Pianificazione di riferimento del '+esc(stamp)+'. '+(stale?'Il calendario è cambiato dopo l’avvio: il confronto conserva la versione iniziale.':'Le modifiche qui non cambiano i turni pubblicati.')+'</p></div><div class="actions">'+(r.closed_at?'<button data-consuntivo="reopen" '+(loading?'disabled':'')+'>Riapri mese</button>':'<button data-consuntivo="all" '+(loading?'disabled':'')+'>Conferma tutti</button><button class="primary" data-consuntivo="close" '+(loading||counts!==all||m>=current()?'disabled':'')+'>Chiudi il mese</button>')+'<button data-consuntivo="print" '+(loading?'disabled':'')+'>Stampa / PDF</button></div></div><div class="tablewrap">'+table(r)+'</div><p class="example account-help">Straordinari già inclusi nelle ore effettive. Ferie e recuperi sono annotati separatamente, non sommati alle ore lavorate. '+(!r.closed_at&&m>=current()?'La chiusura è disponibile dal mese successivo.':'')+' Il consuntivo non è un cedolino.</p></div>';
  }
  function person(id){
    if(!record||loading)return;
    const p=record.baseline.find(x=>x.id===id);if(!p)return;
    const readonly=!!record.closed_at;
    modal.classList.add('account-dialog');modal.innerHTML='<form><div class="inside"><div><h2>'+esc(p.name)+'</h2><p class="muted">'+esc(monthTitle())+' · Ore e minuti (HH:MM)</p></div><button type="button" data-close>Chiudi</button></div><p class="example">Modifica soltanto i valori diversi dal previsto. I giorni senza orario vanno verificati. Lo straordinario è compreso nelle ore effettive.</p><div class="tablewrap"><table><thead><tr><th>Giorno</th><th>Previste</th><th>Effettive</th><th>Straord.</th><th>Ferie</th><th>Recuperi</th></tr></thead><tbody>'+p.days.map(d=>{const a=record.actual[id][d.d];return '<tr><th scope="row">'+esc(d.d.slice(8)+'/'+d.d.slice(5,7))+(d.site?'<small>'+esc(d.site)+'</small>':'')+'</th><td>'+(d.known?fmt(d.p):'—')+'</td>'+['w','x','f','r'].map(k=>'<td>'+ (readonly?fmt(a[k]):'<input aria-label="'+esc(({w:'Effettive',x:'Straordinario',f:'Ferie',r:'Recuperi'})[k]+' '+d.d)+'" name="'+d.d+'-'+k+'" inputmode="text" pattern="[0-9]{1,2}:[0-9]{2}" required value="'+fmt(a[k])+'">')+'</td>').join('')+'</tr>'}).join('')+'</tbody></table></div><p role="alert" data-close-error></p>'+(!readonly?'<div class="actions"><button class="primary" name="confirm" value="yes">Salva e conferma persona</button><button name="confirm" value="no">Salva bozza</button></div>':'')+'</form>';
    modal.querySelector('[data-close]').onclick=()=>modal.close();
    modal.querySelector('form').onsubmit=e=>{e.preventDefault();if(readonly||loading)return;try{
      const data=new FormData(e.target),actual=structuredClone(record.actual);
      for(const d of p.days){const val=k=>{const x=minutes(String(data.get(d.d+'-'+k)));if(!Number.isInteger(x))throw Error('Usa ore e minuti da 00:00 a 24:00.');return x};const a={w:val('w'),x:val('x'),f:val('f'),r:val('r')};if(a.x>a.w||a.w+a.f>1440)throw Error('Controlla straordinario e ferie del '+d.d+'.');actual[id][d.d]=a;}
      const checked=record.checked.filter(x=>x!==id);if(e.submitter?.value==='yes')checked.push(id);write('save',{actual,checked},()=>modal.close());
    }catch(err){modal.querySelector('[data-close-error]').textContent=err.message;}};
    modal.showModal();
  }
  modal.addEventListener('close',()=>modal.classList.remove('account-dialog'));
  root.addEventListener('click',e=>{
    const b=e.target.closest('[data-consuntivo]');if(!b||!site||loading)return;const act=b.dataset.consuntivo;
    if(act==='refresh'){load();return;}
    if(act==='start'){
      const data=source();
      if(!revision(getMonth())||!data.baseline.length){say('Salva prima un calendario con almeno una persona.');return;}
      if(!confirm('Usare il calendario salvato come riferimento? Le ore copiate restano da verificare.'))return;
      write('start',{...data,plan_revision:revision(getMonth()),settings_revision:revision('settings')??null});return;
    }
    if(!record)return;
    if(act==='person'){person(b.dataset.person);return;}
    if(act==='print'){print();return;}
    if(act==='reopen'&&confirm('Riaprire il consuntivo? Il calendario non cambierà.'))write('reopen');
    if(record.closed_at)return;
    if(act==='all'&&confirm('Confermi di avere controllato le ore effettive di tutte le persone, compresi i giorni senza orario?'))write('save',{actual:record.actual,checked:record.baseline.map(p=>p.id)});
    if(act==='close'&&record.checked.length===record.baseline.length&&period<current()&&confirm('Chiudere e archiviare questo mese? Per correggerlo dovrai riaprirlo.'))write('close',{actual:record.actual,checked:record.checked});
  });
  function printable(){if(!record||period!==getMonth()||loading)return '';return '<article class="print-sheet"><div class="print-top"><div><p class="print-eyebrow">CONSUNTIVO · '+esc(siteName())+'</p><h1>'+esc(monthTitle())+'</h1></div><div class="print-meta">'+(record.closed_at?'Mese chiuso':'Bozza da verificare')+'</div></div>'+table(record,true)+'<p class="print-note">Straordinari compresi nelle ore effettive. Ferie e recuperi separati. Riepilogo gestionale, non cedolino.</p></article>'}
  return {open,reset,markup,printable};
}
if(typeof module!=='undefined')module.exports={turniConsuntivoSnapshot,turniConsuntivoTotals};
