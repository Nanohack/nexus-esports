begin;
do $test$
declare
  actor uuid; fresh uuid:=gen_random_uuid(); pending_player uuid:=gen_random_uuid();
  rejected_player uuid:=gen_random_uuid(); approved_player uuid:=gen_random_uuid();
  other_admin uuid:=gen_random_uuid(); tour uuid:=gen_random_uuid();
  archived uuid; proof text;
begin
  select user_id into actor from public.cms_admins limit 1;
  if actor is null then raise exception 'No existing admin'; end if;
  insert into auth.users(id,email,aud,role) values
    (fresh,fresh::text||'@example.invalid','authenticated','authenticated'),
    (pending_player,pending_player::text||'@example.invalid','authenticated','authenticated'),
    (rejected_player,rejected_player::text||'@example.invalid','authenticated','authenticated'),
    (approved_player,approved_player::text||'@example.invalid','authenticated','authenticated'),
    (other_admin,other_admin::text||'@example.invalid','authenticated','authenticated');
  insert into public.cms_admins(user_id) values(other_admin);
  insert into public.tournaments(id,name,mode,entry_fee,prize,match_date,status) values(tour,'Rollback deletion test','Solo',0,0,now(),'upcoming');
  insert into public.registrations(user_id,tournament_id,players,payment_method,payment_path,status)
    values(pending_player,tour,'[]'::jsonb,'JazzCash',pending_player::text||'/test.png','pending'),
          (rejected_player,tour,'[]'::jsonb,'JazzCash',rejected_player::text||'/test.png','rejected'),
          (approved_player,tour,'[]'::jsonb,'JazzCash',approved_player::text||'/test.png','approved');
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
  begin perform public.cms_delete_player(approved_player); raise exception 'FAIL approved deletion allowed'; exception when others then if sqlerrm <> 'Approved tournament entries are protected.' then raise; end if; end;
  perform public.cms_delete_player(fresh);
  perform public.cms_delete_player(pending_player);
  perform public.cms_delete_player(rejected_player);
  if exists(select 1 from auth.users where id in (fresh,pending_player,rejected_player)) then raise exception 'FAIL auth deletion'; end if;
  if (select count(*) from public.registrations where tournament_id=tour and user_id is null and archived_user_id in (pending_player,rejected_player) and payment_path=archived_user_id::text||'/test.png')<>2 then raise exception 'FAIL payment preservation'; end if;
  begin update public.registrations set status='approved' where archived_user_id=pending_player; raise exception 'FAIL approved archived entry'; exception when check_violation then null; end;
  if (select count(*) from auth.users where id in (actor,other_admin,approved_player))<>3 then raise exception 'FAIL protected accounts changed'; end if;
end $test$;
rollback;
select 'PASS: fresh/pending/rejected deletion; admin/self/approved/non-admin guards; preservation of payment rows, status and paths; flags; archived entries cannot be approved; rolled back fixtures' as result;
