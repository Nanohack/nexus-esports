const webpush = require("web-push");
const { createClient } = require("@supabase/supabase-js");
const SUPABASE_URL = "https://rkklgzckvnzpzbsijxdi.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";

// Accept only HTTPS endpoints issued by common browser push providers.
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
  if (!/^Bearer [^\s]+$/i.test(req.headers.authorization || "")) return res.status(401).json({ error: "Login required" });
  const { id, kind = "status" } = req.body || {};
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      !["status","room","support","announcement"].includes(kind)) return res.status(400).json({ error: "Invalid notification" });
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: { headers: { Authorization: req.headers.authorization || "" } }
  });
  const { data: admin, error: adminError } = await (kind==="support" ? db.rpc("nexus_team_can",{p_permission:"support"}) : db.rpc("is_admin"));
  if (adminError || !admin) return res.status(403).json({ error: "Not admin" });

  let message, entry, pushDb=db;
  if (kind === "announcement") {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({error:"Phone push service unavailable."});
    const serverDb=createClient(SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
    const {data:setting,error}=await serverDb.from("settings").select("value").eq("key","site_announcement").single();
    let announcement; try { const stored=JSON.parse(setting?.value||"null"); announcement=Array.isArray(stored?.history)?stored.history.find(a=>a.id===stored.active):stored; } catch {}
    if(error||!announcement||announcement.id!==id||!announcement.title||!announcement.body) return res.status(400).json({error:"Announcement is not active."});
    const {data:key}=await serverDb.from("settings").select("value").eq("key","vapid_public").single();
    if(!key?.value||!process.env.VAPID_PRIVATE_KEY)return res.status(200).json({sent:0,failed:0,warning:"Phone push is not configured."});
    try { webpush.setVapidDetails("https://www.masoomakhan.site",key.value,process.env.VAPID_PRIVATE_KEY); }
    catch { return res.status(200).json({sent:0,failed:0,warning:"Invalid phone push configuration."}); }
    let sent=0,failed=0;
    try {
      for(let page=0;;page++){
        const {data:devices,error:deviceError}=await serverDb.from("push_subscriptions").select("endpoint,user_id,account_label,subscription").order("endpoint").order("user_id").range(page*100,page*100+99);
        if(deviceError)throw deviceError;
        if(!devices?.length)break;
        for(let i=0;i<devices.length;i+=20){
          const results=await Promise.allSettled(devices.slice(i,i+20).map(d=>{
            if(!validSubscription(d.subscription)||d.endpoint!==d.subscription.endpoint)return Promise.reject(new Error("Invalid push endpoint"));
            const accountLabel=String(d.account_label||"Nexus Player").replace(/^@/,"").slice(0,40);
            const payload=JSON.stringify({title:announcement.title+" · @"+accountLabel,body:announcement.body,url:"/",tag:"announcement-"+id+"-"+d.user_id,user_id:d.user_id,account_label:accountLabel});
            return webpush.sendNotification(d.subscription,payload,{timeout:5000,TTL:86400});
          }));
          sent+=results.filter(r=>r.status==="fulfilled").length;
          failed+=results.filter(r=>r.status==="rejected").length;
        }
        if(devices.length<100)break;
      }
    }catch {return res.status(200).json({sent,failed,warning:"Some subscriptions could not be processed."});}
    return res.status(200).json({sent,failed,warning:failed?failed+" device(s) could not receive push.":sent?null:"No enabled phone notifications."});
  } else if (kind === "support") {
    // A support-authorized admin reaches this branch; only this ticket's recipient is queried.
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({error:"Push configuration incomplete"});
    const serverDb=createClient(SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
    const {data:ticket,error}=await serverDb.from("support_tickets").select("user_id,admin_reply,replied_at").eq("id",id).single();
    if(error||!ticket?.user_id||!ticket.admin_reply||!ticket.replied_at)return res.status(400).json({error:"No admin reply found"});
    entry=ticket;pushDb=serverDb;
    message={title:"New reply from Nexus Admin",body:"Open Nexus Esports to read your support update.",url:"/"};
  } else if (kind === "room") {
    const { data: room, error } = await db.from("cms_match_rooms")
      .select("tournament_id, published_at, tournaments(name, deleted)").eq("tournament_id", id).single();
    if (error || !room || !room.tournaments || room.tournaments.deleted || !(Date.parse(room.published_at) <= Date.now()))
      return res.status(400).json({ error: "No published room for this tournament" });
    message = { title: "Room details shared", body: room.tournaments.name + " — Open Nexus Esports to see your room ID and password." };
  } else {
    const { data, error } = await db.from("registrations")
      .select("user_id, status, tournaments(name)").eq("id", id).single();
    if (error || !data || !["approved","rejected"].includes(data.status))
      return res.status(400).json({ error: "Registration not reviewed" });
    entry = data;
    message = {
      title: entry.status === "approved" ? "Registration approved" : "Registration rejected",
      body: (entry.tournaments?.name || "Tournament") + (entry.status === "approved"
        ? " — Open Nexus Esports for your entry and any published room details."
        : " — Open Nexus Esports for details.")
    };
  }
  const { data: key } = await db.from("settings").select("value").eq("key", "vapid_public").single();
  if (!key?.value || !process.env.VAPID_PRIVATE_KEY)
    return res.status(200).json({ sent: 0, warning: "Phone push is not configured. Website notifications still work." });
  try { webpush.setVapidDetails("https://www.masoomakhan.site", key.value, process.env.VAPID_PRIVATE_KEY); }
  catch { return res.status(200).json({ sent: 0, warning: "Invalid phone push configuration." }); }

  let sent = 0, failed = 0;
  async function sendToUsers(users) {
    users = users.filter(Boolean); // Archived entries have no active account.
    if (!users.length) return;
    for (let page = 0;; page++) {
      const { data: devices, error } = await pushDb.from("push_subscriptions")
        .select("endpoint,user_id,account_label,subscription").in("user_id", users).order("endpoint").order("user_id")
        .range(page * 100, page * 100 + 99);
      if (error) throw error;
      if (!devices?.length) break;
      for (let i = 0; i < devices.length; i += 20) {
        const outcomes = await Promise.allSettled(devices.slice(i,i+20).map(d => {
          if (!validSubscription(d.subscription) || d.endpoint !== d.subscription.endpoint)
            return Promise.reject(new Error("Invalid push endpoint"));
          const accountLabel=String(d.account_label||"Nexus Player").replace(/^@/,"").slice(0,40);
          const payload=JSON.stringify({...message,title:message.title+" · @"+accountLabel,tag:"nexus-"+kind+"-"+id+"-"+d.user_id,user_id:d.user_id,account_label:accountLabel});
          return webpush.sendNotification(d.subscription, payload, { timeout: 5000, TTL: 300 });
        }));
        sent += outcomes.filter(r => r.status === "fulfilled").length;
        failed += outcomes.filter(r => r.status === "rejected").length;
      }
      if (devices.length < 100) break;
    }
  }
  try {
    if (entry) await sendToUsers([entry.user_id]);
    else {
      // All approved entries, including hidden admin-history rows, not just the first admin page.
      for (let page = 0;; page++) {
        const { data: approved, error } = await db.from("registrations")
          .select("id,user_id").eq("tournament_id", id).eq("status", "approved")
          .order("id").range(page * 50, page * 50 + 49);
        if (error) throw error;
        if (!approved?.length) break;
        await sendToUsers([...new Set(approved.map(r => r.user_id))]);
        if (approved.length < 50) break;
      }
    }
  } catch {
    return res.status(200).json({ sent, warning: "Some phone notifications could not be processed. Website notifications still work." });
  }
  return res.status(200).json({ sent, warning: failed ? failed + " device(s) could not receive push." : sent ? null : "No enabled phone notifications for these players." });
};
