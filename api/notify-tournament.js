const crypto = require("crypto");
const webpush = require("web-push");
const { createClient } = require("@supabase/supabase-js");

const SUPABASE_URL = "https://rkklgzckvnzpzbsijxdi.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";
const EVENTS = new Set(["new", "new_free", "upcoming", "live", "ended"]);

function safeSecretMatch(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function validSubscription(subscription) {
  try {
    const url = new URL(subscription.endpoint);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname) ||
       url.hostname.endsWith(".notify.windows.com") || url.hostname.endsWith(".push.apple.com")) &&
      typeof subscription.keys?.p256dh === "string" && typeof subscription.keys?.auth === "string";
  } catch {
    return false;
  }
}

function notificationFor(event, tournament) {
  const date = new Date(tournament.match_date);
  const when = Number.isNaN(date.getTime())
    ? "Date to be announced"
    : date.toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" });
  const fee = Number(tournament.entry_fee) === 0 ? "Free entry" : "Entry fee Rs. " + Number(tournament.entry_fee).toLocaleString("en-PK");
  const messages = {
    new: ["New Tournament on Nexus Esports", tournament.name + " is open for registration. Match: " + when + ". " + fee + "."],
    new_free: ["New Free Tournament!", tournament.name + " has free entry. Register now! Match: " + when + "."],
    upcoming: ["Tournament Coming Up", tournament.name + " starts soon. Match: " + when + "."],
    live: ["Tournament is LIVE!", tournament.name + " has started. Open Nexus Esports for details."],
    ended: ["Tournament Ended", tournament.name + " has ended. Check Nexus Esports for results."]
  };
  const [title, body] = messages[event];
  return { title, body, url: "/" };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!safeSecretMatch(req.headers["x-tournament-push-secret"], process.env.TOURNAMENT_PUSH_SECRET)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return res.status(503).json({ error: "Server push configuration is incomplete" });
  }

  const { tournament_id: id, event } = req.body || {};
  if (typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      !EVENTS.has(event)) {
    return res.status(400).json({ error: "Invalid tournament event" });
  }

  const db = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  const [{ data: tournament, error: tournamentError }, { data: setting, error: settingError }] = await Promise.all([
    db.from("tournaments").select("id,name,entry_fee,match_date,deleted").eq("id", id).single(),
    db.from("settings").select("value").eq("key", "vapid_public").single()
  ]);
  if (tournamentError || !tournament || tournament.deleted) {
    return res.status(404).json({ error: "Tournament not found" });
  }
  if (settingError || !setting?.value) {
    return res.status(503).json({ error: "VAPID public key is not configured" });
  }

  try {
    webpush.setVapidDetails("https://masoomakhan.site", setting.value, process.env.VAPID_PRIVATE_KEY);
  } catch {
    return res.status(503).json({ error: "Invalid VAPID configuration" });
  }

  const payload = JSON.stringify(notificationFor(event, tournament));
  let sent = 0;
  let failed = 0;
  const expired = [];

  try {
    for (let page = 0; ; page++) {
      const { data: devices, error } = await db.from("push_subscriptions")
        .select("endpoint,subscription")
        .order("endpoint")
        .range(page * 100, page * 100 + 99);
      if (error) throw error;
      if (!devices?.length) break;

      for (let i = 0; i < devices.length; i += 20) {
        const outcomes = await Promise.allSettled(devices.slice(i, i + 20).map(async device => {
          if (!validSubscription(device.subscription) || device.endpoint !== device.subscription.endpoint) {
            throw new Error("Invalid push subscription");
          }
          try {
            await webpush.sendNotification(device.subscription, payload, { timeout: 5000, TTL: 300 });
            sent++;
          } catch (error) {
            if (error.statusCode === 404 || error.statusCode === 410) expired.push(device.endpoint);
            throw error;
          }
        }));
        failed += outcomes.filter(result => result.status === "rejected").length;
      }
      if (devices.length < 100) break;
    }
    if (expired.length) await db.from("push_subscriptions").delete().in("endpoint", expired);
  } catch {
    return res.status(500).json({ sent, failed, error: "Could not process all player subscriptions" });
  }

  return res.status(200).json({ sent, failed, event });
};
