# Nexus Esports — Admin CMS

The existing player site at `/` keeps its design and Google sign-in. The custom CMS is at `/admin.html`. It manages tournaments, registrations/payment screenshots, results/winners, player registration blocks, website copy and images, payment details, social links and web-push settings. The dashboard estimates approved entry fees from current tournament prices; it is not an accounting ledger.

## 1. Supabase setup (required before publishing)
1. Take a database backup, export the existing policies and admin assignments, and test on a staging Supabase project if possible. The existing live database is not represented fully by the old Database.sql. Review the migration against your deployed schema (especially existing settings, group_links, push_subscriptions and is_admin). The migration replaces policies on six app tables and adds restrictive storage guards for the three app buckets. It does not delete app rows. Do not run Database.sql again on an existing database.
2. For a fresh project only, run Database.sql once, then run `supabase/migrations/20261227_cms.sql` in the Supabase SQL Editor. For an existing project run only the migration after review. This changes admin authorization to a private database-managed UUID allowlist, so you must re-add every intended administrator immediately.
3. Sign in via Google once on the player site. In Supabase > Authentication > Users, copy the administrator's own user UUID, not a random user's ID. Run the following as the database owner (replace the placeholder with that UUID). Repeat for each verified admin:
   ```sql
   insert into public.cms_admins(user_id)
   values ('YOUR_ADMIN_USER_UUID'::uuid)
   on conflict do nothing;
   ```
   To revoke admin, delete that UUID from public.cms_admins in SQL Editor. The CMS does not grant admin roles from the browser. A player registration block prevents new registrations and proof uploads; it does not disable Google sign-in or delete past entries.
4. Under Authentication > URL Configuration, retain your production site URL and add only the exact trusted preview/production origins that should accept redirects. Ensure Google provider credentials and the Supabase callback URL already configured in Google Cloud remain valid. The browser uses the project URL and public anon key in the existing files; never replace that key with a service-role key.
5. Storage: payment-proofs remains private; winner-images and avatars are public image buckets. New uploads are limited to 5 MB and JPEG/PNG/WebP. Review existing file visibility and policies. Old data is retained.

## 2. Vercel setup
- Keep the existing GitHub repository connected to the Vercel project, framework preset Other, Node.js 22.x, same root directory. No new build framework is required.
- Use this branch's preview before merging the PR to main. The existing frontend is pointed at the existing Supabase project: create a dedicated staging project and replace the public URL/anon key in preview files if testing with non-production data. Do not test mutations against production unintentionally.
- For phone notifications: generate a VAPID pair locally with `npx web-push generate-vapid-keys`. In Vercel > Project > Settings > Environment Variables, add `VAPID_PRIVATE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` as server-only sensitive variables (the latter is the Supabase project service-role/secret key). Save the matching VAPID public key under CMS > Website & settings > Phone notifications. If already configured, keep the existing VAPID pair; rotation invalidates old subscriptions. Redeploy after changing environment variables. Never put either private key in GitHub, frontend code, or chat. The service-role key is used only by `/api/notify-admin` to find subscribed administrator devices after verifying the registering player and their registration.
- After verification merge the PR to the production branch and confirm Vercel's production deployment. Open `https://YOUR_DOMAIN/admin.html` after signing in with the approved Google account.

## 3. Acceptance checklist
- Signed-out visitor at /admin.html sees a login prompt. Signed-in non-admin is denied; direct attempts to write tournaments/settings, list all registrations, read private proofs, fetch group links for other users or send /api/notify must fail. Verify against the actual database using separate ordinary and admin test accounts.
- Admin opens dashboard and can create/edit/soft-delete tournaments, approve/reject test payments, open 5-minute signed proof URLs, edit winners and results, search/block/unblock players and upload public media. Payment search filters the current 50-row page; status filters all pages. Media URLs can be copied into tournament/winner/background fields.
- Blocked player cannot submit a registration even from a direct API request. Unblock and verify normal signup, tournament registration, profile history and group links work. Confirm no other player's registration, proof or push subscription is accessible.
- Update hero text, join label, rules, help, privacy, support text, background and payment settings; reload player site and verify. Test logout, OAuth and push on production only after staging passes.
- For rollback, revert the deploy in Vercel and restore previous DB policies/admin function from backup only after reviewing compatibility; rolling back HTML alone does not undo SQL. Keep the backup secure.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [Vercel Git deployments](https://vercel.com/docs/git).

## Local checks
Run `node --check script.js` and `node --check api/notify.js`. The optional mocked browser smoke test (`tests/cms-smoke.cjs`) requires Playwright and a Chromium executable; install Playwright locally and set CHROMIUM_PATH to your browser binary, then run `node tests/cms-smoke.cjs`. This test does not connect to Supabase and cannot replace live permission validation.

## Player website visual refresh

This update changes only the player-facing presentation and navigation (`index.html`, `style.css`, `script.js`). The admin CMS, Google sign-in, existing database policies, Vercel settings and records remain unchanged. No SQL migration is required for this visual refresh. The homepage shows counts from the loaded tournaments and the signed-in user's registrations, not invented platform totals. The leaderboard shows published winner rows, not a global kills/points ranking (those detailed values remain in a player's tournament history).

