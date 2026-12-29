-- Protected, credential-gated scheduler. No reusable Expo/service-role key is
-- ever sent through pg_net, whose request queue is accessible to DB roles.
create table public.nexus_native_worker_gate (
  nonce uuid primary key default gen_random_uuid(),
  expires_at timestamptz not null default now()+interval '90 seconds'
);
alter table public.nexus_native_worker_gate enable row level security;
revoke all on public.nexus_native_worker_gate from public,anon,authenticated;
grant select,insert,delete on public.nexus_native_worker_gate to service_role;
-- Only the Edge Function service role can exchange a one-time nonce for the
-- Expo token. The token is added by the owner via Vault (never in app code).
create function public.nexus_native_worker_claim(p_nonce uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare claim uuid; token text;
begin
  delete from public.nexus_native_worker_gate where nonce=p_nonce and expires_at>now() returning nonce into claim;
  if claim is null then return null; end if;
  select decrypted_secret into token from vault.decrypted_secrets where name='nexus_expo_access_token' limit 1;
  return nullif(btrim(token),'');
end; $$;
revoke all on function public.nexus_native_worker_claim(uuid) from public,anon,authenticated;
grant execute on function public.nexus_native_worker_claim(uuid) to service_role;
-- Recheck eligibility when sending (e.g. the organizer has deleted or changed an event).
create function public.nexus_native_push_notice_eligible(p_notice uuid,p_user uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.nexus_notices n
    join public.nexus_notice_jobs j on j.id=n.job_id
    left join public.tournaments t on t.id=j.tournament_id
    where n.id=p_notice and (n.user_id is null or n.user_id=p_user) and
     ((n.kind in ('follow','squad_join','squad_leave') and n.user_id=p_user) or
      (n.kind in ('registration','result','room','tournament','reminder') and not t.deleted and t.entry_fee=0 and t.prize=0)))
$$;
revoke all on function public.nexus_native_push_notice_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function public.nexus_native_push_notice_eligible(uuid,uuid) to service_role;
create function nexus_private.native_push_tick() returns void language plpgsql security invoker set search_path='' as $$
declare nonce_id uuid;
begin
  delete from public.nexus_native_worker_gate where expires_at<=now();
  -- Idle until the owner adds the Expo token and an actual app opts in.
  if not exists(select 1 from vault.secrets where name='nexus_expo_access_token') or
     not exists(select 1 from public.nexus_native_push_outbox where state in ('pending','sending','sent')) then return; end if;
  insert into public.nexus_native_worker_gate default values returning nonce into nonce_id;
  -- This capability expires after 90s, is single-use and cannot retrieve any
  -- data from the worker endpoint. Its only power is triggering this batch.
  perform net.http_post(
    url:='https://rkklgzckvnzpzbsijxdi.supabase.co/functions/v1/nexus-native-push-worker',
    body:=jsonb_build_object('nonce',nonce_id),
    headers:='{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds:=55000
  );
end; $$;
revoke all on function nexus_private.native_push_tick() from public,anon,authenticated;
select cron.schedule('nexus-native-push-every-minute','* * * * *','select nexus_private.native_push_tick()');
