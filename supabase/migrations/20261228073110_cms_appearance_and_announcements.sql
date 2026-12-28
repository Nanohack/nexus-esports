-- Public website appearance: anonymous visitors can only read appearance, never payment settings.
grant select on public.settings to anon;
create policy cms_appearance_read on public.settings
  for select to anon, authenticated
  using (key in (
    'background','hero_image','login_background','logo_image','favicon_image',
    'tournament_image','background_position','background_dim','hero_position',
    'hero_dim','accent_color'
  ));
create policy cms_announcement_read on public.settings
  for select to authenticated
  using (key = 'site_announcement');
-- Existing cms_admin_all remains the only mutation policy for settings.
