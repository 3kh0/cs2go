import { deathcamMarkup } from "./deathcam";
import { equipKnife } from "./equipped-knives";
import { homeMenuMarkup, setupHomeMenu } from "./home-menu";
import { loadCosmeticInfo } from "./owned-cosmetics";
import { setupSkinMenu } from "./skin-menu";
import { setupMusicKitMenu } from "./music-kit-menu";
import { setupCaseMenu } from "./case-menu";
import { setupNewItemPopup } from "./new-item-popup";
import { setupCosmeticMenu } from "./cosmetic-menu";
import "./fonts.css";
import "./style.css";
import "./home-menu.css";
import "./match-menu.css";
import "./pause-menu.css";
import "./dropdowns.css";
import { matchNoticesMarkup } from "./match-notices";
import { buyMenuMarkup } from "./buy-menu";
import { endMatchMarkup } from "./end-match";
import { saveAndCloseSettings } from "./settings-reload";
import { setupSettingsTabs } from "./settings-tabs";
import { Game } from "./game";
import { MultiplayerMatch, type MapChangeDetail } from "./multiplayer-match";
import { setupCustomServers } from "./custom-servers";
import { validRoom, isMapId, isMatchMode, MAPS, type MapId } from "@cs2go/protocol";
import { prepareTeamSelector } from "./team-select";
import { openMatchLoading } from "./match-loading";
import { setupSteamAccount } from "./steam-account";
import { setupNewsMenu } from "./news-menu";
import { matchVoteMarkup, pauseToolbarMarkup, setupMatchVote } from "./match-vote";
import { startIntro } from "./intro";
import { setAssetCacheMatchActive, startAssetCache } from "./asset-cache";
import { setupPageExit } from "./page-exit";
import { setupPublicLobbies } from "./public-lobbies";

document.addEventListener(
  "keydown",
  (event) => {
    if (event.code === "Escape" && document.querySelector("select:open")) event.stopPropagation();
  },
  true,
);

const loadProgress = startIntro();
startAssetCache();
document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
<canvas id="game"></canvas>
${homeMenuMarkup()}
<div id="hud" class="hidden">
 <svg class="hud-icon-filter" width="0" height="0" aria-hidden="true"><defs><filter id="hud-icon-tint" color-interpolation-filters="sRGB"><feFlood flood-color="var(--hud-accent)"/><feComposite in2="SourceAlpha" operator="in"/></filter></defs></svg>
 <div id="buy-phase-tint" aria-hidden="true"></div>
 <div id="ironsight" class="hidden" aria-hidden="true"><i class="ironsight-dot"></i></div>
 <div id="scope" class="hidden" aria-label="Sniper scope"><div class="scope-lens"><i class="scope-horizontal"></i><i class="scope-vertical"></i></div></div>
 <div class="radar-wrap"><div id="location">DUST II</div><canvas id="radar" width="900" height="900" aria-label="Radar; hold M for the full map, H to toggle zoom"></canvas><div id="bomb-carrier" class="hidden" role="img" aria-label="Carrying the bomb"><img src="/icons/buy/c4.svg" alt=""></div><div id="economy-hud"><strong id="money"></strong></div><div id="buy-hint" class="hidden" role="status"><img src="/icons/hud/buyzone.svg" alt=""><kbd id="buy-hint-key" class="hud-keycap">B</kbd><span>Buy Menu</span></div></div>
 <div class="match-top" role="group" aria-label="Match status"><div class="match-alive ct" aria-label="Counter-Terrorists alive"><strong id="ct-alive">0</strong><small>ALIVE</small></div><div class="match-center"><strong id="clock" aria-label="Round time">5:00</strong><div class="match-scores"><span class="ct" id="score" aria-label="Counter-Terrorists score">0</span><span class="t" id="enemy-score" aria-label="Terrorists score">0</span></div></div><div class="match-alive t" aria-label="Terrorists alive"><strong id="t-alive">0</strong><small>ALIVE</small></div></div>
 <div id="deathmatch-leaders" role="list" aria-label="Deathmatch standings" hidden></div>
 <div id="deathmatch-status" role="status" hidden></div>
 <div id="killfeed" role="list" aria-label="Eliminations" aria-live="polite"></div><div id="crosshair"><i></i><i></i><i></i><i></i><b></b></div><div id="hitmarker">×</div><div id="damage"></div>
 ${deathcamMarkup()}
 ${matchNoticesMarkup()}<div id="inventory" role="list" aria-label="Weapon inventory"></div><div class="hud-bottom"><div class="vitals"><span id="armor-state" class="armor" aria-label="Armor" data-helmet="true"><img class="armor-vest" src="/icons/hud/armor.svg" alt=""><img class="armor-helmet" src="/icons/hud/armor_helmet.svg" alt=""><b id="armor">100</b></span><span class="health-stat" aria-label="Health"><b id="health">100</b><span class="health-track"><i id="health-fill"></i></span></span></div><div class="hud-team" aria-label="Your team"><span></span><div class="hud-team-badge"><span id="hud-team-icon" role="img" aria-label="Counter-Terrorists"></span></div><span></span></div><div class="ammo"><div id="gun-name">USP-S</div><b id="ammo">12</b><span>/ <span id="reserve">48</span></span></div></div>

 <div id="telemetry">0 FPS &nbsp; - &nbsp; – MS FRAME &nbsp; - &nbsp; 128 TICK</div>
 <div id="scoreboard" class="hidden" role="region" aria-label="Match scoreboard"><header class="scoreboard-title"><img alt=""><h2></h2><span id="scoreboard-clock"></span></header><div id="scoreboard-rows"></div><footer id="scoreboard-lobby" hidden><span>LOBBY ID <strong id="lobby-pin"></strong></span><span id="lobby-server"></span></footer></div>
