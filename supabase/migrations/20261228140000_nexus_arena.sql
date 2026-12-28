-- Additive arena upgrade. All social data starts private and is opt-in.
alter table public.tournaments add column arena_capacity integer check(arena_capacity between 2 and 256),
 add column arena_rules text not null default '' check(length(arena_rules)<=4000),
 add column arena_archived_at timestamptz;
create policy nexus_maintenance_read on public.settings for select to anon,authenticated using(key='arena_maintenance');
alter table nexus_private.squads add column arena_logo text, add column arena_banner text, add column arena_color text not null default '#55d9ff';
create table nexus_private.arena_profiles(
 user_id uuid primary key references auth.users(id) on delete cascade,
 player_id uuid unique not null default gen_random_uuid(),
 alias text not null default 'Nexus Player' check(length(alias) between 2 and 30),
 visible boolean not null default false, looking boolean not null default false,
 bio text not null default '' check(length(bio)<=180),
 frame text not null default 'cyan' check(frame in ('cyan','gold','violet')),
 created_at timestamptz not null default now()
);
create table nexus_private.arena_visits(user_id uuid references auth.users(id) on delete cascade, day date, primary key(user_id,day));
create table nexus_private.arena_follows(follower uuid references auth.users(id) on delete cascade, followed uuid references auth.users(id) on delete cascade, primary key(follower,followed), check(follower<>followed));
create index arena_follows_target on nexus_private.arena_follows(followed);
create table nexus_private.arena_waitlist(tournament_id uuid references public.tournaments(id) on delete cascade,user_id uuid references auth.users(id) on delete cascade, created_at timestamptz not null default now(), invited_at timestamptz,primary key(tournament_id,user_id));
create index arena_wait_user on nexus_private.arena_waitlist(user_id);
create table nexus_private.arena_feedback(id uuid primary key default gen_random_uuid(), tournament_id uuid references public.tournaments(id) on delete cascade,user_id uuid references auth.users(id) on delete cascade, rating int not null check(rating between 1 and 5), message text not null check(length(message)<=1000), created_at timestamptz not null default now(), reviewed boolean not null default false, unique(user_id,tournament_id));
create index arena_feedback_user on nexus_private.arena_feedback(user_id);
create table nexus_private.arena_bracket(
 tournament_id uuid references public.tournaments(id) on delete cascade, round int check(round between 1 and 9), slot int check(slot between 1 and 128),
 a text not null, b text, winner int check(winner in (1,2)), primary key(tournament_id,round,slot), check(winner is distinct from 2 or b is not null)
);
create table nexus_private.arena_co_captains(squad_id uuid primary key references nexus_private.squads(id) on delete cascade,user_id uuid not null references nexus_private.squad_members(user_id) on delete cascade);
do $$ declare t text; begin
 foreach t in array array['arena_profiles','arena_visits','arena_follows','arena_waitlist','arena_feedback','arena_bracket','arena_co_captains'] loop
 execute format('alter table nexus_private.%I enable row level security',t);
 execute format('revoke all on nexus_private.%I from public,anon,authenticated',t);
 end loop;
end $$;

-- Capacity counts active pending/approved entries; a tournament row lock serializes concurrent admissions.
create function nexus_private.arena_guard_registration() returns trigger language plpgsql security definer set search_path='' as $$
declare t public.tournaments%rowtype; n int;
begin
 if TG_OP='UPDATE' then
   if (new.tournament_id,new.status,new.admin_hidden) is not distinct from (old.tournament_id,old.status,old.admin_hidden) then return new; end if;
   if new.tournament_id=old.tournament_id and old.status in ('pending','approved') and not old.admin_hidden then return new; end if;
 end if;
 if new.status not in ('pending','approved') or new.admin_hidden then return new; end if;
 select * into t from public.tournaments where id=new.tournament_id for update;
 if TG_OP='INSERT' and auth.uid() is not null and not public.is_admin() and exists(select 1 from public.settings where key='arena_maintenance' and value='on') then
   raise exception 'Registration is temporarily paused for maintenance';
 end if;
 if t.arena_capacity is not null then
   select count(*) into n from public.registrations r where r.tournament_id=t.id and r.status in ('pending','approved') and not r.admin_hidden and r.id<>new.id;
   if n>=t.arena_capacity then raise exception 'Tournament full. Join the waitlist instead.'; end if;
 end if;
 return new;
