const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const script=fs.readFileSync(path.join(__dirname,"../script.js"),"utf8");
const code=script.slice(script.indexOf("let dashboardReadyForUserId"),script.indexOf("async function loadTournaments()"));
function fixture({search="",saved=null,destination=null,recovery=false,user={id:"test-player",email:"player@example.invalid",user_metadata:{display_name:"Test Player"}},fail=false}={}){
 const calls=[];const nodes={};for(const id of ["loginPage","dashboard","welcomeName"]){const classes=new Set(id==="dashboard"?["hidden"]:[]);nodes[id]={textContent:"",classList:{add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k)}};}
 const log=(name,...args)=>calls.push([name,...args]);
 const state={nexusPlayer:saved};let target=destination;
 const ctx=vm.createContext({currentUser:user,nexusPasswordRecovery:recovery,nexusAiOwner:null,nexusNoticeSnapshotUser:null,resetNexusNotificationUI:()=>log("resetNotices"),resetNexusAi:id=>log("reset",id),document:{getElementById:id=>nodes[id]},window:{nexusPublicView:{hide:()=>log("hide"),showAuth:()=>log("showAuth"),consumeDestination:()=>{const current=target;target=null;return current}}},history:{state,replaceState(value){this.state=value;log("replace",value.nexusPlayer)}},nexusNavigationReady:false,nexusRoute:page=>({owner:ctx.currentUser.id,page}),location:{search},URLSearchParams,allTournaments:[{id:"open-match",status:"upcoming"},{id:"closed-match",status:"finished"}],loadSettings:async()=>{log("settings");if(fail)throw new Error("Simulated connection error")},checkPrivacy:()=>log("privacy"),loadTournaments:async()=>log("tournaments"),loadWinners:async()=>log("winners"),loadPlayerDashboard:async()=>log("player"),arenaLoadHome:()=>log("arena"),startPlayerRealtime:()=>log("realtime"),nexusRestorePage:r=>log("restore",r),startRegistration:id=>log("register",id),openNexusHelpPage:p=>log("page",p),showPage:p=>log("show",p),alert:s=>log("alert",s),authMessage:(...args)=>log("message",...args),maybeShowNotificationPrompt:()=>log("pushPrompt"),setTimeout:(fn,ms)=>{if(ms===250)fn();else log("schedule",ms)},console:{error:()=>{},warn:()=>{}}});
 vm.runInContext(code,ctx);return{ctx,calls,nodes};
}
(async()=>{
 const f=fixture();await f.ctx.openDashboard();
 assert.equal(f.nodes.welcomeName.textContent,"Welcome, Test Player");
 assert(f.nodes.loginPage.classList.contains("hidden"));assert(!f.nodes.dashboard.classList.contains("hidden"));
 for(const key of ["hide","settings","privacy","tournaments","winners","player","arena","realtime","schedule"])assert(f.calls.some(c=>c[0]===key),key);
 const count=f.calls.filter(c=>c[0]==="settings").length;await f.ctx.openDashboard();assert.equal(f.calls.filter(c=>c[0]==="settings").length,count);
 f.ctx.currentUser={id:"other-player",email:"other@example.invalid",user_metadata:{}};await f.ctx.openDashboard();assert.equal(f.nodes.welcomeName.textContent,"Welcome, other");assert.equal(f.ctx.history.state.nexusPlayer.owner,"other-player");
 const join=fixture({destination:{join:"open-match"}});await join.ctx.openDashboard();assert(join.calls.some(c=>c[0]==="register"&&c[1]==="open-match"));
 const closed=fixture({search:"?join=closed-match"});await closed.ctx.openDashboard();assert(closed.calls.some(c=>c[0]==="show"&&c[1]==="registration"));assert(closed.calls.some(c=>c[0]==="alert"));
 const route=fixture({destination:{page:"leaderboard"}});await route.ctx.openDashboard();assert(route.calls.some(c=>c[0]==="page"&&c[1]==="leaderboard"));
 const restore=fixture({saved:{owner:"test-player",page:"profile"}});await restore.ctx.openDashboard();assert(restore.calls.some(c=>c[0]==="restore"&&c[1].page==="profile"));
 const notify=fixture({search:"?nexus_for=test-player"});await notify.ctx.openDashboard();assert(notify.calls.some(c=>c[0]==="page"&&c[1]==="notifications"));
 const privateNotice=fixture({search:"?nexus_for=other-player"});await privateNotice.ctx.openDashboard();assert(privateNotice.calls.some(c=>c[0]==="show"&&c[1]==="home"));assert(!privateNotice.calls.some(c=>c[0]==="page"&&c[1]==="notifications"));
 for(const opts of [{user:null},{recovery:true}]){const blocked=fixture(opts);await blocked.ctx.openDashboard();assert.equal(blocked.calls.length,0);assert(blocked.nodes.dashboard.classList.contains("hidden"));}
 const failure=fixture({fail:true});await failure.ctx.openDashboard();assert(failure.nodes.dashboard.classList.contains("hidden"));assert(!failure.nodes.loginPage.classList.contains("hidden"));assert(failure.calls.some(c=>c[0]==="message"&&c[2]===true&&c[1].includes("Simulated connection error")));
 console.log("PASS: simulated signed-in dashboard, duplicate startup, sequential account switch, tournament deep links, page restoration, notification account isolation, auth recovery gate and initialization error rollback.");
})().catch(e=>{console.error(e);process.exitCode=1;});
