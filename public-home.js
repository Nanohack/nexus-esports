
/* Read-only public competition front door. Uses existing Supabase public policies. */
(function () {
  "use strict";
  const landing = document.getElementById("publicLanding");
  const login = document.getElementById("loginPage");
  const dashboard = document.getElementById("dashboard");
  if (!landing || !login || !dashboard) return;
  const params = new URLSearchParams(location.search);
  const modes = ["All", "Solo", "Duo", "Squad", "Clash Squad"];
  const allowedPages = new Set(["home","registration","support","profile","leaderboard","ai","nexusAiPage","matchCalendar","mySquad","arenaPlayer","arenaDirectory","rules","community","privacy","notifications","winners","upcoming","live","ended"]);
  const validId = id => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  const targetKey = "nexus-public-destination-v1";
  const destination = validId(params.get("join")) ? { join: params.get("join") } : allowedPages.has(params.get("page")) ? { page: params.get("page") } : null;
  const isCallback = /(?:[?#&])(?:code|access_token|refresh_token|error|error_code|type|token_hash)=/i.test(location.search + location.hash);
  const authRoute= params.has("auth") || params.has("join") || params.has("page") || params.has("nexus_for") || isCallback;
  // Persist only a safe, non-sensitive destination through same-tab OAuth redirects.
  try {
    if (destination && !params.has("nexus_for") && !history.state?.nexusPlayer?.owner) sessionStorage.setItem(targetKey, JSON.stringify({...destination, time:Date.now()}));
    else if (params.has("auth") || params.has("nexus_for")) sessionStorage.removeItem(targetKey);
  } catch {}
  function consumeDestination() {
    try {
      const raw=sessionStorage.getItem(targetKey); sessionStorage.removeItem(targetKey);
      const value=JSON.parse(raw || "null");
      if (!value || Date.now()-value.time > 30*60*1000 || !Number.isFinite(value.time)) return null;
      if (validId(value.join)) return {join:value.join};
      if (allowedPages.has(value.page)) return {page:value.page};
    } catch {}
    return null;
  }
  function showAuth() {
    landing.classList.add("hidden");
    dashboard.classList.add("hidden");
    login.classList.remove("hidden");
  }
  function showGuest() {
    dashboard.classList.add("hidden");
    login.classList.toggle("hidden", !authRoute);
    landing.classList.toggle("hidden", authRoute);
    if (document.readyState !== "loading" && !authRoute) loadPublic();
  }
  function hide() { landing.classList.add("hidden"); }
  window.nexusPublicView = { showAuth, showGuest, hide, consumeDestination };
  if(authRoute) showAuth();

  const get=id=>document.getElementById(id);
  function node(tag, text, parent, cls) {
    const el=document.createElement(tag);
    if(text!==null && text!==undefined)el.textContent=String(text);
    if(cls)el.className=cls;
    if(parent)parent.appendChild(el);
    return el;
  }
  function empty(parent,message) {
    parent.replaceChildren();
    node("p",message,parent,"np-empty");
  }
  const money = value => value!==null && value!=="" && Number.isFinite(Number(value)) && Number(value)>=0 ? "Rs. "+Number(value).toLocaleString("en-PK",{maximumFractionDigits:2}) : "Not listed";
  const date = value => {
    const instant=new Date(value);
    return Number.isFinite(instant.getTime()) ? new Intl.DateTimeFormat("en-PK",{timeZone:"Asia/Karachi",dateStyle:"medium",timeStyle:"short"}).format(instant)+" PKT" : "Schedule to be announced";
  };
  const safeImage=value=>{
    try{const url=new URL(value,location.origin);if(url.protocol==="https:"&&!url.username&&!url.password)return url.href;}catch{}
    return "/banner.jpg";
  };
  let selectedMode="All",eventRequest=0,boardRequest=0,spotlightRequest=0,loaded=false;
  function spotlight(t) {
    const host=get("publicNext");host.replaceChildren();
    const h=node("h2",t ? t.name || "Free Fire tournament":"Next competition",host);h.id="npNextTitle";
    node("p",t ? (t.mode || "Free Fire")+" · "+date(t.match_date):"The next scheduled competition will appear here when published.",host);
    if(t){const row=node("div",null,host,"np-feature-price");node("span","Prize pool",row);node("strong",money(t.prize),row);}
  }
  async function loadSpotlight() {
    const version=++spotlightRequest;
    try {
      const {data,error}=await db.from("tournaments").select("name,mode,prize,match_date").eq("deleted",false).gte("match_date",new Date().toISOString()).order("match_date",{ascending:true}).limit(1);
      if(version!==spotlightRequest)return;
      if(error)throw error;
      spotlight(data?.[0]);
    } catch(error) {
      if(version!==spotlightRequest)return;
      const next=get("publicNext");next.replaceChildren();const h=node("h2","Schedule unavailable",next);h.id="npNextTitle";node("p","Please check the tournament schedule again shortly.",next);
      console.warn("Public spotlight unavailable:",error);
    }
  }
  function eventCard(t, parent) {
    const item=node("article",null,parent,"np-event");
    const art=node("div",null,item,"np-event-art");
    const img=node("img",null,art);img.src=safeImage(t.image_url || "/banner.jpg");img.alt="";img.loading="lazy";img.decoding="async";img.onerror=()=>{img.onerror=null;img.src="/banner.jpg";};
    node("span",t.mode || "Free Fire",art,"np-event-mode");
    const copy=node("div",null,item,"np-event-copy");
    node("h3",t.name || "Free Fire tournament",copy);
    const time=node("time",date(t.match_date),copy,"np-event-date");if(Number.isFinite(Date.parse(t.match_date)))time.dateTime=new Date(t.match_date).toISOString();
    const amounts=node("div",null,copy,"np-event-money");
    const prize=node("div",null,amounts);node("small","Prize pool",prize);node("strong",money(t.prize),prize);
    const fee=node("div",null,amounts);node("small","Entry fee",fee);node("strong",t.entry_fee!==null&&Number(t.entry_fee)===0?"Free":money(t.entry_fee),fee);
    const link=node("a","View & register →",copy,"np-button np-secondary");link.href=validId(t.id)?"/?join="+encodeURIComponent(t.id):"/?page=registration";
    link.setAttribute("aria-label","View and register for "+(t.name || "Free Fire tournament"));
  }
  async function loadEvents(mode="All"){
    const version=++eventRequest,host=get("publicEvents");
    if(!host)return;
    empty(host,"Loading upcoming events…");
    try{
      let q=db.from("tournaments").select("id,name,mode,prize,entry_fee,match_date,image_url").eq("deleted",false).gte("match_date",new Date().toISOString());
      if(mode!=="All")q=q.eq("mode",mode);
      const {data,error}=await q.order("match_date",{ascending:true}).limit(9);
      if(version!==eventRequest)return;
      if(error)throw error;
      const items=Array.isArray(data)?data.filter(t=>Number.isFinite(Date.parse(t.match_date))&&Date.parse(t.match_date)>Date.now()):[];
      host.replaceChildren();
      if(!items.length){empty(host,mode==="All"?"No upcoming tournaments have been published yet. Check back for the next schedule.":"No upcoming "+mode+" tournaments are currently listed. Try another mode.");return;}
      items.forEach(t=>eventCard(t,host));
    }catch(error){
      if(version!==eventRequest)return;
      empty(host,"The tournament schedule is temporarily unavailable. Please try again shortly.");
      console.warn("Public tournament schedule unavailable:",error);
    }
  }
  async function loadWinners(){
    const host=get("publicWinners");if(!host)return;
    try{
      const {data,error}=await db.from("winners").select("team_name,position,prize,is_previous").order("is_previous",{ascending:true,nullsFirst:true}).order("position",{ascending:true}).limit(5);
      if(error)throw error;
      host.replaceChildren();
      if(!data?.length){empty(host,"No winners have been published yet.");return;}
      for(const w of data){
        const row=node("div",null,host,"np-winner-row");
        node("span",Number.isInteger(Number(w.position))&&Number(w.position)>0?"#"+w.position:"—",row,"np-rank");
        const details=node("div",null,row);node("div",w.team_name||"Published result",details,"np-team");node("small",w.is_previous?"Previous result":"Latest result",details);
        if(Number(w.prize)>0)node("span",money(w.prize),row,"np-result-value");
      }
    }catch(error){empty(host,"Published winners are temporarily unavailable.");console.warn("Public winners unavailable:",error);}
  }
  async function loadBoard(){
    const host=get("publicLeaderboard"), select=get("publicSeason");if(!host||!select)return;
    const version=++boardRequest,year=Number(select.value);
    if(!Number.isInteger(year))return;
    empty(host,"Loading "+year+" standings…");
    try{
      const {data,error}=await db.rpc("cms_season_leaderboard",{p_season:year});
      if(version!==boardRequest)return;
      if(error)throw error;
      host.replaceChildren();
      if(!data?.length){empty(host,"No official standings have been published for "+year+".");return;}
      const table=node("table",null,host,"np-table");table.setAttribute("aria-label",year+" season leaderboard");
      const thead=node("thead",null,table),tr=node("tr",null,thead);
      for(const label of ["Rank","Team / player","Points","Wins"]){const th=node("th",label,tr);th.scope="col";}
      const tbody=node("tbody",null,table);
      data.slice(0,5).forEach((team,i)=>{const row=node("tr",null,tbody);node("td","#"+(i+1),row);node("td",team.team_name||"Player",row,"np-team");node("td",String(team.total_points??"—"),row);node("td",String(team.wins??"—"),row);});
    }catch(error){if(version!==boardRequest)return;empty(host,"The season leaderboard is temporarily unavailable.");console.warn("Public leaderboard unavailable:",error);}
  }
  function setUp() {
    if(loaded)return;loaded=true;
    const select=get("publicSeason");
    const year=Number(new Intl.DateTimeFormat("en",{year:"numeric",timeZone:"Asia/Karachi"}).format(new Date()));
    for(let y=year;y>=year-2;y--){const option=node("option",y,select);option.value=String(y);}
    select.addEventListener("change",loadBoard);
    const filters=get("publicModeFilters");
    filters.addEventListener("click",event=>{
      const button=event.target.closest("button[data-mode]");
      if(!button||!modes.includes(button.dataset.mode))return;
      if(selectedMode===button.dataset.mode)return;
      selectedMode=button.dataset.mode;
      for(const item of filters.querySelectorAll("button"))item.setAttribute("aria-pressed",String(item===button));
      loadEvents(selectedMode);
    });
  }
  function loadPublic() {
    if(landing.classList.contains("hidden"))return;
    setUp();
    if(typeof db==="undefined"){
      empty(get("publicEvents"),"The tournament schedule is temporarily unavailable.");
      empty(get("publicWinners"),"Published results are temporarily unavailable.");
      empty(get("publicLeaderboard"),"Season standings are temporarily unavailable.");
      return;
    }
    loadSpotlight();loadEvents(selectedMode);loadWinners();loadBoard();
  }
  document.addEventListener("DOMContentLoaded",()=>{
    if(params.get("auth")==="signup"&&!login.classList.contains("hidden")&&typeof signup==="function"&&typeof signupMode!=="undefined"&&!signupMode&&!isCallback)signup();
    if(!landing.classList.contains("hidden"))loadPublic();
  });
  // Keep the public schedule fresh when a visitor returns to this tab.
  window.addEventListener("focus",()=>{if(!landing.classList.contains("hidden"))loadPublic();});
})();


// Public mobile navigation is independent of authentication and tournament queries.
(function () {
  const nav = document.getElementById("npMobileNav");
  if (!nav) return;
  const update = () => {
    const section = location.hash.slice(1);
    const active = section === "publicTournaments" || section === "publicResults" ? section : "publicLanding";
    nav.querySelectorAll("[data-np-section]").forEach(link => {
      if (link.dataset.npSection === active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  window.addEventListener("hashchange", update);
  update();
})();
