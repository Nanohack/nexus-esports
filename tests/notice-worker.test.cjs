const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),crypto=require("node:crypto");
const source=fs.readFileSync(require("node:path").join(__dirname,"../api/notice-worker.js"),"utf8");
const current=new Date(),matchDate=new Date(+current+25*60000).toISOString(),roomDate=new Date(+current-1000).toISOString();
const jobs=[
 {id:"announcement",kind:"announcement",title:"News",body:"Selected news",target_user:"a",claimed_at:"now",attempts:1},
 {id:"reminder",kind:"reminder",title:"Reminder",body:"Match soon",event_time:matchDate,tournament_id:"t",claimed_at:"now",attempts:1},
 {id:"room",kind:"room",title:"Room",body:"Private details",event_time:roomDate,tournament_id:"t",claimed_at:"now",attempts:1},
 {id:"result",kind:"result",title:"Result",body:"Results",target_user:"a",tournament_id:"t",ref_id:"entry",claimed_at:"now",attempts:1},
 {id:"new",kind:"tournament",title:"New tournament",body:"New match",tournament_id:"t",claimed_at:"now",attempts:1},
 {id:"status",kind:"registration",title:"Registration approved",body:"Approved",target_user:"a",tournament_id:"t",ref_id:"entry",claimed_at:"now",attempts:1},
 {id:"stale-status",kind:"registration",title:"Registration rejected",body:"Rejected",target_user:"a",tournament_id:"t",ref_id:"entry",claimed_at:"now",attempts:1},
 {id:"follow",kind:"follow",title:"New follower",body:"Player followed you",target_user:"b",ref_id:"player",claimed_at:"now",attempts:1},
 {id:"stale",kind:"room",title:"Stale",body:"Cancelled room",event_time:"2020-01-01T00:00:00Z",tournament_id:"t",claimed_at:"now",attempts:1}
];
const sent=[],inbox=[],updates=[];
function device(user){const endpoint="https://fcm.googleapis.com/fcm/send/"+user;const labels={a:"nano_afridi",b:"pro_gamer",c:"other_player"};return {endpoint,user_id:user,account_label:labels[user]||user,subscription:{endpoint,keys:{p256dh:"x",auth:"y"}}};}
function query(table){
 let filters={},users,rows,changes;
 const q={
  select(){return q},eq(k,v){filters[k]=v;return q},in(k,v){users=v;return q},order(){return q},
  maybeSingle:async()=>({data:table==="settings"?{value:"test-vapid"}:table==="tournaments"?{id:"t",name:"Test match",match_date:matchDate,deleted:false,status:"upcoming"}:table==="cms_match_rooms"?{published_at:roomDate}:table==="registrations"?{user_id:"a",status:"approved",position:1,kills:2,points:3}:null}),
  range:async(start,end)=>({data:(table==="registrations"?[{user_id:"a"},{user_id:"a"},{user_id:"b"}]:table==="push_subscriptions"?(users||["a","b","c"]).map(device):[]).slice(start,end+1)}),
  upsert(value){rows=value;return q},update(value){changes=value;return q},
  then(resolve){if(table==="nexus_notices")inbox.push(...rows);if(table==="nexus_notice_jobs")updates.push({id:filters.id,...changes});return Promise.resolve({data:null,error:null}).then(resolve);}
 };return q;
}
const db={from:query,rpc:async()=>({data:jobs})};
const context={module:{exports:{}},Buffer,URL,console,Date,process:{env:{NEXUS_NOTICE_WORKER_SECRET:"secret",SUPABASE_SERVICE_ROLE_KEY:"test",VAPID_PRIVATE_KEY:"test"}},require(name){
 if(name==="node:crypto")return crypto;
 if(name==="web-push")return{setVapidDetails(){},sendNotification:async(s,p)=>sent.push({endpoint:s.endpoint,...JSON.parse(p)})};
 return{createClient:()=>db};
}};
vm.runInNewContext(source,context);
async function call(auth,body={}){
 const result={};await context.module.exports({method:"POST",headers:{authorization:auth},body},{status(n){result.status=n;return this},json(x){result.body=x;return result}});return result;
}
(async()=>{
 assert.equal((await call("Bearer wrong")).status,401);assert.equal(sent.length,0);
 assert.equal((await call("Bearer secret",{health:true})).body.ok,true);assert.equal(sent.length,0);
 assert.equal((await call("Bearer secret")).body.processed,9);
 assert.equal(inbox.filter(x=>x.job_id==="announcement").length,1);
 assert.equal(inbox.find(x=>x.job_id==="announcement").user_id,"a");
 assert.equal(inbox.filter(x=>x.job_id==="reminder").length,2);
 assert.equal(inbox.filter(x=>x.job_id==="room").length,2);
 assert.equal(inbox.filter(x=>x.job_id==="result").length,1);
 assert.equal(updates.find(x=>x.id==="stale").state,"cancelled");
 assert.equal(sent.length,11);
 assert(sent.filter(x=>!x.tag.startsWith("nexus-new-")).every(x=>!x.endpoint.endsWith("/c")));
 assert.equal(sent.filter(x=>x.tag.startsWith("nexus-new-")).length,3);
 const followPush=sent.find(x=>x.tag==="nexus-follow-b");
 assert.equal(followPush.user_id,"b");
 assert.equal(followPush.account_label,"pro_gamer");
 assert.equal(followPush.title,"New follower · @pro_gamer");
 assert.equal(inbox.find(x=>x.job_id==="status").user_id,"a");
 assert.equal(inbox.find(x=>x.job_id==="follow").action_ref,"player");
 assert.equal(updates.find(x=>x.id==="stale-status").state,"cancelled");
 assert.equal(updates.find(x=>x.id==="new").state,"sent");

 assert(sent.filter(x=>x.tag.startsWith("nexus-room-")).every(x=>x.url==="/?page=profile"&&!x.room_id&&!x.room_password));
 console.log("PASS: worker authorization, non-mutating health, selected audience, approved-only reminders and scheduled room, private results, deduplication, stale job cancellation");
})().catch(e=>{console.error(e);process.exitCode=1});

