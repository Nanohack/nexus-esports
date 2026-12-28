-- Database integration test, rolled back. No real players or notifications modified.
begin;
do $test$
declare
  admin_actor uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  tour uuid:=gen_random_uuid(); entry uuid; j uuid; invite uuid; squad jsonb; nb int;
begin
  select user_id into admin_actor from public.cms_admins limit 1;
  if admin_actor is null then raise exception 'Test requires configured admin'; end if;
  insert into auth.users(id,email,aud,role) values
    (a,a::text||'@example.invalid','authenticated','authenticated'),
    (b,b::text||'@example.invalid','authenticated','authenticated'),
    (c,c::text||'@example.invalid','authenticated','authenticated');
  insert into public.tournaments(id,name,mode,entry_fee,prize,match_date) values(tour,'Rollback competition suite test','Squad',0,0,now()+interval '25 minutes');
  insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status)
    values(a,tour,'[]','test',a::text||'/test.png','approved') returning id into entry;
  perform set_config('request.jwt.claim.sub',admin_actor::text,true);
  insert into public.nexus_notice_jobs(kind,title,body,target_user,due_at) values('announcement','Rollback test','Only selected account',a,now()+interval '1 day') returning id into j;
  insert into public.nexus_notices(job_id,user_id,kind,title,body) values(j,a,'announcement','Rollback test','Only selected account');
  if not exists(select 1 from public.nexus_admin_activity where resource='nexus_notice_jobs' and record_key=j::text and nexus_admin_activity.actor=admin_actor) then raise exception 'FAIL audit'; end if;
  insert into public.cms_match_rooms(tournament_id,room_id,room_password,published_at) values(tour,'test room','test private',now()+interval '35 minutes');
  if not exists(select 1 from public.nexus_notice_jobs where tournament_id=tour and kind='room' and state='pending') then raise exception 'FAIL room job'; end if;
  update public.registrations set position=1,kills=3,points=5 where id=entry;
  if not exists(select 1 from public.nexus_notice_jobs where ref_id=entry and kind='result' and target_user=a) then raise exception 'FAIL result job'; end if;
  perform nexus_private.queue_reminders();perform nexus_private.queue_reminders();
  if (select count(*) from public.nexus_notice_jobs where kind='reminder' and tournament_id=tour)<>1 then raise exception 'FAIL reminder dedupe'; end if;
  -- Switch to the same database role used by the browser Data API.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub',a::text,true);
  if (select count(*) from public.nexus_notices where job_id=j)<>1 then raise exception 'FAIL own notice';end if;
  if exists(select 1 from public.nexus_notice_jobs where id=j) then raise exception 'FAIL player job access';end if;
  if exists(select 1 from public.cms_match_rooms where tournament_id=tour) then raise exception 'FAIL future room visibility';end if;
  begin insert into public.nexus_notice_jobs(kind,title,body) values('announcement','Unauthorized','Unauthorized');raise exception 'FAIL unauthorized announcement';exception when insufficient_privilege then null;end;
  squad:=public.nexus_squad_action('create','Test squad','Captain','1234');
  invite:=(squad->>'invite_code')::uuid;
  if invite is null then raise exception 'FAIL captain invite';end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  if exists(select 1 from public.nexus_notices where job_id=j) then raise exception 'FAIL selected notice leaked';end if;
  if public.nexus_squad_action('read') is not null then raise exception 'FAIL unrelated squad read';end if;
  squad:=public.nexus_squad_action('join',null,'Member','2345',invite);
  if jsonb_array_length(squad->'members')<>2 or squad->>'invite_code' is not null then raise exception 'FAIL member join or invite privacy';end if;
  begin perform public.nexus_squad_action('rotate');raise exception 'FAIL noncaptain rotate';exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub',c::text,true);
  if public.nexus_squad_action('read') is not null then raise exception 'FAIL private roster';end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  squad:=public.nexus_squad_action('remove',null,null,null,null,b);
  if jsonb_array_length(squad->'members')<>1 then raise exception 'FAIL captain remove';end if;
  perform public.nexus_squad_action('disband');
  perform set_config('request.jwt.claim.sub',admin_actor::text,true);
  if not public.nexus_cancel_notice(j) then raise exception 'FAIL admin cancel';end if;
  execute 'reset role';
end $test$;
rollback;
select 'PASS competition: reminder dedupe, scheduled room, result event, admin audit, selected audience RLS, nonadmin job denial, squad create/join/privacy/remove/disband, cancellation' result;
