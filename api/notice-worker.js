const { timingSafeEqual } = require("node:crypto");
const webpush = require("web-push");
const { createClient } = require("@supabase/supabase-js");
const URL_DB = "https://rkklgzckvnzpzbsijxdi.supabase.co";
function authorized(value, secret) {
  if (!secret || typeof value !== "string") return false;
  const supplied = Buffer.from(value), expected = Buffer.from("Bearer " + secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
function validSubscription(d) {
  try {
    const s=d.subscription, u=new URL(s.endpoint);
    return d.endpoint===s.endpoint && u.protocol==="https:" && !u.username && !u.password && !u.port &&
      (["fcm.googleapis.com","updates.push.services.mozilla.com","push.services.mozilla.com","web.push.apple.com"].includes(u.hostname) ||
      u.hostname.endsWith(".notify.windows.com") || u.hostname.endsWith(".push.apple.com")) &&
      typeof s.keys?.p256dh==="string" && typeof s.keys?.auth==="string";
  } catch { return false; }
}
async function get(query) { const {data,error}=await query;if(error)throw Error(error.message);return data; }
async function pages(factory) {
  const all=[];for(let from=0;;from+=100){const rows=await get(factory().range(from,from+99));all.push(...(rows||[]));if(!rows||rows.length<100)return all;}
}
async function processJob(db, job, pushReady) {
  const {kind}=job;
  let title=job.title,body=job.body,users=job.target_user?[job.target_user]:null;
  const social=["follow","squad_join","squad_leave"].includes(kind);
  if(social){
    if(!job.target_user)return {state:"cancelled",last_error:"Social notice requires a recipient"};
    // Follow notices are delayed briefly. Re-check the live relationship at
    // delivery time so a quick follow/unfollow never reaches the inbox or phone.
    if(kind==="follow"){
      const eligible=await get(db.rpc("nexus_follow_job_eligible",{p_job:job.id}));
      if(!eligible)return {state:"cancelled",last_error:"Follow was removed before notification delivery"};
    }
  }
  else if(kind==="site_announcement"){
    const setting=await get(db.from("settings").select("value").eq("key","site_announcement").maybeSingle());
    let doc;try{doc=JSON.parse(setting?.value||"null");}catch{}
    const item=Array.isArray(doc?.history)?doc.history.find(a=>a.id===job.ref_id):doc;
    if(item?.id!==job.ref_id)return {state:"cancelled",last_error:"Announcement removed"};
  }else if(kind!=="announcement"){
    const t=await get(db.from("tournaments").select("id,name,match_date,deleted,status").eq("id",job.tournament_id).maybeSingle());
    if(!t||t.deleted)return {state:"cancelled",last_error:"Tournament removed"};
    if(kind==="tournament"){
      if(t.status!=="upcoming"||Date.parse(t.match_date)<=Date.now())return {state:"cancelled",last_error:"Tournament no longer upcoming"};
      body=t.name+" — Registration is open. Check the tournament details.";
    }
    if(kind==="registration"){
      const row=await get(db.from("registrations").select("user_id,status").eq("id",job.ref_id).maybeSingle());
      const expected=title==="Registration approved"?"approved":"rejected";
      if(!job.target_user||row?.user_id!==job.target_user||row.status!==expected)return {state:"cancelled",last_error:"Registration review changed"};
    }
    if(kind==="reminder"){
      const start=Date.parse(t.match_date);
      if(start!==Date.parse(job.event_time)||start<=Date.now()||start>Date.now()+30*60000)return {state:"cancelled",last_error:"Match time changed or match started"};
      const mins=Math.max(1,Math.ceil((start-Date.now())/60000));
      title="Tournament starts in "+mins+" minutes";
    }
    if(kind==="room"){
      const room=await get(db.from("cms_match_rooms").select("published_at").eq("tournament_id",t.id).maybeSingle());
      if(!room||Date.parse(room.published_at)!==Date.parse(job.event_time)||Date.parse(room.published_at)>Date.now()||Date.now()-Date.parse(room.published_at)>3600000)
        return {state:"cancelled",last_error:"Room changed, cancelled, or expired"};
      body=t.name+" — Open Nexus Esports for your private room details.";
    }
    if(kind==="result"){
      const row=await get(db.from("registrations").select("user_id,status,position,kills,points").eq("id",job.ref_id).maybeSingle());
      if(!row||row.status!=="approved"||row.user_id!==job.target_user||[row.position,row.kills,row.points].every(v=>v===null))
        return {state:"cancelled",last_error:"Result no longer available"};
      body=t.name+" — Your results are ready. Open your profile to view position, kills and points.";
    }else if(kind!=="tournament"&&kind!=="registration"){
      const rows=await pages(()=>db.from("registrations").select("id,user_id").eq("tournament_id",t.id).eq("status","approved").order("id"));
      users=[...new Set(rows.map(r=>r.user_id).filter(Boolean))];
    }
  }
  if(users && !users.length)return {state:"sent",sent:0,failed:0,last_error:"No eligible players"};
  const notices=(users||[null]).map(user_id=>({job_id:job.id,user_id,kind,title,body,...((job.ref_id||kind==="room"&&job.tournament_id)?{action_ref:job.ref_id||job.tournament_id}:{})}));
  for(let i=0;i<notices.length;i+=100)await get(db.from("nexus_notices").upsert(notices.slice(i,i+100),{onConflict:"job_id,user_id",ignoreDuplicates:true}));
  if(!pushReady)return {state:"sent",sent:0,failed:0,last_error:"Phone push not configured; website notice available"};
  let devices=[];
  if(users){for(let i=0;i<users.length;i+=100)devices.push(...await pages(()=>db.from("push_subscriptions").select("endpoint,user_id,account_label,subscription").in("user_id",users.slice(i,i+100)).order("endpoint").order("user_id")));}
  else devices=await pages(()=>db.from("push_subscriptions").select("endpoint,user_id,account_label,subscription").order("endpoint").order("user_id"));
  const unique=[...new Map(devices.map(d=>[d.user_id+":"+d.endpoint,d])).values()];
  const notificationUrl=social?"/?page=notifications":["room","result","registration","reminder"].includes(kind)?"/?page=profile":kind==="tournament"?"/?page=registration":"/?page=notifications";
  let sent=0,failed=0,expired=0,credential=0,temporary=0;
  for(let i=0;i<unique.length;i+=20){
    const results=await Promise.allSettled(unique.slice(i,i+20).map(async d=>{
      if(!validSubscription(d))throw Error("Invalid push subscription");
      const accountLabel=String(d.account_label||"Nexus Player").replace(/^@/,"").slice(0,40);
      const payload=JSON.stringify({title:title+" · @"+accountLabel,body,url:notificationUrl,tag:"nexus-"+job.id+"-"+d.user_id,user_id:d.user_id,account_label:accountLabel});
      try{return await webpush.sendNotification(d.subscription,payload,{timeout:5000,TTL:kind==="reminder"?600:86400});}
      catch(error){
        if([401,403].includes(error?.statusCode))credential++;
        if(!error?.statusCode||error.statusCode===429||error.statusCode>=500)temporary++;
        if([404,410].includes(error?.statusCode)){
          // Delete only the exact expired subscription; keep newly registered replacements.
          const {error:removeError}=await db.from("push_subscriptions").delete().eq("endpoint",d.endpoint).eq("subscription",JSON.stringify(d.subscription));
          if(!removeError)expired++;
        }
        throw error;
      }
    }));
    sent+=results.filter(r=>r.status==="fulfilled").length;failed+=results.filter(r=>r.status==="rejected").length;
  }
  const reason=failed?failed+" device(s) rejected push"+(expired?"; "+expired+" expired subscriptions removed.":"")+(credential?"; "+credential+" credential rejection(s); repair alerts on device.":""):unique.length?null:"No subscribed devices";
  if(sent===0&&failed>0&&temporary===failed&&job.attempts<4)return {state:"pending",due_at:new Date(Date.now()+60000).toISOString(),sent,failed,last_error:reason};
  return {state:sent===0&&failed>0?"failed":"sent",sent,failed,last_error:reason};
}
module.exports=async(req,res)=>{
  if(req.method!=="POST")return res.status(405).json({error:"POST only"});
  if(!authorized(req.headers.authorization,process.env.NEXUS_NOTICE_WORKER_SECRET))return res.status(401).json({error:"Unauthorized"});
  if(!process.env.SUPABASE_SERVICE_ROLE_KEY)return res.status(503).json({error:"Worker not configured"});
  // Non-mutating check confirms the scheduler credential without contacting players.
  if(req.body?.health===true)return res.status(200).json({ok:true});
  const db=createClient(URL_DB,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
  try {
    let pushReady=false;
    const key=await get(db.from("settings").select("value").eq("key","vapid_public").maybeSingle());
    if(key?.value&&process.env.VAPID_PRIVATE_KEY){try{webpush.setVapidDetails("https://www.masoomakhan.site",key.value,process.env.VAPID_PRIVATE_KEY);pushReady=true;}catch{}}
    const jobs=await get(db.rpc("nexus_claim_notice_jobs"));
    for(const job of jobs||[]){
      let result;
      try {result=await processJob(db,job,pushReady);}
      catch(e){result={state:job.attempts>=4?"failed":"pending",due_at:new Date(Date.now()+60000).toISOString(),last_error:"Worker could not process this job"};console.error("Nexus notice job failed",job.id,e.message);}
      await get(db.from("nexus_notice_jobs").update(result).eq("id",job.id).eq("state","processing").eq("claimed_at",job.claimed_at));
    }
    return res.status(200).json({processed:jobs?.length||0});
  }catch(e){console.error("Nexus notice worker failed",e.message);return res.status(503).json({error:"Worker unavailable"});}
};

