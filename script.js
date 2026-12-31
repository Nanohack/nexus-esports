const SUPABASE_URL = "https://rkklgzckvnzpzbsijxdi.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";

let nexusPasswordRecovery = /(?:[?#&])type=recovery(?:&|$)/i.test(location.search + location.hash);
// Keep the SDK's existing storage key so saved sessions survive this update.
const NEXUS_AUTH_STORAGE_KEY = "sb-"+new URL(SUPABASE_URL).hostname.split(".")[0]+"-auth-token";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY,{auth:{storageKey:NEXUS_AUTH_STORAGE_KEY,lockAcquireTimeout:5000}});

let currentUser = null;
let selectedTournament = null;
let allTournaments = [];
let tournamentLoadVersion = 0, playerDashboardVersion = 0, profileLoadVersion = 0;
let profileHistoryTab = "All", profileView = "Overview";
function activeTournament(t) { return t?.deleted === false; }
function registrationDeadline(t) { return Date.parse(t?.registration_deadline_at || t?.match_date || ""); }
function registrationIsClosed(t) { const deadline = registrationDeadline(t); return !Number.isFinite(deadline) || Date.now() >= deadline; }
function upcomingEntry(e) { return activeTournament(e.tournaments) && timeStatus(e.tournaments.match_date) === "upcoming"; }

// Initialize realtime state before any authentication callbacks or dashboard startup.
let nexusPlayerRealtimeChannel = null;
const nexusPlayerRealtimeTimers = new Map();
const nexusPlayerRealtimeTables = [
  "tournaments","registrations","winners","settings","group_links",
  "cms_match_rooms","support_tickets","support_ticket_messages","cms_player_blocks","nexus_notices"
];

// Initialize AI/support state before any page or realtime callbacks can run.
const nexusAiHistory = [];
let nexusAiSelectedImage = null;
let nexusAiLastAttachmentPath = null;
let nexusSupportTicketId = null;
let nexusSupportPoll = null;
let nexusAdminChatMode = false;
let nexusAiOwner = null;
let nexusAiBusy = false;
let nexusAiGeneration = 0;
const NEXUS_AI_GREETING = "Welcome! I’m Nexus AI. Ask me about tournaments, XP, notifications, registration or your player profile. You can chat in English, Urdu or Roman Urdu.";


const nexusAccountVault=window.NexusAccountVault;
const nexusAccountSummary=user=>nexusAccountVault.summary(user);
let nexusAccountBusy=false, nexusLogoutBusy=false, nexusMenuVersion=0, nexusSavePrompt=null;
let nexusLastVaultSession=null;
function nexusWait(promise,ms,message){
  let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{const error=new Error(message);error.code="NEXUS_TIMEOUT";reject(error);},ms);});
  return Promise.race([Promise.resolve(promise),timeout]).finally(()=>clearTimeout(timer));
}
const nexusPrompted=new Set();
function nexusResetSaveChoice(){
  nexusPrompted.clear();
  try{sessionStorage.removeItem("nexus-account-not-now");}catch{}
}
async function nexusOfferSave(user,force=false){
  if(!user||currentUser?.id!==user.id||nexusPasswordRecovery||nexusAccountBusy||nexusLogoutBusy||nexusSavePrompt)return;
  try{
    if(!force&&nexusPrompted.has(user.id))return;
    const saved=await nexusWait(nexusAccountVault.list(),5000,"Saved accounts unavailable.");
    if(currentUser?.id!==user.id||nexusAccountBusy||nexusLogoutBusy||nexusSavePrompt)return;
    if(saved.some(a=>a.id===user.id))return;
    try{if(!force&&sessionStorage.getItem("nexus-account-not-now")===user.id)return;}catch{}
    nexusPrompted.add(user.id);
    const dialog=document.createElement("dialog");
    dialog.className="nexus-save-account-dialog";
    const title=make("h2","Save this account?",dialog);
    title.id="nexusSaveAccountTitle";dialog.setAttribute("aria-labelledby",title.id);
    make("p",user.email||nexusAccountSummary(user).name,dialog,"nexus-save-identity");
    make("p","Save your sign-in on this device so you can switch accounts without logging in again. Only choose Save Account on a device you trust.",dialog);
    const actions=make("div","",dialog,"nexus-save-actions");
    const later=make("button","Not Now",actions,"secondary"),save=make("button","Save Account",actions);
    later.type=save.type="button";
    nexusSavePrompt=dialog;document.body.append(dialog);
    const close=()=>{dialog.close();dialog.remove();if(nexusSavePrompt===dialog)nexusSavePrompt=null;};
    const decline=()=>{try{sessionStorage.setItem("nexus-account-not-now",user.id);}catch{}close();};
    later.onclick=decline;dialog.addEventListener("cancel",event=>{event.preventDefault();decline();});
    save.onclick=async()=>{
      save.disabled=later.disabled=true;
      try{
        const {data,error}=await nexusWait(db.auth.getSession(),10000,"Sign-in session unavailable.");
        if(error||data.session?.user?.id!==user.id||currentUser?.id!==user.id||nexusLogoutBusy)throw new Error();
        await nexusAccountVault.save(data.session);
        close();nexusDrawAccountMenu();
      }catch{
        save.disabled=later.disabled=false;
        const status=dialog.querySelector('[role="status"]')||make("p","",dialog);
        status.setAttribute("role","status");status.textContent="Could not save this account securely. Please try again.";
      }
    };
    dialog.showModal();
  }catch{if(force)alert("Secure account storage is unavailable on this device.");}
}
async function nexusSyncCurrent(){
  const {data,error}=await db.auth.getSession();
  if(error)throw error;
  if(data.session)await nexusAccountVault.sync(data.session);
  return data.session;
}
async function nexusSwitchAccount(item){
  if(nexusAccountBusy||nexusLogoutBusy||!currentUser||nexusAccountVault.same(item,nexusAccountSummary(currentUser)))return;
  nexusAccountBusy=true;nexusDrawAccountMenu();
  let reloading=false;
  try{
    const result=await nexusWait((async()=>{
      const previous=await nexusSyncCurrent();
      if(!previous||previous.user.id!==currentUser?.id)throw new Error("Account changed.");
      const check=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{
        persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:"nexus-switch-validation",lockAcquireTimeout:5000
      }});
      return nexusAccountVault.switchTo(item.id,previous.user.id,db.auth,check.auth);
    })(),25000,"Account switch timed out.");
    if(result==="expired"){alert("This saved sign-in has expired. Choose Add Another Account to sign in again.");return;}
    if(result!=="switched"){alert("Could not switch accounts. Please try again.");return;}
    // Reload to reset all player-specific UI, realtime listeners and pending data requests.
    reloading=true;location.reload();
  }catch(error){
    if(error?.code==="NEXUS_TIMEOUT"){
      // Recover the actual persisted session. Never start another switch while the old
      // SDK operation might still be running.
      reloading=true;alert("Account switch took too long. Reloading your current session; please try again.");location.reload();
    }else alert("Could not switch accounts. Please try again.");
  }finally{if(!reloading){nexusAccountBusy=false;nexusDrawAccountMenu();}}
}
function nexusAccountAvatar(parent,account){
  const avatar=document.createElement("span");avatar.className="nexus-menu-avatar";avatar.textContent=String(account.name||"N").charAt(0).toUpperCase();avatar.setAttribute("aria-hidden","true");
  if(/^https:\/\//i.test(account.avatar||"")){const img=document.createElement("img");img.alt="";img.src=account.avatar;img.onerror=()=>img.remove();avatar.append(img);}parent.append(avatar);
}
function nexusCloseAccountMenu(){const panel=document.getElementById("nexusAccountDropdown");if(panel)panel.hidden=true;document.getElementById("nexusAccountTrigger")?.setAttribute("aria-expanded","false");}
async function nexusAddAccount(){
  if(nexusAccountBusy||nexusLogoutBusy)return;
  nexusCloseAccountMenu();
  try{
    await nexusWait(nexusSyncCurrent(),5000,"Saved account storage unavailable.").catch(()=>{});
    nexusResetSaveChoice();
    const {error}=await db.auth.signInWithOAuth({provider:"google",options:{redirectTo:location.origin,queryParams:{prompt:"select_account"}}});
    if(error)alert("Could not open sign in. Please try again.");
  }catch{alert("Could not open sign in. Please try again.");}
}
async function nexusDrawAccountMenu(){
  const panel=document.getElementById("nexusAccountDropdown");if(!panel||!currentUser||panel.hidden)return;
  const user=currentUser,version=++nexusMenuVersion;
  panel.replaceChildren();
  const account=nexusAccountSummary(user), active=make("div","",panel,"nexus-menu-active");nexusAccountAvatar(active,account);
  const identity=make("div","",active,"nexus-menu-identity");make("strong",account.name,identity);make("small",user.email||"Signed in",identity).title=user.email||"Signed in";make("span","Active",active,"nexus-menu-active-badge");
  const links=make("div","",panel,"nexus-menu-profile-links");
  const action=(parent,label,fn,cls)=>{const b=make("button",label,parent,cls);b.type="button";b.onclick=fn;return b;};
  action(links,"My Profile",()=>{nexusCloseAccountMenu();closeMenu();openProfile();});action(links,"Settings",()=>{nexusCloseAccountMenu();closeMenu();openProfile("Settings");});
  const group=make("div","",panel,"nexus-menu-accounts");make("h3","Switch Account",group);
  const results=make("div","",group,"nexus-menu-results");
  const loading=make("p","Loading saved accounts…",results,"nexus-menu-empty");
  // Essential navigation must be available even if IndexedDB never returns.
  action(group,"+ Add Another Account",nexusAddAccount,"nexus-menu-add").disabled=nexusAccountBusy||nexusLogoutBusy;
  action(panel,"↪  Log Out",()=>{nexusCloseAccountMenu();logout();},"nexus-menu-logout").disabled=nexusAccountBusy||nexusLogoutBusy;
  let saved;
  try{saved=await nexusWait(nexusAccountVault.list(),5000,"Saved accounts unavailable.");}catch{saved=null;}
  if(version!==nexusMenuVersion||currentUser?.id!==user.id||panel.hidden)return;
  loading.remove();
  if(!saved){
    make("p","Saved accounts could not load. You can retry or log out.",results,"nexus-menu-empty");
    action(results,"Retry saved accounts",nexusDrawAccountMenu,"nexus-menu-add").disabled=nexusAccountBusy||nexusLogoutBusy;
    return;
  }
  const others=saved.filter(a=>!nexusAccountVault.same(a,account));
  if(!others.length)make("p","No other saved accounts yet.",results,"nexus-menu-empty");
  for(const item of others){
    const row=make("div","",results,"nexus-menu-account-row");nexusAccountAvatar(row,item);
    const detail=make("div","",row,"nexus-menu-identity");make("strong",item.name||"Player",detail).title=item.name||"Player";make("small",item.emailHint||"Saved account",detail);
    const controls=make("div","",row,"nexus-menu-controls");
    action(controls,nexusAccountBusy?"Please wait…":"Switch",()=>nexusSwitchAccount(item),"nexus-menu-switch").disabled=nexusAccountBusy;
    const remove=action(controls,"×",async()=>{try{await nexusWait(nexusAccountVault.remove(item.id),5000,"Saved account storage unavailable.");nexusDrawAccountMenu();}catch{alert("Could not remove saved account.");}},"nexus-menu-remove");remove.disabled=nexusAccountBusy;remove.setAttribute("aria-label","Remove "+(item.name||"saved account"));remove.title="Remove saved account";
  }
  if(!saved.some(a=>a.id===user.id))action(results,"Save This Account",()=>{nexusCloseAccountMenu();nexusOfferSave(user,true);},"nexus-menu-add").disabled=nexusAccountBusy||nexusLogoutBusy;
}
function nexusAccountSwitcher(){const panel=document.getElementById("nexusAccountDropdown"),trigger=document.getElementById("nexusAccountTrigger");if(!panel||!trigger||!currentUser)return;if(!panel.hidden){nexusCloseAccountMenu();return;}panel.hidden=false;trigger.setAttribute("aria-expanded","true");nexusDrawAccountMenu();}
db.auth.onAuthStateChange((event,session)=>{
  if(!session?.user){if(event==="SIGNED_OUT")nexusLastVaultSession=null;return;}
  // Repeated SDK sign-in events must not flood the serialized storage queue.
  const prior=nexusLastVaultSession;
  if(!nexusLogoutBusy&&(event==="USER_UPDATED"||prior?.user?.id!==session.user.id||prior?.refresh_token!==session.refresh_token)){
    nexusLastVaultSession=session;
    setTimeout(()=>{if(!nexusLogoutBusy)nexusAccountVault.sync(session).catch(()=>{if(nexusLastVaultSession===session)nexusLastVaultSession=null;});},0);
  }
  if(event==="SIGNED_IN"||event==="INITIAL_SESSION")setTimeout(()=>nexusOfferSave(session.user),0);
});
function closeMenu() {
  nexusCloseAccountMenu();
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("navBackdrop").classList.add("hidden");
  document.getElementById("menuButton").setAttribute("aria-expanded", "false");
}
// Keep internal dashboard navigation in the browser's real Back/Forward history.
let nexusNavigationReady = false;
let nexusRestoringRoute = false;
let nexusRegistrationDraft = null;
function nexusRoute(page) {
  const route = { owner: currentUser.id, page };
  if (page === "profile") route.view = profileView;
  if (page === "arenaDirectory") {route.search=arenaDirectorySearch;route.filter=arenaDirectoryMode;}
  if (page === "arenaSocialProfile") route.socialId=socialPlayerId;
  if (page === "arenaSocialConnections") {route.socialId=socialListId;route.kind=socialListKind;}
  if (page === "arenaTournament") route.tournament = arenaSelected;
  if (page === "registration") route.mode = selectedMode;
  if (page === "playerForm" || page === "payment") route.draft = nexusRegistrationDraft;
  return route;
}
function nexusRememberPage(page) {
  if (!nexusNavigationReady || nexusRestoringRoute || !currentUser) return;
  const next = nexusRoute(page);
  const previous = history.state?.nexusPlayer;
  if (previous?.owner === next.owner && previous.page === next.page &&
      previous.tournament === next.tournament && previous.draft === next.draft && previous.view === next.view && previous.socialId === next.socialId && previous.kind === next.kind && previous.search === next.search && previous.filter === next.filter) {
    history.replaceState({...history.state, nexusPlayer: next}, "");
    return;
  }
  history.pushState({...history.state, nexusPlayer: next}, "");
}
function nexusRestorePage(route) {
  if (!currentUser || route?.owner !== currentUser.id) return;
  let page = route.page;
  if(page==="mySquad"||page==="arenaPlayer"){route={...route,view:page==="mySquad"?"Squad":"Achievements"};page="profile";}
  if (!document.getElementById(page)?.classList.contains("page")) page = "home";
  // A registration form only belongs to its current in-memory draft.
  if (["playerForm","payment"].includes(page) &&
      (!nexusRegistrationDraft || route.draft !== nexusRegistrationDraft ||
       !allTournaments.some(t => t.id === selectedTournament?.id && activeTournament(t)) ||
       joined.has(selectedTournament?.id) || timeStatus(selectedTournament?.match_date) !== "upcoming")) page = "registration";
  if (page === "arenaTournament" && !allTournaments.some(t => t.id === route.tournament && activeTournament(t))) page = "registration";
  nexusRestoringRoute = true;
  try {
    if (page === "arenaTournament") arenaShowTournament(route.tournament).catch(console.warn);
    else if (page === "profile") openProfile(route.view || "Overview").catch(console.warn);
    else if (page === "arenaDirectory") socialOpenDirectory(route.search||"",route.filter||"all");
    else if (page === "arenaSocialProfile" && route.socialId) socialOpenProfile(route.socialId);
    else if (page === "arenaSocialConnections" && route.socialId) socialOpenConnections(route.socialId,route.kind);
    else if (page === "nexusAiPage") openNexusAI();
    else if (page === "leaderboard") { showPage(page); if(typeof loadSeasonLeaderboard === "function") loadSeasonLeaderboard(); }
    else if (page === "registration") browseMode(["All","Solo","Duo","Squad","Clash Squad"].includes(route.mode) ? route.mode : "All");
    else showPage(page);
    if (page !== route.page) history.replaceState({...history.state, nexusPlayer: nexusRoute(page)}, "");
  } finally { nexusRestoringRoute = false; }
}
window.addEventListener("popstate", event => {
  if (!nexusNavigationReady || !currentUser || document.getElementById("dashboard").classList.contains("hidden")) return;
  if (event.state?.nexusPlayer?.owner === currentUser.id) nexusRestorePage(event.state.nexusPlayer);
  else {
    // A same-document entry without our route is the dashboard's entry point.
    history.replaceState({...history.state, nexusPlayer: nexusRoute("home")}, "");
    nexusRestorePage(history.state.nexusPlayer);
  }
});

function showPage(id) {
  if(id === "mySquad") return openProfile("Squad");
  if(id === "arenaPlayer") return openProfile("Achievements");
  if(id === "profile" && !currentUser) return;
  const target = document.getElementById(id);
  if (!target) return;
  socialCloseSearch();
  nexusRememberPage(id);
  document.querySelectorAll(".page").forEach(p => p.classList.add("hidden"));
  target.classList.remove("hidden");
  const navPage = ["playerForm", "payment", "upcoming", "live", "ended", "arenaTournament"].includes(id) ? "registration" : id;
  document.querySelectorAll("[data-page]").forEach(link => {
    const active = link.dataset.page === navPage;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  closeMenu();
  window.scrollTo(0, 0);
  if ((id === "support" || id === "nexusAiPage") && currentUser) loadSupportTickets();
  if (id === "matchCalendar") renderMatchCalendar();
  if (id === "arenaDirectory") arenaLoadDirectory();
  if (id === "arenaSocialProfile") socialLoadProfile();
  if (id === "arenaSocialConnections") socialLoadConnections();
  if (id === "nexusAiPage") setTimeout(() => document.getElementById("nexusAiInput")?.focus(), 100);
}
function toggleMenu() {
  const open = document.getElementById("sidebar").classList.toggle("open");
  document.getElementById("menuButton").setAttribute("aria-expanded", String(open));
  document.getElementById("navBackdrop").classList.toggle("hidden", !open);
  if(!open)nexusCloseAccountMenu();
}
// Close temporary panels when the user taps outside them.
// Notifications are a compact popover, not a full-screen backdrop, so the
// document-level capture listener must check the actual notification panel.
document.addEventListener("pointerdown", event => {
  const sidebar = document.getElementById("sidebar");
  const menuButton = document.getElementById("menuButton");
  if (sidebar?.classList.contains("open") &&
      !sidebar.contains(event.target) &&
      !menuButton?.contains(event.target)) closeMenu();
  const accountGroup=document.getElementById("nexusAccountGroup");
  if(accountGroup&&!accountGroup.contains(event.target))nexusCloseAccountMenu();

  const notificationOverlay = document.querySelector("#consent.notification-overlay");
  if (notificationOverlay) {
    const notificationPanel = notificationOverlay.querySelector('.glass[aria-label="Notifications"]');
    const notificationBell = event.target.closest?.(".sidebar-notifications, #nexusHeaderBell");
    if (!notificationPanel?.contains(event.target) &&
        !notificationBell?.contains(event.target)) {
      notificationOverlay.closeNexusNotifications?.();
    }
  }
}, true);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeMenu();
    nexusCloseAccountMenu();
    document.querySelector("#consent.notification-overlay")?.closeNexusNotifications?.();
  }
});

function getLogin() {
  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;
  if (!email || !password) {
    alert("Enter email and password.");
    return null;
  }
  return { email, password };
}

let signupMode = false;

async function login() {
  if (signupMode) return createAccount();
  const details = getLogin();
  if (!details) return;

  const { data, error } = await db.auth.signInWithPassword(details);

  if (error) {
    document.getElementById("authMessage").innerText = error.message;
    return;
  }

  currentUser = data.user;
  openDashboard();
}

// "Create Account" / "Back to Login" par screen badalti hai
function signup() {
  signupMode = !signupMode;
  const box = document.querySelector(".login-box");
  box.querySelector("h2").textContent = signupMode ? "Create Account" : "Welcome Back";
  box.querySelector('button[onclick="login()"]').textContent = signupMode ? "Sign Up" : "Login";
  box.querySelector('p[onclick="signup()"]').textContent = signupMode ? "Back to Login" : "Create Account";
  box.querySelector('p[onclick="resetPassword()"]').classList.toggle("hidden", signupMode);
  document.getElementById("password").placeholder = signupMode ? "New Password (min 6)" : "Password";
  document.getElementById("password").value = "";
  document.getElementById("authMessage").innerText = "";
}

