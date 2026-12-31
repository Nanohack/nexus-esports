/* The database is the authority. These helpers only present grants already returned by Supabase. */
let adminTeamOwner=false, adminTeamRole="player", adminTeamPermissions=[];
const adminTeamLabels={tournaments:"Tournaments & room scheduling",payments:"Payment review & refunds",players:"Player management",results:"Winners & match results",support:"Support tickets"};
const adminTeamRoles={owner:"Owner",manager:"Manager",tournament:"Tournament Admin",support:"Support Admin",custom:"Custom Admin",player:"Player"};
const adminTeamPresets={manager:Object.keys(adminTeamLabels),tournament:["tournaments","results"],support:["support"]};
const adminTeamTabs={tour:"tournaments",pay:"payments",players:"players",win:"results",results:"results",support:"support"};
function canAdminTab(tab){
  return adminTeamOwner || (adminTeamPermissions.length>0 && (tab==="dash" || (Object.hasOwn(adminTeamTabs,tab)&&adminTeamPermissions.includes(adminTeamTabs[tab]))));
}
function setAdminTeamAccess(access){
  adminTeamOwner=access?.owner===true;
  adminTeamRole=Object.hasOwn(adminTeamRoles,access?.role)?access.role:"player";
  adminTeamPermissions=Array.isArray(access?.permissions)?access.permissions.filter(p=>Object.hasOwn(adminTeamLabels,p)):[];
}
async function readAdminTeamAccess(){
  const {data,error}=await db.rpc("nexus_team_access");
  if(!error && data) return data;
  // An owner can still use the CMS if this new RPC is temporarily unavailable.
  const result=await db.rpc("is_admin");
  if(!result.error&&result.data===true)return {owner:true,role:"owner",permissions:Object.keys(adminTeamLabels)};
  return null;
}
function applyAdminTeamNav(){
  document.querySelectorAll("[data-tab]").forEach(b=>{
    const denied=!canAdminTab(b.dataset.tab);
    b.dataset.denied=String(denied);b.hidden=denied;
  });
  document.querySelectorAll(".admin-nav-group").forEach(g=>g.hidden=!g.querySelector("button[data-tab]:not([hidden])"));
  document.querySelectorAll(".admin-recent-card,.admin-phone-card").forEach(c=>c.hidden=!adminTeamOwner);
  document.querySelector(".admin-account small").textContent=adminTeamRoles[adminTeamRole]||"Admin";
  $("panel").classList.toggle("staff-admin",!adminTeamOwner);
  if(!adminTeamOwner){
    document.querySelector(".admin-welcome h2").textContent="Welcome back, "+adminTeamRoles[adminTeamRole]+".";
    document.querySelector(".admin-welcome p").textContent="Manage the sections assigned to you by the owner.";
  }
}
function loadStaffDashboard(){
  const metrics=$("metrics");metrics.replaceChildren();
  for(const p of adminTeamPermissions){
    const card=el("div","",metrics);card.className="metric";
    el("small","Access granted",card);el("strong",adminTeamLabels[p],card);el("span","Active permission",card);
  }
  $("adminRecentEntries").replaceChildren();
}
async function teamRpc(name,args){
  const {data,error}=await db.rpc(name,args);
  if(error)throw new Error(error.message);return data;
}
function teamButton(parent,label,fn,cls=""){
  const button=el("button",label,parent);button.type="button";if(cls)button.className=cls;
  button.onclick=async()=>{button.disabled=true;try{await fn()}catch(e){feedback(e.message||"Request failed.")}finally{button.disabled=false}};
  return button;
}
function teamMemberLabel(member){
  return member.name||member.username||member.email||"Nexus account";
}
async function loadAdminTeam(){
  if(!adminTeamOwner)return;
  const root=$("teamContent");root.replaceChildren();
  const overview=el("div","",root);overview.className="card team-intro";
  el("h2","Admin team",overview);
  el("p","Give trusted players their own admin login and choose exactly what they can manage. Only the owner can add, edit or remove access.",overview);
  const add=el("section","",root);add.className="card team-card";
  el("h3","Add an admin",add);el("p","The player must already have a verified Nexus account.",add);
  const search=el("div","",add);search.className="team-search";
  const query=el("input","",search);query.type="text";query.placeholder="Exact email or @username";query.setAttribute("aria-label","Exact email or username");
  const found=el("div","",add);
  const find=teamButton(search,"Find account",async()=>{
    if(!query.value.trim()){feedback("Enter the player's exact email or username.");return;}
    found.textContent="Searching…";
    try{
      const matches=await teamRpc("nexus_admin_team_find",{p_query:query.value.trim()});found.replaceChildren();
      if(!matches?.length){el("p","No account found. Ask them to register first.",found);return;}
      for(const member of matches)renderTeamMember(found,member);
    }catch(e){found.replaceChildren();throw e;}
  },"admin-primary");
  query.onkeydown=e=>{if(e.key==="Enter")find.click()};
  const list=el("section","",root);list.className="card team-card";
  const header=el("div","",list);header.className="admin-section-head";el("h3","Current team",header);
  const status=el("p","Loading team…",list);
  try{
    const members=await teamRpc("nexus_admin_team_list");status.remove();
    el("small",(members||[]).length+" administrator(s) · Owner protected",header);
    for(const member of members||[])renderTeamMember(list,member,true);
  }catch(e){status.textContent=e.message}
}
function renderTeamMember(parent,member,existing=false){
  const row=el("article","",parent);row.className="team-member";
  const head=el("div","",row);head.className="team-member-head";
  const avatar=el("span",teamMemberLabel(member).slice(0,1).toUpperCase(),head);avatar.className="team-avatar";
  const info=el("div","",head);info.className="team-copy";
  el("strong",teamMemberLabel(member),info);el("small",member.email||member.user_id,info);
  const badge=el("span",adminTeamRoles[member.role]||"Player",head);badge.className="team-role";
  if(member.role==="owner"){el("p","Full access · Owner account cannot be changed or removed.",row);return;}
  if(!existing&&member.confirmed===false){el("p","This player must verify their account first.",row);return;}
  const editor=el("details","",row);editor.className="team-editor";editor.open=!existing;
  el("summary",existing?"Edit permissions":"Choose admin role",editor);
  const label=el("label","Role",editor);const role=el("select","",label);
  for(const k of ["manager","tournament","support","custom"]){const option=el("option",adminTeamRoles[k],role);option.value=k}
  role.value=member.role&&member.role!=="owner"?member.role:"tournament";
  const permissions=el("div","",editor);permissions.className="team-permissions";
  let selected=new Set(member.permissions||adminTeamPresets[role.value]||[]);
  const draw=()=>{
    permissions.replaceChildren();
    for(const [key,title] of Object.entries(adminTeamLabels)){
      const l=el("label","",permissions);const c=el("input","",l);c.type="checkbox";c.checked=selected.has(key);c.disabled=role.value!=="custom";
      c.onchange=()=>c.checked?selected.add(key):selected.delete(key);
      el("span",title,l);
    }
  };
  role.onchange=()=>{if(role.value!=="custom")selected=new Set(adminTeamPresets[role.value]);draw()};draw();
  el("small","Team management, website settings, reports and permanent account deletion remain owner-only.",editor);
  const actions=el("div","",editor);actions.className="item-actions";
  teamButton(actions,existing?"Save permissions":"Grant admin access",async()=>{
    if(!selected.size)throw new Error("Select at least one permission.");
    if(!confirm("Grant "+adminTeamRoles[role.value]+" access to "+teamMemberLabel(member)+"?"))return;
    await teamRpc("nexus_admin_team_save",{p_user:member.user_id,p_role:role.value,p_permissions:[...selected]});
    feedback("Admin permissions saved.");await loadAdminTeam();
  },"admin-primary");
  if(existing||member.role)teamButton(actions,"Remove admin access",async()=>{
    if(!confirm("Remove all admin access from "+teamMemberLabel(member)+"? Their player account will stay active."))return;
    await teamRpc("nexus_admin_team_revoke",{p_user:member.user_id});feedback("Admin access removed.");await loadAdminTeam();
  },"danger");
}
let teamResultsVersion=0,teamSelectedTournament="";
async function loadTeamResults(){
  if(!canAdminTab("results"))return;
  const root=$("teamResults"),version=++teamResultsVersion;root.replaceChildren();
  const panel=el("section","",root);panel.className="card team-card";
  el("h2","Match results",panel);el("p","Enter results for approved participants. Prize amounts follow the tournament's configured rewards.",panel);
  const select=el("select","",panel);select.setAttribute("aria-label","Tournament");
  const placeholder=el("option","Choose tournament",select);placeholder.value="";
  const {data,error}=await db.from("tournaments").select("id,name,match_date").eq("deleted",false).order("match_date",{ascending:false});
  if(version!==teamResultsVersion)return;
  if(error){el("p",error.message,panel);return;}
  for(const t of data||[]){const o=el("option",t.name+" · "+formatRoomTime(t.match_date),select);o.value=t.id;}
  if((data||[]).some(t=>t.id===teamSelectedTournament))select.value=teamSelectedTournament;
  const list=el("div","",root);
  let request=0;
  const draw=async()=>{
    const current=++request,id=select.value;teamSelectedTournament=id;list.replaceChildren();
    if(!id)return;
    el("p","Loading approved entries…",list);
    try{
      const entries=await teamRpc("nexus_team_result_entries",{p_tournament:id});
      if(current!==request||version!==teamResultsVersion)return;
      list.replaceChildren();
      if(!entries?.length){el("p","No approved entries.",list);return;}
      for(const r of entries){
        const card=el("article","",list);card.className="card team-card";
        el("h3",r.team_name,card);
        if(r.refund_status==="paid")el("small","Entry-fee refund already paid.",card);
        const fields=el("div","",card);fields.className="team-result-fields";
        const position=field(fields,"Position",r.position??"","number"),kills=field(fields,"Kills",r.kills??0,"number"),points=field(fields,"Points",r.points??0,"number");
        position.min="1";kills.min=points.min="0";position.step=kills.step=points.step="1";
        if(r.prize_won!=null)el("p","Saved reward: PKR "+Number(r.prize_won).toLocaleString("en-PK"),card);
        const save=teamButton(card,"Save result",async()=>{
          const values=[position,kills,points].map(i=>i.value===""?NaN:Number(i.value));
          if(!values.every(Number.isSafeInteger)||values[0]<1||values[1]<0||values[2]<0)throw new Error("Enter a position and valid non-negative kills and points.");
          await teamRpc("nexus_team_save_result",{p_entry:r.id,p_position:values[0],p_kills:values[1],p_points:values[2]});
          feedback("Result and configured prize saved.");await draw();
        },"admin-primary");
        if(!adminTeamOwner&&r.own){save.disabled=true;el("small","The owner must review your own result.",card);}
      }
    }catch(e){if(current===request&&version===teamResultsVersion){list.replaceChildren();el("p",e.message,list)}}
  };
  select.onchange=draw;await draw();
}
function teamPaymentAction(id,action){
  return db.rpc("nexus_team_payment_action",{p_entry:id,p_action:action});
}
