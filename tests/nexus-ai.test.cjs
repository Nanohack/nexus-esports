const fs=require("node:fs"),assert=require("node:assert/strict"),vm=require("node:vm"),{stripTypeScriptTypes}=require("node:module");
const helpSrc=fs.readFileSync("nexus-help.js","utf8");
assert.equal(helpSrc,fs.readFileSync("supabase/functions/nexus-ai-support/nexus-help.js","utf8"));
const src=stripTypeScriptTypes(fs.readFileSync("supabase/functions/nexus-ai-support/index.ts","utf8").replace(/^import .+;$/gm,""));
let handler,providerStatus=200,authStatus=200,providerBody,restUrl,missingKey=false;
const origin="https://project.supabase.co",user="abcdef123";
const ctx=vm.createContext({URL,Request,Response,AbortSignal,console:{warn(){}},Deno:{env:{get:k=>({SUPABASE_URL:origin,SUPABASE_ANON_KEY:"anon",GROQ_API_KEY:missingKey?"":"fake-key"})[k]},serve:f=>handler=f},fetch:async(url,opt)=>{
  if(url.includes("/auth/v1/user")) return new Response(JSON.stringify({id:user}),{status:authStatus});
  if(url.includes("/rest/v1/tournaments")){restUrl=url;return Response.json([{id:"upcoming",name:"Fixture",mode:"Solo",match_date:new Date(Date.now()+3600000).toISOString()},{id:"past",name:"Past",match_date:"2000-01-01"}]);}
  providerBody=JSON.parse(opt.body);
  return new Response(JSON.stringify({choices:[{message:{content:"[Open hub](https://www.masoomakhan.site/?page=arenaPlayer) and [bad](https://bad.example/)"} }]}),{status:providerStatus});
}});
vm.runInContext(helpSrc,ctx);vm.runInContext(src,ctx);
const help=ctx.NexusHelp;
for(const [q,page] of [["XP level kaise","arenaPlayer"],["squad invite kaise","mySquad"],["waitlist","registration"],["bracket","registration"],["calendar","matchCalendar"],["phone push","notifications"],["room id","profile"],["check-in","profile"],["leaderboard","leaderboard"],["player community","arenaDirectory"],["feedback","registration"]])assert(help.quickAnswer(q).includes(help.routes[page]),q);
assert.match(help.quickAnswer("Check screenshot",true),/couldn't inspect/);
const send=(body,token=true)=>handler(new Request(origin,{method:"POST",headers:token?{Authorization:"Bearer fake"}:{},body:JSON.stringify(body)}));
(async()=>{
assert.equal((await send({question:"XP"},false)).status,401);
authStatus=401;assert.equal((await send({question:"XP"})).status,401);authStatus=200;
assert.equal((await send({question:"XP",image_url:origin+"/storage/v1/object/sign/support-attachments/other/file.png?token=fake"})).status,400);
assert.equal((await send({question:"XP",image_url:"https://other.supabase.co/storage/v1/object/sign/support-attachments/"+user+"/file.png?token=fake"})).status,400);
const answer=await (await send({question:"Help with XP"})).json();assert.equal(answer.mode,"ai");assert(answer.answer.includes(help.routes.arenaPlayer));assert(!answer.answer.includes("bad.example"));
assert.match(restUrl,/match_date=gte\./);assert.match(providerBody.messages[0].content,/50 XP per match/);assert.match(providerBody.messages[0].content,/waitlist/);assert.match(providerBody.messages[0].content,/join=upcoming/);assert(!providerBody.messages[0].content.includes("join=past"));
providerStatus=429;let result=await(await send({question:"XP level kaise"})).json();assert.equal(result.mode,"quick-guide");assert.match(result.answer,/Live AI filhal available nahi hai/);
result=await(await send({question:"How do XP levels work?"})).json();assert.equal(result.mode,"quick-guide");assert.match(result.answer,/250 XP/);
providerStatus=200;missingKey=true;result=await(await send({question:"squad invites"})).json();assert.equal(result.mode,"quick-guide");
assert.equal((await send({question:"x"})).status,400);
const html=fs.readFileSync("index.html","utf8"),script=fs.readFileSync("script.js","utf8");
assert(html.indexOf("nexus-help.js")<html.indexOf('src="script.js'));
for(const p of ["nexusAiBack","nexusAiResume","nexusAiSuggestions","nexusAiMode"])assert(html.includes('id="'+p+'"'));
assert.match(script,/requestedPage\) openNexusHelpPage\(requestedPage\)/);assert.match(script,/if\(nexusAiBusy\|\|nexusAdminChatMode\)return/);
console.log("PASS: 11 help topics, auth gate, screenshot ownership, upcoming filter, provider context, safe links, rate-limit/missing-key fallback and player routes.");
})().catch(e=>{console.error(e);process.exitCode=1});
