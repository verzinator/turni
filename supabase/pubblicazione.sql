begin;
create table if not exists public.turni_publications (
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 period text not null check(period ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'),
 published_at timestamptz not null default statement_timestamp(),
 roster jsonb not null, entries jsonb not null, changes jsonb not null default '{}',
 primary key (site_id,period)
);
alter table public.turni_publications enable row level security;
revoke all on public.turni_publications from public,anon,authenticated;

create or replace function public.turni_publication_read(p_site uuid,p_period text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
 u uuid:=auth.uid(); pid text; snapshot public.turni_publications; shared jsonb;
begin
 if u is null or p_site is null or p_period is null or p_period !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' then raise exception 'Calendario non disponibile.'; end if;
 if exists(select 1 from public.turni_members m where m.site_id=p_site and m.user_id=u) then
   return jsonb_build_object('published_at',(select q.published_at from public.turni_publications q where q.site_id=p_site and q.period=p_period));
 end if;
 select e.person_id into pid from public.turni_employee_access e where e.site_id=p_site and e.user_id=u;
 if pid is null then raise exception 'Calendario non disponibile.'; end if;
 select * into snapshot from public.turni_publications q where q.site_id=p_site and q.period=p_period;
 if not found or not (snapshot.roster ? pid) then return jsonb_build_object('published_at',null); end if;
 -- Staff can see names and published working times for their own site only.
 -- Leave, absence, approved holiday, and any non-working entry are indistinguishable in the site calendar.
 select coalesce(jsonb_object_agg(d.id, d.shifts),'{}') into shared from (
   select person.key as id,coalesce((select jsonb_object_agg(day.key,day.value->>'time')
     from jsonb_each(person.value) day where day.value->>'type'='work'),'{}') shifts
   from jsonb_each(snapshot.entries) person
 ) d;
 return jsonb_build_object('published_at',snapshot.published_at,
   'mine',coalesce(snapshot.entries->pid,'{}'),'changes',coalesce(snapshot.changes->pid,'{}'),
   'roster',snapshot.roster,'shared',shared);
end;
$$;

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
 if team is null or jsonb_typeof(team)<>'array' then raise exception 'Prima aggiungi almeno una persona alla squadra.'; end if;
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
       when coalesce(c->>'t','')<>'' then jsonb_build_object('type','work','time',left(c->>'t',100))
       when coalesce(c->>'leave','0') not in ('','0') then jsonb_build_object('type','leave')
       when c->>'absence'='true' then jsonb_build_object('type','absence')
       else jsonb_build_object('type','rest') end) as schedule
   from cells group by id
 )
 select (select coalesce(jsonb_object_agg(id,name),'{}') from people),
        (select coalesce(jsonb_object_agg(id,schedule),'{}') from per_person)
 into names,entries_now;
 if names='{}' or entries_now='{}' then raise exception 'Non ci sono turni da pubblicare per questo mese.'; end if;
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
revoke all on function public.turni_publication_read(uuid,text),public.turni_publication_publish(uuid,text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.turni_publication_read(uuid,text),public.turni_publication_publish(uuid,text,uuid,timestamptz) to authenticated;
commit;
