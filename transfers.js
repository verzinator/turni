'use strict';
function makeTransfers({client,modal,root,esc,ready,revision,reload,preview,say}) {
  let site=null,state=null,epoch=0;
  function reset(){++epoch;site=null;state=null;}
  async function open(where){
    reset();if(where.employee)return;
    const run=epoch;
    try{const r=await client.rpc('turni_transfer_read',{p_site:where.id});if(run===epoch&&!r.error&&r.data){site=where;state=r.data;}}catch{}
  }
  async function change(action,data) {
    if(!ready()||!site)throw Error('Aspetta il salvataggio dei turni.');
    const {error,data:result}=await client.rpc('turni_transfer_change',{p_site:site.id,p_action:action,p_data:data});
    if(error)throw Error(error.code==='P0001'?error.message:'Operazione non riuscita. Riprova.');
    modal.close();await reload();
    say(result?.pending?'Richiesta da approvare. Il turno non è stato spostato.':result?.request_only?'Richiesta annullata. I turni non sono cambiati.':'Bozze aggiornate. Pubblica i calendari interessati per condividerle.');
  }
  function dialog(html) {
    modal.setAttribute('aria-labelledby','transfer-title');
    modal.innerHTML=html;
    modal.querySelector('[data-transfer-close]').onclick=()=>modal.close();
    if(!modal.open)modal.showModal();
  }
  function showList(){
    if(!state)return;
    const today=dateKey(new Date());
    dialog(`<section class="archive-dialog"><h2 id="transfer-title">Cambi sede</h2><p class="muted">Solo per il giorno indicato. Per applicare un cambio serve un responsabile con accesso a entrambe le sedi.</p>
    ${state.rows.map((r,i)=>`<article class="transfer-row"><strong>${esc(r.person)} · ${esc(nice(r.day))} ${esc(r.day.slice(0,4))}</strong><p>${esc(r.origin)} → ${esc(r.destination)} · ${esc(r.shift)}</p><p class="muted">${r.status==='pending'?'Da approvare':'Nelle bozze delle sedi'}</p><div class="actions">
    ${r.day>=today&&r.can_approve&&r.status==='pending'?`<button data-transfer-op="approve" data-row="${i}">Approva</button>`:''}
    ${r.day>=today&&(r.can_approve||r.status==='pending')?`<button data-transfer-op="cancel" data-row="${i}">Annulla cambio</button>`:''}</div></article>`).join('')||'<p>Nessun cambio sede.</p>'}
    <p role="alert"></p><button type="button" data-transfer-close>Chiudi</button></section>`);
    modal.querySelectorAll('[data-transfer-op]').forEach(b=>b.onclick=async()=>{
      const action=b.dataset.transferOp,r=state.rows[Number(b.dataset.row)];
      if(!confirm(action==='approve'?'Spostare il turno nelle bozze di entrambe le sedi?':'Annullare il cambio sede?'))return;
      b.disabled=true;try{await change(action,{id:r.id});}catch(e){modal.querySelector('[role=alert]').textContent=e.message;b.disabled=false;}
    });
  }
  function availableSites(p){return (state?.sites||[]).filter(s=>!Array.isArray(p?.workSites)||p.workSites.includes(s.id))}
  function canMove(cell,d,p){return Boolean(availableSites(p).length&&cell?.t&&!cell.transfer&&!cell.absence&&d>=dateKey(new Date()));}
  function move(p,d,cell){
    if(!state||!canMove(cell,d,p))return;
    if(state.rows.some(r=>r.day===d&&r.outbound&&r.person_id===p.id)){showList();return;}
    const current=revision(d.slice(0,7));
    const gap=preview(p.id,d);
    dialog(`<form class="archive-dialog"><h2 id="transfer-title">Cambia sede per un giorno</h2><p><strong>${esc(p.name)} · ${esc(nice(d))} · ${esc(cell.t)}</strong></p><p class="muted">Da ${esc(site.name)}. La sede principale non cambia.</p>
      ${gap?'<p class="holiday-feedback" role="status">Attenzione: spostare il turno scopre o peggiora una fascia nella sede di partenza. Controlla la copertura dopo il cambio.</p>':''}
      <label>Sede di arrivo<select name="destination" required>${availableSites(p).map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></label>
      <p data-transfer-help class="example"></p><div class="actions"><button class="primary" type="submit"></button><button type="button" data-transfer-close>Annulla</button></div><p role="alert"></p></form>`);
    const f=modal.querySelector('form'), select=f.querySelector('select'), button=f.querySelector('[type=submit]');
    const setup=()=>{const dest=availableSites(p).find(s=>s.id===select.value);button.textContent=dest.edit?'Sposta turno':'Chiedi approvazione';f.querySelector('[data-transfer-help]').textContent=dest.edit?'Aggiorna entrambe le bozze. Pubblica le due sedi per condividere il cambio.':'Il turno resta dove si trova finché un responsabile di entrambe le sedi non approva.';};
    select.onchange=setup;setup();
    f.onsubmit=async e=>{e.preventDefault();button.disabled=true;const dest=availableSites(p).find(s=>s.id===select.value);
      try{await change('request',{destination:dest.id,day:d,person:p.id,revision:current,apply:dest.edit});}catch(err){f.querySelector('[role=alert]').textContent=err.message;button.disabled=false;}
    };
  }
  root.addEventListener('click',e=>{if(e.target.closest('[data-open-transfers]'))showList();});
  return {open,reset,showList,move,canMove,sites:()=>state?.sites||[],available:()=>Boolean(state),pending:()=>state?.rows.filter(r=>r.status==='pending').length||0};
}
