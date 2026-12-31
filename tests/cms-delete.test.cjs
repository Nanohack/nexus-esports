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
  assert.match(html,/remove\.disabled = protectedAdmin \|\| hasApproved/);
  assert.match(html,/cms_players_with_protection/);
  const upgrade=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261227071043_cms_approved_player_protection.sql"),"utf8");
  assert.match(upgrade,/public\.is_admin\(\)/);
  assert.match(upgrade,/r\.status='approved'/);
  assert.match(upgrade,/set archived_user_id=p_user,user_id=null/);
  assert.match(upgrade,/update storage\.objects o set owner=actor,owner_id=actor::text/);
  assert.doesNotMatch(upgrade,/delete from (public\.registrations|storage\.objects)/i);
  const pageElements={};
  const cards=[];
  const makeEl=(tag,txt,parent)=>{const e={tag,txt,children:[],disabled:false};if(parent)parent.children.push(e);return e};
  for(const key of ["playerList","playerSearch","playerPrev","playerNext"])pageElements[key]=makeEl("div","");
  pageElements.playerSearch.value="";
  const players=[
    {user_id:"self",is_admin:true,has_approved:false,registrations:0},
    {user_id:"other-admin",is_admin:true,has_approved:false,registrations:0},
    {user_id:"fresh",is_admin:false,has_approved:false,registrations:0},
    {user_id:"pending",is_admin:false,has_approved:false,registrations:1},
    {user_id:"rejected",is_admin:false,has_approved:false,registrations:1},
    {user_id:"approved",is_admin:false,has_approved:true,registrations:1},
    {user_id:"completed",is_admin:false,has_approved:false,registrations:1},
    {user_id:"deleted-tournament",is_admin:false,has_approved:false,registrations:1},
    {user_id:"mixed-active",is_admin:false,has_approved:true,registrations:2},
  ];
  const listContext=vm.createContext({adminTeamOwner:true,$:id=>pageElements[id],el:makeEl,playerPage:0,PAGE:50,adminUserId:"self",
    db:{rpc:async(name)=>{assert.equal(name,"cms_players_with_protection");return {data:players}}},feedback:()=>{}});
  vm.runInContext(html.slice(html.indexOf("async function loadPlayers()"),html.indexOf("async function loadMedia()")),listContext);
  await listContext.loadPlayers();
  const actionRows=pageElements.playerList.children.map(card=>card.children[1].children);
  assert.deepEqual(actionRows.map(row=>row[1].disabled),[true,true,false,false,false,true,false,false,true]);
  assert.deepEqual(actionRows.map(row=>row[0].disabled),[true,true,false,false,false,false,false,false,false]);
  assert.match(actionRows[5][2].txt,/active tournament/);
  assert.match(actionRows[8][2].txt,/active tournament/);
  assert.match(html,/tournaments: \["tour","dash","arena","players"\]/);
  assert.match(html,/All registration, payment and result history/);
  assert.match(actionRows[1][2].txt,/Administrator/);
  assert.match(html,/archived \? \["rejected"\] : \["approved", "rejected"\]/);
  console.log("PASS: both confirmations, admin error, player deletion refresh, media reference guard, missing migration, empty Storage result, successful media deletion, SQL guard structure.");
})().catch(e=>{console.error(e);process.exitCode=1});
