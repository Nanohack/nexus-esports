-- Direct access to private squad tables is intentionally denied; use the checked RPC.
create policy nexus_squads_no_direct_access on nexus_private.squads for all to authenticated using(false) with check(false);
create policy nexus_members_no_direct_access on nexus_private.squad_members for all to authenticated using(false) with check(false);
alter policy nexus_notice_owner on public.nexus_notices
using ((select auth.uid()) is not null and (user_id is null or user_id=(select auth.uid())));
alter publication supabase_realtime add table public.nexus_notices;
-- Admin-only aggregate avoids exposing the private support/blocked-account tables.
create function nexus_private.report_private_counts() returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Admin required' using errcode='42501';end if;
  return jsonb_build_object(
    'open',(select count(*) from public.support_tickets where status='open'),
    'in_progress',(select count(*) from public.support_tickets where status='in_progress'),
    'resolved',(select count(*) from public.support_tickets where status='resolved'),
    'blocked',(select count(*) from public.cms_player_blocks),
    'squads',(select count(*) from nexus_private.squads)
  );
end $$;
revoke all on function nexus_private.report_private_counts() from public,anon;
grant execute on function nexus_private.report_private_counts() to authenticated;
create function public.nexus_report_private_counts() returns jsonb language sql security invoker set search_path='' as $$select nexus_private.report_private_counts()$$;
revoke all on function public.nexus_report_private_counts() from public,anon;
grant execute on function public.nexus_report_private_counts() to authenticated;
