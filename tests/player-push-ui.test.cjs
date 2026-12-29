const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const script=fs.readFileSync("script.js","utf8"),workerCode=fs.readFileSync("sw.js","utf8"),noticeWorker=fs.readFileSync("api/notice-worker.js","utf8");
const start=script.indexOf("let playerPushTask = null;"),end=script.indexOf("function maybeShowNotificationPrompt",start);
const pushCode=script.slice(start,end);
class Node{
  constructor(tag,text,parent){this.tag=tag;this.textContent=text;this.parent=parent;this.children=[];this.id="";if(parent)parent.children.push(this)}
  setAttribute(k,v){this[k]=v}
  replaceChildren(){this.children=[];this.textContent=""}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.isConnected=false}
}
const root=new Node("root",""),walk=n=>[n,...n.children.flatMap(walk)];
let subscription=null,counter=0,unsubscribeCount=0,registerGate=null;
const rows=new Map(),local=new Map(),alerts=[],requests=[];
let pushTestStatus=200;
const key=(endpoint,user)=>endpoint+"|"+user;
const manager={
  getSubscription:async()=>subscription,
  subscribe:async opts=>{
    const endpoint="https://fcm.googleapis.com/fcm/send/shared-device-"+(++counter);
    subscription={endpoint,options:{applicationServerKey:opts.applicationServerKey},toJSON:()=>({endpoint,keys:{p256dh:"x",auth:"y"}}),unsubscribe:async()=>{unsubscribeCount++;subscription=null;return true}};
    return subscription;
  }
};
const swReg={pushManager:manager};
const navigator={serviceWorker:{register:async()=>{if(registerGate){const gate=registerGate;registerGate=null;await gate;}return swReg;},ready:Promise.resolve(swReg),getRegistration:async()=>swReg}};
const Notification={permission:"default",requestPermission:async()=>{Notification.permission="granted";return "granted"}};
let ctx;
const query=()=>{
  let filters={},op="";
  return {
    select(){return this},
    eq(k,v){filters[k]=v;return this},
    maybeSingle:async()=>({data:rows.get(key(filters.endpoint,filters.user_id))||null,error:null}),
    upsert:async row=>{rows.set(key(row.endpoint,row.user_id),row);return{error:null}},
    delete(){op="delete";return this},
    then(resolve){
      if(op==="delete")rows.delete(key(filters.endpoint,filters.user_id));
      return Promise.resolve({data:null,error:null}).then(resolve);
    }
  };
};
ctx=vm.createContext({
  console,Uint8Array,atob,window:{Notification,PushManager:{}},Notification,navigator,
  currentUser:{id:"test-a",email:"a@example.invalid",user_metadata:{}},
  settings:{vapid_public:"AQID"},
  localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},
  document:{getElementById:id=>walk(root).find(n=>n.id===id)},
  make:(t,txt,p)=>new Node(t,txt,p),
  alert:t=>alerts.push(t),
  arenaCall:async()=>({username:ctx.currentUser.id==="test-a"?"nano_afridi":"pro_gamer"}),
  db:{from:query,auth:{getSession:async()=>({data:{session:{access_token:"mock-token"}}})}},
  fetch:async(url,opts)=>{
    requests.push({url,opts});
    const endpoint=JSON.parse(opts.body).endpoint;
    if(pushTestStatus===409){for(const [k,v] of rows)if(v.endpoint===endpoint)rows.delete(k);return{ok:false,status:409,json:async()=>({error:"Device subscription expired. Tap Enable / repair."})};}
    return{ok:true,status:200,json:async()=>({accepted:true})};
  }
});
vm.runInContext(pushCode,ctx);
(async()=>{
  ctx.renderPhoneAlertControls(root);
  assert.match(walk(root).map(n=>n.textContent).join(" "),/saved separately for each Nexus account/);
  const enable=walk(root).find(n=>n.textContent==="Enable / repair");
  const test=walk(root).find(n=>n.textContent==="Send test alert");
  const disable=walk(root).find(n=>n.textContent==="Turn off");
  const status=walk(root).find(n=>n.role==="status");
  await test.onclick();
  assert.match(status.textContent,/Enable phone notifications first/);
  assert.equal(requests.length,0);

  await enable.onclick();
  assert.equal(Notification.permission,"granted");
  assert.equal(rows.size,1);
  assert.match(alerts.at(-1),/enabled/);
  assert.match(alerts.at(-1),/Other accounts on this phone keep their own alerts/);
  const sharedEndpoint=subscription.endpoint;
  assert.equal(rows.get(key(sharedEndpoint,"test-a")).account_label,"nano_afridi");

  ctx.currentUser={id:"test-b",email:"b@example.invalid",user_metadata:{}};
  await enable.onclick();
  assert.equal(subscription.endpoint,sharedEndpoint);
  assert.equal(unsubscribeCount,0);
  assert.equal(rows.size,2);
  assert.equal(rows.get(key(sharedEndpoint,"test-a")).account_label,"nano_afridi");
  assert.equal(rows.get(key(sharedEndpoint,"test-b")).account_label,"pro_gamer");

  await test.onclick();
  assert.equal(requests[0].url,"/api/player-push-test");
  assert.equal(JSON.parse(requests[0].opts.body).endpoint,sharedEndpoint);
  assert.match(status.textContent,/Test accepted/);

  await disable.onclick();
  assert.equal(rows.size,1);
  assert.ok(rows.has(key(sharedEndpoint,"test-a")));
  assert.equal(subscription.endpoint,sharedEndpoint);
  assert.equal(unsubscribeCount,0);
  assert.match(status.textContent,/Off for this account/);

  ctx.currentUser={id:"test-a",email:"a@example.invalid",user_metadata:{}};
  assert.equal(await ctx.syncPlayerPush(false),true);
  assert.equal(rows.size,1);
  assert.equal(subscription.endpoint,sharedEndpoint);
  ctx.currentUser={id:"test-b",email:"b@example.invalid",user_metadata:{}};
  assert.equal(await ctx.syncPlayerPush(false),false);
  assert.equal(rows.size,1);

  ctx.currentUser={id:"test-a",email:"a@example.invalid",user_metadata:{}};
  pushTestStatus=409;
  await test.onclick();
  const expiredEndpoint=subscription.endpoint;
  assert.equal(local.get("nexus-push-expired:"+expiredEndpoint),"1");
  assert.equal(rows.size,0);
  await enable.onclick();
  assert.notEqual(subscription.endpoint,expiredEndpoint);
  assert.equal(unsubscribeCount,1);
  assert.equal(rows.size,1);
  assert.ok(rows.has(key(subscription.endpoint,"test-a")));

  // Turning off while a registration is in flight must preserve the opt-out flag.
  ctx.currentUser={id:"test-e",email:"e@example.invalid",user_metadata:{}};
  let releaseDisableRegister;
  registerGate=new Promise(resolve=>releaseDisableRegister=resolve);
  const accountE=ctx.syncPlayerPush(false);
  await Promise.resolve();
  const disableE=ctx.disablePlayerPush();
  releaseDisableRegister();
  const [resultE,resultDisableE]=await Promise.allSettled([accountE,disableE]);
  assert.equal(resultE.status,"fulfilled");
  assert.equal(resultDisableE.status,"fulfilled");
  assert.equal(rows.has(key(subscription.endpoint,"test-e")),false);
  assert.equal(local.get("nexus-push-off:test-e"),"1");
  assert.ok(rows.has(key(subscription.endpoint,"test-a")));

  // Account B must still be registered if it signs in while account A's
  // service-worker registration is in flight.
  ctx.currentUser={id:"test-c",email:"c@example.invalid",user_metadata:{}};
  let releaseRegister;
  registerGate=new Promise(resolve=>releaseRegister=resolve);
  const accountC=ctx.syncPlayerPush(false);
  await Promise.resolve();
  ctx.currentUser={id:"test-d",email:"d@example.invalid",user_metadata:{}};
  const accountD=ctx.syncPlayerPush(false);
  releaseRegister();
  const [resultC,resultD]=await Promise.allSettled([accountC,accountD]);
  assert.equal(resultC.status,"rejected");
  assert.equal(resultD.status,"fulfilled");
  assert.equal(rows.has(key(subscription.endpoint,"test-c")),false);
  assert.equal(rows.has(key(subscription.endpoint,"test-d")),true);
  assert.ok(rows.has(key(subscription.endpoint,"test-a")));
  assert.match(script,/pending\.userId===userId/);
  assert.match(script,/pending\.promise\.catch/);
  // Social notifications are sent only to subscriptions mapped to the recipient.
  assert.match(noticeWorker,/\.in\("user_id",users\)/);
  assert.match(noticeWorker,/d\.user_id/);
  assert.match(noticeWorker,/account_label/);

  const logout=script.match(/async function logout\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(logout);
  assert.doesNotMatch(logout[1],/disablePlayerPush|unsubscribe/);
  assert.match(script,/notificationFor\.toLowerCase\(\)===openingUserId\.toLowerCase\(\)/);

  const handlers={},shown=[],opened=[];
  const sw=vm.createContext({
    self:{addEventListener:(n,fn)=>handlers[n]=fn,registration:{showNotification:async(title,opts)=>shown.push({title,opts})}},
    clients:{openWindow:async url=>opened.push(url)}
  });
  vm.runInContext(workerCode,sw);
  const accountId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  let pending;
  handlers.push({data:{json:()=>({title:"New follower · @pro_gamer",body:"Someone followed you",url:"/?page=notifications",tag:"follow-b",user_id:accountId,account_label:"pro_gamer"})},waitUntil:p=>pending=p});
  await pending;
  assert.equal(shown[0].title,"New follower · @pro_gamer");
  assert.equal(shown[0].opts.data.user_id,accountId);
  handlers.notificationclick({notification:{close(){},data:shown[0].opts.data},waitUntil:p=>pending=p});
  await pending;
  assert.equal(opened[0],"/?page=notifications&nexus_for="+accountId+"&nexus_account=pro_gamer");
  handlers.notificationclick({notification:{close(){},data:{url:"https://evil.invalid/"}},waitUntil:p=>pending=p});
  await pending;
  assert.equal(opened[1],"/");
  console.log("PASS: two accounts share one phone subscription, keep separate mappings, account-specific turn-off, labeled push and account-aware notification click");
})().catch(e=>{console.error(e);process.exitCode=1});
