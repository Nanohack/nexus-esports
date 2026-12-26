const webpush = require("web-push");
const { createClient } = require("@supabase/supabase-js");
const SUPABASE_URL = "https://rkklgzckvnzpzbsijxdi.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: { headers: { Authorization: req.headers.authorization || "" } }
  });
  // Sirf admin bhej sakta hai
  const { data: admin } = await db.rpc("is_admin");
  if (!admin) return res.status(403).json({ error: "Not admin" });

  const { data: entry } = await db.from("registrations")
    .select("user_id, status, tournaments(name)").eq("id", req.body.id).single();
  const { data: key } = await db.from("settings").select("value").eq("key", "vapid_public").single();
  if (!entry || !key || !process.env.VAPID_PRIVATE_KEY) {
    return res.status(400).json({ error: "Push setup incomplete" });
  }
  webpush.setVapidDetails("https://www.masoomakhan.site", key.value, process.env.VAPID_PRIVATE_KEY);

  const { data: devices } = await db.from("push_subscriptions")
    .select("subscription").eq("user_id", entry.user_id);
  const message = JSON.stringify({
    title: entry.status === "approved" ? "✅ Approved" : "❌ Rejected",
    body: entry.tournaments.name +
      (entry.status === "approved" ? " - Website kholein aur group join karein." : "")
  });
  const results = await Promise.allSettled(
    (devices || []).map(d => webpush.sendNotification(d.subscription, message)));
  res.status(200).json({ sent: results.filter(r => r.status === "fulfilled").length });
};
