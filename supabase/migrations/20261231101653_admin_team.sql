
-- Delegated CMS roles. The existing cms_admins/is_admin contract remains owner-only.
create table nexus_private.admin_team (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check (role in ('manager','tournament','support','custom')),
 permissions text[] not null check (cardinality(permissions) between 1 and 5 and array_position(permissions,null) is null and permissions <@ array['tournaments','payments','players','results','support']::text[]),
 assigned_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table nexus_private.admin_team enable row level security;
revoke all on nexus_private.admin_team from public, anon, authenticated;

create function public.nexus_team_can(p_permission text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(auth.uid() is not null and p_permission=any(array['tournaments','payments','players','results','support']::text[]) and (public.is_admin() or exists(select 1 from nexus_private.admin_team where user_id=auth.uid() and p_permission=any(permissions))),false)
$$;
revoke all on function public.nexus_team_can(text) from public;
grant execute on function public.nexus_team_can(text) to anon, authenticated;

create function public.nexus_team_access() returns jsonb
language sql stable security definer set search_path='' as $$
 select case when auth.uid() is null then jsonb_build_object('role','player','owner',false,'permissions','[]'::jsonb)
 when public.is_admin() then jsonb_build_object('role','owner','owner',true,'permissions',array['tournaments','payments','players','results','support'])
 else coalesce((select jsonb_build_object('role',t.role,'owner',false,'permissions',t.permissions) from nexus_private.admin_team t where t.user_id=auth.uid()),jsonb_build_object('role','player','owner',false,'permissions','[]'::jsonb)) end
$$;

create function public.nexus_admin_team_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Owner required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('user_id',u.id,'email',u.email,'name',coalesce(u.raw_user_meta_data->>'display_name',u.raw_user_meta_data->>'full_name',''),'role',case when a.user_id is not null then 'owner' else t.role end,'permissions',case when a.user_id is not null then array['tournaments','payments','players','results','support'] else t.permissions end,'updated_at',t.updated_at) order by (a.user_id is null),u.email) from auth.users u left join public.cms_admins a on a.user_id=u.id left join nexus_private.admin_team t on t.user_id=u.id where a.user_id is not null or t.user_id is not null),'[]'::jsonb);
end $$;

create function public.nexus_admin_team_find(p_query text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Owner required' using errcode='42501'; end if;
 if coalesce(length(trim(p_query)),0)<3 then raise exception 'Enter the exact email or username'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('user_id',u.id,'email',u.email,'name',coalesce(u.raw_user_meta_data->>'display_name',u.raw_user_meta_data->>'full_name',''),'username',p.username,'role',case when a.user_id is not null then 'owner' else t.role end,'permissions',t.permissions,'confirmed',u.email_confirmed_at is not null or u.phone_confirmed_at is not null)) from auth.users u left join nexus_private.arena_profiles p on p.user_id=u.id left join public.cms_admins a on a.user_id=u.id left join nexus_private.admin_team t on t.user_id=u.id where lower(u.email)=lower(trim(p_query)) or lower(p.username)=lower(ltrim(trim(p_query),'@'))),'[]'::jsonb);
end $$;

