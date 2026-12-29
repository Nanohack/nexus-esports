const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {transformSync}=require('@babel/core');
function load(file,mocks){
  const code=transformSync(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{filename:file,babelrc:false,configFile:false,plugins:['@babel/plugin-transform-modules-commonjs']}).code;
  const m={exports:{}};
  new Function('require','module','exports',code)(name=>{if(!(name in mocks))throw Error('Unexpected import '+name);return mocks[name];},m,m.exports);
  return m.exports;
}
function storageFixture(){
  const values=new Map();let fail=false;
  const SecureStore={WHEN_UNLOCKED_THIS_DEVICE_ONLY:'device-only',getItemAsync:async k=>values.get(k)??null,setItemAsync:async(k,v)=>{if(fail&&!k.endsWith('.pointer'))throw Error('disk failure');values.set(k,v)},deleteItemAsync:async k=>values.delete(k)};
  const result=load('src/client.js',{'react-native-url-polyfill/auto':{},'expo-secure-store':SecureStore,'react-native':{AppState:{addEventListener(){}}},'@supabase/supabase-js':{createClient:(u,k,c)=>({config:c,auth:{}})}});
  return {storage:result.secureStorage,values,setFail:v=>fail=v,db:result.db};
}
test('secure session storage round-trip, replacement and cleanup',async()=>{
  const {storage,values,db}=storageFixture();
  assert.equal(db.config.auth.flowType,'pkce');assert.equal(db.config.auth.detectSessionInUrl,false);
  const a='token:'.repeat(2000);
  await storage.setItem('session',a);assert.equal(await storage.getItem('session'),a);assert(values.size>2);
  await storage.setItem('session','new-token');assert.equal(await storage.getItem('session'),'new-token');assert.equal(values.size,2);
  await storage.removeItem('session');assert.equal(await storage.getItem('session'),null);assert.equal(values.size,0);
});
test('failed secure-storage write keeps previous stored session',async()=>{
  const {storage,values,setFail}=storageFixture();await storage.setItem('session','old-token');
  setFail(true);await assert.rejects(storage.setItem('session','new-token'),/disk failure/);assert.equal(await storage.getItem('session'),'old-token');assert.equal(values.size,2);
  values.set('session.pointer','{"bad":true}');assert.equal(await storage.getItem('session'),null);
});
function pushFixture({os='android',physical=true,project='project-id',permission='granted',request='granted'}={}){
  const records=[],values=new Map();let failWrite=false,currentToken='ExponentPushToken[mock]';const secureStorage={getItem:async k=>values.get(k)||null,setItem:async(k,v)=>{if(failWrite)throw Error('disk write failed');values.set(k,v)},removeItem:async k=>values.delete(k)};
  const db={from:table=>({upsert:async(row,options)=>{records.push({type:'upsert',table,row,options});return{data:null,error:null};},delete:()=>{const filters=[];const chain={eq:(key,value)=>{filters.push([key,value]);return chain;},then:(resolve)=>{records.push({type:'delete',table,filters});return Promise.resolve({data:null,error:null}).then(resolve);}};return chain;}})};
  const Notifications={setNotificationHandler(){},AndroidImportance:{HIGH:4},setNotificationChannelAsync:async(name)=>records.push({type:'channel',name}),getPermissionsAsync:async()=>({status:permission}),requestPermissionsAsync:async()=>({status:request}),getExpoPushTokenAsync:async()=>({data:currentToken})};
  const mod=load('src/push.js',{'expo-notifications':Notifications,'expo-device':{isDevice:physical},'expo-constants':{expoConfig:project?{extra:{eas:{projectId:project}}}:{}},'react-native':{Platform:{OS:os}},'./client':{db,secureStorage,unwrap:r=>{if(r.error)throw r.error;return r.data;}}});
  return {mod,records,values,setToken:t=>{currentToken=t},failStorage:()=>{failWrite=true}};
}
for(const os of ['android','ios'])test(os+': native push stores and disables only the selected user token',async()=>{
  const {mod,records,values}=pushFixture({os});
  await mod.registerNativeAlerts({id:'A'});await mod.registerNativeAlerts({id:'B'});
  assert.equal(records.filter(r=>r.type==='channel').length,os==='android'?2:0);
  assert.deepEqual(records.filter(r=>r.type==='upsert').map(r=>r.row.user_id),['A','B']);
  assert(values.has('nexus-native-push-A'));assert(values.has('nexus-native-push-B'));
  await mod.disableNativeAlerts({id:'A'});assert(!values.has('nexus-native-push-A'));assert(values.has('nexus-native-push-B'));
  assert.deepEqual(records.find(r=>r.type==='delete').filters,[['user_id','A'],['expo_token','ExponentPushToken[mock]']]);
});
test('push cannot enable without credentials, permission or physical phone',async()=>{
  for(const [options,message] of [[{physical:false},/physical phone/],[{project:''},/pending app build credentials/],[{permission:'denied',request:'denied'},/Allow notifications/]]){const {mod,records}=pushFixture(options);await assert.rejects(mod.registerNativeAlerts({id:'A'}),message);assert(!records.some(x=>x.type==='upsert'));}
});

test('rotated push token removes only the old token of the current account',async()=>{
  const {mod,records,values,setToken}=pushFixture();
  await mod.registerNativeAlerts({id:'A'});await mod.registerNativeAlerts({id:'B'});
  setToken('ExponentPushToken[new]');await mod.registerNativeAlerts({id:'A'});
  assert.deepEqual(records.find(r=>r.type==='delete').filters,[['user_id','A'],['expo_token','ExponentPushToken[mock]']]);
  assert.equal(values.get('nexus-native-push-A'),'ExponentPushToken[new]');assert.equal(values.get('nexus-native-push-B'),'ExponentPushToken[mock]');
});
test('local opt-in write failure revokes the new remote registration',async()=>{
  const {mod,records,values,failStorage}=pushFixture();failStorage();
  await assert.rejects(mod.registerNativeAlerts({id:'A'}),/disk write failed/);
  assert.deepEqual(records.find(r=>r.type==='delete').filters,[['user_id','A'],['expo_token','ExponentPushToken[mock]']]);
  assert(!values.has('nexus-native-push-A'));
});
