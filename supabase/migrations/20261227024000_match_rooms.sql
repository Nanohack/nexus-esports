-- Run after the CMS migration. No existing records are modified.
begin;
create table if not exists public.cms_match_rooms (
  tournament_id uuid primary key references public.tournaments(id) on delete cascade,
  room_id text not null check (length(btrim(room_id)) between 1 and 100),
  room_password text not null check (length(btrim(room_password)) between 1 and 100),
  published_at timestamptz not null default clock_timestamp()
);
alter table public.cms_match_rooms enable row level security;
revoke all on public.cms_match_rooms from public, anon, authenticated;
grant select on public.cms_match_rooms to authenticated;
drop policy if exists cms_room_read on public.cms_match_rooms;
create policy cms_room_read on public.cms_match_rooms for select to authenticated using (
  public.is_admin() or exists (
    select 1 from public.registrations r join public.tournaments t on t.id = r.tournament_id
    where r.tournament_id = cms_match_rooms.tournament_id 
      and r.user_id = auth.uid() and r.status = 'approved' and not t.deleted
  )
);

-- Only the admin RPC may publish/change credentials; unchanged saves do not notify again.
create or replace function public.cms_publish_room(p_tournament uuid, p_room_id text, p_password text)
returns boolean language plpgsql security definer set search_path = ''
as $$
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
  returning true into changed;
  return coalesce(changed,false);
end $$;
revoke all on function public.cms_publish_room(uuid,text,text) from public, anon, authenticated;
grant execute on function public.cms_publish_room(uuid,text,text) to authenticated;
commit;
