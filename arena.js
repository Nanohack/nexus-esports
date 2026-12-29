/* Nexus Arena — player experience. No wallet, balance, or earnings data. */
let arenaAvailability = new Map(), arenaProfileState = null, arenaSelected = null, arenaVisitUser = null, arenaVisitDate = null;
let arenaHomeFingerprint = "";
let arenaDirectoryMode = "all", arenaDirectorySearch = "";
async function arenaCall(act,arg={}) {
  const {data,error}=await db.rpc("nexus_arena",{act,arg});
  if(error)throw error;return data;
}
function arenaElement(tag,text,parent,cls){return make(tag,text,parent,cls);}
function arenaButton(parent,label,fn,cls="secondary"){
  const b=arenaElement("button",label,parent,cls);b.type="button";
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await fn()}catch(e){alert(e.message||"Action unavailable. Please try again.")}finally{if(b.isConnected)b.disabled=false}};
  return b;
}
function arenaInput(parent,label,value="",type="text",max=180){
  const lab=arenaElement("label",label,parent,"arena-field");const input=arenaElement(type==="textarea"?"textarea":"input","",lab);
  if(type!=="textarea")input.type=type;input.value=value??"";input.maxLength=max;return input;
}
function arenaLevel(stats){const xp=Math.max(0,Number(stats?.xp)||0);return {xp,level:Math.floor(xp/250)+1,progress:xp%250};}
function arenaAchievements(p){
  const s=p.stats||{};return [
    ["First battle","Finish an official match",s.played>=1],
    ["Champion","Win an official match",s.wins>=1],
    ["Sharpshooter","Earn 25 official kills",s.kills>=25],
    ["Veteran","Finish 10 official matches",s.played>=10],
    ["On a roll","Visit 3 days in a row",p.streak>=3],
    ["Elite","Reach level 5",arenaLevel(s).level>=5]
  ];
}
function arenaProgress(parent,p,compact=false){
  const s=p.stats||{},lv=arenaLevel(s);
  const top=arenaElement("div","",parent,"arena-progress-top");
  const icon=arenaElement("div",String(lv.level),top,"arena-level "+(p.frame||"cyan"));icon.setAttribute("aria-label","Level "+lv.level);
  const info=arenaElement("div","",top,"arena-progress-info");
  arenaElement("h3",lv.level>=10?"Nexus elite":lv.level>=5?"Arena veteran":"Arena contender",info);
  arenaElement("p",lv.xp+" XP · "+p.streak+" day streak",info);
  const bar=arenaElement("progress","",info);bar.max=250;bar.value=lv.progress;bar.setAttribute("aria-label","XP toward next level");
  arenaElement("small",(250-lv.progress)+" XP to next level",info);
  if(!compact){const metrics=arenaElement("div","",parent,"arena-metrics");for(const [key,label] of [["played","Matches"],["wins","Wins"],["kills","Kills"],["points","Points"]]){const metric=arenaElement("div","",metrics);arenaElement("strong",String(s[key]||0),metric);arenaElement("small",label,metric);}}
}
async function arenaLoadHome(recordVisit=false){
  const root=document.getElementById("arenaHome");if(!root||!currentUser)return;
  const id=currentUser.id;
  try{
    const date=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi",dateStyle:"short"}).format(new Date());
    const p=await arenaCall(recordVisit||arenaVisitUser!==id||arenaVisitDate!==date?"visit":"profile");if(currentUser?.id!==id)return;
    arenaVisitUser=id;arenaVisitDate=date;const fingerprint=JSON.stringify(p);if(arenaHomeFingerprint===fingerprint&&root.querySelector(".arena-progress-top"))return;arenaHomeFingerprint=fingerprint;arenaProfileState=p;root.replaceChildren();
    const head=arenaElement("div","",root,"section-heading");arenaElement("h2","Player progression",head);
    arenaButton(head,"Player hub →",()=>showPage("arenaPlayer"),"text-button");
    arenaProgress(root,p,true);
    const badges=arenaElement("div","",root,"arena-badges");
    const earned=arenaAchievements(p).filter(x=>x[2]);
    if(!earned.length)arenaElement("small","Play your first official match to earn achievements.",badges);
    else earned.forEach(x=>arenaElement("span",x[0],badges,"arena-badge earned"));
  }catch(e){root.textContent="Player progression temporarily unavailable.";console.warn(e.message);}
}
async function arenaLoadPlayer(){
  const root=document.getElementById("arenaPlayerContent");if(!root||!currentUser)return;
  const id=currentUser.id;root.textContent="Loading player hub…";
  try{
    const p=await arenaCall("profile");if(currentUser?.id!==id)return;arenaProfileState=p;root.replaceChildren();
    const card=arenaElement("section","",root,"glass arena-card");
    arenaElement("h2","Your player level",card);arenaProgress(card,p);
    arenaElement("small","XP: 50 per official match, 100 per win, 5 per kill and 1 per official point.",card);
    const achievements=arenaElement("section","",root,"glass arena-card");arenaElement("h2","Achievements",achievements);
    const grid=arenaElement("div","",achievements,"arena-achievement-grid");
    for(const [name,desc,earned] of arenaAchievements(p)){
      const badge=arenaElement("div","",grid,"arena-achievement "+(earned?"earned":"locked"));arenaElement("strong",(earned?"✓ ":"◇ ")+name,badge);arenaElement("small",desc,badge);
    }
    const history=arenaElement("section","",root,"glass arena-card");arenaElement("h2","Match performance",history);
    const rows=p.history||[];if(!rows.length)arenaElement("p","Official match results will appear here.",history);
    const max=Math.max(1,...rows.map(x=>Math.max(0,Number(x.points)||0)));
    for(const m of rows){const row=arenaElement("div","",history,"arena-chart-row");arenaElement("strong",m.name,row);arenaElement("small",(m.kills||0)+" kills · "+(m.points||0)+" points"+(m.position?" · #"+m.position:""),row);const bar=arenaElement("progress","",row);bar.max=max;bar.value=Math.max(0,Number(m.points)||0);bar.setAttribute("aria-label",m.name+" points");}
    const identity=arenaElement("section","",root,"glass arena-card");
    arenaElement("h2","Digital player ID",identity);
    const digital=arenaElement("div","",identity,"arena-id "+p.frame);arenaElement("small","NEXUS ESPORTS",digital);arenaElement("strong",p.alias,digital);arenaElement("span","Level "+arenaLevel(p.stats).level+" · "+p.followers+" followers",digital);arenaElement("code",p.player_id,digital);
    arenaButton(identity,"Copy player ID",async()=>{await navigator.clipboard.writeText(p.player_id);});
    const alias=arenaInput(identity,"Display name",p.alias,"text",30);
    const bio=arenaInput(identity,"Short bio",p.bio,"textarea",180);
    const label=arenaElement("label","Profile frame",identity,"arena-field");const frame=arenaElement("select","",label);
    ["cyan","gold","violet"].forEach(v=>{const opt=arenaElement("option",v[0].toUpperCase()+v.slice(1),frame);opt.value=v});frame.value=p.frame;
    const flag=(text,value)=>{const lab=arenaElement("label","",identity,"arena-check");const cb=arenaElement("input","",lab);cb.type="checkbox";cb.checked=!!value;arenaElement("span",text,lab);return cb;};
    const visible=flag("Show my profile to signed-in players (name, bio, stats and follower count)",p.visible);
    const looking=flag("Looking for teammates",p.looking);looking.disabled=!visible.checked;visible.onchange=()=>{looking.disabled=!visible.checked;if(!visible.checked)looking.checked=false;};
    const msg=arenaElement("p","",identity,"arena-status");msg.setAttribute("role","status");
    arenaButton(identity,"Save player profile",async()=>{await arenaCall("save_profile",{alias:alias.value.trim(),bio:bio.value.trim(),frame:frame.value,visible:visible.checked,looking:visible.checked&&looking.checked});msg.textContent="Profile saved.";await arenaLoadHome();await arenaLoadPlayer();},"primary");
    arenaButton(identity,"Find teammates",()=>showPage("arenaDirectory"));
  }catch(e){root.textContent=e.message||"Player hub unavailable.";}
}
async function arenaLoadDirectory(){
  const root=document.getElementById("arenaDirectoryContent");if(!root||!currentUser)return;
  root.replaceChildren();
  const toolbar=arenaElement("div","",root,"glass arena-card");
  const search=arenaInput(toolbar,"Search player name",arenaDirectorySearch,"search",60);
  const filter=arenaElement("select","",toolbar);filter.setAttribute("aria-label","Filter players");
  for(const [v,l] of [["all","All public profiles"],["looking","Looking for teammates"],["following","Following"]]){const o=arenaElement("option",l,filter);o.value=v;}filter.value=arenaDirectoryMode;
  const list=arenaElement("div","",root,"arena-directory-list");let seq=0;
  const render=async()=>{const request=++seq;arenaDirectoryMode=filter.value;arenaDirectorySearch=search.value.trim();list.textContent="Loading community…";
    try{const rows=await arenaCall("directory",{search:arenaDirectorySearch,looking:filter.value==="looking",following:filter.value==="following"});if(request!==seq||!list.isConnected)return;list.replaceChildren();
      if(!rows.length)arenaElement("p","No matching public profiles yet.",list,"glass arena-card");
      for(const p of rows){const card=arenaElement("article","",list,"glass arena-card");const top=arenaElement("div","",card,"arena-progress-top");
        arenaElement("div",p.alias.slice(0,2).toUpperCase(),top,"arena-level "+p.frame);const info=arenaElement("div","",top);arenaElement("h3",p.alias,info);arenaElement("small","Level "+arenaLevel(p.stats).level+" · "+p.followers+" followers",info);
        if(p.looking)arenaElement("span","Looking for squad",card,"arena-badge earned");if(p.bio)arenaElement("p",p.bio,card);
        arenaElement("p",(p.stats?.wins||0)+" wins · "+(p.stats?.kills||0)+" kills · "+(p.stats?.points||0)+" points",card);
        arenaButton(card,p.following?"Unfollow":"Follow",async()=>{await arenaCall("follow",{id:p.player_id,on:!p.following});await render();});
      }
    }catch(e){if(request===seq)list.textContent=e.message||"Directory unavailable.";}
  };
  arenaButton(toolbar,"Search",render,"primary");filter.onchange=render;search.onkeydown=e=>{if(e.key==="Enter")render();};await render();
}
let arenaAvailabilityVersion=0;
async function arenaRefreshAvailability(){
  const version=++arenaAvailabilityVersion,userId=currentUser?.id;
  try{const rows=await arenaCall("tournaments");if(version===arenaAvailabilityVersion&&currentUser?.id===userId)arenaAvailability=new Map((rows||[]).map(x=>[x.id,x]));}catch(e){console.warn("Tournament capacity unavailable:",e.message);}
}
function arenaFull(t){const c=arenaAvailability.get(t.id);return c?.capacity!=null&&c.used>=c.capacity;}
function arenaDecorateCard(t,content){
  const c=arenaAvailability.get(t.id);
  if(c?.capacity!=null){const cap=arenaElement("div","",content,"arena-slot");arenaElement("small",c.used+"/"+c.capacity+" slots occupied",cap);const p=arenaElement("progress","",cap);p.max=c.capacity;p.value=Math.min(c.used,c.capacity);p.setAttribute("aria-label","Tournament capacity");}
  arenaButton(content,t.mode==="Clash Squad"?"Rules & bracket →":"Match details →",()=>arenaShowTournament(t.id),"secondary arena-detail-button");
}
function arenaMaintenance(){
  const on=settings?.arena_maintenance==="on",node=document.getElementById("arenaMaintenance");
  if(node)node.classList.toggle("hidden",!on);return on;
}
async function arenaShowTournament(id){
  arenaSelected=id;showPage("arenaTournament");await arenaRenderTournament();
}
function arenaBracket(parent,rows,admin=false,onWinner=null){
  if(!rows?.length){arenaElement("p","Bracket has not been published yet.",parent);return;}
  const wrap=arenaElement("div","",parent,"arena-bracket");
  const rounds=[...new Set(rows.map(x=>x.round))];
  for(const r of rounds){const col=arenaElement("section","",wrap,"arena-round");arenaElement("h3","Round "+r,col);
    for(const m of rows.filter(x=>x.round===r)){
      const box=arenaElement("div","",col,"arena-match");for(const [i,name] of [[1,m.a],[2,m.b||"BYE"]]){const team=arenaElement("div",name,box,"arena-team "+(m.winner===i?"winner":""));if(m.winner===i)arenaElement("span","✓",team);}
      if(admin&&m.b&&r===Math.max(...rounds)){arenaButton(box,"Team A wins",()=>onWinner(m,1));arenaButton(box,"Team B wins",()=>onWinner(m,2));}
    }
  }
  const last=rows.filter(m=>m.round===Math.max(...rounds));if(last.length===1&&last[0].winner&&!(last[0].b===null&&rounds.length===1))arenaElement("h3","Champion: "+(last[0].winner===1?last[0].a:last[0].b),parent);
}
async function arenaRenderTournament(){
  const root=document.getElementById("arenaTournamentContent"), t=allTournaments.find(t=>t.id===arenaSelected);if(!root)return;if(!t){root.textContent="This tournament is no longer listed.";return;}
  const id=t.id;root.textContent="Loading tournament…";
  await arenaRefreshAvailability();if(arenaSelected!==id)return;
  if(!allTournaments.some(x=>x.id===id)){root.textContent="This tournament is no longer listed.";return;}
  root.replaceChildren();const card=arenaElement("section","",root,"glass arena-card");
  arenaElement("h2",t.name,card);arenaElement("p",t.mode+" · "+matchCalendarDate(t.match_date),card);
  const c=arenaAvailability.get(id);if(c?.capacity!=null){arenaElement("h3",c.used+" / "+c.capacity+" slots",card);const p=arenaElement("progress","",card);p.max=c.capacity;p.value=Math.min(c.used,c.capacity);}
  arenaElement("h3","Tournament rules",card);arenaElement("p",t.arena_rules||"Standard Nexus fair play rules apply.",card,"arena-preline");
  if(!t.arena_rules)arenaButton(card,"Read fair play rules",()=>showPage("rules"));
  if(t.status==="upcoming"&&!joined.has(id)){
    if(arenaMaintenance())arenaElement("p","Registration paused for maintenance.",card);
    else if(arenaFull(t))arenaButton(card,c?.queued?"Leave waitlist":"Join waitlist",async()=>{await arenaCall(c?.queued?"wait_leave":"wait_join",{tournament:id});await arenaRenderTournament();},"primary");
    else {arenaButton(card,"Register now",()=>startRegistration(id),"primary");if(c?.queued)arenaButton(card,"Leave waitlist",async()=>{await arenaCall("wait_leave",{tournament:id});await arenaRenderTournament();});}
    if(c?.capacity!=null)arenaElement("small","Waitlist alerts do not reserve a slot. Registration remains first come, first served.",card);
  }
  const bracket=arenaElement("section","",root,"glass arena-card");arenaElement("h2",t.mode==="Clash Squad"?"Tournament bracket":"Results",bracket);
  if(t.mode==="Clash Squad"){
    try{arenaBracket(bracket,await arenaCall("bracket",{tournament:id}));}catch(e){arenaElement("p",e.message,bracket);}
  }else {
    try {
      const rows=await arenaCall("standings",{tournament:id});
      if(!rows.length)arenaElement("p","Official results have not been published yet.",bracket);
      else {
        const mvp=[...rows].filter(r=>r.kills!=null).sort((a,b)=>Number(b.kills||0)-Number(a.kills||0)||Number(b.points||0)-Number(a.points||0))[0];
        if(mvp)arenaElement("h3","Top kills: "+mvp.team+" · "+mvp.kills,bracket);
        const table=arenaElement("table","",bracket,"arena-standings");
        const head=arenaElement("tr","",arenaElement("thead","",table));["Team","Pos.","Kills","Points"].forEach(k=>arenaElement("th",k,head));
        const body=arenaElement("tbody","",table);for(const r of rows){const tr=arenaElement("tr","",body);[r.team,r.position??"—",r.kills??"—",r.points??"—"].forEach(v=>arenaElement("td",String(v),tr));}
      }
    }catch(e){arenaElement("p",e.message,bracket);}
    arenaButton(bracket,"Season leaderboard",()=>{showPage("leaderboard");return loadSeasonLeaderboard();});
  }
  if(t.status==="ended"&&joined.has(id)){
    const feedback=arenaElement("section","",root,"glass arena-card");arenaElement("h2","Rate this tournament",feedback);
    const rating=arenaElement("select","",feedback);rating.setAttribute("aria-label","Rating");for(let i=5;i>=1;i--){const o=arenaElement("option",i+" / 5",rating);o.value=i;}
    const message=arenaInput(feedback,"Feedback (optional)","","textarea",1000);
    const messageStatus=arenaElement("p","",feedback);messageStatus.setAttribute("role","status");
    arenaButton(feedback,"Send feedback",async()=>{await arenaCall("feedback",{tournament:id,rating:Number(rating.value),message:message.value.trim()});messageStatus.textContent="Thank you. Feedback sent privately to Nexus admins."},"primary");
  }
}
async function arenaSquadExtras(team){
  if(!team||!currentUser)return;
  const root=document.getElementById("squadContent"),id=currentUser.id;
  try{const d=await arenaCall("squad");if(!d||currentUser?.id!==id||!root||root.closest(".page")?.classList.contains("hidden")||document.getElementById("npSquad")?.hidden||root.dataset.squadId!==team.id)return;
    if(typeof npRenderSquadSummary==="function")npRenderSquadSummary(team,d);
    root.querySelector(".arena-squad-extras")?.remove();
    const card=arenaElement("section","",root,"glass arena-card arena-squad-extras");
    const banner=arenaElement("div","",card,"arena-squad-banner");banner.style.borderColor=d.color;
    if(d.banner){const img=arenaElement("img","",banner);img.src=d.banner;img.alt="Squad banner";}
    const badge=arenaElement("div","",banner,"arena-squad-logo");badge.style.backgroundColor=d.color;
    if(d.logo){const img=arenaElement("img","",badge);img.src=d.logo;img.alt="Squad logo";}else badge.textContent=team.name.slice(0,2).toUpperCase();
    arenaElement("strong",team.name,banner);arenaElement("p","Squad rank #"+(d.rank||1)+" · "+(d.stats?.points||0)+" member points · "+(d.stats?.wins||0)+" member wins",card);
    const co=team.members.find(x=>x.user_id===d.co_captain);arenaElement("p","Co-captain: "+(co?.name||"Not assigned"),card);
    if(d.co_captain===id&&d.invite_code)arenaButton(card,"Copy squad invite",()=>navigator.clipboard.writeText(d.invite_code));
    if(team.captain!==id)return;
    const role=arenaElement("select","",card);role.setAttribute("aria-label","Co-captain");const empty=arenaElement("option","No co-captain",role);empty.value="";
    for(const m of team.members.filter(x=>x.user_id!==id)){const o=arenaElement("option",m.name,role);o.value=m.user_id;}role.value=d.co_captain||"";
    arenaButton(card,"Save co-captain",async()=>{await arenaCall("squad_role",{user_id:role.value});await arenaSquadExtras(team);});
    const color=arenaInput(card,"Squad accent",d.color,"color");
    const logo=arenaInput(card,"Upload squad logo","","file");logo.accept="image/jpeg,image/png,image/webp";
    const b=arenaInput(card,"Upload squad banner","","file");b.accept=logo.accept;
    const upload=async input=>{const file=input.files[0];if(!file)return null;if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024)throw Error("Choose JPG, PNG or WebP up to 5 MB.");const path=id+"/"+crypto.randomUUID(),bucket=db.storage.from("avatars");const {error}=await bucket.upload(path,file);if(error)throw error;return bucket.getPublicUrl(path).data.publicUrl;};
    arenaButton(card,"Save squad branding",async()=>{await arenaCall("squad_brand",{color:color.value,logo:(await upload(logo))||d.logo,banner:(await upload(b))||d.banner});await arenaSquadExtras(team);},"primary");
    arenaButton(card,"Remove uploaded images",async()=>{if(confirm("Remove logo and banner from squad display?")){await arenaCall("squad_brand",{color:color.value,logo:null,banner:null});await arenaSquadExtras(team);}});
  }catch(e){console.warn("Squad branding unavailable:",e.message);}
}

