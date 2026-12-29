const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.join(__dirname,"..");
const source = fs.readFileSync(path.join(root,"api/notify.js"),"utf8");
const admin = fs.readFileSync(path.join(root,"admin.html"),"utf8");
const player = fs.readFileSync(path.join(root,"script.js"),"utf8");
const migration = fs.readFileSync(path.join(root,"supabase/migrations/20261227024000_match_rooms.sql"),"utf8");
new vm.Script(admin.match(/<script>\s*([\s\S]*?)<\/script>/)[1]);
new vm.Script(player);
const clock = {};
vm.createContext(clock);
vm.runInContext(admin.slice(admin.indexOf("function roomTimeInput"),admin.indexOf("async function loadTours")),clock);
assert.equal(clock.roomTimeInput("2026-12-27T22:55:00Z"),"2026-12-28T03:55");
assert.equal(clock.parseRoomTime("2026-12-28T03:55"),Date.parse("2026-12-27T22:55:00Z"));
assert(Number.isNaN(clock.parseRoomTime("")));
const id = "01234567-89ab-cdef-0123-456789abcdef";
const device = user => ({ endpoint: "https://fcm.googleapis.com/fcm/send/"+user, user_id:user, account_label:user, subscription:{endpoint:"https://fcm.googleapis.com/fcm/send/"+user,keys:{p256dh:"test",auth:"test"}}});
function makeApi({isAdmin=true, configured=true, approvedUsers=["a","b"], status="approved", entryUser="a", releaseAt=new Date(Date.now()-1000).toISOString()}={}) {
  const sent=[];
  const db={rpc:async()=>({data:isAdmin}),from(table){
    const filters={};let users=[],range=[0,99];
    const query={select(){return this;},eq(k,v){filters[k]=v;return this;},in(k,v){users=v;return this;},order(){return this;},range(a,b){range=[a,b];return this;},single:async()=>{
      if(table==="cms_match_rooms")return {data:{tournament_id:id,published_at:releaseAt,tournaments:{name:"Final",deleted:false}}};
      if(table==="registrations")return {data:{user_id:entryUser,status,tournaments:{name:"Final"}}};
      if(table==="settings")return {data:configured?{value:"public"}:null};
    },then(resolve){
      let data=[];
      if(table==="registrations"&&filters.status==="approved") data=approvedUsers.map((user_id,i)=>({id:i,user_id}));
      if(table==="push_subscriptions")data=users.map(device);
      return Promise.resolve({data:data.slice(range[0],range[1]+1)}).then(resolve);
    }};
    return query;
  }};
  const context={module:{exports:{}},URL,process:{env:{VAPID_PRIVATE_KEY:"test"}},require(name){
    return name==="web-push"?{setVapidDetails(){},sendNotification:async(s,p)=>sent.push([s.endpoint,JSON.parse(p)])}:{createClient:()=>db};
  }};
  vm.runInNewContext(source,context);
  return {sent,async call(kind,token="Bearer token"){
    const result={};const res={status(n){result.code=n;return this;},json(body){result.body=body;return result;}};
    await context.module.exports({method:"POST",headers:{authorization:token},body:{id,kind}},res);
    return result;
  }};
}
(async()=>{
  const room=makeApi({approvedUsers:Array.from({length:55},(_,i)=>"u"+i)});
  assert.equal((await room.call("room")).body.sent,55);
  assert.equal(room.sent.length,55);
  assert(room.sent.every(([,msg])=>msg.title.startsWith("Room details shared · @")&&msg.user_id&&!msg.room_id&&!msg.room_password));
  const future=makeApi({releaseAt:new Date(Date.now()+60000).toISOString()});
  assert.equal((await future.call("room")).code,400);
  assert.equal(future.sent.length,0);
  const rejected=makeApi({status:"rejected"});
  assert.equal((await rejected.call("status")).body.sent,1);
  assert(rejected.sent[0][1].title.startsWith("Registration rejected · @"));
  const approved=makeApi();
  assert.equal((await approved.call("status")).body.sent,1);
  assert(approved.sent[0][1].title.startsWith("Registration approved · @"));
  const archived=makeApi({entryUser:null,status:"rejected"});
  assert.equal((await archived.call("status")).body.sent,0);
  assert.equal(archived.sent.length,0);
  const unauth=makeApi({isAdmin:false});
  assert.equal((await unauth.call("room")).code,403);
  assert.equal(unauth.sent.length,0);
  assert.equal((await approved.call("room","")).code,401);
  const off=makeApi({configured:false});
  assert.match((await off.call("room")).body.warning,/not configured/);
  assert.equal(off.sent.length,0);
  assert.match(migration,/r.user_id = auth.uid\(\) and r.status = 'approved'/);
  assert.match(migration,/grant select on public.cms_match_rooms to authenticated/);
  assert.match(migration,/if not public.is_admin\(\)/);
  assert.match(player,/e.status === "approved" && rooms.find/);
  assert.match(admin,/cms_publish_room/);
  console.log("Notification mocks and static checks passed.");
})().catch(e=>{console.error(e);process.exitCode=1;});
