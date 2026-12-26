-- Nexus Esports: notify subscribed players when tournaments are published or change time status.
-- The API route is protected by TOURNAMENT_PUSH_SECRET. Store the same value in
-- Supabase Vault under the name 'tournament_push_secret' and in Vercel env vars.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.tournament_push_state (
  tournament_id uuid primary key references public.tournaments(id) on delete cascade,
  last_status text not null check (last_status in ('scheduled', 'upcoming', 'live', 'ended')),
  updated_at timestamptz not null default now()
);
revoke all on table private.tournament_push_state from public, anon, authenticated;

create or replace function private.send_tournament_push(p_tournament_id uuid, p_event text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private, vault, net
as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'tournament_push_secret'
  limit 1;

  if v_secret is null or length(v_secret) < 32 then
    raise warning 'Tournament push secret is not configured in Supabase Vault.';
    return;
  end if;

  perform net.http_post(
    url := 'https://masoomakhan.site/api/notify-tournament',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-tournament-push-secret', v_secret
    ),
    body := jsonb_build_object('tournament_id', p_tournament_id, 'event', p_event),
    timeout_milliseconds := 5000
  );
end;
$$;
revoke all on function private.send_tournament_push(uuid, text) from public, anon, authenticated;

create or replace function private.on_tournament_insert_push()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if not new.deleted then
    insert into private.tournament_push_state(tournament_id, last_status)
    values (new.id, 'scheduled')
    on conflict (tournament_id) do nothing;

    perform private.send_tournament_push(
      new.id,
      case when new.entry_fee = 0 then 'new_free' else 'new' end
    );
  end if;
  return new;
end;
$$;
revoke all on function private.on_tournament_insert_push() from public, anon, authenticated;

drop trigger if exists trg_tournament_insert_push on public.tournaments;
create trigger trg_tournament_insert_push
after insert on public.tournaments
for each row execute function private.on_tournament_insert_push();

-- Seed current tournaments without sending old announcements.
insert into private.tournament_push_state(tournament_id, last_status)
select id,
  case
    when now() < match_date - interval '30 minutes' then 'scheduled'
    when now() < match_date then 'upcoming'
    when now() < match_date + interval '1 hour' then 'live'
    else 'ended'
  end
from public.tournaments
where deleted = false
on conflict (tournament_id) do nothing;

create or replace function private.refresh_tournament_push_statuses()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  r record;
  v_status text;
  v_previous text;
begin
  for r in
    select id, match_date
    from public.tournaments
    where deleted = false
  loop
    v_status := case
      when now() < r.match_date - interval '30 minutes' then 'scheduled'
      when now() < r.match_date then 'upcoming'
      when now() < r.match_date + interval '1 hour' then 'live'
      else 'ended'
    end;

    select last_status into v_previous
    from private.tournament_push_state
    where tournament_id = r.id
    for update;

    if not found then
      insert into private.tournament_push_state(tournament_id, last_status)
      values (r.id, v_status)
      on conflict (tournament_id) do nothing;
    elsif v_previous is distinct from v_status then
      update private.tournament_push_state
      set last_status = v_status, updated_at = now()
      where tournament_id = r.id;

      perform private.send_tournament_push(r.id, v_status);
    end if;
  end loop;
end;
$$;
revoke all on function private.refresh_tournament_push_statuses() from public, anon, authenticated;

-- Replace the named job safely if this migration is reapplied.
select cron.unschedule(jobid)
from cron.job
where jobname = 'nexus-tournament-push-status';

select cron.schedule(
  'nexus-tournament-push-status',
  '* * * * *',
  'select private.refresh_tournament_push_statuses();'
);
