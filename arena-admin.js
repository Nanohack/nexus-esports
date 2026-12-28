/* Nexus arena management; all mutations are independently authorized in the database. */
let arenaAdminSelection="",arenaAdminFilter="",arenaAdminMode="",arenaAdminStatus="active";
async function adminArenaCall(act,arg={}){
 const {data,error}=await db.rpc("nexus_arena",{act,arg});if(error)throw error;return data;
}
function adminArenaButton(root,text,fn,cls=""){
 const b=el("button",text,root);b.type="button";if(cls)b.className=cls;
 b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){feedback(e.message||"Action failed")}finally{if(b.isConnected)b.disabled=false}};return b;
}
function adminArenaCard(root,title){const card=el("section","",root);card.className="card arena-admin-card";el("h2",title,card);return card;}
function adminArenaSelect(root,label,options,current){el("label",label,root);const s=el("select","",root);s.setAttribute("aria-label",label);for(const [v,l] of options){const o=el("option",l,s);o.value=v;}s.value=current;return s;}
function adminArenaCSVValue(x){
 let s=String(x??"");if(/^[\s\uFEFF]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
async function adminArenaExport(t){
 const rows=[];let incomplete=false;
 for(let i=0;i<5000;i+=250){
  const {data,error}=await db.from("registrations").select("id,team_name,status,position,kills,points,checked_in_at,created_at").eq("tournament_id",t.id).order("id").range(i,i+249);if(error)throw error;
  rows.push(...data);if(data.length<250)break;if(i===4750)incomplete=true;
 }
 const columns=["id","team_name","status","position","kills","points","checked_in_at","created_at"];
 const csv=[columns.join(","),...rows.map(r=>columns.map(k=>adminArenaCSVValue(r[k])).join(","))].join("\r\n");
 const url=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=url;a.download="nexus-entries-"+t.id+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
 feedback("Exported "+rows.length+" entries"+(incomplete?" (maximum 5,000 rows; export may be incomplete)":"")+". No payment screenshots, phone numbers or email addresses included.");
}
async function loadArenaAdmin(){
 const root=$("arenaAdminContent");root.textContent="Loading arena management…";
 const [{data:tours,error},{data:maint,error:mErr},counts]=await Promise.all([db.from("tournaments").select("id,name,mode,match_date,deleted,arena_capacity,arena_rules,arena_archived_at").order("match_date",{ascending:false}).limit(500),db.from("settings").select("value").eq("key","arena_maintenance").maybeSingle(),adminArenaCall("tournaments")]);
 if(error)throw error;if(mErr)throw mErr;if(currentAdminTab!=="arena")return;
 root.replaceChildren();
 const status=adminArenaCard(root,"Registration maintenance");el("p","Pause new registrations only. Existing accounts, room releases, notifications and tournament history remain available.",status);
 const on=maint?.value==="on";el("strong",on?"Registration paused":"Registration open",status);
 adminArenaButton(status,on?"Resume registration":"Pause registration",async()=>{if(!confirm(on?"Resume registrations?":"Pause new player registrations?"))return;await adminArenaCall("admin_maintenance",{on:!on});feedback(on?"Registration resumed.":"New registrations paused.");await loadArenaAdmin();},on?"approve-action":"danger");
 const card=adminArenaCard(root,"Tournament controls");
 const search=field(card,"Search tournament",arenaAdminFilter);search.type="search";
 const mode=adminArenaSelect(card,"Game mode",[["","All modes"],["Solo","Solo"],["Duo","Duo"],["Squad","Squad"],["Clash Squad","Clash Squad"]],arenaAdminMode);
 const state=adminArenaSelect(card,"Status",[["active","Active & completed"],["upcoming","Upcoming"],["completed","Completed"],["archived","Archived"]],arenaAdminStatus);
 const pick=el("select","",card);pick.setAttribute("aria-label","Choose tournament");
 const details=el("div","",card);let rendering=0;
 function filter(){
  arenaAdminFilter=search.value;arenaAdminMode=mode.value;arenaAdminStatus=state.value;pick.replaceChildren();
  const matching=(tours||[]).filter(t=>t.name.toLowerCase().includes(search.value.toLowerCase())&&(!mode.value||t.mode===mode.value)&&
   (state.value==="archived"?!!t.arena_archived_at:!t.deleted&&(state.value==="upcoming"?Date.parse(t.match_date)>Date.now():state.value==="completed"?Date.parse(t.match_date)+3600000<=Date.now():true)));
  for(const t of matching){const o=el("option",t.name+" · "+t.mode,pick);o.value=t.id;}if(matching.some(t=>t.id===arenaAdminSelection))pick.value=arenaAdminSelection;else if(matching.length)pick.value=matching[0].id;renderDetails();
 }
 async function renderDetails(){
  const token=++rendering,t=tours.find(t=>t.id===pick.value);arenaAdminSelection=t?.id||"";details.replaceChildren();
  if(!t){el("p","No matching tournaments.",details);return;}
  el("h3",t.name,details);el("small",formatRoomTime(t.match_date),details);
  adminArenaButton(details,"Export entry CSV",()=>adminArenaExport(t));
  if(t.arena_archived_at){adminArenaButton(details,"Restore tournament",async()=>{await adminArenaCall("admin_restore",{tournament:t.id});arenaAdminStatus="active";await loadArenaAdmin();});return;}
  const c=counts.find(x=>x.id===t.id);el("p",(c?.used||0)+" active entries · "+(c?.waiting||0)+" waitlisted",details);
  const capacity=field(details,"Maximum entries / teams (blank = unlimited)",t.arena_capacity??"","number");capacity.min=2;capacity.max=256;
  const rules=field(details,"Tournament-specific rules",t.arena_rules||"","area");rules.maxLength=4000;
  adminArenaButton(details,"Save capacity & rules",async()=>{await adminArenaCall("admin_config",{tournament:t.id,capacity:capacity.value,rules:rules.value.trim()});feedback("Tournament settings saved.");await loadArenaAdmin();},"approve-action");
  if(Date.parse(t.match_date)+3600000<=Date.now())adminArenaButton(details,"Archive completed tournament",async()=>{if(!confirm("Hide from active listings and keep all history?"))return;await adminArenaCall("admin_archive",{tournament:t.id});arenaAdminStatus="archived";await loadArenaAdmin();},"danger");
  const queue=adminArenaCard(details,"Waitlist");
  try{
   const waiting=await adminArenaCall("admin_waitlist",{tournament:t.id});if(token!==rendering)return;
   if(!waiting.length)el("p","No players on this waitlist.",queue);
   for(const [i,w] of waiting.entries()){const row=el("div","",queue);row.className="notice-job";el("strong",(i+1)+". "+w.alias,row);el("small",formatRoomTime(w.created_at),row);
    if(w.invited_at)el("p","Slot alert queued "+formatRoomTime(w.invited_at),row);
    else adminArenaButton(row,"Notify open slot",async()=>{if(!confirm("Send a private slot alert to this player? This does not reserve an entry."))return;await adminArenaCall("admin_invite",{tournament:t.id,user_id:w.user_id});feedback("Slot alert queued.");await loadArenaAdmin();});
   }
  }catch(e){el("p",e.message,queue);}
  if(token!==rendering)return;
  const bracket=adminArenaCard(details,t.mode==="Clash Squad"?"Clash Squad bracket":"Official match standings");
  try{
   if(t.mode==="Clash Squad"){
    const rows=await adminArenaCall("bracket",{tournament:t.id});if(token!==rendering)return;
    if(!rows.length)adminArenaButton(bracket,"Generate bracket from approved teams",async()=>{if(!confirm("Generate the official bracket? Entries are paired in registration order."))return;await adminArenaCall("admin_bracket_start",{tournament:t.id});feedback("Bracket published.");await loadArenaAdmin();},"publish-action");
    else{
     const wrap=el("div","",bracket);wrap.className="arena-admin-bracket";const max=Math.max(...rows.map(m=>m.round));
     for(const round of [...new Set(rows.map(x=>x.round))]){const col=el("section","",wrap);el("h3","Round "+round,col);
      for(const m of rows.filter(x=>x.round===round)){const match=el("div","",col);match.className="arena-admin-match";
       el("p",(m.winner===1?"✓ ":"")+m.a,match);el("p",(m.winner===2?"✓ ":"")+(m.b||"BYE"),match);
       if(round===max&&m.b){for(const n of [1,2])adminArenaButton(match,(n===1?m.a:m.b)+" wins",async()=>{if(!confirm("Publish this match winner?"))return;await adminArenaCall("admin_bracket_result",{tournament:t.id,round,slot:m.slot,winner:n});await loadArenaAdmin();});}
      }
     }
     const last=rows.filter(x=>x.round===max);
     if(last.length===1&&last[0].winner)el("h3","Champion: "+(last[0].winner===1?last[0].a:last[0].b),bracket);
     if(last.length>1&&last.every(x=>x.winner))adminArenaButton(bracket,"Generate next round",async()=>{await adminArenaCall("admin_bracket_next",{tournament:t.id});await loadArenaAdmin();},"publish-action");
    }
   }else{
    const rows=await adminArenaCall("standings",{tournament:t.id});if(token!==rendering)return;
    if(!rows.length)el("p","No official match results yet.",bracket);
    for(const r of rows)el("p",r.team+" · #"+(r.position??"—")+" · "+(r.kills??0)+" kills · "+(r.points??0)+" points",bracket);
   }
  }catch(e){el("p",e.message,bracket);}
 }
 search.oninput=filter;mode.onchange=state.onchange=filter;pick.onchange=renderDetails;filter();
 const fraud=adminArenaCard(root,"Duplicate Free Fire UIDs");
 el("p","Flags the same UID in multiple active registrations of a tournament. Review manually; this does not automatically block anyone.",fraud);
 adminArenaButton(fraud,"Scan registrations",async()=>{fraud.querySelector(".arena-scan")?.remove();const list=el("div","",fraud);list.className="arena-scan";const rows=await adminArenaCall("admin_duplicates");if(!rows.length)el("p","No duplicates detected.",list);for(const r of rows)el("p",r.name+" · UID "+r.uid+" · "+r.entries+" entries",list);});
 const feedbackCard=adminArenaCard(root,"Tournament feedback");
 const list=el("div","",feedbackCard);let showAll=false;
 const loadFeedback=async()=>{const rows=await adminArenaCall("admin_feedback");list.replaceChildren();const filtered=rows.filter(r=>showAll||!r.reviewed);if(!filtered.length)el("p","No feedback to review.",list);for(const r of filtered){const row=el("div","",list);row.className="notice-job";el("strong",r.name+" · "+r.rating+"/5",row);el("small",(r.alias||"Nexus Player")+" · "+formatRoomTime(r.created_at),row);el("p",r.message||"No written comment.",row);if(!r.reviewed)adminArenaButton(row,"Mark reviewed",async()=>{await adminArenaCall("admin_review",{id:r.id});await loadFeedback();});}};
 adminArenaButton(feedbackCard,"Switch all / unreviewed",async()=>{showAll=!showAll;await loadFeedback();});
 await loadFeedback();
}
