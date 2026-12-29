-- New alert kinds and transactional enqueue. Existing records are not broadcast.
alter table public.nexus_notice_jobs drop constraint nexus_notice_jobs_kind_check;
alter table public.nexus_notice_jobs add constraint nexus_notice_jobs_kind_check
  check (kind in ('announcement','reminder','room','result','follow','squad_join','squad_leave','tournament','registration','site_announcement'));
alter table public.nexus_notices drop constraint nexus_notices_kind_check;
alter table public.nexus_notices add constraint nexus_notices_kind_check
  check (kind in ('announcement','reminder','room','result','follow','squad_join','squad_leave','tournament','registration','site_announcement'));
alter table public.nexus_notice_jobs add constraint nexus_registration_recipient_check check (kind <> 'registration' or target_user is not null);
alter table public.nexus_notices add constraint nexus_registration_recipient_check check (kind <> 'registration' or user_id is not null);

create or replace function nexus_private.queue_new_tournament() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.deleted is false and new.match_date > now() and new.status='upcoming' then
    insert into public.nexus_notice_jobs(kind,title,body,tournament_id,dedupe_key)
    values('tournament','New tournament',left(new.name,700)||' — Registration is open. Check the tournament details.',new.id,'new-tournament:'||new.id)
    on conflict(dedupe_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function nexus_private.queue_new_tournament() from public,anon,authenticated;
create trigger nexus_new_tournament_notice after insert on public.tournaments
for each row execute function nexus_private.queue_new_tournament();

create or replace function nexus_private.queue_registration_review() returns trigger
language plpgsql security definer set search_path='' as $$
declare tournament_name text;
begin
  if old.status is not distinct from new.status or new.status not in ('approved','rejected') or new.user_id is null then return new; end if;
  select name into tournament_name from public.tournaments where id=new.tournament_id and deleted is false;
  if tournament_name is null then return new; end if;
  update public.nexus_notice_jobs set state='cancelled' where kind='registration' and ref_id=new.id and state='pending';
  insert into public.nexus_notice_jobs(kind,title,body,target_user,tournament_id,ref_id)
  values('registration',case when new.status='approved' then 'Registration approved' else 'Registration rejected' end,
    left(tournament_name,700)||case when new.status='approved' then ' — Your entry is confirmed.' else ' — Open your profile for details.' end,
    new.user_id,new.tournament_id,new.id);
  return new;
end $$;
revoke all on function nexus_private.queue_registration_review() from public,anon,authenticated;
create trigger nexus_registration_review_notice after update of status on public.registrations
for each row execute function nexus_private.queue_registration_review();

create or replace function nexus_private.queue_site_announcement() returns trigger
language plpgsql security definer set search_path='' as $$
declare doc jsonb; previous jsonb; item jsonb; active_id text; old_id text;
begin
  if new.key <> 'site_announcement' then return new; end if;
  begin
    doc:=new.value::jsonb;
    if tg_op='UPDATE' then previous:=old.value::jsonb; end if;
    active_id:=coalesce(doc->>'active',doc->>'id');
    old_id:=coalesce(previous->>'active',previous->>'id');
    if active_id is null or active_id is not distinct from old_id then return new; end if;
    if jsonb_typeof(doc->'history')='array' then
      select value into item from jsonb_array_elements(doc->'history') where value->>'id'=active_id limit 1;
    else item:=doc; end if;
    if item is null or nullif(btrim(item->>'title'),'') is null or nullif(btrim(item->>'body'),'') is null then return new; end if;
    if active_id !~ '^[0-9a-fA-F-]{36}$' then return new; end if;
    insert into public.nexus_notice_jobs(kind,title,body,ref_id,dedupe_key)
    values('site_announcement',left(item->>'title',120),left(item->>'body',1000),active_id::uuid,'site-announcement:'||active_id)
    on conflict(dedupe_key) do nothing;
  exception when invalid_text_representation then return new;
  end;
  return new;
end $$;
revoke all on function nexus_private.queue_site_announcement() from public,anon,authenticated;
create trigger nexus_site_announcement_notice after insert or update of value on public.settings
for each row execute function nexus_private.queue_site_announcement();

create table nexus_private.push_test_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_test timestamptz not null default now()
);
alter table nexus_private.push_test_limits enable row level security;
revoke all on nexus_private.push_test_limits from public,anon,authenticated;
grant usage on schema nexus_private to service_role;
grant select,insert,update on nexus_private.push_test_limits to service_role;
create policy nexus_service_push_test on nexus_private.push_test_limits for all to service_role using(true) with check(true);
create function public.nexus_claim_push_test(p_user uuid) returns boolean
language sql security invoker set search_path='' as $$
  with claim as (
    insert into nexus_private.push_test_limits(user_id,last_test) values(p_user,now())
    on conflict(user_id) do update set last_test=excluded.last_test
    where nexus_private.push_test_limits.last_test < now()-interval '1 minute'
    returning 1
  ) select exists(select 1 from claim);
$$;
revoke all on function public.nexus_claim_push_test(uuid) from public,anon,authenticated;
grant execute on function public.nexus_claim_push_test(uuid) to service_role;
