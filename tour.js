'use strict';
// An explanatory tour never clicks a destructive or data-changing control.
function makeTour({client,navigate,eligible,modal}) {
  const steps=[
    {tab:'organization',target:'[data-org="new_site"]',title:'Organizza i negozi',body:'Aggiungi ogni sede e assegna i responsabili da Persone e accessi. Seleziona la sede su cui vuoi lavorare dal selettore Sede in alto o da Organizzazione.',tip:'Ogni responsabile vede le sedi a cui ha accesso.'},
    {tab:'team',target:'[data-action="person"]',title:'Configura il personale',body:'Aggiungi le persone con le ore contrattuali, i riposi settimanali, gli eventuali weekend liberi e le sedi in cui possono lavorare. Puoi aggiornare le schede nel tempo.',tip:'Prima di generare gli orari, inserisci almeno una persona.'},
    {tab:'rules',target:'.coverdays button',title:'Definisci la copertura',body:'Imposta gli orari di apertura e il minimo di persone necessarie per ogni giorno. In Turni utilizzabili aggiungi le fasce orarie da usare per la generazione.',tip:'Puoi impostare eccezioni per singole date.'},
    {tab:'plan',target:'[data-action="generate"]',title:'Prepara gli orari',body:'Completa i primi passi della sede, scegli mese e vista, poi genera una bozza. Dopo aver aggiunto il personale, tocca una cella per cambiare l’orario, inserire ferie o segnalare un’assenza. Le modifiche si salvano online.',tip:'Puoi stampare il PDF dal calendario.'},
    {tab:'plan',target:'[data-action="repair"]',title:'Controlla la giornata',body:'Tocca la data nella griglia: trovi le fasce di lavoro sovrapposte, le ore scoperte e le proposte per organizzare una sostituzione.',tip:'Gli avvisi rossi indicano problemi da verificare.'},
    {tab:'reviews',target:'.review-month',title:'Approva e pubblica',body:'In Approvazioni trovi i mesi di tutte le sedi. Apri i turni inviati, chiedi correzioni oppure approva la versione e pubblicala dal calendario.',tip:'I dipendenti vedono solo l’ultima versione pubblicata.'},
    {tab:'holidays',target:'#root .holiday-card h2',title:'Gestisci le festività',body:'Controlla le richieste individuali, approva o rifiuta i riposi e imposta i limiti annuali. Puoi anche aggiungere festività della sede.',tip:'I riposi approvati sono segnalati nel calendario.'},
    {tab:'consuntivo',target:'.account-toolbar',title:'Chiudi il mese',body:'Parti dai turni salvati, verifica le ore effettive, gli straordinari, le ferie e i recuperi. Conferma le persone e chiudi il consuntivo a mese concluso.',tip:'Il consuntivo è separato dagli orari pubblicati.'}
  ];
  const dialog=document.createElement('dialog');
  dialog.className='turni-tour';dialog.id='turni-tour';dialog.setAttribute('aria-labelledby','tour-title');dialog.setAttribute('aria-describedby','tour-body');
  dialog.innerHTML='<div class="tour-spot" aria-hidden="true"></div><section class="tour-panel"><div class="tour-top"><span class="tour-kicker">Guida a Turni</span><button type="button" class="tour-skip" data-tour="skip">Salta</button></div><div class="tour-progress"><span data-tour-progress></span><div class="tour-track" aria-hidden="true"><div data-tour-fill></div></div></div><h2 id="tour-title" aria-live="polite"></h2><p id="tour-body"></p><p class="tour-tip" data-tour-tip></p><div class="tour-bottom"><button type="button" data-tour="back">Indietro</button><button type="button" class="primary" data-tour="next">Avanti</button></div></section>';
  document.body.append(dialog);
  const panel=dialog.querySelector('.tour-panel'),spot=dialog.querySelector('.tour-spot'),next=dialog.querySelector('[data-tour=next]'),back=dialog.querySelector('[data-tour=back]');
  let account=null,completed=false,index=0,originalTab=null,originalFocus=null;
  const key=id=>'turni-admin-tour-v1-'+id;
  function localSeen(id){try{return localStorage.getItem(key(id))==='1'}catch{return false}}
  function markSeen(){
    completed=true;const id=account;if(!id)return;
    try{localStorage.setItem(key(id),'1')}catch{}
    // This is a personal UI preference, never a source of permissions.
    try{client.auth.updateUser?.({data:{turni_admin_tour_v1:true}})?.catch(()=>{});}catch{}
  }
  function navTarget(tab){
    const button=document.querySelector('header nav button[data-tab="'+tab+'"]');
    return button?.getClientRects().length?button:document.querySelector('[data-nav-more]');
  }
  function target(){
    const step=steps[index],nav=navTarget(step.tab);
    const chosen=document.querySelector(step.target)|| (step.tab==='plan'?document.querySelector('.empty-calendar-content button'):null);
    return chosen?.getClientRects().length?chosen:nav;
  }
  const clamp=(n,min,max)=>Math.max(min,Math.min(n,Math.max(min,max)));
  function position(scroll=false){
    if(!dialog.open)return;
    const element=target();if(!element)return;
    if(scroll)element.scrollIntoView({block:innerWidth<600?'start':'center',inline:'nearest',behavior:'instant'});
    let r=element.getBoundingClientRect();const pad=5,w=innerWidth,h=innerHeight,gap=18,margin=14;
    if(w<600&&r.height>h-panel.offsetHeight-2*margin-2*gap){const nav=navTarget(steps[index].tab);if(nav&&scroll){nav.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});r=nav.getBoundingClientRect();}}
    const left=clamp(r.left-pad,4,w-8),top=clamp(r.top-pad,4,h-8),right=clamp(r.right+pad,left+4,w-4),bottom=clamp(r.bottom+pad,top+4,h-4);
    Object.assign(spot.style,{left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
    const p=panel.getBoundingClientRect(),pw=p.width,ph=p.height;
    let x,y;
    if(bottom+gap+ph<=h-margin){x=clamp((left+right-pw)/2,margin,w-pw-margin);y=bottom+gap;}
    else if(top-gap-ph>=margin){x=clamp((left+right-pw)/2,margin,w-pw-margin);y=top-gap-ph;}
    else if(right+gap+pw<=w-margin){x=right+gap;y=clamp(top,margin,h-ph-margin);}
    else if(left-gap-pw>=margin){x=left-gap-pw;y=clamp(top,margin,h-ph-margin);}
    else{x=clamp((w-pw)/2,margin,w-pw-margin);y=clamp(h-ph-margin,margin,h-ph-margin);}
    Object.assign(panel.style,{left:x+'px',top:y+'px'});
  }
  function paint(){
    const s=steps[index];
    navigate(s.tab);
    dialog.querySelector('#tour-title').textContent=s.title;
    dialog.querySelector('#tour-body').textContent=s.body;
    dialog.querySelector('[data-tour-tip]').textContent=s.tip;
    dialog.querySelector('[data-tour-progress]').textContent=(index+1)+' di '+steps.length;
    dialog.querySelector('[data-tour-fill]').style.width=((index+1)/steps.length*100)+'%';
    back.disabled=index===0;next.textContent=index===steps.length-1?'Inizia a usare Turni':'Avanti';
    position(true);next.focus({preventScroll:true});
  }
  function finish(mark=true,restore=true){
    if(!dialog.open)return;
    if(mark)markSeen();
    dialog.close();
    if(restore&&eligible()){navigate(originalTab||'plan');window.scrollTo(0,0);const nav=navTarget(originalTab||'plan');(originalFocus?.isConnected?originalFocus:nav)?.focus({preventScroll:true});}
  }
  function start(){
    if(!account||!eligible()||dialog.open||modal.open)return;
    originalTab=document.querySelector('header nav button[aria-current="page"]')?.dataset.tab||'plan';
    originalFocus=document.activeElement;index=0;
    dialog.showModal();paint();
  }
  function offer(id,seen){
    if(account!==id){finish(false,false);account=id;completed=false;}
    completed=completed||seen===true||localSeen(id);
    if(!completed&&eligible())start();
  }
  function reset(){finish(false,false);account=null;completed=false;}
  dialog.addEventListener('click',e=>{
    const action=e.target.closest('[data-tour]')?.dataset.tour;
    if(action==='skip')finish();else if(action==='back'&&index){index--;paint();}else if(action==='next'){if(index===steps.length-1)finish();else{index++;paint();}}
  });
  dialog.addEventListener('cancel',e=>{e.preventDefault();finish();});
  window.addEventListener('resize',()=>position());
  window.addEventListener('scroll',()=>position(),{passive:true});
  const observer=new MutationObserver(()=>{if(dialog.open)position()});
  observer.observe(document.querySelector('#root'),{childList:true});
  return {start,offer,reset,interrupt:()=>finish(false,false),active:()=>dialog.open};
}