let arenaAvailabilityPollBusy=false;
async function arenaPollAvailability(){
  if(arenaAvailabilityPollBusy||!currentUser||document.visibilityState==="hidden")return;
  const page=document.querySelector(".page:not(.hidden)")?.id;
  if(!["home","registration","upcoming","live","ended","arenaTournament"].includes(page))return;
  arenaAvailabilityPollBusy=true;
  try{
    const old=JSON.stringify([...arenaAvailability.entries()].sort());
    await arenaRefreshAvailability();
    if(old===JSON.stringify([...arenaAvailability.entries()].sort()))return;
    await loadTournaments();
    if(page==="arenaTournament"){if(!allTournaments.some(t=>t.id===arenaSelected)||(!document.querySelector("#arenaTournament textarea:focus")&&!document.querySelector("#arenaTournament textarea")?.value))await arenaRenderTournament();}
    await loadPlayerDashboard();
  }catch(e){console.warn("Arena live refresh unavailable",e.message);}
  finally{arenaAvailabilityPollBusy=false;}
}
setInterval(()=>arenaPollAvailability(),20000);

function arenaToggleTheme(){const root=document.documentElement,on=root.classList.toggle("arena-low-light");try{localStorage.setItem("nexus-arena-low-light",on?"1":"0");}catch{}}
try{document.documentElement.classList.toggle("arena-low-light",localStorage.getItem("nexus-arena-low-light")==="1");}catch{}
