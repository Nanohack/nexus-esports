-- Rollback-only regression; never commits synthetic users, tournaments, notices or entries.
do $smoke$
declare
  ua uuid:=gen_random_uuid(); ub uuid:=gen_random_uuid(); tf uuid:=gen_random_uuid();
  tp uuid:=gen_random_uuid(); td uuid:=gen_random_uuid(); jt uuid:=gen_random_uuid(); nt uuid:=gen_random_uuid();
  rid uuid; n int; ta text:='ExpoPushToken[TESTROLLBACK_AAAAAA]'; tb text:='ExpoPushToken[TESTROLLBACK_BBBBBB]';
begin
  begin
    insert into auth.users(id,aud,role,email) values
      (ua,'authenticated','authenticated',ua::text||'@example.invalid'),
      (ub,'authenticated','authenticated',ub::text||'@example.invalid');
    insert into public.tournaments(id,name,mode,entry_fee,prize,match_date,status) values
      (tf,'ROLLBACK TEST free solo','Solo',0,0,now()+interval '1 day','upcoming'),
      (tp,'ROLLBACK TEST paid solo','Solo',10,100,now()+interval '1 day','upcoming'),
      (td,'ROLLBACK TEST free duo','Duo',0,0,now()+interval '1 day','upcoming');
    perform set_config('request.jwt.claim.sub',ua::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',ua,'role','authenticated')::text,true);
    execute 'set local role authenticated';
    if auth.uid() is distinct from ua then raise exception 'Test auth setup failed'; end if;
    rid:=public.nexus_native_register_free(tf,'[{"name":"Test","uid":"123"}]'::jsonb,null,'03001234567');
    if not exists(select 1 from public.registrations where id=rid and user_id=ua and payment_method='Free' and payment_path is null and status='pending') then
      raise exception 'Free entry missing';
    end if;
    begin
      perform public.nexus_native_register_free(tp,'[{"name":"Test","uid":"123"}]'::jsonb,null,'03001234567');
      raise exception 'ASSERT paid event accepted' using errcode='P9001';
    exception when raise_exception then if SQLERRM not like '%eligible%' then raise; end if;
    end;
    begin
      perform public.nexus_native_register_free(td,'[{"name":"Test","uid":"123"},{"name":"Test2","uid":"123"}]'::jsonb,'Rollback team '||left(ua::text,8),'03001234567');
      raise exception 'ASSERT duplicate uid accepted' using errcode='P9001';
    exception when raise_exception then if SQLERRM not like '%unique%' then raise; end if;
    end;
    -- The old paid registration insert path remains valid under its original policy.
    insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status)
      values(ua,tp,'[{"name":"Test","uid":"123"}]'::jsonb,'Test',ua::text||'/rollback-only.png','pending');
    insert into public.nexus_native_push_devices(user_id,expo_token,platform) values(ua,ta,'android');
    begin
      insert into public.nexus_native_push_devices(user_id,expo_token,platform) values(ub,tb,'ios');
      raise exception 'ASSERT cross-account token accepted' using errcode='P9001';
    exception when insufficient_privilege then null; end;
    begin
      perform count(*) from public.nexus_native_push_outbox;
      raise exception 'ASSERT outbox readable by player' using errcode='P9001';
    exception when insufficient_privilege then null; end;
    execute 'reset role';
    begin
      update public.tournaments set entry_fee=1 where id=tf;
      raise exception 'ASSERT free event conversion accepted' using errcode='P9001';
    exception when raise_exception then if SQLERRM not like '%free registrations%' then raise; end if;
    end;
    update public.registrations set status='approved' where id=rid;
    if not exists(select 1 from public.nexus_notice_jobs where ref_id=rid and kind='registration' and target_user=ua and title='Registration approved') then raise exception 'ASSERT approval notice missing'; end if;
    update public.registrations set status='rejected' where id=rid;
    if not exists(select 1 from public.nexus_notice_jobs where ref_id=rid and kind='registration' and target_user=ua and title='Registration rejected') then raise exception 'ASSERT rejection notice missing'; end if;
    perform set_config('request.jwt.claim.sub',ub::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',ub,'role','authenticated')::text,true);
    execute 'set local role authenticated';
    if exists(select 1 from public.nexus_native_push_devices where user_id=ua) then raise exception 'ASSERT cross-account token readable'; end if;
    insert into public.nexus_native_push_devices(user_id,expo_token,platform) values(ub,tb,'ios');
    execute 'reset role';
    insert into public.nexus_notice_jobs(id,kind,title,body,target_user) values(jt,'follow','Rollback test','Rollback test',ua);
    insert into public.nexus_notices(id,job_id,user_id,kind,title,body) values(nt,jt,ua,'follow','Rollback test','Rollback test');
    select count(*) into n from public.nexus_native_push_outbox where notice_id=nt and user_id=ua and expo_token=ta;
    if n<>1 or exists(select 1 from public.nexus_native_push_outbox where notice_id=nt and user_id<>ua) then raise exception 'ASSERT account routing failed'; end if;
    insert into public.nexus_notice_jobs(id,kind,title,body,target_user) values(gen_random_uuid(),'squad_join','Rollback team','Rollback team',ub) returning id into jt;
    insert into public.nexus_notices(id,job_id,user_id,kind,title,body) values(gen_random_uuid(),jt,ub,'squad_join','Rollback team','Rollback team') returning id into nt;
    if (select count(*) from public.nexus_native_push_outbox where notice_id=nt and user_id=ub and expo_token=tb)<>1 or exists(select 1 from public.nexus_native_push_outbox where notice_id=nt and user_id<>ub) then raise exception 'ASSERT team routing failed'; end if;
    -- All fixture work is in this subtransaction. Roll it back deliberately.
    raise exception 'rollback fixtures' using errcode='P9000';
  exception when sqlstate 'P9000' then null;
  end;
  if exists(select 1 from auth.users where id in (ua,ub)) or exists(select 1 from public.tournaments where id in (tf,tp,td)) or
     exists(select 1 from public.nexus_native_push_outbox where notice_id=nt) then raise exception 'ASSERT rollback failed'; end if;
end;
$smoke$;
select 'PASS: free registration; paid path; paid exclusion; duplicate UID; event conversion guard; approval/rejection notices; team routing; push RLS; private outbox; correct account routing; fixtures rolled back' as result;
