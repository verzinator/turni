begin;
create table if not exists public.turni_transfers(
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null references public.turni_organizations(id),
 origin uuid not null references public.turni_sites(id),
 destination uuid not null references public.turni_sites(id),
 person_id text not null,
 day date not null,
 person_name text not null,
 shift text not null,
 original jsonb not null,
 status text not null default 'pending' check(status in ('pending','active','cancelled')),
 created_at timestamptz not null default now(), check(origin<>destination)
);
create unique index if not exists turni_transfers_live_day on public.turni_transfers(origin,person_id,day) where status in ('pending','active');
create index if not exists turni_transfers_destination on public.turni_transfers(destination,day) where status='active';
alter table public.turni_transfers enable row level security;
revoke all on public.turni_transfers from public,anon,authenticated;

create or replace function public.turni_transfer_read(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid;
begin
 if u is null or not exists(select 1 from public.turni_members where site_id=p_site and user_id=u) then return null; end if;
 select org_id into o from public.turni_organization_sites where site_id=p_site;
 if o is null then return null; end if;
 return jsonb_build_object(
 'sites',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'edit',exists(select 1 from public.turni_members m where m.site_id=s.id and m.user_id=u)) order by s.name),'[]') from public.turni_organization_sites os join public.turni_sites s on s.id=os.site_id where os.org_id=o and s.id<>p_site),
 'rows',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'day',t.day,'person',t.person_name,'person_id',case when t.origin=p_site then t.person_id end,
 'shift',t.shift,'status',t.status,'origin',a.name,'destination',b.name,'outbound',t.origin=p_site,
 'can_approve',exists(select 1 from public.turni_members m where m.user_id=u and m.site_id=case when t.origin=p_site then t.destination else t.origin end)) order by t.day,t.created_at),'[]')
 from public.turni_transfers t join public.turni_sites a on a.id=t.origin join public.turni_sites b on b.id=t.destination
 where t.org_id=o and (t.origin=p_site or t.destination=p_site) and t.status<>'cancelled' and t.day>=current_date-90));
end $$;

