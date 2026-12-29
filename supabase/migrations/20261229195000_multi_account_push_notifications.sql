alter table public.push_subscriptions
  add column if not exists account_label text not null default 'Nexus Player';

update public.push_subscriptions ps
set account_label = coalesce(
  nullif(btrim(p.username), ''),
  nullif(btrim(p.alias), ''),
  nullif(split_part(u.email, '@', 1), ''),
  'Nexus Player'
)
from auth.users u
left join nexus_private.arena_profiles p on p.user_id = u.id
where ps.user_id = u.id;

alter table public.push_subscriptions
  drop constraint if exists push_subscriptions_pkey;
alter table public.push_subscriptions
  add constraint push_subscriptions_pkey primary key (endpoint, user_id);

create index if not exists push_subscriptions_user_endpoint_idx
  on public.push_subscriptions (user_id, endpoint);

create or replace function nexus_private.sync_push_account_label()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
begin
  v_label := coalesce(nullif(btrim(new.username), ''), nullif(btrim(new.alias), ''), 'Nexus Player');
  update public.push_subscriptions
     set account_label = v_label
   where user_id = new.user_id;
  return new;
end
$$;

revoke all on function nexus_private.sync_push_account_label() from public, anon, authenticated;

drop trigger if exists arena_sync_push_account_label on nexus_private.arena_profiles;
create trigger arena_sync_push_account_label
after update of username, alias on nexus_private.arena_profiles
for each row
execute function nexus_private.sync_push_account_label();
