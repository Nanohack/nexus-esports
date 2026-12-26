/* Nexus Esports season leaderboard.
   Uses the existing Supabase client and the secure aggregate RPC. */
let seasonLeaderboardLoaded = false;
let seasonLeaderboardBusy = false;

function seasonNode(tag, text, parent, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (className) node.className = className;
  if (parent) parent.appendChild(node);
  return node;
}

function formatSeasonNumber(value) {
  return Number(value || 0).toLocaleString("en-PK");
}

async function loadSeasonLeaderboard() {
  const select = document.getElementById("seasonSelect");
  const rows = document.getElementById("seasonLeaderboardRows");
  const podium = document.getElementById("seasonPodium");
  const summary = document.getElementById("seasonSummary");
  if (!select || !rows || !podium || seasonLeaderboardBusy) return;

  seasonLeaderboardBusy = true;
  rows.replaceChildren();
  podium.replaceChildren();
  seasonNode("p", "Loading official season results…", rows, "empty");

  try {
    if (!seasonLeaderboardLoaded) {
      const { data: tournaments, error: tournamentError } = await db
        .from("tournaments").select("match_date").eq("deleted", false);
      if (tournamentError) throw tournamentError;

      const years = [...new Set((tournaments || [])
        .map(t => new Date(t.match_date).getFullYear())
        .filter(year => Number.isInteger(year) && year > 2000))]
        .sort((a, b) => b - a);

      select.replaceChildren();
      years.forEach(year => {
        const option = document.createElement("option");
        option.value = String(year);
        option.textContent = year + " Season";
        select.appendChild(option);
      });
      if (!years.length) {
        const option = document.createElement("option");
        option.value = String(new Date().getFullYear());
        option.textContent = option.value + " Season";
        select.appendChild(option);
      }
      select.addEventListener("change", loadSeasonLeaderboard);
      seasonLeaderboardLoaded = true;
    }

    const selectedYear = Number(select.value);
    const { data, error } = await db.rpc("cms_season_leaderboard", {
      p_season: selectedYear
    });
    if (error) throw error;

    rows.replaceChildren();
    podium.replaceChildren();
    const results = Array.isArray(data) ? data : [];
    summary.textContent = results.length + " ranked teams";

    if (!results.length) {
      seasonNode("p", "Is season ke abhi official results publish nahi huay.", rows, "empty");
      return;
    }

    results.slice(0, 3).forEach((item, index) => {
      const card = seasonNode("article", null, podium, "season-podium-card");
      seasonNode("span", ["🥇", "🥈", "🥉"][index], card, "season-podium-rank");
      seasonNode("strong", item.team_name, card);
      seasonNode("small", formatSeasonNumber(item.total_points) + " points", card);
    });

    const header = seasonNode("div", null, rows, "season-row header");
    ["Rank", "Team / player", "Pts", "Kills", "Wins", "Prize"].forEach((label, i) =>
      seasonNode("span", label, header, i === 5 ? "season-prize" : "")
    );

    results.forEach((item, index) => {
      const row = seasonNode("div", null, rows, "season-row" + (index === 0 ? " top-one" : ""));
      seasonNode("span", "#" + (index + 1), row, "season-rank");
      seasonNode("strong", item.team_name, row, "season-team");
      seasonNode("span", formatSeasonNumber(item.total_points), row, "season-metric");
      seasonNode("span", formatSeasonNumber(item.total_kills), row, "season-metric");
      seasonNode("span", formatSeasonNumber(item.wins), row, "season-metric");
      seasonNode("span", "Rs. " + formatSeasonNumber(item.prize_total), row, "season-metric season-prize");
    });
  } catch (error) {
    rows.replaceChildren();
    seasonNode("p", error.message || "Leaderboard load nahi ho saka. Migration apply hui hai?", rows, "empty");
    summary.textContent = "Unavailable";
  } finally {
    seasonLeaderboardBusy = false;
  }
}

window.loadSeasonLeaderboard = loadSeasonLeaderboard;
