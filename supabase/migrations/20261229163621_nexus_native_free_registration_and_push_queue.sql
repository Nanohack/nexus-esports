-- Additive native app backend. Existing paid-entry policy and web push stay intact.
set lock_timeout = '5s';
alter table public.registrations alter column payment_path drop not null;
alter table public.registrations add constraint nexus_native_free_payment
  check (payment_path is not null or payment_method='Free');
-- Validate even direct REST inserts. Serialize free eligibility with organizer edits.
create function nexus_private.guard_native_free_entry() returns trigger
language plpgsql security definer set search_path='' as $$
declare t public.tournaments%rowtype; p jsonb; n int;
begin
  if new.payment_path is not null then return new; end if;
  select * into t from public.tournaments where id=new.tournament_id for update;
  if not found or t.deleted or t.status is distinct from 'upcoming' or
     t.match_date<=now() or t.entry_fee<>0 or t.prize<>0 or t.arena_archived_at is not null then
    raise exception 'This tournament is not eligible for free mobile entry';
  end if;
  n:=case t.mode when 'Solo' then 1 when 'Duo' then 2 when 'Squad' then 4 when 'Clash Squad' then 4 else 0 end;
  if new.payment_method is distinct from 'Free' or jsonb_typeof(new.players) is distinct from 'array' or n=0 then
    raise exception 'Invalid free registration';
  end if;
  if jsonb_array_length(new.players)<>n or octet_length(new.players::text)>4096 then raise exception 'Incorrect roster size'; end if;
  for p in select value from jsonb_array_elements(new.players) loop
    if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p->'name') is distinct from 'string' or
       jsonb_typeof(p->'uid') is distinct from 'string' or
       length(btrim(coalesce(p->>'name',''))) not between 1 and 80 or coalesce(p->>'uid','') !~ '^[0-9]{1,24}$' then
       raise exception 'Invalid player details';
    end if;
  end loop;
  if (select count(distinct value->>'uid') from jsonb_array_elements(new.players))<>n then raise exception 'Player UIDs must be unique'; end if;
  if (n>1 and length(btrim(coalesce(new.team_name,''))) not between 2 and 40) or
     (n=1 and new.team_name is not null) then raise exception 'Invalid team name'; end if;
  if coalesce(new.whatsapp,'') !~ '^[+0-9() -]{7,30}$' or
     length(regexp_replace(new.whatsapp,'[^0-9]','','g')) not between 7 and 15 then raise exception 'Invalid contact number'; end if;
  return new;
end; $$;
revoke all on function nexus_private.guard_native_free_entry() from public,anon,authenticated;
create trigger nexus_native_free_guard before insert or update of payment_path,payment_method,tournament_id,players,team_name,whatsapp
on public.registrations for each row execute function nexus_private.guard_native_free_entry();
-- Do not let an organizer convert an already-entered free event to a paid/prize event.
create function nexus_private.guard_native_free_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (new.entry_fee<>0 or new.prize<>0) and exists (
    select 1 from public.registrations r where r.tournament_id=new.id and r.payment_path is null
      and r.status in ('pending','approved') and not r.admin_hidden
  ) then raise exception 'Resolve existing free registrations before changing event fees or prizes'; end if;
  return new;
