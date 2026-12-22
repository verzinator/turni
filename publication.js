/* A published month is a separate, read-only snapshot of a saved draft. */
function makePublication({client,root,modal,redraw,ready,revision,say,getMonth}) {
  let site=null, tx=0, selected='', mode='mine', data=null, busy=false, error='';
  const tz='Europe/Rome';
  const dateTitle=new Intl.DateTimeFormat('it',{day:'numeric',month:'short',weekday:'short',timeZone:tz});
  const timestamp=new Intl.DateTimeFormat('it',{dateStyle:'medium',timeStyle:'short',timeZone:tz});
  const monthTitle=m=>new Intl.DateTimeFormat('it',{month:'long',year:'numeric',timeZone:tz}).format(new Date(m+'-01T12:00:00Z'));
  const longDay=d=>dateTitle.format(new Date(d+'T12:00:00Z'));
  const hour=s=>String(s??'').replace(/-/g,'–').replace(/ \+ /g,' / ');
  const caption=c=>c?.type==='away'?c.site+' · '+hour(c.time):c?.type==='work'?hour(c.time):({rest:'Riposo',approved:'Riposo approvato',leave:'Ferie',absence:'Assenza'}[c?.type]||'Nessun orario pubblicato');
  const stamp=t=>timestamp.format(new Date(t));
  const valid=s=>/^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(s);
  function reset(){tx++;site=null;data=null;busy=false;error='';mode='mine';}
  function open(s){
    reset();site=s;
    selected=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',timeZone:tz}).format(new Date());
    if(s.employee)return load();
  }
  async function load(){
    if(!site?.employee||!client.rpc)return;
    const token=++tx;
    busy=true;error='';data=null;redraw();
    try{
      const r=await client.rpc('turni_publication_read',{p_site:site.id,p_period:selected});
      if(token!==tx)return;
      if(r.error||!r.data)throw Error();
      data=r.data;
    }catch{if(token===tx)error='Non riesco a caricare i turni. Premi Aggiorna per riprovare.';}
    finally{if(token===tx){busy=false;redraw();}}
  }
  function step(n){
    const value=new Date(selected+'-01T12:00:00Z');
    value.setUTCMonth(value.getUTCMonth()+n);
    const m=value.toISOString().slice(0,7);
    if(valid(m)){selected=m;load();}
  }
  function markup(){
    const heading='<div class="lead"><div><div class="kicker">'+esc(site?.name||'')+'</div><h1>I miei turni</h1><p class="muted">Solo gli orari già pubblicati dal responsabile.</p></div><div class="actions"><button type="button" data-pub="refresh">Aggiorna</button></div></div>';
    const controls='<div class="pub-toolbar"><div class="switcher" role="group" aria-label="Calendario"><button type="button" data-pub="mine" aria-pressed="'+(mode==='mine')+'">Personale</button><button type="button" data-pub="team" aria-pressed="'+(mode==='team')+'">Calendario di sede</button></div><div class="pub-month"><button type="button" data-pub="prev" aria-label="Mese precedente">‹</button><label class="sr-only" for="pub-month-input">Mese</label><input id="pub-month-input" type="month" min="2020-01" max="2099-12" value="'+selected+'"><button type="button" data-pub="next" aria-label="Mese successivo">›</button></div></div>';
    if(!site)return heading;
    let body;
    if(busy)body='<p role="status">Carico gli orari…</p>';
    else if(error)body='<p class="holiday-feedback" role="alert">'+esc(error)+'</p>';
    else if(!data?.published_at)body='<p class="muted">Non ci sono ancora turni pubblicati per '+esc(monthTitle(selected))+'.</p>';
    else {
      const pub='<p class="example">Pubblicati il '+esc(stamp(data.published_at))+'</p>';
      if(mode==='mine'){
        const edits=data.changes||{},mine=data.mine||{};
        const changes=Object.keys(edits).length;
        body=pub+(changes?'<p class="pub-changes">'+changes+(changes===1?' giorno modificato':' giorni modificati')+' nell’ultimo aggiornamento.</p>':'')+
          '<ul class="pub-days">'+[...new Set([...Object.keys(mine),...Object.keys(edits)])].sort().map(d=>{
            const changed=Object.hasOwn(edits,d), rest=mine[d]?.type==='approved';
            return '<li class="pub-day'+(rest?' pub-approved':'')+'"><div><strong>'+esc(longDay(d))+'</strong>'+(changed?'<small class="pub-old">Prima: '+esc(caption(edits[d]))+'</small>':'')+'</div><div><strong>'+esc(caption(mine[d]))+'</strong>'+(changed?'<small class="pub-change">Modificato</small>':'')+'</div></li>';
          }).join('')+'</ul>';
      }else{
        const names=Object.entries(data.roster||{}).sort((a,b)=>a[1].localeCompare(b[1],'it'));
        const shared=data.shared||{};
        const dates=[...new Set(Object.values(shared).flatMap(Object.keys))].sort();
        body=pub+'<p class="example">Qui trovi gli orari di lavoro pubblicati. Il trattino indica che non c’è un turno visibile.</p>'+
          (dates.length?'<div class="tablewrap"><table class="pub-team"><thead><tr><th scope="col">Giorno</th>'+names.map(([,n])=>'<th scope="col">'+esc(n)+'</th>').join('')+'</tr></thead><tbody>'+dates.map(d=>'<tr><th scope="row">'+esc(longDay(d))+'</th>'+names.map(([id])=>'<td>'+esc(hour(shared[id]?.[d])||'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p class="muted">Nessun orario di lavoro nel mese.</p>');
      }
    }
    return heading+'<section class="card pub-card">'+controls+body+'</section>';
  }
  async function review(){
    if(!site||site.employee||!client.rpc||!ready()){say('Aspetta che la bozza sia salvata online.');return;}
    const where=site.id, period=getMonth(), expected=revision(period);
    if(!expected){say('Salva almeno un giorno nel calendario prima di pubblicare.');return;}
    modal.innerHTML='<section><h2>Pubblica i turni</h2><p role="status">Controllo l’ultima pubblicazione…</p><button type="button" data-pub-close>Chiudi</button></section>';
    modal.querySelector('[data-pub-close]').onclick=()=>modal.close();
    modal.showModal();
    const marker=modal.firstChild;
    const current=()=>modal.open&&modal.firstChild===marker&&site?.id===where;
    const r=await Promise.resolve(client.rpc('turni_publication_read',{p_site:where,p_period:period})).catch(()=>({error:true}));
    if(!current())return;
    if(r.error||!r.data){
      marker.querySelector('[role=status]').textContent='Non riesco a controllare la pubblicazione. Riprova.';
      return;
    }
    const last=r.data.published_at;
    marker.innerHTML='<h2>'+esc(last?'Pubblica aggiornamento':'Pubblica i turni')+'</h2><p><strong>'+esc(monthTitle(period))+' · '+esc(site.name)+'</strong></p><p>Le dipendenti collegate vedranno la versione che pubblichi. Le modifiche successive restano in bozza finché non pubblichi di nuovo.</p>'+(last?'<p class="example">Ultima pubblicazione: '+esc(stamp(last))+'</p>':'')+'<div class="actions"><button type="button" class="primary" data-pub-submit>'+ (last?'Pubblica aggiornamento':'Pubblica mese')+'</button><button type="button" data-pub-close>Annulla</button></div><p role="alert"></p>';
    const note=marker.querySelector('[role=alert]');
    marker.querySelector('[data-pub-close]').onclick=()=>modal.close();
    const submit=marker.querySelector('[data-pub-submit]');
    submit.onclick=async()=>{
      if(!ready()||revision(period)!==expected){note.textContent='La bozza è cambiata. Chiudi e riapri la pubblicazione.';return;}
      submit.disabled=true;
      const result=await Promise.resolve(client.rpc('turni_publication_publish',{p_site:where,p_period:period,p_revision:expected,p_last:last})).catch(()=>({error:true}));
      if(!current())return;
      if(result.error||!result.data){note.textContent=result.error?.code==='P0001'?result.error.message:'Non riesco a pubblicare. Riprova.';submit.disabled=false;return;}
      modal.close();
      say(result.data.unchanged?'È già pubblicata questa versione.':last?'Aggiornamento pubblicato.':'Turni pubblicati.');
    };
  }
  root.addEventListener('change',e=>{
    if(!site?.employee||e.target.id!=='pub-month-input')return;
    if(valid(e.target.value)){selected=e.target.value;load();}
  });
  root.addEventListener('click',e=>{
    const a=e.target.closest('[data-pub]')?.dataset.pub;if(!a)return;
    if(a==='publish'){review();return;}
    if(!site?.employee)return;
    if(a==='mine'||a==='team'){mode=a;redraw();root.querySelector('[data-pub="'+a+'"]')?.focus();}
    if(a==='prev'||a==='next')step(a==='prev'?-1:1);
    if(a==='refresh')load();
  });
  return {open,reset,markup};
}
