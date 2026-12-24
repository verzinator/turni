begin;
create table if not exists public.turni_reviews(
 site_id uuid not null references public.turni_sites(id) on delete cascade,
 period text not null check(period ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'),
 version text not null,
 status text not null check(status in ('submitted','approved','returned','published')),
 note text not null default '' check(length(note)<=500),
 changed_at timestamptz not null default now(),
 changed_by uuid not null references auth.users(id),
 primary key(site_id,period)
);
alter table public.turni_reviews enable row level security;
revoke all on public.turni_reviews from public,anon,authenticated;

-- The approval binds to every input used in publication, not just the calendar row.
create or replace function public.turni_review_version(p_site uuid,p_period text)
returns text language sql stable security definer set search_path='' as $$
 select md5(jsonb_build_array(
 (select jsonb_build_array(revision,payload) from public.turni_records where site_id=p_site and period=p_period),
 (select jsonb_build_array(revision,payload) from public.turni_records where site_id=p_site and period='settings'),
 (select coalesce(jsonb_agg(jsonb_build_array(person_id,day) order by person_id,day),'[]') from public.turni_holiday_requests where site_id=p_site and status='approved' and to_char(day,'YYYY-MM')=p_period),
 (select coalesce(jsonb_agg(jsonb_build_array(t.id,t.day,t.person_name,t.shift,t.origin,t.destination,s.name) order by t.id),'[]') from public.turni_transfers t join public.turni_sites s on s.id=t.destination where (t.origin=p_site or t.destination=p_site) and t.status='active' and to_char(t.day,'YYYY-MM')=p_period)
 )::text)
$$;
create or replace function public.turni_review_row(p_site uuid,p_period text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.id,'name',s.name,'version',v.version,
 'status',case when r.version=v.version then r.status else 'draft' end,
 'stale',r.version is not null and r.version<>v.version,
 'note',case when r.version=v.version then r.note else '' end,
 'changed_at',case when r.version=v.version then r.changed_at end,
 'has_plan',coalesce(jsonb_typeof(t.payload->'plan')='object' and t.payload->'plan'<>'{}',false),
 'plan_revision',t.revision,'settings_revision',(select jsonb_build_array(revision,payload) from public.turni_records where site_id=p_site and period='settings'),'published_at',p.published_at)
 from public.turni_sites s cross join lateral (select public.turni_review_version(s.id,p_period) as version) v
 left join public.turni_records t on t.site_id=s.id and t.period=p_period
 left join public.turni_reviews r on r.site_id=s.id and r.period=p_period
 left join public.turni_publications p on p.site_id=s.id and p.period=p_period
 where s.id=p_site
$$;
create or replace function public.turni_reviews_read(p_site uuid,p_period text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid; a boolean;
begin
 if u is null or p_period is null or p_period !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' or not exists(select 1 from public.turni_members where site_id=p_site and user_id=u) then raise exception 'Approvazioni non disponibili.'; end if;
 select org_id into o from public.turni_organization_sites where site_id=p_site;
 select exists(select 1 from public.turni_organization_admins where org_id=o and user_id=u) into a;
 return jsonb_build_object('admin',a,'rows',coalesce((select jsonb_agg(public.turni_review_row(s.id,p_period) order by s.name) from public.turni_sites s join public.turni_organization_sites os on os.site_id=s.id join public.turni_members m on m.site_id=s.id and m.user_id=u where (s.id=p_site or (a and os.org_id=o))),'[]'));
end $$;

create or replace function public.turni_review_change(p_site uuid,p_period text,p_version text,p_action text,p_note text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); o uuid; a boolean; cur jsonb; next_status text;
begin
 if u is null or p_period is null or p_period !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' or not exists(select 1 from public.turni_members where site_id=p_site and user_id=u) then raise exception 'Approvazione non disponibile.'; end if;
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(p_site::text));
 select org_id into o from public.turni_organization_sites where site_id=p_site;
 select exists(select 1 from public.turni_organization_admins where org_id=o and user_id=u) into a;
 cur:=public.turni_review_row(p_site,p_period);
 if cur->>'version' is distinct from p_version then raise exception 'La bozza è cambiata. Aggiorna prima di continuare.'; end if;
 if not coalesce((cur->>'has_plan')::boolean,false) then raise exception 'Salva i turni prima di inviarli.'; end if;
 if p_action='submit' and cur->>'status' in ('draft','returned') then next_status:='submitted';
 elsif p_action='approve' and a and cur->>'status'='submitted' then next_status:='approved';
 elsif p_action='return' and a and cur->>'status' in ('submitted','approved') then next_status:='returned';
 elsif p_action='withdraw' and cur->>'status'='submitted' then next_status:='returned';
 else raise exception 'Azione non disponibile per questo ruolo o stato.'; end if;
 insert into public.turni_reviews(site_id,period,version,status,note,changed_by,changed_at)
 values(p_site,p_period,p_version,next_status,left(coalesce(p_note,''),500),u,clock_timestamp())
 on conflict(site_id,period) do update set version=excluded.version,status=excluded.status,note=excluded.note,changed_by=excluded.changed_by,changed_at=excluded.changed_at;
 return public.turni_review_row(p_site,p_period);
end $$;

-- Existing clients cannot bypass the new approval step by calling the old endpoint.
do $$ begin
 if to_regprocedure('public.turni_publication_publish_review_internal(uuid,text,uuid,timestamptz)') is null then
  alter function public.turni_publication_publish(uuid,text,uuid,timestamptz) rename to turni_publication_publish_review_internal;
 end if;
end $$;
revoke all on function public.turni_publication_publish_review_internal(uuid,text,uuid,timestamptz) from public,anon,authenticated;
create or replace function public.turni_publication_publish(p_site uuid,p_period text,p_revision uuid,p_last timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); cur jsonb; result jsonb;
begin
 if u is null or p_period is null or p_period !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'
 or not exists(select 1 from public.turni_members m join public.turni_organization_sites os using(site_id) join public.turni_organization_admins a on a.org_id=os.org_id and a.user_id=m.user_id where m.site_id=p_site and m.user_id=u) then raise exception 'Solo l’amministratore può pubblicare i turni.'; end if;
 perform pg_advisory_xact_lock(hashtext('turni holidays'),hashtext(p_site::text));
 cur:=public.turni_review_row(p_site,p_period);
 if cur->>'status'<>'approved' or cur->>'plan_revision' is distinct from p_revision::text then raise exception 'Prima approva la versione attuale del mese.'; end if;
 result:=public.turni_publication_publish_review_internal(p_site,p_period,p_revision,p_last);
 update public.turni_reviews set status='published',note='',changed_by=u,changed_at=clock_timestamp() where site_id=p_site and period=p_period;
 return result;
end $$;
revoke all on function public.turni_review_version(uuid,text),public.turni_review_row(uuid,text),public.turni_reviews_read(uuid,text),public.turni_review_change(uuid,text,text,text,text),public.turni_publication_publish(uuid,text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.turni_reviews_read(uuid,text),public.turni_review_change(uuid,text,text,text,text),public.turni_publication_publish(uuid,text,uuid,timestamptz) to authenticated;
commit;
