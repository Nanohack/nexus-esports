-- Approved entries protect accounts only while their tournament is active.
-- Preserve approved payment and result history; no accounts are deleted by this migration.
-- Match completion follows the site's existing one-hour matchPhase/timeStatus rule.
create or replace function nexus_private.tournament_protects_player(p_status text, p_deleted boolean, p_match_date timestamptz)
returns boolean language sql stable set search_path = ''
as $$
  select p_deleted is distinct from true and p_status is distinct from 'ended'
    and (p_match_date is null or p_match_date + interval '1 hour' > now());
$$;
revoke all on function nexus_private.tournament_protects_player(text,boolean,timestamptz) from public,anon,authenticated;

-- Historical approvals may be archived, but an archived pending/rejected entry
-- cannot become approved, and an archived approval cannot be moved to an active event.
create or replace function nexus_private.guard_archived_approval()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare active_event boolean;
begin
  if new.user_id is not null or new.status is distinct from 'approved' then return new; end if;
  if TG_OP = 'INSERT' then raise exception 'Archived entries cannot be newly approved.' using errcode='23514'; end if;
  if old.status is distinct from 'approved' or new.tournament_id is distinct from old.tournament_id
      or new.archived_user_id is distinct from coalesce(old.user_id,old.archived_user_id) then
    raise exception 'Archived entries cannot be newly approved or reassigned.' using errcode='23514';
  end if;
  select nexus_private.tournament_protects_player(t.status,t.deleted,t.match_date)
    into active_event from public.tournaments t where t.id=new.tournament_id for update;
  if active_event is distinct from false then
    raise exception 'Approved entries in active tournaments are protected.' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function nexus_private.guard_archived_approval() from public,anon,authenticated;
create trigger cms_guard_archived_approval before insert or update of user_id,archived_user_id,status,tournament_id
on public.registrations for each row execute function nexus_private.guard_archived_approval();
alter table public.registrations drop constraint cms_archived_registration_not_approved;

-- A tournament cannot be reopened/rescheduled into an active state with an
-- archived approved entrant. The tournament row lock serializes this with deletion.
create or replace function nexus_private.guard_tournament_reactivation()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if nexus_private.tournament_protects_player(new.status,new.deleted,new.match_date)
    and exists(select 1 from public.registrations r where r.tournament_id=new.id
      and r.user_id is null and r.status='approved') then
    raise exception 'Cannot reopen a tournament with archived approved players. Create a new tournament.' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function nexus_private.guard_tournament_reactivation() from public,anon,authenticated;
create trigger cms_guard_tournament_reactivation before update of status,deleted,match_date
on public.tournaments for each row execute function nexus_private.guard_tournament_reactivation();

-- Use a separate RPC to keep the existing cms_players signature compatible.
create or replace function public.cms_players_with_protection(p_search text default '', p_offset integer default 0)
returns table(user_id uuid, email text, name text, created_at timestamptz, blocked boolean,
  registrations bigint, is_admin boolean, has_approved boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  return query
    select p.user_id,p.email,p.name,p.created_at,p.blocked,p.registrations,
      exists(select 1 from public.cms_admins a where a.user_id=p.user_id),
      exists(select 1 from public.registrations r join public.tournaments t on t.id=r.tournament_id
        where r.user_id=p.user_id and r.status='approved'
          and nexus_private.tournament_protects_player(t.status,t.deleted,t.match_date))
    from public.cms_players(p_search,p_offset) p
    order by p.created_at desc,p.user_id;
end $$;
revoke all on function public.cms_players_with_protection(text,integer) from public,anon,authenticated;
grant execute on function public.cms_players_with_protection(text,integer) to authenticated;

create or replace function public.cms_delete_player(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  if p_user is null or p_user = actor then raise exception 'Cannot delete your own account.'; end if;
  -- Serialize account deletion against new registration/admin FK references.
  perform 1 from auth.users u where u.id=p_user for update;
  if not found then raise exception 'Player account not found.'; end if;
  if exists(select 1 from public.cms_admins a where a.user_id=p_user) then
    raise exception 'Administrator accounts are protected.';
  end if;
  -- Lock existing entries before checking statuses; an approval racing deletion
  -- either wins the lock and prevents deletion or fails the archive trigger.
  perform 1 from public.registrations r where r.user_id=p_user for update;
  -- Lock corresponding tournament rows before evaluating the current lifecycle.
  perform t.id from public.tournaments t
    where exists(select 1 from public.registrations r where r.user_id=p_user and r.status='approved' and r.tournament_id=t.id)
    order by t.id for update;
  if exists(select 1 from public.registrations r join public.tournaments t on t.id=r.tournament_id
    where r.user_id=p_user and r.status='approved'
      and nexus_private.tournament_protects_player(t.status,t.deleted,t.match_date)) then
    raise exception 'Approved entries in active tournaments are protected.';
  end if;
  -- Preserve payment rows, proof paths, statuses and original account ID.
  update public.registrations set archived_user_id=p_user,user_id=null where user_id=p_user;
  -- Transfer ownership metadata to the administrator, never delete objects
  -- or change the physical storage path. Existing proof links stay intact.
  update storage.objects o set owner=actor,owner_id=actor::text
    where coalesce(o.owner_id,o.owner::text,'')=p_user::text;
  delete from public.push_subscriptions where user_id=p_user;
  delete from public.cms_player_blocks where user_id=p_user;
  delete from auth.users where id=p_user;
end $$;
revoke all on function public.cms_delete_player(uuid) from public,anon,authenticated;
grant execute on function public.cms_delete_player(uuid) to authenticated;

-- Keep historical leaderboard grouping by original account, not a common NULL owner.
create or replace function public.cms_season_leaderboard(p_season integer default null)
returns table (season integer, team_name text, tournaments_played bigint, wins bigint, total_kills bigint, total_points bigint, prize_total numeric)
language sql stable security definer set search_path = ''
as $$
  with scored as (
    select extract(year from t.match_date)::integer as season, coalesce(r.user_id,r.archived_user_id) as user_id,
      coalesce(nullif(btrim(r.team_name),''),nullif(btrim(r.players -> 0 ->> 'name'),''),'Unknown player') as team_name,
      coalesce(r.kills,0)::bigint as kills, coalesce(r.points,0)::bigint as points,
      coalesce(r.prize_won,0)::numeric as prize_won,
      case when r.position=1 then 1 else 0 end::bigint as win
    from public.registrations r join public.tournaments t on t.id=r.tournament_id
    where r.status='approved' and not r.admin_hidden and not t.deleted
      and (r.position is not null or r.kills is not null or r.points is not null)
      and (p_season is null or extract(year from t.match_date)::integer=p_season)
  )
  select s.season,s.team_name,count(*)::bigint,sum(s.win)::bigint,sum(s.kills)::bigint,
    sum(s.points)::bigint,sum(s.prize_won)::numeric
  from scored s group by s.season,s.user_id,s.team_name
  order by sum(s.points) desc,sum(s.kills) desc,sum(s.win) desc,s.team_name asc limit 100;
$$;
revoke all on function public.cms_season_leaderboard(integer) from public;
grant execute on function public.cms_season_leaderboard(integer) to anon,authenticated;
