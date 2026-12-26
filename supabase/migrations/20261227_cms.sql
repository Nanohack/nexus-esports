-- Apply after Database.sql on a new project. Back up and review on existing projects.
-- This migration replaces policies on the six application tables below.
begin;
alter table public.tournaments add column if not exists deleted boolean not null default false,
  add column if not exists image_url text, add column if not exists tiktok_id text;
alter table public.registrations add column if not exists admin_hidden boolean not null default false,
  add column if not exists team_name text, add column if not exists whatsapp text,
  add column if not exists position integer, add column if not exists kills integer,
  add column if not exists points numeric, add column if not exists prize_won numeric;
alter table public.winners add column if not exists image_url text,
  add column if not exists is_previous boolean not null default false;
create table if not exists public.settings (key text primary key, value text not null);
create table if not exists public.group_links (tournament_id uuid primary key references public.tournaments(id), link text not null);
create table if not exists public.push_subscriptions (endpoint text primary key, user_id uuid not null references auth.users(id) on delete cascade, subscription jsonb not null);
create table if not exists public.cms_admins (user_id uuid primary key references auth.users(id) on delete cascade);
create table if not exists public.cms_player_blocks (user_id uuid primary key references auth.users(id) on delete cascade, blocked_at timestamptz not null default now());
alter table public.cms_admins enable row level security;
alter table public.cms_player_blocks enable row level security;
revoke all on public.cms_admins, public.cms_player_blocks from public, anon, authenticated;

-- A database-managed allowlist, not user-editable metadata.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.cms_admins where user_id = auth.uid()) $$;
revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated, anon;

create or replace function public.cms_can_register() returns boolean
language sql stable security definer set search_path = ''
as $$ select auth.uid() is not null and not exists(select 1 from public.cms_player_blocks where user_id = auth.uid()) $$;
revoke all on function public.cms_can_register() from public, anon, authenticated;
grant execute on function public.cms_can_register() to authenticated, anon;

