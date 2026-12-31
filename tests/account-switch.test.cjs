const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const {webcrypto}=require("node:crypto");
// Minimal IndexedDB request/transaction simulator using real WebCrypto. The optional
// account-switch.browser.cjs suite exercises the same flow against real browser IDB.
const stores=new Map();
const request=fn=>{const req={};setImmediate(()=>{try{req.result=fn();req.onsuccess?.();}catch(error){req.error=error;req.onerror?.();}});return req;};
const database={
 createObjectStore:name=>stores.set(name,new Map()),
 transaction(name){
   const map=stores.get(name),tx={};let pending=0;
   function op(fn){pending++;return request(()=>{const result=fn();pending--;setImmediate(()=>{if(!pending)tx.oncomplete?.();});return result;});}
   tx.objectStore=()=>({get:key=>op(()=>map.get(key)),getAll:()=>op(()=>[...map.values()]),put:(value,key=value.id)=>op(()=>map.set(key,value)),add:(value,key)=>op(()=>map.set(key,value)),delete:key=>op(()=>map.delete(key))});
   return tx;
 }
};
const legacy=new Map([["nexus-saved-accounts-v1","old duplicate display entries"]]);
const context=vm.createContext({window:{},indexedDB:{open:()=>{const req={};setImmediate(()=>{req.result=database;if(!stores.size)req.onupgradeneeded();req.onsuccess();});return req;}},crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,localStorage:{removeItem:k=>legacy.delete(k)},Date,JSON,setTimeout,clearTimeout});
vm.runInContext(fs.readFileSync(path.join(__dirname,"../account-vault.js"),"utf8"),context);
const vault=context.window.NexusAccountVault;
const user=(id,email)=>({id,email,user_metadata:{name:id}});
const a=user("a","Alpha@example.invalid"),b=user("b","beta@example.invalid"),duplicate=user("a2"," ALPHA@example.invalid "),c=user("c","charlie@example.invalid");
const users={a,b,a2:duplicate,c};
const session=(u,rev=1)=>({user:u,refresh_token:"test-refresh-"+u.id+"-"+rev,access_token:"test-access-"+u.id+"-"+rev,expires_at:100+rev});
const ids=async()=>Array.from(await vault.list(),r=>r.id).sort();
(async()=>{
 assert.deepEqual(await ids(),[]);assert(!legacy.size);
 assert.equal(await vault.sync(session(a)),false);assert.deepEqual(await ids(),[]);
 await vault.save(session(a));await vault.save(session(a));assert.deepEqual(await ids(),["a"]);
 assert.equal(await vault.sync(session(b)),false);assert.deepEqual(await ids(),["a"]);
 await vault.save(session(b));assert.deepEqual(await ids(),["a","b"]);
 let active=session(b),activeCalls=0,refreshCalls=0;
 const activeAuth={getSession:async()=>({data:{session:active}}),setSession:async({access_token,refresh_token})=>{
   activeCalls++;const [,,,rev]=refresh_token.split("-"),id=refresh_token.split("-")[2];assert.equal(access_token,"test-access-"+id+"-"+rev);active=session(users[id],Number(rev));return {data:{user:active.user,session:active}};
 }};
 const validationAuth={refreshSession:async({refresh_token})=>{
   refreshCalls++;const [,,id,rev]=refresh_token.split("-");if(id==="c")return {error:{status:400},data:{}};
   const result=session(users[id],Number(rev)+1);return {data:{session:result,user:result.user}};
 }};
 for(const id of ["a","b","a","b"]) {
   assert.equal(await vault.switchTo(id,active.user.id,activeAuth,validationAuth),"switched");
   assert.equal(active.user.id,id);
 }
 assert.equal(activeCalls,4);assert.equal(refreshCalls,4);
 assert.equal(await vault.switchTo("b","b",activeAuth,validationAuth),"active");assert.equal(refreshCalls,4);
 await vault.save(session(duplicate));assert.deepEqual(await ids(),["a2","b"]);
 assert(vault.same(a,duplicate));
 await vault.save(session(c));assert.equal(await vault.switchTo("c","b",activeAuth,validationAuth),"expired");assert.equal(active.user.id,"b");assert.deepEqual(await ids(),["a2","b"]);
 assert.equal(await vault.switchTo("a2","b",activeAuth,{refreshSession:async()=>({error:{status:503},data:{}})}),"retry");assert.deepEqual(await ids(),["a2","b"]);
 await vault.remove("a2");assert.equal(await vault.sync(session(duplicate)),false);assert.deepEqual(await ids(),["b"]);
 const raw=stores.get("accounts").get("b"),key=stores.get("keys").get("device");
 assert.equal(key.extractable,false);assert.equal(raw.cipher.byteLength>0,true);assert(!JSON.stringify(raw).includes("test-refresh"));assert(!("refresh_token" in (await vault.list())[0]));assert.equal(vault.restore,undefined);
 console.log("PASS: account consent, duplicate IDs and normalized email, repeated switches, expired and temporarily unavailable sessions, removal, isolated auth, real encrypted credential storage.");
})().catch(error=>{console.error(error);process.exitCode=1});
