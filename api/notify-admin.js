const webpush = require("web-push");
const { createClient } = require("@supabase/supabase-js");
const SUPABASE_URL = "https://rkklgzckvnzpzbsijxdi.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";

function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      (["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com"].includes(u.hostname) ||
       u.hostname.endsWith(".notify.windows.com") || u.hostname.endsWith(".push.apple.com")) &&
      typeof s.keys?.p256dh === "string" && typeof s.keys?.auth === "string";
  } catch { return false; }
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const authorization = req.headers.authorization || "";
  if (!/^Bearer [^\s]+$/i.test(authorization)) return res.status(401).json({ error: "Login required" });
  const { id, kind = "registration" } = req.body || {};
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || !["registration","support","test"].includes(kind))
    return res.status(400).json({ error: "Invalid notification request" });
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.VAPID_PRIVATE_KEY)
    return res.status(503).json({ error: "Server push configuration is incomplete" });

  const token = authorization.replace(/^Bearer\s+/i, "");
  const userDb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authorization } } });
  const { data: authData, error: authError } = await userDb.auth.getUser(token);
  if (authError || !authData?.user) return res.status(401).json({ error: "Invalid session" });
  let notificationTitle, notificationBody;
  if(kind==="test"){
    const {data:isAdmin,error:adminCheckError}=await userDb.rpc("is_admin");
    if(adminCheckError||!isAdmin)return res.status(403).json({error:"Admin access required"});
    notificationTitle="Nexus test notification";
    notificationBody="Push notifications are working on this device.";
  }else if(kind==="support"){
    const {data:ticket,error:ticketError}=await userDb.from("support_tickets").select("id,user_id,status").eq("id",id).single();
    if(ticketError||!ticket||ticket.user_id!==authData.user.id||ticket.status==="resolved")return res.status(404).json({error:"Support request not found"});
    notificationTitle="New support chat request";notificationBody="A player wants to speak with Nexus Admin. Tap to review.";
  }else{
    const {data:registration,error:registrationError}=await userDb.from("registrations").select("id,user_id,status,team_name,players,tournaments(name)").eq("id",id).single();
    if(registrationError||!registration||registration.user_id!==authData.user.id||registration.status!=="pending")return res.status(404).json({error:"Registration not found"});
    const tournamentName=registration.tournaments?.name||"Tournament",playerName=registration.team_name||registration.players?.[0]?.name||"A player";
    notificationTitle="New tournament registration";notificationBody=playerName+" registered for "+tournamentName+". Tap to review.";
  }

  const adminDb = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const [{ data: admins, error: adminsError }, { data: setting, error: settingError }] = await Promise.all([
    adminDb.from("cms_admins").select("user_id"),
    adminDb.from("settings").select("value").eq("key", "vapid_public").single()
  ]);
  if (adminsError || settingError || !setting?.value) return res.status(503).json({ error: "Push settings unavailable" });
  try { webpush.setVapidDetails("https://www.masoomakhan.site", setting.value, process.env.VAPID_PRIVATE_KEY); }
  catch { return res.status(503).json({ error: "Invalid VAPID configuration" }); }

  const adminIds = (admins || []).map(a => a.user_id);
  if (!adminIds.length) return res.status(200).json({ sent: 0, warning: "No admin account configured" });
  const { data: devices, error: devicesError } = await adminDb.from("push_subscriptions")
    .select("endpoint,user_id,account_label,subscription").in("user_id", adminIds);
  if (devicesError) return res.status(503).json({ error: "Admin subscriptions unavailable" });

  let sent = 0, failed = 0;
  const expired = [];
  for (let i = 0; i < (devices || []).length; i += 20) {
    const batch = await Promise.allSettled(devices.slice(i, i + 20).map(async device => {
      if (!validSubscription(device.subscription) || device.endpoint !== device.subscription.endpoint)
        throw new Error("Invalid push subscription");
      const accountLabel=String(device.account_label||"Nexus Admin").replace(/^@/,"").slice(0,40);
      const payload=JSON.stringify({title:notificationTitle+" · @"+accountLabel,body:notificationBody,url:"/admin.html",tag:"nexus-admin-"+kind+"-"+id+"-"+device.user_id,user_id:device.user_id,account_label:accountLabel});
      try {
        await webpush.sendNotification(device.subscription, payload, { timeout: 5000, TTL: 300 });
        sent++;
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) expired.push(device.endpoint);
        throw error;
      }
    }));
    failed += batch.filter(r => r.status === "rejected").length;
  }
  if (expired.length) await adminDb.from("push_subscriptions").delete().in("endpoint", expired);
  return res.status(200).json({ sent, failed, warning: sent ? null : "No admin phone is subscribed or push delivery failed." });
};
