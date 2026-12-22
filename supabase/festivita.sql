begin;
create table if not exists public.turni_employee_access (
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 person_id text not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 primary key(site_id,person_id), unique(site_id,user_id)
);
create table if not exists public.turni_holiday_limits (
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 year int not null check(year between 2020 and 2099),
 quota int not null check(quota between 0 and 366),
 primary key(site_id,year)
);
create table if not exists public.turni_custom_holidays (
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 day date not null, name text not null check(char_length(name) between 1 and 80),
 primary key(site_id,day)
);
create table if not exists public.turni_holiday_requests (
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 person_id text not null, day date not null, holiday text not null,
 status text not null check(status in ('pending','approved','declined','withdrawn','revoked')),
 created_at timestamptz not null default now(), decided_at timestamptz,
 primary key(site_id,person_id,day)
);
alter table public.turni_employee_access enable row level security;
alter table public.turni_holiday_limits enable row level security;
alter table public.turni_custom_holidays enable row level security;
alter table public.turni_holiday_requests enable row level security;
revoke all on public.turni_employee_access,public.turni_holiday_limits,public.turni_custom_holidays,public.turni_holiday_requests from public,anon,authenticated;

create or replace function public.turni_national_holidays(y int)
returns table(day date,name text) language sql immutable set search_path = '' as $$
 with a as (select y%19 a,y/100 b,y%100 c), h as (
 select a,b,c,(19*a+b-b/4-(b-(b+8)/25+1)/3+15)%30 h from a
 ), l as (select a,h,(32+2*(b%4)+2*(c/4)-h-c%4)%7 l from h),
 easter as (select h+l-7*((a+11*h+22*l)/451)+114 s from l)
 select make_date(y,m,d),n from (values (1,1,'Capodanno'),(1,6,'Epifania'),(4,25,'Liberazione'),(5,1,'Festa dei lavoratori'),(6,2,'Festa della Repubblica'),(8,15,'Ferragosto'),(10,4,'San Francesco d’Assisi'),(11,1,'Ognissanti'),(12,8,'Immacolata'),(12,25,'Natale'),(12,26,'Santo Stefano')) f(m,d,n)
 where m<>10 or y>=2026
 union all select make_date(y,s/31,s%31+1)+v.offset_day,v.name from easter cross join (values (0,'Pasqua'),(1,'Pasquetta')) v(offset_day,name);
$$;
revoke all on function public.turni_national_holidays(int) from public,anon,authenticated;

-- The caller can see only their own request data unless they are a manager of this site.
create or replace function public.turni_holidays_read(p_site uuid, p_year int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid:=auth.uid(); manager boolean; pid text; result jsonb;
begin
 if u is null or p_year is null or p_year not between 2020 and 2099 then raise exception 'Accesso non disponibile.'; end if;
 if p_site is null then
   select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.name),'[]') into result
   from public.turni_employee_access e join public.turni_sites s on s.id=e.site_id where e.user_id=u;
   return result;
 end if;
 -- Existing membership and roster policies remain unchanged.
 select exists(select 1 from public.turni_members m where m.site_id=p_site and m.user_id=u) into manager;
 if not manager then select e.person_id into pid from public.turni_employee_access e where e.site_id=p_site and e.user_id=u; end if;
 if not manager and pid is null then raise exception 'Accesso non disponibile.'; end if;
 return jsonb_build_object(
   'manager',manager,
   'quota',(select quota from public.turni_holiday_limits where site_id=p_site and year=p_year),
   'holidays',(select coalesce(jsonb_agg(to_jsonb(d) order by d.day),'[]') from (
     select n.day,n.name,false as custom from public.turni_national_holidays(p_year) n
     union all select c.day,c.name,true from public.turni_custom_holidays c where c.site_id=p_site and extract(year from c.day)=p_year
   ) d),
   'requests',(select coalesce(jsonb_agg(jsonb_build_object('person_id',r.person_id,'day',r.day,'holiday',r.holiday,'status',r.status) order by r.day,r.created_at),'[]')
     from public.turni_holiday_requests r where r.site_id=p_site and (manager or r.person_id=pid) and extract(year from r.day)=p_year),
   'approved',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('person_id',r.person_id,'day',r.day)),'[]') from public.turni_holiday_requests r where r.site_id=p_site and r.status='approved') else '[]'::jsonb end,
   'linked',case when manager then (select coalesce(jsonb_agg(e.person_id),'[]') from public.turni_employee_access e where e.site_id=p_site) else '[]'::jsonb end
 );
