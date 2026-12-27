import { MAPS, MAP_IDS, type MapId, type MapVote } from "@cs2go/protocol";
import { assetUrl } from "./asset-url";
import { loadAudioFile } from "./audio-bank";
import { prepareEndMatchLineup, type LineupPlayer } from "./end-match-lineup";
import type { Game } from "./game";
import { awardAccolades, type MatchTotals } from "./match-stats";
import type { AgentTeam } from "./soldier";
import "./end-match.css";

export type EndMatchPlayer = MatchTotals &
  LineupPlayer & { local: boolean; name: string; avatar?: string | null };
export type EndMatchResult = {
  outcome: "won" | "lost" | "draw";
  title: string;
  /** Local score first. Empty for modes without team scores. */
  score: [number, number] | null;
  team: AgentTeam;
  mode: string;
  map: MapId;
  players: EndMatchPlayer[];
  damageKnown: boolean;
  /** The server counts online votes and moves the lobby; offline the player decides. */
  online: boolean;
};
const WIN_SECONDS = 5;
const VOTE_SECONDS = 20;
// UIPanorama.gameover_show, EOM.CardReveal and submenu_leveloptions_* volume and pitch
const sounds = {
  show: { gain: 0.5, pitch: 1 },
  card: { gain: 0.6, pitch: 1 },
  "vote-open": { gain: 0.1, pitch: 1 },
  "vote-select": { gain: 0.5, pitch: 0.9 },
};
const places = [
  { label: "1st", laurel: "gold" },
  { label: "2nd", laurel: "silver" },
  { label: "3rd", laurel: "bronze" },
];

export function endMatchMarkup() {
  const bracket = ["top-left", "top-right", "bottom-left", "bottom-right"]
    .map((corner) => `<i class="eom-bracket ${corner}"></i>`)
    .join("");
  return `<div id="result" class="hidden" role="dialog" aria-labelledby="result-title">
<div class="eom-shade"></div><div class="eom-emblem" aria-hidden="true"></div><ol class="eom-cards"></ol><div class="eom-fade"></div>
<nav class="eom-navbar"><div class="eom-tabs"><span data-panel="win">MATCH RESULT</span><span data-panel="vote">VOTING</span></div><div class="eom-actions"><button id="again" type="button">PLAY AGAIN</button><button id="result-menu" type="button">MAIN MENU</button></div><div class="eom-timer" role="timer"><span>Next map in</span><strong></strong></div><i class="eom-progress"></i></nav>
<section class="eom-panel eom-win" data-panel="win"><div class="eom-win-data"><div class="eom-score"><strong id="result-score"></strong></div><div class="eom-result"><i class="eom-arrows"></i><h2 id="result-title"></h2>${bracket}<i class="eom-arrows right"></i><i class="eom-flash"></i></div></div></section>
<section class="eom-panel eom-vote" data-panel="vote" aria-labelledby="eom-vote-title"><h3 id="eom-vote-title">Vote for the next map</h3><div class="eom-maps" role="group"></div></section>
<p class="eom-hint"><kbd>SPACE</kbd> Toggle Scoreboard</p>
</div>`;
}

const node = (tag: string, className: string, text = "") => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};

function statCard(player: EndMatchPlayer, index: number, result: EndMatchResult) {
  const card = node("li", `eom-card ${player.team}`);
  card.classList.toggle("local", player.local);
  card.style.setProperty("--banner", `url(${assetUrl(`/ui/endmatch/banner-${index % 5}.webp`)})`);
  card.style.backgroundPosition = `${(index * 37) % 100}% ${(index * 61) % 100}%`;
  const banner = node("dl", "eom-banner");
  const stats: [string, string, string?][] =
    result.mode === "deathmatch"
      ? [
          [String(player.score), "Score"],
          [String(player.kills), "Kills"],
          [`${player.hsp}%`, "HSP", "hsp"],
          [String(player.deaths), "Deaths"],
        ]
      : [
          ...(result.damageKnown
            ? [[String(player.adr), "ADR", "adr"] as [string, string, string]]
            : []),
          result.damageKnown
            ? [`${player.kills}-${player.deaths}-${player.assists}`, "KDA"]
            : [`${player.kills}-${player.deaths}`, "KD"],
          [`${player.hsp}%`, "HSP", "hsp"],
        ];
  for (const [value, label, key] of stats) {
    const row = node("div", "eom-stat");
    if (key === "adr" || key === "hsp") {
      const best = Math.max(...result.players.map((other) => other[key]));
      row.classList.toggle("best", player[key] > 0 && player[key] === best);
    }
    row.append(node("dd", "eom-slide", value), node("dt", "", label));
    banner.append(row);
  }
  const avatar = document.createElement("img");
  avatar.className = "eom-avatar";
  avatar.alt = "";
  avatar.referrerPolicy = "no-referrer";
  const fallback = assetUrl(`/icons/team-${player.team}.png`);
  avatar.onerror = () => {
    avatar.onerror = null;
    avatar.src = fallback;
  };
  avatar.src = player.avatar || fallback;
  card.append(banner, avatar, node("strong", "eom-name eom-slide", player.name));
  return card;
}