create function public.nexus_admin_team_save(p_user uuid,p_role text,p_permissions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare allowed text[]:=array['tournaments','payments','players','results','support']; perms text[]; old_role text;
begin
 if not public.is_admin() then raise exception 'Owner required' using errcode='42501'; end if;
 if p_user is null or p_user=auth.uid() or exists(select 1 from public.cms_admins where user_id=p_user) then raise exception 'Owner account is protected'; end if;
 perform 1 from auth.users where id=p_user and (email_confirmed_at is not null or phone_confirmed_at is not null) for update;
 if not found then raise exception 'Use an existing verified player account'; end if;
 if exists(select 1 from public.cms_player_blocks where user_id=p_user) then raise exception 'Unblock this account before granting admin access'; end if;
 if p_role is null or p_role not in ('manager','tournament','support','custom') or p_permissions is null or array_position(p_permissions,null) is not null or not p_permissions <@ allowed then raise exception 'Invalid role or permissions'; end if;
 select array_agg(distinct p order by p) into perms from unnest(p_permissions) p;
 if coalesce(cardinality(perms),0)=0 then raise exception 'Select at least one permission'; end if;
 if (p_role='manager' and not perms @> allowed) or (p_role='tournament' and not (perms @> array['tournaments','results'] and cardinality(perms)=2)) or (p_role='support' and perms<>array['support']) then raise exception 'Use Custom for individual permissions'; end if;
 select role into old_role from nexus_private.admin_team where user_id=p_user;
 insert into nexus_private.admin_team(user_id,role,permissions,assigned_by) values(p_user,p_role,perms,auth.uid())
 on conflict(user_id) do update set role=excluded.role,permissions=excluded.permissions,assigned_by=excluded.assigned_by,updated_at=now();
 insert into public.nexus_admin_activity(actor,action,resource,record_key) values(auth.uid(),case when old_role is null then 'GRANT' else 'UPDATE' end,'admin_team',p_user::text);
end $$;

create function public.nexus_admin_team_revoke(p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Owner required' using errcode='42501'; end if;
 if p_user is null or p_user=auth.uid() or exists(select 1 from public.cms_admins where user_id=p_user) then raise exception 'Owner account is protected'; end if;
 delete from nexus_private.admin_team where user_id=p_user;
 if not found then raise exception 'Team member not found'; end if;
 insert into public.nexus_admin_activity(actor,action,resource,record_key) values(auth.uid(),'REVOKE','admin_team',p_user::text);
end $$;

-- Delegates can see entries only with Payments. All delegated mutations go through narrow RPCs.
create policy nexus_team_payment_read on public.registrations for select to authenticated using ((select public.nexus_team_can('payments')));
create function public.nexus_team_payment_action(p_entry uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.registrations%rowtype;
begin
 if not public.nexus_team_can('payments') then raise exception 'Payments permission required' using errcode='42501'; end if;
 select * into r from public.registrations where id=p_entry and not admin_hidden for update;
 if not found then raise exception 'Registration not available'; end if;
 if not public.is_admin() and r.user_id=auth.uid() then raise exception 'Owner must review your own registration'; end if;
 if p_action in ('approved','rejected') then
   if r.status is distinct from 'pending' then raise exception 'Registration already reviewed'; end if;
   if p_action='approved' and (r.user_id is null or not exists(select 1 from public.tournaments where id=r.tournament_id and not deleted)) then raise exception 'Registration cannot be approved'; end if;
   update public.registrations set status=p_action where id=p_entry;
 elsif p_action='refund_paid' then
   if r.status is distinct from 'approved' or r.position is distinct from 3 or r.refund_status is distinct from 'pending' then raise exception 'No pending refund'; end if;
   update public.registrations set refund_status='paid' where id=p_entry;
 else raise exception 'Invalid payment action'; end if;
 return jsonb_build_object('id',p_entry);
end $$;

create policy nexus_team_tour_insert on public.tournaments for insert to authenticated with check ((select public.nexus_team_can('tournaments')) and not deleted and arena_capacity is null and arena_rules='' and arena_archived_at is null and arena_revision=0);
create policy nexus_team_tour_update on public.tournaments for update to authenticated using ((select public.nexus_team_can('tournaments')) and not deleted) with check ((select public.nexus_team_can('tournaments')) and not deleted);
-- Prevent a delegated tournament editor from mutating hidden arena/lifecycle fields.
create function nexus_private.guard_team_tournament() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user in ('authenticated','anon') and not public.is_admin() and (to_jsonb(new)-array['name','mode','entry_fee','prize','prize_structure','match_date','registration_deadline_at','tiktok_id','image_url']) is distinct from (to_jsonb(old)-array['name','mode','entry_fee','prize','prize_structure','match_date','registration_deadline_at','tiktok_id','image_url']) then
   raise exception 'Only the owner can edit protected tournament fields' using errcode='42501';
 end if;
 return new;
end $$;
create trigger aaa_team_tournament_guard before update on public.tournaments for each row execute function nexus_private.guard_team_tournament();
revoke all on function nexus_private.guard_team_tournament() from public,anon,authenticated;
create policy nexus_team_group on public.group_links for all to authenticated using ((select public.nexus_team_can('tournaments'))) with check ((select public.nexus_team_can('tournaments')));
create policy nexus_team_rooms_read on public.cms_match_rooms for select to authenticated using ((select public.nexus_team_can('tournaments')));
create policy nexus_team_rooms_cancel on public.cms_match_rooms for delete to authenticated using ((select public.nexus_team_can('tournaments')) and published_at>now());

create function public.nexus_team_archive_tournament(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.nexus_team_can('tournaments') then raise exception 'Tournaments permission required' using errcode='42501'; end if;
 update public.tournaments set deleted=true where id=p_id and not deleted;
 if not found then raise exception 'Tournament not found or already archived'; end if;
 update public.registrations set admin_hidden=true where tournament_id=p_id;
 return true;
end $$;

create policy nexus_team_winners on public.winners for all to authenticated using ((select public.nexus_team_can('results'))) with check ((select public.nexus_team_can('results')));
create function public.nexus_team_result_entries(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.nexus_team_can('results') then raise exception 'Results permission required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'team_name',coalesce(nullif(r.team_name,''),r.players->0->>'name','Team'),'position',r.position,'kills',r.kills,'points',r.points,'prize_won',r.prize_won,'refund_status',r.refund_status,'own',r.user_id=auth.uid()) order by r.position nulls last,r.created_at) from public.registrations r where r.tournament_id=p_tournament and r.status='approved' and not r.admin_hidden),'[]'::jsonb);
end $$;

create function public.nexus_team_save_result(p_entry uuid,p_position integer,p_kills integer,p_points integer) returns void
language plpgsql security definer set search_path='' as $$
declare r public.registrations%rowtype; t public.tournaments%rowtype; amount numeric:=0; refund text:='not_applicable';
begin
 if not public.nexus_team_can('results') then raise exception 'Results permission required' using errcode='42501'; end if;
 if p_position is null or p_position<1 or p_kills is null or p_kills<0 or p_points is null or p_points<0 then raise exception 'Enter a positive position and non-negative kills and points'; end if;
 select * into r from public.registrations where id=p_entry and status='approved' and not admin_hidden for update;
 if not found then raise exception 'Approved entry not found'; end if;
 if not public.is_admin() and r.user_id=auth.uid() then raise exception 'Owner must review your own result'; end if;
 select * into t from public.tournaments where id=r.tournament_id and not deleted;
 if not found then raise exception 'Tournament not found'; end if;
 if p_position=1 then amount:=coalesce((t.prize_structure->>'first')::numeric,1500);
 elsif p_position=2 then amount:=coalesce((t.prize_structure->>'second')::numeric,500);
 elsif p_position=3 and t.prize_structure->>'third_type'='entry_fee_refund' then amount:=t.entry_fee;refund:='pending';
 elsif p_position=3 and t.prize_structure->>'third_type'='cash' then amount:=coalesce((t.prize_structure->>'third_amount')::numeric,0);end if;
 if r.refund_status='paid' then
   if p_position is distinct from r.position or amount is distinct from r.prize_won or refund<>'pending' then raise exception 'The owner must review a result with a paid refund'; end if;
   refund:='paid';
 end if;
 update public.registrations set position=p_position,kills=p_kills,points=p_points,prize_won=amount,refund_status=refund where id=p_entry;
end $$;

revoke all on function public.nexus_team_access() from public,anon;
grant execute on function public.nexus_team_access() to authenticated;

revoke all on function public.nexus_admin_team_list() from public,anon;
grant execute on function public.nexus_admin_team_list() to authenticated;

revoke all on function public.nexus_admin_team_find(text) from public,anon;
grant execute on function public.nexus_admin_team_find(text) to authenticated;

revoke all on function public.nexus_admin_team_save(uuid,text,text[]) from public,anon;
grant execute on function public.nexus_admin_team_save(uuid,text,text[]) to authenticated;

revoke all on function public.nexus_admin_team_revoke(uuid) from public,anon;
grant execute on function public.nexus_admin_team_revoke(uuid) to authenticated;

revoke all on function public.nexus_team_payment_action(uuid,text) from public,anon;
grant execute on function public.nexus_team_payment_action(uuid,text) to authenticated;

revoke all on function public.nexus_team_archive_tournament(uuid) from public,anon;
grant execute on function public.nexus_team_archive_tournament(uuid) to authenticated;

revoke all on function public.nexus_team_result_entries(uuid) from public,anon;
grant execute on function public.nexus_team_result_entries(uuid) to authenticated;

revoke all on function public.nexus_team_save_result(uuid,integer,integer,integer) from public,anon;
grant execute on function public.nexus_team_save_result(uuid,integer,integer,integer) to authenticated;

CREATE OR REPLACE FUNCTION public.cms_publish_room(p_tournament uuid, p_room_id text, p_password text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare changed boolean;
begin
  if not public.nexus_team_can('tournaments') then raise exception 'Admin required' using errcode = '42501'; end if;
  if not exists(select 1 from public.tournaments where id = p_tournament and not deleted) then
    raise exception 'Tournament not found';
  end if;
  if p_room_id is null or p_password is null or length(btrim(p_room_id)) not between 1 and 100
    or length(btrim(p_password)) not between 1 and 100 then
    raise exception 'Enter room ID and password (1–100 characters each)';
  end if;
  insert into public.cms_match_rooms(tournament_id,room_id,room_password)
  values (p_tournament,btrim(p_room_id),btrim(p_password))
  on conflict (tournament_id) do update set room_id=excluded.room_id,
    room_password=excluded.room_password, published_at=clock_timestamp()
    where (cms_match_rooms.room_id,cms_match_rooms.room_password)
      is distinct from (excluded.room_id,excluded.room_password)
      or cms_match_rooms.published_at > now()
  returning true into changed;
  return coalesce(changed,false);
end $function$;

CREATE OR REPLACE FUNCTION public.cms_schedule_room(p_tournament uuid, p_room_id text, p_password text, p_release_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not public.nexus_team_can('tournaments') then raise exception 'Admin required' using errcode='42501';end if;
  if p_release_at is null or p_release_at<=now() then raise exception 'Choose a future release time';end if;
  if not exists(select 1 from public.tournaments where id=p_tournament and not deleted and p_release_at<=match_date+interval '1 hour') then
    raise exception 'Choose a release time before the match ends';
  end if;
  if p_room_id is null or p_password is null or length(btrim(p_room_id)) not between 1 and 100 or length(btrim(p_password)) not between 1 and 100 then
    raise exception 'Enter room ID and password (1–100 characters each)';
  end if;
  insert into public.cms_match_rooms(tournament_id,room_id,room_password,published_at) values(p_tournament,btrim(p_room_id),btrim(p_password),p_release_at)
  on conflict(tournament_id) do update set room_id=excluded.room_id,room_password=excluded.room_password,published_at=excluded.published_at;
end $function$;

CREATE OR REPLACE FUNCTION public.cms_support_ticket_contact(p_ticket uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v jsonb;
begin
 if not public.nexus_team_can('support') then raise exception 'Admin required' using errcode='42501'; end if;
 select jsonb_build_object(
   'name', coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),nullif(u.raw_user_meta_data->>'display_name',''),'Player'),
   'phone', coalesce(nullif(u.phone,''),nullif(u.raw_user_meta_data->>'phone',''),'Not provided'),
   'email', coalesce(u.email,'Not provided')
 ) into v
 from public.support_tickets t join auth.users u on u.id=t.user_id
 where t.id=p_ticket;
 return coalesce(v,'{}'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cms_support_tickets()
 RETURNS SETOF support_tickets
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.nexus_team_can('support') then raise exception 'Admin required' using errcode='42501'; end if;
  return query select * from public.support_tickets order by
    case status when 'open' then 0 when 'in_progress' then 1 else 2 end,
    created_at desc limit 500;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cms_reply_support_ticket(p_ticket uuid, p_reply text, p_status text DEFAULT 'in_progress'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.nexus_team_can('support') then raise exception 'Admin required' using errcode='42501'; end if;
  if p_status not in ('in_progress','resolved') then raise exception 'Invalid ticket status'; end if;
  if p_reply is null or char_length(btrim(p_reply)) not between 1 and 2000 then
    raise exception 'Reply must contain 1–2000 characters';
  end if;
  update public.support_tickets
    set admin_reply=btrim(p_reply), status=p_status, replied_at=now(), updated_at=now()
    where id=p_ticket;
  if not found then raise exception 'Support ticket not found'; end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cms_support_ticket_messages(p_ticket uuid)
 RETURNS TABLE(id uuid, ticket_id uuid, sender_id uuid, sender_role text, message text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.nexus_team_can('support') and not exists(
   select 1 from public.support_tickets t where t.id=p_ticket and t.user_id=(select auth.uid())
 ) then
   raise exception 'Support ticket not found' using errcode='42501';
 end if;
 return query
 select m.id,m.ticket_id,m.sender_id,m.sender_role,m.message,m.created_at
 from public.support_ticket_messages m
 where m.ticket_id=p_ticket order by m.created_at asc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cms_send_support_message(p_ticket uuid, p_message text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_role text; v_id uuid;
begin
 if p_message is null or char_length(btrim(p_message)) not between 1 and 2000 then
   raise exception 'Message must contain 1–2000 characters';
 end if;
 if public.nexus_team_can('support') then
   v_role := 'admin';
 else
   v_role := 'player';
   if not exists(select 1 from public.support_tickets t
     where t.id=p_ticket and t.user_id=(select auth.uid()) and t.status <> 'resolved') then
     raise exception 'Support ticket not found or resolved' using errcode='42501';
   end if;
 end if;
 insert into public.support_ticket_messages(ticket_id,sender_id,sender_role,message)
 values(p_ticket,(select auth.uid()),v_role,btrim(p_message)) returning id into v_id;
 if v_role='admin' then
   update public.support_tickets set admin_reply=btrim(p_message),replied_at=now(),
     updated_at=now(),status='in_progress' where id=p_ticket;
 else
   update public.support_tickets set updated_at=now() where id=p_ticket;
 end if;
 return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cms_players(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(user_id uuid, email text, name text, created_at timestamp with time zone, blocked boolean, registrations bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
          begin
            if not public.nexus_team_can('players') and not (public.nexus_team_can('payments') and exists(select 1 from public.registrations where user_id::text=p_search)) then raise exception 'Admin required' using errcode = '42501'; end if;
              return query select u.id, u.email::text,
                  coalesce(u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name', ''),
                      u.created_at, exists(select 1 from public.cms_player_blocks b where b.user_id = u.id),
                          (select count(*) from public.registrations r where r.user_id = u.id)
                            from auth.users u
                              where (public.nexus_team_can('players') or u.id::text=p_search) and (coalesce(u.email,'') ilike '%' || coalesce(p_search,'') || '%'
                                   or coalesce(u.raw_user_meta_data->>'display_name',u.raw_user_meta_data->>'full_name','') ilike '%' || coalesce(p_search,'') || '%'
                                        or u.id::text = p_search)
                                          order by u.created_at desc, u.id limit 50 offset greatest(coalesce(p_offset,0),0);
                                          end $function$;

CREATE OR REPLACE FUNCTION public.cms_players_with_protection(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(user_id uuid, email text, name text, created_at timestamp with time zone, blocked boolean, registrations bigint, is_admin boolean, has_approved boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.nexus_team_can('players') then raise exception 'Admin required' using errcode='42501'; end if;
  return query
    select p.user_id,p.email,p.name,p.created_at,p.blocked,p.registrations,
      (exists(select 1 from public.cms_admins a where a.user_id=p.user_id) or exists(select 1 from nexus_private.admin_team t where t.user_id=p.user_id)),
      exists(select 1 from public.registrations r join public.tournaments t on t.id=r.tournament_id
        where r.user_id=p.user_id and r.status='approved'
          and nexus_private.tournament_protects_player(t.status,t.deleted,t.match_date))
    from public.cms_players(p_search,p_offset) p
    order by p.created_at desc,p.user_id;
end $function$;

CREATE OR REPLACE FUNCTION public.cms_set_player_block(p_user uuid, p_block boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
                                          begin
                                            if not public.nexus_team_can('players') then raise exception 'Admin required' using errcode = '42501'; end if;
                                              if exists(select 1 from public.cms_admins where user_id = p_user) or exists(select 1 from nexus_private.admin_team where user_id=p_user) then
                                                  raise exception 'Cannot block administrators';
                                                    end if;
                                                      if p_block then
                                                          insert into public.cms_player_blocks(user_id) values (p_user) on conflict do nothing;
                                                            else
                                                                delete from public.cms_player_blocks where user_id = p_user;
                                                                  end if;
                                                                  end $function$;

CREATE OR REPLACE FUNCTION public.cms_delete_player(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  if p_user is null or p_user = actor then raise exception 'Cannot delete your own account.'; end if;
  -- Serialize account deletion against new registration/admin FK references.
  perform 1 from auth.users u where u.id=p_user for update;
  if not found then raise exception 'Player account not found.'; end if;
  if exists(select 1 from public.cms_admins a where a.user_id=p_user) or exists(select 1 from nexus_private.admin_team where user_id=p_user) then
    raise exception 'Administrator accounts are protected.';
  end if;
  -- Lock existing entries before checking statuses; an approval racing deletion
  -- either wins the lock and prevents deletion or fails the archive trigger.
  perform 1 from public.registrations r where r.user_id=p_user for update;
  -- Lock corresponding tournament rows before evaluating the current lifecycle.
  perform t.id from public.tournaments t
    where exists(select 1 from public.registrations r where r.user_id=p_user and r.status='approved' and r.tournament_id=t.id)
    order by t.id for update;
  if exists(select 1 from public.registrations r join public.tournaments t on t.id=r.tournament_id
    where r.user_id=p_user and r.status='approved'
      and nexus_private.tournament_protects_player(t.status,t.deleted,t.match_date)) then
    raise exception 'Approved entries in active tournaments are protected.';
  end if;
  -- Preserve payment rows, proof paths, statuses and original account ID.
  update public.registrations set archived_user_id=p_user,user_id=null where user_id=p_user;
  -- Transfer ownership metadata to the administrator, never delete objects
  -- or change the physical storage path. Existing proof links stay intact.
  update storage.objects o set owner=actor,owner_id=actor::text
    where coalesce(o.owner_id,o.owner::text,'')=p_user::text;
  delete from public.push_subscriptions where user_id=p_user;
  delete from public.cms_player_blocks where user_id=p_user;
  delete from auth.users where id=p_user;
end $function$;

CREATE OR REPLACE FUNCTION nexus_private.log_admin_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r jsonb;
begin
  if auth.uid() is not null and (public.is_admin() or exists(select 1 from nexus_private.admin_team where user_id=auth.uid())) then
    r:=case when TG_OP='DELETE' then to_jsonb(old) else to_jsonb(new) end;
    insert into public.nexus_admin_activity(actor,action,resource,record_key)
      values(auth.uid(),TG_OP,TG_TABLE_NAME,coalesce(r->>'id',r->>'key',r->>'tournament_id',r->>'user_id',r->>'ticket_id'));
  end if;
  if TG_OP='DELETE' then return old; end if; return new;
end $function$;

alter policy "Admin view payments" on storage.objects using (((bucket_id = 'payment-proofs'::text) AND public.nexus_team_can('payments')));

alter policy "cms_storage_read_guard" on storage.objects using (((bucket_id <> ALL (ARRAY['payment-proofs'::text, 'winner-images'::text, 'avatars'::text])) OR (bucket_id = ANY (ARRAY['winner-images'::text, 'avatars'::text])) OR ((bucket_id = 'payment-proofs'::text) AND (public.nexus_team_can('payments') OR ((storage.foldername(name))[1] = (auth.uid())::text)))));

alter policy "Support attachments read own or admin" on storage.objects using (((bucket_id = 'support-attachments'::text) AND (((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text) OR public.nexus_team_can('support'))));

alter policy "Admin winner images" on storage.objects with check (((bucket_id = 'winner-images'::text) AND (public.nexus_team_can('tournaments') or public.nexus_team_can('results'))));

alter policy "cms_storage_insert_guard" on storage.objects with check (((bucket_id <> ALL (ARRAY['payment-proofs'::text, 'winner-images'::text, 'avatars'::text])) OR ((bucket_id = 'winner-images'::text) AND (public.nexus_team_can('tournaments') or public.nexus_team_can('results'))) OR ((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)) OR ((bucket_id = 'payment-proofs'::text) AND cms_can_register() AND ((storage.foldername(name))[1] = (auth.uid())::text))));

notify pgrst, 'reload schema';
