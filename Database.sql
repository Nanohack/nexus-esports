create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  mode text not null check (
    mode in ('Solo','Duo','Squad','Clash Squad')
  ),
  entry_fee numeric not null check (entry_fee >= 0),
  prize numeric not null check (prize >= 0),
  match_date timestamptz not null,
  status text default 'upcoming' check (
    status in ('upcoming','live','ended')
  )
);

create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  tournament_id uuid not null references public.tournaments(id),
  players jsonb not null,
  payment_method text not null,
  payment_path text not null,
  status text default 'pending' check (
    status in ('pending','approved','rejected')
  ),
  created_at timestamptz default now(),
  unique(user_id, tournament_id)
);

create table public.winners (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid references public.tournaments(id),
  team_name text not null,
  position integer not null,
  prize numeric default 0
);

alter table public.tournaments enable row level security;
alter table public.registrations enable row level security;
alter table public.winners enable row level security;

create policy "Public tournaments"
on public.tournaments for select
using (true);

create policy "Public winners"
on public.winners for select
using (true);

create policy "Own registrations"
on public.registrations for select
to authenticated
using (auth.uid() = user_id);

create policy "Create own registration"
on public.registrations for insert
to authenticated
with check (
  auth.uid() = user_id
  and status = 'pending'
);

insert into storage.buckets (id, name, public)
values ('payment-proofs', 'payment-proofs', false);

create policy "Upload own payment"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "View own payment"
on storage.objects for select
to authenticated
using (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Delete own payment"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] = auth.uid()::text
);
