import { assetUrl } from "./asset-url";
import {
  matchesSearch,
  searchMarkup,
  searchToggleMarkup,
  setupInventorySearch,
  sortMarkup,
} from "./inventory-search";
import type { Game } from "./game";
import { loadMusicKits, musicEventLabels, type MusicKit } from "./music-kits";
import { addCosmetic, ownsCosmetic } from "./owned-cosmetics";
import { setItemMenu } from "./item-menu";
import { addNewItem } from "./new-items";
import { beginInspect, endInspect } from "./pending-inspect";
import {
  inspectButton,
  markAdded,
  resetGet,
  sceneryMarkup,
  setupScenery,
  shrinkText,
} from "./inspect-bar";

/** Inventory actions and the native-style, streamed music inspection view. */
export function setupMusicKitMenu(game: Game, closeCosmetics: () => void) {
  const overlay = document.getElementById("skin-menu")!;
  const dialog = document.createElement("section");
  dialog.id = "music-kit-menu";
  dialog.className = "skin-dialog";
  dialog.setAttribute("aria-label", "Music kits");
  dialog.innerHTML = `<nav class="inventory-sections" aria-label="Store category">${searchToggleMarkup("music-kit-search-toggle")}<button id="music-kit-weapons" type="button">WEAPONS</button><button id="music-kit-agents" type="button">AGENTS</button><button id="music-kit-gloves" type="button">GLOVES</button><button type="button" aria-current="page">MUSIC KITS</button><button type="button" id="music-kit-containers">CONTAINERS</button></nav>
  <div class="inventory-toolbar"><span id="music-kit-status" role="status" aria-live="polite"></span>${searchMarkup("music-kit-search", "Search music kits")}${sortMarkup("music-kit-sort", ["newest", "name"])}</div>
  <div id="music-kit-items" class="inventory-grid" role="group" aria-label="Available music kits"></div>
  <section id="music-kit-inspect" class="inspect-panel" role="dialog" aria-modal="true" aria-labelledby="music-kit-name" hidden>
    <div id="music-kit-stage" class="inspect-stage" tabindex="0" role="img" aria-label="3D music kit. Drag to rotate; arrow keys rotate; Home resets."><span id="music-kit-model-status" role="status"></span></div>
    <div class="inspect-heading" style="--item-rarity:#4b69ff"><div class="inspect-heading-text"><h3 id="music-kit-name"></h3></div></div>
    <div class="inspect-description"><p>This Music Kit will replace all of the music in the game.<br>It also includes an MVP Anthem that plays when you are MVP.</p><p>The Music Kit replaces the following music:<br>- Main Menu<br>- Round Start and End<br>- Map Objective<br>- Ten Second Warning<br>- Death Camera<br>- MVP Anthem</p><p id="music-kit-description"></p></div>
    <div class="inspect-bar">
      <div class="inspect-tracks">${inspectButton("music-kit-audio", "/models/music-kit/audio.svg", "Preview music tracks", 'aria-expanded="false" aria-controls="music-kit-tracks"')}<div id="music-kit-tracks" class="item-menu inspect-options" role="menu" aria-label="Music events and tracks" hidden></div></div>
      ${sceneryMarkup("music-kit-scenery")}
      <p id="music-kit-playing" class="inspect-status" role="status" aria-live="polite"></p>
      <button id="get-music-kit" class="inspect-get" type="button">GET</button>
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
  const setStatus = (text: string, quiet = false) => {
    status.classList.toggle("visually-hidden", quiet);
    status.textContent = text;
  };
  const playing = get("music-kit-playing");
  const inspect = get("music-kit-inspect");
  const audioButton = get<HTMLButtonElement>("music-kit-audio");
  const title = get("music-kit-name");
  const obtain = get<HTMLButtonElement>("get-music-kit");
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
  let selected: MusicKit | undefined;
  let loading: Promise<void> | undefined;
  /** Set while a kit from the inventory is inspected, and runs when that ends. */
  let shown: ((failed?: boolean) => void) | undefined;
  let previewLoad: Promise<void> | undefined;
  let generation = 0;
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
    const have = !!selected && ownsCosmetic("music", selected.id);
    obtain.hidden = !!shown;
    resetGet(obtain, have);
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
    setStatus("");
  }
  function cancelShow() {
    cancelPreparation();
    shown = undefined;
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
  function closeInspect(focus = true, failed = false) {
    cancelPreparation();
    endInspect(cancelShow);
    inspect.hidden = true;
    delete overlay.dataset.musicInspect;
    closeTracks();
    scenery.close();
    player.stopPreview();
    game.musicKitPreview?.hide();
    playing.textContent = "";
    if (shown) {
      const closed = shown;
      shown = undefined;
      delete overlay.dataset.musicKits;
      closed(failed);
    } else if (focus && selected)
      items.querySelector<HTMLButtonElement>(`[data-music-kit="${selected.id}"]`)?.focus();
  }
  async function inspectKit(kit: MusicKit, closed?: (failed?: boolean) => void) {
    beginInspect(cancelShow);
    cancelPreparation();
    shown = closed;
    selected = kit;
    const token = generation;
    setStatus("Loading music kit...");
    try {
      await prepare(kit);
      if (token !== generation || overlay.classList.contains("hidden")) return;
      if (shown) overlay.dataset.musicKits = "true";
      if (!isOpen()) return;
      endInspect(cancelShow);
      inspect.hidden = false;
      overlay.dataset.musicInspect = "true";
      state();
      await game.musicKitPreview!.show(game.renderer, kit.id);
      if (token !== generation || !isOpen()) return;
    } catch {
      if (token !== generation) return;
      const fromInventory = !!shown;
      closeInspect(true, true);
      if (!fromInventory) setStatus("The 3D music kit could not load. Inspect again to retry.");
      return;
    }
    setStatus("");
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
  function list() {
    const listed = kits.filter((kit) =>
      matchesSearch(`Music Kit ${kit.name} ${kit.artist ?? ""}`, search.value),
    );
    // the catalog lists the kits from the oldest
    if (sort.value === "newest") listed.reverse();
    else listed.sort((a, b) => a.name.localeCompare(b.name));
    items.replaceChildren();
    for (const kit of listed) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "inventory-tile";
      card.style.setProperty("--item-rarity", "#4b69ff");
      card.dataset.musicKit = kit.id;
      card.setAttribute("aria-label", kit.name);
      card.innerHTML = `<div class="inventory-item-art"><img loading="lazy" decoding="async" alt=""></div><b>Music Kit</b><span></span>`;
      card.querySelector("img")!.src = assetUrl(kit.image);
      card.querySelector("span")!.textContent = kit.name;
      setItemMenu(overlay, card, [["Inspect", () => void inspectKit(kit)]]);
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
      setStatus("Loading music kits...");
      loading ??= loadMusicKits()
        .then((catalog) => {
          kits = catalog.kits.filter((kit) => kit.id !== catalog.defaultKitId);
          if (!kits.length) throw new Error("No music kits are available.");
          list();
          setStatus("");
        })
        .finally(() => {
          loading = undefined;
        });
      try {
        await loading;
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Music kits could not load.");
      }
    } else list();
  }
  const returnTo = (id: string) => {
    closeInspect(false);
    delete overlay.dataset.musicKits;
    document.getElementById(id)!.click();
  };
  get("music-kit-weapons").onclick = () => returnTo("inventory-everything");
  get("music-kit-agents").onclick = () => returnTo("inventory-agents");
  get("music-kit-gloves").onclick = () => returnTo("inventory-gloves");
  get("music-kit-containers").onclick = () => returnTo("inventory-containers");
  obtain.onclick = () => {
    if (!selected || shown || obtain.dataset.added !== undefined) return;
    const { id, name } = selected;
    const taken = { kind: "music" as const, id, wear: 0, seed: 0 };
    addCosmetic(taken);
    addNewItem(taken);
    markAdded(obtain, state);
    setStatus(`Music Kit | ${name} added to your inventory.`, true);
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
  // Capture Escape before the shared Inventory handler so nested menus close first.
  dialog.addEventListener(
    "keydown",
    (event) => {
      const popup = tracks.hidden ? undefined : tracks;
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
    if (!audioButton.parentElement!.contains(target)) closeTracks();
  });
  player.addEventListener("change", state);
  player.addEventListener("error", () => {
    if (isOpen() && player.previewing)
      playing.textContent = "This track could not play. Please try another.";
  });
  new MutationObserver(() => {
    if (!isOpen() && !inspect.hidden) closeInspect(false);
  }).observe(overlay, { attributes: true, attributeFilter: ["class", "data-music-kits"] });
  document.addEventListener("cs2go-store-page", (event) => {
    if ((event as CustomEvent<unknown>).detail === "music") void open();
    else delete overlay.dataset.musicKits;
  });
  return {
    /** Shows a kit from the inventory. */
    async inspect(id: string, closed: (failed?: boolean) => void) {
      beginInspect(cancelShow);
      const token = ++generation;
      const catalog = await loadMusicKits().catch(() => undefined);
      if (token !== generation) return;
      const kit = catalog?.kits.find((entry) => entry.id === id);
      if (kit) return inspectKit(kit, closed);
      endInspect(cancelShow);
      closed(true);
    },
  };
}
export type MusicKitMenu = ReturnType<typeof setupMusicKitMenu>;
