import { MAPS, type MapId, type MatchStats } from "@cs2go/protocol";
import { assetUrl } from "./asset-url";
import { matchModeIcon } from "./match-modes";
import { playerAvatar } from "./player-profile";
import { playerColors } from "./radar";
import { weapons, weaponIcons, isKnife } from "./physics";
import "./scoreboard.css";

export type ScorePlayer = {
  id: number | "player";
  name: string;
  avatar?: string | null;
  team: "ct" | "t";
  alive: boolean;
  kills: number;
  assists?: number;
  score?: number;
  deaths: number;
  stats?: MatchStats;
  mvps: number;
  bot?: boolean;
  ping?: number;
  money?: number;
  weapon?: number;
  weaponHolstered?: boolean;
  kit?: boolean;
  armor?: number;
  helmet?: boolean;
};
type Board = {
  map?: MapId;
  rows: ScorePlayer[];
  mode: string;
  teamMode: boolean;
  competitive: boolean;
  teamSize: number;
  winTarget: number;
  round: number;
  seconds: number;
  roundPause: boolean;
  scores: { ct: number; t: number };
  /** Rounds missed before joining or while disconnected are left empty. */
  history: ({ winner: "ct" | "t"; reason: string } | undefined)[];
  planted: boolean;
  carrier?: number | "player";
};
const make = (tag: string, className = "", text = "") => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};
function image(src: string, alt = "", className = "") {
  const node = document.createElement("img");
  node.src = assetUrl(src);
  node.alt = alt;
  node.className = className;
  return node;
}
const resultIcons: Record<string, string> = {
  "Bomb defused": "/icons/buy/defuser.svg",
  "Bomb detonated": "/icons/buy/c4.svg",
  "Time expired": "/ui/match/timer.svg",
};
const HALF = 12;
function timeline(board: Board) {
  const node = make("div", "score-progress");
  const secondHalf = board.round > HALF;
  // sides swap at halftime, so the team on top now won first-half rounds as the other side
  const top = (index: number) =>
    (board.history[index]!.winner === "ct") === (secondHalf === index >= HALF);
  const played = board.scores.ct + board.scores.t;
  const wins = (from: number, upper: boolean) => {
    let count = 0;
    for (let i = from; i < Math.min(from + HALF, played); i++) {
      if (!board.history[i]) return undefined;
      if (top(i) === upper) count++;
    }
    return count;
  };
  const halfScore = (from: number, upper: boolean) => {
    const known = wins(from, upper);
    if (known !== undefined) return String(known);
    const other = wins(HALF - from, upper);
    return other === undefined ? "-" : String((upper ? board.scores.ct : board.scores.t) - other);
  };
  const halves = make("div", "half-scores");
  for (const [label, from] of [
    ["1st", 0],
    ["2nd", HALF],
  ] as const) {
    const half = make("div", "half-score");
    half.append(
      make("span", "ct", halfScore(from, true)),
      make("span", "", label),
      make("span", "t", halfScore(from, false)),
    );
    halves.append(half);
  }
  const clinch = {
    top: played + board.winTarget - board.scores.ct,
    bottom: played + board.winTarget - board.scores.t,
  };
  const first = Math.min(clinch.top, clinch.bottom);
  const rounds = make("div", "round-slots");
  rounds.setAttribute("aria-label", "Round history");
  for (let i = 0; i < HALF * 2; i++) {
    const outcome = board.history[i];
    const slot = make(
      "span",
      `round-slot ${outcome?.winner ?? ""} ${i <= played ? "reached" : ""} ${i >= first ? "past-clinch" : ""}`,
    );
    if (i === HALF) slot.classList.add("halftime");
    slot.title = `Round ${i + 1}: ${outcome ? `${outcome.winner.toUpperCase()} won - ${outcome.reason}` : i < played ? "Result unknown" : i === board.round - 1 ? "In progress" : "Unplayed"}`;
    slot.setAttribute("aria-label", slot.title);
    const upper = make("span", "slot-result");
    const lower = make("span", "slot-result");
    if (outcome)
      (top(i) ? upper : lower).append(image(resultIcons[outcome.reason] ?? "/ui/match/dead.svg"));
    else if (i + 1 === first) {
      if (clinch.top === first) upper.append(image("/ui/modes/trophy.svg"));
      if (clinch.bottom === first) lower.append(image("/ui/modes/trophy.svg"));
    }
    const tick = make("span", "round-tick");
    if ((i + 1) % 5 === 0) tick.append(make("span", "round-number", String(i + 1)));
    slot.append(upper, tick, lower);
    rounds.append(slot);
  }
  node.append(halves, rounds);
  return node;
}
function mvpCell(player: ScorePlayer) {
  const cell = make("span", "score-mvps");
  if (player.mvps) {
    cell.append(image("/ui/match/star.svg", "MVP"), make("span", "", String(player.mvps)));
    cell.title = `${player.mvps} round MVP${player.mvps === 1 ? "" : "s"}`;
  }
  return cell;
}
function equipmentCell(player: ScorePlayer) {
  const cell = make("span", "score-equipment");
  if (player.alive && player.weapon !== undefined && !isKnife(player.weapon)) {
    const icons: Record<string, string> = {
      "ak-47": "ak47",
      "m4a1-s": "m4a1_silencer",
      "usp-s": "usp_silencer",
      m4a4: "m4a1",
    };
    cell.append(
      image(
        `/icons/buy/${icons[weaponIcons[player.weapon]] ?? weaponIcons[player.weapon]}.svg`,
        weapons[player.weapon].name,
        `score-weapon${player.weaponHolstered ? " holstered" : ""}`,
      ),
    );
  }
  if (player.alive && player.armor)
    cell.append(
      image(
        `/icons/buy/${player.helmet ? "assaultsuit" : "kevlar"}.svg`,
        player.helmet ? "Armor and helmet" : "Armor",
        "score-gear",
      ),
    );
  return cell;
}
const number = (value: number, className = "") =>
  make("span", `score-number ${className}`, String(value));