async function createAccount() {
  const details = getLogin();
  if (!details) return;

  const { data, error } = await db.auth.signUp({
    ...details,
    options: { emailRedirectTo: window.location.origin }
  });

  if (error) {
    alert(error.message);
  } else if (data.session) {
    currentUser = data.user;
    openDashboard();
  } else {
    alert("Check your email for verification.");
  }
}

async function googleLogin() {
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin }
  });
  if (error) alert(error.message);
}

async function resetPassword() {
  const email = document.getElementById("email").value.trim();
  if (!email) {
    alert("Enter your email first.");
    return;
  }
  const { error } = await db.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin
  });
  alert(error ? error.message : "Check your email for reset link.");
}

// Password recovery is handled by the refined auth form below.

async function logout() {
  if(nexusLogoutBusy)return;
  if(nexusAccountBusy){alert("An account switch is in progress. Please wait or reload the page.");return;}
  nexusLogoutBusy=true;
  nexusCloseAccountMenu();
  const button=document.querySelector('header button[onclick="logout()"]');
  if(button)button.disabled=true;
  // Do not let device-only saved-account storage block the actual sign-out.
  // Keep other saved accounts and push endpoints intact.
  const id=currentUser?.id;
  let forgetFailed=false,localOnly=false,navigating=false;
  try{
    const forget=(async()=>{try{if(id)await nexusWait(nexusAccountVault.remove(id),5000,"Device storage unavailable.");}catch{forgetFailed=true;}})();
    try{
      const {error}=await nexusWait(db.auth.signOut({scope:"local"}),12000,"Sign-out timed out.");
      if(error)throw error;
    }catch{
      // A stuck SDK lock or offline server must not trap the user in the dashboard.
      // Clear only this project's active local session, never other saved accounts.
      try{
        for(const key of [NEXUS_AUTH_STORAGE_KEY,NEXUS_AUTH_STORAGE_KEY+"-code-verifier",NEXUS_AUTH_STORAGE_KEY+"-user"])localStorage.removeItem(key);
        if(localStorage.getItem(NEXUS_AUTH_STORAGE_KEY)!==null)throw new Error("Session storage unavailable.");
        localOnly=true;
      }catch{
        await forget;
        alert("Could not clear this device's session. Close other Nexus tabs and retry, or clear Nexus site data.");
        return;
      }
    }
    await forget;
    nexusResetSaveChoice();
    // A clean URL opens the public home instead of a previous private deep link.
    if(localOnly||forgetFailed){
      let message=localOnly?"Signed out on this browser. Server sign-out could not be confirmed.":"Signed out.";
      if(forgetFailed)message+=" Saved account storage could not be cleared; clear Nexus site data if you share this device.";
      alert(message);
    }
    navigating=true;location.replace(location.origin+"/");
  }finally{if(!navigating){nexusLogoutBusy=false;if(button)button.disabled=false;}}
}

let dashboardReadyForUserId = null;
let dashboardOpeningForUserId = null;

async function openDashboard() {
  if (!currentUser || nexusPasswordRecovery) return;
  const openingUserId = currentUser.id;
  void refreshNexusAdminLink(openingUserId);
  if (nexusAiOwner !== openingUserId) resetNexusAi(openingUserId);
  if (dashboardReadyForUserId === openingUserId || dashboardOpeningForUserId === openingUserId) return;
  if (nexusNoticeSnapshotUser !== openingUserId) resetNexusNotificationUI();
  dashboardOpeningForUserId = openingUserId;
  try {
    window.nexusPublicView?.hide();
    document.getElementById("loginPage").classList.add("hidden");
    document.getElementById("dashboard").classList.remove("hidden");
    const savedRoute = history.state?.nexusPlayer;
    nexusNavigationReady = savedRoute?.owner === openingUserId;
    if (!nexusNavigationReady) {
      history.replaceState({...history.state, nexusPlayer: nexusRoute("home")}, "");
      nexusNavigationReady = true;
    }
    await loadSettings();
    checkPrivacy();
    const name = currentUser.user_metadata.display_name || currentUser.user_metadata.full_name || currentUser.email.split("@")[0];
    document.getElementById("welcomeName").textContent = "Welcome, " + name;
    await loadTournaments();
    await loadWinners();
    await loadPlayerDashboard();
    arenaLoadHome(true);
    // Realtime updates are optional; a connection failure must not block sign-in.
    try { startPlayerRealtime(); }
    catch (error) { console.warn("Nexus realtime startup failed:", error); }
    const pageParams = new URLSearchParams(location.search);
    const publicDestination = window.nexusPublicView?.consumeDestination();
    const joinId = pageParams.get("join") || publicDestination?.join;
    const requestedPage = pageParams.get("page") || publicDestination?.page;
    const notificationFor=pageParams.get("nexus_for");
    if(notificationFor){
      if(notificationFor.toLowerCase()===openingUserId.toLowerCase())openNexusHelpPage("notifications");
      else{
        showPage("home");
        const label=pageParams.get("nexus_account");
        const destination=label?"@"+label:"another Nexus account";
        setTimeout(()=>alert("This notification belongs to "+destination+". Sign in to that account to view its notifications."),250);
      }
    }
    else if (savedRoute?.owner === openingUserId && !publicDestination) nexusRestorePage(history.state?.nexusPlayer);
    else if (joinId) {
      const target = allTournaments.find(t => t.id === joinId && t.status === "upcoming");
      if (target) startRegistration(joinId);
      else { showPage("registration"); alert("This tournament is no longer open for registration."); }
    } else if (requestedPage) openNexusHelpPage(requestedPage);
    setTimeout(maybeShowNotificationPrompt, 1800);
    if ("Notification" in window && Notification.permission === "granted") syncPlayerPush(false).catch(error => console.warn("Push subscription refresh failed:",error));
    dashboardReadyForUserId = openingUserId;
    authMessage("");
  } catch (error) {
    console.error("Nexus dashboard initialization failed:", error);
    window.nexusPublicView?.showAuth();
    document.getElementById("dashboard").classList.add("hidden");
    document.getElementById("loginPage").classList.remove("hidden");
    authMessage("Dashboard error: " + (error?.message || String(error)) + " — please share this message with Nexus Support.", true);
  } finally {
    dashboardOpeningForUserId = null;
  }
}

async function loadTournaments() {
  if (!currentUser) return;
  const version = ++tournamentLoadVersion, userId = currentUser.id;
  const { data, error } = await db
    .from("tournaments")
    .select("*")
    .eq("deleted", false)
    .order("match_date", { ascending: true });

  if (version !== tournamentLoadVersion || currentUser?.id !== userId) return;
  if (error) {
    console.warn("Tournament list unavailable:", error.message);
    return;
  }

  const [{ data: releases, error: releaseError }, entries] = await Promise.all([
    db.rpc("cms_room_release_times"), myEntries()
  ]);
  if (version !== tournamentLoadVersion || currentUser?.id !== userId) return;
  if (releaseError) console.warn("Room release status unavailable", releaseError);
  const releaseMap = new Map((releases || []).map(r => [r.tournament_id, r.published_at]));
  const active = (data || []).filter(activeTournament);
  active.forEach(t => {
    t.roomReleasedAt = releaseMap.get(t.id);
    t.phase = matchPhase(t.match_date, t.roomReleasedAt);
    t.status = timeStatus(t.match_date);
  });
  await arenaRefreshAvailability();
  if (version !== tournamentLoadVersion || currentUser?.id !== userId) return;
  allTournaments = active;
  joined = new Set(entries.filter(e => activeTournament(e.tournaments)).map(e => e.tournament_id));
  const upcoming = active.filter(t => t.status === "upcoming");

  showMode();
  showHome(upcoming);
  updateHomeStats(upcoming, entries);
  renderTournamentSpotlights(upcoming);
  renderHomeModes(upcoming);
  renderLiveSpotlight();
  fillList("upcomingList", upcoming, true);
  fillList("liveList", active.filter(t => t.status === "live"), false);
  fillList("endedList", active.filter(t => t.status === "ended"), false);
  if (!document.getElementById("matchCalendar")?.classList.contains("hidden")) renderMatchCalendar();
}

// Time se pehle upcoming, time par live, 1 ghante baad ended
function timeStatus(date) {
  const passed = Date.now() - new Date(date).getTime();
  if (passed < 0) return "upcoming";
  return passed < 60 * 60 * 1000 ? "live" : "ended";
}

function matchPhase(date, releasedAt) {
  const start = Date.parse(date), now = Date.now();
  if (!Number.isFinite(start)) return "Upcoming";
  if (now >= start + 3600000) return "Completed";
  if (releasedAt && now >= Date.parse(releasedAt) && now < Date.parse(releasedAt) + 300000) return "Room ID released";
  if (now >= start) return "Live";
  if (now >= start - 1800000) return "Check-in open";
  return "Upcoming";
}
let selectedMode = "All";
function browseMode(mode) {
  selectedMode = mode;
  showPage("registration");
  showMode();
}
function renderHomeModes(upcoming) {
  const grid = document.getElementById("homeModes");
  if (!grid) return;
  grid.replaceChildren();
  [["Solo","1","solo"],["Duo","2","duo"],["Squad","4","squad"],["Clash Squad","VS","clash"]].forEach(([mode,icon,cls]) => {
    const button = make("button","",grid,"game-mode " + cls);
    make("span",icon,button,"game-mode-icon");
    make("strong",mode,button);
    const count = upcoming.filter(t => t.mode === mode).length;
    make("small",count + (count === 1 ? " event" : " events"),button);
    button.onclick = () => browseMode(mode);
  });
}
function renderLiveSpotlight() {
  const panel = document.getElementById("liveSpotlight");
  if (!panel) return;
  const live = allTournaments.filter(t => t.status === "live");
  panel.classList.toggle("hidden", !live.length);
  if (!live.length) return;
  document.getElementById("liveSpotlightName").textContent = live[0].name || "Live tournament";
  document.getElementById("liveSpotlightDetails").textContent = [live[0].mode, live.length > 1 ? live.length + " matches live" : "Match in progress"].filter(Boolean).join(" • ");
}

function showMode() {
  const list = document.getElementById("tournaments");
  let bar = document.getElementById("modeBar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "modeBar";
    list.before(bar);
  }
  bar.innerHTML = "";
  ["All", "Solo", "Duo", "Squad", "Clash Squad"].forEach(mode => {
    const button = document.createElement("button");
    button.textContent = mode;
    button.className = "filter-button" + (mode === selectedMode ? " active" : "");
    button.setAttribute("aria-pressed", String(mode === selectedMode));
    button.onclick = () => { selectedMode = mode; showMode(); };
    bar.appendChild(button);
  });
  fillList("tournaments", allTournaments.filter(t =>
    t.status === "upcoming" && (selectedMode === "All" || t.mode === selectedMode)), true);
}

setInterval(async () => {
  if (!currentUser || document.visibilityState === "hidden") return;
  try { await loadTournaments(); await loadPlayerDashboard(); }
  catch (e) { console.warn("Tournament refresh failed:", e); }
}, 60000);

let joined = new Set();

