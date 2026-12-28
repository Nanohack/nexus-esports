-- Additive: no existing player, payment, or tournament records are changed.
create schema if not exists nexus_private;
revoke all on schema nexus_private from public, anon, authenticated;
grant usage on schema nexus_private to authenticated;
create table public.nexus_notice_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('announcement','reminder','room','result')),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 1000),
  target_user uuid references auth.users(id) on delete cascade,
  tournament_id uuid references public.tournaments(id) on delete cascade,
  ref_id uuid,
  event_time timestamptz,
  due_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending','processing','sent','cancelled','failed')),
  dedupe_key text unique,
  claimed_at timestamptz,
  attempts int not null default 0,
  sent int not null default 0,
  failed int not null default 0,
  last_error text
);
create index nexus_jobs_due on public.nexus_notice_jobs(state,due_at);
alter table public.nexus_notice_jobs enable row level security;
revoke all on public.nexus_notice_jobs from anon,authenticated;
grant select on public.nexus_notice_jobs to authenticated;
grant insert(kind,title,body,target_user,due_at) on public.nexus_notice_jobs to authenticated;
grant all on public.nexus_notice_jobs to service_role;
create policy nexus_job_admin_read on public.nexus_notice_jobs for select to authenticated using ((select public.is_admin()));
create policy nexus_job_admin_insert on public.nexus_notice_jobs for insert to authenticated
with check ((select public.is_admin()) and kind='announcement' and due_at <= now()+interval '1 year');