type Column = [label: string, cell: (player: ScorePlayer, rank: number) => HTMLElement];
const kills: Column = ["Kills", (player) => number(player.kills)];
const deaths: Column = ["Deaths", (player) => number(player.deaths)];
const assists: Column = ["Assists", (player) => number(player.assists ?? 0, "score-assists")];
const money: Column = [
  "Money",
  (player) => make("span", "score-cash", player.money === undefined ? "" : `$${player.money}`),
];
const headshotRate = (player: ScorePlayer) =>
  player.kills > 0
    ? Math.min(100, Math.round(((player.stats?.headshots ?? 0) / player.kills) * 100))
    : 0;
function columnsFor(mode: string): Column[] {
  if (mode === "deathmatch")
    return [
      ["Equipment", equipmentCell],
      ["Points", (player) => make("span", "score-cash", String(player.score ?? 0))],
      kills,
      deaths,
      assists,
      ["Rank", (_, rank) => number(rank + 1)],
    ];
  if (mode === "competitive")
    return [
      money,
      kills,
      deaths,
      assists,
      ["HS%", (player) => number(headshotRate(player))],
      ["DMG", (player) => number(Math.round(player.stats?.damage ?? 0), "score-total")],
    ];
  return [
    money,
    kills,
    deaths,
    assists,
    ["MVPs", mvpCell],
    ["Score", (player) => number(player.kills * 2 + (player.assists ?? 0), "score-total")],
  ];
}
export function updateScoreboardClock(board: Pick<Board, "mode" | "seconds">) {
  const clock = document.getElementById("scoreboard-clock")!;
  const text =
    board.mode === "practice"
      ? "∞"
      : `${Math.floor(board.seconds / 60)}:${String(board.seconds % 60).padStart(2, "0")}`;
  if (clock.textContent !== text) clock.textContent = text;
}
export function renderScoreboard(board: Board) {
  const root = document.getElementById("scoreboard")!;
  root.dataset.mode = board.mode;
  root.querySelector("h2")!.textContent =
    `${board.mode.charAt(0).toUpperCase()}${board.mode.slice(1).toLowerCase()} | ${MAPS[board.map ?? "dust2"].name}`;
  const icon = root.querySelector<HTMLImageElement>(".scoreboard-title img")!;
  const iconPath = matchModeIcon(board.mode);
  icon.hidden = !iconPath;
  if (iconPath) icon.src = assetUrl(iconPath);
  updateScoreboardClock(board);
  const columns = columnsFor(board.mode);
  const localTeam = board.rows.find((player) => player.id === "player")?.team;
  const fragment = document.createDocumentFragment();
  const deathmatch = board.mode === "deathmatch";
  for (const team of ["ct", "t"] as const) {
    if (deathmatch && team === "t") break;
    if (team === "t")
      fragment.append(board.competitive ? timeline(board) : make("div", "score-spacer"));
    const players = deathmatch ? board.rows : board.rows.filter((r) => r.team === team);
    const section = make("section", `score-team ${team}`);
    section.setAttribute(
      "aria-label",
      deathmatch ? "Free for all standings" : team === "ct" ? "Counter-Terrorists" : "Terrorists",
    );
    const aside = make("div", "score-team-summary");
    aside.append(
      make(
        "strong",
        "team-score",
        String(
          board.teamMode ? board.scores[team] : players.reduce((sum, row) => sum + row.kills, 0),
        ),
      ),
      make("h3", "team-name", team === "ct" ? "COUNTER-TERRORISTS" : "TERRORISTS"),
      make(
        "span",
        "team-alive",
        `Alive: ${players.filter((r) => r.alive).length}/${players.length}`,
      ),
    );
    const table = make("div", "score-team-table");
    const header = make("div", "scoreboard-head");
    const ping = make("span");
    ping.append(image("/ui/modes/ping.svg", "Ping"));
    header.append(make("span"), ping, make("span"), make("span"));
    for (const [label] of columns) header.append(make("span", "", label));
    table.append(header);
    const slots = new Map(
      players
        .map((player) => player.id)
        .sort((a, b) => (a === "player" ? -1 : b === "player" ? 1 : a - b))
        .map((id, slot) => [id, slot]),
    );
    for (const [rank, player] of players.entries()) {
      const row = make(
        "div",
        `score-row ${player.id === "player" ? "you" : "bot"} ${player.alive ? "alive" : "dead"}`,
      );
      row.setAttribute(
        "aria-label",
        `${player.name}, ${player.alive ? "alive" : "dead"}, ${player.kills} kills, ${player.deaths} deaths`,
      );
      const kit = make("span", "score-life");
      if (!player.alive) kit.append(image("/ui/match/dead.svg", "Dead"));
      else if (player.kit) kit.append(image("/icons/buy/defuser.svg", "Defuse kit", "score-gear"));
      const status = make("span", "score-connection");
      if (player.bot ?? player.id !== "player")
        status.append(image("/ui/match/bot.svg", "Bot", "score-bot"));
      else {
        status.textContent = player.ping === undefined ? "—" : String(player.ping);
        status.title = player.ping === undefined ? "Ping unavailable" : `${player.ping} ms ping`;
        status.setAttribute("aria-label", status.title);
      }
      const avatar = make("span", "score-avatar");
      const fallback = assetUrl(`/icons/team-${player.team}.png`);
      const portrait = image(
        player.avatar || (player.id === "player" && playerAvatar()) || fallback,
      );
      portrait.referrerPolicy = "no-referrer";
      portrait.onerror = () => {
        portrait.onerror = null;
        portrait.src = fallback;
      };
      avatar.append(portrait);
      if (board.competitive)
        avatar.style.setProperty("--player", playerColors[slots.get(player.id)! % 5]);
      const name = make("span", "score-player");
      if (player.bot) name.append(make("span", "score-tag", "[BOT]"));
      name.append(
        make("span", "score-name", player.bot ? player.name.replace(/^BOT /, "") : player.name),
      );
      if (
        board.teamMode &&
        player.team === localTeam &&
        !board.planted &&
        board.carrier === player.id &&
        player.alive
      ) {
        const bomb = image("/icons/buy/c4.svg", "Bomb carrier", "score-bomb");
        bomb.title = "Bomb carrier";
        name.append(bomb);
      }
      row.append(kit, status, avatar, name, ...columns.map(([, cell]) => cell(player, rank)));
      table.append(row);
    }
    if (deathmatch) section.append(table);
    else section.append(aside, table);
    fragment.append(section);
  }
  document.getElementById("scoreboard-rows")!.replaceChildren(fragment);
}