function money(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? "Rs. " + amount.toLocaleString("en-PK") : "—";
}
function updateHomeStats(upcoming, entries) {
  const stats = document.getElementById("homeStats")?.querySelectorAll("strong");
  if (!stats?.length) return;
  const played = entries.filter(e => e.status === "approved" && (e.position != null || e.kills != null || e.points != null || (e.checked_in_at && e.tournaments && timeStatus(e.tournaments.match_date) === "ended")));
  const wins = played.filter(e => Number(e.position) === 1).length;
  [upcoming.length, entries.length, played.length, wins].forEach((value,i) => { if(stats[i]) stats[i].textContent=Number(value).toLocaleString("en-PK"); });
}
async function loadPlayerDashboard() {
  if (!currentUser) return;
  const version = ++playerDashboardVersion, userId = currentUser.id;
  const meta = currentUser.user_metadata || {}, name = meta.display_name || meta.full_name || currentUser.email?.split("@")[0] || "Player";
  const homeAvatar = document.getElementById("dashboardAvatar");
  if (homeAvatar) {
    homeAvatar.replaceChildren();
    const photo = meta.photo || meta.avatar_url || meta.picture;
    if (photo && /^https?:\/\//i.test(photo)) { const img = make("img","",homeAvatar); img.src = photo; img.alt = ""; }
    else homeAvatar.textContent = name.charAt(0).toUpperCase();
  }
  const profile = document.getElementById("dashboardProfile");
  if (profile) { profile.replaceChildren(); const avatar=document.createElement("div"); avatar.className="nexus-mini-avatar"; if(meta.photo){const img=document.createElement("img");img.src=meta.photo;img.alt="";avatar.appendChild(img)}else avatar.textContent=name.charAt(0).toUpperCase(); const details=document.createElement("div"), strong=document.createElement("b"), small=document.createElement("small");strong.textContent=name;small.textContent=meta.team_name?"Team: "+meta.team_name:"Nexus Player";details.append(strong,small);profile.append(avatar,details); }
  const entries = await myEntries();
  if (version !== playerDashboardVersion || currentUser?.id !== userId) return;
  const candidates = entries.filter(upcomingEntry).sort((a,b)=>Date.parse(a.tournaments.match_date)-Date.parse(b.tournaments.match_date));
  const next = candidates.find(e=>e.status==="approved") || candidates[0];
  const title=document.getElementById("nextMatchName"), date=document.getElementById("nextMatchDate"), timer=document.getElementById("nextMatchTimer"), action=document.getElementById("nextMatchAction"), art=document.getElementById("nextMatchArtwork");
  if (!next) { const matchPanel=document.getElementById("nextMatchPanel"); if(matchPanel)delete matchPanel.dataset.matchTimestamp; if(title)title.textContent="No registered match yet"; if(date)date.textContent="Explore tournaments and join your next competition."; if(timer)timer.innerHTML="<div class=countdown-part><strong>—</strong><small>Awaiting match</small></div>"; if(action)action.innerHTML=`<button class="primary" onclick="openProfile('My Matches')">View My Matches →</button>`; if(art)art.innerHTML="<span>⚡ NEXUS ARENA</span>"; }
  else {
    const t=next.tournaments, start=Date.parse(t.match_date); const matchPanel=document.getElementById("nextMatchPanel"); if(matchPanel)matchPanel.dataset.matchTimestamp=String(start); if(title)title.textContent=t.name||"Tournament match"; if(date)date.textContent=new Date(start).toLocaleString([],{dateStyle:"full",timeStyle:"short"})+" • "+(next.status||"Registration");
    if(art){art.replaceChildren();if(t.image_url&&/^https?:\/\//i.test(t.image_url)){const img=document.createElement("img");img.src=t.image_url;img.alt=t.name||"Tournament artwork";art.appendChild(img)}else art.innerHTML="<span>⚡ NEXUS ARENA</span>"}
    const remain=Math.max(0,start-Date.now()), values=[[Math.floor(remain/86400000),"Days"],[Math.floor(remain%86400000/3600000),"Hours"],[Math.floor(remain%3600000/60000),"Mins"],[Math.floor(remain%60000/1000),"Secs"]];
    if(timer){timer.replaceChildren();values.forEach(([v,label])=>{const part=document.createElement("div");part.className="countdown-part";const strong=document.createElement("strong");strong.textContent=String(v).padStart(2,"0");const small=document.createElement("small");small.textContent=label;part.append(strong,small);timer.appendChild(part)})}
    if(action){action.replaceChildren();const btn=document.createElement("button");btn.className="primary";const open=Date.now()>=start-1800000&&Date.now()<start;if(next.status==="approved"&&next.checked_in_at){btn.textContent="✓ You are checked in";btn.disabled=true}else if(next.status==="approved"&&open){btn.textContent="Check in — Ready →";btn.onclick=async()=>{btn.disabled=true;const {data,error}=await db.rpc("cms_check_in",{p_entry:next.id});if(error){alert(error.message);btn.disabled=false;return}btn.textContent="✓ You are checked in";btn.disabled=true}}else{btn.textContent="View Match Details →";btn.onclick=()=>openProfile("My Matches")}action.appendChild(btn);const small=document.createElement("small");small.className="nexus-entry-status";small.textContent=next.status==="approved"?(open?"Check-in is open":"Approved entry"):"Registration: "+(next.status||"pending");action.appendChild(small)}
  }
}
async function supportNotices(userId, ticketResult) {
  ticketResult ||= await db.from("support_tickets").select("id,subject,status,admin_reply,replied_at,updated_at,created_at").eq("user_id",userId).order("updated_at",{ascending:false}).limit(15);
  const notices=[];
    if(ticketResult.error)console.warn("Support notification query failed:",ticketResult.error.message);
    const tickets=ticketResult.data||[];
    const subjects=new Map(tickets.map(t=>[t.id,t.subject]));
    const chatResult=tickets.length?await db.from("support_ticket_messages").select("id,ticket_id,message,created_at").in("ticket_id",tickets.map(t=>t.id)).eq("sender_role","admin").order("created_at",{ascending:false}).limit(30):{data:[]};
    if(chatResult.error)console.warn("Admin chat notification query failed:",chatResult.error.message);
    const adminMessages=chatResult.data||[];
    adminMessages.forEach(m=>notices.push({id:"chat-"+m.id,icon:"✉",kind:"room",title:"New message from Nexus Admin",body:subjects.get(m.ticket_id)+" — "+m.message,when:m.created_at}));
    tickets.forEach(t=>{
      if(t.admin_reply&&!adminMessages.some(m=>m.ticket_id===t.id&&m.message===t.admin_reply))notices.push({id:"ticket-"+t.id+":"+(t.replied_at||t.updated_at||""),icon:"✉",kind:"room",title:"Admin replied to your ticket",body:t.subject+" — "+t.admin_reply,when:t.replied_at||t.updated_at||t.created_at});
    });

  return notices;
}
function fillList(id, items, register) {
  const list = document.getElementById(id);
  list.replaceChildren();
  if (!items.length) make("p", "No tournaments available here right now.", list, "empty");
  items.forEach(t => list.appendChild(tournamentCard(t, register)));
}

function tournamentCard(t, register) {
  const card = document.createElement("article");
  card.className = "glass card tournament-card";
  const banner = make("div", "", card, "banner");
  if (t.image_url && /^https?:\/\//i.test(t.image_url)) banner.style.backgroundImage = `url(${JSON.stringify(t.image_url)})`;
  const status = make("span", t.phase || matchPhase(t.match_date), banner, "badge " + t.status);
  if (Number(t.entry_fee) === 0) make("span", "Free entry", banner, "badge free");
  const content = make("div", "", card, "tournament-content");
  make("span", t.mode, content, "mode-chip");
  make("h3", t.name, content);
  const date = new Date(t.match_date);
  make("p", Number.isNaN(date.getTime()) ? "Match date to be announced" : "Match: " + date.toLocaleString([], {dateStyle:"medium",timeStyle:"short"}), content, "match-date");
  const deadline = registrationDeadline(t);
  const closed = registrationIsClosed(t);
  const deadlineLabel = Number.isFinite(deadline) ? new Date(deadline).toLocaleString([], {dateStyle:"medium",timeStyle:"short"}) : "Not set";
  make("p", "Entries " + (closed ? "closed" : "close") + (Number.isFinite(deadline) ? ": " + deadlineLabel : ""), content, "registration-deadline" + (closed ? " closed" : ""));
  const amounts = make("div", "", content, "card-amounts");
  for (const [label, value, type] of [["Prize pool", t.prize, "prize"], ["Entry fee", t.entry_fee, "fee"]]) {
    const metric = make("div", "", amounts, type);
    make("small", label, metric); make("strong", money(value), metric);
  }
  const prizeConfig = t.prize_structure || {first:1500,second:500,third_type:"entry_fee_refund",third_amount:0};
  const prizeNote = make("div", "", content, "tournament-prize-breakdown");
  make("small", "WINNER REWARDS", prizeNote);
  make("p", "🥇 1st: " + money(prizeConfig.first ?? 1500), prizeNote);
  make("p", "🥈 2nd: " + money(prizeConfig.second ?? 500), prizeNote);
  make("p", prizeConfig.third_type === "cash"
    ? "🥉 3rd: " + money(prizeConfig.third_amount || 0)
    : "🥉 3rd: Entry fee refund (" + money(t.entry_fee || 0) + ")", prizeNote);
  const tiktok = (t.tiktok_id || "").trim().replace(/^@/, "");
  if (tiktok && t.status !== "ended") {
    make("p", "TikTok: @" + tiktok, content, "stream-name");
    if (t.status === "live") {
      const watch = make("button", "Watch live →", content, "primary");
      watch.onclick = () => location.href = "https://www.tiktok.com/@" + encodeURIComponent(tiktok) + "/live";
    }
  }
  if (typeof arenaDecorateCard === "function") arenaDecorateCard(t,content);
  if (register) {
    const button = make("button", joined.has(t.id) ? "✓ Registered" : closed ? "Entries closed" : "Register now →", content, "primary");
    button.disabled = joined.has(t.id) || closed;
    if (typeof arenaFull === "function" && !joined.has(t.id) && !closed && arenaFull(t)) {button.textContent="Full · Waitlist →";button.onclick=()=>arenaShowTournament(t.id);}
    else if (!closed) button.onclick = () => startRegistration(t.id);
  }
  return card;
}

function startRegistration(id) {
  if (registrationSubmitting) return;
  registrationFeedback("", "");
  const submitButton = document.getElementById("submitRegistrationButton");
  submitButton.disabled = false;
  submitButton.textContent = "Submit Registration";
  nexusRegistrationDraft = null;
  selectedTournament = allTournaments.find(t => t.id === id);
  if (!selectedTournament) return;
  if (joined.has(id)) return alert("You are already registered for this tournament.");
  if (arenaMaintenance()) return alert("Registration temporarily paused for maintenance.");
  if (arenaFull(selectedTournament)) return arenaShowTournament(id);
  document.getElementById("paymentProof").value = "";
  if (registrationIsClosed(selectedTournament)) return alert("Registration deadline has passed. Entries are closed.");
  if (timeStatus(selectedTournament.match_date) !== "upcoming") {
    return alert("Registration closed.");
  }

  document.getElementById("selectedTournament").textContent =
    selectedTournament.name;

  const counts = { Solo: 1, Duo: 3, Squad: 5, "Clash Squad": 5 };
  const count = counts[selectedTournament.mode] || 1;
  let html = "";

  for (let i = 1; i <= count; i++) {
    const optional = count > 1 && i === count;
    html += `
      <div class="player">
        <h3>${i === 1 ? "Team Leader" : "Player " + i} ${optional ? "(Optional)" : ""}</h3>
        <input id="name${i}" placeholder="Game Name">
        <input id="uid${i}" placeholder="Free Fire UID" inputmode="numeric">
      </div>`;
  }

  const teamField=selectedTournament.mode==="Solo"?"":'<label for="registrationTeamName">Unique team name</label><input id="registrationTeamName" maxlength="40" placeholder="Enter your team name">';
  document.getElementById("players").innerHTML =
    teamField+'<input id="whatsappNumber" type="tel" placeholder="WhatsApp Number (03XXXXXXXXX)">'+html;
  const teamInput=document.getElementById("registrationTeamName");if(teamInput)teamInput.value=currentUser?.user_metadata?.team_name||"";
  nexusRegistrationDraft = crypto.randomUUID();
  showPage("playerForm");
  if (selectedTournament.mode !== "Solo") prefillSquadRoster(id);
}

function getPlayers() {
  return Array.from(document.querySelectorAll("#players .player"))
    .map((player, i) => ({
      name: document.getElementById("name" + (i + 1)).value.trim(),
      uid: document.getElementById("uid" + (i + 1)).value.trim()
    }));
}

function nextPayment() {
  if (!/^03\d{9}$/.test(document.getElementById("whatsappNumber").value.trim())) {
    return alert("Enter a valid WhatsApp number, e.g. 03001234567");
  }
  const teamInput=document.getElementById("registrationTeamName");
  if(teamInput&&(teamInput.value.trim().length<2||teamInput.value.trim().length>40)){alert("Enter a unique team name (2–40 characters).");teamInput.focus();return;}
  const players = getPlayers();
  const required = players.length === 1 ? players : players.slice(0, -1);

  const invalid = required.some(p => !p.name || !/^\d+$/.test(p.uid));
  const badOptional = players.some(
    p => (p.name && !/^\d+$/.test(p.uid)) || (!p.name && p.uid)
  );

  if (invalid || badOptional) {
    alert("Enter valid player names and numeric UIDs.");
    return;
  }

  showPage("payment");
}

let registrationSubmitting = false;
function registrationFeedback(kind, message, detail = "", status = "") {
  const panel = document.getElementById("registrationFeedback");
  panel.hidden = !kind;
  panel.style.borderColor = kind === "success" ? "#34d399" : kind === "error" ? "#f87171" : "#818cf8";
  document.getElementById("registrationFeedbackTitle").textContent = message;
  document.getElementById("registrationFeedbackTitle").style.color = kind === "success" ? "#34d399" : kind === "error" ? "#f87171" : "";
  document.getElementById("registrationFeedbackDetail").textContent = detail;
  document.getElementById("registrationFeedbackStatus").textContent = status;
  document.getElementById("registrationFeedbackMatches").hidden = kind !== "success";
  if (kind && !document.getElementById("payment").classList.contains("hidden")) panel.scrollIntoView({block:"nearest",behavior:"smooth"});
}
function registrationApprovalLabel(status) {
  return status === "approved" ? "Approved by Admin" : status === "rejected" ? "Registration Rejected" : "Waiting for Admin Approval";
}
async function notifyRegistrationAdmin(id, userId) {
  try {
    const {data} = await db.auth.getSession();
    if (data.session?.user?.id !== userId) return;
    const response = await fetch("/api/notify-admin", {
      method: "POST",
      headers: {"Content-Type":"application/json", Authorization:"Bearer "+data.session.access_token},
      body: JSON.stringify({id})
    });
    if (!response.ok) console.warn("Admin registration push was not delivered", response.status);
  } catch (error) { console.warn("Admin registration push could not be sent", error); }
}
async function submitRegistration() {
  if (registrationSubmitting || !currentUser || !selectedTournament || !nexusRegistrationDraft) return;
  const button = document.getElementById("submitRegistrationButton");
  const userId = currentUser.id, tournamentId = selectedTournament.id, draft = nexusRegistrationDraft;
  if (registrationIsClosed(selectedTournament)) return registrationFeedback("error","Entries are closed.","The registration deadline for this tournament has passed.");
  const teamInput = document.getElementById("registrationTeamName");
  const teamName = teamInput ? teamInput.value.trim() : null;
  const file = document.getElementById("paymentProof").files[0];
  const players = getPlayers().filter(p => p.name && p.uid);
  const whatsapp = document.getElementById("whatsappNumber").value.trim();
  const paymentMethod = document.getElementById("paymentMethod").value;
  const stillCurrent = () => currentUser?.id === userId && nexusRegistrationDraft === draft;
  const fail = (message, detail = "") => { if (stillCurrent()) registrationFeedback("error", message, detail); };
  if (teamInput && (teamName.length < 2 || teamName.length > 40)) return fail("Enter a unique team name (2–40 characters).");
  if (!file) return fail("Upload payment screenshot.");
  if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) return fail("Upload JPG, PNG or WebP under 5 MB.");
  registrationSubmitting = true;
  button.disabled = true;
  button.setAttribute("aria-busy","true");
  button.textContent = "Submitting…";
  registrationFeedback("loading","Submitting your registration…","Please wait while we save your entry.");
  let saved = false, uploadedPath = null, inserting = false;
  const lookup = async () => {
    try {
      const {data,error} = await db.from("registrations").select("id,status,payment_path").eq("user_id",userId).eq("tournament_id",tournamentId).maybeSingle();
      return {data,error};
    } catch (error) { return {data:null,error}; }
  };
  const cleanup = async () => {
    if (!uploadedPath || currentUser?.id !== userId) return;
    try { await db.storage.from("payment-proofs").remove([uploadedPath]); }
    catch (error) { console.warn("Unused proof cleanup failed",error); }
  };
  const success = (entry, existing = false) => {
    saved = true;
    if (!stillCurrent()) return;
    joined.add(tournamentId);
    nexusRegistrationDraft = null;
    registrationFeedback("success",existing ? "Registration Already Submitted" : "Registration Submitted Successfully!", "Your entry is saved. You can track it in My Matches.", registrationApprovalLabel(entry.status));
    button.textContent = "✓ Registration Submitted";
    // Neither push delivery nor dashboard refresh can delay confirmation.
    if (!existing) void notifyRegistrationAdmin(entry.id,userId);
    void Promise.resolve().then(() => { if(currentUser?.id===userId) return loadTournaments(); }).catch(error=>console.warn("Registration refresh failed",error));
  };
  try {
    const existing = await lookup();
    if (existing.error) return fail("Could not check your registration.","Check your connection and try again.");
    if (!stillCurrent()) return;
    if (existing.data) return success(existing.data,true);
    const permission = await db.rpc("cms_can_register");
    if (permission.error || !permission.data) return fail("Registration unavailable.","Please try again or contact support.");
    if (!stillCurrent()) return;
    const path = userId + "/" + crypto.randomUUID();
    const {error:uploadError} = await db.storage.from("payment-proofs").upload(path,file);
    if (uploadError) return fail("Payment screenshot could not be uploaded.","Check your internet connection and try again.");
    uploadedPath = path;
    if (!stillCurrent()) { void cleanup(); return; }
    inserting = true;
    const {data:entry,error} = await db.from("registrations").insert({
      user_id:userId, status:"pending", admin_hidden:false, position:null, kills:null, points:null, prize_won:null,
      tournament_id:tournamentId, players, payment_method:paymentMethod, payment_path:path, team_name:teamName, whatsapp
    }).select("id,status").single();
    if (!error && entry?.id) return success(entry);
    const verification = await lookup();
    if (verification.data) {
      if (verification.data.payment_path !== path) void cleanup();
      return success(verification.data,verification.data.payment_path !== path);
    }
    // Only delete a proof when the server definitely rejected the insert.
    if (!verification.error && /^[0-9A-Z]{5}$/.test(error?.code || "") && !/^PGRST/.test(error.code)) void cleanup();
    const duplicateTeam = error?.code === "23505" && /team name|arena_registration_team_unique/i.test(error.message || "");
    fail(duplicateTeam ? "Team name already taken." : "Registration could not be confirmed.", duplicateTeam ? "Go back and choose another team name." : "Check My Matches before retrying. If the problem continues, contact support.");
  } catch (error) {
    console.warn("Registration request failed",error);
    if (inserting) {
      const verification = await lookup();
      if (verification.data) {
        if (verification.data.payment_path !== uploadedPath) void cleanup();
        return success(verification.data,verification.data.payment_path !== uploadedPath);
      }
    } else if (uploadedPath) void cleanup();
    fail("Registration could not be confirmed.","Check My Matches before retrying. Check your internet connection.");
  } finally {
    registrationSubmitting = false;
    button.removeAttribute("aria-busy");
    if (!saved || currentUser?.id !== userId) {
      button.disabled = false;
      button.textContent = "Submit Registration";
    }
  }
}

async function loadWinners() {
  const { data, error } = await db.from("winners").select("*").order("position");
  const list = document.getElementById("winnerList");
  list.replaceChildren();
  if (error) {
    make("p", "Results could not be loaded. Try again later.", list, "empty");
    renderHomeWinners([]);
    return;
  }
  if (!data || !data.length) {
    make("p", "No winners have been published yet.", list, "empty");
    renderHomeWinners([]);
    return;
  }
  [false, true].forEach(previous => {
    const winners = data.filter(w => Boolean(w.is_previous) === previous);
    if (!winners.length) return;
    const section = make("section", "", list, "result-group");
    make("h3", previous ? "Previous winners" : "Latest winners", section, "result-heading");
    winners.forEach(winner => {
      const card = make("article", "", section, "result-row glass rank-" + Number(winner.position));
      make("span", "#" + winner.position, card, "rank");
      if (winner.image_url) {
        const img = make("img", "", card, "winner-photo");
        img.src = winner.image_url; img.alt = ""; img.loading = "lazy";
      } else { make("span", String(winner.team_name || "?").charAt(0).toUpperCase(), card, "winner-placeholder"); }
      const details = make("div", "", card, "result-detail");
      make("strong", winner.team_name, details);
      make("small", Number(winner.position) === 1 ? "Champion" : "Published result", details);
      if (Number(winner.prize) > 0) {
        const prize = make("div", "", card, "result-prize");
        make("small","Prize",prize); make("strong",money(winner.prize),prize);
      }
    });
  });
  renderHomeWinners(data);
}

function renderTournamentSpotlights(upcoming) {
  const freePanel = document.getElementById("freeEntryPanel");
  const freeList = document.getElementById("freeEntryList");
  const free = upcoming.filter(t => Number(t.entry_fee) === 0);
  freeList.replaceChildren();
  freePanel.classList.toggle("hidden", free.length === 0);
  free.slice(0, 3).forEach(t => freeList.appendChild(tournamentCard(t, true)));
  updateNextMatchCountdown();
}

function updateNextMatchCountdown() {
  const panel = document.getElementById("nextMatchPanel");
  if (!panel) return;
  if (panel.dataset.matchTimestamp) {
    const timer=document.getElementById("nextMatchTimer"), remain=Math.max(0,Number(panel.dataset.matchTimestamp)-Date.now());
    const values=[[Math.floor(remain/86400000),"Days"],[Math.floor(remain%86400000/3600000),"Hours"],[Math.floor(remain%3600000/60000),"Mins"],[Math.floor(remain%60000/1000),"Secs"]];
    if(timer){timer.replaceChildren();values.forEach(([v,label])=>{const part=document.createElement("div");part.className="countdown-part";const strong=document.createElement("strong");strong.textContent=String(v).padStart(2,"0");const small=document.createElement("small");small.textContent=label;part.append(strong,small);timer.appendChild(part);});}
    return;
  }
  const next = allTournaments
    .filter(t => t.status === "upcoming" && Number.isFinite(new Date(t.match_date).getTime()))
    .sort((a, b) => new Date(a.match_date) - new Date(b.match_date))[0];
  const name = document.getElementById("nextMatchName");
  const date = document.getElementById("nextMatchDate");
  const timer = document.getElementById("nextMatchTimer");
  if (!next) {
    name.textContent = "No upcoming match scheduled";
    date.textContent = "New tournaments will appear here as soon as they are published.";
    timer.innerHTML = "<span>—</span><small>Awaiting match</small>";
    return;
  }
  name.textContent = next.name;
  date.textContent = new Date(next.match_date).toLocaleString([], {dateStyle:"full",timeStyle:"short"});
  const remaining = Math.max(0, new Date(next.match_date).getTime() - Date.now());
  const days = Math.floor(remaining / 86400000);
  const hours = Math.floor((remaining % 86400000) / 3600000);
  const minutes = Math.floor((remaining % 3600000) / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  timer.innerHTML = "";
  [[days,"Days"],[hours,"Hours"],[minutes,"Mins"],[seconds,"Secs"]].forEach(([value,label]) => {
    const part = document.createElement("div");
    part.className = "countdown-part";
    const strong = document.createElement("strong");
    strong.textContent = String(value).padStart(2,"0");
    const small = document.createElement("small");
    small.textContent = label;
    part.append(strong,small);
    timer.appendChild(part);
  });
}

function renderHomeWinners(data) {
  const panel = document.getElementById("homeWinnersPanel");
  const list = document.getElementById("homeWinners");
  if (!panel || !list) return;
  list.replaceChildren();
  const champions = (data || []).filter(w => !w.is_previous).sort((a,b) => Number(a.position)-Number(b.position)).slice(0,3);
  if (!champions.length) {
    make("p", "Official champions will be featured here after results are published.", list, "empty");
    return;
  }
  champions.forEach(w => {
    const card = make("article", "", list, "champion-card glass rank-" + Number(w.position));
    if (w.image_url) {
      const img = make("img", "", card, "champion-image");
      img.src = w.image_url; img.alt = w.team_name || "Champion team"; img.loading = "lazy";
    } else {
      make("span", "#" + w.position, card, "champion-rank");
    }
    const detail = make("div", "", card, "champion-detail");
    make("small", Number(w.position) === 1 ? "NEXUS CHAMPION" : "TOP TEAM", detail);
    make("h3", w.team_name || "Winning team", detail);
    if (Number(w.prize) > 0) make("strong", money(w.prize), detail, "champion-prize");
  });
}

setInterval(updateNextMatchCountdown, 1000);

let settings = {};
const publicAppearanceKeys = ["background","hero_image","login_background","logo_image","favicon_image","tournament_image","solo_icon","duo_icon","squad_icon","clash_icon","next_battle_image","background_position","background_dim","hero_position","hero_dim","accent_color"];
let publicAppearanceLoading = false;
function appearanceImage(value) {
  if (!value) return null;
  try { const url=new URL(value); return url.protocol==="https:" && !url.username && !url.password ? "url("+JSON.stringify(url.href)+")" : null; } catch { return null; }
}
function applyAppearance(values) {
  const root=document.documentElement;
  const style=root.style;
  const image=(key,variable)=>{const url=appearanceImage(values[key]);if(url)style.setProperty(variable,url);else style.removeProperty(variable);return !!url;};
  root.classList.toggle("has-site-background",image("background","--site-background"));
  root.classList.toggle("has-login-background",image("login_background","--login-background"));
  const customHero=image("hero_image","--hero-image");
  root.classList.toggle("has-hero-image",customHero||!!values.hero_position||!!values.hero_dim);
  image("tournament_image","--tournament-image");
  for(const [key,mode] of [["solo_icon","solo"],["duo_icon","duo"],["squad_icon","squad"],["clash_icon","clash"]]) root.classList.toggle("has-mode-"+mode,image(key,"--mode-"+mode+"-icon"));
  root.classList.toggle("has-next-battle-image",image("next_battle_image","--next-battle-image"));
  const pos=value=>["left","right","center","top","bottom"].includes(value)?value:"center";
  const dim=(value,fallback)=>value!==""&&value!=null&&Number.isFinite(Number(value))?Math.max(.35,Math.min(.9,Number(value)/100)):fallback;
  style.setProperty("--site-position",pos(values.background_position));
  if(values.hero_position)style.setProperty("--hero-position",pos(values.hero_position));else style.removeProperty("--hero-position");
  style.setProperty("--site-dim",dim(values.background_dim,.7));
  if(values.hero_dim)style.setProperty("--hero-dim",dim(values.hero_dim,.8));else style.removeProperty("--hero-dim");
  if(/^#[0-9a-f]{6}$/i.test(values.accent_color||"")) {
    const accent=values.accent_color;
    const [r,g,b]=accent.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    style.setProperty("--custom-accent",accent);style.setProperty("--custom-accent-ink",(.2126*r+.7152*g+.0722*b)>.179?"#080712":"#ffffff");root.classList.add("has-custom-accent");
  } else {style.removeProperty("--custom-accent");style.removeProperty("--custom-accent-ink");root.classList.remove("has-custom-accent");}
  const logo=appearanceImage(values.logo_image)?values.logo_image:"/apple-touch-icon.png";
  document.querySelectorAll(".login-box .logo, #dashboard header .logo, .nexus-hero-art img, .public-brand-logo").forEach(img=>{if(img.getAttribute("src")!==logo)img.src=logo});
  let icon=document.querySelector('link[rel="icon"]');
  if(!icon){icon=document.createElement("link");icon.rel="icon";document.head.appendChild(icon);}
  const favicon=appearanceImage(values.favicon_image)?values.favicon_image:"/favicon-48.png";
  if(icon.getAttribute("href")!==favicon)icon.href=favicon;
}
async function refreshPublicAppearance() {
  if(publicAppearanceLoading || currentUser)return;
  publicAppearanceLoading=true;
  try {
    const {data,error}=await db.from("settings").select("key,value").in("key",publicAppearanceKeys);
    if(!error&&!currentUser)applyAppearance(Object.fromEntries((data||[]).map(r=>[r.key,r.value])));
  } catch(error){console.warn("Appearance could not be refreshed",error)}
  finally{publicAppearanceLoading=false;}
}
const contentDefaults = new Map();
function setSettingText(selector,key) {
  const target=document.querySelector(selector);if(!target)return;
  if(!contentDefaults.has(selector))contentDefaults.set(selector,{html:target.innerHTML,whiteSpace:target.style.whiteSpace});
  const original=contentDefaults.get(selector);
  if(settings[key]) {target.textContent=settings[key];target.style.whiteSpace="pre-line";}
  else {if(target.innerHTML!==original.html)target.innerHTML=original.html;target.style.whiteSpace=original.whiteSpace;}
}
async function loadSettings() {
  const {data,error}=await db.from("settings").select("*");
  if(error){console.warn("Nexus settings unavailable",error);return;}
  settings=Object.fromEntries((data||[]).map(r=>[r.key,r.value]));
  applyAppearance(settings);
  arenaMaintenance();
  setSettingText("#home .nexus-player-hero h1","hero_title");
  setSettingText("#home .nexus-player-hero p","hero_text");
  setSettingText("#rules .card","rules");
  setSettingText("#help p","help");
  setSettingText("#support > .page-description","support_text");
  setSettingText("#home .nexus-hero-actions .primary","join_label");
  setSettingText("#community h2","community_title");
  setSettingText("#privacy p","privacy");
  document.getElementById("paymentMethod").onchange=showPayment;
  showPayment();
}

function showPayment() {
  const method = document.getElementById("paymentMethod").value;
  const key = { EasyPaisa: "easypaisa", JazzCash: "jazzcash", "Bank Transfer": "bank" }[method];
  const lines = document.querySelectorAll(".payment-info p");
  lines[0].textContent = "Account: " + (settings.pay_name || "Not added yet")
    + (method === "Bank Transfer" && settings.bank_name ? " (" + settings.bank_name + ")" : "");
  lines[1].textContent = "Number: " + (settings[key] || "Not added yet");
}

function openLink(value) {
  if (!value) return alert("Link not added yet.");
  if (!value.startsWith("https://")) {
    value = "https://wa.me/" + value.replace(/\D/g, "").replace(/^0/, "92");
  }
  location.href = value;
}

function openCommunity() {
  openLink(settings.whatsapp);
}

function openTikTok() {
  if (settings.tiktok && !settings.tiktok.startsWith("https://")) {
    return alert("TikTok link is not valid.");
  }
  openLink(settings.tiktok);
}

async function init() {
  // OAuth may finish exchanging its callback code just after the first page load.
  // Retry briefly so a valid Google session cannot leave the player on the login screen.
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      if (nexusPasswordRecovery) return;
      const { data, error } = await db.auth.getSession();
      if (error) console.warn("Nexus session restore attempt failed:", error);
      if (data?.session?.user) {
        currentUser = data.session.user;
        await openDashboard();
        if (dashboardReadyForUserId === currentUser.id) return;
      }
    } catch (error) {
      console.warn("Nexus session restore attempt failed:", error);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  console.info("No active Nexus session found after startup checks.");
}


// Logo lagana
function addLogo(selector) {
  const target = document.querySelector(selector);
  if (!target || target.parentElement.querySelector(".logo")) return;
  const img = document.createElement("img");
  img.src = "/apple-touch-icon.png";
  img.alt = "Nexus Esports";
  img.className = "logo";
  target.before(img);
}
addLogo(".login-box .login-brand, .login-box h1");
addLogo("header h2");

// Side menu
const ICONS = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  game: "M7 7h10a5 5 0 010 10H7A5 5 0 017 7zM6 12h4M8 10v4M16 12h1",
  trophy: "M8 4h8v5a4 4 0 01-8 0zM8 6H4a4 4 0 004 5M16 6h4a4 4 0 01-4 5M12 13v5M8 20h8",
  rules: "M6 3h12v18H6zM9 8h6M9 12h6M9 16h4",
  chat: "M4 5h16v11H9l-5 4z",
  help: "M4 14v-2a8 8 0 0116 0v2M4 14h4v5H4zM16 14h4v5h-4z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-2a8 8 0 0 1 16 0v2",
  people: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5v1",
  spark: "M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z",
  lock: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"
};

function menuItem(page, text, icon) {
  const svg = icon
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${ICONS[icon]}"/></svg>`
    : "";
  return `<a href="#${page}" data-page="${page}" onclick="event.preventDefault(); ${page === "profile" ? "openProfile()" : "showPage('" + page + "')"}">${svg}${text}</a>`;
}

document.getElementById("sidebar").innerHTML =
  `<div id="nexusAccountGroup"><button type="button" id="nexusAccountTrigger" class="profile glass" aria-label="Open account menu" aria-expanded="false" aria-controls="nexusAccountDropdown" onclick="nexusAccountSwitcher()"><span id="avatar">N</span><span class="nexus-account-trigger-text"><b id="userName">Player</b><small>Account</small></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><section id="nexusAccountDropdown" class="nexus-account-dropdown" aria-label="Account menu" hidden></section></div>` +
  menuItem("home", "Home", "home") +
  menuItem("registration", "Tournaments", "game") +
  menuItem("profile", "My profile", "user") +
  menuItem("arenaDirectory", "Find players", "people") +
  menuItem("matchCalendar", "Match calendar", "rules") +
  `<div class="sub">` +
    menuItem("upcoming", "Upcoming") +
    menuItem("live", "Live") +
    menuItem("ended", "Ended") +
  `</div>` +
  menuItem("winners", "Winners", "trophy") +
  `<a href="#leaderboard" data-page="leaderboard" onclick="event.preventDefault(); showPage('leaderboard'); loadSeasonLeaderboard()">Season Leaderboard</a>` +
  menuItem("rules", "Rules &amp; Fair Play", "rules") +
  menuItem("community", "Community", "chat") +
  menuItem("support", "Support &amp; Help", "help") +
  `<a href="#nexusAiPage" data-page="nexusAiPage" onclick="event.preventDefault(); openNexusAI()">✦ Nexus AI Support</a>` +
  menuItem("privacy", "Privacy Policy", "lock") +
  `<a href="/admin.html" id="nexusAdminLink" hidden style="display:none">⚙ Admin panel</a>`;

async function refreshNexusAdminLink(owner){
  const link=document.getElementById("nexusAdminLink");if(!link)return;
  link.hidden=true;link.style.display="none";if(!owner)return;
  try{const {data,error}=await db.rpc("nexus_team_access");if(!error&&currentUser?.id===owner&&(data?.owner===true||data?.permissions?.length)){link.hidden=false;link.style.removeProperty("display");}}catch{}
}
window.addEventListener("focus",()=>refreshNexusAdminLink(currentUser?.id));

document.querySelector('#sidebar a[data-page="home"]').classList.add("active");

document.addEventListener("click", event => {
  if (!event.target.closest("#sidebar, header")) closeMenu();
});
db.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") {
    currentUser = null;
    refreshNexusAdminLink(null);
    resetNexusNotificationUI();
    registrationFeedback("", "");
    nexusCloseAccountMenu();
    document.getElementById("nexusAccountDropdown")?.replaceChildren();
    nexusNavigationReady = false;
    nexusRegistrationDraft = null;
    if (history.state?.nexusPlayer) { const {nexusPlayer, ...rest} = history.state; history.replaceState(rest, ""); }
    ++tournamentLoadVersion; ++playerDashboardVersion; ++profileLoadVersion;
    allTournaments = []; joined.clear();
    resetNexusAi(null);
    dashboardReadyForUserId = null;
    dashboardOpeningForUserId = null;
    arenaVisitUser=null;arenaProfileState=null;arenaAvailability.clear();
    nexusPasswordRecovery=false;
    // Avoid launching Supabase queries while auth is still notifying subscribers.
    setTimeout(()=>{if(!currentUser)window.nexusPublicView?.showGuest();},0);
    return;
  }
  if (!session || nexusAccountBusy || nexusLogoutBusy) return;
  const user = session.user;
  if (currentUser?.id !== user.id) { registrationFeedback("", ""); nexusRegistrationDraft = null; }
  if (nexusAiOwner !== user.id) resetNexusAi(user.id);
  currentUser = user;
  const name = nexusAccountSummary(user).name;
  document.getElementById("userName").textContent = name;
  const sidebarAvatar=document.getElementById("avatar");
  sidebarAvatar.textContent=name.charAt(0).toUpperCase();
  const photo=nexusAccountSummary(user).avatar;
  if(/^https:\/\//i.test(photo)){const image=document.createElement("img");image.alt="";image.src=photo;image.onerror=()=>image.remove();sidebarAvatar.append(image);}
  const accountMenu=document.getElementById("nexusAccountDropdown");if(accountMenu&&!accountMenu.hidden)setTimeout(()=>nexusDrawAccountMenu(),0);
  if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
    // Run after the auth callback releases Supabase's internal lock.
    setTimeout(() => openDashboard(), 0);
  }
});