</div>
<div id="pause" class="overlay hidden">${pauseToolbarMarkup()}<section id="leave-confirm" class="popup-overlay hidden" role="dialog" aria-modal="true" aria-labelledby="leave-confirm-title" aria-describedby="leave-confirm-message"><div class="home-popup"><h2 id="leave-confirm-title">LEAVE MATCH</h2><p id="leave-confirm-message">Do you wish to stop playing now?</p><div class="home-popup-actions"><button id="leave-yes">YES</button><button id="leave-no">NO</button></div></div></section></div>
<div id="settings" class="overlay hidden" role="dialog" aria-label="Settings"><section class="settings"><button class="close" id="close-settings" aria-label="Close settings">×</button></section></div>
${matchVoteMarkup()}
${buyMenuMarkup()}
${endMatchMarkup()}
<div id="unsupported" class="overlay hidden"><section class="dialog"><h2>DESKTOP REQUIRED</h2><p>Grab a mouse and keyboard, and open this page in a desktop browser with WebGL to play.</p></section></div>`;

const skinMenu = setupSkinMenu(
  (index) => {
    equipKnife(game.team, index, true);
    if (game.active && !game.dead) game.buy(index);
    game.updateUI();
  },
  () => game,
);
const game = new Game(loadProgress);
setupPageExit(game);
setupSettingsTabs(game);
setupHomeMenu(game);
const cosmeticMenu = setupCosmeticMenu(game);
const musicKitMenu = setupMusicKitMenu(game, () => cosmeticMenu.close());
const showDrop = setupNewItemPopup(game, skinMenu);
const caseMenu = setupCaseMenu(game, skinMenu, cosmeticMenu, musicKitMenu, showDrop);
setupSteamAccount(skinMenu, caseMenu);
game.groundInventory.owned = {
  weapons: skinMenu.owned,
  wornWeapon: skinMenu.wornItem,
  cosmetics: caseMenu.cosmetics,
  cosmeticInfo: loadCosmeticInfo,
};
setupNewsMenu();
// Panorama navigation switches full pages; it must not stack their overlays.
document.addEventListener(
  "click",
  (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest(".home-header button");
    if (!button) return;
    // Play stays current during its exit, when clicking it should cancel the exit.
    if (
      button.getAttribute("aria-current") === "page" &&
      !(button.id === "home-play" && document.querySelector(".home-match-card[inert]"))
    ) {
      event.stopPropagation();
      return;
    }
    cancelLookup();
    game.groundInventory.closeLoadout();
    for (const id of ["skin-menu", "news-menu", "settings", "home-panel"])
      document.getElementById(id)?.classList.add("hidden");
  },
  true,
);
if (import.meta.env.DEV) Object.assign(window, { __game: game });
const el = (id: string) => document.getElementById(id)!;
(el("agent-team") as HTMLSelectElement).onchange = (event) =>
  game.setTeam((event.target as HTMLSelectElement).value as "t" | "ct");
let selectedMode: Parameters<Game["start"]>[0] = "casual";
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-mode]"))
  button.onclick = () => {
    if (button.disabled) return;
    selectedMode = button.dataset.mode as typeof selectedMode;
    el("play").setAttribute("aria-label", `Play ${selectedMode}`);
    document
      .querySelectorAll("[data-mode]")
      .forEach((node) =>
        node.setAttribute(
          "aria-pressed",
          String((node as HTMLElement).dataset.mode === selectedMode),
        ),
      );
  };
let selectedMap: MapId = "dust2";
const chooseMap = (map: MapId) => {
  selectedMap = map;
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-map]"))
    button.setAttribute("aria-pressed", String(button.dataset.map === map));
};
for (const button of document.querySelectorAll<HTMLButtonElement>(".match-maps [data-map]"))
  button.onclick = () => {
    if (isMapId(button.dataset.map)) chooseMap(button.dataset.map);
  };
let session: "single" | "multi" = "single";
let lookup: AbortController | undefined;
let waiting: (() => void) | undefined;
function cancelLookup() {
  lookup?.abort();
  if (!waiting) return;
  waiting = undefined;
  el("match-status").textContent = "";
}
/** Online actions chosen while the game still loads start once it is ready; the last one wins. */
async function whenReady(start: () => void) {
  if (!game.assetsReady) {
    waiting = start;
    el("match-status").textContent = "Preparing the game. This will continue when it is ready.";
    let status = "";
    try {
      await game.waitForAssets();
    } catch {
      status = "The game could not load. Refresh the page to retry.";
    }
    if (waiting !== start) return;
    waiting = undefined;
    el("match-status").textContent = status;
  }
  if (!game.matchLoading && !el("play").hasAttribute("disabled")) start();
}
async function askServer(endpoint: string, path: string, message: string) {
  const buttons = ["play", "match-create"].map((id) => el(id) as HTMLButtonElement);
  const { signal } = (lookup = new AbortController());
  for (const button of buttons) button.disabled = true;
  el("match-status").textContent = message;
  try {
    const url = new URL(endpoint);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = path;
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    const body = response.ok ? await response.json() : undefined;
    signal.throwIfAborted();
    return { status: response.status, body };
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}
function showLookupError(error: unknown) {
  const { name, message } = error as Error;
  if (name === "AbortError") el("match-status").textContent = "";
  else
    el("match-status").textContent =
      error instanceof TypeError || name === "TimeoutError"
        ? "Could not reach the server. Try again or choose another server."
        : message;
}
const server = el("match-server") as HTMLSelectElement;
const room = el("match-room") as HTMLInputElement;
const invitation = new URLSearchParams(location.search);
if (isMapId(invitation.get("map"))) chooseMap(invitation.get("map") as MapId);
// Local endpoints are available only in development; production lists the fleet
// servers plus any custom servers the player has added.
if (import.meta.env.DEV) {
  for (const port of [3001, 3002])
    server.add(new Option(`Local server :${port}`, `ws://127.0.0.1:${port}/ws`));
}
const servers = setupCustomServers(server);
const invitedServer = invitation.get("server");
if (invitedServer) servers.choose(invitedServer, false);
room.value = validRoom(invitation.get("room")) ? invitation.get("room")! : "";
let creating = false;
const visibility = el("match-visibility") as HTMLSelectElement;
const lobbyBrowser = setupPublicLobbies(servers, (pin) => {
  void whenReady(() => {
    room.value = pin;
    el("play").click();
  });
});
server.addEventListener("change", () => {
  cancelLookup();
  if (session === "multi" && server.value !== "custom") void lobbyBrowser.refresh();
});
room.oninput = () => {
  cancelLookup();
  el("match-status").textContent = "";
};
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-session]"))
  button.onclick = () => {
    cancelLookup();
    session = button.dataset.session as typeof session;
    el("menu").dataset.session = session;
    el("multiplayer-options").hidden = session !== "multi";
    if (session === "multi") void lobbyBrowser.refresh();
    else lobbyBrowser.cancel();
    for (const option of document.querySelectorAll<HTMLButtonElement>("[data-offline-mode]")) {
      option.hidden = option.disabled = session === "multi";
    }
    if (session === "multi" && !isMatchMode(selectedMode))
      document.querySelector<HTMLButtonElement>('[data-mode="casual"]')!.click();
    document
      .querySelectorAll<HTMLButtonElement>("[data-session]")
      .forEach((node) => node.setAttribute("aria-pressed", String(node === button)));
  };