**Preview and production:** Open the redesign pull request and use the Vercel preview deployment under its checks if the Git repository is connected. Use a staging Supabase project for any test writes; the branch uses the existing project's public configuration. If testing Google login on a preview origin, add only the exact trusted URL to Supabase's redirect allowlist. Check mobile and desktop navigation, sign-in/out, tournament registration, upload verification, profile edit/history, winners, CMS text/image settings and admin page. Merge only after reviewing the preview. Vercel should then deploy the production branch as configured; no new environment variables are needed.

Run `node --check script.js` and `node tests/player-ui.test.cjs` for the local UI logic checks. Browser and real Supabase tests should also be run before release.


## CMS deletion controls (incremental upgrade)
1. Back up your database and review/run only `supabase/migrations/20261227022200_cms_delete.sql` in Supabase SQL Editor. The earlier CMS migration must already be applied. The upgrade itself deletes no accounts or files and requires no new environment variables or service key.
2. Deploy the admin deletion branch after reviewing it. Open `/admin.html` as an existing verified administrator.
3. **Players (original deletion migration):** See the approved-player protection upgrade below for the current deletion rules.
4. **Media library:** Delete Image permanently removes one selected object from the public winner-images bucket using the Storage API. Images referenced by tournament cards (including hidden tournaments), winners or website settings must first be replaced or unlinked. External links and copies aren't automatically removed. Private payment proof and avatar buckets are not managed by this button.
5. Test with disposable no-history players and unused images in staging. Cancel both confirmations, verify an admin and a player with registration history cannot be deleted, verify a referenced image is protected, and verify a signed-in ordinary user cannot call either privileged operation.


## Private match rooms & player notifications (incremental upgrade)

1. Back up the database. Apply only `supabase/migrations/20261227024000_match_rooms.sql` in Supabase SQL Editor after the existing CMS migration. No previous data is modified and no wallet is added.
2. Deploy the notification branch preview, using staging data for tests. In Admin CMS > Tournaments, open a tournament, enter Room ID and Room password and choose **Publish room & notify**. Changes to room credentials create a new publication; saving identical credentials does not resend. Room credentials are stored in a separate RLS-protected table and never included in phone notification payloads or public tournament rows.
3. Admin CMS > Payments: Approve or Reject a pending registration. The current status is visible in the player bell even if phone push fails. Only approved players receive room publications and can view the credentials in Notifications or My profile. Players approved after publication also see the room. Rejected/pending users cannot select its credentials. Already-disclosed credentials cannot be recalled from a person's memory/screenshots.
4. Website notifications poll every 15 seconds while the site is open, on sign-in and on focus; seen state is per user/browser. Phone push works only on supported HTTPS browsers with enabled permissions, subscription and the existing matching VAPID key pair (see Vercel setup above). Push delivery is best effort, not guaranteed; a disabled browser, expired subscription or hosting timeout cannot prevent the website from showing saved changes. Large tournaments should use a queued delivery worker if needed. Notifications go to the website/phone, not WhatsApp or SMS.
5. Test with separate approved, rejected, pending and admin users: approval and rejection, initial room publication, changed room, unchanged save, late approval, direct non-admin RPC and unauthorized table reads, deleted tournament, and phone push enabled/disabled. Verify the phone notification contains no room password. Merge only after tests pass; no new Vercel variables if push is already configured.

Run `node --check script.js`, `node --check api/notify.js` and `node tests/notifications.test.cjs`. Mock tests do not exercise the production Supabase database or push service.


## Approved-player protection upgrade

Apply `supabase/migrations/20261227071043_cms_approved_player_protection.sql` after the CMS and deletion migrations. The upgrade itself does not delete any account, entry or file. Only verified administrators can delete other accounts; all allowlisted administrators remain protected. Apply `supabase/migrations/20261230140922_cms_active_tournament_player_protection.sql` next: players remain protected only while at least one approved registration belongs to an active tournament. Deleted tournaments, explicit ended status, and matches at least one hour past the start time are no longer protective. New accounts, players with only pending/rejected entries and players with exclusively historical approvals can be manually deleted. Their entry rows, original UUID (`archived_user_id`), payment status and proof paths remain in Payments; storage ownership is transferred to the deleting administrator without removing objects. Previously approved historical entries keep their approval and result fields; archived pending/rejected entries cannot be newly approved, but pending entries can still be rejected. Tournaments with archived approvals cannot be reopened into an active state; create a new tournament instead. The player list refreshes on tournament updates, and Search / Refresh reloads time-based availability. The user can sign up again as a new account. Older access tokens may remain valid until expiry, but existing account checks protect registrations and player storage writes; new guards protect payment-proof reads and player file deletion. No new service keys are necessary. Review in staging before deploying to another project.