// Unified player profile, Player Hub and squad.
document.querySelector("main").insertAdjacentHTML("beforeend", `
<div id="profile" class="page hidden np-profile">
  <div class="np-heading"><button type="button" id="npBack" aria-label="Back">‹</button><h2>PROFILE</h2><button type="button" id="npGear" aria-label="Edit profile settings">⚙</button></div>
  <section class="np-card np-identity"><div id="pInfo"></div><div id="npSocial" class="np-social"></div><div id="npProfileActions" class="np-profile-actions"></div></section>
  <section id="npSquadSummary" class="np-card np-squad-summary"></section>
  <nav id="npTabBar" class="np-tabbar" aria-label="Profile sections"></nav>
  <div id="npOverview" class="np-view"><div id="pStats" class="np-metrics"></div><section id="npPlayerId" class="np-card np-player-id"></section><section class="np-card np-history"><div class="np-section-title"><h3>MATCH HISTORY</h3><button type="button" id="npViewAll">View All ›</button></div><div id="npRecent"></div></section></div>
  <div id="npMatches" class="np-view" hidden><div class="np-section-title"><h3>MY MATCHES</h3><button type="button" id="npCalendar">Calendar ›</button></div><div id="pTabs"></div><div id="pHistory"></div></div>
  <div id="npAchievements" class="np-view" hidden><section class="np-card"><h3>ACHIEVEMENTS</h3><div id="pAchievements" class="np-achievements"></div></section></div>
  <div id="npSquad" class="np-view" hidden><div class="np-section-title"><h3>MY SQUAD</h3><button type="button" id="npSquadBack">Overview ›</button></div></div>
  <div id="npSettings" class="np-view" hidden><section class="np-card"><h3>PROFILE SETTINGS</h3><div id="pButtons"></div></section></div>
  <p id="npFeedback" role="status" class="np-feedback"></p>
</div>`);
document.getElementById("npSquad").appendChild(document.getElementById("squadContent"));

function make(tag, text, parent, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  parent.appendChild(el);
  return el;
}

async function saveProfile(data) {
  const { data: result, error } = await db.auth.updateUser({ data });
  if (error) return alert(error.message);
  currentUser = result.user;
  openProfile(profileView);
}

function uploadPicture(key) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/jpeg,image/png,image/webp";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) return alert("Choose JPG, PNG or WebP up to 5 MB.");
    const path = `${currentUser.id}/${crypto.randomUUID()}`;
    const bucket = db.storage.from("avatars");
    const { error } = await bucket.upload(path, input.files[0]);
    if (error) return alert(error.message);
    saveProfile({ [key]: bucket.getPublicUrl(path).data.publicUrl });
  };
  input.click();
}

async function myEntries() {
  const { data, error } = await db.from("registrations")
    .select("*, tournaments(id, name, match_date, image_url, deleted)")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false });
  if (error) alert(error.message);
  return data || [];
}

let npSquadSequence=0;
function npEl(id){return document.getElementById(id);}
function npButton(parent,label,action,cls=""){const b=make("button",label,parent,cls);b.type="button";b.onclick=action;return b;}
function npMetric(parent,label,value,icon,color,action){const c=make(action?"button":"div","",parent,"np-metric "+color+(action?" social-metric-button":""));if(action){c.type="button";c.onclick=action;c.setAttribute("aria-label","View "+label.toLowerCase());}make("span",icon,c,"np-symbol");make("strong",value==null?"—":String(value),c);make("small",label,c);return c;}
function npInitials(name){return String(name||"Player").trim().split(/\s+/).map(w=>w[0]).slice(0,2).join("").toUpperCase();}
function npImage(parent,url,name){if(url){const img=make("img","",parent);img.src=url;img.alt=name;img.onerror=()=>{img.remove();if(!parent.textContent)parent.textContent=npInitials(name);};}else make("span",npInitials(name),parent);}
function npInviteCode(raw){const m=String(raw||"").trim().match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/ig);return m?.length===1?m[0].toLowerCase():null;}
async function npCopy(value,what){try{await navigator.clipboard.writeText(value);npEl("npFeedback").textContent=what+" copied.";}catch{window.prompt("Copy "+what,value);}}
function npRenderIdentity(p){
  const info=npEl("pInfo"),social=npEl("npSocial"),meta=currentUser.user_metadata||{},handle=currentUser.email?.split("@")[0]||"player";
  info.replaceChildren();social.replaceChildren();
  const actions=npEl("npProfileActions");if(actions)actions.replaceChildren();
  const name=p?.alias||meta.display_name||meta.full_name||handle;
  const row=make("div","",info,"np-person");
  const avatar=make("div","",row,"np-avatar np-frame-"+(p?.frame||"cyan"));
  npImage(avatar,meta.photo||meta.avatar_url||meta.picture,name);
  const pic=npButton(avatar,"✎",()=>uploadPicture("photo"),"np-avatar-edit");pic.setAttribute("aria-label","Change profile picture");
  const detail=make("div","",row,"np-person-detail");
  make("h2",name,detail);
  make("p","@"+(p?.username||handle),detail,"np-handle");
  if(p?.bio)make("p",p.bio,detail,"np-bio");
  if(p?.free_fire_uid||meta.free_fire_uid)make("small","Free Fire UID: "+(p?.free_fire_uid||meta.free_fire_uid),detail,"np-uid");
  if(p){const lv=arenaLevel(p.stats);make("span","Lv. "+lv.level,detail,"np-level");const xp=make("div","",detail,"np-xp");make("span","XP",xp);const bar=make("progress","",xp);bar.max=250;bar.value=lv.progress;bar.setAttribute("aria-label","XP toward next level");make("small",lv.progress+" / 250",xp);make("small",lv.xp+" XP total",detail,"np-xp-total");}
  else make("small","Player progress unavailable",detail);
  npMetric(social,"Followers",p?.followers,"♟","cyan",p?()=>socialOpenConnections(p.player_id,"followers"):null);
  npMetric(social,"Following",p?.following,"♧","violet",p?()=>socialOpenConnections(p.player_id,"following"):null);
  npMetric(social,"Wins",p?.stats?.wins,"♛","gold");
  if(p&&!p.visible){const note=make("div","",info,"social-private-note");make("span","Your profile is private.",note);socialButton(note,"Enable visibility",()=>openProfile("Settings"),"social-link");}
  if(actions){
    npButton(actions,"Edit profile",()=>openProfile("Settings"),"np-primary");
    npButton(actions,"Share profile",async()=>{
      const shareText=[name,p?.username?"@"+p.username:"",p?.player_code?"Nexus ID: "+p.player_code:""].filter(Boolean).join(" • ");
      try{if(navigator.share)await navigator.share({title:"Nexus Esports profile",text:shareText});else await npCopy(shareText,"Profile details");}
      catch(error){if(error?.name!=="AbortError")await npCopy(shareText,"Profile details");}
    },"np-outline");
  }
}
function npRenderSquadSummary(team,brand,unavailable=false){
  if(!currentUser)return;
  const root=npEl("npSquadSummary");root.replaceChildren();
  make("h3","MY SQUAD",root);
  if(unavailable){make("p","Squad unavailable. Try again.",root);npButton(root,"Retry",()=>openProfile("Squad"),"np-outline");return;}
  const row=make("div","",root,"np-squad-row");
  const logo=make("div","",row,"np-squad-logo");
  npImage(logo,brand?.logo,team?.name||"Squad");
  const detail=make("div","",row,"np-squad-detail");
  make("strong",team?.name||"No squad yet",detail);
  if(team){const cap=team.captain===currentUser.id,co=brand?.co_captain===currentUser.id;make("small",(cap?"Captain":co?"Co-captain":"Member")+" • "+team.members.length+"/5 members",detail);
    const roster=make("div","",detail,"np-roster");
    team.members.forEach(m=>{const item=make("span",npInitials(m.name),roster);item.title=m.name+(m.user_id===team.captain?" (Captain)":"");});
  }else make("small","Create a team or join with an invite code.",detail);
  const actions=make("div","",row,"np-squad-actions");
  npButton(actions,team?"View Squad":"Create / Join",()=>openProfile("Squad"),"np-primary");
  const code=team?.invite_code||brand?.invite_code;
  if(code)npButton(actions,"Invite +",async()=>{if(navigator.share){try{await navigator.share({title:"Nexus Esports squad",text:"Join "+team.name+" with invite code: "+code});return;}catch(e){if(e.name==="AbortError")return;}}await npCopy(code,"Invite code");},"np-outline");
}
async function npSyncSquad(team,unavailable=false){
  const seq=++npSquadSequence,owner=currentUser?.id;
  npRenderSquadSummary(team,null,unavailable);
  if(!team||unavailable)return;
  try{const branding=await arenaCall("squad");if(seq===npSquadSequence&&currentUser?.id===owner)npRenderSquadSummary(team,branding);}catch(e){console.warn("Squad branding:",e.message);}
}
function npRenderOverview(p,entries){
  const stats=npEl("pStats"),id=npEl("npPlayerId"),recent=npEl("npRecent");
  stats.replaceChildren();id.replaceChildren();recent.replaceChildren();
  npMetric(stats,"Matches",p?.stats?.played,"⚔","cyan");
  npMetric(stats,"Kills",p?.stats?.kills,"◎","violet");
  npMetric(stats,"Points",p?.stats?.points,"◆","gold");
  npMetric(stats,"Level",p?arenaLevel(p.stats).level:null,"★","cyan");
  const info=make("div","",id,"np-id-details");make("h3","DIGITAL PLAYER ID",info);make("code",p?.player_code||p?.player_id||"Unavailable",info);
  if(p?.player_id)npButton(id,"▣ Copy",()=>npCopy(p.player_code||p.player_id,"Player ID"),"np-outline");
  const rows=(p?.history||[]).slice().sort((a,b)=>Date.parse(b.match_date)-Date.parse(a.match_date)).slice(0,3);
  if(!rows.length)make("p",p?"No official match results yet.":"Match results unavailable.",recent,"np-empty");
  for(const m of rows){
    const row=make("div","",recent,"np-recent-row");
    const img=make("div","",row,"np-match-art");const match=entries.find(e=>e.tournaments?.name===m.name&&e.tournaments?.match_date===m.match_date);npImage(img,match?.tournaments?.image_url,m.name);
    const detail=make("div","",row,"np-match-info");make("strong",m.name,detail);make("small",new Date(m.match_date).toLocaleDateString()+" • "+(m.kills??0)+" kills",detail);
    const result=make("div","",row,"np-result");make("strong",m.position?"#"+m.position:"—",result);make("small",(m.points??0)+" pts",result);
  }
  const badges=npEl("pAchievements");badges.replaceChildren();
  if(!p){make("p","Achievements unavailable.",badges);return;}
  for(const [name,desc,earned] of arenaAchievements(p)){const tile=make("div","",badges,"np-achievement "+(earned?"earned":"locked"));make("span",earned?"★":"◇",tile);make("strong",name,tile);make("small",desc,tile);make("small",earned?"Unlocked":"Locked",tile);}
}
function npRenderSettings(p){
  const root=npEl("pButtons"),meta=currentUser.user_metadata||{};root.replaceChildren();
  const name=arenaInput(root,"Display name",p?.alias||meta.display_name||meta.full_name||"","text",30);
  const username=arenaInput(root,"Unique username (@handle)",p?.username||"","text",30);username.autocapitalize="none";username.spellcheck=false;username.autocomplete="username";username.oninput=()=>{username.value=username.value.replace(/^@/,"").toLowerCase();};
  make("small","3–30 letters, numbers or underscores. Other players cannot use the same username.",root,"social-muted");
  const uid=arenaInput(root,"Free Fire UID",p?.free_fire_uid||meta.free_fire_uid||"","text",24);uid.inputMode="numeric";
  const team=arenaInput(root,"Preferred tournament team name",meta.team_name||"","text",40);make("small","Team names are checked for uniqueness when you create a squad or enter a tournament.",root,"social-muted");
  const photos=make("div","",root,"np-edit-photos");npButton(photos,"📷 Change profile picture",()=>uploadPicture("photo"),"np-outline");npButton(photos,"Change team logo",()=>uploadPicture("team_logo"),"np-outline");
  let bio,frame,visible,looking;
  if(p){
    bio=arenaInput(root,"Short bio",p.bio||"","textarea",180);
    const label=make("label","Profile frame",root,"arena-field");frame=make("select","",label);
    ["cyan","violet","gold"].forEach(v=>{const o=make("option",v,frame);o.value=v;});frame.value=p.frame||"cyan";
    const flag=(label,checked)=>{const l=make("label","",root,"arena-check"),cb=make("input","",l);cb.type="checkbox";cb.checked=!!checked;make("span",label,l);return cb;};
    const privacy=make("div","",root,"np-privacy-card");make("strong","Profile visibility",privacy);const privacyHint=make("small","",privacy);const updateVisibility=()=>{privacyHint.textContent=visible.checked?"Public: players can find your profile, squad and connections.":"Private: your profile is hidden from player search and public profile views.";};visible=flag("Enable profile visibility",p.visible);privacy.appendChild(visible.parentElement);looking=flag("Looking for teammates",p.looking);privacy.appendChild(looking.parentElement);looking.disabled=!visible.checked;visible.onchange=()=>{looking.disabled=!visible.checked;if(!visible.checked)looking.checked=false;updateVisibility();};updateVisibility();
  }
  const status=make("p","",root,"np-feedback");status.setAttribute("role","status");
  const save=npButton(root,"Save profile",async()=>{
    if(name.value.trim().length<2||name.value.trim().length>30){status.textContent="Use 2–30 characters for your display name.";return;}
    if(!/^[a-z0-9][a-z0-9_]{2,29}$/.test(username.value.trim().toLowerCase())){status.textContent="Use 3–30 letters, numbers or underscores for your unique username.";return;}
    if(uid.value.trim()&&!/^\d{1,24}$/.test(uid.value.trim())){status.textContent="Enter a numeric Free Fire UID.";return;}
    save.disabled=true;
    try{if(p)await arenaCall("save_profile",{alias:name.value.trim(),username:username.value.trim().toLowerCase(),free_fire_uid:uid.value.trim(),bio:bio.value.trim(),frame:frame.value,visible:visible.checked,looking:visible.checked&&looking.checked});
      const {data,error}=await db.auth.updateUser({data:{display_name:name.value.trim(),team_name:team.value.trim(),free_fire_uid:uid.value.trim()}});if(error)throw error;currentUser=data.user;await openProfile("Overview");
    }catch(e){status.textContent=e.message||"Could not save profile.";}finally{save.disabled=false;}
  },"np-primary");save.classList.add("np-save-profile");
}
async function openProfile(view="Overview"){
  if(!currentUser)return;
  if(["All","Played","Ended","Upcoming"].includes(view)){profileHistoryTab=view;view="My Matches";}
  if(!["Overview","My Matches","Achievements","Squad","Settings"].includes(view))view="Overview";
  profileView=view;
  const owner=currentUser.id,version=++profileLoadVersion;
  showPage("profile");
  const profile=npEl("profile");profile.classList.toggle("np-edit-mode",view==="Settings");npEl("npBack").setAttribute("aria-label",view==="Settings"?"Back to profile":"Back");profile.querySelector(".np-heading h2").textContent=view==="Settings"?"EDIT PROFILE":"PROFILE";const tabs=npEl("npTabBar");tabs.replaceChildren();
  for(const [name,label] of [["Overview","Overview"],["My Matches","Matches"],["Achievements","Awards"],["Squad","Squad"]]){const b=npButton(tabs,label,()=>openProfile(name),name===view?"active":"");b.setAttribute("aria-pressed",String(name===view));}
  for(const [name,id] of [["Overview","npOverview"],["My Matches","npMatches"],["Achievements","npAchievements"],["Squad","npSquad"],["Settings","npSettings"]])npEl(id).hidden=name!==view;
  npEl("npBack").onclick=()=>{if(profileView==="Settings"){openProfile("Overview");return;}if(history.state?.nexusPlayer?.page==="profile"&&history.length>1)history.back();else showPage("home");};
  npEl("npGear").onclick=()=>openProfile(view==="Settings"?"Overview":"Settings");
  npEl("npViewAll").onclick=()=>openProfile("My Matches");
  npEl("npCalendar").onclick=()=>showPage("matchCalendar");
  npEl("npSquadBack").onclick=()=>openProfile("Overview");
  npEl("npFeedback").textContent="";
  npRenderIdentity(null);npRenderOverview(null,[]);
  npEl("npSquadSummary").textContent="Loading squad…";npEl("pHistory").textContent="Loading matches…";
  if(view==="Squad")npEl("squadContent").textContent="Loading squad…";
  if(view==="Settings")npEl("pButtons").textContent="Loading settings…";
  const [pResult,sResult,eResult,rResult]=await Promise.allSettled([arenaCall("profile"),squadCall("read"),myEntries(),myMatchRooms()]);
  if(version!==profileLoadVersion||currentUser?.id!==owner||npEl("profile").classList.contains("hidden"))return;
  const p=pResult.status==="fulfilled"?pResult.value:null,team=sResult.status==="fulfilled"?sResult.value:null,entries=eResult.status==="fulfilled"?eResult.value:[],rooms=rResult.status==="fulfilled"?rResult.value.rooms:[];
  if(p)arenaProfileState=p;
  npRenderIdentity(p);npRenderOverview(p,entries);npSyncSquad(team,sResult.status==="rejected");
  if(view==="My Matches")npRenderHistory(entries,rooms,profileHistoryTab);
  if(view==="Settings")npRenderSettings(p);
  if(view==="Squad"){if(sResult.status==="fulfilled")renderSquad(team);else npEl("squadContent").textContent=sResult.reason?.message||"Could not load squad.";}
  if(!p)npEl("npFeedback").textContent="Player Hub could not load. Reopen Profile to retry.";
}
function npRenderHistory(entries,rooms,tab){
  const ended = e => e.tournaments && timeStatus(e.tournaments.match_date) === "ended";
  const filters = {
    All: () => true,
    Played: e => e.status === "approved" && ended(e),
    Ended: ended,
    Upcoming: upcomingEntry
  };
  const tabs = document.getElementById("pTabs");
  tabs.innerHTML = "";
  Object.keys(filters).forEach(name => {
    make("button", name, tabs, name === tab ? "on" : "").onclick = () => { profileHistoryTab=name; npRenderHistory(entries,rooms,name); };
  });

  const history = document.getElementById("pHistory");
  history.innerHTML = "";
  const shown = entries.filter(filters[tab]);
  if (!shown.length) make("p", "No tournaments yet.", history);
  shown.forEach(e => {
    const card = make("div", "", history, "glass row");
    if (e.tournaments?.image_url) make("img", "", card, "history-image").src = e.tournaments.image_url;
    const text = make("div", "", card);
    make("b", e.tournaments?.name || "Tournament", text);
    make("p", (e.tournaments ? new Date(e.tournaments.match_date).toLocaleDateString() : "Date unavailable") + " • " + (e.team_name || e.players?.[0]?.name || "Player"), text);
    const labels = { pending: "⏳ Pending", approved: "✅ Approved", rejected: "❌ Rejected" };
    make("span", labels[e.status], text, "status " + e.status);
    if (e.tournaments) {
      const t = allTournaments.find(t => t.id === e.tournament_id);
      make("p", "Match: " + (e.tournaments.deleted ? "Archived — history only" : (t?.phase || matchPhase(e.tournaments.match_date))), text);
      if (e.status === "approved" && activeTournament(e.tournaments)) {
        const ready = make("p", e.checked_in_at ? "Ready ✓" : "Not checked in", text);
        if (!e.checked_in_at && Date.now() >= Date.parse(e.tournaments.match_date) - 1800000 && Date.now() < Date.parse(e.tournaments.match_date)) {
          const check = make("button", "Check in — Ready", text, "primary");
          check.onclick = async () => {
            check.disabled = true;
            const { data, error } = await db.rpc("cms_check_in", { p_entry: e.id });
            if (error) { alert(error.message); check.disabled = false; return; }
            e.checked_in_at = data;
            ready.textContent = "Ready ✓";
            check.remove();
          };
        }
      }
    }
    const room = activeTournament(e.tournaments) && e.status === "approved" && rooms.find(r => r.tournament_id === e.tournament_id);
    const roomSlot = make("div", "", text);
    roomSlot.dataset.matchRoomEntry = e.id;
    if (room) roomDetails(roomSlot, room);
    else if (activeTournament(e.tournaments) && e.status === "approved") make("small", "Room details will appear here when released.", roomSlot);
    if (e.position) make("p", "🏅 Position: " + e.position, text);
    if (e.position) make("p", `Kills: ${e.kills ?? 0} | Pts: ${e.points ?? 0}`, text);
  });
}

