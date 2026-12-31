alter function public.cms_schedule_room(uuid,text,text,timestamptz) security definer;
revoke all on function public.cms_schedule_room(uuid,text,text,timestamptz) from public,anon;
grant execute on function public.cms_schedule_room(uuid,text,text,timestamptz) to authenticated;
