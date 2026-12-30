const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const player=fs.readFileSync("script.js","utf8"),api=fs.readFileSync("api/player-push-test.js","utf8"),sql=fs.readFileSync("supabase/migrations/20261229180000_nexus_mobile_alerts.sql","utf8");
const url="https://fcm.googleapis.com/fcm/send/example";
let tokenUser="player",queryUser,queryEndpoint,allowed=true,providerError=null,sends=[],deletedEndpoint;
const query={delete(){return {eq(k,v){assert.equal(k,"endpoint");deletedEndpoint=v;return Promise.resolve({error:null});}}},select(){return this},eq(k,v){if(k==="user_id")queryUser=v;if(k==="endpoint")queryEndpoint=v;return this},maybeSingle:async()=>({data:queryUser==="player"&&queryEndpoint===url?{endpoint:url,subscription:{endpoint:url,keys:{p256dh:"x",auth:"y"}}}:null}),single:async()=>({data:{value:"test"}})};
const ctx=vm.createContext({URL,module:{exports:{}},process:{env:{SUPABASE_SERVICE_ROLE_KEY:"mock",VAPID_PRIVATE_KEY:"mock"}},require:n=>n==="web-push"?{setVapidDetails(){},sendNotification:async(s,p)=>{if(providerError)throw providerError;sends.push(JSON.parse(p));}}:{createClient:()=>({auth:{getUser:async()=>({data:{user:{id:tokenUser}}})},from:()=>query,rpc:async()=>({data:allowed})})}});
vm.runInContext(api,ctx);
async function run(endpoint=url,token="Bearer test"){const result={};await ctx.module.exports({method:"POST",headers:{authorization:token},body:{endpoint}},{status(n){result.code=n;return this},json(body){result.body=body;return result}});return result;}
(async()=>{
 assert.equal((await run(url,"")).code,401);assert.equal(sends.length,0);
 tokenUser="different";assert.equal((await run()).code,404);assert.equal(sends.length,0);
 tokenUser="player";allowed=false;assert.equal((await run()).code,429);assert.equal(sends.length,0);
 allowed=true;assert.equal((await run()).code,200);assert.equal(sends.length,1);assert.match(sends[0].body,/Test notification/);
 providerError={statusCode:410};assert.equal((await run()).code,409);assert.equal(deletedEndpoint,url);
 const personal=vm.createContext({currentUser:{id:"player"},arenaCall:async()=>({player_code:"NEXUS-0001",followers:2,following:3,stats:{xp:300,wins:1}}),arenaLevel:()=>({level:2}),squadCall:async()=>({name:"Test squad",members:[{},{}],invite_code:"SECRET"}),activeTournament:t=>!t.deleted,db:{from:()=>({select(){return this},eq(k,v){assert.equal(v,"player");return this},order(){return this},limit:async()=>({data:[{status:"pending",tournaments:{name:"Fixture",match_date:new Date(Date.now()+3600000).toISOString(),deleted:false}}]})})}});
 vm.runInContext(player.slice(player.indexOf("async function nexusPersonalBrief"),player.indexOf("async function sendNexusAiQuestion")),personal);
 const brief=await personal.nexusPersonalBrief("player");assert.match(brief,/2 followers/);assert.match(brief,/2\/5 members/);assert.match(brief,/pending/);assert(!brief.includes("SECRET"));
 assert(personal.nexusIsPersonalQuestion("my player brief"));assert(personal.nexusIsPersonalQuestion("mere followers kitne hain"));assert(!personal.nexusIsPersonalQuestion("my squad join kaise"));
 assert.match(sql,/after insert on public.tournaments/);assert.match(sql,/after update of status on public.registrations/);assert.match(sql,/grant execute on function public.nexus_claim_push_test\(uuid\) to service_role/);
 console.log("PASS: player-only push test, throttle, expired device response, private live player brief, transactional alert configuration");
})().catch(e=>{console.error(e);process.exitCode=1});
