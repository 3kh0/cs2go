import { MAPS, type MapId } from "@cs2go/protocol";
import type { Game } from "./game";
import { assetUrl } from "./asset-url";
import { watchPreparationWork } from "./loading";
import { matchModeIcon } from "./match-modes";
import { openLoadingSlides } from "./match-loading-slides";
const bombMission = `Bomb Scenario Mission

Buy new weapons at the beginning
of each round with money earned.

Settings:`;
// SFUI_Rules_*_Loading from CS2's csgo_english.txt; practice is ours
const briefings = {
  casual: `${bombMission}
· Friendly fire is OFF
· Team collision is OFF
· 50% kill reward amounts`,
  competitive: `${bombMission}
· Friendly fire is ON
· Team collision is ON
· Armor and defuse kits are
  purchasable`,
  deathmatch: `All weapons are free and selectable
for a time after spawning.

Win the match by having the highest
score when the round time ends.

Settings:
· Shoot everything that moves
· All players are valid targets
· Instant random respawn
· 10 minute match length`,
  practice: `Practice movement and weapon handling
against stationary targets.

Settings:
· No round timer
· Unlimited reserve ammunition`,
};
// LoadingProgress_CSFunLoading* from csgo_english.txt
const loadingLines = [
  "Aligning headshots",
  "Reloading magazines",
  "Priming grenades",
  "Filling molotovs",
  "Stocking ammo",
  "Gathering bullets",
  "Dusting off armor",
  "Repairing helmets",
  "Locking and loading",
  "Lining up smokes",
  "Recoil compensating",
  "Equipping loadouts",
  "Spray transferring",
  "Calculating sightlines",
  "Securing positions",
  "Counting entry frags",
  "Preparing to clutch",
  "Analyzing flickshots",
  "Marking bombsites",
  "Calibrating sniper scopes",
  "Counter-strafing",
  "Practicing bunny-hops",
  "Going sneaky-beaky-like",
  "Holding an angle",
  "Calling strats",
  "Hatching chickens",
  "Rushing B",
  "Peeking mid",
  "Picking up shell casings",
  "Adjusting crosshairs",
  "Inspecting weapons",
  "Closing squeaky doors",
];
const LINE_SECONDS = 4;

export function openMatchLoading(
  mode: Parameters<Game["start"]>[0] = "casual",
  map: MapId = "dust2",
  online = false,
) {
  const name = MAPS[map].name;
  const title = {
    casual: "Casual",
    competitive: "Competitive",
    deathmatch: "Deathmatch",
    practice: "Practice",
  }[mode];
  const icon = matchModeIcon(mode);
  // the match server collides teammates in every mode
  const briefing = online
    ? briefings[mode].replace("Team collision is OFF", "Team collision is ON")
    : briefings[mode];
  const menu = document.getElementById("menu")!;
  const overlay = document.createElement("section");
  const controller = new AbortController();
  overlay.id = "match-loading";
  overlay.dataset.map = map;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "match-loading-title");
  overlay.setAttribute("aria-busy", "true");
  overlay.innerHTML = `<div class="match-loading-scenery" aria-hidden="true"></div><aside class="match-loading-panel"><div class="match-loading-content"><img class="map-badge" src="${assetUrl(`/ui/home/${map}-emblem.svg`)}" alt=""><span class="match-loading-map">${name}</span><h1 id="match-loading-title">${icon ? `<img src="${assetUrl(icon)}" alt="">` : ""}${title}</h1></div><p class="match-loading-brief">${briefing}</p><footer class="match-loading-footer"><div class="match-loading-progress"><p role="status" aria-live="polite">Preparing ${name}...</p><progress aria-label="Match preparation"></progress></div><button class="text-button" type="button">CANCEL · ESC</button></footer></aside>`;
  const status = overlay.querySelector<HTMLElement>('[role="status"]')!;
  const progress = overlay.querySelector("progress")!;
  const button = overlay.querySelector("button")!;
  menu.inert = true;
  document.getElementById("app")!.append(overlay);
  button.focus();
  const closeSlides = openLoadingSlides(
    overlay.querySelector<HTMLElement>(".match-loading-scenery")!,
    map,
  );
  let closed = false,
    hadLock = false,
    failed = false;
  let updateFrame = 0,
    ready = false;
  const opened = performance.now();
  const firstLine = Math.floor(Math.random() * loadingLines.length);
  const stopWork = watchPreparationWork((kind, completed, total) => {
    if (closed || failed || ready || controller.signal.aborted) return;
    cancelAnimationFrame(updateFrame);
    updateFrame = requestAnimationFrame(() => {
      updateFrame = 0;
      if (closed || failed || ready || controller.signal.aborted) return;
      const label = {
        resources: "Loading resources",
        graphics: "Preparing graphics",
        textures: "Uploading textures",
        processing: "Preparing map data",
      }[kind];
      const line = Math.floor((performance.now() - opened) / 1000 / LINE_SECONDS) + firstLine;
      const text =
        kind === "graphics" && completed < total
          ? `Compiling ${total - completed} shader${total - completed === 1 ? "" : "s"}...`
          : `${loadingLines[line % loadingLines.length]}...`;
      if (status.textContent !== text) status.textContent = text;
      progress.setAttribute("aria-label", label);
      progress.max = total;
      if (completed > 0 && completed < total) progress.value = completed;
      else progress.removeAttribute("value");
    });
  });
  const stopProgress = () => {
    stopWork();
    cancelAnimationFrame(updateFrame);
    updateFrame = 0;
  };
  const cancel = () => {
    if (failed) {
      close();
      document.getElementById("home-play")?.focus();
      return;
    }
    if (controller.signal.aborted) return;
    stopProgress();
    controller.abort();
    status.textContent = "Returning to the menu...";
    button.disabled = true;
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
    if (event.key === "Tab") {
      event.preventDefault();
      button.focus();
    }
    event.stopPropagation();
  };
  const pointerlock = () => {
    if (failed) return;
    if (document.pointerLockElement) hadLock = true;
    else if (hadLock) cancel();
  };
  button.onclick = cancel;
  document.addEventListener("keydown", keydown, true);
  document.addEventListener("pointerlockchange", pointerlock);
  const close = () => {
    if (closed) return;
    closed = true;
    closeSlides();
    stopProgress();
    document.removeEventListener("keydown", keydown, true);
    document.removeEventListener("pointerlockchange", pointerlock);
    overlay.remove();
    menu.inert = false;
  };
  return {
    signal: controller.signal,
    // Two animation frames allow the new overlay/status to actually paint before
    // the next preparation stage submits CPU/GPU work.
    async stage(label: string, completed: number) {
      controller.signal.throwIfAborted();
      cancelAnimationFrame(updateFrame);
      ready = completed === 3;
      status.textContent = label;
      progress.setAttribute("aria-label", "Match preparation");
      if (ready) {
        progress.max = 1;
        progress.value = 1;
      } else progress.removeAttribute("value");
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      controller.signal.throwIfAborted();
    },
    close,
    error() {
      failed = true;
      stopProgress();
      overlay.setAttribute("aria-busy", "false");
      status.textContent = "The match could not be prepared. Return to the menu and try again.";
      button.disabled = false;
      button.textContent = "BACK TO MENU";
      button.onclick = () => {
        close();
        document.getElementById("home-play")?.focus();
      };
      button.focus();
    },
  };
}
