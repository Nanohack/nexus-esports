const SUPABASE_URL = "https://rkklgzckvnzpzbsijxdi.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null;
let selectedTournament = null;
let allTournaments = [];

function showPage(id) {
  document.querySelectorAll(".page").forEach(p => p.classList.add("hidden"));
  document.getElementById(id).classList.remove("hidden");
  if (window.innerWidth < 800) {
    document.getElementById("sidebar").classList.remove("open");
  }
}

function toggleMenu() {
  document.getElementById("sidebar").classList.toggle("open");
}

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

// Reset link se wapas aane par naya password set karna
db.auth.onAuthStateChange(event => {
  if (event !== "PASSWORD_RECOVERY") return;
  setTimeout(async () => {
    const password = prompt("Enter new password (min 6 characters)");
    if (!password) return;
    const { error } = await db.auth.updateUser({ password });
    alert(error ? error.message : "Password updated.");
  }, 0);
});

async function logout() {
  await db.auth.signOut();
  location.reload();
}

async function openDashboard() {
  document.getElementById("loginPage").classList.add("hidden");
  document.getElementById("dashboard").classList.remove("hidden");
  await loadSettings();
  checkPrivacy();
  await loadTournaments();
  await loadWinners();
}

async function loadTournaments() {
  const { data, error } = await db
    .from("tournaments")
    .select("*")
    .eq("deleted", false)
    .order("match_date", { ascending: true });

  if (error) {
    alert(error.message);
    return;
  }

  data.forEach(t => t.status = timeStatus(t.match_date));
  allTournaments = data;
  joined = new Set((await myEntries()).map(e => e.tournament_id));
  const upcoming = data.filter(t => t.status === "upcoming");

  showMode();
  showHome(upcoming);
  fillList("upcomingList", upcoming, true);
  fillList("liveList", data.filter(t => t.status === "live"), false);
  fillList("endedList", data.filter(t => t.status === "ended"), false);
}

// Time se pehle upcoming, time par live, 1 ghante baad ended
function timeStatus(date) {
  const passed = Date.now() - new Date(date).getTime();
  if (passed < 0) return "upcoming";
  return passed < 60 * 60 * 1000 ? "live" : "ended";
}

let selectedMode = "All";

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
    button.textContent = (mode === selectedMode ? "✓ " : "") + mode;
    button.onclick = () => { selectedMode = mode; showMode(); };
    bar.appendChild(button);
  });
  fillList("tournaments", allTournaments.filter(t =>
    t.status === "upcoming" && (selectedMode === "All" || t.mode === selectedMode)), true);
}

setInterval(() => { if (currentUser) loadTournaments(); }, 60000);

let joined = new Set();

function fillList(id, items, register) {
  const list = document.getElementById(id);
  list.innerHTML = "";
  items.forEach(t => list.appendChild(tournamentCard(t, register)));
}

function tournamentCard(t, register) {
  const card = document.createElement("div");
  card.className = "glass card";

  const lines = [
    ["h3", t.name],
    ["p", t.mode],
    ["p", "Prize: Rs. " + t.prize],
    ["p", "Entry: Rs. " + t.entry_fee],
    ["p", new Date(t.match_date).toLocaleString()]
  ];

  const banner = document.createElement("div");
  banner.className = "banner";
  if (t.image_url) banner.style.backgroundImage = `url("${t.image_url}")`;
  const badge = (text, style) => {
    const span = document.createElement("span");
    span.className = "badge " + style;
    span.textContent = text;
    banner.appendChild(span);
  };
  badge(t.status.toUpperCase(), "");
  if (Number(t.entry_fee) === 0) badge("FREE ENTRY", "free");
  card.appendChild(banner);

  lines.forEach(([tag, text]) => {
    const el = document.createElement(tag);
    el.textContent = text;
    card.appendChild(el);
  });

  const tiktok = (t.tiktok_id || "").trim().replace(/^@/, "");
  if (tiktok && t.status !== "ended") {
    const id = document.createElement("p");
    id.textContent = "TikTok: @" + tiktok;
    card.appendChild(id);
    if (t.status === "live") {
      const watch = document.createElement("button");
      watch.textContent = "🔴 Watch Live";
      watch.onclick = () => location.href =
        "https://www.tiktok.com/@" + encodeURIComponent(tiktok) + "/live";
      card.appendChild(watch);
    }
  }

  if (register) {
    const button = document.createElement("button");
    button.textContent = joined.has(t.id) ? "✅ Registered" : "Register Now";
    button.disabled = joined.has(t.id);
    button.onclick = () => startRegistration(t.id);
    card.appendChild(button);
  }

  return card;
}

