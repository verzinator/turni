'use strict';
(async()=>{
  const root=document.querySelector('#invite-root'), config=window.TURNI_ARCHIVE_CONFIG;
  const params=new URLSearchParams(location.hash.slice(1)), raw=params.get('invito');
  const token=/^[a-f0-9]{64}$/.test(raw||'')?raw:null;
  if(location.hash)history.replaceState(null,'',location.pathname);
  const c=supabase.createClient(config.url,config.key,{auth:{storageKey:'turni-archive-auth',storage:sessionStorage,detectSessionInUrl:false}});
  const draw=(content)=>{root.innerHTML='<section class="card"><h1>Invito a Turni</h1>'+content+'<p role="status"></p><p><a href="./">Torna a Turni</a></p></section>';};
  const status=msg=>{root.querySelector('[role=status]').textContent=msg;};
  function form(input,button,handle){
    draw(`<form>${input}<div class="actions"><button class="primary">${button}</button></div></form>`);
    const f=root.querySelector('form');
    f.onsubmit=async e=>{e.preventDefault();const button=f.querySelector('button');button.disabled=true;status('Un momento…');
      try{await handle(new FormData(f));}catch{status('Operazione non riuscita. Riprova.');}
      if(button.isConnected)button.disabled=false;
    };
  }
  async function accept(value){
    const {error}=await c.rpc('turni_accept_invite',{p_token:value});
    if(error){status('Non riesco ad accettare l’invito. Controlla che l’email sia quella invitata e che il link non sia scaduto.');return;}
    draw('<p>Ora hai accesso alla sede. <a href="./">Apri Turni</a>.</p>');
  }
  async function list(session){
    if(!session){login();return;}
    if(token){
      draw('<p>Hai effettuato l’accesso come <strong data-email></strong>.</p><div class="actions"><button class="primary" data-accept>Accetta invito</button><button data-switch>Usa un altro account</button></div>');
      root.querySelector('[data-email]').textContent=session.user.email;
      root.querySelector('[data-accept]').onclick=async e=>{const b=e.target;b.disabled=true;await accept(token);b.disabled=false;};
      root.querySelector('[data-switch]').onclick=async()=>{await c.auth.signOut({scope:'local'});login();};
    }else{
      const {data,error}=await c.rpc('turni_my_invites');
      draw('<p>Scegli a quale sede accedere.</p><div data-options class="actions"></div>');
      if(error||!data?.length){status('Non ci sono inviti in attesa per questo account.');return;}
      for(const row of data){
        const b=document.createElement('button');b.textContent=row.site+' · '+(row.role==='manager'?'Responsabile':'Dipendente');
        b.onclick=async()=>{b.disabled=true;await accept(row.token);b.disabled=false;};root.querySelector('[data-options]').append(b);
      }
    }
  }
  function login(){form('<label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label>','Accedi',async f=>{
    const {data,error}=await c.auth.signInWithPassword({email:String(f.get('email')).trim(),password:String(f.get('password'))});
    if(error){status('Controlla email e password. Se non hai ancora un account, chiedi l’invito via email.');return;}await list(data.session);
  });}
  if(params.get('type')==='invite'&&params.has('access_token')&&params.has('refresh_token')){
    const {data,error}=await c.auth.setSession({access_token:params.get('access_token'),refresh_token:params.get('refresh_token')});
    if(error||!data.session){draw('<p>Il link non è più valido. Chiedi un nuovo invito.</p>');return;}
    form('<p>Scegli una password di almeno 12 caratteri.</p><label>Nuova password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="72" required></label>','Imposta password',async f=>{
      const result=await c.auth.updateUser({password:String(f.get('password'))});
      if(result.error){status('Password non salvata. Prova con una password diversa.');return;}await list(result.data.user?{user:result.data.user}:null);
    });
  }else if(params.has('error'))draw('<p>Il link non è più valido. Chiedi un nuovo invito.</p>');
  else {const {data}=await c.auth.getSession();await list(data.session);}
})().catch(()=>{document.querySelector('#invite-root [role=status]').textContent='Invito non disponibile. Riprova più tardi.';});
