import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

// The function is callable only with a fresh, single-use capability minted by
// the protected SQL scheduler. It returns no private job or device details.
const db = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{
  auth:{persistSession:false,autoRefreshToken:false}
});
const unwrap = (r:any) => { if(r.error) throw new Error('Database operation failed'); return r.data; };
const now = () => new Date().toISOString();
const before = (minutes:number) => new Date(Date.now()-minutes*60000).toISOString();
const response = (status:number) => new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const send = async (route:string,body:unknown,key:string) => {
  const r = await fetch('https://exp.host/--/api/v2/push/'+route,{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(20000)
  });
  if(!r.ok)throw new Error('Expo request failed');
  const x=await r.json();
  if(!x.data)throw new Error('Expo response missing data');
  return x.data;
};
const patch = async (id:string,state:string,extras:Record<string,unknown>={}) =>
  unwrap(await db.from('nexus_native_push_outbox').update({state,...extras}).eq('id',id));
const disableInvalid = async (j:any) => {
  // A token may be shared across saved accounts on the same device. Don't
  // disable a token which was freshly registered after this send attempt.
  unwrap(await db.from('nexus_native_push_devices').update({enabled:false}).eq('expo_token',j.expo_token).lte('updated_at',j.claimed_at));
};
async function dispatch(key:string){
  unwrap(await db.from('nexus_native_push_outbox').update({state:'failed'}).eq('state','sending').lt('claimed_at',before(20)));
  unwrap(await db.from('nexus_native_push_outbox').update({state:'cancelled'}).eq('state','pending').lt('created_at',before(1440)));
  // Expo recommends checking receipts after 15 minutes. 'sent' is a ticket,
  // 'delivered' is a provider receipt, not proof the player saw the alert.
  const receipts=unwrap(await db.from('nexus_native_push_outbox').select('id,expo_token,expo_receipt_id,claimed_at').eq('state','sent').lt('claimed_at',before(15)).not('expo_receipt_id','is',null).order('claimed_at').limit(50));
  if(receipts.length){
    try{
      const results=await send('getReceipts',{ids:receipts.map((j:any)=>j.expo_receipt_id)},key);
      for(const j of receipts){
        const x=results[j.expo_receipt_id];
        if(x?.status==='ok')await patch(j.id,'delivered');
        else if(x?.status==='error'){
          if(x.details?.error==='DeviceNotRegistered')await disableInvalid(j);
          await patch(j.id,'failed');
        }else if(j.claimed_at<before(1440))await patch(j.id,'failed');
      }
    }catch{ console.warn('Native receipt check deferred'); }
  }
  const pending=unwrap(await db.from('nexus_native_push_outbox').select('id,notice_id,user_id,expo_token').eq('state','pending').order('created_at').limit(30));
  const batch:any[]=[];
  for(const j of pending){
    const claim=unwrap(await db.from('nexus_native_push_outbox').update({state:'sending',claimed_at:now()}).eq('id',j.id).eq('state','pending').select('claimed_at').maybeSingle());
    if(!claim)continue;
    try{
      const device=unwrap(await db.from('nexus_native_push_devices').select('enabled').eq('user_id',j.user_id).eq('expo_token',j.expo_token).maybeSingle());
      if(!device?.enabled){await patch(j.id,'cancelled');continue;}
      const valid=unwrap(await db.rpc('nexus_native_push_notice_eligible',{p_notice:j.notice_id,p_user:j.user_id}));
      if(!valid){await patch(j.id,'cancelled');continue;}
      const {user}=unwrap(await db.auth.admin.getUserById(j.user_id));
      if(!user){await patch(j.id,'cancelled');continue;}
      const label=String(user.user_metadata?.username||user.user_metadata?.display_name||user.user_metadata?.full_name||'Nexus player').replace(/[\r\n\t]/g,' ').slice(0,40);
      batch.push({...j,claimed_at:claim.claimed_at,message:{to:j.expo_token,title:'Nexus · '+label,
        body:'You have a new Nexus activity alert.',sound:'default',channelId:'nexus-activity',
        data:{user_id:j.user_id,notice_id:j.notice_id}}});
    }catch{await patch(j.id,'failed');}
  }
  if(!batch.length)return;
  try{
    const tickets=await send('send',batch.map(j=>j.message),key);
    if(!Array.isArray(tickets)||tickets.length!==batch.length)throw new Error('Unexpected Expo ticket response');
    for(const [i,j] of batch.entries()){
      const x=tickets[i];
      if(x.status==='ok'&&x.id)await patch(j.id,'sent',{expo_receipt_id:x.id});
      else{
        if(x.details?.error==='DeviceNotRegistered')await disableInvalid(j);
        await patch(j.id,'failed');
      }
    }
  }catch{
    // The request may have reached Expo; never automatically resend uncertain
    // sends, which could produce duplicate lock-screen alerts.
    for(const j of batch)unwrap(await db.from('nexus_native_push_outbox').update({state:'failed'}).eq('id',j.id).eq('state','sending'));
  }
}
Deno.serve(async req=>{
  if(req.method!=='POST')return response(405);
  try{
    if(Number(req.headers.get('content-length')||0)>256)return response(413);
    const raw=await req.text();if(raw.length>256)return response(413);
    const {nonce}=JSON.parse(raw);
    if(typeof nonce!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nonce))return response(401);
    const key=unwrap(await db.rpc('nexus_native_worker_claim',{p_nonce:nonce}));
    if(!key)return response(401);
    await dispatch(key);
    return response(204);
  }catch{console.warn('Native push worker did not complete');return response(503);}
});
