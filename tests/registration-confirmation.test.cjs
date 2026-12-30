const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const script = fs.readFileSync(path.join(__dirname,"..","script.js"),"utf8");
const html = fs.readFileSync(path.join(__dirname,"..","index.html"),"utf8");
const block = script.slice(script.indexOf("let registrationSubmitting = false;"),script.indexOf("async function loadWinners()"));
function fixture(scenario) {
  let entry = scenario==="already" ? {id:"existing",status:"approved"} : null, inserts=0, uploads=0, notified=0;
  const nodes = new Map(), el = id => {
    if (!nodes.has(id)) nodes.set(id,{style:{},hidden:false,disabled:false,textContent:"",classList:{contains:()=>false},scrollIntoView(){},setAttribute(){},removeAttribute(){}});
    return nodes.get(id);
  };
  el("paymentProof").files=[{type:"image/png",size:1024}]; el("whatsappNumber").value="03001234567"; el("paymentMethod").value="EasyPaisa";
  const noResolve=()=>new Promise(()=>{});
  const db={
    from:()=>({select:()=>({eq(){return this},maybeSingle:async()=>({data:entry,error:null})}),insert:()=>{inserts++;return {select:()=>({single:async()=>{if(scenario==="db-error")return {error:{code:"42501"}};entry={id:"saved",status:"pending",payment_path:"test/proof"};if(scenario==="lost-response")throw Error("network");return {data:entry,error:null}}})}}}),
    rpc:async()=>({data:true}),storage:{from:()=>({upload:async()=>{uploads++;return scenario==="upload-error"?{error:{message:"offline"}}:{error:null}},remove:async()=>({})})},
    auth:{getSession:async()=>({data:{session:{user:{id:"test"},access_token:"token"}}})}
  };
  const ctx=vm.createContext({db,console:{warn(){}},document:{getElementById:id=>id==="registrationTeamName"?null:el(id)},currentUser:{id:"test"},selectedTournament:{id:"t"},nexusRegistrationDraft:"draft",joined:new Set(),getPlayers:()=>[{name:"Test",uid:"123"}],crypto:{randomUUID:()=>"proof"},fetch:()=>{notified++;return noResolve()},loadTournaments:noResolve,Promise});
  vm.runInContext(block,ctx);
  return {ctx,el,counts:()=>({inserts,uploads,notified})};
}
test("mobile-visible feedback markup and button are present",()=>{
  assert.match(html,/id="registrationFeedback"/);assert.match(html,/aria-live="polite"/);assert.match(html,/id="submitRegistrationButton"/);assert.match(html,/id="registrationFeedbackMatches"/);
});
for (const scenario of ["success","upload-error","db-error","lost-response","already"]) test(scenario,async()=>{
  const {ctx,el,counts}=fixture(scenario);
  const first=ctx.submitRegistration(); assert.equal(el("submitRegistrationButton").disabled,true);
  assert.equal(el("submitRegistrationButton").textContent,"Submitting…");
  await ctx.submitRegistration();await first;await new Promise(resolve=>setImmediate(resolve));
  const title=el("registrationFeedbackTitle").textContent,status=el("registrationFeedbackStatus").textContent;
  assert.equal(el("registrationFeedback").hidden,false);
  if(scenario==="success"||scenario==="lost-response"){
    assert.equal(title,"Registration Submitted Successfully!");assert.equal(status,"Waiting for Admin Approval");
    assert.equal(counts().inserts,1);assert.equal(el("submitRegistrationButton").disabled,true);assert.equal(counts().notified,1);
  } else if(scenario==="already"){
    assert.equal(title,"Registration Already Submitted");assert.equal(status,"Approved by Admin");assert.equal(counts().inserts,0);assert.equal(counts().uploads,0);
  } else {
    assert.match(title,/could not/i);assert.equal(el("submitRegistrationButton").disabled,false);assert.equal(counts().inserts,scenario==="db-error"?1:0);
  }
});