if (invitation.has("room") || invitedServer) {
  document.querySelector<HTMLButtonElement>('[data-session="multi"]')!.click();
  el("menu").dataset.page = "play";
}
const invitedMode = invitation.get("mode");
if (invitedMode === "competitive" || invitedMode === "deathmatch")
  document.querySelector<HTMLButtonElement>(`[data-mode="${invitedMode}"]`)!.click();
el("match-join").onclick = () => {
  room.focus();
  room.select();
};
room.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && session === "multi") void whenReady(() => el("play").click());
});
el("match-create").onclick = () => {
  void whenReady(() => {
    creating = true;
    el("match-status").textContent = "";
    void prepareMatchSelection();
  });
};
el("play").onclick = async () => {
  if (game.matchLoading) return;
  creating = false;
  if (session === "multi") {
    if (!validRoom(room.value)) {
      el("match-status").textContent = "Enter a six-digit lobby PIN, or create a lobby.";
      room.focus();
      return;
    }
    try {
      const { status, body: lobby } = await askServer(
        servers.value,
        `/lobbies/${room.value}`,
        "Finding lobby...",
      );
      if (status === 404) throw new Error("Lobby not found. Check the PIN and server.");
      if (!lobby) throw new Error("Server unavailable. Try the other server.");
      if (!isMatchMode(lobby.mode)) throw new Error("Incompatible server. Refresh and try again.");
      document.querySelector<HTMLButtonElement>(`[data-mode="${lobby.mode}"]`)!.click();
      if (!isMapId(lobby.map)) throw new Error("Incompatible server map. Refresh and try again.");
      chooseMap(lobby.map);
      el("match-status").textContent = "Lobby found. Select your team.";
    } catch (error) {
      showLookupError(error);
      return;
    }
  }
  void prepareMatchSelection();
};
type Rejoin = MapChangeDetail & { team: "t" | "ct" };
async function prepareMatchSelection(
  replayTeam?: "t" | "ct",
  rejoin?: Rejoin,
  nextMap: MapId = game.mapId,
) {
  if (game.matchLoading || document.getElementById("team-select")) return;
  const mode = rejoin?.mode ?? (replayTeam === undefined ? selectedMode : game.mode);
  const multiplayer = !!rejoin || (replayTeam === undefined && session === "multi");
  const create = !rejoin && creating;
  const lobbyVisibility = visibility.value === "public" ? "public" : "private";
  const endpoint = rejoin?.url ?? servers.value;
  const pin = rejoin?.room ?? room.value;
  const map = rejoin?.map ?? (replayTeam === undefined ? selectedMap : nextMap);
  if (multiplayer && create) {
    try {
      const { body: health } = await askServer(endpoint, "/healthz", "Contacting server...");
      if (!health) throw new Error("Server unavailable. Try the other server.");
      if (lobbyVisibility === "public" && health.publicLobbies !== true)
        throw new Error(
          "This server needs an update to create public lobbies. Choose Private or another server.",
        );
      if (mode === "deathmatch" && !health.modes?.includes?.("deathmatch"))
        throw new Error("This server needs an update to host Deathmatch. Choose another server.");
      if (!Array.isArray(health.maps) || !health.maps.includes(map))
        throw new Error(
          "This server does not have the selected map. Choose another map or server.",
        );
    } catch (error) {
      showLookupError(error);
      return;
    }
    el("match-status").textContent = "";
  }
  const loader = openMatchLoading(mode, map, multiplayer);
  // Team selection and round-start cues begin only after preparation succeeds.
  game.soundscape.playMusic(null);
  let selector: ReturnType<typeof prepareTeamSelector> | undefined;
  game.matchLoading = true;
  setAssetCacheMatchActive(true);
  const enter = (team: "t" | "ct") => {
    game.setTeam(team, false);
    game.keys.clear();
    game.firing = false;
    game.accumulator = 0;
    game.last = performance.now();
    leaveConfirm.classList.add("hidden");
    game.start(mode, { bots: !multiplayer });
    el("scoreboard-lobby").hidden = !multiplayer;
    if (multiplayer && game.active && isMatchMode(mode)) {
      el("lobby-pin").textContent = "CONNECTING...";
      el("lobby-server").textContent = new URL(endpoint).hostname;
      game.network = new MultiplayerMatch(game, endpoint, pin, create, mode, lobbyVisibility);
    }
  };
  const cancelPreview = () => selector?.close();
  loader.signal.addEventListener("abort", cancelPreview, { once: true });
  try {
    await loader.stage(`Preparing ${MAPS[map].name}...`, 0);
    await game.prepareMatch(mode, !multiplayer, loader.signal, map);
    await loader.stage("Preparing the match...", 1);
    if (replayTeam === undefined && !rejoin) {
      selector = prepareTeamSelector(enter, mode === "competitive" ? 5 : 10, game);
      await selector.ready;
    }
    await loader.stage("Ready", 3);
    loader.close();
    game.matchLoading = false;
    if (rejoin) enter(rejoin.team);
    else if (replayTeam !== undefined) enter(replayTeam);
    else selector!.show();
  } catch (error) {
    selector?.close();
    game.menu();
    if (loader.signal.aborted) {
      loader.close();
      el("home-play").focus();
    } else {
      console.error("Match preparation failed", error);
      loader.error();
    }
  } finally {
    loader.signal.removeEventListener("abort", cancelPreview);
    game.matchLoading = false;
  }
}

