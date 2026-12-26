-- Apply after the existing 20261227_cms.sql migration.
-- Adds guarded, admin-only deletion. Running this migration deletes no users or media.
begin;

-- A deleted user's existing access token may not expire immediately. Check the
-- account still exists when issuing a registration or uploading player files.
create or replace function public.cms_account_exists()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from auth.users u where u.id = auth.uid()) $$;
revoke all on function public.cms_account_exists() from public, anon, authenticated;
grant execute on function public.cms_account_exists() to anon, authenticated;

create or replace function public.cms_can_register()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.cms_account_exists() and not exists(
  select 1 from public.cms_player_blocks where user_id = auth.uid()
) $$;
revoke all on function public.cms_can_register() from public, anon, authenticated;
grant execute on function public.cms_can_register() to anon, authenticated;

drop policy if exists cms_live_account_insert on storage.objects;
drop policy if exists cms_live_account_update on storage.objects;
create policy cms_live_account_insert on storage.objects as restrictive for insert to anon, authenticated
with check (bucket_id not in ('avatars','payment-proofs') or public.cms_account_exists());
create policy cms_live_account_update on storage.objects as restrictive for update to anon, authenticated
using (bucket_id not in ('avatars','payment-proofs') or public.cms_account_exists())
with check (bucket_id not in ('avatars','payment-proofs') or public.cms_account_exists());

create or replace function public.cms_delete_player(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin required' using errcode = '42501';
  end if;
  if p_user is null or p_user = auth.uid() then
    raise exception 'Cannot delete your own account.';
  end if;
  -- Lock the target so new foreign-key references must wait for this transaction.
  perform 1 from auth.users u where u.id = p_user for update;
  if not found then raise exception 'Player account not found.'; end if;
  if exists(select 1 from public.cms_admins a where a.user_id = p_user) then
    raise exception 'Administrator accounts are protected.';
  end if;
  -- Financial/competition history must not disappear due to deleting an account.
  -- Revoke registration access instead when a player has any historical entries.
  if exists(select 1 from public.registrations r where r.user_id = p_user) then
    raise exception 'Player has registration/payment history. Block registrations instead.';
  end if;
  -- Supabase cannot delete an auth user who owns Storage files. Do not delete
  -- these automatically or remove storage.objects rows using SQL.
  if exists(select 1 from storage.objects o where
    coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner','') = p_user::text
    or (o.bucket_id in ('payment-proofs','avatars') and split_part(o.name,'/',1)=p_user::text)
  ) then
    raise exception 'Player owns uploaded files. Review and remove or transfer them safely before deleting the account.';
  end if;
  delete from public.push_subscriptions where user_id = p_user;
  delete from public.cms_player_blocks where user_id = p_user;
  delete from auth.users where id = p_user;
end $$;
revoke all on function public.cms_delete_player(uuid) from public, anon, authenticated;
grant execute on function public.cms_delete_player(uuid) to authenticated;

-- All CMS uploads are UUID-based names. Check direct references including
-- historical tournaments, winner cards and website settings, even if hidden.
-- Non-admin callers receive a closed result. The UI and Storage RLS both check.
create or replace function public.cms_media_in_use(p_name text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare needle text;
begin
  if not public.is_admin() or p_name is null or p_name = '' then return true; end if;
  needle := '/winner-images/' || p_name;
  return exists(select 1 from public.tournaments t where strpos(coalesce(t.image_url,''),needle) > 0)
    or exists(select 1 from public.winners w where strpos(coalesce(w.image_url,''),needle) > 0)
    or exists(select 1 from public.settings s where strpos(coalesce(s.value,''),needle) > 0);
end $$;
revoke all on function public.cms_media_in_use(text) from public, anon, authenticated;
grant execute on function public.cms_media_in_use(text) to authenticated, anon;

drop policy if exists cms_media_delete_guard on storage.objects;
create policy cms_media_delete_guard on storage.objects as restrictive for delete to anon, authenticated
using (bucket_id <> 'winner-images' or (public.is_admin() and not public.cms_media_in_use(name)));

commit;
