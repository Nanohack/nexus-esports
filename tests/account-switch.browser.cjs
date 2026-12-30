// Run with Playwright installed: node tests/account-switch.browser.cjs
// Local mock Auth transport, real Chromium IndexedDB/WebCrypto and account-menu code.
const assert=require("node:assert/strict"),fs=require("node:fs"),http=require("node:http"),path=require("node:path");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,".."),source=fs.readFileSync(path.join(root,"script.js"),"utf8");
const accountCode=source.slice(source.indexOf("const nexusAccountVault="),source.indexOf("function closeMenu()"));
const fixture=`<!doctype html><meta charset="utf-8"><button id="nexusAccountTrigger">Accounts</button><section id="nexusAccountDropdown" hidden></section>
<script src="/account-vault.js"></script><script>
const SUPABASE_URL="https://example.invalid",SUPABASE_KEY="test";
let nexusPasswordRecovery=false;
function make(tag,text,parent,cls){const el=document.createElement(tag);el.textContent=text;el.className=cls||"";parent.append(el);return el;}
function closeMenu(){}function openProfile(){}
const users={
 a:{id:"a",email:"Alpha@example.invalid",user_metadata:{name:"Alpha"}},
 b:{id:"b",email:"beta@example.invalid",user_metadata:{name:"Beta"}},
 a2:{id:"a2",email:"  ALPHA@EXAMPLE.INVALID  ",user_metadata:{name:"Alpha new"}},
 c:{id:"c",email:"charlie@example.invalid",user_metadata:{name:"Charlie"}}
};
const callbacks=[];
function sample(id,rev=1){return {user:users[id],access_token:"mock-access-"+id+"-"+rev,refresh_token:"mock-refresh-"+id+"-"+rev,expires_at:1000+rev};}
let active=JSON.parse(sessionStorage.getItem("mock-active")||"null"),currentUser=active?.user||null;
window.oauthCalls=0;window.alerts=[];window.alert=message=>alerts.push(message);
function emit(event,session){callbacks.forEach(fn=>fn(event,session))}
function setActive(session){active=session;currentUser=session.user;sessionStorage.setItem("mock-active",JSON.stringify(session));emit("SIGNED_IN",session);}
window.mockLogin=id=>{nexusResetSaveChoice();setActive(sample(id));};
const db={auth:{getSession:async()=>({data:{session:active}}),onAuthStateChange:fn=>callbacks.push(fn),
  signInWithOAuth:async()=>{oauthCalls++;return {}},
  setSession:async tokens=>{let id=tokens.refresh_token.split("-")[2],rev=Number(tokens.refresh_token.split("-")[3]);const session=sample(id,rev);setActive(session);return {data:{session,user:session.user}};}
}};
window.supabase={createClient:(_,__,options)=>{if(options.auth.persistSession!==false)throw Error("Not isolated");return {auth:{refreshSession:async({refresh_token})=>{
 const [, ,id,rev]=refresh_token.split("-");
 if(id==="c")return {error:{status:400},data:{}};
 const session=sample(id,Number(rev)+1);return {data:{session,user:session.user}};
}}}}};
</script><script>${accountCode}
document.getElementById("nexusAccountTrigger").onclick=nexusAccountSwitcher;
if(active)emit("INITIAL_SESSION",active);
</script>`;
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==="/account-vault.js"){res.setHeader("Content-Type","application/javascript");res.end(fs.readFileSync(path.join(root,"account-vault.js")));}else{res.setHeader("Content-Type","text/html");res.end(fixture);}});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:["--no-sandbox"]});
 try{
   const page=await browser.newPage({viewport:{width:390,height:844}});await page.goto("http://127.0.0.1:"+server.address().port);
   const list=()=>page.evaluate(()=>NexusAccountVault.list());
   const login=id=>page.evaluate(id=>mockLogin(id),id);
   const save=()=>page.getByRole("button",{name:"Save Account",exact:true}).click();
   const dialog=page.getByRole("dialog");
   await page.evaluate(()=>localStorage.setItem("nexus-saved-accounts-v1",JSON.stringify([{id:"fake"},{id:"fake"}])));
   await login("a");await dialog.waitFor();assert.equal((await list()).length,0);await save();await dialog.waitFor({state:"hidden"});
   assert.deepEqual((await list()).map(a=>a.id),["a"]);
   assert.equal(await page.evaluate(()=>localStorage.getItem("nexus-saved-accounts-v1")),null);
   await login("b");await dialog.waitFor();await page.getByRole("button",{name:"Not Now",exact:true}).click();await dialog.waitFor({state:"hidden"});
   assert.deepEqual((await list()).map(a=>a.id),["a"]);
   await page.getByRole("button",{name:"Accounts",exact:true}).click();
   await page.getByRole("button",{name:"Save This Account",exact:true}).click();await dialog.waitFor();await save();await dialog.waitFor({state:"hidden"});
   assert.equal((await list()).length,2);
   const switchTo=async id=>{
     await page.getByRole("button",{name:"Accounts",exact:true}).click();
     const row=page.locator(".nexus-menu-account-row").filter({hasText:id==="a"?"Alpha":"Beta"});
     await Promise.all([page.waitForEvent("load"),row.getByRole("button",{name:"Switch",exact:true}).click()]);
     await page.waitForFunction(id=>currentUser?.id===id,id);
     assert.equal(await page.evaluate(()=>oauthCalls),0);
   };
   await switchTo("a");await switchTo("b");await switchTo("a");
   await page.reload();await page.waitForFunction(()=>currentUser?.id==="a");
   assert.equal(await dialog.count(),0);
   await page.getByRole("button",{name:"Accounts",exact:true}).click();
   await page.locator(".nexus-menu-account-row").waitFor();assert.equal(await page.locator(".nexus-menu-account-row").count(),1);
   assert.match(await page.locator(".nexus-menu-active").innerText(),/Alpha/);
   await page.getByRole("button",{name:"Accounts",exact:true}).click();
   await login("a2");await dialog.waitFor();await save();await dialog.waitFor({state:"hidden"});
   assert.deepEqual((await list()).map(a=>a.id).sort(),["a2","b"]);
   await login("c");await dialog.waitFor();await save();await dialog.waitFor({state:"hidden"});
   await login("b");await page.getByRole("button",{name:"Accounts",exact:true}).click();
   await page.locator(".nexus-menu-account-row").filter({hasText:"Charlie"}).getByRole("button",{name:"Switch"}).click();
   await page.waitForFunction(()=>alerts.some(x=>x.includes("expired")));
   assert.equal(await page.evaluate(()=>currentUser.id),"b");
   assert.deepEqual((await list()).map(a=>a.id).sort(),["a2","b"]);
   await page.locator(".nexus-menu-account-row").filter({hasText:"Alpha new"}).getByRole("button",{name:/Remove/}).click();
   await page.waitForFunction(async()=> (await NexusAccountVault.list()).length===1);
   const secure=await page.evaluate(async()=>{
     const db=await new Promise((resolve,reject)=>{let req=indexedDB.open("nexus-account-vault-v2",1);req.onsuccess=()=>resolve(req.result);req.onerror=reject});
     const get=(store,key)=>new Promise(resolve=>{const req=db.transaction(store).objectStore(store).get(key);req.onsuccess=()=>resolve(req.result)});
     const row=await get("accounts","b"),key=await get("keys","device");db.close();
     return {encrypted:row.cipher instanceof ArrayBuffer,extractable:key.extractable,plainCredential:JSON.stringify(row).includes("mock-refresh"),restoreExposed:typeof NexusAccountVault.restore!=="undefined"};
   });
   assert.deepEqual(secure,{encrypted:true,extractable:false,plainCredential:false,restoreExposed:false});
   console.log("PASS: browser consent, decline, save later, repeated A/B switch, reload, active filtering, normalized email dedupe, legacy cleanup, expired session isolation, removal and encrypted credential storage.");
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exit(1)});
