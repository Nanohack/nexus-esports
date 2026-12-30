begin;
do $test$
declare
  actor uuid; fresh uuid:=gen_random_uuid(); pending_player uuid:=gen_random_uuid();
  rejected_player uuid:=gen_random_uuid(); approved_player uuid:=gen_random_uuid();
  other_admin uuid:=gen_random_uuid(); tour uuid:=gen_random_uuid();
  completed_tour uuid:=gen_random_uuid(); deleted_tour uuid:=gen_random_uuid(); ended_tour uuid:=gen_random_uuid();
  deleted_player uuid:=gen_random_uuid(); multi_player uuid:=gen_random_uuid(); ended_player uuid:=gen_random_uuid();
  archived uuid; proof text;
begin
  select user_id into actor from public.cms_admins limit 1;
  if actor is null then raise exception 'No existing admin'; end if;
  insert into auth.users(id,email,aud,role) values
    (fresh,fresh::text||'@example.invalid','authenticated','authenticated'),
    (pending_player,pending_player::text||'@example.invalid','authenticated','authenticated'),
    (rejected_player,rejected_player::text||'@example.invalid','authenticated','authenticated'),
    (approved_player,approved_player::text||'@example.invalid','authenticated','authenticated'),
    (other_admin,other_admin::text||'@example.invalid','authenticated','authenticated'),
    (deleted_player,deleted_player::text||'@example.invalid','authenticated','authenticated'),
    (multi_player,multi_player::text||'@example.invalid','authenticated','authenticated'),
    (ended_player,ended_player::text||'@example.invalid','authenticated','authenticated');
  insert into public.cms_admins(user_id) values(other_admin);
  insert into public.tournaments(id,name,mode,entry_fee,prize,match_date,status) values(tour,'Rollback deletion test','Solo',0,0,now(),'upcoming');
  insert into public.tournaments(id,name,mode,entry_fee,prize,match_date,status,deleted) values
    (completed_tour,'Rollback completed','Solo',0,0,now()-interval '1 hour','upcoming',false),
    (deleted_tour,'Rollback deleted','Solo',0,0,now()+interval '2 hours','upcoming',true),
    (ended_tour,'Rollback explicitly ended','Solo',0,0,now()+interval '2 hours','ended',false);
  insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status)
    values(pending_player,tour,'[]'::jsonb,'JazzCash',pending_player::text||'/test.png','pending'),
          (rejected_player,tour,'[]'::jsonb,'JazzCash',rejected_player::text||'/test.png','rejected'),
          (approved_player,tour,'[]'::jsonb,'JazzCash',approved_player::text||'/test.png','approved'),
          (deleted_player,deleted_tour,'[]'::jsonb,'JazzCash',deleted_player::text||'/test.png','approved'),
          (multi_player,completed_tour,'[]'::jsonb,'JazzCash',multi_player::text||'/test.png','approved'),
          (multi_player,tour,'[]'::jsonb,'JazzCash',multi_player::text||'/test.png','approved'),
          (ended_player,ended_tour,'[]'::jsonb,'JazzCash',ended_player::text||'/test.png','approved');
  perform set_config('request.jwt.claim.sub',fresh::text,true);
  begin
    perform public.cms_delete_player(rejected_player);
    raise exception 'FAIL non-admin allowed';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  if not exists(select 1 from public.cms_players_with_protection(fresh::text,0) where not is_admin and not has_approved) then raise exception 'FAIL fresh flag'; end if;
  if not exists(select 1 from public.cms_players_with_protection(pending_player::text,0) where not is_admin and not has_approved) then raise exception 'FAIL pending flag'; end if;
  if not exists(select 1 from public.cms_players_with_protection(approved_player::text,0) where has_approved) then raise exception 'FAIL approved flag'; end if;
  if not exists(select 1 from public.cms_players_with_protection(other_admin::text,0) where is_admin) then raise exception 'FAIL admin flag'; end if;
  begin perform public.cms_delete_player(actor); raise exception 'FAIL self deletion allowed'; exception when others then if sqlerrm <> 'Cannot delete your own account.' then raise; end if; end;
  begin perform public.cms_delete_player(other_admin); raise exception 'FAIL other admin deletion allowed'; exception when others then if sqlerrm <> 'Administrator accounts are protected.' then raise; end if; end;
  begin perform public.cms_delete_player(approved_player); raise exception 'FAIL approved deletion allowed'; exception when others then if sqlerrm <> 'Approved entries in active tournaments are protected.' then raise; end if; end;
  if not exists(select 1 from public.cms_players_with_protection(deleted_player::text,0) where not has_approved) then raise exception 'FAIL deleted flag'; end if;
  if not exists(select 1 from public.cms_players_with_protection(ended_player::text,0) where not has_approved) then raise exception 'FAIL ended flag'; end if;
  if not exists(select 1 from public.cms_players_with_protection(multi_player::text,0) where has_approved) then raise exception 'FAIL multi flag'; end if;
  begin perform public.cms_delete_player(multi_player); raise exception 'FAIL multi deletion allowed'; exception when others then if sqlerrm <> 'Approved entries in active tournaments are protected.' then raise; end if; end;
  update public.registrations set position=1,kills=9,points=20,prize_won=100 where user_id=multi_player and tournament_id=completed_tour;
  perform public.cms_delete_player(deleted_player);
  perform public.cms_delete_player(ended_player);
  if exists(select 1 from auth.users where id in (deleted_player,ended_player)) then raise exception 'FAIL historical account deletion'; end if;
  if not exists(select 1 from public.registrations where archived_user_id=deleted_player and user_id is null and status='approved' and payment_path=deleted_player::text||'/test.png') then raise exception 'FAIL deleted tournament history'; end if;
  begin update public.tournaments set deleted=false where id=deleted_tour; raise exception 'FAIL reopening allowed'; exception when check_violation then null; end;
  perform public.cms_delete_player(fresh);
  perform public.cms_delete_player(pending_player);
  perform public.cms_delete_player(rejected_player);
  if exists(select 1 from auth.users where id in (fresh,pending_player,rejected_player)) then raise exception 'FAIL auth deletion'; end if;
  if (select count(*) from public.registrations where tournament_id=tour and user_id is null and archived_user_id in (pending_player,rejected_player) and payment_path=archived_user_id::text||'/test.png')<>2 then raise exception 'FAIL payment preservation'; end if;
  begin update public.registrations set status='approved' where archived_user_id=pending_player; raise exception 'FAIL approved archived entry'; exception when check_violation then null; end;
  if (select count(*) from auth.users where id in (actor,other_admin,approved_player))<>3 then raise exception 'FAIL protected accounts changed'; end if;
  update public.tournaments set match_date=now()-interval '1 hour' where id=tour;
  if not exists(select 1 from public.cms_players_with_protection(multi_player::text,0) where not has_approved) then raise exception 'FAIL elapsed flag'; end if;
  perform public.cms_delete_player(multi_player);
  if exists(select 1 from auth.users where id=multi_player) then raise exception 'FAIL completed account deletion'; end if;
  if (select count(*) from public.registrations where archived_user_id=multi_player and user_id is null and status='approved')<>2 then raise exception 'FAIL approved history'; end if;
  if not exists(select 1 from public.registrations where archived_user_id=multi_player and tournament_id=completed_tour and position=1 and kills=9 and points=20 and prize_won=100 and payment_path=multi_player::text||'/test.png') then raise exception 'FAIL result and proof retention'; end if;
  begin update public.tournaments set match_date=now()+interval '1 hour' where id=tour; raise exception 'FAIL reschedule allowed'; exception when check_violation then null; end;
end $test$;
rollback;
select 'PASS: active/mixed protection; deleted/ended/elapsed deletion; admin/self/non-admin guards; archived results/payment/proof retention; reactivation guard; rolled back fixtures' as result;
