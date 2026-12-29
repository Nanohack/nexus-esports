
-- Unique public handles, searchable game UID, and durable team-name ownership.
alter table nexus_private.arena_profiles add column username text;
alter table nexus_private.arena_profiles add column free_fire_uid text;
update nexus_private.arena_profiles p
set username='player'||lpad(p.player_number::text,4,'0'),
    free_fire_uid=case when u.raw_user_meta_data->>'free_fire_uid' ~ '^[0-9]{1,24}$' then u.raw_user_meta_data->>'free_fire_uid' else null end
from auth.users u where u.id=p.user_id;
alter table nexus_private.arena_profiles alter column username set not null;
alter table nexus_private.arena_profiles add constraint arena_username_format check (username ~ '^[a-z0-9][a-z0-9_]{2,29}$');
alter table nexus_private.arena_profiles add constraint arena_free_fire_uid_format check (free_fire_uid is null or free_fire_uid ~ '^[0-9]{1,24}$');
create unique index arena_username_unique on nexus_private.arena_profiles(lower(username));
create index arena_profiles_game_uid_idx on nexus_private.arena_profiles(free_fire_uid) where free_fire_uid is not null;
create or replace function nexus_private.arena_identity_defaults() returns trigger language plpgsql set search_path='' as $$
begin
 if new.username is null then new.username:='player'||lpad(new.player_number::text,4,'0'); end if;
 new.username:=lower(btrim(new.username));
 return new;
end $$;
create trigger arena_identity_defaults before insert or update of username on nexus_private.arena_profiles for each row execute function nexus_private.arena_identity_defaults();

create table nexus_private.team_name_claims(
 id uuid not null default gen_random_uuid() unique,
 normalized_name text primary key,
 name text not null check(char_length(btrim(name)) between 2 and 40),
 owner_id uuid not null references auth.users(id) on delete cascade,
 squad_id uuid references nexus_private.squads(id) on delete set null,
 created_at timestamptz not null default now(),
 check(normalized_name=lower(btrim(name)))
);
alter table nexus_private.team_name_claims enable row level security;
revoke all on nexus_private.team_name_claims from public,anon,authenticated;
insert into nexus_private.team_name_claims(normalized_name,name,owner_id,squad_id)
select lower(btrim(name)),btrim(name),captain,id from nexus_private.squads;
insert into nexus_private.team_name_claims(normalized_name,name,owner_id)
select distinct on(lower(btrim(team_name))) lower(btrim(team_name)),btrim(team_name),user_id
from public.registrations where user_id is not null and nullif(btrim(team_name),'') is not null
order by lower(btrim(team_name)),created_at,id
on conflict(normalized_name) do nothing;

