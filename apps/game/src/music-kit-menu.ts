import { assetUrl } from "./asset-url";
import {
  matchesSearch,
  searchMarkup,
  searchToggleMarkup,
  setupInventorySearch,
  sortMarkup,
} from "./inventory-search";
import type { Game } from "./game";
import { defaultMusicKitId, loadMusicKits, musicEventLabels, type MusicKit } from "./music-kits";
import { inspectButton, placeMenu, sceneryMarkup, setupScenery, shrinkText } from "./inspect-bar";

/** Inventory actions and the native-style, streamed music inspection view. */
export function setupMusicKitMenu(game: Game, closeCosmetics: () => void) {
  const overlay = document.getElementById("skin-menu")!;
  const dialog = document.createElement("section");
  dialog.id = "music-kit-menu";
  dialog.className = "skin-dialog";
  dialog.setAttribute("aria-label", "Music kits");
  dialog.innerHTML = `<nav class="inventory-sections" aria-label="Inventory category">${searchToggleMarkup("music-kit-search-toggle")}<button id="music-kit-weapons" type="button">EVERYTHING</button><button id="music-kit-agents" type="button">AGENTS</button><button id="music-kit-gloves" type="button">GLOVES</button><button type="button" aria-current="page">MUSIC KITS</button><button type="button" id="music-kit-containers">CONTAINERS</button></nav>
  <div class="inventory-toolbar"><span id="music-kit-status" role="status" aria-live="polite"></span>${searchMarkup("music-kit-search", "Search music kits")}${sortMarkup("music-kit-sort", ["newest", "name", "equipped"])}</div>
  <div id="music-kit-items" class="inventory-grid" role="group" aria-label="Available music kits"></div>
  <div id="music-kit-context" class="item-menu" role="menu" aria-label="Music kit actions" hidden><button id="inspect-music-kit" type="button" role="menuitem">Inspect</button><div class="item-menu-separator"></div><button id="equip-music-kit" type="button" role="menuitem">Equip Music Kit</button></div>
  <section id="music-kit-inspect" class="inspect-panel" role="dialog" aria-modal="true" aria-labelledby="music-kit-name" hidden>
    <div id="music-kit-stage" class="inspect-stage" tabindex="0" role="img" aria-label="3D music kit. Drag to rotate; arrow keys rotate; Home resets."><span id="music-kit-model-status" role="status"></span></div>
    <div class="inspect-heading" style="--item-rarity:#4b69ff"><div class="inspect-heading-text"><h3 id="music-kit-name"></h3></div></div>
    <div class="inspect-description"><p>This Music Kit will replace all of the music in the game.<br>It also includes an MVP Anthem that plays when you are MVP.</p><p>The Music Kit replaces the following music:<br>- Main Menu<br>- Round Start and End<br>- Map Objective<br>- Ten Second Warning<br>- Death Camera<br>- MVP Anthem</p><p id="music-kit-description"></p></div>
    <div class="inspect-bar">
      <div class="inspect-tracks">${inspectButton("music-kit-audio", "/models/music-kit/audio.svg", "Preview music tracks", 'aria-expanded="false" aria-controls="music-kit-tracks"')}<div id="music-kit-tracks" class="item-menu inspect-options" role="menu" aria-label="Music events and tracks" hidden></div></div>
      ${sceneryMarkup("music-kit-scenery")}
      <p id="music-kit-playing" class="inspect-status" role="status" aria-live="polite"></p>
      <button id="close-music-kit-inspect" class="inspect-close" type="button">CLOSE</button>
    </div>
  </section>`;
  overlay.append(dialog);
  const get = <E extends HTMLElement>(id: string) => dialog.querySelector<E>(`#${id}`)!;
  const player = game.soundscape.musicKits;
  const items = get("music-kit-items");
  const tracks = get("music-kit-tracks");
  const search = get<HTMLInputElement>("music-kit-search");
  const sort = get<HTMLSelectElement>("music-kit-sort");
  const status = get("music-kit-status");
  const playing = get("music-kit-playing");
  const context = get("music-kit-context");
  const inspect = get("music-kit-inspect");
  const audioButton = get<HTMLButtonElement>("music-kit-audio");
  const title = get("music-kit-name");
  const equip = get<HTMLButtonElement>("equip-music-kit");
  const inspectAction = get<HTMLButtonElement>("inspect-music-kit");
  const scenery = setupScenery(
    get<HTMLButtonElement>("music-kit-scenery"),
    () => game,
    () => game.musicKitPreview!.changeScenery(game.renderer),
  );
  const searchToggle = get("music-kit-search-toggle");
  const finder = setupInventorySearch(dialog, items);
  function setSearch(open: boolean) {
    const listed = !search.value;
    finder.setOpen(open);
    if (!listed) list();
  }
  searchToggle.onclick = () => setSearch(!finder.isOpen());
  let kits: MusicKit[] = [];
  let defaultId = "";
  let selected: MusicKit | undefined;
  let loading: Promise<void> | undefined;
  let previewLoad: Promise<void> | undefined;
  let generation = 0;
  const equippedId = () => (player.kitId === defaultMusicKitId ? defaultId : player.kitId);
  const isOpen = () =>
    overlay.dataset.musicKits === "true" && !overlay.classList.contains("hidden");
  const fitTitle = () => {
    if (!inspect.hidden && isOpen()) shrinkText(title);
  };
  new ResizeObserver(fitTitle).observe(overlay);
  function closeTracks() {
    tracks.hidden = true;
    audioButton.setAttribute("aria-expanded", "false");
  }
  function state() {
    equip.hidden = !selected || selected.id === equippedId();
    for (const card of items.querySelectorAll<HTMLButtonElement>("[data-music-kit]"))
      card.dataset.equipped = card.dataset.musicKit === equippedId() ? "any" : "";
    for (const button of tracks.querySelectorAll<HTMLButtonElement>("[data-music-event]")) {
      const active = player.previewing;
      button.setAttribute(
        "aria-pressed",
        String(
          !!active &&
            active.kitId === selected?.id &&
            active.event === button.dataset.musicEvent &&
            active.track === Number(button.dataset.musicTrack),
        ),
      );
    }
  }
  function play(kit: MusicKit, event: string, index = 0) {
    game.ensureAudio();
    player.preview(kit, event, index);
    const count = kit.events[event]?.tracks.length ?? kit.extraTracks?.length ?? 1;
    playing.textContent = `${musicEventLabels[event] ?? event}${count > 1 ? ` - ${index + 1}` : ""}`;
    state();
  }
  function cancelPreparation() {
    generation++;
    if (context.getAttribute("aria-busy") === "true") status.textContent = "";
    context.removeAttribute("aria-busy");
    inspectAction.disabled = false;
    inspectAction.removeAttribute("aria-disabled");
  }
  function prepare(kit: MusicKit) {
    previewLoad ??= import("./music-kit-preview")
      .then(({ MusicKitPreview }) => {
        game.musicKitPreview = new MusicKitPreview(get("music-kit-stage"));
      })
      .catch((error: unknown) => {
        previewLoad = undefined;
        throw error;
      });
    return previewLoad.then(() => game.musicKitPreview!.prepare(game.renderer, kit.id));
  }
  function closeInspect(focus = true) {
    cancelPreparation();
    inspect.hidden = true;
    delete overlay.dataset.musicInspect;
    closeTracks();
    scenery.close();
    player.stopPreview();
    game.musicKitPreview?.hide();
    playing.textContent = "";
    if (focus && selected)
      items.querySelector<HTMLButtonElement>(`[data-music-kit="${selected.id}"]`)?.focus();
  }
  async function inspectSelected() {
    if (!selected) return;
    if (context.getAttribute("aria-busy") === "true") return;
    const kit = selected;
    const token = ++generation;
    context.setAttribute("aria-busy", "true");
    // Keep keyboard focus inside the popup so Escape cancels only this action.
    inspectAction.setAttribute("aria-disabled", "true");
    status.textContent = "Loading music kit...";
    try {
      await prepare(kit);
      if (token !== generation || !isOpen() || context.hidden || selected?.id !== kit.id) return;
      await game.musicKitPreview!.show(game.renderer, kit.id);
      if (token !== generation || !isOpen()) return;
    } catch {
      if (token === generation)
        status.textContent = "The 3D music kit could not load. Inspect again to retry.";
      return;
    } finally {
      if (token === generation) {
        context.removeAttribute("aria-busy");
        inspectAction.disabled = false;
        inspectAction.removeAttribute("aria-disabled");
      }
    }
    status.textContent = "";
    context.hidden = true;
    inspect.hidden = false;
    overlay.dataset.musicInspect = "true";
    title.textContent = `Music Kit | ${kit.name}`;
    fitTitle();
    get("music-kit-description").textContent = (kit.description ?? "")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/?(?:i|b|font)(?:\s[^>]*)?>/gi, "");
    tracks.replaceChildren();
    const events = { ...kit.events };
    if (kit.extraTracks?.length) events.extra = { tracks: kit.extraTracks };
    for (const [event, cue] of Object.entries(events)) {
      cue.tracks.forEach((_, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.dataset.musicEvent = event;
        button.dataset.musicTrack = String(index);
        button.textContent = `${musicEventLabels[event] ?? event}${cue.tracks.length > 1 ? ` - ${index + 1}` : ""}`;
        button.onclick = () => {
          play(kit, event, index);
          closeTracks();
          audioButton.focus();
        };
        tracks.append(button);
      });
    }
    play(kit, "menu");
    get("music-kit-stage").focus();
    get("music-kit-model-status").textContent = "";
  }
  function choose(kit: MusicKit, card: HTMLButtonElement, event?: MouseEvent) {
    cancelPreparation();
    selected = kit;
    status.textContent = "";
    void prepare(kit).catch(() => {});
    state();
    placeMenu(context, overlay, card, event);
    get("inspect-music-kit").focus();
  }
  function list() {
    context.hidden = true;
    const listed = kits.filter((kit) =>
      matchesSearch(`Music Kit ${kit.name} ${kit.artist ?? ""}`, search.value),
    );
    // the catalog lists the kits from the oldest
    if (sort.value === "newest") listed.reverse();
    else listed.sort((a, b) => a.name.localeCompare(b.name));
    if (sort.value === "equipped")
      listed.sort((a, b) => Number(b.id === equippedId()) - Number(a.id === equippedId()));
    items.replaceChildren();
    for (const kit of listed) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "inventory-tile";
      card.style.setProperty("--item-rarity", "#4b69ff");
      card.dataset.musicKit = kit.id;
      card.setAttribute("aria-label", kit.name);
      card.setAttribute("aria-haspopup", "menu");
      card.innerHTML = `<div class="inventory-item-art"><img loading="lazy" decoding="async" alt=""><div class="item-dots"><i data-dot="any"></i></div></div><b>Music Kit</b><span></span>`;
      card.querySelector("img")!.src = assetUrl(kit.image);
      card.querySelector("span")!.textContent = kit.name;
      card.onclick = (event) => choose(kit, card, event.detail ? event : undefined);
      card.oncontextmenu = (event) => {
        event.preventDefault();
        choose(kit, card, event);
      };
      items.append(card);
    }
    if (!items.childElementCount) items.textContent = "No matching music kits.";
    state();
  }
  async function open() {
    closeCosmetics();
    overlay.dataset.musicKits = "true";
    delete overlay.dataset.inspect;
    overlay.classList.remove("hidden");
    setSearch(false);
    searchToggle.focus();
    if (!kits.length) {
      status.textContent = "Loading music kits...";
      loading ??= loadMusicKits()
        .then((catalog) => {
          kits = catalog.kits;
          if (!kits.length) throw new Error("No music kits are available.");
          defaultId = catalog.defaultKitId;
          list();
          status.textContent = "";
        })
        .finally(() => {
          loading = undefined;
        });
      try {
        await loading;
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : "Music kits could not load.";
      }
    } else list();
  }
  const returnTo = (id: string) => {
    closeInspect(false);
    context.hidden = true;
    delete overlay.dataset.musicKits;
    document.getElementById(id)?.click();
  };
  get("music-kit-weapons").onclick = () => {
    returnTo("skins-button");
    document.getElementById("inventory-everything")!.click();
  };
  get("music-kit-agents").onclick = () => returnTo("inventory-agents");
  get("music-kit-gloves").onclick = () => returnTo("inventory-gloves");
  get("music-kit-containers").onclick = () => returnTo("inventory-containers");
  get("inspect-music-kit").onclick = () => {
    void inspectSelected();
  };
  get("close-music-kit-inspect").onclick = () => closeInspect();
  audioButton.onclick = () => {
    const opening = tracks.hidden;
    closeTracks();
    tracks.hidden = !opening;
    audioButton.setAttribute("aria-expanded", String(opening));
    if (opening) tracks.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus();
  };
  sort.onchange = search.oninput = () => {
    cancelPreparation();
    list();
  };
  equip.onclick = async () => {
    if (!selected) return;
    cancelPreparation();
    equip.disabled = true;
    try {
      await player.setKit(selected.id);
      status.textContent = `${selected.name} equipped.`;
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : "This music kit could not load.";
    }
    equip.disabled = false;
    context.hidden = true;
    state();
  };
  // Capture Escape before the shared Inventory handler so nested menus close first.
  dialog.addEventListener(
    "keydown",
    (event) => {
      const popup = !tracks.hidden ? tracks : !context.hidden ? context : undefined;
      if (popup && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        const buttons = [...popup.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key !== "Escape") return;
      if (!tracks.hidden) {
        closeTracks();
        audioButton.focus();
      } else if (!context.hidden) {
        cancelPreparation();
        context.hidden = true;
        if (selected)
          items.querySelector<HTMLButtonElement>(`[data-music-kit="${selected.id}"]`)?.focus();
      } else if (scenery.dismiss()) {
        // only the scenery list was open
      } else if (!inspect.hidden) closeInspect();
      else if (finder.isOpen()) setSearch(false);
      else return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (!context.contains(target)) {
      if (context.getAttribute("aria-busy") === "true") cancelPreparation();
      context.hidden = true;
    }
    if (!audioButton.parentElement!.contains(target)) closeTracks();
  });
  player.addEventListener("change", state);
  player.addEventListener("error", () => {
    if (isOpen() && player.previewing)
      playing.textContent = "This track could not play. Please try another.";
  });
  new MutationObserver(() => {
    if (!isOpen()) {
      context.hidden = true;
      closeInspect(false);
    }
  }).observe(overlay, { attributes: true, attributeFilter: ["class", "data-music-kits"] });
  for (const id of ["inventory-music-kits", "cosmetic-music-kits"])
    document.getElementById(id)!.onclick = () => {
      void open();
    };
  return {
    /** Opens the music kits page on one kit's inspect view. */
    async inspect(id: string) {
      await open();
      const kit = kits.find((entry) => entry.id === id);
      const card = items.querySelector<HTMLButtonElement>(`[data-music-kit="${id}"]`);
      if (!kit || !card) return;
      choose(kit, card);
      await inspectSelected();
    },
  };
}
export type MusicKitMenu = ReturnType<typeof setupMusicKitMenu>;
