const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
class El{
 constructor(tag,text="",cls=""){this.tag=tag;this.textContent=text;this.className=cls;this.children=[];this.dataset={};this.hidden=false;this.value="";this.isConnected=true;this.classList={contains:()=>false};}
 appendChild(x){this.children.push(x);return x;}replaceChildren(){this.children=[];this.textContent="";}setAttribute(){}contains(n){return walk(this).includes(n);}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const make=(tag,text,parent,cls)=>{const e=new El(tag,text,cls);parent.appendChild(e);return e;};
const input=new El("input"),quick=new El("section"),directory=new El("main"),page=new El("main"),profile=new El("main");
input.value="@NANO_AFRIDI";
const nodes={socialSearchInput:input,socialQuickResults:quick,arenaDirectoryContent:directory,arenaDirectory:page,socialProfileContent:profile};
const player={player_id:"p1",player_code:"NEXUS-0001",username:"nano_afridi",free_fire_uid:"123456789",alias:"Nano Afridi",frame:"cyan",stats:{xp:100},followers:12,following_count:3,is_following:false,is_self:false};
const team={team_id:"t1",name:"Nexus Team",members:3,is_squad:true,captain_player_id:"p1",captain_alias:"Nano Afridi"};
let pending,delays=[],results={rows:[player],teams:[team],has_more:false};
const searchMigration=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261229190000_player_identity_team_search.sql"),"utf8");
const appScript=fs.readFileSync(path.join(__dirname,"../script.js"),"utf8");
assert.match(appScript,/sidebar\?\.classList\.contains\("open"\)[\s\S]*!sidebar\.contains\(event\.target\)/);
assert.match(appScript,/overlay\.classList\.add\("notification-overlay"\)/);
assert.match(appScript,/document\.addEventListener\("pointerdown", event => \{[\s\S]*const notificationOverlay = document\.querySelector\("#consent\.notification-overlay"\);[\s\S]*const notificationPanel = notificationOverlay\.querySelector\('\.glass\[aria-label="Notifications"\]'\);[\s\S]*if \(!notificationPanel\?\.contains\(event\.target\) &&[\s\S]*!notificationBell\?\.contains\(event\.target\)\) \{[\s\S]*notificationOverlay\.closeNexusNotifications\?\.\(\);[\s\S]*\}, true\);/);
assert.match(appScript,/overlay\.addEventListener\("pointerdown",event=>\{if\(event\.target===overlay\)closeNotices\(\);\}\);/);
assert.match(appScript,/bell\.onclick = \(\) => \{[\s\S]*if \(notificationOverlay\) \{ notificationOverlay\.closeNexusNotifications\?\.\(\); return; \}[\s\S]*checkNotifications\(true\);[\s\S]*\};/);
assert.match(fs.readFileSync(path.join(__dirname,"../social.js"),"utf8"),/if\(!root\.contains\(e\.target\)\)socialCloseSearch\(\)/);
const ctx=vm.createContext({console,document:{getElementById:id=>nodes[id],createElementNS:(ns,t)=>new El(t),addEventListener:()=>{}},currentUser:{id:"me"},arenaDirectorySearch:"",arenaDirectoryMode:"all",setTimeout:(fn,delay)=>(pending=fn,delays.push(delay),1),clearTimeout:()=>{},setInterval:()=>0,make,npInitials:n=>n.slice(0,2),npImage:(parent,url,name)=>make("span",name,parent),npMetric:(parent,label,value)=>make("div",label+":"+value,parent),arenaLevel:()=>({level:1,progress:100}),arenaCall:async()=>results,showPage:()=>{},nexusRememberPage:()=>{}});
vm.runInContext(fs.readFileSync(path.join(__dirname,"../social.js"),"utf8"),ctx);
(async()=>{
 ctx.socialQuickSearch();await pending();
 const text=walk(quick).map(x=>x.textContent).join(" ");
 assert.match(text,/Nexus Team/);assert.match(text,/@nano_afridi/);assert.match(text,/UID 123456789/);assert.match(text,/12 Followers/);
 assert.match(searchMigration,/position\(a in lower\(q\.alias\)\)>0/);
 assert.match(searchMigration,/position\(a in q\.username\)>0/);
 assert(delays.includes(80));
 await ctx.socialLoadDirectory();
 const dtext=walk(directory).map(x=>x.textContent).join(" ");assert.match(dtext,/Teams/);assert.match(dtext,/Nexus Team/);assert.match(dtext,/Nano Afridi/);
 ctx.socialRenderProfile(player);
 const ptext=walk(profile).map(x=>x.textContent).join(" ");assert.match(ptext,/@nano_afridi/);assert.match(ptext,/Free Fire UID: 123456789/);
 results={rows:[],has_more:false};input.value="missing";ctx.socialQuickSearch();await pending();assert.match(walk(quick).map(x=>x.textContent).join(" "),/No public players or teams/);
 console.log("PASS player identity: quick search, team cards, username, UID, directory and empty state");
})().catch(e=>{console.error(e);process.exitCode=1;});