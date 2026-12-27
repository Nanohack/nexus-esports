-- Keep all registration/payment history while allowing deletion of unapproved players.
-- No existing account or file is removed by this migration.
alter table public.registrations alter column user_id drop not null;
alter table public.registrations add column if not exists archived_user_id uuid;
alter table public.registrations add constraint cms_archived_registration_not_approved
  check (user_id is not null or status is distinct from 'approved');
alter table public.registrations add constraint cms_archived_registration_owner
  check ((user_id is not null and archived_user_id is null) or
         (user_id is null and archived_user_id is not null));

-- Use a separate RPC to keep the existing cms_players signature compatible.
create or replace function public.cms_players_with_protection(p_search text default '', p_offset integer default 0)
returns table(user_id uuid, email text, name text, created_at timestamptz, blocked boolean,
  registrations bigint, is_admin boolean, has_approved boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  return query
    select p.user_id,p.email,p.name,p.created_at,p.blocked,p.registrations,
      exists(select 1 from public.cms_admins a where a.user_id=p.user_id),
      exists(select 1 from public.registrations r where r.user_id=p.user_id and r.status='approved')
    from public.cms_players(p_search,p_offset) p
    order by p.created_at desc,p.user_id;
end $$;
revoke all on function public.cms_players_with_protection(text,integer) from public,anon,authenticated;
grant execute on function public.cms_players_with_protection(text,integer) to authenticated;

create or replace function public.cms_delete_player(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  if p_user is null or p_user = actor then raise exception 'Cannot delete your own account.'; end if;
  -- Serialize account deletion against new registration/admin FK references.
  perform 1 from auth.users u where u.id=p_user for update;
  if not found then raise exception 'Player account not found.'; end if;
  if exists(select 1 from public.cms_admins a where a.user_id=p_user) then
    raise exception 'Administrator accounts are protected.';
  end if;
  -- Lock existing entries before checking statuses; an approval racing deletion
  -- either wins the lock and prevents deletion or fails the archive constraint.
  perform 1 from public.registrations r where r.user_id=p_user for update;
  if exists(select 1 from public.registrations r where r.user_id=p_user and r.status='approved') then
    raise exception 'Approved tournament entries are protected.';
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
end $$;
revoke all on function public.cms_delete_player(uuid) from public,anon,authenticated;
grant execute on function public.cms_delete_player(uuid) to authenticated;

-- A recently deleted user's old token must not read or delete retained proofs.
drop policy if exists cms_live_proof_read on storage.objects;
create policy cms_live_proof_read on storage.objects as restrictive for select to anon,authenticated
using (bucket_id <> 'payment-proofs' or public.cms_account_exists());
drop policy if exists cms_live_player_file_delete on storage.objects;
create policy cms_live_player_file_delete on storage.objects as restrictive for delete to anon,authenticated
using (bucket_id not in ('payment-proofs','avatars') or public.cms_account_exists());