const headerBar = document.querySelector("header");
const logoutButton = headerBar.lastElementChild;
const sidebar = document.getElementById("sidebar");
const bell = make("button","",sidebar,"sidebar-notifications");
const headerBell = make("button","",headerBar,"nexus-header-bell");
headerBell.id="nexusHeaderBell";
headerBar.insertBefore(headerBell,logoutButton);
sidebar.insertBefore(bell,sidebar.children[1]||null);
const noticeIconPaths={
  bell:"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  matches:"M8 21h8M12 17v4M7 3h10v7a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4",
  room:"M3 15a5 5 0 1 1 7 4.5L8 22H4v-4l3-3M14 8l1 1",
  followers:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6m-3-3h6",
  squad:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m9-7a4 4 0 0 1 0 7m4 10v-2a4 4 0 0 0-3-4",
  announcements:"M3 11v3h4l3 5h2l-2-5 9 4V5l-9 4H3v2Zm16-2 2-2m-2 8 2 2",
  account:"M4 5h16v12H9l-5 4V5Zm4 4h8m-8 4h5"
};
function nexusNoticeIcon(parent,type){
  const icon=make("span","",parent,"nexus-notice-glyph");
  icon.setAttribute("aria-hidden","true");
  icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+(noticeIconPaths[type]||noticeIconPaths.bell)+'"/></svg>';
  return icon;
}
for(const button of [bell,headerBell]){
  button.type="button";button.setAttribute("aria-haspopup","dialog");button.setAttribute("aria-expanded","false");
  nexusNoticeIcon(button,"bell");
  if(button===bell)make("span","Notifications",button,"nexus-bell-label");
  const badge=make("span","",button,"nexus-bell-count");badge.hidden=true;badge.setAttribute("aria-hidden","true");
}
function setNexusNoticeCount(count){
  for(const button of [bell,headerBell]){
    const badge=button.querySelector(".nexus-bell-count");badge.hidden=!count;badge.textContent=count>99?"99+":String(count);
    button.classList.toggle("has-unread",count>0);
    button.setAttribute("aria-label","Notifications"+(count?": "+count+" unread":""));
  }
}
setNexusNoticeCount(0);
function setNexusNoticeExpanded(open){for(const b of [bell,headerBell])b.setAttribute("aria-expanded",String(open));}
function resetNexusNotificationUI(){
  document.querySelector("#consent.notification-overlay")?.closeNexusNotifications?.();
  document.getElementById("nexusSocialToast")?.remove();
  notificationPendingOpen=false;
  nexusNoticeSnapshot=null;nexusNoticeSnapshotUser=null;
  setNexusNoticeCount(0);
}

const nav = make("nav", "", document.getElementById("dashboard"), "bottom");
nav.setAttribute("aria-label", "Quick navigation");
[["home", "Home", "home", () => showPage("home")],
 ["registration", "Tournaments", "game", () => browseMode("All")],
 ["community", "Community", "people", () => showPage("community")],
 ["nexusAiPage", "AI Support", "spark", () => openNexusAI()],
 ["profile", "Profile", "user", () => openProfile()]].forEach(([page, label, icon, action]) => {
   const button = make("button", "", nav);
   button.dataset.page = page;
   button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${ICONS[icon]}"/></svg><span>${label}</span>`;
   button.onclick = action;
   if(page === "home") {button.classList.add("active");button.setAttribute("aria-current","page")}
 });
logoutButton.textContent = "⎋";
logoutButton.title = "Logout";

// Login ke baad privacy policy (har account se sirf ek dafa)
function checkPrivacy() {
  if (currentUser.user_metadata.privacy_accepted || document.getElementById("consent")) return;
  const overlay = make("div", "", document.body);
  overlay.id = "consent";
  const box = make("div", "", overlay, "glass");
  make("h2", "Privacy Policy", box);
  make("p", settings.privacy || "We collect your email, game names, Free Fire UIDs, WhatsApp number and payment screenshot to register you, verify payment and contact you about matches.", box);
  make("button", "Accept & Continue", box).onclick = async () => {
    const { data, error } = await db.auth.updateUser({
      data: { privacy_accepted: new Date().toISOString() }
    });
    if (error) return alert(error.message);
    currentUser = data.user;
    overlay.remove();
  };
  make("button", "Decline & Logout", box).onclick = logout;
}

// Home page par har mode ka alag section
function showHome(upcoming) {
  const home = document.getElementById("homeTournaments");
  home.innerHTML = "";
  ["Solo", "Duo", "Squad", "Clash Squad"].forEach(mode => {
    const items = upcoming.filter(t => t.mode === mode);
    if (!items.length) return;
    make("h3", mode + " Tournaments", home, "mode-title");
    items.forEach(t => home.appendChild(tournamentCard(t, true)));
  });
  if (!upcoming.length) make("p", "No upcoming tournaments. Check back for the next event.", home, "empty");

  const live = allTournaments.filter(t => t.status === "live");
  const ended = allTournaments.filter(t => t.status === "ended").slice(-4).reverse();
  [["🔴 Live Now", live], ["🏁 Recently Ended", ended]].forEach(([title, items]) => {
    if (!items.length) return;
    make("h3", title, home, "mode-title");
    items.forEach(t => home.appendChild(tournamentCard(t, false)));
  });
}

// Support buttons are part of the current support interface; keep them.

// Notifications use current registration state and private room publications.
// Room credentials are fetched only from the RLS-protected table, never stored locally.
// Notifications live in the main sidebar; the header stays focused on account actions.


async function myMatchRooms() {
  const { data, error } = await db.from("cms_match_rooms").select("*");
  return { rooms: data || [], error };
}

function roomDetails(parent, room) {
  const detail = make("div", "", parent, "match-room");
  make("b", "Room details", detail);
  make("p", "Room ID: " + room.room_id, detail);
  make("p", "Password: " + room.room_password, detail);
}

