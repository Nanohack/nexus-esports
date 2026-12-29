const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const script=fs.readFileSync("script.js","utf8"),workerCode=fs.readFileSync("sw.js","utf8");
class Node{
  constructor(tag,text,parent){this.tag=tag;this.textContent=text;this.parent=parent;this.children=[];if(parent)parent.children.push(this)}
  setAttribute(k,v){this[k]=v}
}
const root=new Node("root",""),walk=n=>[n,...n.children.flatMap(walk)];
let subscription=null,counter=0;const rows=new Map(),local=new Map(),alerts=[],requests=[];
const manager={
  getSubscription:async()=>subscription,
  subscribe:async opts=>{
    const endpoint="https://fcm.googleapis.com/fcm/send/mock-"+(++counter);
    subscription={endpoint,options:{applicationServerKey:opts.applicationServerKey},toJSON:()=>({endpoint,keys:{p256dh:"x",auth:"y"}}),unsubscribe:async()=>{subscription=null;return true}};
    return subscription;
  }
};
const swReg={pushManager:manager};
const navigator={serviceWorker:{register:async()=>swReg,ready:Promise.resolve(swReg),getRegistration:async()=>swReg}};
const Notification={permission:"default",requestPermission:async()=>{Notification.permission="granted";return "granted"}};
const query=()=>{
  let filters={},op="";
  return {select(){return this},eq(k,v){filters[k]=v;return this},maybeSingle:async()=>({data:rows.get(filters.endpoint)?.user_id===filters.user_id?{endpoint:filters.endpoint}:null,error:null}),upsert:async row=>{rows.set(row.endpoint,row);return{error:null}},delete(){op="delete";return this},then(resolve){if(op==="delete"&&rows.get(filters.endpoint)?.user_id===filters.user_id)rows.delete(filters.endpoint);resolve({error:null})}};
};
const ctx=vm.createContext({console,Uint8Array,atob,window:{Notification,PushManager:{}},Notification,navigator,currentUser:{id:"test-a"},settings:{vapid_public:"AQID"},localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},document:{getElementById:id=>walk(root).find(n=>n.id===id)},make:(t,txt,p,c)=>new Node(t,txt,p),alert:t=>alerts.push(t),db:{from:query,auth:{getSession:async()=>({data:{session:{access_token:"mock-token"}}})}},fetch:async(url,opts)=>{requests.push({url,opts});return{ok:true,json:async()=>({accepted:true})}}});
vm.runInContext(script.slice(script.indexOf("let playerPushTask"),script.indexOf("function maybeShowNotificationPrompt")),ctx);
(async()=>{
  ctx.renderPhoneAlertControls(root);
  const enable=walk(root).find(n=>n.textContent==="Enable / repair"),test=walk(root).find(n=>n.textContent==="Send test alert"),disable=walk(root).find(n=>n.textContent==="Turn off"),status=walk(root).find(n=>n.role==="status");
  await test.onclick();assert.match(status.textContent,/Enable phone notifications first/);assert.equal(requests.length,0);
  await enable.onclick();assert.equal(Notification.permission,"granted");assert.equal(rows.size,1);assert.match(alerts.at(-1),/enabled/);
  const original=subscription.endpoint;await enable.onclick();assert.notEqual(subscription.endpoint,original);assert.equal(rows.size,1);
  await test.onclick();assert.equal(requests[0].url,"/api/player-push-test");assert.equal(JSON.parse(requests[0].opts.body).endpoint,subscription.endpoint);assert.match(status.textContent,/Test accepted/);
  await disable.onclick();assert.equal(rows.size,0);assert.equal(subscription,null);assert.match(status.textContent,/Off on this device/);
  await test.onclick();assert.equal(requests.length,1);
  const handlers={},shown=[],opened=[];
  const sw=vm.createContext({self:{addEventListener:(n,fn)=>handlers[n]=fn,registration:{showNotification:async(title,opts)=>shown.push({title,opts})}},clients:{openWindow:async url=>opened.push(url)}});
  vm.runInContext(workerCode,sw);
  let pending;
  handlers.push({data:{json:()=>({title:"Test",body:"Test body",url:"/?page=notifications",tag:"test"})},waitUntil:p=>pending=p});await pending;assert.equal(shown[0].title,"Test");assert.equal(shown[0].opts.data.url,"/?page=notifications");
  handlers.notificationclick({notification:{close(){},data:{url:"/?page=notifications"}},waitUntil:p=>pending=p});await pending;assert.equal(opened[0],"/?page=notifications");
  handlers.notificationclick({notification:{close(){},data:{url:"https://example.invalid/"}},waitUntil:p=>pending=p});await pending;assert.equal(opened[1],"/");
  console.log("PASS: simulated phone permissions, subscription renew/upsert, test request, turn-off, service worker notification and safe click routes");
})().catch(e=>{console.error(e);process.exitCode=1});