function startRegistration(id) {
  selectedTournament = allTournaments.find(t => t.id === id);
  if (!selectedTournament) return;
  if (joined.has(id)) return alert("You are already registered for this tournament.");
  document.getElementById("paymentProof").value = "";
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

  document.getElementById("players").innerHTML =
    `<input id="whatsappNumber" type="tel" placeholder="WhatsApp Number (03XXXXXXXXX)">` + html;
  showPage("playerForm");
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

async function submitRegistration() {
  if (!currentUser || !selectedTournament) return;
  const permission = await db.rpc("cms_can_register");
  if (permission.error || !permission.data) return alert("Registration unavailable. Contact support.");

  const file = document.getElementById("paymentProof").files[0];
  if (!file) {
    alert("Upload payment screenshot.");
    return;
  }

  const validTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!validTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
    alert("Upload JPG, PNG or WebP under 5 MB.");
    return;
  }

  const path = `${currentUser.id}/${crypto.randomUUID()}`;

  const { error: uploadError } = await db.storage
    .from("payment-proofs")
    .upload(path, file);

  if (uploadError) {
    alert(uploadError.message);
    return;
  }

  const { error } = await db.from("registrations").insert({
    user_id: currentUser.id,
    status: "pending", admin_hidden: false, position: null, kills: null, points: null, prize_won: null,
    tournament_id: selectedTournament.id,
    players: getPlayers().filter(p => p.name && p.uid),
    payment_method: document.getElementById("paymentMethod").value,
    payment_path: path,
    team_name: currentUser.user_metadata.team_name || null,
    whatsapp: document.getElementById("whatsappNumber").value.trim()
  });

  if (error) {
    await db.storage.from("payment-proofs").remove([path]);
    alert(error.code === "23505"
      ? "You are already registered for this tournament."
      : error.message);
    return;
  }

  alert("Registration submitted. Waiting for admin approval.");
  await loadTournaments();
  showPage("home");
}

async function loadWinners() {
  const { data, error } = await db.from("winners").select("*").order("position");
  if (error) return;

  const list = document.getElementById("winnerList");
  list.innerHTML = "";

  [false, true].forEach(previous => {
    const winners = data.filter(w => Boolean(w.is_previous) === previous);
    if (previous && winners.length) {
      const title = document.createElement("h2");
      title.textContent = "Previous Winners";
      list.appendChild(title);
    }
    winners.forEach(winner => {
      const card = document.createElement("div");
      card.className = "glass card";
      if (winner.image_url) {
        const img = document.createElement("img");
        img.src = winner.image_url;
        img.style.maxWidth = "100%";
        card.appendChild(img);
      }
      const text = document.createElement("p");
      text.textContent = `Position ${winner.position}: ${winner.team_name}`;
      card.appendChild(text);
      list.appendChild(card);
    });
  });
}

let settings = {};

async function loadSettings() {
  const { data } = await db.from("settings").select("*");
  (data || []).forEach(r => settings[r.key] = r.value);
  const set = (selector, key) => {
    const el = document.querySelector(selector);
    if (el && settings[key]) {
      el.textContent = settings[key];
      el.style.whiteSpace = "pre-line";
    }
  };
  if (settings.background) {
    document.body.style.background =
      `linear-gradient(rgba(5,11,24,.7), rgba(5,11,24,.7)), url("${settings.background}") center / cover fixed`;
  }
  set("#home .hero h1", "hero_title");
  set("#home .hero p", "hero_text");
  set("#rules .card", "rules");
  set("#help p", "help");
  if (settings.support_text && !document.querySelector("#support p")) {
    document.querySelector("#support").appendChild(document.createElement("p"));
  }
  set("#support p", "support_text");
  set("#home .hero button", "join_label");
  set("#home > h2:last-of-type", "community_title");
  set("#privacy p", "privacy");
  document.getElementById("paymentMethod").onchange = showPayment;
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
  const { data } = await db.auth.getSession();
  if (data.session) {
    currentUser = data.session.user;
    openDashboard();
  }
}

