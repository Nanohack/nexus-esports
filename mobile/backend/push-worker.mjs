// Staging only: run periodically using a protected server environment.
// Never place the service role or Expo access token in the mobile app.
import {createClient} from '@supabase/supabase-js';
const {SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,EXPO_ACCESS_TOKEN}=process.env;
if(!SUPABASE_URL||!SUPABASE_SERVICE_ROLE_KEY||!EXPO_ACCESS_TOKEN)throw Error('Server configuration required');
const db=createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const unwrap=r=>{if(r.error)throw r.error;return r.data;};
const jobs=unwrap(await db.from('nexus_native_push_outbox').select('*').eq('state','pending').order('created_at').limit(50));
for(const j of jobs){
  // Compare-and-set avoids duplicate processing by concurrent workers.
  const claimed=unwrap(await db.from('nexus_native_push_outbox').update({state:'sending'}).eq('id',j.id).eq('state','pending').select('id').maybeSingle());
  if(!claimed)continue;
  try{
    const device=unwrap(await db.from('nexus_native_push_devices').select('enabled').eq('user_id',j.user_id).eq('expo_token',j.expo_token).maybeSingle());
    if(!device?.enabled){unwrap(await db.from('nexus_native_push_outbox').update({state:'cancelled'}).eq('id',j.id));continue;}
    const {user}=unwrap(await db.auth.admin.getUserById(j.user_id));
    const label=String(user?.user_metadata?.username||user?.user_metadata?.display_name||user?.user_metadata?.full_name||'Nexus player').replace(/[\r\n\t]/g,' ').slice(0,40);
    // Private details remain in the authenticated inbox. Never send room codes,
    // payment details, or other players' email addresses as push payloads.
    const response=await fetch('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+EXPO_ACCESS_TOKEN},body:JSON.stringify({to:j.expo_token,title:'Nexus · '+label,body:'You have a new Nexus activity alert.',sound:'default',channelId:'nexus-activity',data:{user_id:j.user_id,notice_id:j.notice_id}})});
    const result=await response.json();
    const receipt=result.data;
    if(!response.ok||receipt?.status!=='ok')throw Error('Push service did not accept notification');
    unwrap(await db.from('nexus_native_push_outbox').update({state:'sent',expo_receipt_id:receipt.id}).eq('id',j.id));
  }catch{
    // Outcome may be uncertain: do not resend automatically. Operator checks
    // receipts and reviews failed/stuck records before replay.
    unwrap(await db.from('nexus_native_push_outbox').update({state:'failed'}).eq('id',j.id));
  }
}
console.log('Native push batch complete.');
