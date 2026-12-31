-- Permit read-only access to five presentation settings; the existing admin-only write policy is unchanged.
create policy cms_game_artwork_read on public.settings
  for select to anon, authenticated
  using (key in ('solo_icon','duo_icon','squad_icon','clash_icon','next_battle_image'));
