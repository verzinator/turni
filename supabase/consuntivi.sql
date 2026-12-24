begin;
create table if not exists public.turni_consuntivi (
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 period text not null check(period ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'),
 revision uuid not null default gen_random_uuid(),
 baseline jsonb not null,
 actual jsonb not null,
 checked jsonb not null default '[]',
 plan_revision uuid not null,
 created_at timestamptz not null default now(),
 closed_at timestamptz,
 primary key(site_id,period)
);
alter table public.turni_consuntivi enable row level security;
revoke all on public.turni_consuntivi from public,anon,authenticated;

create or replace function public.turni_consuntivo_read(p_site uuid,p_period text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.turni_members where site_id=p_site and user_id=auth.uid()) then
  raise exception 'Consuntivo non disponibile.';
 end if;
 return (select to_jsonb(t) from public.turni_consuntivi t where site_id=p_site and period=p_period);
end $$;

create or replace function public.turni_consuntivo_write(p_site uuid,p_period text,p_revision uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old public.turni_consuntivi%rowtype; actual_data jsonb; checked_data jsonb; baseline_data jsonb;
 plan_rev uuid; settings_rev uuid; person jsonb; dayrow jsonb; entry jsonb; pid text; daykey text; n int;
begin
 if auth.uid() is null or not exists(select 1 from public.turni_members where site_id=p_site and user_id=auth.uid()) then raise exception 'Consuntivo non disponibile.'; end if;
 if p_period is null or p_period !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' or p_action is null or p_action not in ('start','save','close','reopen') then raise exception 'Operazione non valida.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('turni-consuntivo:'||p_site::text||':'||p_period,0));
 select * into old from public.turni_consuntivi where site_id=p_site and period=p_period for update;
 if p_action='start' then
  if old.revision is not null or p_revision is not null then raise exception 'Il consuntivo esiste già. Aggiorna.'; end if;
  select revision into plan_rev from public.turni_records where site_id=p_site and period=p_period for share;
  select revision into settings_rev from public.turni_records where site_id=p_site and period='settings' for share;
  if plan_rev is null or plan_rev is distinct from (p_data->>'plan_revision')::uuid or settings_rev is distinct from (p_data->>'settings_revision')::uuid then raise exception 'Calendario aggiornato. Ricarica prima di iniziare.'; end if;
  baseline_data:=p_data->'baseline'; actual_data:=p_data->'actual'; checked_data:='[]';
 else
  if old.revision is null or old.revision is distinct from p_revision then raise exception 'Consuntivo aggiornato da un altro responsabile. Ricarica.'; end if;
  if p_action='reopen' then
   if old.closed_at is null then raise exception 'Il mese è già aperto.'; end if;
   update public.turni_consuntivi set closed_at=null, revision=gen_random_uuid() where site_id=p_site and period=p_period;
   return public.turni_consuntivo_read(p_site,p_period);
  end if;
  if old.closed_at is not null then raise exception 'Il mese è chiuso. Riaprilo prima di modificarlo.'; end if;
  baseline_data:=old.baseline;
  if p_action='close' then actual_data:=old.actual; checked_data:=old.checked;
  else actual_data:=p_data->'actual'; checked_data:=p_data->'checked'; end if;
 end if;
 if jsonb_typeof(baseline_data) is distinct from 'array' or jsonb_typeof(actual_data) is distinct from 'object' or jsonb_typeof(checked_data) is distinct from 'array' or octet_length(baseline_data::text)+octet_length(actual_data::text)>2500000 then raise exception 'Dati non validi.'; end if;
 if jsonb_array_length(baseline_data) not between 1 and 200 then raise exception 'Personale non valido.'; end if;
 for person in select value from jsonb_array_elements(baseline_data) loop
  pid:=person->>'id';
  if pid is null or pid !~ '^[a-zA-Z0-9_-]{1,60}$' or length(coalesce(person->>'name','')) not between 1 and 120 or jsonb_typeof(person->'days') is distinct from 'array' or jsonb_typeof(actual_data->pid) is distinct from 'object' then raise exception 'Persona non valida.'; end if;
  for dayrow in select value from jsonb_array_elements(person->'days') loop
   daykey:=dayrow->>'d';
   if daykey is null or daykey !~ ('^'||p_period||'-(0[1-9]|[12][0-9]|3[01])$') or to_char(daykey::date,'YYYY-MM-DD')<>daykey then raise exception 'Data non valida.'; end if;
   entry:=actual_data->pid->daykey;
   if jsonb_typeof(entry) is distinct from 'object' then raise exception 'Giornata non valida.'; end if;
   foreach n in array array[(entry->>'w')::int,(entry->>'x')::int,(entry->>'f')::int,(entry->>'r')::int] loop
    if n is null or n<0 or n>1440 then raise exception 'Ore non valide.'; end if;
   end loop;
   if (entry->>'x')::int>(entry->>'w')::int or (entry->>'w')::int+(entry->>'f')::int>1440 then raise exception 'Controlla straordinari e ferie.'; end if;
  end loop;
 end loop;
 if p_action='close' then
  if p_period>=to_char(now() at time zone 'Europe/Rome','YYYY-MM') then raise exception 'Chiudi il mese solo quando è concluso.'; end if;
  if exists(select 1 from jsonb_array_elements(baseline_data) p where not checked_data ? (p->>'id')) then raise exception 'Conferma tutte le persone prima di chiudere.'; end if;
 end if;
 if p_action='start' then
  insert into public.turni_consuntivi(site_id,period,baseline,actual,checked,plan_revision) values(p_site,p_period,baseline_data,actual_data,checked_data,plan_rev);
 else
  update public.turni_consuntivi set actual=actual_data,checked=checked_data,revision=gen_random_uuid(),closed_at=case when p_action='close' then now() else null end where site_id=p_site and period=p_period;
 end if;
 return public.turni_consuntivo_read(p_site,p_period);
end $$;
revoke all on function public.turni_consuntivo_read(uuid,text), public.turni_consuntivo_write(uuid,text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.turni_consuntivo_read(uuid,text), public.turni_consuntivo_write(uuid,text,uuid,text,jsonb) to authenticated;
commit;
