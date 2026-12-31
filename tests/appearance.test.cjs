const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const crypto=require("node:crypto");
const path=require("node:path");
const root=path.join(__dirname,"..");
const admin=fs.readFileSync(path.join(root,"admin.html"),"utf8");
const player=fs.readFileSync(path.join(root,"script.js"),"utf8");
const take=(src,first,last)=>src.slice(src.indexOf(first),src.indexOf(last,src.indexOf(first)));
class Node {
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.value="";this.hidden=false;this.style={setProperty(k,v){this[k]=v},removeProperty(k){delete this[k]}};const classes=new Set();this.classList={toggle(k,b){b?classes.add(k):classes.delete(k)},add(k){classes.add(k)},remove(k){classes.delete(k)},contains(k){return classes.has(k)}}}
  set textContent(v){this.text=String(v);this.children=[]}get textContent(){return this.text||""}
  appendChild(e){this.children.push(e);return e}replaceChildren(){this.children=[]}
  setAttribute(k,v){this.attributes[k]=String(v)}getAttribute(k){return this.attributes[k]??null}removeAttribute(k){delete this.attributes[k]}
  set src(v){this.attributes.src=v}get src(){return this.attributes.src}
  set href(v){this.attributes.href=v}get href(){return this.attributes.href}
  addEventListener(event,fn){this["on"+event]=fn}
}
const walk=(e)=>[e,...e.children.flatMap(walk)];
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
  const roots={appearanceContent:new Node("div"),announceContent:new Node("div")};
  const rows={background:"https://example.com/old.png",hero_title:"Nexus",pay_name:"PRIVATE PAYMENT SETTING"};
  const writes=[], pushes=[];let status="";
  const ctx=vm.createContext({URL,crypto:crypto.webcrypto,confirm:()=>true,currentAdminTab:"appearance",fetch:async(url,options)=>{pushes.push({url,options});return {ok:true,json:async()=>({sent:2})}},
    document:{createElement:t=>new Node(t)},$:id=>roots[id],feedback:m=>status=m,
    db:{auth:{getSession:async()=>({data:{session:{access_token:"test-token"}}})},from:()=>({select:async()=>({data:Object.entries(rows).map(([key,value])=>({key,value})),error:null}),upsert:async entries=>{writes.push(entries);entries.forEach(r=>rows[r.key]=r.value);return{error:null}}})}});
  vm.runInContext(take(admin,"function el(","async function notifyPlayer")+take(admin,"let adminFieldId =","async function run(")+take(admin,"const appearanceImages =","const loaders="),ctx);
  await ctx.loadAppearance();
  const fields=walk(roots.appearanceContent).filter(x=>x.tag==="input"&&x.type==="url");
  assert.equal(fields.length,11);
  assert.equal(fields[0].value,rows.background);
  const save=walk(roots.appearanceContent).find(x=>x.textContent==="Save & publish appearance");
  fields[0].value="javascript:alert(1)";await save.onclick();assert.equal(writes.length,0);assert.match(status,/HTTPS/);
  fields[0].value="https://example.com/new.png";fields[6].value="https://example.com/solo.png";fields[10].value="https://example.com/battle.png";await save.onclick();assert.equal(writes.length,1);assert.equal(rows.background,"https://example.com/new.png");assert.equal(rows.pay_name,"PRIVATE PAYMENT SETTING");assert.equal(rows.solo_icon,"https://example.com/solo.png");assert.equal(rows.next_battle_image,"https://example.com/battle.png");assert.equal(writes[0].length,16);
  ctx.currentAdminTab="announce";await ctx.loadAnnouncements();
  let nodes=walk(roots.announceContent);
  nodes.find(n=>n.tag==="input").value="Test title";
  nodes.find(n=>n.tag==="textarea").value="Test message";
  await nodes.find(n=>n.textContent==="Publish to all players").onclick();
  assert.equal(JSON.parse(rows.site_announcement).history[0].title,"Test title");assert.equal(pushes.length,0);assert.match(status,/queued/);
  nodes=walk(roots.announceContent);
  await nodes.find(n=>n.textContent==="Remove active announcement").onclick();
  assert.equal(JSON.parse(rows.site_announcement).history.length,0);
  const docRoot=new Node("html"),head=new Node("head"),logo=new Node("img");
  const playerCtx=vm.createContext({URL,console,document:{documentElement:docRoot,head,querySelectorAll:()=>[logo],querySelector:()=>head.children[0]||null,createElement:t=>new Node(t)}});
  vm.runInContext(take(player,"let settings = {};","function showPayment()"),playerCtx);
  playerCtx.applyAppearance({background:"https://example.com/bg.png",hero_image:"https://example.com/hero.png",logo_image:"https://example.com/logo.png",accent_color:"#ffffff",background_dim:"200",solo_icon:"https://example.com/solo.png",clash_icon:"https://example.com/vs.png",next_battle_image:"https://example.com/battle.png"});
  assert.equal(logo.src,"https://example.com/logo.png");
  assert.equal(docRoot.style["--site-dim"],.9);
  assert.equal(docRoot.style["--custom-accent-ink"],"#080712");
  assert(docRoot.classList.contains("has-hero-image"));
  assert(docRoot.classList.contains("has-mode-solo"));assert(docRoot.classList.contains("has-mode-clash"));assert(docRoot.classList.contains("has-next-battle-image"));
  assert.equal(docRoot.style["--mode-solo-icon"],'url("https://example.com/solo.png")');
  playerCtx.applyAppearance({background:"javascript:alert(1)",logo_image:"javascript:alert(1)"});
  assert.equal(logo.src,"/apple-touch-icon.png");assert(!docRoot.classList.contains("has-site-background"));assert.equal(docRoot.style["--site-background"],undefined);
  assert(!docRoot.classList.contains("has-mode-solo"));assert(!docRoot.classList.contains("has-next-battle-image"));assert.equal(docRoot.style["--next-battle-image"],undefined);
  assert.match(player,/announcement:\s*"\+a\.id/);
  assert.match(admin,/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2"><\/script>\s*<script>/);
  console.log("PASS: appearance editor loads eleven image slots, rejects unsafe URL, saves only appearance settings; announcements publish/remove; player theme applies/resets; admin script loads separately.");
})().catch(e=>{console.error(e);process.exitCode=1});

