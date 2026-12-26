# Tournament event push notifications

This feature sends browser push notifications to every player who has enabled **Enable phone notifications**.

## Events
- A newly published paid tournament: **New Tournament**
- A newly published free tournament: **New Free Tournament**
- 30 minutes before match time: **Tournament Coming Up**
- At the match start time: **Tournament is LIVE**
- One hour after the match start time: **Tournament Ended**

The status timing matches the website's current rule: upcoming before `match_date`, live from `match_date` until one hour later, then ended. The scheduler checks once per minute. Notifications are sent once per status transition; existing tournaments are seeded without replaying old announcements.

## One-time setup

1. In Vercel, add an environment variable named `TOURNAMENT_PUSH_SECRET` with a random secret of at least 32 characters. Keep it private.
2. In the Supabase SQL Editor, store the **same** value in Vault:
   ```sql
   select vault.create_secret('PASTE_THE_SAME_SECRET_HERE', 'tournament_push_secret', 'Authenticates scheduled Nexus Esports tournament push notifications');
   ```
3. Apply `supabase/migrations/20261227000000_tournament_push_notifications.sql` to the Nexus Esports Supabase project.
4. Confirm Vercel has the existing `SUPABASE_SERVICE_ROLE_KEY` and `VAPID_PRIVATE_KEY` variables, and that the public VAPID key is saved in Admin → Settings → Phone notifications.
5. Redeploy the Vercel project after adding the environment variable.

No SMS is sent. Players must enable browser notifications on their device. The site must be served over HTTPS.

## Safety
The API route accepts only the shared secret header, validates tournament IDs and event names, ignores deleted tournaments, and sends no private room/password/payment information in notification payloads.