create table public.nexus_notices (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.nexus_notice_jobs(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  kind text not null check (kind in ('announcement','reminder','room','result')),
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  unique nulls not distinct(job_id,user_id)
);
create index nexus_notices_owner_time on public.nexus_notices(user_id,created_at desc);
alter table public.nexus_notices enable row level security;
revoke all on public.nexus_notices from anon,authenticated;
grant select on public.nexus_notices to authenticated;
grant all on public.nexus_notices to service_role;
create policy nexus_notice_owner on public.nexus_notices for select to authenticated
using ((select auth.uid()) is not null and (user_id is null or user_id=(select auth.uid()) or (select public.is_admin())));

create table public.nexus_admin_activity (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  resource text not null,
  record_key text,
  created_at timestamptz not null default now()
);
alter table public.nexus_admin_activity enable row level security;
revoke all on public.nexus_admin_activity from anon,authenticated;
grant select on public.nexus_admin_activity to authenticated;
grant all on public.nexus_admin_activity to service_role;
create policy nexus_audit_read on public.nexus_admin_activity for select to authenticated using ((select public.is_admin()));
create or replace function nexus_private.log_admin_change() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
  if auth.uid() is not null and public.is_admin() then
    r:=case when TG_OP='DELETE' then to_jsonb(old) else to_jsonb(new) end;
    insert into public.nexus_admin_activity(actor,action,resource,record_key)
      values(auth.uid(),TG_OP,TG_TABLE_NAME,coalesce(r->>'id',r->>'key',r->>'tournament_id',r->>'user_id',r->>'ticket_id'));
  end if;
  if TG_OP='DELETE' then return old; end if; return new;
end $$;
revoke all on function nexus_private.log_admin_change() from public,anon,authenticated;
do $$ declare t text; begin
  foreach t in array array['tournaments','registrations','winners','settings','cms_match_rooms','cms_player_blocks','support_tickets','support_ticket_messages','group_links','nexus_notice_jobs'] loop
    execute format('create trigger nexus_audit after insert or update or delete on public.%I for each row execute function nexus_private.log_admin_change()',t);
  end loop;
end $$;

-- Admin action: cancel an unsent job, or remove an already-published announcement.
create or replace function nexus_private.cancel_notice(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  update public.nexus_notice_jobs set state='cancelled' where id=p_id and kind='announcement' and state in ('pending','sent','failed');
  if not found then return false; end if;
  delete from public.nexus_notices where job_id=p_id;
  return true;
end $$;
revoke all on function nexus_private.cancel_notice(uuid) from public,anon;
grant execute on function nexus_private.cancel_notice(uuid) to authenticated;
create function public.nexus_cancel_notice(p_id uuid) returns boolean language sql security invoker set search_path='' as $$ select nexus_private.cancel_notice(p_id) $$;
revoke all on function public.nexus_cancel_notice(uuid) from public,anon;
grant execute on function public.nexus_cancel_notice(uuid) to authenticated;

-- Only the service-role worker may claim jobs. A crashed worker's lease expires.
create function public.nexus_claim_notice_jobs() returns setof public.nexus_notice_jobs
language sql security invoker set search_path='' as $$
  with due as (
    select id from public.nexus_notice_jobs where due_at<=now() and attempts<4 and
      (state='pending' or (state='processing' and claimed_at<now()-interval '5 minutes'))
    order by due_at,id for update skip locked limit 5
  )
  update public.nexus_notice_jobs j set state='processing', claimed_at=now(),attempts=j.attempts+1
  from due where j.id=due.id returning j.*
$$;
revoke all on function public.nexus_claim_notice_jobs() from public,anon,authenticated;
grant execute on function public.nexus_claim_notice_jobs() to service_role;

-- Schedule only future rooms. Immediate room publishing continues through the original API.
create function nexus_private.enqueue_room() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if TG_OP='DELETE' then
    update public.nexus_notice_jobs set state='cancelled' where kind='room' and tournament_id=old.tournament_id and state='pending';
    return old;
  end if;
  if TG_OP='UPDATE' and (new.published_at,new.room_id,new.room_password) is not distinct from (old.published_at,old.room_id,old.room_password) then return new; end if;
  update public.nexus_notice_jobs set state='cancelled' where kind='room' and tournament_id=new.tournament_id and state='pending';
  if new.published_at>now() then
    insert into public.nexus_notice_jobs(kind,title,body,tournament_id,event_time,due_at)
    values('room','Room details released','Open Nexus Esports to see your private room ID and password.',new.tournament_id,new.published_at,new.published_at);
  end if;
  return new;
end $$;
revoke all on function nexus_private.enqueue_room() from public,anon,authenticated;
create trigger nexus_room_queue after insert or update or delete on public.cms_match_rooms for each row execute function nexus_private.enqueue_room();
insert into public.nexus_notice_jobs(kind,title,body,tournament_id,event_time,due_at)
select 'room','Room details released','Open Nexus Esports to see your private room ID and password.',tournament_id,published_at,published_at
from public.cms_match_rooms where published_at>now();

create function nexus_private.enqueue_result() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='approved' and new.user_id is not null and
    (new.position is not null or new.kills is not null or new.points is not null) and
    (new.position,new.kills,new.points) is distinct from (old.position,old.kills,old.points) then
    update public.nexus_notice_jobs set state='cancelled' where kind='result' and ref_id=new.id and state='pending';
    insert into public.nexus_notice_jobs(kind,title,body,target_user,tournament_id,ref_id,due_at)
    values('result','Match results updated','Your official match results are ready. Open your profile to view position, kills and points.',new.user_id,new.tournament_id,new.id,now()+interval '1 minute');
  end if;
  return new;
end $$;
revoke all on function nexus_private.enqueue_result() from public,anon,authenticated;
create trigger nexus_result_queue after update of position,kills,points on public.registrations for each row execute function nexus_private.enqueue_result();

-- Only an approved entry gets a reminder. Dedupe includes match time to handle reschedules.
create function nexus_private.queue_reminders() returns void language sql security invoker set search_path='' as $$
  insert into public.nexus_notice_jobs(kind,title,body,tournament_id,event_time,due_at,dedupe_key)
  select 'reminder','Tournament starts in 30 minutes',left(t.name,850)||' — Get ready and check in on Nexus Esports.',t.id,t.match_date,t.match_date-interval '30 minutes','reminder:'||t.id::text||':'||extract(epoch from t.match_date)::text
  from public.tournaments t
  where not t.deleted and t.match_date>now() and t.match_date<=now()+interval '30 minutes'
  and exists(select 1 from public.registrations r where r.tournament_id=t.id and r.status='approved' and r.user_id is not null)
  on conflict(dedupe_key) do nothing;
$$;
revoke all on function nexus_private.queue_reminders() from public,anon,authenticated;

-- Squads are private; only an authenticated member can inspect their own roster.
create table nexus_private.squads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 40),
  captain uuid not null unique references auth.users(id) on delete cascade,
  invite_code uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table nexus_private.squad_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  squad_id uuid not null references nexus_private.squads(id) on delete cascade,
  game_name text not null check(char_length(btrim(game_name)) between 1 and 40),
  game_uid text not null check(game_uid ~ '^[0-9]{1,24}$'),
  joined_at timestamptz not null default now(),
  unique(squad_id,game_uid)
);
create index nexus_squad_roster on nexus_private.squad_members(squad_id);
alter table nexus_private.squads enable row level security;
alter table nexus_private.squad_members enable row level security;
revoke all on nexus_private.squads,nexus_private.squad_members from public,anon,authenticated;
create function nexus_private.squad_action(p_action text,p_name text default null,p_game_name text default null,p_game_uid text default null,p_code uuid default null,p_member uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); sid uuid; s nexus_private.squads%rowtype;
begin
  if me is null or not public.cms_account_exists() then raise exception 'Sign in required' using errcode='42501'; end if;
  if p_action not in ('read','create','join','leave','remove','rotate','disband','edit') then raise exception 'Unknown squad action'; end if;
  if p_action in ('create','join','edit') and not public.cms_can_register() then raise exception 'Player registration is blocked'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text,0));
  select squad_id into sid from nexus_private.squad_members where user_id=me;
  if sid is not null then select * into s from nexus_private.squads where id=sid for update; end if;
  if p_action in ('create','join') then
    if sid is not null then raise exception 'Leave your current squad first'; end if;
    if p_game_name is null or char_length(btrim(p_game_name)) not between 1 and 40 or p_game_uid is null or p_game_uid !~ '^[0-9]{1,24}$' then raise exception 'Enter game name and numeric Free Fire UID'; end if;
    if p_action='create' then
      if p_name is null or char_length(btrim(p_name)) not between 2 and 40 then raise exception 'Squad name must have 2–40 characters'; end if;
      insert into nexus_private.squads(name,captain) values(btrim(p_name),me) returning * into s;
    else
      select * into s from nexus_private.squads where invite_code=p_code for update;
      if not found then raise exception 'Invite code invalid or expired'; end if;
      if (select count(*) from nexus_private.squad_members where squad_id=s.id)>=5 then raise exception 'Squad is full'; end if;
    end if;
    insert into nexus_private.squad_members(user_id,squad_id,game_name,game_uid) values(me,s.id,btrim(p_game_name),p_game_uid);
  elsif p_action='leave' then
    if sid is null then return null; end if;
    if s.captain=me then raise exception 'Captain must disband the squad instead'; end if;
    delete from nexus_private.squad_members where user_id=me; return null;
  elsif p_action in ('rotate','remove','disband') then
    if sid is null or s.captain<>me then raise exception 'Captain only' using errcode='42501'; end if;
    if p_action='rotate' then update nexus_private.squads set invite_code=gen_random_uuid() where id=s.id returning * into s;
    elsif p_action='disband' then delete from nexus_private.squads where id=s.id; return null;
    elsif p_member is null or p_member=me then raise exception 'Cannot remove captain';
    else delete from nexus_private.squad_members where squad_id=s.id and user_id=p_member; end if;
  elsif p_action='edit' then
    if sid is null then raise exception 'Join a squad first'; end if;
    if p_game_name is null or char_length(btrim(p_game_name)) not between 1 and 40 or p_game_uid is null or p_game_uid !~ '^[0-9]{1,24}$' then raise exception 'Enter game name and numeric Free Fire UID'; end if;
    update nexus_private.squad_members set game_name=btrim(p_game_name),game_uid=p_game_uid where user_id=me;
  end if;
  if s.id is null then return null; end if;
  return jsonb_build_object('id',s.id,'name',s.name,'captain',s.captain,'invite_code',case when s.captain=me then s.invite_code else null end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('user_id',m.user_id,'name',m.game_name,'uid',m.game_uid) order by (m.user_id=s.captain) desc,m.joined_at),'[]'::jsonb) from nexus_private.squad_members m where m.squad_id=s.id));
