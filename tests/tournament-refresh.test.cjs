const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const admin = fs.readFileSync('admin.html','utf8');
const player = fs.readFileSync('script.js','utf8');
const future = new Date(Date.now()+86400000).toISOString();
const old = {id:'old',name:'Deleted cup',deleted:false,match_date:future};
const archived = {...old,deleted:true};
const fresh = {id:'new',name:'New cup',deleted:false,match_date:future};
const deferred = () => { let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}; };
function node(){return {children:[],dataset:{},value:'',files:[],appendChild(x){this.children.push(x)},replaceChildren(){this.children=[]},remove(){this.removed=true},setAttribute(){},classList:{contains(){return true}}};}
function el(tag,text,parent){let n=node();n.tag=tag;n.textContent=text;if(parent)parent.appendChild(n);return n;}
async function adminTest(){
 const root=node(), titles=[], requests=[], writes=[], alerts=[];
 let rows=[old], db={
  from(table){
   const q={table,op:'read',filters:[],select(){return this},eq(col,val){this.filters.push([col,val]);return this},order(){if(table==='tournaments'){const d=deferred();requests.push(d);return d.promise}return this},update(row){this.op='update';this.row=row;return this},insert(row){this.op='insert';this.row=row;return this},single(){
     writes.push({table,row:this.row,filters:this.filters});
     if(this.op==='update'&&table==='tournaments'){const id=this.filters.find(([c])=>c==='id')[1];rows=rows.map(t=>t.id===id?{...t,...this.row}:t);return Promise.resolve({data:rows.find(t=>t.id===id)})}
     if(this.op==='insert'){rows.push({...this.row,id:'new'});return Promise.resolve({data:{id:'new',deleted:false}})}
   },then(resolve){if(table==='tournaments')resolve({data:rows.filter(t=>!t.deleted)});else resolve({data:[]})}};return q;
  }
 };
 const ctx=vm.createContext({adminTeamOwner:true,db,Date,Promise,console,alert:s=>alerts.push(s),feedback(){},confirm:()=>true,$:()=>root,el,box:(parent,title)=>{const card=el('card',title,root);titles.push(title);return card},field:(card,name,value)=>{let n=el('input',name,card);n.value=value??'';return n},adminMatchPhase:()=>'',roomTimeInput:()=>'',formatRoomTime:()=>'',currentAdminTab:'tour',checkImage:()=>true,load:async()=>{}});
 vm.runInContext(admin.slice(admin.indexOf('let tournamentListVersion'),admin.indexOf('async function loadWins()')),ctx);
 const first=ctx.loadTours();
 const second=ctx.loadTours();
 requests[1].resolve({data:[fresh,archived]});await second;
 requests[0].resolve({data:[old]});await first;
 assert.deepEqual(root.children.filter(c=>c.tag==='card').map(c=>c.textContent),['New cup','New Tournament']);
 const existing=root.children.find(c=>c.tag==='card'&&c.textContent==='New cup');
 const editor=existing.children.find(c=>c.tag==='details');
 assert(editor&&!editor.open);assert(editor.children.some(c=>c.textContent==='Edit tournament & room controls'));
 assert(editor.children.some(c=>c.textContent==='Save'));assert(editor.children.some(c=>c.textContent==='Room ID Scheduler'));
 assert(root.children.find(c=>c.tag==='card'&&c.textContent==='New Tournament').hidden);
 // Confirm deletion and immediately create a new same-time match, with an old list response in flight.
 const inflight=ctx.loadTours();
 const remove=ctx.deleteTour('old',node(),node());
 await new Promise(setImmediate);
 assert.equal(rows.find(t=>t.id==='old').deleted,true);
 requests[3].resolve({data:rows.filter(t=>!t.deleted)}); await remove;
 requests[2].resolve({data:[old]}); await inflight;
 assert.deepEqual(root.children.filter(c=>c.tag==='card').map(c=>c.textContent),['New Tournament']);
 const newCard=root.children.find(c=>c.tag==='card');
 newCard.children.find(c=>c.textContent==='Name').value='New cup';
 newCard.children.find(c=>c.textContent==='Match date & time').value=future.slice(0,-1);
 const save=newCard.children.find(c=>c.tag==='button'&&c.textContent==='Save');
 const creating=save.onclick();
 await new Promise(setImmediate);
 requests[4].resolve({data:rows});await creating;
 assert.equal(rows.find(t=>t.id==='old').deleted,true);
 assert.equal(rows.find(t=>t.id==='new').deleted,false);
 assert.deepEqual(root.children.filter(c=>c.tag==='card').map(c=>c.textContent),['New cup','New Tournament']);
 assert.equal(alerts.length,0);
 console.log('PASS admin: late responses, deleted row exclusion, delete/create same time, verified writes');
}
async function playerTest(){
 const requests=[],renders=[],nodes=new Map();
 const ctx=vm.createContext({Date,Map,Set,Promise,console,currentUser:{id:'u'},allTournaments:[],joined:new Set(),db:{from(){return {select(){return this},eq(){return this},order(){let d=deferred();requests.push(d);return d.promise}}},rpc:async()=>({data:[]})},myEntries:async()=>[{tournament_id:'old',tournaments:archived,status:'approved'},{tournament_id:'new',tournaments:fresh,status:'approved'}],arenaRefreshAvailability:async()=>{},showMode(){},showHome:items=>renders.push(items.map(t=>t.id)),updateHomeStats(){},renderTournamentSpotlights(){},renderHomeModes(){},renderLiveSpotlight(){},fillList(){},document:{getElementById:(id)=>{if(id==='matchCalendar'||id==='nextMatchName'){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)}return null}}});
 vm.runInContext(player.slice(player.indexOf('let tournamentLoadVersion'),player.indexOf('// Initialize realtime state'))+player.slice(player.indexOf('async function loadTournaments()'),player.indexOf('let selectedMode ='))+player.slice(player.indexOf('async function loadPlayerDashboard()'),player.indexOf('async function supportNotices(')),ctx);
 const first=ctx.loadTournaments(),second=ctx.loadTournaments();
 requests[1].resolve({data:[fresh,archived]});await second;
 requests[0].resolve({data:[old]});await first;
 assert.equal(JSON.stringify(renders),JSON.stringify([['new']]));
 assert.equal(vm.runInContext('upcomingEntry({tournaments:{deleted:true,match_date:"'+future+'"}})',ctx),false);
 await ctx.loadPlayerDashboard();
 assert.equal(nodes.get('nextMatchName').textContent,'New cup');
 ctx.myEntries=async()=>[{tournament_id:'old',tournaments:archived,status:'approved'}];
 await ctx.loadPlayerDashboard();
 assert.equal(nodes.get('nextMatchName').textContent,'No registered match yet');
 console.log('PASS player: latest refresh wins, deleted tournament excluded, next match ignores archived entries');
}
(async()=>{await adminTest();await playerTest()})().catch(e=>{console.error(e);process.exitCode=1});
