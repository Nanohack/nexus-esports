const assert=require("node:assert/strict");
const fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const html=fs.readFileSync(path.join(__dirname,"../admin.html"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../admin.css"),"utf8");
new vm.Script(html.match(/<script>\s*([\s\S]*?)<\/script>/)[1]);
const make=(tag,text,parent)=>{const e={tag,text,children:[],appendChild(child){this.children=this.children.filter(c=>c!==child);this.children.push(child);}};if(parent)parent.children.push(e);return e;};
const root=make("div",""), inputs={paySearch:{value:""},list:root};const calls=[];
const context=vm.createContext({adminTeamOwner:true,el:make,$:key=>inputs[key],opened:new Set(),db:{rpc:async(name,{p_search})=>{calls.push([name,p_search]);return p_search==="missing"?{error:{message:"Offline"}}:{data:[{user_id:"another",email:"wrong@example.invalid"},{user_id:p_search,email:"owner@example.invalid"}]};}}});
vm.runInContext(html.slice(html.indexOf("async function entryEmails("),html.indexOf("function box(")),context);
(async()=>{
const rows=await context.entryEmails([
 {user_id:"one",tournament_id:"t",tournaments:{name:"Final"},team_name:"Alpha",whatsapp:"03001234567",payment_method:"JazzCash",payment_path:"fixture/proof.jpg",status:"pending",players:[{name:"A",uid:"100"},{name:"B",uid:200}]},
 {user_id:"one",players:[]},{user_id:"missing"},{user_id:null}]);
assert.equal(calls.length,2);assert(calls.every(([name])=>name==="cms_players"));
assert.equal(rows[0].accountEmail,"owner@example.invalid");assert.equal(rows[2].accountEmail,"Not available");assert.equal(rows[3].accountEmail,"Account deleted");
context.renderPayments([rows[0]]);
const walk=e=>[e,...e.children.flatMap(walk)];
const nodes=walk(root);
for(const label of ["Registered email","owner@example.invalid","WhatsApp","03001234567","Payment method","JazzCash","Player 1","Player 2","Name","A","B","Game UID","100","200","Pending","Delete Entry","View Screenshot","Approve","Reject"])assert(nodes.some(e=>e.text===label),label);
assert.equal(nodes.find(e=>e.text==="03001234567").href,"https://wa.me/923001234567");
assert.equal(nodes.find(e=>e.text==="Player 1").tag,"h4");
root.children=[];context.renderPayments([{...rows[0],payment_method:"Free",payment_path:null}]);
const free=walk(root);assert(free.some(e=>e.text==="Free entry — no payment proof required."));assert(!free.some(e=>e.text==="View Screenshot"));
root.children=[];inputs.paySearch.value="owner@example.invalid";context.renderPayments([rows[0]]);assert(root.children.length===1);
root.children=[];inputs.paySearch.value="";context.renderPayments([{...rows[0],user_id:null,accountEmail:"Account deleted"}]);const archived=walk(root);assert(!archived.some(e=>e.text==="Approve"));assert(archived.some(e=>e.text==="Reject"));
assert.match(css,/\.player-row \.player-actions\{[^}]*justify-content:flex-end/);
assert.match(css,/\.entry-roster\{[^}]*display:grid/);
console.log("PASS: entry contact lookup, exact account email, duplicate lookup, unavailable/deleted email, numbered roster, WhatsApp link, email search, archive controls, right alignment.");
})().catch(e=>{console.error(e);process.exitCode=1;});