let notificationBusy = false,notificationPendingOpen=false;
function nexusNoticeCategory(n){
  return n.social?.kind==="follow"?"followers":n.social?"squad":n.announcement||n.kind==="site_announcement"?"announcements":n.entry||["tournament","reminder","result","room","registration"].includes(n.kind)?"matches":"account";
}
function nexusNoticeTitle(n){return n.support?.title||(n.room?"Room ID released":n.entry?.status==="approved"?"Registration approved":"Registration rejected");}
function nexusNoticeTime(value){
  const date=new Date(value);if(!value||!Number.isFinite(date.getTime()))return "";
  const minutes=Math.max(0,Math.floor((Date.now()-date.getTime())/60000));
  return minutes<1?"Just now":minutes<60?minutes+"m ago":minutes<1440?Math.floor(minutes/60)+"h ago":date.toLocaleDateString();
}
function showNexusSocialToast(notice,count,owner){
  if(currentUser?.id!==owner)return;
  document.getElementById("nexusSocialToast")?.remove();
  const toast=make("div","",document.body,"nexus-live-toast");toast.id="nexusSocialToast";toast.setAttribute("role","status");
  nexusNoticeIcon(toast,notice.room?"room":nexusNoticeCategory(notice));
  const detail=make("button","",toast,"nexus-toast-open");detail.type="button";
  make("strong",count>1?count+" new notifications":nexusNoticeTitle(notice),detail);
  make("small","Tap to view notifications",detail);
  detail.onclick=()=>{toast.remove();if(currentUser?.id===owner)checkNotifications(true);};
  const close=make("button","×",toast,"nexus-notice-close");close.type="button";close.setAttribute("aria-label","Dismiss notification");close.onclick=()=>toast.remove();
  make("span","",toast,"nexus-toast-progress");
  setTimeout(()=>toast.remove(),5000);
}
async function checkNotifications(open) {
  if(!currentUser)return;
  if(notificationBusy){if(open)notificationPendingOpen=true;return;}
  notificationBusy = true;
  const userId = currentUser.id;
  try {
    const { data, error } = await db.from("registrations")
      .select("id, status, tournament_id, created_at, tournaments(name,deleted)")
      .eq("user_id", userId).order("created_at", { ascending: false });
    const { rooms, error: roomError } = await myMatchRooms();
    if (userId !== currentUser?.id) return;
    if (error) { if (open) alert("Could not load notifications. Try again."); return; }
    if (!roomError) {
      // Refresh only the room slot, leaving open profile edits and other UI intact.
      document.querySelectorAll("#pHistory [data-match-room-entry]").forEach(slot => {
        const entry = (data || []).find(e => e.id === slot.dataset.matchRoomEntry);
        const room = activeTournament(entry?.tournaments) && entry?.status === "approved" && rooms.find(r => r.tournament_id === entry.tournament_id);
        slot.textContent = "";
        if (room) roomDetails(slot, room);
        else if (activeTournament(entry?.tournaments) && entry?.status === "approved") make("small", "Room details will appear here when released.", slot);
      });
    }
    const entries = (data || []).filter(e => activeTournament(e.tournaments) && (e.status === "approved" || e.status === "rejected"));
    const key = "seen-" + userId;
    let seen = [];
    try { const value = JSON.parse(localStorage.getItem(key)); if (Array.isArray(value)) seen = value; } catch {}
    let notices = entries.flatMap(e => {
      const room = e.status === "approved" && rooms.find(r => r.tournament_id === e.tournament_id);
      const status = { key: e.id + e.status, entry: e };
      return room ? [{ key: e.id + ":room:" + room.published_at, entry: e, room }, status] : [status];
    });
    const support = await supportNotices(userId);
    if (userId !== currentUser?.id) return;
    notices.unshift(...support.map(n => ({key:n.id, support:n})));
    try {const n=JSON.parse(settings.site_announcement||"null");const items=Array.isArray(n?.history)?n.history:(n?.id?[n]:[]);notices.unshift(...items.filter(a=>a?.id&&a.title&&a.body).map(a=>({key:"announcement:"+a.id,support:a,announcement:true})));}catch{}
    let queuedResult=await db.from("nexus_notices").select("id,kind,title,body,created_at,action_ref").or("user_id.is.null,user_id.eq."+userId).order("created_at",{ascending:false}).limit(100);
    // During a rolling update the previous schema is still supported.
    if(queuedResult.error?.code==="42703"||queuedResult.error?.code==="PGRST204")queuedResult=await db.from("nexus_notices").select("id,kind,title,body,created_at").or("user_id.is.null,user_id.eq."+userId).order("created_at",{ascending:false}).limit(100);
    const {data:queuedNotices,error:queuedError}=queuedResult;
    if (userId !== currentUser?.id) return;
    if (!queuedError) notices.unshift(...(queuedNotices||[]).filter(n=>{
      // Existing room/status cards contain private details; do not repeat their queued alerts.
      if(n.kind==="registration"&&entries.some(e=>e.id===n.action_ref&&n.title.toLowerCase().endsWith(e.status)))return false;
      if(n.kind==="site_announcement")return false; // settings history is displayed above
      if(n.kind==="room"&&rooms.some(r=>r.tournament_id===n.action_ref))return false;
      return true;
    }).map(n=>({key:"queued:"+n.id,support:{title:n.title,body:n.body,when:n.created_at},announcement:n.kind==="announcement",queued:true,kind:n.kind,social:["follow","squad_join","squad_leave"].includes(n.kind)?{kind:n.kind,ref:n.action_ref}:null})));
    try {const latest=JSON.parse(localStorage.getItem(key)||"[]");if(Array.isArray(latest))seen=latest;}catch{}
    notices.sort((a,b)=>Date.parse(b.support?.when||b.room?.published_at||b.entry?.created_at||0)-Date.parse(a.support?.when||a.room?.published_at||a.entry?.created_at||0));

    const newNotices=nexusNoticeSnapshotUser===userId&&nexusNoticeSnapshot?notices.filter(n=>!seen.includes(n.key)&&!nexusNoticeSnapshot.has(n.key)):[];
    if(newNotices.length&&document.visibilityState==="visible"&&!open&&!document.getElementById("consent"))showNexusSocialToast(newNotices[0],newNotices.length,userId);
    updateNoticeSound(notices,userId);
    const unread = notices.filter(n => !seen.includes(n.key));
    setNexusNoticeCount(unread.length);
    const existingPanel=document.querySelector("#consent.notification-overlay");
    let retainedFilter="all",retainedScroll=0,retainedSettings=false;
    if(existingPanel){
      if(!newNotices.length&&!open)return;
      retainedFilter=existingPanel.querySelector('[aria-pressed="true"][data-filter]')?.dataset.filter||"all";
      retainedScroll=existingPanel.querySelector(".nexus-notice-list")?.scrollTop||0;
      retainedSettings=!!existingPanel.querySelector(".nexus-notice-settings[open]");
      existingPanel.closeNexusNotifications?.();
      open=true;
    }
    if (!open || document.getElementById("consent")) return;
    const { data: links } = await db.from("group_links").select("*");
    if (userId !== currentUser?.id || document.getElementById("consent")) return;
    const overlay = make("div", "", document.body);
    overlay.id = "consent";
    overlay.classList.add("notification-overlay");
    const box = make("div", "", overlay, "glass");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "false");
    box.setAttribute("aria-label", "Notifications");
    setNexusNoticeExpanded(true);
    const heading=make("div","",box,"nexus-notice-heading");
    const titleArea=make("div","",heading);
    make("h2","Notifications",titleArea);
    const countLabel=make("small",unread.length?unread.length+" unread":"You're all caught up",titleArea,"nexus-notice-count-label");
    const closeNotices=()=>{overlay.remove();setNexusNoticeExpanded(false);};
    overlay.closeNexusNotifications=closeNotices;
    const mark=make("button","Mark all as read",heading,"nexus-mark-read");mark.type="button";mark.disabled=!unread.length;
    const close=make("button","×",heading,"nexus-notice-close");close.type="button";close.setAttribute("aria-label","Close notifications");close.onclick=()=>{closeNotices();headerBell.focus({preventScroll:true});};
    mark.onclick=()=>{
      if(currentUser?.id!==userId){closeNotices();return;}
      try {const latest=JSON.parse(localStorage.getItem(key)||"[]");localStorage.setItem(key,JSON.stringify([...new Set([...(Array.isArray(latest)?latest:[]),...seen,...notices.map(n=>n.key)])]));}
      catch{countLabel.textContent="Could not save read status. Try again.";return;}
      setNexusNoticeCount(0);countLabel.textContent="You're all caught up";mark.disabled=true;
      box.querySelectorAll(".notification-new").forEach(dot=>dot.remove());
      box.querySelectorAll(".notification-card.is-unread").forEach(card=>card.classList.remove("is-unread"));
    };
    const tabs=make("div","",box,"nexus-notice-filters");tabs.setAttribute("aria-label","Notification categories");
    const list=make("div","",box,"nexus-notice-list");
    const empty=make("p","No notifications in this category.",list,"nexus-notice-empty");empty.hidden=true;
    function filterNotices(value){
      tabs.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.filter===value)));
      let visible=0;list.querySelectorAll(".notification-card").forEach(c=>{c.hidden=value!=="all"&&c.dataset.category!==value;if(!c.hidden)visible++;});
      empty.hidden=visible>0;empty.textContent=value==="all"?"No notifications yet.":"No notifications in this category.";
    }
    for(const [value,label] of [["all","All"],["matches","Matches"],["followers","Followers"],["squad","Squad"],["announcements","News"],["account","Account"]]){
      const tab=make("button",label,tabs,"secondary");tab.type="button";tab.dataset.filter=value;tab.onclick=()=>filterNotices(value);
    }
    if(roomError)make("small","Room details unavailable. Please try again later.",list);
    notices.forEach(n => {
      const card = make("div", "", list, "notification-card"+(n.social?" social-notice-card":""));
      card.dataset.category=nexusNoticeCategory(n);
      card.classList.toggle("is-unread",!seen.includes(n.key));
      nexusNoticeIcon(card,n.room?"room":card.dataset.category);
      const body=make("div","",card,"nexus-notice-body");
      if(!seen.includes(n.key)){const dot=make("span","",card,"notification-new");dot.setAttribute("aria-label","Unread");}
      if(n.social){
        const content=body;
        const title=make("div","",content,"social-notice-title");make("b",n.support.title,title);
        make("p",n.support.body,content);if(n.support.when)make("small",nexusNoticeTime(n.support.when),content,"social-notice-time");
        const actions=make("div","",content,"social-notice-actions");
        if(n.social.kind==="follow"&&n.social.ref){
          const msg=make("p","",content,"social-feedback");
          socialButton(actions,"View profile",()=>{closeNotices();socialOpenProfile(n.social.ref);},"social-outline");
          const back=socialButton(actions,"Follow back",async()=>{if(back.disabled)return;back.disabled=true;try{await arenaCall("follow",{id:n.social.ref,on:true});if(back.isConnected){back.textContent="Following ✓";msg.textContent="Followed successfully.";}}catch(e){if(back.isConnected){back.disabled=false;msg.textContent=e.message||"Player is unavailable.";}}},"social-primary");
          // Do not display a misleading follow-back action for someone already followed.
          const noticeOwner=userId;
          arenaCall("social_profile",{id:n.social.ref}).then(p=>{if(back.isConnected&&currentUser?.id===noticeOwner&&p.is_following){back.disabled=true;back.textContent="Following ✓";}}).catch(()=>{if(back.isConnected)back.hidden=true;});
        }else if(n.social.kind!=="follow")socialButton(actions,"View squad",()=>{closeNotices();openProfile("Squad");},"social-outline");
        return;
      }

      if (n.support) {
        make("b", n.support.title, body);
        make("p", n.support.body, body);
        if(n.support.when) make("small",nexusNoticeTime(n.support.when),body);
        if(n.kind==="tournament")socialButton(body,"View tournaments",()=>{closeNotices();showPage("registration");},"social-outline");
        if(["registration","reminder","room","result"].includes(n.kind))socialButton(body,"My matches",()=>{closeNotices();openProfile("My Matches");},"social-outline");
        return;
      }
      const e = n.entry;
      const approved = e.status === "approved";
      make("b", nexusNoticeTitle(n), body);
      make("p", e.tournaments?.name || "Tournament", body);
      if (n.room) {
        make("small", nexusNoticeTime(n.room.published_at), body);
        roomDetails(body, n.room);
      } else {
        make("small",nexusNoticeTime(e.created_at),body);
        make("p", approved ? "Your entry is confirmed." : "Your entry was not approved. Contact support if needed.", body);
        const group = approved && (links || []).find(l => l.tournament_id === e.tournament_id);
        if (group?.link?.startsWith("https://chat.whatsapp.com/")) {
          make("button", "Join WhatsApp Group", body).onclick = () => location.href = group.link;
        }
      }
    });
    filterNotices(retainedFilter);list.scrollTop=retainedScroll;
    const controls=make("details","",box,"nexus-notice-settings");controls.open=retainedSettings;
    make("summary","Notification settings",controls);
    renderNoticeSound(controls);renderPhoneAlertControls(controls);
    if(!existingPanel)close.focus({preventScroll:true});
  } catch (error) {
    console.warn("Notification bell refresh failed:",error);
    if (open) alert("Could not load notifications. Try again.");
  } finally { notificationBusy=false;if(notificationPendingOpen){notificationPendingOpen=false;if(currentUser?.id===userId)setTimeout(()=>{if(currentUser?.id===userId)checkNotifications(true);},0);} }
}

bell.onclick = headerBell.onclick = () => {
  const notificationOverlay = document.querySelector("#consent.notification-overlay");
  if (notificationOverlay) { notificationOverlay.closeNexusNotifications?.(); return; }
  closeMenu();
  checkNotifications(true);
};
db.auth.onAuthStateChange((event, session) => {
  if (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) setTimeout(() => checkNotifications(false), 1500);
});
setInterval(() => { if (currentUser) checkNotifications(false); }, 15000);
window.addEventListener("focus", () => { checkNotifications(false); });

// Phone notifications (Web Push)
document.head.insertAdjacentHTML("beforeend", '<link rel="manifest" href="/manifest.json">');

let playerPushTask = null;
async function syncPlayerPush(requestPermission) {
  if (!currentUser) throw new Error("Sign in first.");
  const userId=currentUser.id;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    throw new Error("This browser does not support push. Try Chrome on Android or Add to Home Screen on iPhone.");
  if (!requestPermission && localStorage.getItem("nexus-push-off:"+currentUser.id)==="1") return false;
  if (!settings.vapid_public) throw new Error("Phone notifications are not configured.");
  if (requestPermission && await Notification.requestPermission() !== "granted")
    throw new Error("Allow notifications in your browser and phone settings.");
  if (Notification.permission !== "granted") return false;
  if (playerPushTask) {
    const pending=playerPushTask;
    if(pending.userId===userId)return pending.promise;
    // A second account may sign in while the previous account is still registering.
    // Wait for that task, then register the same device endpoint for the new account too.
    await pending.promise.catch(()=>{});
    if(currentUser?.id!==userId)throw new Error("Account changed. Please try again.");
    return syncPlayerPush(requestPermission);
  }
  const task=(async()=>{
    await navigator.serviceWorker.register("/sw.js");
    const worker = await navigator.serviceWorker.ready;
    const encoded=settings.vapid_public.replace(/-/g,"+").replace(/_/g,"/");
    const raw=atob(encoded.padEnd(Math.ceil(encoded.length/4)*4,"="));
    const expected=Uint8Array.from(raw,c=>c.charCodeAt(0));
    let subscription=await worker.pushManager.getSubscription();
    if(subscription){
      const key=subscription.options?.applicationServerKey;
      const bytes=key&&new Uint8Array(key);
      const same=bytes&&bytes.length===expected.length&&bytes.every((b,i)=>b===expected[i]);
      // A browser push endpoint belongs to the device, not just the currently logged-in account.
      // Keep a valid endpoint when another Nexus account signs in and add a second account mapping.
      const expiredKey="nexus-push-expired:"+subscription.endpoint;
      const expired=localStorage.getItem(expiredKey)==="1";
      if(!same||expired){
        const endpoint=subscription.endpoint;
        if(!await subscription.unsubscribe())throw new Error("Could not renew device subscription. Try again.");
        const {error:removeError}=await db.from("push_subscriptions").delete().eq("endpoint",endpoint).eq("user_id",userId);
        if(removeError)throw removeError;
        localStorage.removeItem(expiredKey);
        subscription=null;
      }
    }
    if(!subscription) subscription=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:expected});
    if(currentUser?.id!==userId) throw new Error("Account changed. Please try again.");
    let accountLabelSource=currentUser.user_metadata?.username||currentUser.user_metadata?.display_name||currentUser.user_metadata?.full_name||(currentUser.email||"").split("@")[0]||"Nexus Player";
    let accountLabel=String(accountLabelSource).replace(/^@/,"").trim().slice(0,40)||"Nexus Player";
    try{
      if(typeof arenaCall==="function"){
        const profile=await arenaCall("profile");
        if(currentUser?.id!==userId)throw new Error("Account changed. Please try again.");
        accountLabel=String(profile?.username||profile?.alias||accountLabel).replace(/^@/,"").trim().slice(0,40)||"Nexus Player";
      }
    }catch(error){
      if(currentUser?.id!==userId)throw error;
      console.warn("Could not refresh notification account label:",error.message);
    }
    if(currentUser?.id!==userId)throw new Error("Account changed. Please try again.");
    const {error}=await db.from("push_subscriptions").upsert(
      {endpoint:subscription.endpoint,user_id:userId,subscription:subscription.toJSON(),account_label:accountLabel},
      {onConflict:"endpoint,user_id"}
    );
    if(error)throw error;
    if(currentUser?.id===userId){
      const button=document.getElementById("playerPushButton");
      if(button)button.textContent="Phone notifications enabled ✓";
    }
    localStorage.removeItem("nexus-push-off:"+userId);
    return true;
  })();
  playerPushTask={userId,promise:task};
  try{return await task;}finally{if(playerPushTask?.promise===task)playerPushTask=null;}
}
async function enablePush() {
  try { if(await syncPlayerPush(true)){alert("Phone alerts enabled for this account. Other accounts on this phone keep their own alerts. Use Send test alert to confirm delivery.");return true;} }
  catch(error){alert(error.message||"Could not enable notifications. Try again.");}
  return false;
}
async function disablePlayerPush(remember=true){
  const owner=currentUser?.id;
  if(!owner)return;
  if(remember)localStorage.setItem("nexus-push-off:"+owner,"1");
  if(playerPushTask?.userId===owner)await playerPushTask.promise.catch(()=>{});
  // The in-flight registration may have cleared the opt-out flag just before finishing.
  if(remember)localStorage.setItem("nexus-push-off:"+owner,"1");
  if(!("serviceWorker" in navigator))return;
  const worker=await navigator.serviceWorker.getRegistration();
  const subscription=await worker?.pushManager?.getSubscription();
  if(!subscription)return;
  const {error}=await db.from("push_subscriptions").delete().eq("endpoint",subscription.endpoint).eq("user_id",owner);
  if(error)throw error;
  // Do not unsubscribe the device endpoint: another account on this phone may still use it.
}
function renderPhoneAlertControls(parent){
  const card=make("section","",parent,"nexus-phone-controls");
  make("strong","Mobile notifications",card);
  make("small","Alerts are saved separately for each Nexus account on this phone. Logging out does not remove another account's alerts.",card,"nexus-phone-note");
  const status=make("p","",card);status.setAttribute("role","status");
  const supported="Notification" in window&&"serviceWorker" in navigator&&"PushManager" in window;
  if(!supported){status.textContent="Open Nexus in Chrome on Android to enable background alerts. Website alerts still work.";return;}
  if(!settings.vapid_public){status.textContent="Phone push is not configured. Website alerts still work.";return;}
  const actions=make("div","",card,"nexus-phone-actions");
  const enable=make("button","Enable / repair",actions,"secondary");enable.id="playerPushButton";
  const test=make("button","Send test alert",actions,"secondary");
  const disable=make("button","Turn off",actions,"secondary");
  const update=()=>{status.textContent=Notification.permission==="denied"?"Blocked — allow notifications in browser and Android settings.":localStorage.getItem("nexus-push-off:"+currentUser?.id)==="1"?"Off for this account on this device. Other accounts are unaffected.":Notification.permission==="granted"?"Permission allowed — this account has separate phone alerts. Send a test to check delivery.":"Enable alerts for this account. Each Nexus account keeps its own phone alerts.";};
  update();
  enable.onclick=async()=>{enable.disabled=true;try{await enablePush();update();}finally{enable.disabled=false;}};
  disable.onclick=async()=>{try{await disablePlayerPush();update();}catch(e){status.textContent=e.message;}};
  test.onclick=async()=>{test.disabled=true;try{
    if(!await syncPlayerPush(false))throw Error("Enable phone notifications first.");
    const worker=await navigator.serviceWorker.ready, sub=await worker.pushManager.getSubscription();
    const {data}=await db.auth.getSession();
    const response=await fetch("/api/player-push-test",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+data.session.access_token},body:JSON.stringify({endpoint:sub.endpoint})});
    const result=await response.json();
    if(!response.ok){
      if(response.status===409)localStorage.setItem("nexus-push-expired:"+sub.endpoint,"1");
      throw Error(result.error||"Test could not be sent.");
    }
    status.textContent="Test accepted by push service. Check your Android notification panel.";
  }catch(e){status.textContent=e.message||"Test failed.";}finally{test.disabled=false;}};
}

function maybeShowNotificationPrompt() {
  if (!currentUser || localStorage.getItem("nexus-push-off:"+currentUser.id)==="1" || !settings.vapid_public ||
      !("Notification" in window) || !("serviceWorker" in navigator) ||
      !("PushManager" in window) || Notification.permission !== "default") return;
  const dismissedKey = "nexus-push-prompt-dismissed:" + currentUser.id;
  if (localStorage.getItem(dismissedKey) === "1") return;
  if (document.getElementById("consent")) {
    setTimeout(maybeShowNotificationPrompt, 1200);
    return;
  }
  if (document.getElementById("nexusPushPrompt")) return;

  const overlay = make("div", "", document.body, "push-prompt-overlay");
  overlay.id = "nexusPushPrompt";
  const box = make("div", "", overlay, "glass push-prompt-card");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", "pushPromptTitle");
  make("div", "🔔", box, "push-prompt-icon");
  const heading = make("h2", "Never miss a tournament update", box);
  heading.id = "pushPromptTitle";
  make("p", "Allow notifications for followers, squad activity, approvals and rejections, match reminders, results, new tournaments and announcements from Nexus Esports.", box);
  const allow = make("button", "Allow Notifications", box, "primary");
  allow.onclick = async () => {
    allow.disabled = true;
    allow.textContent = "Enabling…";
    try {
      if (await enablePush()) {
        localStorage.setItem(dismissedKey, "1");
        overlay.remove();
      } else {
        allow.disabled=false;
        allow.textContent="Try Again";
      }
    } catch (error) {
      allow.disabled = false;
      allow.textContent = "Try Again";
      make("p", error.message || "Could not enable notifications. Please try again.", box, "push-prompt-error");
    }
  };
  const later = make("button", "Not Now", box, "secondary");
  later.onclick = () => {
    localStorage.setItem(dismissedKey, "1");
    overlay.remove();
  };
}






/* Refined player authentication */
function authMessage(message,isError=false){const el=document.getElementById("authMessage");el.textContent=message;el.className=isError?"error-message":"success-message";}
function getLogin(){const email=document.getElementById("email").value.trim();const password=document.getElementById("password").value;if(!email||!password){authMessage("Enter your email address and password.",true);return null;}return{email,password};}

async function login(){const details=getLogin();if(!details)return;nexusResetSaveChoice();const b=document.getElementById("loginButton");b.disabled=true;b.textContent="Signing in…";const{data,error}=await db.auth.signInWithPassword(details);b.disabled=false;b.textContent="Sign In";if(error)return authMessage(error.message,true);currentUser=data.user;openDashboard();}
function signup(){signupMode=!signupMode;document.getElementById("emailAuthFields").classList.toggle("hidden",signupMode);document.getElementById("emailSignupFields").classList.toggle("hidden",!signupMode);document.getElementById("authTitle").textContent=signupMode?"Create your account":"Welcome Back";document.getElementById("authIntro").textContent=signupMode?"Create your Nexus account using your email address.":"Sign in to your Nexus player account.";document.getElementById("authSwitchText").textContent=signupMode?"Already have an account?":"New to Nexus?";document.getElementById("authSwitch").textContent=signupMode?"Back to sign in":"Create an account";document.getElementById("authMessage").textContent="";}
async function googleLogin(){nexusResetSaveChoice();const{error}=await db.auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin}});if(error)authMessage(error.message,true);}
async function resetPassword(){const email=document.getElementById("email").value.trim();if(!email)return authMessage("Enter your email address first.",true);const{error}=await db.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin});authMessage(error?"Could not send reset link: "+error.message:"Password reset link sent. Check your email inbox.",!!error);}
async function saveNewPassword(){const password=document.getElementById("newPassword").value;if(password.length<8)return authMessage("Use a password with at least 8 characters.",true);const{error}=await db.auth.updateUser({password});if(error)return authMessage(error.message,true);nexusPasswordRecovery=false;document.getElementById("resetPasswordWrap").classList.add("hidden");document.getElementById("emailAuthFields").classList.remove("hidden");authMessage("Password updated successfully. You can now sign in.");}
db.auth.onAuthStateChange(event=>{if(event==="PASSWORD_RECOVERY"){nexusPasswordRecovery=true;window.nexusPublicView?.showAuth();document.getElementById("emailAuthFields").classList.add("hidden");document.getElementById("emailSignupFields").classList.add("hidden");document.getElementById("authTitle").textContent="Reset your password";document.getElementById("authIntro").textContent="Choose a new password for your account.";document.getElementById("resetPasswordWrap").classList.remove("hidden");}});

async function emailSignup(){nexusResetSaveChoice();const email=document.getElementById("signupEmail").value.trim();const password=document.getElementById("signupPassword").value;const confirm=document.getElementById("signupPasswordConfirm").value;if(!email||!password||!confirm)return authMessage("Fill in all email signup fields.",true);if(password.length<8)return authMessage("Password must be at least 8 characters.",true);if(password!==confirm)return authMessage("Passwords do not match.",true);const b=document.getElementById("emailSignupButton");b.disabled=true;b.textContent="Creating account…";const{data,error}=await db.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}});b.disabled=false;b.textContent="Create account with email";if(error)return authMessage(error.message,true);if(data.session){currentUser=data.user;openDashboard();}else{authMessage("Account created. Check your email and click the confirmation link before signing in.");document.getElementById("emailSignupFields").classList.add("hidden");document.getElementById("emailAuthFields").classList.remove("hidden");document.getElementById("authTitle").textContent="Check your email";document.getElementById("authIntro").textContent="Confirm your email address, then sign in.";}}


