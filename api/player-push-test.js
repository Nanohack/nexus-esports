const webpush=require("web-push");
const {createClient}=require("@supabase/supabase-js");
const DB="https://rkklgzckvnzpzbsijxdi.supabase.co";
function valid(row){
  try {const s=row.subscription,u=new URL(s.endpoint);
    return row.endpoint===s.endpoint&&u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&
      (["fcm.googleapis.com","updates.push.services.mozilla.com","push.services.mozilla.com","web.push.apple.com"].includes(u.hostname)||u.hostname.endsWith(".notify.windows.com")||u.hostname.endsWith(".push.apple.com"))&&typeof s.keys?.p256dh==="string"&&typeof s.keys?.auth==="string";
  }catch{return false;}
}
module.exports=async(req,res)=>{
  if(req.method!=="POST")return res.status(405).json({error:"POST only"});
  const token=req.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token)return res.status(401).json({error:"Sign in first."});
  if(!process.env.SUPABASE_SERVICE_ROLE_KEY||!process.env.VAPID_PRIVATE_KEY)return res.status(503).json({error:"Phone push not configured."});
  const endpoint=req.body?.endpoint;
  if(typeof endpoint!=="string"||endpoint.length>2048)return res.status(400).json({error:"Invalid device."});
  const db=createClient(DB,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  try{
    const {data:{user},error:a}=await db.auth.getUser(token);
    if(a||!user)return res.status(401).json({error:"Sign in again."});
    const {data:row,error}=await db.from("push_subscriptions").select("endpoint,subscription,account_label").eq("user_id",user.id).eq("endpoint",endpoint).maybeSingle();
    if(error||!row||!valid(row))return res.status(404).json({error:"Device not registered. Tap Enable / repair."});
    // Atomic per-user throttle to avoid repeated test pushes.
    const {data:allowed,error:rateError}=await db.rpc("nexus_claim_push_test",{p_user:user.id});
    if(rateError||!allowed)return res.status(429).json({error:"Please wait one minute before sending another test."});
    const {data:key}=await db.from("settings").select("value").eq("key","vapid_public").single();
    if(!key?.value)return res.status(503).json({error:"Phone push not configured."});
    webpush.setVapidDetails("https://www.masoomakhan.site",key.value,process.env.VAPID_PRIVATE_KEY);
    const accountLabel=String(row.account_label||"Nexus Player").replace(/^@/,"").slice(0,40);
    await webpush.sendNotification(row.subscription,JSON.stringify({title:"Nexus Esports · @"+accountLabel,body:"Test notification — your phone alerts are working!",url:"/?page=notifications",tag:"nexus-push-test-"+user.id,user_id:user.id,account_label:accountLabel}),{TTL:300,timeout:5000});
    return res.status(200).json({accepted:true});
  }catch(e){
    const code=e?.statusCode;
    if([404,410].includes(code)){
      // A 404/410 means the browser endpoint is dead for every account sharing this device.
      await db.from("push_subscriptions").delete().eq("endpoint",endpoint);
      return res.status(409).json({error:"Device subscription expired. Tap Enable / repair, then try again."});
    }
    if([401,403].includes(code))return res.status(503).json({error:"Push provider rejected the credential. Repair your device subscription or contact admin."});
    return res.status(503).json({error:"Push provider did not accept this test. Try again later."});
  }
};
