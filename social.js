/* Nexus player discovery — opt-in profiles, paginated connections and follow controls. */
let socialPlayerId=null,socialListId=null,socialListKind="followers";
let socialQuickVersion=0,socialQuickTimer=null,socialProfileVersion=0,socialListVersion=0,socialDirectoryVersion=0;
let socialProfilePolling=false;
const socialFollowBusy=new Set();
const socialEl=id=>document.getElementById(id);
const socialActive=(page,owner)=>!!owner&&currentUser?.id===owner&&!!socialEl(page)&&!socialEl(page).classList.contains("hidden");
function socialBack(){if(history.state?.nexusPlayer?.owner===currentUser?.id&&history.length>1)history.back();else showPage("home");}
function socialIcon(parent,type){
  const paths={search:"M21 21l-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",follow:"M16 21v-2a6 6 0 0 0-12 0v2m10-12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm3 4h6m-3-3v6",view:"M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",people:"M3 21v-2a6 6 0 0 1 12 0v2M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm5-4a4 4 0 0 1 0 8m-1 3a5 5 0 0 1 5 5v1"};
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");svg.setAttribute("fill","none");svg.setAttribute("stroke","currentColor");svg.setAttribute("stroke-width","1.8");svg.setAttribute("stroke-linecap","round");svg.setAttribute("stroke-linejoin","round");const path=document.createElementNS("http://www.w3.org/2000/svg","path");path.setAttribute("d",paths[type]);svg.appendChild(path);parent.appendChild(svg);
}
function socialButton(parent,label,fn,cls="",icon){
  const b=make("button","",parent,"social-button "+cls);b.type="button";if(icon)socialIcon(b,icon);make("span",label,b);b.onclick=fn;return b;
}
function socialAvatar(parent,p,cls="social-avatar"){
  const box=make("div","",parent,cls+" np-frame-"+(p.frame||"cyan"));
  const initials=npInitials(p.alias);
  if(p.photo){const img=make("img","",box);img.src=p.photo;img.alt="";img.loading="lazy";img.onerror=()=>{box.replaceChildren();make("span",initials,box);};}else make("span",initials,box);
  return box;
}
function socialFeedback(parent,text,cls="social-feedback"){const el=make("p",text,parent,cls);el.setAttribute("role","status");return el;}
async function socialToggle(p,button,onChange,feedback){
  if(p.is_self||!currentUser||(p.private&&!p.is_following))return;
  const owner=currentUser.id,key=owner+":"+p.player_id;
  if(socialFollowBusy.has(key))return;
  socialFollowBusy.add(key);button.disabled=true;feedback.textContent="";
  try{
    await arenaCall("follow",{id:p.player_id,on:!p.is_following});
    if(currentUser?.id!==owner)return;
    const fresh=p.private?{...p,is_following:false}:await arenaCall("social_profile",{id:p.player_id});
    if(currentUser?.id!==owner)return;
    await onChange(fresh);
  }catch(e){if(feedback.isConnected)feedback.textContent=e.message||"Could not update follow. Try again.";}
  finally{socialFollowBusy.delete(key);if(button.isConnected)button.disabled=false;}
}
function socialCard(parent,p,{onOpen,onChanged}={}){
  const card=make("article","",parent,"social-result-row");
  const render=(player)=>{
    card.replaceChildren();
    socialAvatar(card,player);
    const detail=make("div","",card,"social-result-detail");
    const name=make("div","",detail,"social-result-name");make("strong",player.alias,name);if(!player.private)make("span","Lv. "+arenaLevel(player.stats).level,name,"social-level");
    if(player.private)make("small","Private profile",detail,"social-result-count");else {if(player.username)make("small","@"+player.username,detail,"np-handle");make("small",player.followers+" Followers • "+player.following_count+" Following",detail,"social-result-count");if(player.player_code)make("small",player.player_code+(player.free_fire_uid?" • UID "+player.free_fire_uid:""),detail,"social-result-squad");}
    if(player.squad?.name)make("small",player.squad.name,detail,"social-result-squad");
    const actions=make("div","",card,"social-result-actions");
    const info=socialFeedback(card,"");
    if(!player.is_self&&(!player.private||player.is_following)){
      const btn=socialButton(actions,player.is_following?(player.private?"Unfollow":"Following"):"Follow",()=>socialToggle(player,btn,async fresh=>{if(!card.isConnected)return;render(fresh);if(onChanged)await onChanged(fresh,card);},info),player.is_following?"social-outline":"social-primary",player.is_following?null:"follow");btn.setAttribute("aria-label",player.is_following?"Unfollow "+player.alias:"Follow "+player.alias);
    }else if(player.is_self)make("span","You",actions,"social-you");
    if(!player.private)socialButton(actions,"View",()=>onOpen?onOpen(player):socialOpenProfile(player.player_id),"social-outline","view");
  };
  render(p);return card;
}
function socialTeamCard(parent,team,{onOpen}={}){
  const card=make("article","",parent,"social-result-row social-team-result");
  const logo=make("div","",card,"social-avatar np-squad-logo");npImage(logo,team.logo,team.name);
  const detail=make("div","",card,"social-result-detail");make("strong",team.name,detail);
  make("small",team.is_squad?(team.members+"/5 squad members"):"Tournament team",detail,"social-result-count");
  if(team.captain_alias)make("small",(team.is_squad?"Captain: ":"Owner: ")+team.captain_alias,detail,"social-result-squad");
  const actions=make("div","",card,"social-result-actions");
  if(team.captain_player_id)socialButton(actions,team.is_squad?"Captain":"Owner",()=>onOpen?onOpen(team):socialOpenProfile(team.captain_player_id),"social-outline","view");
  return card;
}
function socialCloseSearch(clear=false){
  ++socialQuickVersion;clearTimeout(socialQuickTimer);
  const panel=socialEl("socialQuickResults"),input=socialEl("socialSearchInput");
  if(panel){panel.hidden=true;panel.replaceChildren();}
  if(input){input.setAttribute("aria-expanded","false");if(clear)input.value="";}
}
function socialOpenDirectory(query="",filter="all"){
  arenaDirectorySearch=String(query).trim().slice(0,80);arenaDirectoryMode=["all","looking","following"].includes(filter)?filter:"all";socialCloseSearch();showPage("arenaDirectory");
}
function socialOpenProfile(id){
  if(!currentUser||!id)return;socialPlayerId=id;socialCloseSearch();showPage("arenaSocialProfile");
}
function socialOpenConnections(id,kind){
  if(!currentUser||!id)return;socialListId=id;socialListKind=kind==="following"?"following":"followers";socialCloseSearch();showPage("arenaSocialConnections");
}
function socialQuickSearch(){
  const q=socialEl("socialSearchInput"),panel=socialEl("socialQuickResults"),query=q.value.trim(),owner=currentUser?.id;
  clearTimeout(socialQuickTimer);const version=++socialQuickVersion;
  if(!owner||!query){socialCloseSearch();return;}
  panel.hidden=false;q.setAttribute("aria-expanded","true");panel.replaceChildren();socialFeedback(panel,"Searching players and teams…");
  socialQuickTimer=setTimeout(async()=>{
    try{
      const data=await arenaCall("social_search",{search:query,filter:"all",offset:0});
      if(version!==socialQuickVersion||currentUser?.id!==owner||panel.hidden)return;
      panel.replaceChildren();
      const head=make("div","",panel,"social-results-head");make("h3","Search results",head);socialButton(head,"View all ›",()=>socialOpenDirectory(query),"social-link");
      const teams=data.teams||[];
      if(!data.rows.length&&!teams.length){socialFeedback(panel,"No public players or teams found. Try @username, name, ID, UID or team.");return;}
      const list=make("div","",panel,"social-quick-list");
      if(teams.length){make("h4","Teams",list);for(const team of teams.slice(0,2))socialTeamCard(list,team,{onOpen:t=>{arenaDirectorySearch=query;arenaDirectoryMode="all";nexusRememberPage("arenaDirectory");socialOpenProfile(t.captain_player_id);}});}
      if(data.rows.length)make("h4","Players",list);
      for(const p of data.rows.slice(0,4))socialCard(list,p,{onOpen:player=>{
        arenaDirectorySearch=query;arenaDirectoryMode="all";nexusRememberPage("arenaDirectory");socialOpenProfile(player.player_id);
      }});
    }catch(e){if(version===socialQuickVersion&&!panel.hidden){panel.replaceChildren();socialFeedback(panel,"Search unavailable. Please try again.");}}
  },260);
}
function socialInit(){
  const root=socialEl("socialSearch"),input=socialEl("socialSearchInput"),form=socialEl("socialSearchForm"),clear=socialEl("socialSearchClear");
  if(!root||!input||!form||!clear)return;
  input.addEventListener("input",socialQuickSearch);input.addEventListener("focus",()=>{if(input.value.trim())socialQuickSearch();});
  form.addEventListener("submit",e=>{e.preventDefault();const query=input.value;input.blur();socialOpenDirectory(query);});
  clear.onclick=()=>{socialCloseSearch(true);input.focus();};
  document.addEventListener("pointerdown",e=>{if(!root.contains(e.target))socialCloseSearch();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!socialEl("socialQuickResults").hidden){socialCloseSearch();input.blur();}});
}
function socialUpdateDirectoryRoute(){
  if(history.state?.nexusPlayer?.page==="arenaDirectory"&&history.state.nexusPlayer.owner===currentUser?.id)history.replaceState({...history.state,nexusPlayer:nexusRoute("arenaDirectory")},"");
}
async function socialLoadDirectory(){
  const root=socialEl("arenaDirectoryContent"),owner=currentUser?.id;
  if(!root||!owner)return;
  const version=++socialDirectoryVersion;root.replaceChildren();
  const tools=make("div","",root,"np-card social-directory-tools");
  const form=make("form","",tools,"social-directory-form");
  const input=make("input","",form,"social-directory-input");input.type="search";input.placeholder="@username, name, Digital ID, Free Fire UID or team";input.maxLength=80;input.value=arenaDirectorySearch;input.setAttribute("aria-label","Search public players and teams");
  const search=make("button","Search",form,"social-button social-primary");search.type="submit";
  const filter=make("select","",tools,"social-directory-filter");filter.setAttribute("aria-label","Filter players");for(const [v,l] of [["all","All public profiles"],["looking","Looking for teammates"],["following","Following"]]){const o=make("option",l,filter);o.value=v;}filter.value=arenaDirectoryMode;
  make("small","Only players who enable profile visibility appear here.",tools,"social-muted");
  const list=make("div","",root,"social-directory-list"),status=socialFeedback(root,""),more=socialButton(root,"Load more",()=>load(false),"social-outline social-more");more.hidden=true;
  let seq=0,offset=0,hasMore=false,timer;
  const alive=()=>version===socialDirectoryVersion&&socialActive("arenaDirectory",owner)&&root.contains(list);
  const load=async(reset=true)=>{
    const request=++seq;if(reset){offset=0;list.replaceChildren();more.hidden=true;}
    const start=offset,query=arenaDirectorySearch,mode=arenaDirectoryMode;
    more.disabled=true;status.textContent="Loading players…";
    try{
      const data=await arenaCall("social_search",{search:query,filter:mode,offset:start});
      if(request!==seq||!alive())return;
      if(reset)list.replaceChildren();
      const teams=reset?(data.teams||[]):[];
      if(teams.length){make("h3","Teams",list);for(const team of teams)socialTeamCard(list,team);}
      if(reset&&data.rows.length&&teams.length)make("h3","Players",list);
      for(const p of data.rows)socialCard(list,p,{onChanged:async fresh=>{if(alive()&&mode==="following"&&!fresh.is_following)await load(true);}});
      offset=start+data.rows.length;hasMore=!!data.has_more;more.hidden=!hasMore;status.textContent=offset||teams.length?"":"No matching public players or teams.";
    }catch(e){if(request===seq&&alive()){status.textContent=e.message||"Search unavailable. Try again.";more.hidden=!offset;}}
    finally{if(request===seq&&alive())more.disabled=false;}
  };
  const apply=()=>{clearTimeout(timer);if(!alive())return;arenaDirectorySearch=input.value.trim().slice(0,80);arenaDirectoryMode=filter.value;socialUpdateDirectoryRoute();return load(true);};
  form.onsubmit=e=>{e.preventDefault();apply();};input.oninput=()=>{clearTimeout(timer);timer=setTimeout(apply,300);};filter.onchange=apply;
  await load(true);
}
function socialMetric(parent,label,value,icon,color,action){
  const c=npMetric(parent,label,value,icon,color,action);return c;
}
function socialRenderProfile(p){
  const root=socialEl("socialProfileContent");root.replaceChildren();root.dataset.fingerprint=JSON.stringify(p);
  const top=make("section","",root,"np-card np-identity");
  const row=make("div","",top,"np-person");socialAvatar(row,p,"np-avatar");
  const detail=make("div","",row,"np-person-detail");make("h2",p.alias,detail);if(p.username)make("p","@"+p.username,detail,"np-handle");if(p.free_fire_uid)make("small","Free Fire UID: "+p.free_fire_uid,detail,"np-uid");const lv=arenaLevel(p.stats);
  make("span","Lv. "+lv.level,detail,"np-level");
  const xp=make("div","",detail,"np-xp");make("span","XP",xp);const bar=make("progress","",xp);bar.max=250;bar.value=lv.progress;bar.setAttribute("aria-label","XP toward next level");make("small",lv.progress+" / 250",xp);
  if(p.bio)make("p",p.bio,detail,"np-bio");if(p.looking)make("small","Looking for teammates",detail,"social-muted");
  const metrics=make("div","",top,"np-social");
  socialMetric(metrics,"Followers",p.followers,"♟","cyan",()=>socialOpenConnections(p.player_id,"followers"));
  socialMetric(metrics,"Following",p.following_count,"♧","violet",()=>socialOpenConnections(p.player_id,"following"));
  socialMetric(metrics,"Wins",p.stats?.wins,"♛","gold");
  const buttons=make("div","",top,"social-profile-actions"),feedback=socialFeedback(top,"");
  if(!p.is_self){const btn=socialButton(buttons,p.is_following?"Unfollow":"Follow player",()=>socialToggle(p,btn,fresh=>{if(socialPlayerId===p.player_id&&socialActive("arenaSocialProfile",currentUser?.id))socialRenderProfile(fresh);},feedback),p.is_following?"social-outline":"social-primary",p.is_following?null:"follow");}
  else socialButton(buttons,"My profile",()=>openProfile("Overview"),"social-outline");
  if(p.squad){const squad=make("section","",root,"np-card np-squad-summary");make("h3","SQUAD",squad);const line=make("div","",squad,"np-squad-row");const logo=make("div","",line,"np-squad-logo");npImage(logo,p.squad.logo,p.squad.name);const info=make("div","",line,"np-squad-detail");make("strong",p.squad.name,info);make("small",p.squad.role+" • "+p.squad.members+"/5 members",info);}
  const stats=make("div","",root,"np-metrics");socialMetric(stats,"Matches",p.stats?.played,"⚔","cyan");socialMetric(stats,"Kills",p.stats?.kills,"◎","violet");socialMetric(stats,"Points",p.stats?.points,"◆","gold");socialMetric(stats,"Level",lv.level,"★","cyan");
  const id=make("section","",root,"np-card np-player-id"),info=make("div","",id,"np-id-details");make("h3","DIGITAL PLAYER ID",info);make("code",p.player_code||p.player_id,info);socialButton(id,"Copy",async()=>{const value=p.player_code||p.player_id;try{await navigator.clipboard.writeText(value);feedback.textContent="Player ID copied."; }catch{window.prompt("Copy player ID",value);}},"social-outline");
}
async function socialLoadProfile(){
  const root=socialEl("socialProfileContent"),owner=currentUser?.id,id=socialPlayerId,version=++socialProfileVersion;
  if(!root||!owner||!id)return;root.replaceChildren();delete root.dataset.fingerprint;socialFeedback(root,"Loading player…");
  try{
    const p=await arenaCall("social_profile",{id});
    if(version!==socialProfileVersion||socialPlayerId!==id||!socialActive("arenaSocialProfile",owner))return;
    socialRenderProfile(p);
  }catch(e){if(version===socialProfileVersion&&socialActive("arenaSocialProfile",owner)){root.replaceChildren();socialFeedback(root,e.message||"Player profile unavailable.");}}
}
async function socialLoadConnections(){
  const root=socialEl("socialConnectionsContent"),owner=currentUser?.id,id=socialListId,kind=socialListKind,version=++socialListVersion;
  if(!root||!owner||!id)return;root.replaceChildren();
  const title=make("h3","Player connections",root,"social-connections-name");
  const tabs=make("nav","",root,"np-tabbar social-connection-tabs");tabs.setAttribute("aria-label","Player connections");
  const tabButtons={};for(const [key,label] of [["followers","Followers"],["following","Following"]]){const b=make("button",label,tabs,key===kind?"active":"");b.type="button";b.setAttribute("aria-pressed",String(key===kind));b.onclick=()=>socialOpenConnections(id,key);tabButtons[key]=b;}
  const list=make("div","",root,"social-directory-list"),status=socialFeedback(root,"Loading players…"),more=socialButton(root,"Load more",()=>load(false),"social-outline social-more");more.hidden=true;
  let seq=0,offset=0;
  const alive=()=>version===socialListVersion&&socialListId===id&&socialListKind===kind&&socialActive("arenaSocialConnections",owner);
  const load=async(reset=true)=>{
    const request=++seq;if(reset){offset=0;list.replaceChildren();more.hidden=true;}const start=offset;more.disabled=true;status.textContent="Loading players…";
    try{
      const [p,result]=await Promise.all([arenaCall("social_profile",{id}),arenaCall("social_connections",{id,kind,offset:start})]);
      if(request!==seq||!alive())return;
      title.textContent=p.alias;tabButtons.followers.textContent=p.followers+" Followers";tabButtons.following.textContent=p.following_count+" Following";
      for(const player of result.rows)socialCard(list,player,{onChanged:async()=>{if(alive())await load(true);}});
      offset=start+result.rows.length;more.hidden=!result.has_more;const total=kind==="followers"?p.followers:p.following_count;status.textContent=!result.has_more&&offset<total?"Private connections are included in the count but hidden from other players.":offset?"":kind==="followers"?"No followers yet.":"Not following any players yet.";
    }catch(e){if(request===seq&&alive())status.textContent=e.message||"Connections unavailable.";}
    finally{if(request===seq&&alive())more.disabled=false;}
  };
  await load();
}
// Counts refresh from the database while a profile is on screen; no private realtime channels.
async function socialRefreshVisibleCounts(){
  if(socialProfilePolling||!currentUser||document.visibilityState==="hidden"||socialFollowBusy.size)return;
  const owner=currentUser.id;
  if(socialActive("arenaSocialProfile",owner)&&socialPlayerId){
    const id=socialPlayerId,root=socialEl("socialProfileContent"),version=socialProfileVersion;
    if(!root?.dataset.fingerprint)return;
    socialProfilePolling=true;
    try{const p=await arenaCall("social_profile",{id});if(version===socialProfileVersion&&socialPlayerId===id&&socialActive("arenaSocialProfile",owner)&&!socialFollowBusy.size&&root.dataset.fingerprint!==JSON.stringify(p))socialRenderProfile(p);}
    catch(e){if(version===socialProfileVersion&&socialPlayerId===id&&socialActive("arenaSocialProfile",owner)&&e.message==="Player not available"){root.replaceChildren();delete root.dataset.fingerprint;socialFeedback(root,"This profile is no longer public.");}}
    finally{socialProfilePolling=false;}
  }else if(socialActive("profile",owner)&&!["Settings","Squad"].includes(profileView)&&arenaProfileState?.player_id){
    socialProfilePolling=true;
    try{const p=await arenaCall("profile");if(socialActive("profile",owner)&&!["Settings","Squad"].includes(profileView)){const cells=socialEl("npSocial").querySelectorAll(".np-metric strong");if(cells.length>=2){cells[0].textContent=p.followers;cells[1].textContent=p.following;}arenaProfileState=p;}}catch(e){/* next refresh retries */}finally{socialProfilePolling=false;}
  }
}
document.addEventListener("DOMContentLoaded",socialInit,{once:true});
setInterval(socialRefreshVisibleCounts,15000);