export function openEndMatch(game: Game, result: EndMatchResult, onNextMap: (map: MapId) => void) {
  const root = document.getElementById("result")!;
  const find = <E extends HTMLElement>(selector: string) => root.querySelector<E>(selector)!;
  const controller = new AbortController();
  const { signal } = controller;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const wait = (seconds: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        resolve();
      }, seconds * 1000);
      timers.add(timer);
    });
  let lineup: Awaited<ReturnType<typeof prepareEndMatchLineup>> | undefined;
  let closed = false;
  const shown = result.players;
  const deathmatch = result.mode === "deathmatch";

  root.dataset.result = result.outcome;
  root.dataset.team = result.team;
  root.dataset.mode = result.mode;
  root.classList.remove("revealed", "scoreboard-visible", "hidden");
  delete root.dataset.panel;
  document.body.classList.add("match-ended");
  find("#result-title").textContent = result.title;
  const score = find("#result-score");
  score.replaceChildren();
  if (result.score) score.append(node("b", "", String(result.score[0])), ` - ${result.score[1]}`);
  find(".eom-score").hidden = !result.score;
  find<HTMLElement>('.eom-tabs [data-panel="win"]').hidden = deathmatch;
  find("#again").hidden = result.online;
  find(".eom-timer").hidden = true;
  const progress = find(".eom-progress");
  progress.getAnimations().forEach((animation) => animation.cancel());

  const sound = (name: keyof typeof sounds) => {
    if (!closed) game.soundscape.play(`endmatch-${name}`, false, "sand", undefined, sounds[name]);
  };
  const audio = Promise.all(
    (Object.keys(sounds) as (keyof typeof sounds)[]).map(async (name) => {
      const key = `endmatch-${name}`;
      if (!game.soundscape.buffers.has(key))
        game.soundscape.buffers.set(key, await loadAudioFile(`/ui/endmatch/${name}.ogg`));
    }),
  ).catch((error) => console.warn("Match end sounds could not load", error));

  const cards = find(".eom-cards");
  const accolades = awardAccolades(shown, game.matchTotals());
  cards.style.setProperty("--count", String(shown.length));
  cards.replaceChildren(
    ...shown.map((player, index) => {
      const card = statCard(player, index, result);
      const accolade = node("div", "eom-accolade eom-slide");
      accolade.append(node("em", "", accolades[index].title));
      if (accolades[index].detail) accolade.append(node("span", "", accolades[index].detail));
      card.append(accolade);
      card.style.setProperty("--index", String(index));
      if (deathmatch) {
        const place = node("div", `eom-place ${places[index].laurel}`, places[index].label);
        place.style.setProperty(
          "--laurel",
          `url(${assetUrl(`/ui/endmatch/laurel-${places[index].laurel}.svg`)})`,
        );
        card.prepend(place);
      }
      return card;
    }),
  );

  const showPanel = (name: "win" | "vote" | "none", seconds = 0) => {
    root.dataset.panel = name;
    progress.getAnimations().forEach((animation) => animation.cancel());
    if (seconds)
      progress.animate([{ width: "0%" }, { width: "100%" }], {
        duration: seconds * 1000,
        fill: "forwards",
      });
  };

  let advance: ReturnType<typeof setInterval> | undefined;
  let voteReady = false;
  let vote: MapVote | undefined = result.online
    ? undefined
    : { maps: [...MAP_IDS], votes: {}, remaining: VOTE_SECONDS };
  let voteEnds = 0;
  const maps = find(".eom-maps");
  maps.replaceChildren();
  const renderVote = () => {
    for (const button of maps.querySelectorAll<HTMLButtonElement>("button")) {
      const map = button.dataset.voteMap as MapId;
      button.querySelector(".eom-votes")!.textContent = String(vote!.votes[map] || "");
      button.setAttribute("aria-pressed", String(vote!.choice === map));
      button.disabled = !!vote!.winner;
      button.classList.toggle("winner", vote!.winner === map);
    }
  };
  const decideOffline = (map: MapId) => {
    vote!.winner = map;
    renderVote();
    void wait(2).then(() => {
      if (!closed) onNextMap(map);
    });
  };
  const castVote = (map: MapId) => {
    if (vote!.choice || vote!.winner) return;
    if (result.online && !game.network?.connection.vote(map)) return;
    vote!.choice = map;
    sound("vote-select");
    if (result.online) return renderVote();
    vote!.votes[map] = 1;
    decideOffline(map);
  };
  const openVote = () => {
    if (!result.online) voteEnds = performance.now() + VOTE_SECONDS * 1000;
    showPanel("vote", Math.max(0, (voteEnds - performance.now()) / 1000));
    sound("vote-open");
    maps.replaceChildren(
      ...vote!.maps.map((map) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.voteMap = map;
        button.setAttribute("aria-label", MAPS[map].name);
        button.style.setProperty("--map-art", `url(${assetUrl(`/ui/home/${map}.webp`)})`);
        button.append(
          node("span", "eom-votes"),
          node("i", "eom-check"),
          node("b", "", MAPS[map].name),
        );
        button.onclick = () => castVote(map);
        return button;
      }),
    );
    renderVote();
    find(".eom-timer").hidden = false;
    const tick = () => {
      const left = Math.max(0, Math.ceil((voteEnds - performance.now()) / 1000));
      find(".eom-timer strong").textContent = `0:${String(left).padStart(2, "0")}`;
      if (left) return;
      clearInterval(advance);
      if (!result.online && !vote!.winner)
        decideOffline(MAP_IDS[Math.floor(Math.random() * MAP_IDS.length)]);
    };
    tick();
    advance = setInterval(tick, 200);
  };

  const keydown = (event: KeyboardEvent) => {
    if (event.code !== "Space" || event.repeat) return;
    if (event.target instanceof HTMLElement && event.target.closest("button")) return;
    event.preventDefault();
    const visible = root.classList.toggle("scoreboard-visible");
    document.getElementById("scoreboard")!.classList.toggle("hidden", !visible);
  };
  document.addEventListener("keydown", keydown, { signal });

  void (async () => {
    const preparing = prepareEndMatchLineup(game, shown, signal).catch((error) => {
      if (!signal.aborted) console.warn("Match end lineup unavailable", error);
      return undefined;
    });
    void preparing.then((prepared) => {
      if (closed) prepared?.close();
    });
    // a slow download must not hold the result back
    await Promise.all([
      wait(0.5),
      Promise.race([preparing, wait(6)]),
      Promise.race([audio, wait(1)]),
    ]);
    if (closed) return;
    lineup = await Promise.race([preparing, wait(0).then(() => undefined)]);
    lineup?.show();
    root.classList.add("revealed");
    sound("show");
    shown.forEach((_, index) => {
      void wait(1 + index * 0.5).then(() => {
        if (closed) return;
        cards.children[index].classList.add("reveal");
        sound("card");
      });
    });
    await wait(1.25);
    if (closed) return;
    if (!deathmatch) {
      showPanel("win", WIN_SECONDS);
      await wait(WIN_SECONDS);
    } else await wait(shown.length * 0.5 + 2);
    if (closed) return;
    voteReady = true;
    if (vote) openVote();
  })();

  return {
    updateVote(next: MapVote) {
      if (closed) return;
      const opened = voteReady && !vote;
      vote = next;
      voteEnds = performance.now() + next.remaining * 1000;
      if (opened) openVote();
      else renderVote();
    },
    close() {
      if (closed) return;
      closed = true;
      controller.abort();
      clearInterval(advance);
      timers.forEach(clearTimeout);
      lineup?.close();
      root.classList.add("hidden");
      document.body.classList.remove("match-ended");
      document.getElementById("scoreboard")!.classList.add("hidden");
    },
  };
}