end $$;
revoke all on function nexus_private.arena_guard_registration() from public,anon,authenticated;
create trigger arena_guard_registration before insert or update of status,tournament_id,admin_hidden on public.registrations for each row execute function nexus_private.arena_guard_registration();
create function nexus_private.arena_stats(who uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('played',count(*),'wins',count(*) filter(where position=1),'kills',coalesce(sum(greatest(kills,0)),0),'points',coalesce(sum(greatest(points,0)),0),
 'xp',count(*)*50+count(*) filter(where position=1)*100+coalesce(sum(greatest(kills,0)),0)*5+coalesce(sum(greatest(points,0)),0))
 from public.registrations where user_id=who and status='approved' and (position is not null or kills is not null or points is not null)
$$;
revoke all on function nexus_private.arena_stats(uuid) from public,anon,authenticated;

create function nexus_private.arena_action(act text,arg jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); is_ad boolean; tid uuid; target uuid; sid uuid; cap uuid; p nexus_private.arena_profiles%rowtype; t public.tournaments%rowtype;
 d date:=(now() at time zone 'Asia/Karachi')::date; streak int:=0; s jsonb; n int; r int; labels text[]; i int; a text; b text; v text; outdata jsonb; 
begin
 if me is null or not public.cms_account_exists() then raise exception 'Sign in required' using errcode='42501'; end if;
 is_ad:=public.is_admin();
 if act like 'admin_%' and not is_ad then raise exception 'Admin required' using errcode='42501'; end if;
 if act in ('visit','profile','save_profile') then
  insert into nexus_private.arena_profiles(user_id) values(me) on conflict do nothing;
  if act='visit' then insert into nexus_private.arena_visits values(me,d) on conflict do nothing; end if;
  if act='save_profile' then
   if length(btrim(coalesce(arg->>'alias',''))) not between 2 and 30 then raise exception 'Use 2–30 characters for your player name';end if;
   update nexus_private.arena_profiles set alias=btrim(arg->>'alias'),bio=coalesce(arg->>'bio',''),visible=coalesce((arg->>'visible')::boolean,false),looking=coalesce((arg->>'looking')::boolean,false),frame=coalesce(arg->>'frame','cyan') where user_id=me;
  end if;
  select * into p from nexus_private.arena_profiles where user_id=me;
  if not exists(select 1 from nexus_private.arena_visits where user_id=me and day=d) then d:=d-1; end if;
  while exists(select 1 from nexus_private.arena_visits where user_id=me and day=d-streak) loop streak:=streak+1; exit when streak>=3660; end loop;
  s:=nexus_private.arena_stats(me);
  return jsonb_build_object('player_id',p.player_id,'alias',p.alias,'bio',p.bio,'visible',p.visible,'looking',p.looking,'frame',p.frame,'streak',streak,'stats',s,
   'history',(select coalesce(jsonb_agg(to_jsonb(x) order by x.match_date),'[]') from (select tour.name,tour.match_date,reg.kills,reg.points,reg.position from public.registrations reg join public.tournaments tour on tour.id=reg.tournament_id where reg.user_id=me and reg.status='approved' and (reg.position is not null or reg.kills is not null or reg.points is not null) order by tour.match_date desc limit 12) x),
   'followers',(select count(*) from nexus_private.arena_follows f join nexus_private.arena_profiles q on q.user_id=f.follower where f.followed=me and q.visible));
 elsif act='directory' then
  return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select q.player_id,q.alias,q.bio,q.looking,q.frame,nexus_private.arena_stats(q.user_id) stats,
   exists(select 1 from nexus_private.arena_follows f where follower=me and followed=q.user_id) following,
   (select count(*) from nexus_private.arena_follows f join nexus_private.arena_profiles z on z.user_id=f.follower where f.followed=q.user_id and z.visible) followers
   from nexus_private.arena_profiles q where q.visible and q.user_id<>me and (not coalesce((arg->>'looking')::boolean,false) or q.looking)
   and (not coalesce((arg->>'following')::boolean,false) or exists(select 1 from nexus_private.arena_follows f where f.follower=me and f.followed=q.user_id))
   and (coalesce(arg->>'search','')='' or position(lower(left(arg->>'search',60)) in lower(q.alias))>0)
   order by q.alias,q.player_id limit 80) x);
 elsif act='follow' then
  select user_id into target from nexus_private.arena_profiles where player_id=(arg->>'id')::uuid and visible;
  if target is null or target=me then raise exception 'Player not available'; end if;
  if coalesce((arg->>'on')::boolean,false) then insert into nexus_private.arena_follows values(me,target) on conflict do nothing;
  else delete from nexus_private.arena_follows where follower=me and followed=target;end if;
  return 'true';
 elsif act in ('squad','squad_brand','squad_role') then
  select m.squad_id into sid from nexus_private.squad_members m where m.user_id=me;
  if sid is null then return null; end if;
  select captain into cap from nexus_private.squads where id=sid for update;
  if act<>'squad' and cap<>me then raise exception 'Captain only' using errcode='42501';end if;
  if act='squad_role' then
   target:=nullif(arg->>'user_id','')::uuid;
   if target is null then delete from nexus_private.arena_co_captains where squad_id=sid;
   else
    if target=cap or not exists(select 1 from nexus_private.squad_members where squad_id=sid and user_id=target) then raise exception 'Choose a squad member';end if;
    insert into nexus_private.arena_co_captains values(sid,target) on conflict(squad_id) do update set user_id=excluded.user_id;
   end if;
  elsif act='squad_brand' then
   a:=nullif(arg->>'logo',''); b:=nullif(arg->>'banner',''); v:=coalesce(arg->>'color','#55d9ff');
   if (a is not null and a !~ ('^https://rkklgzckvnzpzbsijxdi[.]supabase[.]co/storage/v1/object/public/avatars/'||me::text||'/[0-9a-f-]{36}$')) or (b is not null and b !~ ('^https://rkklgzckvnzpzbsijxdi[.]supabase[.]co/storage/v1/object/public/avatars/'||me::text||'/[0-9a-f-]{36}$')) or v !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Upload images using Nexus';end if;
   update nexus_private.squads set arena_logo=a,arena_banner=b,arena_color=v where id=sid;
  end if;
  return (select jsonb_build_object('logo',sq.arena_logo,'banner',sq.arena_banner,'color',sq.arena_color,'co_captain',(select user_id from nexus_private.arena_co_captains where squad_id=sid),'invite_code',case when cap=me or exists(select 1 from nexus_private.arena_co_captains where squad_id=sid and user_id=me) then sq.invite_code else null end,
   'stats', (select jsonb_build_object('points',coalesce(sum((x->>'points')::bigint),0),'wins',coalesce(sum((x->>'wins')::bigint),0)) from (select nexus_private.arena_stats(m.user_id) x from nexus_private.squad_members m where m.squad_id=sid) z)) from nexus_private.squads sq where sq.id=sid);
 elsif act='tournaments' then
  return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select tour.id,tour.arena_capacity capacity,
  (select count(*) from public.registrations q where q.tournament_id=tour.id and q.status in ('pending','approved') and not q.admin_hidden) used,
  (select count(*) from nexus_private.arena_waitlist w where w.tournament_id=tour.id and not exists(select 1 from public.registrations q where q.tournament_id=tour.id and q.user_id=w.user_id)) waiting,
  exists(select 1 from nexus_private.arena_waitlist w where w.tournament_id=tour.id and w.user_id=me) queued
  from public.tournaments tour where not tour.deleted) x);
 elsif act in ('wait_join','wait_leave','bracket','feedback','admin_waitlist','admin_invite','admin_bracket_start','admin_bracket_result','admin_bracket_next','admin_archive','admin_restore','admin_config') then
  tid:=(arg->>'tournament')::uuid;
  select * into t from public.tournaments where id=tid for update;
  if not found or (t.deleted and act<>'admin_restore') then raise exception 'Tournament not available';end if;
  if act in ('wait_join','wait_leave') then
   if act='wait_leave' then delete from nexus_private.arena_waitlist where tournament_id=tid and user_id=me;
   else
    if not public.cms_can_register() or t.match_date<=now() or exists(select 1 from public.registrations where tournament_id=tid and user_id=me) then raise exception 'Waitlist unavailable';end if;
    if t.arena_capacity is null or (select count(*) from public.registrations where tournament_id=tid and status in ('pending','approved') and not admin_hidden)<t.arena_capacity then raise exception 'Registration is available now';end if;
    insert into nexus_private.arena_waitlist(tournament_id,user_id) values(tid,me) on conflict do nothing;
   end if;return 'true';
  elsif act='feedback' then
   if t.match_date+interval '1 hour'>now() or not exists(select 1 from public.registrations where tournament_id=tid and user_id=me and status='approved') then raise exception 'Only approved participants may rate completed matches';end if;
   insert into nexus_private.arena_feedback(tournament_id,user_id,rating,message) values(tid,me,(arg->>'rating')::int,coalesce(arg->>'message',''))
   on conflict(user_id,tournament_id) do update set rating=excluded.rating,message=excluded.message,reviewed=false;return 'true';
  elsif act='admin_waitlist' then
   return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at),'[]') from (select w.user_id,w.created_at,w.invited_at,coalesce(prof.alias,'Nexus Player') alias from nexus_private.arena_waitlist w left join nexus_private.arena_profiles prof on prof.user_id=w.user_id where w.tournament_id=tid and not exists(select 1 from public.registrations q where q.tournament_id=tid and q.user_id=w.user_id) order by w.created_at limit 256) x);
  elsif act='admin_invite' then
   target:=(arg->>'user_id')::uuid;
   if t.match_date<=now() or (t.arena_capacity is not null and (select count(*) from public.registrations where tournament_id=tid and status in ('pending','approved') and not admin_hidden)>=t.arena_capacity) then raise exception 'No open tournament slot';end if;
   update nexus_private.arena_waitlist set invited_at=now() where tournament_id=tid and user_id=target and invited_at is null;
   if not found then raise exception 'Already invited or not waitlisted';end if;
   insert into public.nexus_notice_jobs(kind,title,body,target_user,due_at) values('announcement','Tournament slot available',left(t.name,700)||' — Registration is open. Visit Nexus to register; slots are first come, first served.',target,now());
   return 'true';
  elsif act='admin_config' then
   n:=nullif(arg->>'capacity','')::int;
   if n is not null and n<(select count(*) from public.registrations where tournament_id=tid and status in ('pending','approved') and not admin_hidden) then raise exception 'Capacity cannot be lower than active entries';end if;
   update public.tournaments set arena_capacity=n,arena_rules=coalesce(arg->>'rules','') where id=tid;return 'true';
  elsif act='admin_archive' then
   if t.match_date+interval '1 hour'>now() then raise exception 'Only completed tournaments may be archived';end if;
   update public.tournaments set deleted=true,arena_archived_at=now() where id=tid;return 'true';
  elsif act='admin_restore' then
   if t.arena_archived_at is null then raise exception 'Not an arena archive';end if;
   update public.tournaments set deleted=false,arena_archived_at=null where id=tid;return 'true';
  elsif act in ('admin_bracket_start','admin_bracket_next') then
   if t.mode<>'Clash Squad' then raise exception 'Brackets are for Clash Squad';end if;
   select coalesce(max(round),0) into r from nexus_private.arena_bracket where tournament_id=tid;
   if act='admin_bracket_start' then
    if r<>0 then raise exception 'Bracket already exists';end if;
    if t.match_date>now() then raise exception 'Start bracket at match time after registration closes';end if;
    select array_agg(label order by created_at,id) into labels from (select id,created_at,left(coalesce(nullif(btrim(team_name),''),'Team'),60)||' #'||row_number() over(order by created_at,id) label from public.registrations where tournament_id=tid and status='approved' and not admin_hidden order by created_at,id limit 256) q;
    if coalesce(cardinality(labels),0)<2 then raise exception 'At least two approved teams required';end if;
   else
    if r=0 or exists(select 1 from nexus_private.arena_bracket where tournament_id=tid and round=r and winner is null) then raise exception 'Complete all matches in the current round';end if;
    select array_agg(case q.winner when 1 then q.a else q.b end order by q.slot) into labels from nexus_private.arena_bracket q where q.tournament_id=tid and q.round=r;
    if cardinality(labels)<2 then raise exception 'Champion already decided';end if;
   end if;
   for i in 1..cardinality(labels) by 2 loop
    insert into nexus_private.arena_bracket(tournament_id,round,slot,a,b,winner) values(tid,r+1,(i+1)/2,labels[i],labels[i+1],case when labels[i+1] is null then 1 end);
   end loop;
  elsif act='admin_bracket_result' then
   r:=(arg->>'round')::int; i:=(arg->>'slot')::int;n:=(arg->>'winner')::int;
   if n not in (1,2) or n is null or exists(select 1 from nexus_private.arena_bracket where tournament_id=tid and round>r) then raise exception 'Round is locked or winner invalid';end if;
   update nexus_private.arena_bracket set winner=n where tournament_id=tid and round=r and slot=i and b is not null;
   if not found then raise exception 'Match not found';end if;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('round',q.round,'slot',q.slot,'a',q.a,'b',q.b,'winner',q.winner) order by q.round,q.slot),'[]') from nexus_private.arena_bracket q where tournament_id=tid);
 elsif act='admin_feedback' then
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') from (select f.id,tour.name,prof.alias,f.rating,f.message,f.reviewed,f.created_at from nexus_private.arena_feedback f join public.tournaments tour on tour.id=f.tournament_id left join nexus_private.arena_profiles prof on prof.user_id=f.user_id order by f.created_at desc limit 200) x);
 elsif act='admin_review' then
  update nexus_private.arena_feedback set reviewed=true where id=(arg->>'id')::uuid;return 'true';
 elsif act='admin_duplicates' then
  return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select tour.name, player->>'uid' uid,count(distinct reg.id) entries from public.registrations reg join public.tournaments tour on tour.id=reg.tournament_id cross join lateral jsonb_array_elements(case when jsonb_typeof(reg.players)='array' then reg.players else '[]'::jsonb end) player where not tour.deleted and not reg.admin_hidden and reg.status in ('pending','approved') and coalesce(player->>'uid','') ~ '^[0-9]{1,24}$' group by tour.id,tour.name,player->>'uid' having count(distinct reg.id)>1 order by count(distinct reg.id) desc limit 200) x);
 elsif act='admin_maintenance' then
  insert into public.settings(key,value) values('arena_maintenance',case when (arg->>'on')::boolean then 'on' else 'off' end) on conflict(key) do update set value=excluded.value;return 'true';
 end if;
 raise exception 'Unknown arena action';
end $$;
revoke all on function nexus_private.arena_action(text,jsonb) from public,anon;
grant execute on function nexus_private.arena_action(text,jsonb) to authenticated;
create function public.nexus_arena(act text,arg jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$ select nexus_private.arena_action(act,arg) $$;
revoke all on function public.nexus_arena(text,jsonb) from public,anon;
grant execute on function public.nexus_arena(text,jsonb) to authenticated;

create trigger nexus_audit after insert or update or delete on nexus_private.arena_bracket for each row execute function nexus_private.log_admin_change();
create trigger nexus_audit after update on nexus_private.arena_feedback for each row execute function nexus_private.log_admin_change();
