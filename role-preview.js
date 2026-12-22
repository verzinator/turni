'use strict';
// This preview uses the employee renderers with an in-memory client. It has no archive credentials.
function makeRolePreview({header,managerRoot,say}) {
  const nav=header.querySelector('nav');
  const extraNav=document.createElement('nav');
  extraNav.setAttribute('aria-label','Sezioni in anteprima');
  extraNav.innerHTML='<button type="button" data-preview-tab="published">I miei turni</button><button type="button" data-preview-tab="holidays">Festività</button>';
  extraNav.hidden=true;
  nav.after(extraNav);
  const surface=document.createElement('main');
  surface.id='role-preview';
  surface.hidden=true;
  surface.innerHTML='<div class="role-preview-notice"><strong>Anteprima dipendente</strong><span>Dati di esempio. Le modifiche non vengono salvate nell’archivio.</span></div><div data-preview-content></div>';
  managerRoot.after(surface);
  const content=surface.querySelector('[data-preview-content]');
  const requests=new Map();
  const site={id:'preview-only',name:'Sede di esempio',employee:true};
  let active=false, tab='published';
  function paint() {
    if(!active)return;
    for(const b of extraNav.querySelectorAll('button')){
      if(b.dataset.previewTab===tab)b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    content.innerHTML=tab==='holidays'?holidays.markup():publication.markup();
  }
  const holidaysFor=year=>[['01-01','Capodanno'],['01-06','Epifania'],['04-25','Festa della Liberazione'],['05-01','Festa dei lavoratori'],['06-02','Festa della Repubblica'],['08-15','Ferragosto'],['11-01','Ognissanti'],['12-08','Immacolata Concezione'],['12-25','Natale'],['12-26','Santo Stefano']].map(([d,name])=>({day:year+'-'+d,name,custom:false}));
  function holidayData(year) {
    return {quota:3,holidays:holidaysFor(year),requests:[...requests.values()].filter(r=>r.day.startsWith(year+'-')),approved:[],linked:[]};
  }
  function exampleMonth(period) {
    const roster={demo01:'Giulia Demo',demo02:'Sara Demo',demo03:'Luca Demo'};
    const shared={demo01:{},demo02:{},demo03:{}};
    const mine={}, changes={};
    for(const [i,d] of days(period).entries()){
      if(i%7===1||i%7===5)mine[d]={type:'rest'};
      else if(i%7===2){mine[d]={type:'work',time:'10:00-18:00'};shared.demo01[d]='10:00-18:00';}
      else {mine[d]={type:'work',time:'09:00-13:00 + 14:00-18:00'};shared.demo01[d]='09:00-13:00 + 14:00-18:00';}
      if(i%7!==2)shared.demo02[d]='12:00-19:00';
      if(i%7!==0&&i%7!==6)shared.demo03[d]='09:00-15:00';
      if(i===2)changes[d]={type:'work',time:'09:00-17:00'};
    }
    return {published_at:period+'-01T10:00:00Z',mine,changes,roster,shared};
  }
  const client={rpc:async (name,args)=>{
    if(name==='turni_publication_read')return {data:exampleMonth(args.p_period)};
    if(name==='turni_holidays_read')return {data:holidayData(args.p_year)};
    if(name==='turni_holidays_change'){
      const d=args.p_data.day;
      const item=holidaysFor(args.p_year).find(h=>h.day===d);
      if(!active||!item||!['request','withdraw'].includes(args.p_action))return {error:true};
      const status=args.p_action==='request'?'pending':'withdrawn';
      requests.set(d,{day:d,holiday:item.name,status,person_id:'demo01'});
      return {data:holidayData(args.p_year)};
    }
    return {error:true};
  }};
  const safeSay=()=>{if(active)say('Modifica simulata, non salvata.');};
  const realModal=document.createElement('dialog');
  // Employee preview controls do not need a dialog, and must never use the manager's dialog.
  const publication=makePublication({client,root:content,modal:realModal,say:safeSay,ready:()=>active,redraw:paint});
  const holidays=makeHolidays({client,root:content,modal:realModal,say:safeSay,ready:()=>active,redraw:paint,roster:()=>[]});
  extraNav.addEventListener('click',e=>{
    const button=e.target.closest('[data-preview-tab]');if(!active||!button)return;
    tab=button.dataset.previewTab;paint();
  });
  function enter(){
    if(active)return;
    active=true;tab='published';requests.clear();
    managerRoot.hidden=true;nav.hidden=true;
    surface.hidden=false;extraNav.hidden=false;
    publication.open(site);holidays.open(site,false);paint();
  }
  function exit(){
    if(!active)return;
    active=false;publication.reset();holidays.reset();requests.clear();content.replaceChildren();
    surface.hidden=true;extraNav.hidden=true;managerRoot.hidden=false;nav.hidden=false;
  }
  return {enter,exit,active:()=>active};
}
