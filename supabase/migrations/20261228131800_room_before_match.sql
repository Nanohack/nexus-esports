-- Allow the administrator to release room details before a match, while
-- preserving the existing after-start scheduling option and RLS privacy.
create or replace function public.cms_schedule_room(p_tournament uuid,p_room_id text,p_password text,p_release_at timestamptz)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501';end if;
  if p_release_at is null or p_release_at<=now() then raise exception 'Choose a future release time';end if;
  if not exists(select 1 from public.tournaments where id=p_tournament and not deleted and p_release_at<=match_date+interval '1 hour') then
    raise exception 'Choose a release time before the match ends';
  end if;
  if p_room_id is null or p_password is null or length(btrim(p_room_id)) not between 1 and 100 or length(btrim(p_password)) not between 1 and 100 then
    raise exception 'Enter room ID and password (1–100 characters each)';
  end if;
  insert into public.cms_match_rooms(tournament_id,room_id,room_password,published_at) values(p_tournament,btrim(p_room_id),btrim(p_password),p_release_at)
  on conflict(tournament_id) do update set room_id=excluded.room_id,room_password=excluded.room_password,published_at=excluded.published_at;
end $$;
revoke all on function public.cms_schedule_room(uuid,text,text,timestamptz) from public,anon;
grant execute on function public.cms_schedule_room(uuid,text,text,timestamptz) to authenticated;
