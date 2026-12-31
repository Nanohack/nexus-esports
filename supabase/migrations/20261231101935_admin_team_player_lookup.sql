CREATE OR REPLACE FUNCTION public.cms_players(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(user_id uuid, email text, name text, created_at timestamp with time zone, blocked boolean, registrations bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
          begin
            if not public.nexus_team_can('players') and not (public.nexus_team_can('payments') and exists(select 1 from public.registrations rr where rr.user_id::text=p_search)) then raise exception 'Admin required' using errcode = '42501'; end if;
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