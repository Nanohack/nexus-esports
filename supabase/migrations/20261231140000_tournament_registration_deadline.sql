alter table public.tournaments
  add column if not exists registration_deadline_at timestamptz;

comment on column public.tournaments.registration_deadline_at is
  'Last instant when a player may submit a new registration. NULL means registration closes at match_date.';

create or replace function public.nexus_enforce_registration_deadline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deadline timestamptz;
  v_match timestamptz;
  v_deleted boolean;
begin
  select t.registration_deadline_at, t.match_date, t.deleted
    into v_deadline, v_match, v_deleted
  from public.tournaments t
  where t.id = new.tournament_id;

  if not found or coalesce(v_deleted, true) then
    raise exception 'This tournament is not available for registration.' using errcode = 'P0001';
  end if;

  if now() >= coalesce(v_deadline, v_match) then
    raise exception 'Registration deadline has passed. Entries are closed.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists nexus_registration_deadline_guard on public.registrations;
create trigger nexus_registration_deadline_guard
before insert on public.registrations
for each row execute function public.nexus_enforce_registration_deadline();