end; $$;
revoke all on function nexus_private.guard_native_free_event() from public,anon,authenticated;
create trigger nexus_native_free_event_guard before update of entry_fee,prize on public.tournaments
for each row execute function nexus_private.guard_native_free_event();
create policy nexus_native_free_insert on public.registrations for insert to authenticated
with check (
  user_id=(select auth.uid()) and public.cms_can_register() and status='pending'
  and not admin_hidden and archived_user_id is null and position is null and kills is null and points is null
  and prize_won is null and checked_in_at is null and payment_method='Free' and payment_path is null
  and exists(select 1 from public.tournaments t where t.id=registrations.tournament_id
    and not t.deleted and t.status='upcoming' and t.match_date>now()
    and t.entry_fee=0 and t.prize=0 and t.arena_archived_at is null)
);
create function public.nexus_native_register_free(p_tournament uuid,p_players jsonb,p_team text,p_contact text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare t public.tournaments%rowtype; result uuid;
begin
  if auth.uid() is null or not public.cms_can_register() then raise exception 'Registration unavailable'; end if;
  select * into t from public.tournaments where id=p_tournament and not deleted and status='upcoming'
    and match_date>now() and entry_fee=0 and prize=0 and arena_archived_at is null;
  if not found then raise exception 'This tournament is not eligible for free mobile entry'; end if;
  insert into public.registrations(user_id,tournament_id,players,team_name,whatsapp,payment_method,payment_path,status,admin_hidden)
    values(auth.uid(),p_tournament,p_players,case when t.mode='Solo' then null else btrim(p_team) end,btrim(p_contact),'Free',null,'pending',false)
    returning id into result;
  return result;
end; $$;
revoke all on function public.nexus_native_register_free(uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.nexus_native_register_free(uuid,jsonb,text,text) to authenticated;
-- Tokens are scoped to the user. A phone can opt in for multiple saved accounts.
create table public.nexus_native_push_devices(
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_token text not null check(expo_token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,150}\]$'),
  platform text not null check(platform in ('android','ios')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key(user_id,expo_token)
);
alter table public.nexus_native_push_devices enable row level security;
revoke all on public.nexus_native_push_devices from public,anon,authenticated;
grant select,insert,update,delete on public.nexus_native_push_devices to authenticated,service_role;
create policy nexus_native_push_read on public.nexus_native_push_devices for select to authenticated using (user_id=(select auth.uid()));
create policy nexus_native_push_insert on public.nexus_native_push_devices for insert to authenticated with check (user_id=(select auth.uid()));
create policy nexus_native_push_update on public.nexus_native_push_devices for update to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy nexus_native_push_delete on public.nexus_native_push_devices for delete to authenticated using (user_id=(select auth.uid()));
create table public.nexus_native_push_outbox(
  id uuid primary key default gen_random_uuid(),
  notice_id uuid not null references public.nexus_notices(id) on delete cascade,
  user_id uuid not null,
  expo_token text not null,
  title text not null,
  created_at timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','sending','sent','delivered','failed','cancelled')),
  claimed_at timestamptz,
  expo_receipt_id text,
  unique(notice_id,user_id,expo_token),
  foreign key(user_id,expo_token) references public.nexus_native_push_devices(user_id,expo_token) on delete cascade
);
create index nexus_native_outbox_pending_idx on public.nexus_native_push_outbox(created_at) where state='pending';
create index nexus_native_outbox_device_idx on public.nexus_native_push_outbox(user_id,expo_token);
create index nexus_native_outbox_receipt_idx on public.nexus_native_push_outbox(created_at) where state='sent';
alter table public.nexus_native_push_outbox enable row level security;
revoke all on public.nexus_native_push_outbox from public,anon,authenticated;
grant select,insert,update,delete on public.nexus_native_push_outbox to service_role;
-- Only supported, store-safe event kinds. No payload or private content in push.
create function nexus_private.native_notice_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not ((new.kind in ('follow','squad_join','squad_leave') and new.user_id is not null) or
      (new.kind in ('registration','result','room','tournament','reminder') and exists(
         select 1 from public.nexus_notice_jobs j join public.tournaments t on t.id=j.tournament_id
         where j.id=new.job_id and not t.deleted and t.entry_fee=0 and t.prize=0))) then return new; end if;
  insert into public.nexus_native_push_outbox(notice_id,user_id,expo_token,title)
    select new.id,d.user_id,d.expo_token,'Nexus activity' from public.nexus_native_push_devices d
    where d.enabled and (new.user_id is null or d.user_id=new.user_id)
    on conflict(notice_id,user_id,expo_token) do nothing;
  return new;
exception when others then
  -- Native add-on must not break the existing inbox or web notification scheduler.
  raise warning 'Native notice enqueue failed (SQLSTATE %)',SQLSTATE;
  return new;
end; $$;
revoke all on function nexus_private.native_notice_enqueue() from public,anon,authenticated;
create trigger nexus_native_notice_enqueue after insert on public.nexus_notices
for each row execute function nexus_private.native_notice_enqueue();
