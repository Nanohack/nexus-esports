const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const s=fs.readFileSync("script.js","utf8");
class El{
 constructor(tag,text="",parent=null){this.tag=tag;this.textContent=text;this.parent=parent;this.children=[];this.dataset={};this.attrs={};this.hidden=false;this.scrollTop=0;this.className="";this.classList={add:x=>this.className+=(this.className?" ":"")+x,remove:x=>this.className=this.className.split(" ").filter(k=>k!==x).join(" "),toggle:(x,b)=>{this.classList.remove(x);if(b)this.classList.add(x)}};if(parent)parent.children.push(this);}
 setAttribute(k,v){this.attrs[k]=v}
 get lastElementChild(){return this.children.at(-1)}
 insertBefore(el,before){el.remove();el.parent=this;const i=this.children.indexOf(before);this.children.splice(i<0?this.children.length:i,0,el)}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this)}
 focus(){}
 match(sel){if(sel==="button")return this.tag==="button";if(sel.startsWith('#')){const [id,cls]=sel.slice(1).split('.');return this.id===id&&(!cls||this.className.split(" ").includes(cls))}if(sel.startsWith('.'))return this.className.split(" ").includes(sel.slice(1).replace('[open]',''))&&(!sel.endsWith('[open]')||this.open);if(sel==='[aria-pressed="true"][data-filter]')return this.attrs["aria-pressed"]==="true"&&this.dataset.filter;return false;}
 querySelectorAll(sel){return this.children.flatMap(c=>[...(c.match(sel)?[c]:[]),...c.querySelectorAll(sel)])}
 querySelector(sel){return this.querySelectorAll(sel)[0]||null}
}
const body=new El("body"),header=new El("header","",body),sidebar=new El("aside","",body);sidebar.id="sidebar";new El("button","Sign out",header);
const storage=new Map(),timers=[],alerts=[];
const rows=[{id:"reg",status:"approved",tournament_id:"t",created_at:new Date().toISOString(),tournaments:{name:"Final"}}];
let rooms=[],queued=[];
const ctx=vm.createContext({
 currentUser:{id:"a"},nexusNoticeSnapshot:null,nexusNoticeSnapshotUser:null,settings:{},console,window:{addEventListener(){}},
 document:{body,querySelector:s=>s==="header"?header:body.querySelector(s),querySelectorAll:s=>body.querySelectorAll(s),getElementById:id=>body.querySelector("#"+id),visibilityState:"visible"},
 localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
 make:(tag,text,p,cls)=>{const el=new El(tag,text,p);el.className=cls||"";return el;},
 db:{auth:{onAuthStateChange(){}},from(table){return{select(){return this},eq(){return this},or(){return this},order(){return this},limit(){return this},then(resolve){resolve({data:table==="registrations"?rows:table==="nexus_notices"?queued:[],error:null})}}}},
 myMatchRooms:async()=>({rooms,error:null}),supportNotices:async()=>[],activeTournament:t=>t&&!t.deleted,
 roomDetails:(p,r)=>new El("p","Room ID: "+r.room_id,p),
 updateNoticeSound:(n,id)=>{ctx.nexusNoticeSnapshot=new Set(n.map(x=>x.key));ctx.nexusNoticeSnapshotUser=id;},
 renderNoticeSound(){},renderPhoneAlertControls(){},socialButton(p,t,fn){const b=new El("button",t,p);b.onclick=fn;return b;},
 closeMenu(){},setTimeout:(fn,ms)=>{timers.push({fn,ms})},setInterval(){},alert:m=>alerts.push(m)
});
vm.runInContext(s.slice(s.indexOf("const headerBar ="),s.indexOf('const nav = make("nav"')),ctx);
vm.runInContext(s.slice(s.indexOf("let notificationBusy"),s.indexOf("// Phone notifications (Web Push)")),ctx);
const bell=body.querySelector("#nexusHeaderBell"),badge=bell.querySelector(".nexus-bell-count"),panel=()=>body.querySelector("#consent.notification-overlay"),btn=(p,label)=>p.querySelectorAll("button").find(n=>n.textContent===label);
(async()=>{
 await ctx.checkNotifications(false);assert.equal(badge.textContent,"1");assert(!panel());
 await ctx.checkNotifications(true);assert(panel());assert.equal(panel().querySelectorAll(".notification-card").length,1);
 btn(panel(),"Account").onclick();assert(panel().querySelector(".notification-card").hidden);
 btn(panel(),"All").onclick();assert(!panel().querySelector(".notification-card").hidden);
 panel().closeNexusNotifications();assert(!badge.hidden);assert(!storage.has("seen-a"));
 await ctx.checkNotifications(true);btn(panel(),"Mark all as read").onclick();assert(badge.hidden);assert.deepEqual(JSON.parse(storage.get("seen-a")),["regapproved"]);assert.equal(panel().querySelectorAll(".notification-new").length,0);
 panel().closeNexusNotifications();
 rooms=[{tournament_id:"t",published_at:new Date().toISOString(),room_id:"PRIVATE"}];
 await ctx.checkNotifications(false);const toast=body.querySelector("#nexusSocialToast");assert(toast);assert.equal(toast.querySelector(".nexus-toast-open").children[0].textContent,"Room ID released");assert(timers.some(t=>t.ms===5000));assert(!panel());
 await ctx.checkNotifications(true);btn(panel(),"Matches").onclick();
 queued=[{id:"rem",kind:"reminder",title:"Match reminder",body:"Ready",created_at:new Date().toISOString()}];await ctx.checkNotifications(false);
 assert.equal(btn(panel(),"Matches").attrs["aria-pressed"],"true");assert.equal(panel().querySelectorAll(".notification-card").length,3);
 ctx.currentUser={id:"b"};ctx.resetNexusNotificationUI();assert(!panel());assert(!body.querySelector("#nexusSocialToast"));assert(badge.hidden);assert(!storage.has("seen-b"));
 assert.deepEqual(alerts,[]);console.log("PASS: notification badge, no automatic panel, tabs, explicit read, room toast, realtime refresh and account isolation");
})().catch(e=>{console.error(e);process.exitCode=1});
