const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),{webcrypto}=require("node:crypto");
const root=path.join(__dirname,".."),source=fs.readFileSync(path.join(root,"script.js"),"utf8");
const accountCode=source.slice(source.indexOf("const nexusAccountVault="),source.indexOf("function closeMenu()"));
const logoutCode=source.slice(source.indexOf("async function logout()"),source.indexOf("let dashboardReadyForUserId"));
const stalled=()=>new Promise(()=>{});
const quickTimeout=(fn,ms)=>setTimeout(fn,ms===0?0:10);
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.disabled=false;this.hidden=false;this.textContent="";}
 append(child){child.parent=this;this.children.push(child)} appendChild(child){this.append(child);return child}
 replaceChildren(){this.children=[]} setAttribute(k,v){this.attributes[k]=v}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this)}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const user={id:"a",email:"a@example.invalid",user_metadata:{name:"Alpha"}};
function fixture(overrides={}){
 const panel=new Element("section"), trigger=new Element("button"),button=new Element("button"), alerts=[],nav=[],authCalls=[],storage=new Map([["sb-test-auth-token","session"],["sb-test-auth-token-code-verifier","verifier"],["other-app","preserve"]]);
 const vault={summary:u=>({id:u.id,email:u.email,name:u.user_metadata.name}),same:(a,b)=>a.id===b.id,list:async()=>[],sync:async()=>true,remove:async()=>{},switchTo:async()=>"switched",...overrides.vault};
 const auth={onAuthStateChange:()=>{},getSession:async()=>({data:{session:{user}}}),signOut:async opts=>{authCalls.push(opts.scope);return{}},...overrides.auth};
 const ctx=vm.createContext({window:{NexusAccountVault:vault,supabase:{createClient:()=>({auth:{}})}},db:{auth},currentUser:user,nexusPasswordRecovery:false,SUPABASE_URL:"https://test.supabase.co",SUPABASE_KEY:"test",NEXUS_AUTH_STORAGE_KEY:"sb-test-auth-token",location:{origin:"https://example.invalid",reload:()=>nav.push("reload"),replace:url=>nav.push(url)},document:{getElementById:id=>id==="nexusAccountDropdown"?panel:trigger,createElement:tag=>new Element(tag),querySelector:()=>button},make:(tag,t,parent,cls)=>{const el=new Element(tag);el.textContent=t;el.className=cls;parent?.append(el);return el},sessionStorage:{removeItem:()=>{}},localStorage:{getItem:k=>storage.get(k)??null,removeItem:k=>storage.delete(k)},alert:t=>alerts.push(t),setTimeout:quickTimeout,clearTimeout,console});
 vm.runInContext(accountCode+logoutCode,ctx);return{ctx,panel,button,alerts,nav,authCalls,storage};
}
(async()=>{
 const blocked=fixture({vault:{list:stalled,remove:stalled}});
 const rendering=blocked.ctx.nexusDrawAccountMenu();
 assert(walk(blocked.panel).some(x=>x.textContent==="↪  Log Out"),"Logout is available before storage read");
 assert(walk(blocked.panel).some(x=>x.textContent==="+ Add Another Account"));
 await rendering;
 assert(walk(blocked.panel).some(x=>x.textContent==="Retry saved accounts"));
 assert(!walk(blocked.panel).some(x=>x.textContent==="Loading saved accounts…"));
 const loggingOut=blocked.ctx.logout();
 assert.deepEqual(blocked.authCalls,["local"],"Sign-out starts without waiting for saved-account removal");
 await loggingOut;assert.deepEqual(blocked.nav,["https://example.invalid/"]);assert(blocked.alerts.some(s=>s.includes("storage could not be cleared")));
 const offline=fixture({auth:{signOut:stalled}});await offline.ctx.logout();
 assert.equal(offline.storage.has("sb-test-auth-token"),false);assert.equal(offline.storage.has("sb-test-auth-token-code-verifier"),false);assert.equal(offline.storage.get("other-app"),"preserve");
 assert(offline.alerts.some(s=>s.includes("Server sign-out could not be confirmed")));assert.deepEqual(offline.nav,["https://example.invalid/"]);
 const switchOK=fixture();await switchOK.ctx.nexusSwitchAccount({id:"b"});assert.deepEqual(switchOK.nav,["reload"]);
 const switchHang=fixture({vault:{switchTo:stalled}});await switchHang.ctx.nexusSwitchAccount({id:"b"});assert.deepEqual(switchHang.nav,["reload"]);assert(switchHang.alerts.some(s=>s.includes("took too long")));
 const retry=fixture({vault:{switchTo:async()=>"retry"}});await retry.ctx.nexusSwitchAccount({id:"b"});assert.deepEqual(retry.nav,[]);assert.equal(vm.runInContext("nexusAccountBusy",retry.ctx),false);
 // Simulate a browser that never finishes opening IndexedDB; a failed open must
 // release the serialized queue and allow another attempt rather than hang forever.
 let opens=0;
 const vaultCtx=vm.createContext({window:{},crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,Date,JSON,localStorage:{removeItem(){}},indexedDB:{open(){opens++;return{}}},setTimeout:quickTimeout,clearTimeout});
 vm.runInContext(fs.readFileSync(path.join(root,"account-vault.js"),"utf8"),vaultCtx);
 await assert.rejects(vaultCtx.window.NexusAccountVault.list(),/too long/);
 await assert.rejects(vaultCtx.window.NexusAccountVault.remove("a"),/too long/);assert.equal(opens,2);
 console.log("PASS: storage hang recovery, immediate logout, bounded switch/retry, local-only fallback and isolated session storage.");
})().catch(error=>{console.error(error);process.exitCode=1});