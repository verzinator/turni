begin;
create table if not exists public.turni_organizations(
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 100)
);
create table if not exists public.turni_organization_sites(
 site_id uuid primary key references public.turni_sites(id),
 org_id uuid not null references public.turni_organizations(id)
);
create table if not exists public.turni_organization_admins(
 org_id uuid not null references public.turni_organizations(id),
 user_id uuid not null references auth.users(id), primary key(org_id,user_id)
);
create table if not exists public.turni_invitations(
 id uuid primary key default gen_random_uuid(),
 token text unique not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
 site_id uuid not null references public.turni_sites(id),
 email text not null, role text not null check(role in ('employee','manager')),
 person_id text, created_by uuid not null references auth.users(id),
 expires timestamptz not null default now()+interval '72 hours',
 used_at timestamptz, revoked_at timestamptz
);
alter table public.turni_organizations enable row level security;
alter table public.turni_organization_sites enable row level security;
alter table public.turni_organization_admins enable row level security;
alter table public.turni_invitations enable row level security;
revoke all on public.turni_organizations,public.turni_organization_sites,public.turni_organization_admins,public.turni_invitations from public,anon,authenticated;

create or replace function public.turni_org_read(p_site uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid; a boolean;
begin
 select org_id into o from public.turni_organization_sites where site_id=p_site;
 if u is null or o is null then return null; end if;
 select exists(select 1 from public.turni_organization_admins where org_id=o and user_id=u) into a;
 if not a and not exists(select 1 from public.turni_members where site_id=p_site and user_id=u) then return null; end if;
 return jsonb_build_object('admin',a,'name',(select name from public.turni_organizations where id=o),
  'sites',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.name),'[]') from public.turni_organization_sites os join public.turni_sites s on s.id=os.site_id where os.org_id=o and (a or s.id=p_site)),
  'people',(select coalesce(jsonb_agg(x order by x->>'email'),'[]') from (
    select jsonb_build_object('role','employee','user',e.user_id,'email',au.email,'person',e.person_id) x from public.turni_employee_access e join auth.users au on au.id=e.user_id where e.site_id=p_site
    union all
    select jsonb_build_object('role',case when ad.user_id is null then 'manager' else 'admin' end,'user',m.user_id,'email',au.email) from public.turni_members m join auth.users au on au.id=m.user_id left join public.turni_organization_admins ad on ad.org_id=o and ad.user_id=m.user_id where m.site_id=p_site and a
  ) t),
  'invites',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'role',i.role,'expires',i.expires) order by i.expires desc),'[]') from public.turni_invitations i where i.site_id=p_site and i.used_at is null and i.revoked_at is null and i.expires>now() and (a or i.role='employee')));
end $$;