async function loadSupportTickets() {
  const list = document.getElementById("mySupportTickets");
  if (!list || !currentUser) return;
  const stats = document.getElementById("supportTicketStats");
  list.replaceChildren();
  make("p", "Loading your support activity…", list, "empty");
  if (stats) stats.innerHTML = "<article><small>Total tickets</small><strong>—</strong></article><article><small>Awaiting reply</small><strong>—</strong></article><article><small>Resolved</small><strong>—</strong></article>";
  const { data, error } = await db.from("support_tickets")
    .select("id,category,subject,message,status,admin_reply,replied_at,created_at,attachment_path")
    .eq("user_id", currentUser.id).order("created_at", { ascending: false }).limit(30);
  list.replaceChildren();
  if (error) {
    make("p", "Tickets could not be loaded. Please refresh and try again.", list, "empty");
    return;
  }
  const tickets = data || [];
  const isResolved = ticket => ["resolved", "closed", "completed"].includes(String(ticket.status || "").toLowerCase());
  const awaiting = tickets.filter(ticket => !ticket.admin_reply && !isResolved(ticket)).length;
  const resolved = tickets.filter(isResolved).length;
  if (stats) {
    stats.replaceChildren();
    [["Total tickets", tickets.length], ["Awaiting reply", awaiting], ["Resolved", resolved]].forEach(([label, value]) => {
      const item = document.createElement("article");
      const small = document.createElement("small"); small.textContent = label;
      const strong = document.createElement("strong"); strong.textContent = value;
      item.append(small, strong); stats.append(item);
    });
  }
  if (!tickets.length) {
    const empty = make("div", "", list, "tickets-empty glass");
    make("span", "✦", empty, "tickets-empty-icon");
    make("strong", "No support tickets yet", empty);
    make("p", "When you contact our support team, your requests and replies will appear here.", empty);
    return;
  }
  for (const ticket of tickets) {
    const statusValue = String(ticket.status || "pending").toLowerCase();
    const statusClass = ["pending", "in_progress", "resolved", "closed", "rejected"].includes(statusValue) ? statusValue : "pending";
    const card = make("article", "", list, "support-ticket-card");
    const top = make("div", "", card, "support-ticket-card-top");
    const identity = make("div", "", top, "support-ticket-identity");
    make("small", "SUPPORT REQUEST", identity, "ticket-kicker");
    make("strong", ticket.subject || "Support request", identity);
    const badge = make("span", statusValue.replace(/_/g, " "), top, "support-status " + statusClass);
    const meta = make("div", "", card, "support-ticket-card-meta");
    const shortId = String(ticket.id || "").replace(/-/g, "").slice(0, 8).toUpperCase();
    make("span", "ID  #" + (shortId || "NEXUS"), meta);
    make("span", ticket.category || "General", meta);
    make("span", new Date(ticket.created_at).toLocaleDateString(undefined, {day:"numeric",month:"short",year:"numeric"}), meta);
    const summary = make("p", ticket.message || "", card, "support-ticket-summary");
    const footer = make("div", "", card, "support-ticket-card-footer");
    const update = ticket.admin_reply ? "Admin has replied" : isResolved(ticket) ? "Request closed" : "Waiting for admin response";
    make("span", "●  " + update, footer, ticket.admin_reply || isResolved(ticket) ? "ticket-update-replied" : "ticket-update-waiting");
    const details = document.createElement("details");
    details.className = "ticket-details";
    const summaryToggle = document.createElement("summary");
    summaryToggle.textContent = "View conversation";
    details.append(summaryToggle);
    const body = document.createElement("div");
    body.className = "ticket-conversation";
    const messageLabel = document.createElement("strong"); messageLabel.textContent = "Your message";
    const messageText = document.createElement("p"); messageText.textContent = ticket.message || "No message provided.";
    body.append(messageLabel, messageText);
    if (ticket.attachment_path) {
      const { data: fileLink } = await db.storage.from("support-attachments").createSignedUrl(ticket.attachment_path, 600);
      if (fileLink?.signedUrl) {
        const link = document.createElement("a"); link.href = fileLink.signedUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "View attached screenshot";
        body.append(link);
      }
    }
    if (ticket.admin_reply) {
      const reply = document.createElement("div"); reply.className = "ticket-admin-reply";
      const replyTitle = document.createElement("strong"); replyTitle.textContent = "Nexus Support";
      const replyText = document.createElement("p"); replyText.textContent = ticket.admin_reply;
      reply.append(replyTitle, replyText);
      if (ticket.replied_at) {
        const replyDate = document.createElement("small"); replyDate.textContent = "Replied " + new Date(ticket.replied_at).toLocaleString(); reply.append(replyDate);
      }
      body.append(reply);
    } else {
      const waiting = document.createElement("p"); waiting.className = "ticket-waiting-note"; waiting.textContent = "Our admin team has not replied yet. You can check back later.";
      body.append(waiting);
    }
    details.append(body);
    card.append(details);
  }
}

async function submitSupportTicket() {
  if (!currentUser) return alert("Please sign in again.");
  const button = document.getElementById("supportSubmit");
  const category = document.getElementById("supportCategory").value;
  const subject = document.getElementById("supportSubject").value.trim();
  const message = document.getElementById("supportMessage").value.trim();
  const feedback = document.getElementById("supportFeedback");
  if (subject.length < 3) { feedback.textContent = "Subject must be at least 3 characters."; return; }
  if (message.length < 10) { feedback.textContent = "Please describe your issue in at least 10 characters."; return; }
  button.disabled = true; feedback.textContent = "Sending your ticket…";
  try {
    const { error } = await db.from("support_tickets").insert({
      user_id: currentUser.id, category, subject, message
    });
    if (error) throw error;
    document.getElementById("supportSubject").value = "";
    document.getElementById("supportMessage").value = "";
    feedback.textContent = "Your ticket has been sent. You can track the reply below.";
    await loadSupportTickets();
  } catch (error) { feedback.textContent = error.message || "Ticket could not be sent. Please try again."; }
  finally { button.disabled = false; }
}





function openNexusHelpPage(page) {
 if(page==="profile") return openProfile();
 if(page==="ai"||page==="nexusAiPage") return openNexusAI();
 if(page==="notifications") {showPage("home");return checkNotifications(true);}
 if(page==="leaderboard"){showPage(page);if(typeof loadSeasonLeaderboard==="function")return loadSeasonLeaderboard();return;}
 if(["home","registration","support","matchCalendar","mySquad","arenaPlayer","arenaDirectory","rules","community","privacy","winners","upcoming","live","ended"].includes(page))showPage(page);
}
function updateNexusAiMode(){
 const human=nexusAdminChatMode;
 const set=(id,hide)=>{const e=document.getElementById(id);if(e)e.hidden=hide};
 set("nexusAiSuggestions",human);set("nexusAiAdmin",human);set("nexusAiBack",!human);set("nexusAiResume",human||!nexusSupportTicketId);
 const mode=document.getElementById("nexusAiMode");if(mode)mode.textContent=human?"Admin chat":"✦ AI assistant";
 const input=document.getElementById("nexusAiInput");if(input)input.placeholder=human?"Message Nexus Admin…":"Ask Nexus AI…";
 const attachment=document.querySelector(".ai-attach-button");if(attachment)attachment.hidden=human;
}
function resetNexusAi(owner){
 nexusAiOwner=owner;nexusAiGeneration++;nexusAiBusy=false;nexusAiHistory.length=0;nexusAiSelectedImage=null;nexusAiLastAttachmentPath=null;nexusSupportTicketId=null;nexusAdminChatMode=false;
 if(nexusSupportPoll)clearInterval(nexusSupportPoll);nexusSupportPoll=null;
 const box=document.getElementById("nexusAiMessages");if(box){box.replaceChildren();appendNexusAiMessage("assistant",NEXUS_AI_GREETING);}
 for(const id of ["nexusAiInput","nexusAiImage"]){const e=document.getElementById(id);if(e)e.value="";}
 const preview=document.getElementById("nexusAiAttachmentPreview");if(preview){preview.replaceChildren();preview.classList.add("hidden");}
 const button=document.getElementById("nexusAiSend");if(button)button.disabled=false;
 updateNexusAiMode();
}
function openNexusAI(){showPage("nexusAiPage");updateNexusAiMode();loadNexusSupportChat().catch(()=>{});}
function backToNexusAI(){
 if(nexusAiBusy)return;
 nexusAdminChatMode=false;if(nexusSupportPoll)clearInterval(nexusSupportPoll);nexusSupportPoll=null;
 const box=document.getElementById("nexusAiMessages");box.replaceChildren();
 appendNexusAiMessage("assistant",NEXUS_AI_GREETING);
 for(const m of nexusAiHistory)appendNexusAiMessage(m.role,m.content);
 updateNexusAiMode();
}
async function resumeNexusAdmin(){
 if(nexusAiBusy||!nexusSupportTicketId)return;
 nexusAiSelectedImage=null;const image=document.getElementById("nexusAiImage");if(image)image.value="";
 const preview=document.getElementById("nexusAiAttachmentPreview");if(preview){preview.replaceChildren();preview.classList.add("hidden");}
 nexusAdminChatMode=true;updateNexusAiMode();
 try{await loadNexusSupportChat();}catch{appendNexusAiMessage("assistant","Could not load admin chat. Try again.");}
}
function previewNexusAiImage(event){
 const file=event.target.files?.[0],preview=document.getElementById("nexusAiAttachmentPreview");if(!file)return;
 if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024){event.target.value="";appendNexusAiMessage("assistant","Please choose a JPG, PNG or WEBP image under 5 MB.");return;}
 nexusAiSelectedImage=file;preview.replaceChildren();const img=document.createElement("img");img.src=URL.createObjectURL(file);img.alt="Selected screenshot";
 const name=document.createElement("span");name.textContent=file.name;const remove=document.createElement("button");remove.type="button";remove.textContent="Remove";
 remove.onclick=()=>{nexusAiSelectedImage=null;document.getElementById("nexusAiImage").value="";preview.classList.add("hidden");preview.replaceChildren();};
 preview.append(img,name,remove);preview.classList.remove("hidden");
}
async function uploadNexusAiImage(){
 if(!nexusAiSelectedImage)return{path:nexusAiLastAttachmentPath,signedUrl:null};
 if(!currentUser)throw new Error("Please sign in again before sending an image.");
 const generation=nexusAiGeneration;
 const file=nexusAiSelectedImage,ext=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg",path=currentUser.id+"/"+crypto.randomUUID()+"."+ext;
 const{error}=await db.storage.from("support-attachments").upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;
 const{data,error:linkError}=await db.storage.from("support-attachments").createSignedUrl(path,600);if(linkError)throw linkError;if(generation!==nexusAiGeneration)throw new Error("Session changed.");
 nexusAiLastAttachmentPath=path;nexusAiSelectedImage=null;document.getElementById("nexusAiImage").value="";
 document.getElementById("nexusAiAttachmentPreview").classList.add("hidden");document.getElementById("nexusAiAttachmentPreview").replaceChildren();
 return{path,signedUrl:data.signedUrl};
}
function appendNexusAiMessage(role,content){
 const box=document.getElementById("nexusAiMessages");if(!box)return;const bubble=document.createElement("div");bubble.className="ai-bubble "+role;
 if(role==="user")bubble.textContent=content;else{
  const pattern=/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;let cursor=0,match;
  while((match=pattern.exec(content))!==null){if(match.index>cursor)bubble.appendChild(document.createTextNode(content.slice(cursor,match.index)));
   try{const url=new URL(match[2]);if(url.origin==="https://www.masoomakhan.site"&&url.pathname==="/"&&(Object.values(globalThis.NexusHelp?.routes||{}).includes(url.href)|| (url.searchParams.has("join")&&allTournaments.some(t=>t.id===url.searchParams.get("join"))))){const a=document.createElement("a");a.href=url.href;a.textContent=match[1];a.className="ai-answer-link";a.onclick=event=>{if(event.ctrlKey||event.metaKey||event.shiftKey)return;event.preventDefault();if(url.searchParams.has("join")){const id=url.searchParams.get("join");if(allTournaments.some(t=>t.id===id&&t.status==="upcoming"))startRegistration(id);else showPage("registration");}else openNexusHelpPage(url.searchParams.get("page"));};bubble.appendChild(a);}else bubble.appendChild(document.createTextNode(match[1]));}
   catch{bubble.appendChild(document.createTextNode(match[1]));}cursor=pattern.lastIndex;}
  if(cursor<content.length)bubble.appendChild(document.createTextNode(content.slice(cursor)));bubble.style.whiteSpace="pre-wrap";
 }
 box.appendChild(bubble);box.scrollTop=box.scrollHeight;
}

function addNexusAdminChoices(q){const box=document.getElementById("nexusAiMessages"),w=document.createElement("div");w.className="ai-bubble assistant";const p=document.createElement("p");p.textContent="Aap kis tarah help lena chahte hain?";const ai=document.createElement("button");ai.type="button";ai.textContent="AI se masla hal karo";ai.onclick=()=>{w.remove();askNexusAIWithoutHandoff(q)};const ad=document.createElement("button");ad.type="button";ad.textContent="Admin se baat karo";ad.onclick=()=>{w.remove();requestNexusAdmin(q)};w.append(p,ai,ad);box.appendChild(w);box.scrollTop=box.scrollHeight}
async function askNexusAIWithoutHandoff(q){document.getElementById("nexusAiInput").value=q||"";await sendNexusAiQuestion(null,true)}
async function renderNexusSupportMessages(){if(!nexusSupportTicketId||!nexusAdminChatMode)return;const ticket=nexusSupportTicketId,generation=nexusAiGeneration;const {data,error}=await db.rpc("cms_support_ticket_messages",{p_ticket:ticket});if(error)throw error;if(generation!==nexusAiGeneration||!nexusAdminChatMode||ticket!==nexusSupportTicketId)return;const box=document.getElementById("nexusAiMessages");box.replaceChildren();(data||[]).forEach(m=>{const b=document.createElement("div");b.className="ai-bubble "+(m.sender_role==="admin"?"assistant":"user");const l=document.createElement("strong");l.textContent=m.sender_role==="admin"?"Nexus Admin":"You";b.append(l,document.createElement("br"),document.createTextNode(m.message||""));box.appendChild(b)});box.scrollTop=box.scrollHeight}
async function loadNexusSupportChat(){if(!currentUser)return;const generation=nexusAiGeneration;const {data,error}=await db.from("support_tickets").select("id").eq("user_id",currentUser.id).in("status",["open","in_progress"]).order("created_at",{ascending:false}).limit(1);if(error)throw error;if(generation!==nexusAiGeneration)return;if(data?.length)nexusSupportTicketId=data[0].id;else {nexusSupportTicketId=null;if(nexusAdminChatMode)backToNexusAI();}updateNexusAiMode();if(nexusSupportPoll){clearInterval(nexusSupportPoll);nexusSupportPoll=null}if(nexusAdminChatMode&&nexusSupportTicketId){await renderNexusSupportMessages();nexusSupportPoll=setInterval(()=>{if(nexusAdminChatMode&&!document.getElementById("nexusAiPage")?.classList.contains("hidden"))renderNexusSupportMessages().catch(console.warn)},6000)}}
async function requestNexusAdmin(contextText=""){if(nexusAiBusy)return;if(!currentUser)return appendNexusAiMessage("assistant","Please sign in first.");const generation=nexusAiGeneration,owner=currentUser.id;nexusAiBusy=true;const button=document.getElementById("nexusAiAdmin");if(button){button.disabled=true;button.textContent="Sending request…"}try{let attachmentPath=nexusAiLastAttachmentPath;if(nexusAiSelectedImage)attachmentPath=(await uploadNexusAiImage()).path;if(generation!==nexusAiGeneration)return;const transcript=nexusAiHistory.slice(-8).map(m=>(m.role==="user"?"Player: ":"Nexus AI: ")+m.content).join("\n");const message=[contextText,transcript].filter(Boolean).join("\n\n").slice(0,1900)||"Player requested admin support.";const {data:existing,error:findError}=await db.from("support_tickets").select("id").eq("user_id",owner).in("status",["open","in_progress"]).order("created_at",{ascending:false}).limit(1);if(findError)throw findError;if(generation!==nexusAiGeneration)return;let id=existing?.[0]?.id;if(!id){const {data,error}=await db.from("support_tickets").insert({user_id:owner,category:"Other",subject:"AI Support — Admin requested",message,attachment_path:attachmentPath||null}).select("id").single();if(error)throw error;id=data.id}if(generation!==nexusAiGeneration)return;const {error:msgError}=await db.rpc("cms_send_support_message",{p_ticket:id,p_message:contextText||"Player requested to speak with an admin."});if(msgError)throw msgError;if(generation!==nexusAiGeneration)return;nexusSupportTicketId=id;nexusAdminChatMode=true;updateNexusAiMode();nexusAiLastAttachmentPath=null;const {data:session}=await db.auth.getSession();if(generation!==nexusAiGeneration)return;const response=await fetch("/api/notify-admin",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.session.access_token},body:JSON.stringify({kind:"support",id})});const result=await response.json();if(generation!==nexusAiGeneration)return;await renderNexusSupportMessages();if(generation!==nexusAiGeneration)return;appendNexusAiMessage("assistant",response.ok?(result.sent>0?"Admin ko phone notification bhej di gayi hai. Isi chat mein reply karein.":"Request save ho gayi. Admin push ke liye admin device par Push enable hona zaroori hai."):"Request save ho gayi, lekin push notification nahi bheji ja saki.");if(nexusSupportPoll)clearInterval(nexusSupportPoll);nexusSupportPoll=setInterval(()=>{if(!document.getElementById("nexusAiPage")?.classList.contains("hidden"))renderNexusSupportMessages().catch(console.warn)},6000)}catch(e){if(generation===nexusAiGeneration)appendNexusAiMessage("assistant","Admin request send nahi ho saki: "+(e.message||"Please try again."))}finally{if(generation===nexusAiGeneration)nexusAiBusy=false;if(button){button.disabled=false;button.textContent="Talk to Admin ↗"}}}
// A private, deterministic player brief. Only current-account RLS reads; never
// forward the brief, identifiers, invite codes, payment proof or room password to AI.
async function nexusPersonalBrief(owner){
  const outcomes=await Promise.allSettled([
    arenaCall("profile"),
    squadCall("read"),
    db.from("registrations").select("status,tournaments(name,match_date,deleted)").eq("user_id",owner).order("created_at",{ascending:false}).limit(100)
  ]);
  if(currentUser?.id!==owner)throw Error("Session changed.");
  const profile=outcomes[0].status==="fulfilled"?outcomes[0].value:null;
  const squad=outcomes[1].status==="fulfilled"?outcomes[1].value:null;
  const entries=outcomes[2].status==="fulfilled"&&!outcomes[2].value.error?outcomes[2].value.data:null;
  const lines=["Your live Nexus player brief"];
  if(profile){
    lines.push("Player ID: "+(profile.player_code||"Unavailable"),"Level "+arenaLevel(profile.stats).level+" • "+(profile.stats?.xp||0)+" XP",
      (profile.followers??"—")+" followers • "+(profile.following??"—")+" following • "+(profile.stats?.wins??"—")+" wins");
  }else lines.push("Profile unavailable — refresh and try again.");
  if(outcomes[1].status!=="fulfilled")lines.push("Squad information could not be checked.");
  else if(squad)lines.push("Squad: "+String(squad.name||"Nexus squad").slice(0,60)+" • "+(Array.isArray(squad.members)?squad.members.length:"—")+"/5 members");
  else lines.push("You have not joined a squad.");
  if(Array.isArray(entries)){
    const upcoming=entries.filter(e=>activeTournament(e.tournaments)&&Date.parse(e.tournaments.match_date)>Date.now()).sort((a,b)=>Date.parse(a.tournaments.match_date)-Date.parse(b.tournaments.match_date));
    lines.push(upcoming.length?"Upcoming registered matches:":"No upcoming registrations found.");
    for(const e of upcoming.slice(0,3)){
      const time=new Date(e.tournaments.match_date).toLocaleString("en-PK",{timeZone:"Asia/Karachi",dateStyle:"medium",timeStyle:"short"});
      lines.push(String(e.tournaments.name||"Tournament").slice(0,80)+" — "+time+" PKT — "+e.status);
    }
    if(upcoming.some(e=>e.status==="pending"))lines.push("Reminder: pending registrations still require admin approval.");
    if(upcoming.some(e=>e.status==="approved"))lines.push("Reminder: check in before the match and check My Matches for any released room information.");
  }else lines.push("Registration information unavailable. Check My Matches.");
  lines.push("[My profile](https://www.masoomakhan.site/?page=profile)","[My squad](https://www.masoomakhan.site/?page=mySquad)","[Notifications](https://www.masoomakhan.site/?page=notifications)");
  return lines.join("\n");
}
function nexusIsPersonalQuestion(question){
  return /^my player brief$/i.test(question)||(/\b(my|mera|meri|mere|mujhe)\b/i.test(question)&&/\b(followers?|following|squad|team|matches?|registration|approval|status|level|xp|wins|stats|player id)\b/i.test(question)&&! /\b(how|kaise|kese|kesy|kahan|change|delete|join|leave|create|invite)\b/i.test(question));
}
async function sendNexusAiQuestion(event,skipIntent=false){
 if(event)event.preventDefault();
 const input=document.getElementById("nexusAiInput");
 const button=document.getElementById("nexusAiSend");
 const box=document.getElementById("nexusAiMessages");
 if(!input||!box){console.error("Nexus AI chat elements missing");return}
 const question=input.value.trim();
 if(!currentUser||nexusAiBusy||(!question&&!nexusAiSelectedImage)||(button&&button.disabled))return;
 const generation=nexusAiGeneration;
 const hadImage=Boolean(nexusAiSelectedImage);
 if(nexusAdminChatMode&&!nexusSupportTicketId){backToNexusAI();return;}
 const intent=!nexusAdminChatMode&&!skipIntent&&/\b(admin|administrator|human|real person|support agent|owner)\b/i.test(question)&&/\b(talk|speak|contact|call|baat|bat|bula|milwa|admin se|admin say|admin ko)\b/i.test(question);
 const userText=question||"Please check this screenshot.";
 appendNexusAiMessage("user",userText);
 const personal=!nexusAdminChatMode&&!hadImage&&nexusIsPersonalQuestion(userText);
 if(!nexusAdminChatMode&&!personal)nexusAiHistory.push({role:"user",content:userText});
 input.value="";
 if(button)button.disabled=true;
 if(intent){addNexusAdminChoices(question);if(button)button.disabled=false;input.focus();return}
 nexusAiBusy=true;
 if(nexusAdminChatMode&&nexusSupportTicketId){
  try{const {error}=await db.rpc("cms_send_support_message",{p_ticket:nexusSupportTicketId,p_message:userText});if(error)throw error;await renderNexusSupportMessages()}
  catch(e){if(generation===nexusAiGeneration)appendNexusAiMessage("assistant","Message send nahi hua: "+(e?.message||"Unknown error"))}
  finally{if(generation===nexusAiGeneration){nexusAiBusy=false;if(button)button.disabled=false;input.focus()}}
  return;
 }
 const waiting=document.createElement("div");
 waiting.className="ai-bubble assistant ai-thinking";
 waiting.textContent="Nexus AI ko message bheja ja raha hai…";
 box.appendChild(waiting);box.scrollTop=box.scrollHeight;
 try{
  if(personal){
    const answer=await nexusPersonalBrief(currentUser.id);waiting.remove();
    if(generation===nexusAiGeneration)appendNexusAiMessage("assistant",answer);
    return;
  }
  const uploaded=nexusAiSelectedImage?await uploadNexusAiImage():{signedUrl:null};
  if(generation!==nexusAiGeneration)return;
  const {data,error}=await db.functions.invoke("nexus-ai-support",{body:{question:userText,history:nexusAiHistory.slice(-7,-1),image_url:uploaded.signedUrl}});
  waiting.remove();
  if(generation!==nexusAiGeneration)return;
  if(error)throw new Error(error.message||"AI server se response nahi mila.");
  if(!data||typeof data.answer!=="string"||!data.answer.trim())throw new Error(data?.error||"AI ka jawab khali aya. Dobara koshish karein.");
  appendNexusAiMessage("assistant",data.answer);
  nexusAiHistory.push({role:"assistant",content:data.answer});
  if(nexusAiHistory.length>24)nexusAiHistory.splice(0,nexusAiHistory.length-24);
 }catch(e){
  waiting.remove();
  if(generation!==nexusAiGeneration)return;
  console.warn("Nexus AI request unavailable");
  if(personal){appendNexusAiMessage("assistant","Could not read your current player data. Please refresh your profile and try again.");return;}
  const answer=globalThis.NexusHelp?.quickAnswer(userText,hadImage)||"Nexus AI abhi available nahi hai. Support Center use karein.";
  appendNexusAiMessage("assistant",answer);
  nexusAiHistory.push({role:"assistant",content:answer});
 }finally{if(generation===nexusAiGeneration){nexusAiBusy=false;if(button)button.disabled=false;input.focus()}}
}
function askNexusSuggestion(question){if(nexusAiBusy||nexusAdminChatMode)return;const input=document.getElementById("nexusAiInput");input.value=question;sendNexusAiQuestion();}
document.addEventListener("keydown",event=>{if(event.target?.id==="nexusAiInput"&&event.key==="Enter"&&!event.shiftKey){event.preventDefault();document.getElementById("nexusAiForm")?.requestSubmit();}});


