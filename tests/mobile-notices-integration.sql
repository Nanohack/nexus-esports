-- All synthetic fixtures are rolled back. No real notification is dispatched.
begin;
do $test$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  admin_actor uuid; tour uuid:=gen_random_uuid(); entry uuid; ann uuid:=gen_random_uuid();
  player_id uuid; invite uuid; j uuid; p jsonb;
begin
  select user_id into admin_actor from public.cms_admins limit 1;
  if admin_actor is null then raise exception 'Admin fixture unavailable'; end if;
  insert into auth.users(id,email,aud,role)
  select x,x::text||'@example.invalid','authenticated','authenticated' from unnest(array[a,b,c]) x;
  insert into public.tournaments(id,name,mode,entry_fee,prize,match_date,deleted)
  values(tour,'Rollback-only mobile alerts','Squad',0,0,now()+interval '2 days',false);
  if not exists(select 1 from public.nexus_notice_jobs where kind='tournament' and tournament_id=tour and target_user is null) then raise exception 'FAIL new tournament'; end if;
  insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status)
  values(a,tour,'[]','test',a::text||'/test','pending') returning id into entry;
  update public.registrations set status='approved' where id=entry;
  if not exists(select 1 from public.nexus_notice_jobs where ref_id=entry and kind='registration' and target_user=a and title='Registration approved' and state='pending') then raise exception 'FAIL approved'; end if;
  update public.registrations set status='rejected' where id=entry;
  if not exists(select 1 from public.nexus_notice_jobs where ref_id=entry and kind='registration' and target_user=a and title='Registration rejected' and state='pending') then raise exception 'FAIL rejected'; end if;
  if exists(select 1 from public.nexus_notice_jobs where ref_id=entry and kind='registration' and title='Registration approved' and state='pending') then raise exception 'FAIL superseded status'; end if;
  insert into public.settings(key,value) values('site_announcement',jsonb_build_object('active',ann,'history',jsonb_build_array(jsonb_build_object('id',ann,'title','Rollback mobile announcement','body','No actual dispatch')))::text) on conflict(key) do update set value=excluded.value;
  if not exists(select 1 from public.nexus_notice_jobs where ref_id=ann and kind='site_announcement' and target_user is null) then raise exception 'FAIL new announcement'; end if;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub',a::text,true);
  p:=public.nexus_arena('save_profile','{"alias":"QA Captain","visible":true,"looking":false,"frame":"cyan"}');
  player_id:=(p->>'player_id')::uuid;
  p:=public.nexus_squad_action('create','QA Squad','Captain','12345');
  invite:=(p->>'invite_code')::uuid;
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.nexus_arena('save_profile','{"alias":"QA Follower","visible":true,"looking":false,"frame":"cyan"}');
  perform public.nexus_arena('follow',jsonb_build_object('id',player_id,'on',true));
  perform public.nexus_arena('follow',jsonb_build_object('id',player_id,'on',true));
  perform public.nexus_squad_action('join',null,'QA member','23456',invite);
  perform public.nexus_squad_action('leave');
  if exists(select 1 from public.nexus_notices where user_id=a and kind in ('follow','squad_join','squad_leave')) then raise exception 'FAIL actor could read recipient notices'; end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  if (select count(*) from public.nexus_notices where user_id=a and kind='follow')<>1 then raise exception 'FAIL follower event or dedupe';end if;
  if (select count(*) from public.nexus_notices where user_id=a and kind='squad_join')<>1 then raise exception 'FAIL squad join event';end if;
  if (select count(*) from public.nexus_notices where user_id=a and kind='squad_leave')<>1 then raise exception 'FAIL squad leave event';end if;
  if (public.nexus_arena('profile')->>'followers')::int<>1 then raise exception 'FAIL follower count';end if;
  perform set_config('request.jwt.claim.sub',c::text,true);
  if exists(select 1 from public.nexus_notices where user_id=a and kind in ('follow','squad_join','squad_leave')) then raise exception 'FAIL third-party notice privacy';end if;
  begin
    perform public.nexus_claim_push_test(a);
    raise exception 'FAIL player may claim test quota directly';
  exception when insufficient_privilege then null;end;
  execute 'reset role';
  if not public.nexus_claim_push_test(a) then raise exception 'FAIL test token first claim';end if;
  if public.nexus_claim_push_test(a) then raise exception 'FAIL test token throttle';end if;
end $test$;
rollback;
select 'PASS: new tournament, approval/rejection supersession, announcement, follow dedupe/count, squad join/leave and privacy, test throttling; rolled back' result;
