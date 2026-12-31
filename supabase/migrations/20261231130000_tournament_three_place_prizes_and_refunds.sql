alter table public.tournaments
  add column if not exists prize_structure jsonb not null
  default '{"first":1500,"second":500,"third_type":"entry_fee_refund","third_amount":0}'::jsonb;

alter table public.registrations
  add column if not exists refund_status text not null default 'not_applicable'
  check (refund_status in ('not_applicable','pending','paid'));

comment on column public.tournaments.prize_structure is
  'Editable tournament prize configuration. third_type may be entry_fee_refund or cash.';
comment on column public.registrations.refund_status is
  'Manual external entry-fee refund tracking; pending means admin must send the refund.';
