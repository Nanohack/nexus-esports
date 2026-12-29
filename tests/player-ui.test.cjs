const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const src = fs.readFileSync(require("node:path").join(__dirname,"../script.js"),"utf8");
const take=(first,last)=>src.slice(src.indexOf(first),src.indexOf(last,src.indexOf(first)));
class Element {
  constructor(tag) {this.tag=tag;this.children=[];this.style={};this.textContent="";this.className="";this.attributes={};}
  appendChild(el){this.children.push(el);return el}
  replaceChildren(){this.children=[]}
  setAttribute(k,v){this.attributes[k]=v}
  querySelectorAll(){return this.children}
}
const list=new Element("div"), stats=new Element("div");
stats.children=Array.from({length:4},()=>new Element("strong"));
const nodes={winnerList:list,homeStats:stats,tournaments:new Element("div"),homeWinnersPanel:new Element("section"),homeWinners:new Element("div")};
const ctx=vm.createContext({
  setInterval:()=>0, console, myEntries:async()=>[{status:"approved",position:1}],
  document:{getElementById:id=>nodes[id],createElement:tag=>new Element(tag)},
  make:(tag,text,parent,cls)=>{const el=new Element(tag);el.textContent=text;el.className=cls||"";parent.appendChild(el);return el},
  joined:new Set(["joined"]),allTournaments:[{status:"live"},{status:"upcoming"}],
  db:{from:()=>({select:()=>({order:async()=>({data:[{position:1,team_name:"Champion",prize:3000},{position:2,team_name:"Previous",is_previous:true}],error:null})})})},
  startRegistration:id=>ctx.registered=id,location:{href:""}
});
vm.runInContext(take("function timeStatus(","let selectedMode =")+take("function money(","function startRegistration(")+take("async function loadWinners()","let settings ="),ctx);
(async()=>{
  const t={id:"joined",name:"Solo Cup",mode:"Solo",prize:4500,entry_fee:0,status:"upcoming",match_date:"2027-01-01T10:00:00Z"};
  const card=ctx.tournamentCard(t,true);
  const content=card.children[1];
  assert.equal(content.children[1].textContent,"Solo Cup");
  assert.equal(content.children[3].children[0].children[1].textContent,"Rs. 4,500");
  assert.equal(content.children.at(-1).disabled,true);
  assert.equal(card.children[0].children[1].textContent,"Free entry");
  const open=ctx.tournamentCard({...t,id:"open",entry_fee:100},true);
  open.children[1].children.at(-1).onclick();
  assert.equal(ctx.registered,"open");
  ctx.fillList("tournaments",[],true);
  assert.match(nodes.tournaments.children[0].textContent,/No tournaments/);
  ctx.updateHomeStats([t],[{status:"approved",position:1}]);
  assert.deepEqual(stats.children.map(x=>x.textContent),["1","1","1","1"]);
  await ctx.loadWinners();
  assert.equal(list.children.length,2);
  assert.equal(list.children[0].children[1].children[0].textContent,"#1");
  assert.equal(list.children[1].children[0].textContent,"Previous winners");
  assert.equal(nodes.homeWinners.children.length,1);
  assert.equal(nodes.homeWinners.children[0].children[1].children[1].textContent,"Champion");
  console.log("PASS: card, fee, registration state/action, empty state, live counts and leaderboard grouping");
})().catch(error=>{console.error(error);process.exitCode=1});