create or replace function nexus_private.claim_team_name(p_name text,p_actor uuid,p_squad uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare v_name text:=btrim(p_name); v_key text; c nexus_private.team_name_claims%rowtype;
begin
 if p_actor is null or v_name is null or char_length(v_name) not between 2 and 40 then raise exception 'Team name must be 2–40 characters'; end if;
 v_key:=lower(v_name);
 insert into nexus_private.team_name_claims(normalized_name,name,owner_id,squad_id)
 values(v_key,v_name,p_actor,p_squad) on conflict(normalized_name) do nothing;
 select * into c from nexus_private.team_name_claims where normalized_name=v_key for update;
 if c.owner_id<>p_actor and not exists(select 1 from nexus_private.squad_members m where m.squad_id=c.squad_id and m.user_id=p_actor) then
   raise exception 'Team name already taken. Choose another name.' using errcode='23505';
 end if;
 if p_squad is not null then
   if c.squad_id is not null and c.squad_id<>p_squad then raise exception 'Team name already taken. Choose another name.' using errcode='23505'; end if;
   update nexus_private.team_name_claims set squad_id=p_squad,name=v_name where normalized_name=v_key;
 end if;
end $$;
revoke all on function nexus_private.claim_team_name(text,uuid,uuid) from public,anon,authenticated;

create or replace function nexus_private.claim_squad_name() returns trigger language plpgsql security definer set search_path='' as $$
begin perform nexus_private.claim_team_name(new.name,new.captain,new.id); return new; end $$;
create trigger arena_claim_squad_name after insert or update of name,captain on nexus_private.squads for each row execute function nexus_private.claim_squad_name();
create unique index arena_squad_name_unique on nexus_private.squads(lower(btrim(name)));

create or replace function nexus_private.claim_registration_team_name() returns trigger language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=coalesce(new.user_id,new.archived_user_id); v_mode text;
begin
 if nullif(btrim(new.team_name),'') is null then
   if tg_op='INSERT' then
     select mode into v_mode from public.tournaments where id=new.tournament_id;
     if v_mode is distinct from 'Solo' then raise exception 'Enter a unique team name before registration.'; end if;
   end if;
   new.team_name:=null; return new;
 end if;
 new.team_name:=btrim(new.team_name);
 if tg_op='INSERT' or new.team_name is distinct from old.team_name or new.user_id is distinct from old.user_id then
   perform nexus_private.claim_team_name(new.team_name,v_actor,null);
 end if;
 return new;
end $$;
create trigger arena_claim_registration_team before insert or update of team_name,user_id on public.registrations for each row execute function nexus_private.claim_registration_team_name();
create unique index arena_registration_team_unique on public.registrations(tournament_id,lower(btrim(team_name))) where team_name is not null and btrim(team_name)<>'';

create or replace function nexus_private.arena_social_card(who uuid, viewer uuid) returns jsonb
language sql stable set search_path='' as $$
 SELECT jsonb_build_object(
 'player_id',q.player_id,'player_code',q.player_code,'username',q.username,'free_fire_uid',q.free_fire_uid,'alias',q.alias,'bio',q.bio,'frame',q.frame,'looking',q.looking,
 'is_self',q.user_id=viewer,
 'photo',case when coalesce(u.raw_user_meta_data->>'photo','') ~ ('^https://rkklgzckvnzpzbsijxdi[.]supabase[.]co/storage/v1/object/public/avatars/'||q.user_id::text||'/[0-9a-f-]{36}$') then u.raw_user_meta_data->>'photo' else null end,
 'stats',nexus_private.arena_stats(q.user_id),
 'followers',(select count(*) from nexus_private.arena_follows f where f.followed=q.user_id),
 'following_count',(select count(*) from nexus_private.arena_follows f where f.follower=q.user_id),
 'is_following',exists(select 1 from nexus_private.arena_follows f where f.follower=viewer and f.followed=q.user_id),
 'squad',(select jsonb_build_object('name',sq.name,'logo',sq.arena_logo,'role',case when sq.captain=q.user_id then 'Captain' else 'Member' end,'members',(select count(*) from nexus_private.squad_members sm where sm.squad_id=sq.id)) from nexus_private.squad_members m join nexus_private.squads sq on sq.id=m.squad_id where m.user_id=q.user_id)
 ) FROM nexus_private.arena_profiles q JOIN auth.users u ON u.id=q.user_id
 WHERE q.user_id=who AND (q.visible OR q.user_id=viewer)
$$;

create or replace function nexus_private.arena_social_search_v2(viewer uuid,arg jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a text:=lower(regexp_replace(left(btrim(coalesce(arg->>'search','')),80),'^@',''));
 rawq text:=btrim(coalesce(arg->>'search','')); offn int:=case when coalesce(arg->>'offset','') ~ '^[0-9]{1,6}$' then (arg->>'offset')::int else 0 end;
 filter_name text:=coalesce(arg->>'filter','all'); outdata jsonb;
begin
 if viewer is null or viewer is distinct from auth.uid() then raise exception 'Sign in required' using errcode='42501'; end if;
 if filter_name not in ('all','looking','following') then filter_name:='all'; end if;
 with candidates as (
   select q.user_id,q.player_id,q.alias,
     (select count(*) from nexus_private.arena_follows f where f.followed=q.user_id) follower_count
   from nexus_private.arena_profiles q join auth.users u on u.id=q.user_id
   where q.visible and (filter_name<>'looking' or q.looking)
     and (filter_name<>'following' or exists(select 1 from nexus_private.arena_follows f where f.follower=viewer and f.followed=q.user_id))
     and (rawq='' or (a<>'' and (
       position(a in lower(q.alias))>0 or position(a in q.username)>0
       or a=q.player_id::text or a=lower(q.player_code) or a=q.free_fire_uid
       or exists(select 1 from nexus_private.squad_members sm join nexus_private.squads sq on sq.id=sm.squad_id where sm.user_id=q.user_id and position(a in lower(sq.name))>0)
       or exists(select 1 from nexus_private.team_name_claims tc where tc.owner_id=q.user_id and position(a in tc.normalized_name)>0)
     )))
   order by follower_count desc,lower(q.alias),q.player_id offset offn limit 25
 ), page as (select * from candidates order by follower_count desc,lower(alias),player_id limit 24)
 select jsonb_build_object(
   'rows',coalesce((select jsonb_agg(nexus_private.arena_social_card(user_id,viewer) order by follower_count desc,lower(alias),player_id) from page),'[]'::jsonb),
   'has_more',(select count(*)>24 from candidates),
   'teams',coalesce((select jsonb_agg(to_jsonb(t) order by lower(t.name),t.team_id) from (
     select c.id team_id,c.name,c.squad_id,coalesce(sq.arena_logo,u.raw_user_meta_data->>'team_logo') logo,
       (select count(*) from nexus_private.squad_members sm where sm.squad_id=c.squad_id) members,
       p.player_id captain_player_id,p.alias captain_alias,(c.squad_id is not null) is_squad
     from nexus_private.team_name_claims c
     left join nexus_private.squads sq on sq.id=c.squad_id
     left join nexus_private.arena_profiles p on p.user_id=c.owner_id and p.visible
     left join auth.users u on u.id=c.owner_id
     where offn=0 and filter_name='all' and a<>'' and position(a in c.normalized_name)>0
       and (p.user_id is not null or exists(select 1 from nexus_private.squad_members sm join nexus_private.arena_profiles mp on mp.user_id=sm.user_id where sm.squad_id=c.squad_id and mp.visible))
     order by lower(c.name),c.id limit 8
   ) t),'[]'::jsonb)
 ) into outdata;
 return outdata;
end $$;
revoke all on function nexus_private.arena_social_search_v2(uuid,jsonb) from public,anon,authenticated;

create or replace function public.nexus_arena(act text,arg jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); result jsonb; p nexus_private.arena_profiles%rowtype; v_username text; v_uid text;
begin
 if me is null or not public.cms_account_exists() then raise exception 'Sign in required' using errcode='42501'; end if;
 if act='social_search' then return nexus_private.arena_social_search_v2(me,arg); end if;
 if act='save_profile' then
   if arg ? 'username' then
     v_username:=lower(regexp_replace(btrim(coalesce(arg->>'username','')),'^@',''));
     if v_username !~ '^[a-z0-9][a-z0-9_]{2,29}$' then raise exception 'Username must be 3–30 letters, numbers or underscores.'; end if;
     if exists(select 1 from nexus_private.arena_profiles q where lower(q.username)=v_username and q.user_id<>me) then raise exception 'Username already taken. Choose another username.' using errcode='23505'; end if;
   end if;
   if arg ? 'free_fire_uid' then
     v_uid:=nullif(btrim(coalesce(arg->>'free_fire_uid','')),'');
     if v_uid is not null and v_uid !~ '^[0-9]{1,24}$' then raise exception 'Enter a numeric Free Fire UID.'; end if;
   end if;
 end if;
 result:=nexus_private.arena_action(act,arg);
 if act='save_profile' then
   begin
     update nexus_private.arena_profiles set username=case when arg ? 'username' then v_username else username end,
       free_fire_uid=case when arg ? 'free_fire_uid' then v_uid else free_fire_uid end where user_id=me;
   exception when unique_violation then raise exception 'Username already taken. Choose another username.' using errcode='23505';
   end;
 end if;
 if act in ('visit','profile','save_profile') then
   select * into p from nexus_private.arena_profiles where user_id=me;
   result:=result||jsonb_build_object('username',p.username,'free_fire_uid',p.free_fire_uid);
 end if;
 return result;
end $$;
revoke all on function public.nexus_arena(text,jsonb) from public,anon;
grant execute on function public.nexus_arena(text,jsonb) to authenticated;
