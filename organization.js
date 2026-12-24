'use strict';
function makeOrganization({client,root,modal,esc,roster,ready,say,redraw,team,refresh,enabledMail=false}) {
  let current=null,data=null,version=0;
  const roles={admin:'Amministratore',manager:'Responsabile',employee:'Dipendente'};
  const showError=e=>e?.code==='P0001'?e.message:'Operazione non riuscita. Riprova.';
  function reset(){++version;current=null;data=null;}
  async function open(site){
    reset();if(site.employee)return;
    const run=version;
    try{
      const result=await client.rpc('turni_org_read',{p_site:site.id});
      if(run===version&&!result.error&&result.data){current=site;data=result.data;}
    }catch{}
  }
  async function change(action,fields){
    if(!current||!ready())throw Error('Aspetta che il salvataggio dei turni finisca.');
    const {data:result,error}=await client.rpc('turni_org_change',{p_site:current.id,p_action:action,p_data:fields});
    if(error)throw Error(showError(error));
    return result;
  }
  async function sync(){if(current){await open(current);redraw();}}
  const btn=(action,label,index='')=>`<button type="button" data-org="${action}" data-index="${index}">${label}</button>`;
  function markup(){
    if(!data)return '<section class="card"><h1>Organizzazione</h1><p>Non disponibile per questa sede.</p></section>';
    return `<div class="page-title"><div><h1>Organizzazione</h1><p class="muted">${esc(data.name)} · ${esc(current.name)} · ${data.admin?'Amministratore':'Responsabile'}</p></div></div>
    ${data.admin?`<section class="card"><div class="inside"><h2>Sedi</h2>${btn('new_site','Aggiungi sede')}</div>
    <div class="actions"><label>Sede attiva<select data-org-site>${data.sites.map(s=>`<option value="${esc(s.id)}" ${s.id===current.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>${btn('rename_site','Rinomina sede')}${btn('rename_org','Rinomina azienda')}</div></section>`:''}
    <section class="card"><div class="inside"><h2>Persone e accessi</h2>${btn('invite','Invita')}</div><p class="muted">Gli accessi valgono per la sede selezionata. Revocarli non cancella i turni salvati.</p>
    ${data.people.map((p,i)=>`<div class="inside org-row"><div><strong>${esc(roster().find(r=>r.id===p.person)?.name||p.email)}</strong><p class="muted">${esc(roles[p.role])}${p.person?' · '+esc(p.email):''}</p></div>${p.role==='admin'?'':btn('revoke_access','Revoca accesso',i)}</div>`).join('')||'<p>Nessun accesso da mostrare.</p>'}
    </section>
    <section class="card"><h2>Inviti in attesa</h2>${data.invites.map((p,i)=>`<div class="inside org-row"><div><strong>${esc(p.email)}</strong><p class="muted">${esc(roles[p.role])} · scade il ${esc(new Date(p.expires).toLocaleDateString('it-IT'))}</p></div>${btn('revoke_invite','Annulla invito',i)}</div>`).join('')||'<p>Nessun invito in attesa.</p>'}</section>`;
  }
  function form(title,fields,submit,handler){
    modal.setAttribute('aria-labelledby','org-heading');
    modal.innerHTML=`<form class="archive-dialog"><h2 id="org-heading">${title}</h2>${fields}<p role="alert"></p><div class="actions"><button class="primary">${submit}</button><button type="button" data-org-close>Annulla</button></div></form>`;
    const f=modal.querySelector('form'); f.querySelector('[data-org-close]').onclick=()=>modal.close();
    f.onsubmit=async e=>{e.preventDefault();const button=f.querySelector('.primary');button.disabled=true;f.querySelector('[role=alert]').textContent='';
      try{await handler(new FormData(f));}catch(err){f.querySelector('[role=alert]').textContent=err.message;button.disabled=false;}
    };
    modal.showModal();return f;
  }
  async function inviteResult(token){
    let result=null;
    if(enabledMail){
      try{const response=await client.functions.invoke('turni-invite',{body:{token}});result=response.data?.result;}catch{}
    }
    await sync();
    const link=new URL('invito.html',location.href);link.search='';link.hash='invito='+token;
    modal.innerHTML=`<section class="archive-dialog"><h2 id="org-heading">${result==='sent'?'Invito inviato':'Invito creato'}</h2>
      <p>${result==='sent'?'La persona riceverà un’email per scegliere la password.':result==='existing'?'Copia questo link e mandalo alla persona. Entrerà con il proprio account Turni.':'Il link funziona per chi ha già un account Turni con questa email. Per un nuovo account serve l’invito via email.'}</p>
      ${result==='sent'?'':`<label>Link di invito<input aria-label="Link di invito" readonly value="${esc(link.href)}"></label><button type="button" data-org-copy>Copia link</button>`}
      <div class="actions"><button type="button" data-org-done>Chiudi</button></div></section>`;
    modal.querySelector('[data-org-done]').onclick=()=>modal.close();
    const copy=modal.querySelector('[data-org-copy]');
    if(copy)copy.onclick=async()=>{try{await navigator.clipboard.writeText(link.href);say('Link copiato.');}catch{modal.querySelector('input').select();say('Copia il link selezionato.');}};
  }
  function invitePerson(id){
    if(!data||!ready()){say('Aspetta il salvataggio prima di invitare.');return;}
      const people=roster().filter(p=>inTeam(p,dateKey(new Date()))&&!data.people.some(x=>x.person===p.id));
      const f=form('Invita una persona',`<p class="muted">${esc(current.name)}. Aggiungi prima la persona in Personale se non è ancora nell’elenco.</p><button type="button" data-org-team>Apri Personale</button><label>Ruolo<select name="role"><option value="employee">Dipendente</option>${data.admin?'<option value="manager">Responsabile</option>':''}</select></label><label data-org-person>Persona<select name="person" required><option value="">Scegli…</option>${people.map(p=>`<option value="${esc(p.id)}" ${p.id===id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><label>Email<input type="email" name="email" required maxlength="254" value="${esc(people.find(p=>p.id===id)?.email||'')}"></label>`, 'Crea invito',async values=>{
        const result=await change('invite',Object.fromEntries(values));
        await inviteResult(result.token);
      });
      f.querySelector('[data-org-team]').onclick=()=>{modal.close();team();};
      f.querySelector('[name=role]').onchange=ev=>{const hidden=ev.target.value==='manager';f.querySelector('[data-org-person]').hidden=hidden;f.querySelector('[name=person]').disabled=hidden;};
      f.querySelector('[name=person]').onchange=ev=>{const p=people.find(p=>p.id===ev.target.value);if(p?.email)f.querySelector('[name=email]').value=p.email;};
  }
  root.addEventListener('change',e=>{if(e.target.matches('[data-org-site]')&&current)refresh(e.target.value,false);});
  root.addEventListener('click',e=>{
    const b=e.target.closest('[data-org]');if(!b||!data)return;
    const action=b.dataset.org,i=Number(b.dataset.index);
    if(action==='invite'){
      invitePerson();
    }else if(['new_site','rename_site','rename_org'].includes(action)){
      const title=action==='new_site'?'Aggiungi sede':action==='rename_site'?'Rinomina sede':'Rinomina azienda';
      const value=action==='new_site'?'':action==='rename_site'?current.name:data.name;
      form(title,`<label>Nome<input name="name" required maxlength="100" value="${esc(value)}"></label>`,'Salva',async values=>{await change(action,Object.fromEntries(values));modal.close();await refresh(current.id,true);say('Modifiche salvate.');});
    }else if(action==='revoke_invite'||action==='revoke_access'){
      const target=action==='revoke_invite'?data.invites[i]:data.people[i];if(!target)return;
      const title=action==='revoke_invite'?'Annullare l’invito?':'Revocare l’accesso?';
      form(title,`<p>${esc(target.email)} · ${esc(current.name)}. I turni già salvati non cambiano.</p>`,'Conferma',async()=>{await change(action,target);modal.close();await sync();say('Accesso aggiornato.');});
    }
  });
  return {open,reset,markup,invitePerson,available:()=>Boolean(data),isAdmin:()=>data?.admin===true,personAccess:p=>data?.people.some(a=>a.person===p.id)?'active':data?.invites.some(a=>a.role==='employee'&&(a.person===p.id||p.email&&a.email?.toLowerCase()===p.email.toLowerCase()))?'pending':'none'};
}
