-- Existing published_at doubles as the release time: future timestamps stay private.
alter policy cms_room_read on public.cms_match_rooms
to authenticated
using (
  (select public.is_admin()) or (
    published_at <= now() and exists (
      select 1 from public.registrations r
      join public.tournaments t on t.id = r.tournament_id
      where r.tournament_id = cms_match_rooms.tournament_id
        and r.user_id = (select auth.uid()) and r.status = 'approved'
        and not t.deleted
    )
  )
);
-- Admin-only cancellation, permitted only while the schedule is unreleased.
grant delete on public.cms_match_rooms to authenticated;
create policy cms_room_cancel_schedule on public.cms_match_rooms
for delete to authenticated
using ((select public.is_admin()) and published_at > now());
-- Keep the existing immediate-publish RPC compatible with scheduled credentials.
create or replace function public.cms_publish_room(p_tournament uuid, p_room_id text, p_password text)
returns boolean language plpgsql security definer set search_path = ''
as $function$
declare changed boolean;
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode = '42501'; end if;
  if not exists(select 1 from public.tournaments where id = p_tournament and not deleted) then
    raise exception 'Tournament not found';
  end if;
  if p_room_id is null or p_password is null or length(btrim(p_room_id)) not between 1 and 100
    or length(btrim(p_password)) not between 1 and 100 then
    raise exception 'Enter room ID and password (1–100 characters each)';
  end if;
  insert into public.cms_match_rooms(tournament_id,room_id,room_password)
  values (p_tournament,btrim(p_room_id),btrim(p_password))
  on conflict (tournament_id) do update set room_id=excluded.room_id,
    room_password=excluded.room_password, published_at=clock_timestamp()
    where (cms_match_rooms.room_id,cms_match_rooms.room_password)
      is distinct from (excluded.room_id,excluded.room_password)
      or cms_match_rooms.published_at > now()
  returning true into changed;
  return coalesce(changed,false);
end $function$;
-- Invoker function: RLS still enforces admin-only writes.
create or replace function public.cms_schedule_room(p_tournament uuid, p_room_id text, p_password text, p_release_at timestamptz)
returns void language plpgsql security invoker set search_path = ''
as $function$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode = '42501'; end if;
  if p_release_at is null or p_release_at <= now() then
    raise exception 'Choose a future release time';
  end if;
  if not exists(select 1 from public.tournaments where id=p_tournament and not deleted and match_date >= p_release_at) then
    raise exception 'Release time must be before or at the scheduled match time';
  end if;
  if p_room_id is null or p_password is null or length(btrim(p_room_id)) not between 1 and 100
    or length(btrim(p_password)) not between 1 and 100 then
    raise exception 'Enter room ID and password (1–100 characters each)';
  end if;
  insert into public.cms_match_rooms(tournament_id,room_id,room_password,published_at)
  values (p_tournament,btrim(p_room_id),btrim(p_password),p_release_at)
  on conflict(tournament_id) do update set room_id=excluded.room_id,
    room_password=excluded.room_password,published_at=excluded.published_at;
end $function$;
revoke all on function public.cms_schedule_room(uuid,text,text,timestamptz) from public, anon;
grant execute on function public.cms_schedule_room(uuid,text,text,timestamptz) to authenticated;