create or replace function public.cms_players(p_search text default '', p_offset integer default 0)
returns table(user_id uuid, email text, name text, created_at timestamptz, blocked boolean, registrations bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode = '42501'; end if;
  return query select u.id, u.email::text,
    coalesce(u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name', ''),
    u.created_at, exists(select 1 from public.cms_player_blocks b where b.user_id = u.id),
    (select count(*) from public.registrations r where r.user_id = u.id)
  from auth.users u
  where coalesce(u.email,'') ilike '%' || coalesce(p_search,'') || '%'
     or coalesce(u.raw_user_meta_data->>'display_name',u.raw_user_meta_data->>'full_name','') ilike '%' || coalesce(p_search,'') || '%'
     or u.id::text = p_search
  order by u.created_at desc, u.id limit 50 offset greatest(coalesce(p_offset,0),0);
end $$;
revoke all on function public.cms_players(text,integer) from public, anon, authenticated;
grant execute on function public.cms_players(text,integer) to authenticated;

create or replace function public.cms_set_player_block(p_user uuid, p_block boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode = '42501'; end if;
  if exists(select 1 from public.cms_admins where user_id = p_user) then
    raise exception 'Cannot block administrators';
  end if;
  if p_block then
    insert into public.cms_player_blocks(user_id) values (p_user) on conflict do nothing;
  else
    delete from public.cms_player_blocks where user_id = p_user;
  end if;
end $$;
revoke all on function public.cms_set_player_block(uuid,boolean) from public, anon, authenticated;
grant execute on function public.cms_set_player_block(uuid,boolean) to authenticated;

-- Reset app-table policies deliberately; permissive legacy policies would OR with these.
do $$
declare p record; t text;
begin
  for p in select tablename, policyname from pg_policies where schemaname='public'
    and tablename in ('tournaments','registrations','winners','settings','group_links','push_subscriptions')
  loop execute format('drop policy %I on public.%I',p.policyname,p.tablename); end loop;
  foreach t in array array['tournaments','registrations','winners','settings','group_links','push_subscriptions']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to authenticated',t);
    execute format('create policy cms_admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())',t);
  end loop;
end $$;
grant select on public.tournaments, public.winners to anon;
create policy cms_tournament_read on public.tournaments for select using (not deleted or auth.uid() is not null);
create policy cms_winner_read on public.winners for select using (true);
create policy cms_registration_read on public.registrations for select to authenticated using (user_id = auth.uid());
create policy cms_registration_insert on public.registrations for insert to authenticated with check (
  user_id = auth.uid() and public.cms_can_register() and status = 'pending' and not admin_hidden
  and position is null and kills is null and points is null and prize_won is null
  and split_part(payment_path,'/',1) = auth.uid()::text
  and exists(select 1 from public.tournaments t where t.id = tournament_id and not t.deleted and t.match_date > now())
);
create policy cms_settings_read on public.settings for select to authenticated using (
  key in ('pay_name','easypaisa','jazzcash','bank_name','bank','whatsapp','tiktok','hero_title','hero_text',
    'rules','help','privacy','background','vapid_public','join_label','support_text','community_title')
);
create policy cms_group_read on public.group_links for select to authenticated using (
  exists(select 1 from public.registrations r where r.tournament_id = group_links.tournament_id
    and r.user_id = auth.uid() and r.status = 'approved')
);
create policy cms_push_read on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy cms_push_insert on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy cms_push_update on public.push_subscriptions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy cms_push_delete on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('payment-proofs','payment-proofs',false,5242880,array['image/jpeg','image/png','image/webp']),
       ('winner-images','winner-images',true,5242880,array['image/jpeg','image/png','image/webp']),
       ('avatars','avatars',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
-- Restrictive guards protect these buckets even if older permissive policies remain.
-- Other buckets are unaffected. Public image URLs remain intentionally public.
drop policy if exists cms_storage_read_guard on storage.objects;
drop policy if exists cms_storage_insert_guard on storage.objects;
drop policy if exists cms_storage_update_guard on storage.objects;
drop policy if exists cms_storage_delete_guard on storage.objects;
drop policy if exists cms_storage_read on storage.objects;
drop policy if exists cms_storage_insert on storage.objects;
drop policy if exists cms_storage_update on storage.objects;
drop policy if exists cms_storage_delete on storage.objects;
create policy cms_storage_read_guard on storage.objects as restrictive for select to anon, authenticated using (
  bucket_id not in ('payment-proofs','winner-images','avatars') or bucket_id in ('winner-images','avatars') or
  (bucket_id='payment-proofs' and (public.is_admin() or (storage.foldername(name))[1]=auth.uid()::text))
);
create policy cms_storage_insert_guard on storage.objects as restrictive for insert to anon, authenticated with check (
  bucket_id not in ('payment-proofs','winner-images','avatars') or
  (bucket_id='winner-images' and public.is_admin()) or
  (bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text) or
  (bucket_id='payment-proofs' and public.cms_can_register() and (storage.foldername(name))[1]=auth.uid()::text)
);
create policy cms_storage_update_guard on storage.objects as restrictive for update to anon, authenticated using (
  bucket_id not in ('payment-proofs','winner-images','avatars') or (bucket_id='winner-images' and public.is_admin()) or
  (bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text)
) with check (
  bucket_id not in ('payment-proofs','winner-images','avatars') or (bucket_id='winner-images' and public.is_admin()) or
  (bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text)
);
create policy cms_storage_delete_guard on storage.objects as restrictive for delete to anon, authenticated using (
  bucket_id not in ('payment-proofs','winner-images','avatars') or
  (bucket_id='winner-images' and public.is_admin()) or
  (bucket_id in ('payment-proofs','avatars') and (storage.foldername(name))[1]=auth.uid()::text)
);
create policy cms_storage_read on storage.objects for select to authenticated using (
  bucket_id in ('winner-images','avatars') or (bucket_id='payment-proofs' and (public.is_admin() or (storage.foldername(name))[1]=auth.uid()::text))
);
create policy cms_storage_insert on storage.objects for insert to authenticated with check (
  (bucket_id='winner-images' and public.is_admin()) or
  (bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text) or
  (bucket_id='payment-proofs' and public.cms_can_register() and (storage.foldername(name))[1]=auth.uid()::text)
);
create policy cms_storage_update on storage.objects for update to authenticated using (
  (bucket_id='winner-images' and public.is_admin()) or (bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text)
) with check (
  (bucket_id='winner-images' and public.is_admin()) or (bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text)
);
create policy cms_storage_delete on storage.objects for delete to authenticated using (
  (bucket_id='winner-images' and public.is_admin()) or (bucket_id in ('payment-proofs','avatars') and (storage.foldername(name))[1]=auth.uid()::text)
);
create or replace function public.cms_dashboard() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'players',(select count(*) from auth.users),
    'tournaments',(select count(*) from public.tournaments where not deleted),
    'pending',(select count(*) from public.registrations where status='pending' and not admin_hidden),
    'approved',(select count(*) from public.registrations where status='approved'),
    'approved_fees',(select coalesce(sum(t.entry_fee),0) from public.registrations r join public.tournaments t on t.id=r.tournament_id where r.status='approved')
  );
end $$;
revoke all on function public.cms_dashboard() from public, anon, authenticated;
grant execute on function public.cms_dashboard() to authenticated;
commit;