// Online lobbies move to the voted map after each match: load it and rejoin
// the same PIN on the same side without reopening team selection.
window.addEventListener("cs2go-map-change", (event) => {
  const detail = (event as CustomEvent<MapChangeDetail>).detail;
  const team = game.team;
  pauseSelector?.close();
  game.menu();
  document.querySelector<HTMLButtonElement>(`[data-mode="${detail.mode}"]`)!.click();
  chooseMap(detail.map);
  room.value = detail.room;
  el("match-status").textContent = `Loading the next map: ${MAPS[detail.map].name}...`;
  void prepareMatchSelection(undefined, { ...detail, team });
});

let pauseSelector: ReturnType<typeof prepareTeamSelector> | undefined;
el("resume").onclick = () => {
  pauseSelector?.close();
  void game.lock();
};
el("pause-teams").onclick = async () => {
  if (!game.active || game.matchLoading || document.getElementById("team-select")) return;
  const button = el("pause-teams") as HTMLButtonElement;
  button.disabled = true;
  let selector: ReturnType<typeof prepareTeamSelector> | undefined;
  try {
    selector = pauseSelector = prepareTeamSelector(
      (team) => {
        game.switchTeam(team);
        void game.lock();
      },
      game.teamSize,
      game,
    );
    await selector.ready;
    if (game.active && !game.locked) selector.show();
    else selector.close();
  } catch (error) {
    selector?.close();
    if ((error as Error).name === "AbortError") return;
    console.error("Team selection failed", error);
    game.notices.showAlert("Could not open team selection. Try again.");
  } finally {
    button.disabled = false;
  }
};
const leaveConfirm = el("leave-confirm");
const closeLeaveConfirm = () => {
  leaveConfirm.classList.add("hidden");
  el("leave").focus();
};
el("leave").onclick = () => {
  leaveConfirm.classList.remove("hidden");
  el("leave-no").focus();
};
el("leave-no").onclick = closeLeaveConfirm;
el("leave-yes").onclick = () => {
  leaveConfirm.classList.add("hidden");
  game.menu();
};
leaveConfirm.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeLeaveConfirm();
  } else if (event.key === "Tab") {
    const first = el("leave-yes");
    const last = el("leave-no");
    if (document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
});
el("result-menu").onclick = () => game.menu();
el("again").onclick = () => game.nextMap(game.mapId);
game.nextMap = (map) => {
  game.endMatch?.close();
  chooseMap(map);
  void prepareMatchSelection(game.team, undefined, map);
};
game.matchVote = setupMatchVote(game, (map) => {
  game.menu();
  game.nextMap(map);
});
el("settings-button").onclick = () => {
  const team = el("agent-team") as HTMLSelectElement;
  team.value = game.team;
  team.disabled = game.active;
  el("settings").classList.remove("hidden");
  (el("settings").querySelector('[role="tab"][aria-selected="true"]') as HTMLElement).focus();
};
el("close-settings").onclick = () => saveAndCloseSettings(game);
el("close-loadout").onclick = () => {
  el("loadout").classList.add("hidden");
  void game.lock();
};
document.addEventListener(
  "mousedown",
  (event) => {
    if (event.button !== 2 || el("loadout").classList.contains("hidden")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    el("close-loadout").click();
  },
  { capture: true },
);
document.querySelectorAll<HTMLButtonElement>("[data-weapon]").forEach(
  (b) =>
    (b.onclick = (event) => {
      const drop = event.metaKey || event.ctrlKey;
      if (!game.buy(Number(b.dataset.weapon), drop)) return;
      if (drop) return;
      el("loadout").classList.add("hidden");
      void game.lock();
    }),
);
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-equipment]"))
  button.onclick = () => {
    game.buyEquipment(button.dataset.equipment as "kevlar" | "helmet" | "kit");
  };
document.addEventListener("keydown", (event) => {
  if (event.code === "Escape" && !el("settings").classList.contains("hidden")) {
    event.preventDefault();
    el("close-settings").click();
    return;
  }
  if (event.code === "Escape" && !el("skin-menu").classList.contains("hidden")) {
    event.preventDefault();
    el("skin-menu").classList.add("hidden");
    return;
  }
  if (event.code === "Escape" && document.getElementById("loadout-editor")) {
    event.preventDefault();
    game.groundInventory.closeLoadout();
    return;
  }
  if (event.code === "Escape" && !el("loadout").classList.contains("hidden")) {
    event.preventDefault();
    el("close-loadout").click();
  }
});