init();

// Logo lagana
function addLogo(selector) {
  const img = document.createElement("img");
  img.src = "logo.svg";
  img.alt = "Nexus Esports";
  img.className = "logo";
  document.querySelector(selector).before(img);
}
addLogo(".login-box h1");
addLogo("header h2");

// Side menu
const ICONS = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  game: "M7 7h10a5 5 0 010 10H7A5 5 0 017 7zM6 12h4M8 10v4M16 12h1",
  trophy: "M8 4h8v5a4 4 0 01-8 0zM8 6H4a4 4 0 004 5M16 6h4a4 4 0 01-4 5M12 13v5M8 20h8",
  rules: "M6 3h12v18H6zM9 8h6M9 12h6M9 16h4",
  chat: "M4 5h16v11H9l-5 4z",
  help: "M4 14v-2a8 8 0 0116 0v2M4 14h4v5H4zM16 14h4v5h-4z",
  lock: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"
};

function menuItem(page, text, icon) {
  const svg = icon
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${ICONS[icon]}"/></svg>`
    : "";
  return `<a data-page="${page}" onclick="showPage('${page}')">${svg}${text}</a>`;
}

document.getElementById("sidebar").innerHTML =
  `<div class="profile glass"><span id="avatar">N</span><b id="userName">Player</b></div>` +
  menuItem("home", "Home", "home") +
  menuItem("registration", "Tournaments", "game") +
  `<div class="sub">` +
    menuItem("registration", "Registrations") +
    menuItem("upcoming", "Upcoming") +
    menuItem("live", "Live") +
    menuItem("ended", "Ended") +
  `</div>` +
  menuItem("winners", "Winners &amp; Leaderboard", "trophy") +
  menuItem("rules", "Rules &amp; Fair Play", "rules") +
  menuItem("community", "Community", "chat") +
  menuItem("support", "Support &amp; Help", "help") +
  menuItem("privacy", "Privacy Policy", "lock");

document.querySelector('#sidebar a[data-page="home"]').classList.add("active");

document.addEventListener("click", event => {
  const link = event.target.closest("#sidebar a");
  if (link) {
    document.querySelectorAll("#sidebar a").forEach(a => a.classList.toggle("active", a === link));
  }
  if (!event.target.closest("#sidebar, header")) {
    document.getElementById("sidebar").classList.remove("open");
  }
});

db.auth.onAuthStateChange((event, session) => {
  if (!session) return;
  const user = session.user;
  const name = user.user_metadata.full_name || user.email.split("@")[0];
  document.getElementById("userName").textContent = name;
  document.getElementById("avatar").textContent = name.charAt(0).toUpperCase();
});

// My Profile
document.querySelector("main").insertAdjacentHTML("beforeend", `
  <div id="profile" class="page hidden">
    <div class="glass hero"><div id="pInfo"></div><div id="pStats" class="stats"></div><div id="pButtons"></div></div>
    <h2>🏆 Tournament History &amp; Results</h2>
    <div id="pTabs"></div><div id="pHistory"></div>
  </div>`);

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
  openProfile();
}

function uploadPicture(key) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.onchange = async () => {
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
    .select("*, tournaments(name, match_date, image_url)")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false });
  if (error) alert(error.message);
  return data || [];
}