create or replace function public.turni_org_change(p_site uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid; a boolean; sid uuid; target uuid; name_text text; addr text; r text; pid text; tok text;
begin
 select org_id into o from public.turni_organization_sites where site_id=p_site;
 if u is null or o is null then raise exception 'Organizzazione non disponibile.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('turni-org:'||o::text,0));
 select exists(select 1 from public.turni_organization_admins where org_id=o and user_id=u) into a;
 if not a and not exists(select 1 from public.turni_members where site_id=p_site and user_id=u) then raise exception 'Non hai accesso a questa sede.'; end if;
 if p_action in ('new_site','rename_site','rename_org') then
  if not a then raise exception 'Serve un amministratore.'; end if;
  name_text:=btrim(p_data->>'name');
  if name_text is null or length(name_text) not between 1 and 100 then raise exception 'Inserisci un nome valido.'; end if;
  if p_action='rename_org' then update public.turni_organizations set name=name_text where id=o;
  elsif p_action='rename_site' then update public.turni_sites set name=name_text where id=p_site;
  else
   sid:=gen_random_uuid();
   insert into public.turni_sites(id,name) values(sid,name_text);
   insert into public.turni_organization_sites values(sid,o);
   insert into public.turni_members(site_id,user_id) select sid,user_id from public.turni_organization_admins where org_id=o;
  end if;
 elsif p_action='invite' then
  addr:=lower(btrim(p_data->>'email')); r:=p_data->>'role'; pid:=p_data->>'person';
  if r is null or r not in ('employee','manager') or (r='manager' and not a) then raise exception 'Non puoi assegnare questo ruolo.'; end if;
  if addr is null or length(addr)>254 or addr !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Inserisci un indirizzo email valido.'; end if;
  if r='employee' and not exists(select 1 from public.turni_records t cross join lateral jsonb_array_elements(t.payload->'people') j where t.site_id=p_site and t.period='settings' and j->>'id'=pid and coalesce(j->>'end','9999-12-31')>=current_date::text) then raise exception 'Scegli una persona attiva in Squadra.'; end if;
  if exists(select 1 from public.turni_members m join auth.users au on au.id=m.user_id where m.site_id=p_site and lower(au.email)=addr)
  or exists(select 1 from public.turni_employee_access e join auth.users au on au.id=e.user_id where e.site_id=p_site and (lower(au.email)=addr or (r='employee' and e.person_id=pid))) then
   raise exception 'Esiste già un accesso per questa persona o email. Revocalo prima di cambiare ruolo.';
  end if;
  update public.turni_invitations set revoked_at=now() where site_id=p_site and used_at is null and revoked_at is null and (a or role='employee') and (email=addr or (r='employee' and person_id=pid));
  insert into public.turni_invitations(site_id,email,role,person_id,created_by) values(p_site,addr,r,case when r='employee' then pid end,u) returning token into tok;
  return jsonb_build_object('token',tok);
 elsif p_action='revoke_invite' then
  update public.turni_invitations set revoked_at=now() where id=(p_data->>'id')::uuid and site_id=p_site and used_at is null and revoked_at is null and (a or role='employee');
  if not found then raise exception 'Invito non disponibile.'; end if;
 elsif p_action='revoke_access' then
  target:=(p_data->>'user')::uuid;
  if exists(select 1 from public.turni_organization_admins where org_id=o and user_id=target) then raise exception 'L’accesso dell’amministratore non si revoca da qui.'; end if;
  if p_data->>'role'='manager' and a then
   delete from public.turni_members where site_id=p_site and user_id=target;
   if not found then raise exception 'Accesso non disponibile.'; end if;
   update public.turni_invitations set revoked_at=now() where site_id=p_site and created_by=target and used_at is null and revoked_at is null;
  elsif p_data->>'role'='employee' then
   delete from public.turni_employee_access where site_id=p_site and user_id=target returning person_id into pid;
   if not found then raise exception 'Accesso non disponibile.'; end if;
   update public.turni_holiday_requests set status='withdrawn',decided_at=now() where site_id=p_site and person_id=pid and status='pending';
  else raise exception 'Non puoi revocare questo accesso.'; end if;
 else raise exception 'Operazione non valida.'; end if;
 return public.turni_org_read(p_site);
end $$;

-- Only the server-side account provisioning function can look up the recipient.
create or replace function public.turni_invite_target(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('email',i.email,'creator',i.created_by,'existing',exists(select 1 from auth.users u where lower(u.email)=i.email and u.email_confirmed_at is not null))
 from public.turni_invitations i where i.token=p_token and i.expires>now() and i.used_at is null and i.revoked_at is null
$$;

create or replace function public.turni_accept_invite(p_token text)
returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid; i public.turni_invitations%rowtype;
begin
 select os.org_id into o from public.turni_invitations inv join public.turni_organization_sites os using(site_id) where inv.token=p_token;
 if u is null or o is null then raise exception 'Invito non valido.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('turni-org:'||o::text,0));
 select * into i from public.turni_invitations where token=p_token and expires>now() and used_at is null and revoked_at is null for update;
 if not found or not exists(select 1 from auth.users where id=u and lower(email)=i.email and email_confirmed_at is not null) then raise exception 'Invito scaduto, revocato o legato a un’altra email.'; end if;
 if i.role='employee' then
  if exists(select 1 from public.turni_members where site_id=i.site_id and user_id=u) or not exists(select 1 from public.turni_records t cross join lateral jsonb_array_elements(t.payload->'people') j where t.site_id=i.site_id and t.period='settings' and j->>'id'=i.person_id and coalesce(j->>'end','9999-12-31')>=current_date::text) then raise exception 'La persona non è più disponibile per questo invito.'; end if;
  insert into public.turni_employee_access(site_id,person_id,user_id) values(i.site_id,i.person_id,u) on conflict do nothing;
  if not exists(select 1 from public.turni_employee_access where site_id=i.site_id and user_id=u and person_id=i.person_id) then raise exception 'Questa persona ha già un altro accesso.'; end if;
 else
  if exists(select 1 from public.turni_employee_access where site_id=i.site_id and user_id=u) then raise exception 'Revoca prima l’accesso da dipendente.'; end if;
  insert into public.turni_members(site_id,user_id) select i.site_id,u where not exists(select 1 from public.turni_members where site_id=i.site_id and user_id=u);
 end if;
 update public.turni_invitations set used_at=now() where id=i.id;
 return i.site_id;
end $$;

-- First-time invite emails arrive through Supabase Auth and use the verified account.
create or replace function public.turni_my_invites()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('token',i.token,'site',s.name,'role',i.role) order by i.expires desc),'[]')
 from public.turni_invitations i join auth.users u on lower(u.email)=i.email
 join public.turni_sites s on s.id=i.site_id
 where u.id=auth.uid() and u.email_confirmed_at is not null and i.expires>now() and i.used_at is null and i.revoked_at is null
$$;
revoke all on function public.turni_my_invites() from public,anon,authenticated;
grant execute on function public.turni_my_invites() to authenticated;

revoke all on function public.turni_org_read(uuid),public.turni_org_change(uuid,text,jsonb),public.turni_accept_invite(text),public.turni_invite_target(text) from public,anon,authenticated;
grant execute on function public.turni_org_read(uuid),public.turni_org_change(uuid,text,jsonb),public.turni_accept_invite(text) to authenticated;
grant execute on function public.turni_invite_target(text) to service_role;
-- Keep older app builds working for unmapped sites without bypassing the new workflow.
do $$ begin
 if to_regprocedure('public.turni_holidays_change_legacy(uuid,integer,text,jsonb)') is null then
  alter function public.turni_holidays_change(uuid,int,text,jsonb) rename to turni_holidays_change_legacy;
 end if;
end $$;
revoke all on function public.turni_holidays_change_legacy(uuid,int,text,jsonb) from public,anon,authenticated;
create or replace function public.turni_holidays_change(p_site uuid,p_year int,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_action in ('link','unlink') and exists(select 1 from public.turni_organization_sites where site_id=p_site) then
  raise exception 'Gestisci gli accessi dalla sezione Organizzazione.';
 end if;
 return public.turni_holidays_change_legacy(p_site,p_year,p_action,p_data);
end $$;
revoke all on function public.turni_holidays_change(uuid,int,text,jsonb) from public,anon,authenticated;
grant execute on function public.turni_holidays_change(uuid,int,text,jsonb) to authenticated;
commit;