end;
$$;

create or replace function public.turni_holidays_change(p_site uuid,p_year int,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 u uuid:=auth.uid(); manager boolean; pid text; d date; n text;
 v_user uuid; quota_n int; saved jsonb; person jsonb; old_status text;
 today date:=(now() at time zone 'Europe/Rome')::date;
begin
 if u is null or p_site is null or p_year is null or p_year not between 2020 and 2099 then raise exception 'Operazione non disponibile.'; end if;
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(p_site::text));
 select exists(select 1 from public.turni_members m where m.site_id=p_site and m.user_id=u) into manager;
 if p_action in ('request','withdraw') then
   select e.person_id into pid from public.turni_employee_access e where e.site_id=p_site and e.user_id=u;
   if pid is null then raise exception 'Nessun profilo dipendente collegato.'; end if;
 elsif manager then
   pid:=p_data->>'person_id';
 else raise exception 'Solo il responsabile può farlo.';
 end if;
 if p_action in ('custom','request','withdraw','approve','decline','revoke') then
   d:=(p_data->>'day')::date;
   if d is null or extract(year from d)<>p_year then raise exception 'Controlla la data.'; end if;
 end if;
 if p_action in ('link','request','approve') then
   if pid is null or pid !~ '^[A-Za-z0-9_-]{1,60}$' then raise exception 'Seleziona un dipendente.'; end if;
   select j into person from public.turni_records t cross join lateral jsonb_array_elements(t.payload->'people') j
   where t.site_id=p_site and t.period='settings' and j->>'id'=pid limit 1;
   if person is null or (coalesce(person->>'end','')<>'' and (person->>'end')<coalesce(d,today)::text) then raise exception 'La persona non fa parte della squadra per questa data.'; end if;
 end if;
 if p_action='quota' then
   if p_data->>'quota' is null then delete from public.turni_holiday_limits where site_id=p_site and year=p_year;
   else
     quota_n:=(p_data->>'quota')::int;
     if quota_n not between 0 and 366 then raise exception 'Usa un numero da 0 a 366.'; end if;
     insert into public.turni_holiday_limits values(p_site,p_year,quota_n) on conflict(site_id,year) do update set quota=excluded.quota;
   end if;
 elsif p_action='custom' then
   n:=trim(p_data->>'name');
   if n is null or char_length(n) not between 1 and 80 or d<today then raise exception 'Inserisci un nome e una data non passata.'; end if;
   if exists(select 1 from public.turni_national_holidays(p_year) h where h.day=d) then
     raise exception 'Questa data è già una festività nazionale.';
   end if;
   insert into public.turni_custom_holidays values(p_site,d,n) on conflict(site_id,day) do nothing;
   if not found then raise exception 'Hai già aggiunto una festività in questa data.'; end if;
 elsif p_action='link' then
   select id into v_user from auth.users where lower(email)=lower(trim(p_data->>'email')) and email_confirmed_at is not null;
   if v_user is null then raise exception 'Non trovo un account confermato per questa email.'; end if;
   if exists(select 1 from public.turni_members m where m.site_id=p_site and m.user_id=v_user) then raise exception 'Questo account è già responsabile della sede.'; end if;
   insert into public.turni_employee_access values(p_site,pid,v_user) on conflict do nothing;
   if not found then raise exception 'Questo dipendente o account è già collegato.'; end if;
 elsif p_action='unlink' then
   delete from public.turni_employee_access where site_id=p_site and person_id=pid;
   update public.turni_holiday_requests set status='withdrawn',decided_at=now() where site_id=p_site and person_id=pid and status='pending';
 elsif p_action='request' then
   if d<today then raise exception 'La data è già passata.'; end if;
   select h.name into n from public.turni_national_holidays(p_year) h where h.day=d;
   if n is null then select c.name into n from public.turni_custom_holidays c where c.site_id=p_site and c.day=d; end if;
   if n is null then raise exception 'Questa data non è tra le festività della sede.'; end if;
   insert into public.turni_holiday_requests(site_id,person_id,day,holiday,status) values(p_site,pid,d,n,'pending')
   on conflict(site_id,person_id,day) do update set status='pending',created_at=now(),decided_at=null
   where turni_holiday_requests.status='withdrawn';
   if not found then raise exception 'Hai già una richiesta per questa data.'; end if;
 elsif p_action in ('approve','decline','withdraw','revoke') then
   select r.status into old_status from public.turni_holiday_requests r where r.site_id=p_site and r.day=d and r.person_id=pid;
   if old_status is distinct from (case when p_action='revoke' then 'approved' else 'pending' end) then raise exception 'Lo stato è cambiato. Aggiorna le richieste.'; end if;
   if p_action='approve' then
     if d<today then raise exception 'La data è già passata.'; end if;
     select quota into quota_n from public.turni_holiday_limits where site_id=p_site and year=p_year;
     if quota_n is not null and (select count(*) from public.turni_holiday_requests r where r.site_id=p_site and r.person_id=pid and extract(year from r.day)=p_year and r.status='approved') >= quota_n then raise exception 'Limite annuale raggiunto per questa persona.'; end if;
     select t.payload #> array['plan',d::text,pid] into saved from public.turni_records t where t.site_id=p_site and t.period=to_char(d,'YYYY-MM');
     if coalesce(saved->>'t','')<>'' or coalesce(saved->>'leave','0') not in ('0','') or saved->>'absence'='true' then raise exception 'Quel giorno contiene già un turno, ferie o un’assenza. Sistemalo nel calendario prima di approvare.'; end if;
   end if;
   if p_action='revoke' and d<today then raise exception 'Non puoi revocare un riposo già passato.'; end if;
   update public.turni_holiday_requests set status=case p_action when 'approve' then 'approved' when 'decline' then 'declined' when 'revoke' then 'revoked' else 'withdrawn' end,decided_at=now()
   where site_id=p_site and person_id=pid and day=d;
 else raise exception 'Operazione non disponibile.';
 end if;
 return public.turni_holidays_read(p_site,p_year);
end;
$$;

create or replace function public.turni_holidays_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(new.site_id::text));
 if new.period<>'settings' and exists(
   select 1 from public.turni_holiday_requests r
   where r.site_id=new.site_id and r.status='approved' and to_char(r.day,'YYYY-MM')=new.period
   and (coalesce(new.payload #>> array['plan',r.day::text,r.person_id,'t'],'')<>''
   or coalesce(new.payload #>> array['plan',r.day::text,r.person_id,'leave'],'0') not in ('0','')
   or new.payload #>> array['plan',r.day::text,r.person_id,'absence']='true')
 ) then raise exception 'Quel giorno ha un riposo approvato. Aggiorna il calendario.'; end if;
 return new;
end;
$$;
drop trigger if exists turni_holidays_guard on public.turni_records;
create trigger turni_holidays_guard before insert or update on public.turni_records for each row execute function public.turni_holidays_guard();
revoke all on function public.turni_holidays_guard() from public,anon,authenticated;
revoke all on function public.turni_holidays_read(uuid,int),public.turni_holidays_change(uuid,int,text,jsonb) from public,anon,authenticated;
grant execute on function public.turni_holidays_read(uuid,int),public.turni_holidays_change(uuid,int,text,jsonb) to authenticated;
commit;