async function openProfile(tab = "All") {
  showPage("profile");
  const meta = currentUser.user_metadata;
  const handle = currentUser.email.split("@")[0];
  const info = document.getElementById("pInfo");
  info.innerHTML = "";
  info.className = "who";
  const name = meta.display_name || meta.full_name || handle;
  const avatar = make("div", "", info, "avatar");
  if (meta.photo) make("img", "", avatar).src = meta.photo;
  else make("span", name.charAt(0).toUpperCase(), avatar);
  make("button", "📷", avatar, "cam").onclick = () => uploadPicture("photo");
  const details = make("div", "", info);
  make("h2", name, details);
  make("p", "@" + handle, details);
  make("small", "Team Name:", details);
  const team = make("p", "", details, "team");
  if (meta.team_logo) make("img", "", team).src = meta.team_logo;
  make("b", meta.team_name || "Not added", team);
  make("button", "✏️", team, "pencil").onclick = () => {
    const team_name = prompt("Team name", meta.team_name || "");
    if (team_name !== null) saveProfile({ team_name: team_name.trim() });
  };

  const buttons = document.getElementById("pButtons");
  buttons.innerHTML = "";
  const panel = document.createElement("div");
  panel.className = "hidden";
  make("button", "✏️ Edit Profile", buttons).onclick = () => panel.classList.toggle("hidden");
  buttons.appendChild(panel);
  make("small", "Name", panel);
  const nameInput = make("input", "", panel);
  nameInput.value = name;
  make("small", "Team Name", panel);
  const teamInput = make("input", "", panel);
  teamInput.value = meta.team_name || "";
  make("button", "⬆️ Upload Logo", panel).onclick = () => uploadPicture("team_logo");
  make("button", "💾 Save", panel).onclick = () =>
    saveProfile({ display_name: nameInput.value.trim(), team_name: teamInput.value.trim() });

  const entries = await myEntries();
  const ended = e => timeStatus(e.tournaments.match_date) === "ended";
  const played = entries.filter(e => e.status === "approved" && ended(e));
  const wins = played.filter(e => e.position === 1).length;
  const earned = played.reduce((sum, e) => sum + Number(e.prize_won || 0), 0);

  const stats = document.getElementById("pStats");
  stats.innerHTML = "";
  [["Tournaments", played.length], ["Wins", wins],
   ["Win Rate", (played.length ? Math.round(wins / played.length * 100) : 0) + "%"],
   ["Earnings", "Rs. " + earned]].forEach(([label, value]) => {
    const box = make("div", "", stats, "glass");
    make("small", label, box);
    make("b", value, box);
  });

  const filters = {
    All: () => true,
    Played: e => e.status === "approved" && ended(e),
    Ended: ended,
    Upcoming: e => timeStatus(e.tournaments.match_date) === "upcoming"
  };
  const tabs = document.getElementById("pTabs");
  tabs.innerHTML = "";
  Object.keys(filters).forEach(name => {
    make("button", name, tabs, name === tab ? "on" : "").onclick = () => openProfile(name);
  });

  const history = document.getElementById("pHistory");
  history.innerHTML = "";
  const shown = entries.filter(filters[tab]);
  if (!shown.length) make("p", "No tournaments yet.", history);
  shown.forEach(e => {
    const card = make("div", "", history, "glass row");
    if (e.tournaments.image_url) make("img", "", card).src = e.tournaments.image_url;
    const text = make("div", "", card);
    make("b", e.tournaments.name, text);
    make("p", new Date(e.tournaments.match_date).toLocaleDateString() + " • " + (e.team_name || e.players[0].name), text);
    const labels = { pending: "⏳ Pending", approved: "✅ Approved", rejected: "❌ Rejected" };
    make("span", labels[e.status], text, "status " + e.status);
    if (e.position) make("p", "🏅 Position: " + e.position, text);
    if (e.position) make("p", `Kills: ${e.kills ?? 0} | Pts: ${e.points ?? 0} | Prize: Rs. ${e.prize_won ?? 0}`, text);
  });
}

const headerBar = document.querySelector("header");
const logoutButton = headerBar.lastElementChild;
make("button", "🔔", headerBar).onclick = async () => {
  const list = (await myEntries()).slice(0, 5).map(e => e.tournaments.name + ": " + e.status);
  alert(list.join("\n") || "No notifications.");
};
make("button", "👤", headerBar).onclick = () => openProfile();
headerBar.appendChild(logoutButton);

