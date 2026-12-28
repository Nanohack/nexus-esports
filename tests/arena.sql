begin;
do $test$
declare adm uuid; u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); w uuid:=gen_random_uuid();
 tour uuid:=gen_random_uuid(); oldtour uuid:=gen_random_uuid(); clash uuid:=gen_random_uuid(); payload jsonb; code uuid; pid uuid; rid uuid;
begin
 select user_id into adm from public.cms_admins limit 1;
 insert into auth.users(id,email,aud,role) select x,x::text||'@example.invalid','authenticated','authenticated' from unnest(array[u,v,w]) x;
 insert into public.tournaments(id,name,mode,entry_fee,prize,match_date,arena_capacity) values
 (tour,'Test arena','Squad',0,0,now()+interval '2 hours',2),(oldtour,'Finished','Solo',0,0,now()-interval '2 hours',null),(clash,'Clash test','Clash Squad',0,0,now()-interval '2 minutes',null);
 insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status,team_name) values
 (u,tour,'[{"uid":"11","name":"Alpha"}]','test',u::text||'/test','approved','A'),(v,tour,'[{"uid":"11","name":"Bravo"}]','test',v::text||'/test','pending','B'),
 (u,oldtour,'[]','test',u::text||'/test','approved','A'),(u,clash,'[]','test',u::text||'/test','approved','A'),(v,clash,'[]','test',v::text||'/test','approved','B'),(w,clash,'[]','test',w::text||'/test','approved','C');
 update public.registrations set kills=4,points=3,position=1 where tournament_id=oldtour;
 execute 'set local role authenticated';
 perform set_config('request.jwt.claim.sub',u::text,true);
 payload:=public.nexus_arena('visit');
 if (payload->>'streak')::int<>1 or (payload->'stats'->>'xp')::int<>173 then raise exception 'FAIL progression %',payload;end if;
 pid:=(payload->>'player_id')::uuid;
 if (public.nexus_arena('visit')->>'streak')::int<>1 then raise exception 'FAIL repeat daily streak';end if;
 perform public.nexus_arena('save_profile','{"alias":"Test Alpha","visible":true,"looking":true,"frame":"gold"}');
 perform public.nexus_arena('feedback',jsonb_build_object('tournament',oldtour,'rating',5,'message','Test'));
 payload:=public.nexus_arena('standings',jsonb_build_object('tournament',oldtour));if jsonb_array_length(payload)<>1 or payload->0->>'team' not like 'A #%' or (payload->0->>'kills')::int<>4 or payload->0 ? 'user_id' then raise exception 'FAIL standings privacy %',payload;end if;
 begin perform 1 from nexus_private.arena_profiles;raise exception 'FAIL direct private data access';exception when insufficient_privilege then null;end;
 payload:=public.nexus_squad_action('create','Test squad','Captain','111');code:=(payload->>'invite_code')::uuid;
 perform set_config('request.jwt.claim.sub',v::text,true);
 perform public.nexus_squad_action('join',null,'Member','222',code);
 payload:=public.nexus_arena('directory','{"search":"Test Alpha"}');
 if jsonb_array_length(payload)<>1 or payload->0->>'player_id'<>pid::text or payload->0 ? 'user_id' then raise exception 'FAIL directory privacy %',payload;end if;
 perform public.nexus_arena('follow',jsonb_build_object('id',pid,'on',true));
 begin perform public.nexus_arena('admin_duplicates');raise exception 'FAIL unauthorized admin';exception when insufficient_privilege then null;end;
 begin perform public.nexus_arena('squad_role',jsonb_build_object('user_id',v));raise exception 'FAIL member permission';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform public.nexus_arena('squad_role',jsonb_build_object('user_id',v));
 perform public.nexus_arena('squad_brand','{"color":"#ff00aa"}');
 perform set_config('request.jwt.claim.sub',v::text,true);
 payload:=public.nexus_arena('squad');if payload->>'co_captain'<>v::text or payload->>'invite_code'<>code::text or payload->>'rank' is null then raise exception 'FAIL co captain %',payload;end if;
 perform set_config('request.jwt.claim.sub',w::text,true);
 payload:=public.nexus_arena('tournaments');
 if not exists(select 1 from jsonb_array_elements(payload) x where x->>'id'=tour::text and (x->>'used')::int=2) then raise exception 'FAIL capacity %',payload;end if;
 perform public.nexus_arena('wait_join',jsonb_build_object('tournament',tour));
 begin
 insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status) values(w,tour,'[]','test',w::text||'/test','pending');
 raise exception 'FAIL capacity did not block';
 exception when raise_exception then if SQLERRM not like 'Tournament full%' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',adm::text,true);
 payload:=public.nexus_arena('admin_waitlist',jsonb_build_object('tournament',tour));if jsonb_array_length(payload)<>1 then raise exception 'FAIL waitlist';end if;
 payload:=public.nexus_arena('admin_duplicates');if not exists(select 1 from jsonb_array_elements(payload) x where x->>'uid'='11' and x->>'name'='Test arena') then raise exception 'FAIL duplicate';end if;
 perform public.nexus_arena('admin_config',jsonb_build_object('tournament',tour,'capacity',3,'rules','Fair play'));
 perform public.nexus_arena('admin_invite',jsonb_build_object('tournament',tour,'user_id',w));
 payload:=public.nexus_arena('admin_bracket_start',jsonb_build_object('tournament',clash));if jsonb_array_length(payload)<>2 then raise exception 'FAIL bracket %',payload;end if;
 perform public.nexus_arena('admin_bracket_result',jsonb_build_object('tournament',clash,'round',1,'slot',1,'winner',2));
 payload:=public.nexus_arena('admin_bracket_next',jsonb_build_object('tournament',clash));if jsonb_array_length(payload)<>3 then raise exception 'FAIL next round %',payload;end if;
 perform public.nexus_arena('admin_bracket_result',jsonb_build_object('tournament',clash,'round',2,'slot',1,'winner',1));
 payload:=public.nexus_arena('admin_feedback');if not exists(select 1 from jsonb_array_elements(payload) x where x->>'name'='Finished') then raise exception 'FAIL feedback';end if;
 perform public.nexus_arena('admin_archive',jsonb_build_object('tournament',oldtour));
 perform public.nexus_arena('admin_restore',jsonb_build_object('tournament',oldtour));
 perform public.nexus_arena('admin_maintenance','{"on":true}');
 perform set_config('request.jwt.claim.sub',w::text,true);
 begin insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status) values(w,tour,'[]','test',w::text||'/test','pending');raise exception 'FAIL maintenance';exception when raise_exception then if SQLERRM not like 'Registration is temporarily%' then raise;end if;end;
 execute 'reset role';
end $test$;
rollback;
select 'PASS arena permissions, progression, privacy, squad, capacity, waitlist, feedback, archive, bracket, maintenance' result;
