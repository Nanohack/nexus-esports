-- TikTok-style follow notification cooldown.
-- A follow alert is queued for 45 seconds; unfollow cancels pending jobs.
-- The worker validates the relationship again before creating inbox/push notices.

create or replace function nexus_private.queue_social_notice(
  event_kind text, recipient uuid, event_title text, event_body text, event_ref uuid, event_key text
) returns void
language plpgsql
set search_path=''
as $function$
declare jid uuid;
begin
  if event_kind not in ('follow','squad_join','squad_leave') or recipient is null
     or auth.uid() is null or recipient=auth.uid() then return; end if;

  insert into public.nexus_notice_jobs(kind,title,body,target_user,ref_id,due_at,dedupe_key)
  values(event_kind,left(event_title,120),left(event_body,1000),recipient,event_ref,
    now()+interval '45 seconds',
    'social:'||event_key||':'||floor(extract(epoch from now())/600)::bigint::text)
  on conflict(dedupe_key) do nothing returning id into jid;
end
$function$;

create or replace function nexus_private.cancel_unfollowed_social_notice()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
begin
  update public.nexus_notice_jobs
     set state='cancelled', last_error='Follow was removed before notification delivery'
   where kind='follow'
     and state='pending'
     and dedupe_key like 'social:follow:'||old.follower::text||':'||old.followed::text||':%';
  return old;
end
$function$;

drop trigger if exists nexus_cancel_unfollowed_follow_notice on nexus_private.arena_follows;
create trigger nexus_cancel_unfollowed_follow_notice
after delete on nexus_private.arena_follows
for each row execute function nexus_private.cancel_unfollowed_social_notice();

create or replace function public.nexus_follow_job_eligible(p_job uuid)
returns boolean
language sql stable security definer set search_path=''
as $function$
 select exists(
   select 1 from public.nexus_notice_jobs j
   where j.id=p_job and j.kind='follow' and j.state='processing'
     and exists(
       select 1 from nexus_private.arena_follows f
       where f.follower=split_part(j.dedupe_key,':',3)::uuid
         and f.followed=split_part(j.dedupe_key,':',4)::uuid
     )
 )
$function$;
revoke all on function public.nexus_follow_job_eligible(uuid) from public,anon,authenticated;
grant execute on function public.nexus_follow_job_eligible(uuid) to service_role;

create or replace function public.nexus_native_push_notice_eligible(p_notice uuid,p_user uuid)
returns boolean
language sql stable security definer set search_path=''
as $function$
  select exists(
    select 1 from public.nexus_notices n
    join public.nexus_notice_jobs j on j.id=n.job_id
    left join public.tournaments t on t.id=j.tournament_id
    where n.id=p_notice and (n.user_id is null or n.user_id=p_user) and
     (
      (n.kind='follow' and n.user_id=p_user and exists(
        select 1 from nexus_private.arena_follows f
        where f.follower=split_part(j.dedupe_key,':',3)::uuid
          and f.followed=split_part(j.dedupe_key,':',4)::uuid
      ))
      or (n.kind in ('squad_join','squad_leave') and n.user_id=p_user)
      or (n.kind in ('registration','result','room','tournament','reminder')
          and not t.deleted and t.entry_fee=0 and t.prize=0)
     )
  )
$function$;
revoke all on function public.nexus_native_push_notice_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function public.nexus_native_push_notice_eligible(uuid,uuid) to service_role;
