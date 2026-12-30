
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const root=path.join(__dirname,"..");
const src=fs.readFileSync(path.join(root,"public-home.js"),"utf8");
const html=fs.readFileSync(path.join(root,"index.html"),"utf8");
const core=fs.readFileSync(path.join(root,"script.js"),"utf8");
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.attributes={};const set=new Set();this.classList={add:v=>set.add(v),remove:v=>set.delete(v),contains:v=>set.has(v),toggle:(v,on)=>on?set.add(v):set.delete(v)};this.value="";}
  set textContent(text){this.text=String(text);this.children=[]}get textContent(){return (this.text||"")+this.children.map(e=>e.textContent).join("")}
  appendChild(el){this.children.push(el);if(this.tag==="select"&&!this.value)this.value=el.value||el.text;return el}
  replaceChildren(){this.children=[];this.text=""}
  setAttribute(key,val){this.attributes[key]=String(val)}
  addEventListener(event,fn){this[event]=fn}
  querySelectorAll(){return this.children}
  closest(){return this}
}
const ids=["publicLanding","loginPage","dashboard","publicNext","publicEvents","publicModeFilters","publicWinners","publicSeason","publicLeaderboard"];
const id="11111111-1111-4111-8111-111111111111";
const date=new Date(Date.now()+3600000).toISOString();
const events=[{id,name:"Nexus Squad Cup",mode:"Squad",prize:4500,entry_fee:0,match_date:date},{id:"22222222-2222-4222-8222-222222222222",name:"Nexus Solo Cup",mode:"Solo",prize:1000,entry_fee:100,match_date:date}];
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(search="",hash="",store=new Map(),historyState=null){
  const elements=Object.fromEntries(ids.map(id=>[id,new Element(id==="publicSeason"?"select":"div")]));
  elements.loginPage.classList.add("hidden");elements.dashboard.classList.add("hidden");
  ["All","Solo","Duo","Squad","Clash Squad"].forEach(mode=>{const btn=new Element("button");btn.dataset.mode=mode;elements.publicModeFilters.appendChild(btn)});
  const queries=[],listeners={};
  const db={from(table){let mode=null,limit=null;const q={select(fields){queries.push({table,fields});return q},eq(k,v){if(k==="mode")mode=v;return q},gte(){return q},order(){return q},limit(n){limit=n;return q},then(resolve){const data=table==="tournaments"?events.filter(t=>!mode||t.mode===mode).slice(0,limit):[{team_name:"Champions",position:1,prize:4500,is_previous:false}];return Promise.resolve({data,error:null}).then(resolve)}};return q},rpc:async(name,args)=>{queries.push({name,args});return{data:[{team_name:"Champions",total_points:25,wins:1}],error:null}}};
  const ctx=vm.createContext({document:{getElementById:id=>elements[id],createElement:tag=>new Element(tag),readyState:"loading",addEventListener:(event,fn)=>listeners[event]=fn},window:{addEventListener(){}},location:{search,hash,origin:"https://www.masoomakhan.site"},history:{state:historyState},sessionStorage:{setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)},URL,URLSearchParams,Date,Intl,console,db,signupMode:false,signup(){ctx.signupMode=true}});
  vm.runInContext(src,ctx);
  return{elements,queries,ctx,listeners};
}
(async()=>{
  const {elements:e,queries,listeners}=fixture();
  assert(!e.publicLanding.classList.contains("hidden"));
  assert(e.loginPage.classList.contains("hidden"));
  listeners.DOMContentLoaded();await tick();
  assert.match(e.publicNext.textContent,/Nexus Squad Cup/);
  assert.equal(e.publicEvents.children.length,2);
  assert.match(e.publicEvents.textContent,/Rs. 4,500/);
  assert.match(e.publicEvents.textContent,/Free/);
  assert.match(e.publicWinners.textContent,/Champions/);
  assert.match(e.publicLeaderboard.textContent,/25/);
  assert(queries.every(q=>q.name||!q.fields.includes("*")));
  e.publicModeFilters.click({target:e.publicModeFilters.children[1]});await tick();
  assert.equal(e.publicEvents.children.length,1);
  assert.match(e.publicEvents.textContent,/Nexus Solo Cup/);
  e.publicModeFilters.click({target:e.publicModeFilters.children[2]});await tick();
  assert.match(e.publicEvents.textContent,/No upcoming Duo/);
  const signup=fixture("?auth=signup");signup.listeners.DOMContentLoaded();assert(signup.ctx.signupMode);
  assert(signup.elements.publicLanding.classList.contains("hidden"));assert(!signup.elements.loginPage.classList.contains("hidden"));
  const storage=new Map();const join=fixture("?join="+id,"",storage);assert(!join.elements.loginPage.classList.contains("hidden"));
  const callback=fixture("?code=test-code","",storage);assert(!callback.elements.loginPage.classList.contains("hidden"));
  assert.equal(callback.ctx.window.nexusPublicView.consumeDestination().join,id);
  assert.equal(callback.ctx.window.nexusPublicView.consumeDestination(),null);
  callback.ctx.window.nexusPublicView.hide();assert(callback.elements.publicLanding.classList.contains("hidden"));
  const route=fixture("?page=leaderboard","",new Map(),{nexusPlayer:{owner:"existing"}});assert.equal(route.ctx.window.nexusPublicView.consumeDestination(),null);
  assert(html.indexOf('id="dashboard"')<html.indexOf('id="publicLanding"'));
  assert.match(html,/adsbygoogle\.js\?client=ca-pub-1834546649554325/);
  assert.match(core,/nexusPublicView\?\.hide\(\)/);
  assert.match(core,/consumeDestination\(\)/);
  console.log("PASS: public data, mode filters, empty state, guest auth and OAuth destination, existing history, AdSense and dashboard isolation");
})().catch(err=>{console.error(err);process.exitCode=1});
