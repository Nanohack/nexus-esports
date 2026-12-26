const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const html=fs.readFileSync(path.join(__dirname,"../admin.html"),"utf8");
const logic=html.slice(html.indexOf("let adminUserId = null;"),html.indexOf("async function loadPlayers()"));
const events=[];
const fakeButton=()=>({disabled:false});
let approved=true, rpcResponse={data:null,error:null}, removeResponse={data:[{name:"unused.png"}],error:null};
const bucket={remove:async names=>{events.push(["remove",names[0]]);return removeResponse}};
const context=vm.createContext({
  confirm:()=>approved, feedback:message=>events.push(["feedback",message]),
  db:{rpc:async(name,args)=>{events.push(["rpc",name,Object.values(args)[0]]);return rpcResponse}},
  playerPage:3, mediaPage:3,
  loadPlayers:async()=>events.push(["players"]),loadMedia:async()=>events.push(["media"])
});
vm.runInContext(logic,context);
(async()=>{
  const user={user_id:"test-player",email:"test@example.invalid"};
  const item={name:"unused.png"};
  approved=false;
  await context.deletePlayer(user,fakeButton(),fakeButton());
  await context.deleteMedia(item,bucket,fakeButton());
  assert.equal(events.length,0,"cancel must not call RPC or storage");
  approved=true;
  let button=fakeButton(),block=fakeButton();
  rpcResponse={error:{message:"Administrator accounts are protected."}};
  await context.deletePlayer(user,button,block);
  assert.equal(button.disabled,false);assert.equal(block.disabled,false);
  assert.equal(events.at(-1)[1],"Administrator accounts are protected.");
  assert.ok(!events.some(e=>e[0]==="players"));
  events.length=0;rpcResponse={data:null,error:null};
  await context.deletePlayer(user,button,block);
  assert.equal(events[0][1],"cms_delete_player");
  assert.equal(context.playerPage,0);
  assert.equal(events[1][0],"players");
  events.length=0;rpcResponse={data:true,error:null};
  button=fakeButton();
  await context.deleteMedia(item,bucket,button);
  assert.equal(button.disabled,false);assert.ok(!events.some(e=>e[0]==="remove"));
  events.length=0;rpcResponse={data:null,error:{message:"Function unavailable"}};
  await context.deleteMedia(item,bucket,button);
  assert.ok(!events.some(e=>e[0]==="remove"));
  events.length=0;rpcResponse={data:false,error:null};
  removeResponse={data:[],error:null};
  await context.deleteMedia(item,bucket,button);
  assert.equal(button.disabled,false);assert.match(events.at(-1)[1],/not deleted/);
  events.length=0;removeResponse={data:[{name:item.name}],error:null};
  await context.deleteMedia(item,bucket,button);
  assert.equal(events[0][1],"cms_media_in_use");assert.equal(events[1][0],"remove");
  assert.equal(context.mediaPage,0);assert.equal(events[2][0],"media");
  const sql=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261227022200_cms_delete.sql"),"utf8");
  assert.match(sql,/if not public\.is_admin\(\)/);
  assert.match(sql,/p_user = auth\.uid\(\)/);
  assert.match(sql,/public\.registrations r where r\.user_id = p_user/);
  assert.match(sql,/as restrictive for delete/);
  assert.doesNotMatch(sql,/delete from storage\.objects/i);
  assert.match(html,/remove\.disabled = own \|\| hasHistory/);
  console.log("PASS: both confirmations, admin error, player deletion refresh, media reference guard, missing migration, empty Storage result, successful media deletion, SQL guard structure.");
})().catch(e=>{console.error(e);process.exitCode=1});