const nav = make("nav", "", document.getElementById("dashboard"), "bottom");
[["▦\nDashboard", () => showPage("home")], ["🏆\nTournaments", () => showPage("registration")],
 ["👥\nMy Team", () => openProfile()], ["📊\nLeaderboard", () => showPage("winners")]]
  .forEach(([text, action]) => make("button", text, nav).onclick = action);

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
  if (!upcoming.length) make("p", "No upcoming tournaments.", home, "mode-title");

  const live = allTournaments.filter(t => t.status === "live");
  const ended = allTournaments.filter(t => t.status === "ended").slice(-4).reverse();
  [["🔴 Live Now", live], ["🏁 Recently Ended", ended]].forEach(([title, items]) => {
    if (!items.length) return;
    make("h3", title, home, "mode-title");
    items.forEach(t => home.appendChild(tournamentCard(t, false)));
  });
}

// Sirf Google login: email, password aur Create Account hata diye
document.querySelectorAll(
  '#email, #password, button[onclick="login()"], p[onclick="signup()"], p[onclick="resetPassword()"]'
).forEach(el => el.remove());
document.querySelector(".login-box h2").textContent = "Welcome";
document.querySelector(".login-box .google").textContent = "Sign in with Google";

// Support page khali: WhatsApp aur TikTok buttons hata diye
document.querySelectorAll("#support button, #help button").forEach(el => el.remove());

// Notifications: Approved / Rejected, group link sirf approved ko
const bell = [...document.querySelectorAll("header button")].find(b => b.textContent === "🔔");

async function checkNotifications(open) {
  if (!currentUser) return;
  const entries = (await myEntries()).filter(e => e.status !== "pending");
  const key = "seen-" + currentUser.id;
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(key)) || []; } catch {}
  const unseen = entries.filter(e => !seen.includes(e.id + e.status));
  bell.textContent = unseen.length ? "🔔" + unseen.length : "🔔";
  if (!open && !unseen.length) return;
  if (document.getElementById("consent")) return;

  const { data: links } = await db.from("group_links").select("*");
  if (document.getElementById("consent")) return;
  const overlay = make("div", "", document.body);
  overlay.id = "consent";
  const box = make("div", "", overlay, "glass");
  make("h2", "Notifications", box);
  if (!entries.length) make("p", "No notifications yet.", box);
  entries.forEach(e => {
    const approved = e.status === "approved";
    make("p", (approved ? "✅ Approved: " : "❌ Rejected: ") + e.tournaments.name, box);
    const group = approved && (links || []).find(l => l.tournament_id === e.tournament_id);
    if (group && group.link.startsWith("https://chat.whatsapp.com/")) {
      make("button", "Join WhatsApp Group", box).onclick = () => location.href = group.link;
    }
  });
  make("button", "Close", box).onclick = () => {
    try { localStorage.setItem(key, JSON.stringify(entries.map(e => e.id + e.status))); } catch {}
    bell.textContent = "🔔";
    overlay.remove();
  };
}

bell.onclick = () => checkNotifications(true);
db.auth.onAuthStateChange((event, session) => {
  if (session) setTimeout(() => checkNotifications(false), 1500);
});
setInterval(() => checkNotifications(false), 60000);

// Phone notifications (Web Push)
document.head.insertAdjacentHTML("beforeend", '<link rel="manifest" href="/manifest.json">');

async function enablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return alert("Is browser mein notifications nahi. iPhone par pehle Add to Home Screen karein.");
  }
  if (await Notification.requestPermission() !== "granted") return alert("Notifications blocked.");
  if (!settings.vapid_public) return alert("Notifications abhi setup nahi hui.");
  await navigator.serviceWorker.register("/sw.js");
  const worker = await navigator.serviceWorker.ready;
  const raw = atob(settings.vapid_public.replace(/-/g, "+").replace(/_/g, "/"));
  const subscription = await worker.pushManager.getSubscription() ||
    await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0))
    });
  const { error } = await db.from("push_subscriptions").upsert({
    endpoint: subscription.endpoint, user_id: currentUser.id, subscription: subscription.toJSON()
  });
  alert(error ? error.message : "Notifications ON ho gayi.");
}

make("button", "🔔 Allow Phone Notifications", document.getElementById("home")).onclick = enablePush;

// Login screen par website ki maloomat
document.querySelector(".login-box").insertAdjacentHTML("beforeend",
  '<small>Free Fire tournament registration by Qasim Khan. We never ask for your game or bank password.</small>' +
  '<p><a href="/about.html" style="color:#4cd2ff">About, Rules, Refunds, Privacy &amp; Contact</a></p>');