// Live website updates: keep player pages in sync without manual refresh.
function startPlayerRealtime() {
  if (!currentUser) return;
  if (nexusPlayerRealtimeChannel) db.removeChannel(nexusPlayerRealtimeChannel);
  nexusPlayerRealtimeTimers.forEach(clearTimeout);
  nexusPlayerRealtimeTimers.clear();
  nexusPlayerRealtimeChannel = db.channel("nexus-player-live");
  nexusPlayerRealtimeTables.forEach(table => {
    nexusPlayerRealtimeChannel.on("postgres_changes",
      { event: "*", schema: "public", table },
      () => {
        clearTimeout(nexusPlayerRealtimeTimers.get(table));
        nexusPlayerRealtimeTimers.set(table, setTimeout(async () => {
          nexusPlayerRealtimeTimers.delete(table);
          const visiblePage = document.querySelector(".page:not(.hidden)")?.id;
          try {
            if (table === "tournaments" || table === "settings") {
              if (table === "settings") { await loadSettings(); await checkNotifications(false); if(visiblePage==="home")arenaLoadHome(); }
              if (table === "tournaments") {await loadTournaments(); if(visiblePage==="arenaTournament"&&!document.querySelector("#arenaTournament textarea:focus")&&!document.querySelector("#arenaTournament textarea")?.value)arenaRenderTournament();}
            }
            if (table === "winners") await loadWinners();
            if (table === "nexus_notices") {
              await checkNotifications(false);
            }
            if (table === "registrations" || table === "cms_match_rooms" || table === "tournaments") await loadPlayerDashboard();
            if (table === "cms_match_rooms") await checkNotifications(false);
            if (["tournaments","registrations","cms_match_rooms","group_links","cms_player_blocks"].includes(table)) {
              if (visiblePage === "profile" && document.querySelector(".page:not(.hidden)")?.id === "profile" && profileView !== "Settings") await openProfile(profileView);
              if (table === "registrations") {
                await loadTournaments();
                arenaLoadHome();
                if (typeof checkNotifications === "function") await checkNotifications(false);
              }
            }
            if (table === "support_tickets" || table === "support_ticket_messages") {
              await checkNotifications(false);
              if (visiblePage === "support" || visiblePage === "nexusAiPage") await loadSupportTickets();
              if (visiblePage === "nexusAiPage" && nexusAdminChatMode && nexusSupportTicketId) {
                await renderNexusSupportMessages();
              }
            }
          } catch (error) { console.warn("Live update refresh failed:", error); }
        }, 250));
      });
  });
  nexusPlayerRealtimeChannel.subscribe(status => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      console.warn("Nexus live updates connection:", status);
    }
  });
}

// Competition calendar, squad management, and optional in-site alert sound.
function matchCalendarDate(date,options={dateStyle:"medium",timeStyle:"short"}) {
  return new Intl.DateTimeFormat("en-PK",{timeZone:"Asia/Karachi",...options}).format(new Date(date));
}
function renderMatchCalendar(){
  const root=document.getElementById("matchCalendarList");
  if(!root)return;
  root.replaceChildren();
  const filter=document.getElementById("calendarFilter")?.value||"all";
  const events=allTournaments.filter(t=>timeStatus(t.match_date)!=="ended"&&(filter!=="joined"||joined.has(t.id)));
  if(!events.length){make("p","No upcoming or live matches.",root,"empty");return;}
  const groups=new Map();
  events.forEach(t=>{const day=matchCalendarDate(t.match_date,{weekday:"long",day:"numeric",month:"long",year:"numeric"});if(!groups.has(day))groups.set(day,[]);groups.get(day).push(t)});
  for(const [day,list] of groups){
    const g=make("section","",root,"calendar-day");make("h3",day,g);
    for(const t of list){
      const card=make("article","",g,"glass calendar-match");
      const time=make("div","",card,"calendar-time");make("strong",matchCalendarDate(t.match_date,{hour:"numeric",minute:"2-digit"}),time);make("small","PKT",time);
      const main=make("div","",card,"calendar-main");make("strong",t.name,main);make("small",t.mode+" · "+(t.phase||matchPhase(t.match_date)),main);
      if(joined.has(t.id))make("small","Registered",main,"calendar-joined");
      const actions=make("div","",card,"calendar-actions");
      if(timeStatus(t.match_date)==="upcoming"&&!joined.has(t.id))make("button","Join",actions,"primary").onclick=()=>startRegistration(t.id);
      else if(joined.has(t.id))make("button","Details",actions).onclick=()=>openProfile("My Matches");
      if(timeStatus(t.match_date)==="upcoming")make("button","Add to calendar",actions).onclick=()=>downloadMatchCalendar(t);
    }
  }
}
function downloadMatchCalendar(t){
  const esc=s=>String(s).replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,");
  const stamp=d=>new Date(d).toISOString().replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z");
  const contents=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Nexus Esports//Match Calendar//EN","BEGIN:VEVENT","UID:"+t.id+"@masoomakhan.site","DTSTAMP:"+stamp(Date.now()),"DTSTART:"+stamp(t.match_date),"DTEND:"+stamp(Date.parse(t.match_date)+3600000),"SUMMARY:"+esc(t.name),"DESCRIPTION:Free Fire "+esc(t.mode)+" tournament. See Nexus Esports for current details.","URL:https://www.masoomakhan.site/","BEGIN:VALARM","TRIGGER:-PT30M","ACTION:DISPLAY","DESCRIPTION:Tournament starts in 30 minutes","END:VALARM","END:VEVENT","END:VCALENDAR",""].join("\r\n");
  const href=URL.createObjectURL(new Blob([contents],{type:"text/calendar;charset=utf-8"}));
  const a=document.createElement("a");a.href=href;a.download="nexus-match.ics";a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
async function squadCall(action,extra={}){
  const {data,error}=await db.rpc("nexus_squad_action",{p_action:action,...extra});
  if(error)throw error;return data;
}
async function loadSquad(){
  const root=document.getElementById("squadContent");if(!currentUser||!root)return;
  const me=currentUser.id;root.textContent="Loading your squad…";
  try{const team=await squadCall("read");if(currentUser?.id!==me)return;renderSquad(team);}
  catch(e){root.textContent=e.message||"Could not load squad.";}
}
function renderSquad(team){
  const root=document.getElementById("squadContent");if(!root||!currentUser)return;root.replaceChildren();root.dataset.squadId=team?.id||"";
  const user=currentUser,meta=user.user_metadata||{};
  const card=make("section","",root,"glass squad-card");
  const status=make("p","",card,"squad-feedback");status.setAttribute("role","status");
  const formField=(parent,label,value="",max=40)=>{
    const lab=make("label",label,parent,"squad-label"),input=make("input","",lab);input.value=value;input.maxLength=max;return input;
  };
  let busy=false;
  const action=async (name,args={})=>{
    if(busy)return;busy=true;root.querySelectorAll("button").forEach(b=>b.disabled=true);
    try{const next=await squadCall(name,args);if(currentUser?.id===user.id){renderSquad(next);npSyncSquad(next);const msg=root.querySelector(".squad-feedback");if(msg)msg.textContent=name==="join"?"Squad joined successfully.":name==="create"?"Squad created.":"Squad updated.";}}
    catch(e){status.textContent=e.message||"Squad action failed.";root.querySelectorAll("button").forEach(b=>b.disabled=false);}
    finally{busy=false;}
  };
  if(!team){
    make("h3","Create your squad or join one",card);
    make("p","Invite teammates using a private code. Maximum five players, including a substitute.",card);
    const gn=formField(card,"Free Fire game name",meta.display_name||meta.full_name||"");
    const uid=formField(card,"Free Fire UID",meta.free_fire_uid||"",24);uid.inputMode="numeric";
    const name=formField(card,"Squad name");
    make("button","Create squad",card,"primary").onclick=()=>{if(name.value.trim().length<2||!gn.value.trim()||!/^\d{1,24}$/.test(uid.value.trim())){status.textContent="Enter squad name, game name and numeric Free Fire UID.";return;}action("create",{p_name:name.value.trim(),p_game_name:gn.value.trim(),p_game_uid:uid.value.trim()});};
    make("hr","",card);
    const code=formField(card,"Private invite code","",300);code.autocapitalize="none";code.spellcheck=false;
    make("button","Join squad",card,"primary").onclick=()=>{const invite=npInviteCode(code.value);if(!invite){status.textContent="Paste a valid squad invite code (UUID).";code.focus();return;}if(!gn.value.trim()||!/^\d{1,24}$/.test(uid.value.trim())){status.textContent="Enter your game name and numeric Free Fire UID first.";return;}action("join",{p_code:invite,p_game_name:gn.value.trim(),p_game_uid:uid.value.trim()});};
    return;
  }
  const cap=team.captain===user.id;
  make("h3",team.name,card);make("p",(cap?"Captain":"Member")+" · "+team.members.length+"/5 players",card);
  if(cap){
    make("small","Share this private code only with teammates.",card);
    const code=make("div",team.invite_code,card,"squad-code");
    make("button","Copy invite",card).onclick=async()=>{try{await navigator.clipboard.writeText(team.invite_code);status.textContent="Invite copied.";}catch{status.textContent="Select and copy the code above.";}};
    make("button","New invite code",card).onclick=()=>{if(confirm("Invalidate the old invite code?"))action("rotate");};
  }
  const roster=make("div","",card,"squad-roster");
  for(const m of team.members){
    const row=make("div","",roster,"squad-player");const detail=make("div","",row);make("strong",m.name+(m.user_id===team.captain?" · Captain":""),detail);make("small","UID "+m.uid,detail);
    if(cap&&m.user_id!==user.id)make("button","Remove",row).onclick=()=>{if(confirm("Remove "+m.name+" from your squad?"))action("remove",{p_member:m.user_id});};
  }
  const me=team.members.find(m=>m.user_id===user.id);
  if(me){const gn=formField(card,"Your game name",me.name),uid=formField(card,"Your Free Fire UID",me.uid,24);uid.inputMode="numeric";make("button","Update player details",card).onclick=()=>action("edit",{p_game_name:gn.value.trim(),p_game_uid:uid.value.trim()});}
  make("button",cap?"Disband squad":"Leave squad",card,"squad-danger").onclick=()=>{if(confirm(cap?"Disband this squad and remove all members?":"Leave this squad?"))action(cap?"disband":"leave");};
  arenaSquadExtras(team);
}
async function prefillSquadRoster(tournamentId){
  try{
    const team=await squadCall("read");
    const branding=team&&team.captain!==currentUser?.id?await arenaCall("squad"):null;
    if(!team||selectedTournament?.id!==tournamentId||document.getElementById("playerForm").classList.contains("hidden"))return;
    const teamInput=document.getElementById("registrationTeamName");if(teamInput){teamInput.value=team.name;teamInput.readOnly=true;}
    if(team.captain!==currentUser?.id&&branding?.co_captain!==currentUser?.id)return;
    if(document.querySelector("#squadPrefill"))return;
    const players=document.getElementById("players"),button=document.createElement("button");button.textContent="Use saved squad roster";button.className="secondary";button.type="button";button.id="squadPrefill";players.prepend(button);
    button.onclick=()=>{
      const limit=players.querySelectorAll(".player").length;
      if([...players.querySelectorAll(".player input")].some(i=>i.value.trim())&&!confirm("Replace current player fields with your saved roster?"))return;
      for(let i=0;i<limit;i++){const member=team.members[i];document.getElementById("name"+(i+1)).value=member?.name||"";document.getElementById("uid"+(i+1)).value=member?.uid||"";}
    };
  }catch(e){console.warn("Squad roster unavailable",e.message);}
}
let nexusSoundContext=null, nexusNoticeSnapshot=null, nexusNoticeSnapshotUser=null;
function nexusSoundPreference(){try{return localStorage.getItem("nexus-sound-"+currentUser?.id)||"off";}catch{return "off";}}
function unlockNexusSound(){
  const Audio=window.AudioContext||window.webkitAudioContext;
  if(!Audio)return;
  if(!nexusSoundContext)nexusSoundContext=new Audio();
  if(nexusSoundContext.state==="suspended")nexusSoundContext.resume().catch(()=>{});
}
function playNexusAlert(style=nexusSoundPreference()){
  if(style==="off"||!nexusSoundContext||nexusSoundContext.state!=="running")return;
  const ctx=nexusSoundContext,now=ctx.currentTime;
  // Short non-musical interface alert, never an external audio download.
  const tone=ctx.createOscillator(),gain=ctx.createGain();
  tone.type=style==="soft"?"sine":"triangle";tone.frequency.setValueAtTime(style==="soft"?660:960,now);tone.frequency.exponentialRampToValueAtTime(style==="soft"?440:720,now+.13);
  gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.09,now+.015);gain.gain.exponentialRampToValueAtTime(.0001,now+.17);
  tone.connect(gain);gain.connect(ctx.destination);tone.start(now);tone.stop(now+.18);
}
function updateNoticeSound(notices,userId){
  const next=new Set(notices.map(n=>n.key));
  if(nexusNoticeSnapshotUser===userId&&nexusNoticeSnapshot&&notices.some(n=>!nexusNoticeSnapshot.has(n.key))&&document.visibilityState==="visible")playNexusAlert();
  nexusNoticeSnapshot=next;nexusNoticeSnapshotUser=userId;
}
function renderNoticeSound(parent){
  const wrap=make("div","",parent,"notice-sound-control");
  const label=make("label","Website alert sound",wrap);
  const select=make("select","",label);for(const [value,name] of [["off","Off"],["soft","Soft"],["arcade","Arcade"]]){const opt=make("option",name,select);opt.value=value;}
  select.value=nexusSoundPreference();
  const test=make("button","Preview",wrap);
  select.onchange=()=>{try{localStorage.setItem("nexus-sound-"+currentUser.id,select.value);}catch{}unlockNexusSound();};
  test.onclick=async()=>{unlockNexusSound();if(nexusSoundContext)await nexusSoundContext.resume();playNexusAlert(select.value==="off"?"soft":select.value);};
}
document.addEventListener("pointerdown",()=>{if(currentUser&&nexusSoundPreference()!=="off")unlockNexusSound();},{passive:true});

// Start only after the UI bindings and realtime state are ready.
refreshPublicAppearance();
init().catch(error => console.error("Nexus startup failed:", error));
// Fallback if a realtime connection is temporarily unavailable. Never reload the page.
let settingsRefreshBusy=false;
async function refreshLiveSettings(){
  if(settingsRefreshBusy || document.visibilityState==="hidden")return;
  settingsRefreshBusy=true;
  try {if(currentUser && dashboardReadyForUserId===currentUser.id){await loadSettings();await checkNotifications(false);if(!document.getElementById("home")?.classList.contains("hidden"))arenaLoadHome();}else if(!currentUser)await refreshPublicAppearance()}
  catch(error){console.warn("Live settings refresh unavailable",error)}
  finally{settingsRefreshBusy=false}
}
setInterval(refreshLiveSettings,20000);
window.addEventListener("focus",refreshLiveSettings);

