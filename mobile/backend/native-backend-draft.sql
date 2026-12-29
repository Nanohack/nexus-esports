-- STAGING REVIEW ONLY. Do not apply this draft to production without testing
-- the website CMS, RLS, concurrent tournament changes, and deletion workflows.
-- The existing web registration path requires a payment_proof even for free
-- events. Use a real no-payment state rather than manufacturing a screenshot.
begin;
alter table public.registrations alter column payment_path drop not null;
drop policy if exists cms_registration_insert on public.registrations;
create policy cms_registration_insert on public.registrations for insert to authenticated
with check (
  user_id=auth.uid() and public.cms_can_register() and status='pending'
  and not admin_hidden and position is null and kills is null and points is null
  and prize_won is null and checked_in_at is null
  and exists (
    select 1 from public.tournaments t
    where t.id=registrations.tournament_id and not t.deleted and t.match_date>now()
      and ((payment_method='Free' and payment_path is null and t.entry_fee=0 and t.prize=0)
        or (payment_path is not null and split_part(payment_path,'/',1)=auth.uid()::text))
  )
);
-- Security invoker: the established RLS, capacity, unique team and maintenance
-- constraints remain in charge. Do not grant execute to anonymous users.
create or replace function public.nexus_native_register_free(p_tournament uuid,p_players jsonb,p_team text,p_contact text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare t public.tournaments%rowtype; result uuid; player jsonb; required_count int;
begin
  if auth.uid() is null or not public.cms_can_register() then raise exception 'Registration unavailable'; end if;
  select * into t from public.tournaments where id=p_tournament and not deleted and match_date>now() and entry_fee=0 and prize=0;
  if not found then raise exception 'This tournament is not eligible for free mobile entry'; end if;
  required_count:=case t.mode when 'Solo' then 1 when 'Duo' then 2 when 'Squad' then 4 when 'Clash Squad' then 4 else 0 end;
  if jsonb_typeof(p_players) is distinct from 'array' or required_count=0 or jsonb_array_length(p_players)<>required_count then raise exception 'Incorrect roster size'; end if;
  for player in select value from jsonb_array_elements(p_players) loop
    if length(btrim(coalesce(player->>'name',''))) not between 1 and 80 or coalesce(player->>'uid','') !~ '^[0-9]{1,24}$' then raise exception 'Invalid player details'; end if;
  end loop;
  if required_count>1 and length(btrim(coalesce(p_team,''))) not between 2 and 40 then raise exception 'Invalid team name'; end if;
  if length(btrim(coalesce(p_contact,''))) not between 7 and 30 then raise exception 'Invalid contact number'; end if;
  insert into public.registrations(user_id,tournament_id,players,team_name,whatsapp,payment_method,payment_path,status,admin_hidden)
  values(auth.uid(),p_tournament,p_players,case when required_count>1 then btrim(p_team) else null end,btrim(p_contact),'Free',null,'pending',false)
  returning id into result;
  return result;
end; $$;
revoke all on function public.nexus_native_register_free(uuid,jsonb,text,text) from public,anon;
grant execute on function public.nexus_native_register_free(uuid,jsonb,text,text) to authenticated;
-- Device tokens are per-account, not global to the phone. No anonymous access.
create table if not exists public.nexus_native_push_devices(
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_token text not null check(length(expo_token) between 16 and 200),
  platform text not null check(platform in ('android','ios')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key(user_id,expo_token)
);
alter table public.nexus_native_push_devices enable row level security;
revoke all on public.nexus_native_push_devices from public,anon,authenticated;
grant select,insert,update,delete on public.nexus_native_push_devices to authenticated;
create policy nexus_native_push_read on public.nexus_native_push_devices for select to authenticated using (user_id=auth.uid());
create policy nexus_native_push_insert on public.nexus_native_push_devices for insert to authenticated with check (user_id=auth.uid());
create policy nexus_native_push_update on public.nexus_native_push_devices for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());
create policy nexus_native_push_delete on public.nexus_native_push_devices for delete to authenticated using (user_id=auth.uid());
-- Service-role-only delivery queue. New eligible notices fan out to enabled
-- devices; no backfill, no room secrets and no unmoderated announcements.
create table if not exists public.nexus_native_push_outbox(
  id uuid primary key default gen_random_uuid(),
  notice_id uuid not null references public.nexus_notices(id) on delete cascade,
  user_id uuid not null,
  expo_token text not null,
  title text not null,
  created_at timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','sending','sent','failed','cancelled')),
  expo_receipt_id text,
  unique(notice_id,user_id,expo_token)
);
alter table public.nexus_native_push_outbox enable row level security;
revoke all on public.nexus_native_push_outbox from public,anon,authenticated;
grant select,insert,update,delete on public.nexus_native_push_outbox to service_role;
create or replace function nexus_private.native_notice_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
declare eligible boolean:=false;
begin
  if new.kind in ('follow','squad_join','squad_leave') and new.user_id is not null then eligible:=true;
  elsif new.kind in ('registration','result','room','tournament','new_tournament','reminder','match_reminder') then
    select exists(select 1 from public.nexus_notice_jobs j join public.tournaments t on t.id=j.tournament_id where j.id=new.job_id and not t.deleted and t.entry_fee=0 and t.prize=0) into eligible;
  end if;
  if not eligible then return new; end if;
  insert into public.nexus_native_push_outbox(notice_id,user_id,expo_token,title)
  select new.id,d.user_id,d.expo_token,left(new.title,100) from public.nexus_native_push_devices d
  where d.enabled and (new.user_id is null or d.user_id=new.user_id)
  on conflict(notice_id,user_id,expo_token) do nothing;
  return new;
end; $$;
revoke all on function nexus_private.native_notice_enqueue() from public,anon,authenticated;
create trigger nexus_native_notice_enqueue after insert on public.nexus_notices for each row execute function nexus_private.native_notice_enqueue();
commit;
