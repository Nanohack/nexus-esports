const SUPABASE_URL = "sb_publishable_c73AZwnsNkkNKyfSiWORJg_s5-b83TI";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJra2xnemNrdm56cHpic2lqeGRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyNzcwMjksImV4cCI6MjExMzg1MzAyOX0.Rzlcgx4gcRK8I8Y94PJ7gONDjTZwTPwM7BoV5c3J0NM";

const db = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_KEY
);

let currentUser = null;
let selectedTournament = null;
let allTournaments = [];

function showPage(id) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.add("hidden");
  });

  document.getElementById(id).classList.remove("hidden");

  if (window.innerWidth < 800) {
    document.getElementById("sidebar").classList.remove("open");
  }
}

function toggleMenu() {
  document.getElementById("sidebar").classList.toggle("open");
}

async function login() {
  const email = document.getElementById("email").value;
  const password = document.getElementById("password").value;

  const { data, error } =
    await db.auth.signInWithPassword({ email, password });

  if (error) {
    document.getElementById("authMessage").innerText =
      error.message;
    return;
  }

  currentUser = data.user;
  openDashboard();
}

async function signup() {
  const email = document.getElementById("email").value;
  const password = document.getElementById("password").value;

  const { error } = await db.auth.signUp({
    email,
    password
  });

  alert(error ? error.message : "Check your email for verification.");
}

async function googleLogin() {
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: window.location.origin
    }
  });

  if (error) alert(error.message);
}

async function resetPassword() {
  const email = document.getElementById("email").value;

  if (!email) {
    alert("Enter your email first.");
    return;
  }

  const { error } = await db.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin
  });

  alert(error ? error.message : "Check your email for reset link.");
}

async function logout() {
  await db.auth.signOut();
  location.reload();
}

async function openDashboard() {
  document.getElementById("loginPage").classList.add("hidden");
  document.getElementById("dashboard").classList.remove("hidden");

  await loadTournaments();
  await loadWinners();
}

async function loadTournaments() {
  const { data, error } = await db
    .from("tournaments")
    .select("*")
    .order("match_date", { ascending: true });

  if (error) {
    console.error(error);
    return;
  }

  allTournaments = data;

  document.getElementById("tournaments").innerHTML =
    data.filter(t => t.status === "upcoming")
      .map(t => tournamentCard(t, true)).join("");

  document.getElementById("homeTournaments").innerHTML =
    data.filter(t => t.status === "upcoming")
      .slice(0, 3)
      .map(t => tournamentCard(t, true)).join("");

  ["upcoming", "live", "ended"].forEach(status => {
    document.getElementById(status + "List").innerHTML =
      data.filter(t => t.status === status)
        .map(t => tournamentCard(t, status === "upcoming"))
        .join("");
  });
}

function tournamentCard(t, register) {
  const card = document.createElement("div");

  card.className = "glass card";

  card.innerHTML = `
    <h3></h3>
    <p class="mode"></p>
    <p class="prize"></p>
    <p class="fee"></p>
    <p class="date"></p>
  `;

  card.querySelector("h3").textContent = t.name;
  card.querySelector(".mode").textContent = t.mode;
  card.querySelector(".prize").textContent =
    "Prize: Rs. " + t.prize;
  card.querySelector(".fee").textContent =
    "Entry: Rs. " + t.entry_fee;
  card.querySelector(".date").textContent =
    new Date(t.match_date).toLocaleString();

  if (register) {
    const button = document.createElement("button");
    button.textContent = "Register Now";
    button.onclick = () => startRegistration(t.id);
    card.appendChild(button);
  }

  return card.outerHTML.replace(
    "</div>",
    register
      ? `<button onclick="startRegistration('${t.id}')">Register Now</button></div>`
      : "</div>"
  );
}

function startRegistration(id) {
  selectedTournament = allTournaments.find(t => t.id === id);

  if (!selectedTournament) return;

  document.getElementById("selectedTournament").textContent =
    selectedTournament.name;

  let count = 1;

  if (selectedTournament.mode === "Duo") count = 3;

  if (
    selectedTournament.mode === "Squad" ||
    selectedTournament.mode === "Clash Squad"
  ) count = 5;

  let html = "";

  for (let i = 1; i <= count; i++) {
    const optional = count > 1 && i === count;

    html += `
      <div class="player">
        <h3>
          ${i === 1 ? "Team Leader" : "Player " + i}
          ${optional ? "(Optional)" : ""}
        </h3>

        <input id="name${i}" placeholder="Game Name">
        <input id="uid${i}" placeholder="Free Fire UID">
      </div>
    `;
  }

  document.getElementById("players").innerHTML = html;
  showPage("playerForm");
}

function getPlayers() {
  return Array.from(
    document.querySelectorAll("#players .player")
  ).map((player, index) => ({
    name: document.getElementById("name" + (index + 1)).value.trim(),
    uid: document.getElementById("uid" + (index + 1)).value.trim()
  }));
}

function nextPayment() {
  const players = getPlayers();

  const required = players.length === 1
    ? players
    : players.slice(0, -1);

  const invalid = required.some(
    p => !p.name || !/^\d+$/.test(p.uid)
  );

  const incompleteOptional = players.some(
    p => (p.name && !/^\d+$/.test(p.uid)) || (!p.name && p.uid)
  );

  if (invalid || incompleteOptional) {
    alert("Enter valid player names and numeric UIDs.");
    return;
  }

  showPage("payment");
}

async function submitRegistration() {
  if (!currentUser || !selectedTournament) return;

  const file = document.getElementById("paymentProof").files[0];

  if (!file) {
    alert("Upload payment screenshot.");
    return;
  }

  const validTypes = [
    "image/jpeg",
    "image/png",
    "image/webp"
  ];

  if (!validTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
    alert("Upload JPG, PNG or WebP under 5 MB.");
    return;
  }

  const path =
    `${currentUser.id}/${crypto.randomUUID()}`;

  const { error: uploadError } = await db.storage
    .from("payment-proofs")
    .upload(path, file);

  if (uploadError) {
    alert(uploadError.message);
    return;
  }

  const players = getPlayers().filter(p => p.name && p.uid);

  const { error } = await db
    .from("registrations")
    .insert({
      user_id: currentUser.id,
      tournament_id: selectedTournament.id,
      players: players,
      payment_method:
        document.getElementById("paymentMethod").value,
      payment_path: path
    });

  if (error) {
    await db.storage.from("payment-proofs").remove([path]);
    alert(error.message);
    return;
  }

  alert("Registration submitted. Waiting for admin approval.");
  showPage("home");
}

async function loadWinners() {
  const { data, error } = await db
    .from("winners")
    .select("*")
    .order("position");

  if (error) return;

  const list = document.getElementById("winnerList");
  list.innerHTML = "";

  data.forEach(winner => {
    const card = document.createElement("div");
    card.className = "glass card";
    card.textContent =
      `Position ${winner.position}: ${winner.team_name}`;
    list.appendChild(card);
  });
}

function openCommunity() {
  alert("Add your WhatsApp link in script.js");
}

function openTikTok() {
  alert("Add your TikTok link in script.js");
}

async function init() {
  const { data } = await db.auth.getSession();

  if (data.session) {
    currentUser = data.session.user;
    openDashboard();
  }
}

init();
