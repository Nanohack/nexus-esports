# Nexus Esports — native mobile app (milestone 0.1)

This is an independent Expo / React Native app for Android and iOS, not a WebView of the existing site. The mobile app preserves existing website accounts. The live free-entry RPC, per-account notification queue and credential-gated scheduler have now been installed. It uses the same public Supabase project URL and legacy anon key already exposed in the site; do not use a service-role key in the application.

## Run and build
1. Install Node.js compatible with Expo SDK 58, then `cd mobile && npm ci`.
2. Copy `.env.example` to `.env`. Use a staging Supabase project for write tests rather than production. The app's default connection is the existing Nexus public configuration.
3. Run `npm test` (logic tests) and `npm run check` (Android AND iOS JavaScript/Metro export). The export isn't an installable APK or IPA.
4. `npx expo prebuild --no-install` generates native project scaffolds. Use a real development build, not Expo Go, for Google/Apple auth and native push.
5. Create/link the owner's EAS project with `eas init`, then configure project ID, Android FCM credentials, and iOS APNs credentials. The package/bundle ID intentionally matches the existing Android package identity, `site.masoomakhan.nexusesports`. Verify ownership and retain the original Android signing certificate if updating the existing sideloaded app. If using a different signing key or application ID, plan migration and inform users.
6. Android internal APK: `eas build --platform android --profile preview`; Android Play Store AAB: `eas build --platform android --profile production`; iOS TestFlight/App Store: `eas build --platform ios --profile production`. Don't enter developer-account credentials into chat. Store fees and account enrollment are owner actions. Do not submit until acceptance and policy review are complete.

## Functionality implemented at source level
- Native splash/icon, dark responsive layouts, home, tournaments, search, Inbox, profile and native navigation.
- Existing Supabase email/password login/signup; Google OAuth through an external browser/custom scheme; Apple native sign-in on supported iOS devices. OS encrypted storage for the active Supabase session and masked saved-account summaries. Switching asks for verification rather than storing passwords or independent raw refresh tokens.
- Case-insensitive player/team search via the existing Nexus Arena RPC, follower sorting, follow/unfollow and profile visibility/edit.
- Squad creation/join/manage, match history, room detail access through existing RLS, check-in, leaderboard and existing AI/support backend.
- Foreground realtime subscriptions and periodic/app-resume refresh; failures are visible.
- Account-specific inbox and native device push permission/token code.

## Remaining before an actual store release
- Supabase exact redirects `nexusesports://auth` and `nexusesports-preview://auth` are now allowlisted. Confirm Google provider behavior and configure Apple provider / bundle ID. Test sign-up verification, login, token rotation, OAuth cancellation and account switching on physical devices. Test revoked accounts, app deletion/reinstall and permission denial.
- Free registration: live migrations `supabase/migrations/20261229163621_nexus_native_free_registration_and_push_queue.sql` and `20261229164047_nexus_native_push_scheduler.sql` are installed. The existing paid path is unchanged; the new free path is validated in the database, and the admin website handles entries without payment proof. Rollback-only `backend/native-backend-smoke.sql` verified free admission, paid admission compatibility, duplicate roster UID rejection, approval/rejection notices, team and follower routing, cross-account RLS, and rollback of fixtures. No actual eligible event currently exists.
- Native push: the queue, per-minute scheduler and `supabase/functions/nexus-native-push-worker/index.ts` are active. The scheduler does not invoke the worker until the owner adds `nexus_expo_access_token` in Supabase Vault and device jobs exist. The worker uses a single-use 90-second capability, confirms eligibility and account/device association, checks receipts, and does not resend ambiguous sends automatically. Expo EAS project / FCM / APNs credentials, enhanced push security, token registration on a real device and live delivery remain pending. Never send or commit credentials in chat or app source.
- Isolated Android preview: `EXPO_PUBLIC_LOCAL_PREVIEW=1 npx expo prebuild --platform android --clean --no-install` sets the application ID to `site.masoomakhan.nexusesports.preview`, app name to Nexus Esports Preview and a separate OAuth scheme. The preview uses email/password and a test signature, and does not replace the old signed launcher. Google sign-in is enabled in preview with PKCE and the exact Supabase redirect `nexusesports-preview://auth` now allowlisted alongside `nexusesports://auth`. Real Android OAuth callback testing is pending; native push still requires the real build credentials. The workflow `.github/workflows/native-preview.yml` builds a self-contained APK and verifies its ID/signature if GitHub Actions is supported/enabled. Do not submit a test-signed APK to the stores.
- For public stores the initial app intentionally limits tournaments/registrations/results to **zero entry fee AND zero cash prize**. Unmoderated announcements are excluded; server-side moderation/category policy for announcements and AI support, eligibility/region rules and paid tournaments still require review. Never use the app to direct users to external fee collection. The existing web admin dashboard stays separate; native admin features are later work.
- Add complete in-app privacy policy/terms, verified self-service account deletion or approved processing workflow, reporting/blocking/moderation, profile photo upload, account recovery, pagination, accessibility and platform review. The current privacy screen sends an account deletion request; it does not delete an account automatically. Verify support ticket categories and language behavior.
- Test release binaries on Android and iOS. Review current Play Console target SDK and closed-testing rules, Apple review guidelines, age/content rating, privacy labels/data safety, signing, store screenshots, descriptions and support URLs. No store submission has occurred.

## Reference docs
- https://docs.expo.dev/build/setup/
- https://docs.expo.dev/push-notifications/push-notifications-setup/
- https://supabase.com/docs/guides/auth/native-mobile-deep-linking
- https://supabase.com/docs/guides/auth/quickstarts/react-native