create or replace function public.turni_transfer_change(p_site uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid; t public.turni_transfers%rowtype; a uuid; b uuid; d date; period_key text;
 pid text; local_name text; remote_name text; src jsonb; dst jsonb; cell jsonb; tx_id uuid;
 settings jsonb; person jsonb; other_pid text; guest_id text; srev uuid;
begin
 select org_id into o from public.turni_organization_sites where site_id=p_site;
 if u is null or o is null then raise exception 'Sede non disponibile.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('turni-org:'||o::text,0));
 if not exists(select 1 from public.turni_members where site_id=p_site and user_id=u) then raise exception 'Non gestisci questa sede.'; end if;
 if p_action='request' then
  a:=p_site; b:=(p_data->>'destination')::uuid; d:=(p_data->>'day')::date; pid:=p_data->>'person';
  if a=b or not exists(select 1 from public.turni_organization_sites where site_id=b and org_id=o) then raise exception 'Scegli una sede della stessa azienda.'; end if;
  if pid is null or pid !~ '^[A-Za-z0-9_-]{1,60}$' or d is null or d < (now() at time zone 'Europe/Rome')::date or d>=date '2100-01-01' then raise exception 'Scegli un turno di oggi o futuro.'; end if;
 else
  tx_id:=(p_data->>'id')::uuid;
  select * into t from public.turni_transfers where id=tx_id and org_id=o and (origin=p_site or destination=p_site) and status<>'cancelled' for update;
  if not found then raise exception 'Cambio sede non disponibile.'; end if;
  a:=t.origin;b:=t.destination;d:=t.day;pid:=t.person_id;
  if d < (now() at time zone 'Europe/Rome')::date then raise exception 'Un cambio sede passato resta nello storico.'; end if;
 end if;
 -- All mutations use the same per-site locks as holidays and publication, in stable order.
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(least(a,b)::text));
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(greatest(a,b)::text));
 period_key:=to_char(d,'YYYY-MM');
 select payload,revision into src,srev from public.turni_records where site_id=a and period=period_key for update;
 cell:=src#>array['plan',d::text,pid];
 if p_action='request' then
  if srev is distinct from (p_data->>'revision')::uuid then raise exception 'Il calendario è cambiato. Aggiorna la sede prima di riprovare.'; end if;
  if cell is null or coalesce(cell->>'t','')='' or cell->>'absence'='true' or cell ? 'transfer' then raise exception 'Il giorno deve avere un turno locale già salvato.'; end if;
  select j into person from public.turni_records s cross join lateral jsonb_array_elements(s.payload->'people') j where s.site_id=a and s.period='settings' and j->>'id'=pid;
  if person is null or coalesce(person->>'end','9999-12-31')<d::text then raise exception 'Persona non attiva in quella data.'; end if;
  if exists(select 1 from public.turni_transfers where origin=a and person_id=pid and day=d and status in ('pending','active')) then raise exception 'C’è già un cambio sede per quel giorno.'; end if;
  insert into public.turni_transfers(org_id,origin,destination,person_id,day,person_name,shift,original)
  values(o,a,b,pid,d,left(person->>'name',60),left(cell->>'t',100),cell) returning id into tx_id;
  if p_data->>'apply' is distinct from 'true' then return jsonb_build_object('pending',true,'id',tx_id); end if;
  select * into t from public.turni_transfers where id=tx_id;
  p_action:='approve';
 end if;
 if p_action='cancel' and t.status='pending' then
  update public.turni_transfers set status='cancelled' where id=tx_id;
  return jsonb_build_object('pending',false,'request_only',true);
 end if;
 if not exists(select 1 from public.turni_members where site_id=a and user_id=u)
    or not exists(select 1 from public.turni_members where site_id=b and user_id=u) then raise exception 'Serve un responsabile con accesso a entrambe le sedi.'; end if;
 select name into local_name from public.turni_sites where id=a;
 select name into remote_name from public.turni_sites where id=b;
 select payload into dst from public.turni_records where site_id=b and period=period_key for update;
 guest_id:='ospite-'||tx_id::text;
 if p_action='approve' and t.status='pending' then
  if not exists(select 1 from public.turni_records r cross join lateral jsonb_array_elements(r.payload->'people') j where r.site_id=a and r.period='settings' and j->>'id'=pid and coalesce(j->>'end','9999-12-31')>=d::text) then raise exception 'Persona non attiva nella sede di partenza.'; end if;
  if cell is distinct from t.original then raise exception 'Il turno di partenza è cambiato. Annulla e crea una nuova richiesta.'; end if;
  if exists(select 1 from public.turni_holiday_requests where site_id=a and person_id=pid and day=d and status='approved') then raise exception 'Il giorno è già un riposo approvato.'; end if;
  select e2.person_id into other_pid from public.turni_employee_access e1 join public.turni_employee_access e2 on e1.user_id=e2.user_id where e1.site_id=a and e1.person_id=pid and e2.site_id=b;
  if other_pid is not null and (coalesce(dst#>>array['plan',d::text,other_pid,'t'],'')<>'' or exists(select 1 from public.turni_holiday_requests where site_id=b and person_id=other_pid and day=d and status='approved')) then raise exception 'Questa persona ha già un turno o un riposo approvato nella sede di arrivo.'; end if;
  if exists(select 1 from public.turni_transfers z join public.turni_employee_access e on e.site_id=z.origin and e.person_id=z.person_id join public.turni_employee_access mine on mine.user_id=e.user_id and mine.site_id=a and mine.person_id=pid where z.id<>tx_id and z.day=d and z.status='active') then raise exception 'È già presente un altro cambio sede per questa persona.'; end if;
  src:=jsonb_set(src,array['plan',d::text,pid],cell||jsonb_build_object('locked',true,'transfer',tx_id,'away',remote_name));
  dst:=coalesce(dst,'{"plan":{}}'::jsonb);
  dst:=jsonb_set(dst,array['plan',d::text],coalesce(dst#>array['plan',d::text],'{}')||jsonb_build_object(guest_id,jsonb_build_object('t',t.shift,'locked',true,'transfer',tx_id,'guest',t.person_name,'fromSite',local_name)));
  update public.turni_transfers set status='active' where id=tx_id;
 elsif p_action='cancel' and t.status='active' then
  src:=jsonb_set(src,array['plan',d::text,pid],t.original);
  dst:=dst #- array['plan',d::text,guest_id];
  update public.turni_transfers set status='cancelled' where id=tx_id;
 else raise exception 'Operazione non più disponibile.';
 end if;
 update public.turni_records set payload=src,revision=gen_random_uuid(),updated_at=now() where site_id=a and period=period_key;
 insert into public.turni_records(site_id,period,payload,revision) values(b,period_key,dst,gen_random_uuid())
 on conflict(site_id,period) do update set payload=excluded.payload,revision=excluded.revision,updated_at=now();
 return jsonb_build_object('pending',false,'id',tx_id);
end $$;

create or replace function public.turni_transfer_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare t public.turni_transfers%rowtype; c jsonb; blocked_pid text;
begin
 if (case when tg_op='DELETE' then old.period else new.period end)='settings' then return case when tg_op='DELETE' then old else new end; end if;
 for t in select * from public.turni_transfers x where x.status='active'
   and to_char(x.day,'YYYY-MM')=(case when tg_op='DELETE' then old.period else new.period end)
   and (x.origin=(case when tg_op='DELETE' then old.site_id else new.site_id end) or x.destination=(case when tg_op='DELETE' then old.site_id else new.site_id end))
 loop
  if tg_op='DELETE' then raise exception 'Annulla prima il cambio sede.'; end if;
  c:=new.payload#>array['plan',t.day::text,case when t.origin=new.site_id then t.person_id else 'ospite-'||t.id::text end];
  if c->>'transfer' is distinct from t.id::text or c->>'t' is distinct from t.shift or c->>'locked' is distinct from 'true' or
      (t.origin=new.site_id and (coalesce(c->>'away','')='' or c ? 'guest')) or
      (t.destination=new.site_id and (c->>'guest' is distinct from t.person_name or c ? 'away'))
  then raise exception 'Il turno è un cambio sede. Apri Cambi sede prima di modificarlo.'; end if;
  if t.destination=new.site_id then
   select e2.person_id into blocked_pid from public.turni_employee_access e1 join public.turni_employee_access e2 on e1.user_id=e2.user_id where e1.site_id=t.origin and e1.person_id=t.person_id and e2.site_id=t.destination;
   if blocked_pid is not null and coalesce(new.payload#>>array['plan',t.day::text,blocked_pid,'t'],'')<>'' then raise exception 'La persona è già in turno come ospite.'; end if;
  end if;
 end loop;
 if tg_op='DELETE' then return old; end if;
 if exists(select 1 from jsonb_each(coalesce(new.payload->'plan','{}'::jsonb)) d cross join lateral jsonb_each(d.value) z
   where (z.value ? 'transfer' or z.value ? 'away' or z.value ? 'guest') and not exists(select 1 from public.turni_transfers x where x.id::text=z.value->>'transfer' and x.status='active' and x.day::text=d.key and
   ((x.origin=new.site_id and x.person_id=z.key) or (x.destination=new.site_id and 'ospite-'||x.id::text=z.key))))
 then raise exception 'Il cambio sede è stato aggiornato. Ricarica il calendario.'; end if;
 return new;
end $$;
drop trigger if exists turni_transfer_guard on public.turni_records;
create trigger turni_transfer_guard before insert or update or delete on public.turni_records for each row execute function public.turni_transfer_guard();
revoke all on function public.turni_transfer_guard(),public.turni_transfer_read(uuid),public.turni_transfer_change(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.turni_transfer_read(uuid),public.turni_transfer_change(uuid,text,jsonb) to authenticated;

create or replace function public.turni_publication_publish(p_site uuid,p_period text,p_revision uuid,p_last timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 u uuid:=auth.uid(); revision_id uuid; p jsonb; team jsonb;
 prior public.turni_publications; names jsonb; entries_now jsonb; delta jsonb; d0 date; stamp timestamptz:=clock_timestamp();
begin
 if u is null or p_site is null or p_period is null or p_period !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' or
    not exists(select 1 from public.turni_members m where m.site_id=p_site and m.user_id=u) then raise exception 'Solo il responsabile della sede può pubblicare.'; end if;
 -- Same lock as the draft-record write guard and holiday approval.
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(p_site::text));
 select t.revision,t.payload->'plan' into revision_id,p from public.turni_records t where t.site_id=p_site and t.period=p_period;
 if p is null or p='{}' or jsonb_typeof(p)<>'object' then raise exception 'Salva almeno un giorno nel calendario prima di pubblicare.'; end if;
 if revision_id is distinct from p_revision then raise exception 'La bozza è cambiata. Aggiorna i turni prima di pubblicare.'; end if;
 select payload->'people' into team from public.turni_records t where t.site_id=p_site and t.period='settings';
 if team is null or jsonb_typeof(team)<>'array' then team:='[]'; end if;
 select * into prior from public.turni_publications q where q.site_id=p_site and q.period=p_period;
 if prior.published_at is distinct from p_last then raise exception 'Un altro responsabile ha pubblicato. Riapri il riepilogo prima di continuare.'; end if;
 d0:=(p_period||'-01')::date;
 with people as (
   select t->>'id' as id,left(t->>'name',60) as name,nullif(t->>'end','') as until_day
   from jsonb_array_elements(team) t
   where t->>'id' ~ '^[A-Za-z0-9_-]{1,60}$' and coalesce(t->>'name','')<>''
   and (coalesce(t->>'end','9999-12-31')>=d0::text or exists(
        select 1 from jsonb_each(p) day
        where day.key like p_period||'-%' and coalesce(day.value->(t->>'id')->>'t','')<>''
   ))
   union all select 'ospite-'||t.id::text,t.person_name,t.day::text from public.turni_transfers t where t.destination=p_site and t.status='active' and to_char(t.day,'YYYY-MM')=p_period
 ), days as (
   select d0+i as day from generate_series(0,extract(day from d0+interval '1 month - 1 day')::int-1) i
 ), cells as (
   select e.id,e.name,d.day,p->d.day::text->e.id as c,hol.person_id is not null as off
   from people e cross join days d left join public.turni_holiday_requests hol
     on hol.site_id=p_site and hol.person_id=e.id and hol.day=d.day and hol.status='approved'
   where (e.until_day is null or d.day::text<=e.until_day or coalesce(p->d.day::text->e.id->>'t','')<>'')
     and (p ? d.day::text or hol.person_id is not null)
 ), per_person as (
   select id,jsonb_object_agg(day::text,
     case when off then jsonb_build_object('type','approved')
       when c ? 'away' then jsonb_build_object('type','away','time',left(c->>'t',100),'site',left(c->>'away',100))
       when coalesce(c->>'t','')<>'' then jsonb_build_object('type','work','time',left(c->>'t',100))
       when coalesce(c->>'leave','0') not in ('','0') then jsonb_build_object('type','leave')
       when c->>'absence'='true' then jsonb_build_object('type','absence')
       else jsonb_build_object('type','rest') end) as schedule
   from cells group by id
 )
 select (select coalesce(jsonb_object_agg(id,name),'{}') from people),
        (select coalesce(jsonb_object_agg(id,schedule),'{}') from per_person)
 into names,entries_now;
 if (names='{}' or entries_now='{}') and prior.published_at is null then raise exception 'Non ci sono turni da pubblicare per questo mese.'; end if;
 if prior.entries=entries_now and prior.roster=names then return jsonb_build_object('published_at',prior.published_at,'unchanged',true); end if;
 if prior.published_at is not null then
   with changed as (
    select person.key as id, day.d, prior.entries->person.key->day.d as was,
      entries_now->person.key->day.d as current
    from jsonb_each(names) person cross join lateral (
      select key as d from jsonb_each(coalesce(prior.entries->person.key,'{}'))
      union select key as d from jsonb_each(coalesce(entries_now->person.key,'{}'))
    ) day
   ), changes_for_person as (
    select id,jsonb_object_agg(d,coalesce(was,'null'::jsonb)) as days from changed where was is distinct from current group by id
   )
   select coalesce(jsonb_object_agg(id,days),'{}') into delta from changes_for_person;
 end if;
 insert into public.turni_publications(site_id,period,published_at,roster,entries,changes)
 values(p_site,p_period,stamp,names,entries_now,coalesce(delta,'{}'))
 on conflict(site_id,period) do update set published_at=excluded.published_at,roster=excluded.roster,entries=excluded.entries,changes=excluded.changes;
 return jsonb_build_object('published_at',stamp,'unchanged',false);
end;
$$;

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
  'invites',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'role',i.role,'expires',i.expires,'person',i.person_id) order by i.expires desc),'[]') from public.turni_invitations i where i.site_id=p_site and i.used_at is null and i.revoked_at is null and i.expires>now() and (a or i.role='employee')));
end $$;

commit;
