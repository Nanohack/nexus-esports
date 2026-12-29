const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const React=require('react');
const {act,create}=require('react-test-renderer');
const {transformSync}=require('@babel/core');
global.IS_REACT_ACT_ENVIRONMENT=true;
const source=transformSync(fs.readFileSync(path.join(__dirname,'../App.js'),'utf8'),{filename:'App.js',babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
const pause=(ms=0)=>new Promise(r=>setTimeout(r,ms));
const fixtureUser={id:'test-user-a',email:'alice@example.test',user_metadata:{display_name:'Alice',free_fire_uid:'123456'},app_metadata:{provider:'email'}};
const player={player_id:'player-2',alias:'Nova',username:'nova',player_code:'NEXUS-0002',followers:150,is_following:false,following_count:2};
const own={alias:'Alice',username:'alice',player_code:'NEXUS-0001',stats:{xp:320,wins:1},following:2,followers:3,visible:true};
const free={id:'free-event',name:'Free practice match',mode:'Solo',match_date:new Date(Date.now()+3600000).toISOString(),entry_fee:0,prize:0,deleted:false};
const paid={...free,id:'paid-event',name:'Paid event must not appear',entry_fee:200,prize:500};
const notice={id:'follow-1',kind:'follow',title:'Nova followed you',body:'New follower',created_at:new Date().toISOString()};
function setup(os,googleSuccess=false,preview=false){
  let session=null, authListener, notificationListener, backListener, following=false, squadState=null;
  const calls=[], alerts=[], saved=new Map([['nexus-saved-native-accounts',JSON.stringify([{id:'test-old',name:'Saved player',hint:'sa•••@example.test',provider:'email'}])]]);
  const record=(type,details)=>calls.push({type,details});
  const good=data=>({data,error:null});
  const bad=(code,message)=>({data:null,error:{code,message}});
  const emit=user=>{session=user?{user}:null;authListener?.(user?'SIGNED_IN':'SIGNED_OUT',session);};
  const subscription={remove(){}};
  const auth={
    getSession:async()=>good({session}),
    onAuthStateChange:cb=>{authListener=cb;return {data:{subscription:{unsubscribe(){authListener=null;}}}}},
    signInWithPassword:async x=>{record('password',x);emit(fixtureUser);return good({session})},
    signUp:async x=>{record('signup',x);return good({session:null})},
    signInWithOAuth:async x=>{record('google',x);return good({url:'https://auth.example.test/google'})},
    exchangeCodeForSession:async code=>{record('exchange',code);emit(fixtureUser);return good({session})},
    signInWithIdToken:async x=>{record('apple',x);emit(fixtureUser);return good({session})},
    updateUser:async x=>{record('updateUser',x);return good({user:fixtureUser})},
    signOut:async x=>{record('signOut',x);emit(null);return good(null)}
  };
  const chain=table=>{
    const q={select(){return q},eq(){return q},or(){return q},order(){return q},limit(){return q},maybeSingle:async()=>good(null),
      insert:async row=>{record('insert:'+table,row);return good(null)},then:(resolve,reject)=>Promise.resolve(good([])).then(resolve,reject)};
    return q;
  };
  const db={auth,from:chain,rpc:async(name,arg)=>{record('rpc:'+name,arg);return bad('PGRST202','Function missing')},
    channel(){const q={on(){return q},subscribe(){return q}};return q;},removeChannel(){},
    functions:{invoke:async(name,arg)=>{record('function:'+name,arg);return good({answer:'Mock Nexus answer'});}}};
  const client={db,unwrap:r=>{if(r.error)throw r.error;return r.data;},
    secureStorage:{getItem:async k=>saved.get(k)||null,setItem:async(k,v)=>{saved.set(k,v)},removeItem:async k=>saved.delete(k)},
    fetchTournaments:async()=>[free,paid],fetchEntries:async()=>[],fetchNotices:async()=>[notice],
    arena:async(action,args)=>{record('arena:'+action,args);if(action==='profile')return own;if(action==='social_search')return {rows:[player,{...player,player_id:'hidden',alias:'Private hidden',private:true,followers:999}],teams:[]};if(action==='social_profile')return {...player,is_following:following};if(action==='follow'){following=args.on;return true;}if(action==='social_connections')return {rows:[]};return {};},
    squad:async(action,args)=>{record('squad:'+action,args);if(action==='create')squadState={name:args.p_name,members:[{user_id:fixtureUser.id,name:args.p_game_name,uid:args.p_game_uid}],captain:fixtureUser.id,invite_code:'mock-code'};return squadState;}};
  const rn=Object.fromEntries(['ActivityIndicator','Image','KeyboardAvoidingView','Pressable','RefreshControl','ScrollView','Switch','Text','TextInput','View'].map(x=>[x,x]));
  Object.assign(rn,{Platform:{OS:os},StyleSheet:{create:x=>x},Alert:{alert:(...a)=>alerts.push(a)},AppState:{currentState:'active',addEventListener:()=>subscription},BackHandler:{addEventListener:(event,cb)=>{backListener=cb;return subscription}},Linking:{addEventListener:()=>subscription,getInitialURL:async()=>null},Share:{share:async()=>({})}});
  const mocks={'react':React,'react-native':rn,'react-native-safe-area-context':{SafeAreaView:'SafeAreaView',SafeAreaProvider:'SafeAreaProvider'},'expo-status-bar':{StatusBar:'StatusBar'},
    'expo-web-browser':{maybeCompleteAuthSession(){},openAuthSessionAsync:async(url,returnUrl)=>{record('oauth-browser',{url,returnUrl});return googleSuccess?{type:'success',url:returnUrl+'?code=mock-pkce-code'}:{type:'cancel'}}},
    'expo-apple-authentication':{isAvailableAsync:async()=>os==='ios',AppleAuthenticationButton:'AppleButton',AppleAuthenticationButtonType:{SIGN_IN:'SIGN_IN'},AppleAuthenticationButtonStyle:{WHITE:'WHITE'},AppleAuthenticationScope:{FULL_NAME:'name',EMAIL:'email'},signInAsync:async()=>({identityToken:'mock-token'})},
    'expo-crypto':{getRandomBytes:n=>new Uint8Array(n),digestStringAsync:async()=>'mock-hash',CryptoDigestAlgorithm:{SHA256:'sha256'}},
    'expo-notifications':{addNotificationResponseReceivedListener:cb=>{notificationListener=cb;return subscription}},
    './src/client':client,'./src/push':{registerNativeAlerts:async()=>{record('pushAttempt',os);throw Error('Push setup is pending app build credentials.');},disableNativeAlerts:async()=>{}},
    './src/logic.cjs':require('../src/logic.cjs'),'./assets/icon.png':1};
  const m={exports:{}};
  new Function('require','module','exports','process',source)(id=>{if(!(id in mocks))throw Error('Unexpected import '+id);return mocks[id];},m,m.exports,{env:{...process.env,EXPO_PUBLIC_LOCAL_PREVIEW:preview?'1':'0'}});
  return {App:m.exports.default,calls,alerts,saved,emit,notification:target=>notificationListener?.({notification:{request:{content:{data:{user_id:target}}}}}),back:()=>backListener?.()};
}
function strings(node){if(typeof node==='string'||typeof node==='number')return String(node);return (node.children||[]).map(strings).join('');}
function ui(root){
  const text=()=>strings(root.root);
  const press=async(label)=>{const items=root.root.findAllByType('Pressable').filter(n=>strings(n).includes(label)||n.props.accessibilityLabel===label);const exact=items.find(n=>strings(n)===label||n.props.accessibilityLabel===label)||items[0];assert(exact,'Missing button: '+label);assert(!exact.props.disabled,'Disabled button: '+label);await act(async()=>{await exact.props.onPress();await pause(0);});};
  const input=async(label,value)=>{const el=root.root.findAllByType('TextInput').find(n=>n.props.accessibilityLabel===label);assert(el,'Missing field: '+label);await act(async()=>{el.props.onChangeText(value);});};
  const toggle=async(label,value)=>{const el=root.root.findAllByType('Switch').find(n=>n.props.accessibilityLabel===label);assert(el,'Missing toggle: '+label);await act(async()=>{await el.props.onValueChange(value);});};
  return{press,input,toggle,text,has:label=>assert(text().includes(label),'Missing text: '+label),not:label=>assert(!text().includes(label),'Unexpected text: '+label)};
}
for(const os of ['android','ios']){
  test(os+': source-level player journey using mocked native APIs and database',async()=>{
    const x=setup(os);let root;await act(async()=>{root=create(React.createElement(x.App));await pause(5);});
    try{
      const u=ui(root);
      u.has('Welcome back');assert.equal(root.root.findAllByType('AppleButton').length,os==='ios'?1:0);
      await u.press('Continue with Google');assert.equal(x.calls.find(c=>c.type==='google').details.options.queryParams.prompt,'select_account');
      await u.press('Sign in');u.has('Enter your email and password.');
      await u.press('New player? Create account');u.has('Create a player account');
      await u.input('Email','alice@example.test');await u.input('Password','mock-password');await u.press('Sign up');
      assert(x.calls.some(c=>c.type==='signup'));assert(x.alerts.some(a=>a[0]==='Check your email'));
      await u.press('Already registered? Sign in');await u.press('Sign in');await act(async()=>{await pause(10);});
      u.has('WELCOME TO THE ARENA');u.has('Alice');u.not('Paid event must not appear');
      await u.press('Find tournaments');u.has('Free practice match');u.not('Paid event must not appear');
      await u.press('Free practice match');u.has('Register for free');
      await u.press('Submit registration');u.has('Enter each player name and numeric UID.');
      await u.input('Free Fire UID','123456');await u.input('Contact number','03001234567');
      await u.press('Submit registration');u.has('Free registration is awaiting server setup');assert(x.calls.some(c=>c.type==='rpc:nexus_native_register_free'));
      await u.press('Discover');await u.input('Search players or teams','@NoVA');await act(async()=>{await pause(350);});
      u.has('Nova');u.not('Private hidden');assert(x.calls.some(c=>c.type==='arena:social_search'&&c.details?.search==='nova'));
      await u.press('Nova');u.has('Follow');await u.press('Follow');u.has('Unfollow');assert(x.calls.some(c=>c.type==='arena:follow'&&c.details.on===true));
      await u.press('Unfollow');u.has('Follow');
      await u.press('Profile');await u.press('Edit profile');await u.input('Unique username','bad name');await u.press('Save profile');u.has('Username must have 3–30');
      await u.input('Unique username','Alice_New');await u.press('Save profile');assert(x.calls.some(c=>c.type==='arena:save_profile'&&c.details.username==='alice_new'));u.has('My profile');
      await u.press('Squad ›');await u.input('New squad name','Nexus Test');await u.press('Create squad');u.has('Nexus Test');assert(x.calls.some(c=>c.type==='squad:create'));
      await u.press('Inbox');u.has('Nova followed you');await u.toggle('Mobile alerts',true);u.has('Push setup is pending app build credentials.');
      await act(async()=>x.notification('different-account'));assert(x.alerts.some(a=>a[0]==='Another account'));
      await u.press('Profile');await u.press('AI ›');await u.input('Message','Hello Nexus');await u.press('Send');u.has('Mock Nexus answer');
      await u.press('Switch accounts');u.has('Saved player');await u.press('Log out');u.has('Welcome back');assert(x.calls.some(c=>c.type==='signOut'&&c.details.scope==='local'));u.has('Saved accounts');
      assert(!x.saved.get('nexus-saved-native-accounts').includes('mock-password'));
    }finally{await act(async()=>root.unmount());}
  })
}

test('Android Google OAuth callback exchanges a code and opens dashboard (mock)',async()=>{
  const x=setup('android',true);let root;await act(async()=>{root=create(React.createElement(x.App));await pause(5);});
  try{const u=ui(root);await u.press('Continue with Google');await act(async()=>{await pause(8)});u.has('WELCOME TO THE ARENA');assert(x.calls.some(c=>c.type==='exchange'&&c.details==='mock-pkce-code'));}finally{await act(async()=>root.unmount())}
});
test('iPhone Apple sign-in submits token and nonce and opens dashboard (mock)',async()=>{
  const x=setup('ios');let root;await act(async()=>{root=create(React.createElement(x.App));await pause(5);});
  try{const apple=root.root.findByType('AppleButton');await act(async()=>{await apple.props.onPress();await pause(8);});ui(root).has('WELCOME TO THE ARENA');const c=x.calls.find(c=>c.type==='apple');assert.equal(c.details.provider,'apple');assert.equal(c.details.token,'mock-token');assert.equal(c.details.nonce.length,64);}finally{await act(async()=>root.unmount())}
});

test('Android preview Google sign-in uses isolated return address and exchanges PKCE code (mock)',async()=>{
  const x=setup('android',true,true);let root;await act(async()=>{root=create(React.createElement(x.App));await pause(5);});
  try{const u=ui(root);u.has('Continue with Google');await u.press('Continue with Google');await act(async()=>{await pause(8)});u.has('WELCOME TO THE ARENA');assert.equal(x.calls.find(c=>c.type==='google').details.options.redirectTo,'nexusesports-preview://auth');assert.equal(x.calls.find(c=>c.type==='oauth-browser').details.returnUrl,'nexusesports-preview://auth');assert(x.calls.some(c=>c.type==='exchange'&&c.details==='mock-pkce-code'));}finally{await act(async()=>root.unmount())}
});
test('Android preview Google cancellation leaves email login available without session exchange (mock)',async()=>{
  const x=setup('android',false,true);let root;await act(async()=>{root=create(React.createElement(x.App));await pause(5);});
  try{const u=ui(root);await u.press('Continue with Google');u.has('Welcome back');u.has('Continue with Google');assert(!x.calls.some(c=>c.type==='exchange'));}finally{await act(async()=>root.unmount())}
});
