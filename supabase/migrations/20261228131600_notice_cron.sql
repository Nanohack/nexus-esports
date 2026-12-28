-- Store NEXUS_NOTICE_WORKER_SECRET in the Vercel production environment and
-- an identically named Vault secret separately; do not put its value in Git.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
-- The scheduler has a narrow-purpose credential; restrict request queue visibility.
revoke all on schema net from public,anon,authenticated;
revoke all on all tables in schema net from public,anon,authenticated;
revoke execute on all functions in schema net from public,anon,authenticated;
create or replace function nexus_private.notice_tick() returns void language plpgsql security invoker set search_path='' as $$
declare secret text;
begin
  perform nexus_private.queue_reminders();
  update public.nexus_notice_jobs set state='failed',last_error='Worker lease expired after final attempt'
  where state='processing' and attempts>=4 and claimed_at<now()-interval '5 minutes';
  if exists(select 1 from public.nexus_notice_jobs where due_at<=now() and attempts<4 and
    (state='pending' or (state='processing' and claimed_at<now()-interval '5 minutes'))) then
    select decrypted_secret into secret from vault.decrypted_secrets where name='NEXUS_NOTICE_WORKER_SECRET' limit 1;
    if secret is not null then
      perform net.http_post(url:='https://www.masoomakhan.site/api/notice-worker',
        headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
        body:='{}'::jsonb, timeout_milliseconds:=120000);
    end if;
  end if;
end $$;
revoke all on function nexus_private.notice_tick() from public,anon,authenticated;
select cron.schedule('nexus-notices-every-minute','* * * * *','select nexus_private.notice_tick()');