## Room ID Scheduler

Apply the cms_room_scheduler migration after the private match rooms migration. In Admin CMS > Tournaments enter room credentials and choose a Pakistan-time release date, or select 5/10/15/30 minutes before the saved match time. **Save schedule** stores the future publication timestamp; **Cancel schedule** is available until release; **Publish now & notify** retains immediate publishing and best-effort phone push. Existing published rooms are unchanged. Scheduled releases use the database clock and RLS (no background job or open admin browser needed). Website notifications and profile rooms update on login, focus, and polling every 15 seconds while open. Scheduled releases do not send background phone push; credentials are never in push payloads. Changing the match date does not change an existing absolute release schedule; reschedule manually if needed.


### Website appearance and announcements

Open `/admin.html` as an authorized admin and choose **Website appearance**. Upload or paste HTTPS URLs for the site background, homepage hero, separate login background, logo, favicon and default tournament art. Preview mobile, desktop or login mode; set image positioning and darkness, then choose the primary button color. Click **Save & publish appearance**. Existing custom tournament images keep precedence. Use **Use default** beside an image to restore the original artwork. The browser applies saved settings from Supabase Realtime for signed-in users, with a 20-second foreground polling fallback, including signed-out appearance. No page reload or new deployment is needed for these setting changes.

Choose **Announcements** to publish or remove one active in-app broadcast in the existing notification bell. It does not send Web Push. The existing admin role protects writes, and visitors can read only explicit public appearance keys. Apply migration `20261228073110_cms_appearance_and_announcements.sql` on other environments before rollout. Run `node tests/appearance.test.cjs` for mocked admin and player behavior tests.

### Competition suite
- Player homepage and menu: match calendar (Pakistan time, registered-only filter and downloadable calendar event), private squads with captain-generated invite codes, profile stats including kills and points, match history and season rankings. Captains can prefill the tournament registration roster. Squad membership does not itself create a tournament registration.
- Admin: Notification Scheduler (all or selected accounts, immediate or future PKT time, phone preview, delivery report), Reports, and Admin Activity (new changes only). The existing immediate announcement button, payment verification, registration block, and private room permissions remain intact.
- Approved registered accounts receive a match reminder approximately 30 minutes before the match. Scheduled room releases and saved player results create automatic jobs; room credentials are never included in phone pushes. Phone push requires user permission and a valid subscription. Accepted push counts do not prove the phone displayed the alert. Optional soft/arcade notification sounds work inside an open website; operating-system push sounds are controlled by the device.
- Backend: apply competition-suite, realtime/reports, and notice-cron migrations. Configure `NEXUS_NOTICE_WORKER_SECRET` as a sensitive production environment variable and matching Supabase Vault entry (do not commit the value). The database minute scheduler sends authenticated requests to `/api/notice-worker` only if jobs are due, using the existing VAPID/service-role server configuration.
- Tests: `node tests/notice-worker.test.cjs`; `tests/competition-suite.sql` runs transactional database checks with rollback. No real test push is sent.

### Nexus Arena upgrade
- **Player hub:** official-result XP (50 per completed result, 100 per win, 5 per kill, 1 per point), levels every 250 XP, daily Pakistan-time visit streak, achievement badges, latest 12 official match performances, digital player ID and selectable frame.
- **Community:** opt-in authenticated player directory, teammate search, follow/unfollow, squad logo/banner uploads, accent, co-captain with invite and roster prefill, and rank based on combined current-member official points. Profiles are private by default; email, phone, game UID, and private room/payment information are not shared in the directory.
- **Tournament details:** capacity in registered entries/teams (pending and approved count), per-match rules, waitlist with admin-triggered slot alerts, result standings and top-kills highlight, and Clash Squad knockout rounds built from approved entries at match time. Waitlist alerts do not reserve a slot. Bracket results are manually published by admins; official XP continues to use existing registration results.
- **Arena controls:** filter tournaments, save rules and capacity, private waitlist alerts, CSV entry export (up to 5,000, no payment/contact data), duplicate UID scan for manual review, feedback review, completed tournament archive/restore, and registration-only maintenance. Existing notification scheduler, admin audit, reports, appearance settings and login remain in place.
- **Live UI:** existing Supabase changes refresh the player view; availability fallback checks every 20 seconds, with no manual page refresh. New static releases use the existing idle-safe update mechanism. Player low-light theme is local to that browser.
- Apply migrations `20261228140000_nexus_arena.sql` and `20261228140100_nexus_arena_refinements.sql` before deploying the new frontend. `tests/arena.sql` verifies RPC behavior against the actual database with rolled-back temporary rows. Run `node tests/arena-ui.test.cjs` for UI logic.