end $$;
revoke all on function nexus_private.squad_action(text,text,text,text,uuid,uuid) from public,anon;
grant execute on function nexus_private.squad_action(text,text,text,text,uuid,uuid) to authenticated;
create function public.nexus_squad_action(p_action text,p_name text default null,p_game_name text default null,p_game_uid text default null,p_code uuid default null,p_member uuid default null)
returns jsonb language sql security invoker set search_path='' as $$select nexus_private.squad_action(p_action,p_name,p_game_name,p_game_uid,p_code,p_member)$$;
revoke all on function public.nexus_squad_action(text,text,text,text,uuid,uuid) from public,anon;
grant execute on function public.nexus_squad_action(text,text,text,text,uuid,uuid) to authenticated;

create function nexus_private.squad_count() returns bigint language plpgsql security definer set search_path='' as $$
begin if auth.uid() is null or not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
return (select count(*) from nexus_private.squads); end $$;
revoke all on function nexus_private.squad_count() from public,anon;
grant execute on function nexus_private.squad_count() to authenticated;
create function public.nexus_squad_count() returns bigint language sql security invoker set search_path='' as $$select nexus_private.squad_count()$$;
revoke all on function public.nexus_squad_count() from public,anon;
grant execute on function public.nexus_squad_count() to authenticated;
