-- Public season leaderboard: aggregate only published results, never expose registration owner IDs or contact/payment data.
begin;

create or replace function public.cms_season_leaderboard(p_season integer default null)
returns table (
  season integer,
  team_name text,
  tournaments_played bigint,
  wins bigint,
  total_kills bigint,
  total_points bigint,
  prize_total numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with scored as (
    select
      extract(year from t.match_date)::integer as season,
      r.user_id,
      coalesce(
        nullif(btrim(r.team_name), ''),
        nullif(btrim(r.players -> 0 ->> 'name'), ''),
        'Unknown player'
      ) as team_name,
      coalesce(r.kills, 0)::bigint as kills,
      coalesce(r.points, 0)::bigint as points,
      coalesce(r.prize_won, 0)::numeric as prize_won,
      case when r.position = 1 then 1 else 0 end::bigint as win
    from public.registrations r
    join public.tournaments t on t.id = r.tournament_id
    where r.status = 'approved'
      and not r.admin_hidden
      and not t.deleted
      and (r.position is not null or r.kills is not null or r.points is not null)
      and (p_season is null or extract(year from t.match_date)::integer = p_season)
  )
  select
    s.season,
    s.team_name,
    count(*)::bigint,
    sum(s.win)::bigint,
    sum(s.kills)::bigint,
    sum(s.points)::bigint,
    sum(s.prize_won)::numeric
  from scored s
  group by s.season, s.user_id, s.team_name
  order by sum(s.points) desc, sum(s.kills) desc, sum(s.win) desc, s.team_name asc
  limit 100;
$$;

revoke all on function public.cms_season_leaderboard(integer) from public;
grant execute on function public.cms_season_leaderboard(integer) to anon, authenticated;

commit;
