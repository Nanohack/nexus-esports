
create or replace function nexus_private.team_name_key(p_name text) returns text
language sql immutable strict set search_path='' as $$ select lower(regexp_replace(btrim(p_name),'\s+',' ','g')) $$;
alter table nexus_private.team_name_claims drop constraint team_name_claims_check;
update nexus_private.team_name_claims set name=regexp_replace(btrim(name),'\s+',' ','g'),normalized_name=nexus_private.team_name_key(name);
alter table nexus_private.team_name_claims add constraint team_name_claims_normalized check(normalized_name=nexus_private.team_name_key(name));
drop index nexus_private.arena_squad_name_unique;
create unique index arena_squad_name_unique on nexus_private.squads(nexus_private.team_name_key(name));
drop index public.arena_registration_team_unique;
create unique index arena_registration_team_unique on public.registrations(tournament_id,nexus_private.team_name_key(team_name)) where team_name is not null and btrim(team_name)<>'';
create or replace function nexus_private.normalize_squad_name() returns trigger language plpgsql set search_path='' as $$
begin new.name:=regexp_replace(btrim(new.name),'\s+',' ','g');return new;end $$;
create trigger arena_normalize_squad_name before insert or update of name on nexus_private.squads for each row execute function nexus_private.normalize_squad_name();
create or replace function nexus_private.claim_team_name(p_name text,p_actor uuid,p_squad uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare v_name text:=regexp_replace(btrim(p_name),'\s+',' ','g');v_key text;c nexus_private.team_name_claims%rowtype;
begin
 if p_actor is null or v_name is null or char_length(v_name) not between 2 and 40 then raise exception 'Team name must be 2–40 characters';end if;
 v_key:=nexus_private.team_name_key(v_name);
 insert into nexus_private.team_name_claims(normalized_name,name,owner_id,squad_id) values(v_key,v_name,p_actor,p_squad) on conflict(normalized_name) do nothing;
 select * into c from nexus_private.team_name_claims where normalized_name=v_key for update;
 if c.owner_id<>p_actor and not exists(select 1 from nexus_private.squad_members m where m.squad_id=c.squad_id and m.user_id=p_actor) then raise exception 'Team name already taken. Choose another name.' using errcode='23505';end if;
 if p_squad is not null then
   if c.squad_id is not null and c.squad_id<>p_squad then raise exception 'Team name already taken. Choose another name.' using errcode='23505';end if;
   update nexus_private.team_name_claims set squad_id=p_squad,name=v_name,owner_id=p_actor where normalized_name=v_key;
 end if;
end $$;
create or replace function nexus_private.claim_registration_team_name() returns trigger language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=coalesce(new.user_id,new.archived_user_id);v_mode text;
begin
 if nullif(btrim(new.team_name),'') is null then
   if tg_op='INSERT' then select mode into v_mode from public.tournaments where id=new.tournament_id;if v_mode is distinct from 'Solo' then raise exception 'Enter a unique team name before registration.';end if;end if;
   new.team_name:=null;return new;
 end if;
 new.team_name:=regexp_replace(btrim(new.team_name),'\s+',' ','g');
 if tg_op='INSERT' or new.team_name is distinct from old.team_name or new.user_id is distinct from old.user_id then perform nexus_private.claim_team_name(new.team_name,v_actor,null);end if;
 return new;
end $$;
do $$
declare def text; oldline text:='a text:=lower(regexp_replace(left(btrim(coalesce(arg->>''search'','''')),80),''^@'',''''));';
begin
 select pg_get_functiondef('nexus_private.arena_social_search_v2(uuid,jsonb)'::regprocedure) into def;
 if position(oldline in def)=0 then raise exception 'Search function declaration not found';end if;
 def:=replace(def,oldline,'a text:=nexus_private.team_name_key(regexp_replace(left(btrim(coalesce(arg->>''search'','''')),80),''^@'',''''));');
 execute def;
end $$;
