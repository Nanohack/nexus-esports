const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const dir=path.resolve(__dirname,"..");
class Node{
 constructor(tag,text="",cls=""){this.tag=tag;this.textContent=text;this.className=cls;this.children=[];this.style={};this.isConnected=true;this.value="";this.classList={contains:()=>false,toggle:()=>false};}
 appendChild(x){this.children.push(x);return x}replaceChildren(){this.children=[];this.textContent=""}setAttribute(){}contains(n){return walk(this).includes(n)}querySelector(s){return walk(this).find(x=>s==="."+x.className)||null;}
}
const walk=n=>[n,...n.children.flatMap(walk)],make=(tag,text,parent,cls)=>parent.appendChild(new Node(tag,text,cls));
const calls=[],root=new Node("main"),home=new Node("section"),player=new Node("section"),directory=new Node("section"),tour=new Node("section");
const profile={player_id:"abc",alias:"Test",frame:"cyan",streak:3,stats:{xp:655,played:5,wins:2,kills:25,points:80},history:[],followers:0};
const context=vm.createContext({console,Intl,Date,Map,setInterval:()=>0,make,document:{documentElement:new Node("html"),createElementNS:(ns,tag)=>new Node(tag),addEventListener:()=>{},getElementById:id=>({arenaDirectory:directory,arenaHome:home,arenaPlayerContent:player,arenaDirectoryContent:directory,arenaTournamentContent:tour})[id],visibilityState:"visible"},npInitials:n=>n[0],clearTimeout:()=>{},setTimeout:()=>0,localStorage:{getItem:()=>null},currentUser:{id:"a"},settings:{},alert:s=>{throw Error(s)},db:{rpc:async(name,args)=>{calls.push(args);if(args.act==="tournaments")return {data:[{id:"t",capacity:2,used:2,queued:false}],error:null};if(args.act==="social_search")return {data:{rows:[{player_id:"abc2",alias:"Teammate",stats:{xp:500},looking:true,followers:0,following_count:0,is_following:false}],has_more:false},error:null};return {data:profile,error:null};}},showPage:()=>{},allTournaments:[],joined:new Set(),matchCalendarDate:()=>"",startRegistration:()=>{},loadSeasonLeaderboard:()=>{}});
vm.runInContext(fs.readFileSync(path.join(dir,"arena.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(dir,"social.js"),"utf8"),context);
(async()=>{
 assert.equal(context.arenaLevel({xp:655}).level,3);assert.equal(context.arenaAchievements(profile).filter(x=>x[2]).length,4);
 await context.arenaLoadHome(true);assert(walk(home).some(x=>x.textContent==="655 XP · 3 day streak"));assert.equal(calls[0].act,"visit");
 await context.arenaLoadPlayer();assert(walk(player).some(x=>x.textContent==="Digital player ID"));assert(walk(player).some(x=>x.textContent.includes("Sharpshooter")));
 await context.arenaLoadDirectory();assert(walk(directory).some(x=>x.textContent==="Teammate"));assert(walk(directory).some(x=>x.textContent==="Follow"));
 await context.arenaRefreshAvailability();assert.equal(context.arenaFull({id:"t"}),true);context.arenaDecorateCard({id:"t",mode:"Clash Squad"},root);assert(walk(root).some(x=>x.textContent==="2/2 slots occupied"));
 context.arenaBracket(root,[{round:1,slot:1,a:"A",b:"B",winner:1}]);assert(walk(root).some(x=>x.textContent==="Champion: A"));
 const admin=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(dir,"arena-admin.js"),"utf8"),admin);
 assert.equal(admin.adminArenaCSVValue("=1+1"),'"\'=1+1"');assert.equal(admin.adminArenaCSVValue('x"y'),'"x""y"');assert.equal(admin.adminArenaCSVValue("normal"),'"normal"');
 console.log("PASS arena: XP, achievements, home, profile, directory, capacity, bracket champion and CSV injection guard");
})().catch(e=>{console.error(e);process.exitCode=1});

