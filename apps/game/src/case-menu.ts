import "./case-menu.css";
import { assetUrl } from "./asset-url";
import { loadAudioFile } from "./audio-bank";
import {
  caseItem,
  caseItemName,
  caseRarities,
  CaseStore,
  kilowatt,
  SCROLL_RESULT,
  SCROLL_TILES,
  scrollTiles,
  type CaseItem,
  type CasePull,
} from "./cases";
import { wearCondition } from "./cosmetic-wear";
import type { Game } from "./game";
import { placeMenu } from "./inspect-bar";
import { POPUP_MS, POPUP_SCALE, type SkinMenu } from "./skin-menu";
import type { SkinChoice } from "./skins";

// popup_capability_decodable.js _SetUpCaseOpeningScroll
const SCROLL_AT = 2;
const SCROLL_DELAY = 0.1;
const SCROLL_SECONDS = 6;
// fitted to 60 fps footage; the stylesheet's own curve is not what the game plays
const SCROLL_EASING = "cubic-bezier(0.355, 0.86, 0.706, 0.994)";
const TICKS = [
  0, 0.063, 0.125, 0.188, 0.25, 0.313, 0.375, 0.438, 0.5, 0.563, 0.625, 0.688, 0.75, 0.813, 0.875,
  0.938, 1, 1.063, 1.125, 1.188, 1.25, 1.313, 1.351, 1.375, 1.483, 1.62, 1.701, 1.786, 1.872, 2.003,
  2.154, 2.313, 2.466, 2.615, 2.773, 2.941, 3.104, 3.339, 3.63, 3.953, 4.385, 5.004,
];
const REDUCED_REVEAL = 0.6;
// the case has landed and nothing moves
const PRIME_AT = 1.5;
const LENS_WIDTH = 1440;
const MAX_AMOUNT = 20;

// soundevents/ui: event volumes
const sounds = {
  fall: 0.5,
  open: 0.5,
  ticker: 0.2,
  key: 0.4,
  "reveal-common": 0.3,
  "reveal-uncommon": 0.2,
  "reveal-rare": 0.3,
  "reveal-mythical": 0.3,
};
type Sound = keyof typeof sounds;
type Stage = "view" | "opening" | "scroll" | "result";
type Result = { item: CaseItem; choice: SkinChoice };

const image = (name: string) => assetUrl(`/cases/kilowatt/${name}.webp`);
const rarityOf = (item: CaseItem) => caseRarities[item.rarity];

function tile(tag: "button" | "div", art: string, name: string, detail: string, color: string) {
  const node = document.createElement(tag);
  if (node instanceof HTMLButtonElement) node.type = "button";
  node.className = "inventory-tile";
  node.style.setProperty("--item-rarity", color);
  node.innerHTML = `<div class="inventory-item-art"><img decoding="async" alt=""></div><b></b><span></span>`;
  node.querySelector("img")!.src = art;
  node.querySelector("b")!.textContent = name;
  node.querySelector("span")!.textContent = detail;
  return node;
}
const itemTile = (tag: "button" | "div", item: CaseItem) =>
  tile(tag, assetUrl(item.image), item.name, item.finish, rarityOf(item).color);

/** Case and key tiles in the inventory, and the page that opens a case. */
export function setupCaseMenu(game: Game, skins: SkinMenu) {
  let storage: Storage | undefined;
  try {
    storage = localStorage;
  } catch {
    /* keys and pulls last until the page closes */
  }
  const store = new CaseStore(storage);
  const receive = (pulls: readonly CasePull[]) =>
    skins.receive(
      pulls.flatMap(({ item, wear, seed, at }) => {
        const { weapon, skin } = caseItem(item)!;
        return weapon === null ? [] : [{ weapon, id: skin, wear, seed, at }];
      }),
    );
  receive(store.pulls.toReversed());
  const overlay = document.getElementById("skin-menu")!;
  const grid = document.getElementById("skin-grid")!;
  const tiles = document.createElement("div");
  tiles.id = "case-items";
  const context = document.createElement("div");
  context.id = "case-context";
  context.className = "item-menu";
  context.setAttribute("role", "menu");
  context.hidden = true;
  const page = document.createElement("section");
  page.id = "case-menu";
  page.setAttribute("role", "dialog");
  page.setAttribute("aria-modal", "true");
  page.setAttribute("aria-labelledby", "case-title");
  page.innerHTML = `<div id="case-stage" tabindex="0" role="img" aria-label="${kilowatt.name}. Drag or use the arrow keys to spin it; Home resets."><span id="case-loading" role="status"></span></div>
    <div id="case-heading"><h3 id="case-title">Unlock Container</h3><p>Unlock <b>${kilowatt.name}</b></p><p class="case-warning"><i style="--icon:url('${assetUrl("/ui/inspect/info.svg")}')"></i>This Container can only be opened once</p></div>
    <div id="case-scroll" aria-hidden="true"><div><div class="case-row case-row-outer"><div></div></div><div class="case-row case-row-lens"><div></div></div><i></i></div></div>
    <div id="case-result" role="status"></div>
    <div id="case-footer">
      <section id="case-contents" aria-label="Container contents">
        <h4>Open and receive one of the following</h4>
        <button type="button" id="case-inspect-items">INSPECT ITEMS</button>
        <div id="case-loot"></div>
      </section>
      <div class="inspect-bar">
        <img id="case-key-art" src="${image("key")}" alt="">
        <p id="case-key-text" role="status"></p>
        <label id="case-amount"><select id="case-key-amount" aria-label="Quantity">${Array.from({ length: MAX_AMOUNT }, (_, n) => `<option>${n + 1}</option>`).join("")}</select></label>
        <button type="button" id="case-get-keys" data-case-sound>GET KEY</button>
        <button type="button" id="case-unlock" data-case-sound><span>UNLOCK CONTAINER</span></button>
        <button type="button" id="close-case" class="inspect-close">CLOSE</button>
      </div>
    </div>`;
  overlay.append(page, context);
  const get = <E extends HTMLElement>(id: string) => page.querySelector<E>(`#${id}`)!;
  const amount = get<HTMLSelectElement>("case-key-amount");
  const loot = get("case-loot");
  const loading = get("case-loading");
  const result = get("case-result");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const timers = new Set<ReturnType<typeof setTimeout>>();
  const voices = new Set<AudioBufferSourceNode>();
  let scrolling: Animation[] = [];
  let leaving: Animation | undefined;
  let primed = false;
  let generation = 0;
  let pending: Result | undefined;
  let anchor = "case";
  let previewLoad: Promise<void> | undefined;
  let soundLoad: Promise<void> | undefined;

  const stage = () => (leaving ? undefined : (overlay.dataset.caseView as Stage | undefined));
  function setStage(next?: Stage) {
    if (next) overlay.dataset.caseView = next;
    else delete overlay.dataset.caseView;
  }
  function later(seconds: number, run: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, seconds * 1000);
    timers.add(timer);
  }
  function loadSounds() {
    soundLoad ??= Promise.all(
      (Object.keys(sounds) as Sound[]).map(async (name) =>
        game.soundscape.buffers.set(`case-${name}`, await loadAudioFile(`/cases/${name}.ogg`)),
      ),
    )
      .then(() => {})
      .catch(() => {
        // an opening works without sound, and the next page tries again
        soundLoad = undefined;
      });
    return soundLoad;
  }
  function play(name: Sound) {
    game.ensureAudio();
    const voice = game.soundscape.play(`case-${name}`, false, "sand", undefined, {
      gain: sounds[name],
      pitch: 1,
    });
    if (!voice) return;
    voices.add(voice);
    voice.addEventListener("ended", () => voices.delete(voice));
  }
  function silence() {
    for (const voice of voices) voice.stop();
    voices.clear();
  }
  /** Ends the crossfade to the item, at once if it is still running. */
  function left() {
    if (!leaving) return;
    leaving.cancel();
    leaving = undefined;
    page.querySelector("canvas")?.remove();
    delete overlay.dataset.caseLeaving;
    stopOpening();
    setStage();
  }
  /** The page grows and fades out over the item, which has the shared canvas from here on. */
  function leave() {
    overlay.dataset.caseLeaving = "true";
    const { domElement } = game.renderer;
    const still = document.createElement("canvas");
    still.width = domElement.width;
    still.height = domElement.height;
    // the drawing buffer is only readable in the task that drew it
    game.casePreview!.render(game.renderer);
    still.getContext("2d")!.drawImage(domElement, 0, 0);
    get("case-stage").after(still);
    game.casePreview!.hide();
    leaving = page.animate(
      [
        { opacity: 1, transform: "scale(1)", filter: "brightness(1)" },
        { opacity: 0, transform: `scale(${POPUP_SCALE})`, filter: "brightness(0.66)" },
      ],
      { duration: reducedMotion.matches ? 0 : POPUP_MS, easing: "ease-in-out", fill: "forwards" },
    );
    leaving.onfinish = left;
  }
  /** The heading drops in and the contents rise, only when the page opens. */
  function enter() {
    if (reducedMotion.matches) return;
    const timing = { duration: 500, easing: "ease-in-out" };
    get("case-heading").animate(
      [{ opacity: 0, transform: "translateY(-40%)" }, { transform: "none" }],
      timing,
    );
    get("case-contents").animate(
      [{ transform: "translateY(100%)" }, { transform: "none" }],
      timing,
    );
  }
  function stopOpening() {
    generation++;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const animation of scrolling) animation.cancel();
    scrolling = [];
    for (const row of page.querySelectorAll(".case-row > div")) row.replaceChildren();
  }

  function showKeys() {
    const { keys } = store;
    get("case-key-text").innerHTML = keys
      ? `Use <b>${kilowatt.key}</b>`
      : `This action requires a <b>${kilowatt.key}</b>`;
    get("case-unlock").hidden = !keys;
    get("case-get-keys").hidden = get("case-amount").hidden = !!keys;
    get("case-get-keys").textContent = Number(amount.value) > 1 ? "GET KEYS" : "GET KEY";
    page.toggleAttribute("data-keyless", !keys);
  }
  amount.onchange = showKeys;
  async function getKeys() {
    store.addKeys(Number(amount.value));
    showKeys();
    game.casePreview?.stepBack();
    // the button is gone now that there is a key
    get(get<HTMLButtonElement>("case-unlock").disabled ? "close-case" : "case-unlock").focus();
    await loadSounds();
    if (stage()) play("key");
  }

  function focusTile(id: string) {
    // the last key is gone once it is used
    const card =
      tiles.querySelector<HTMLElement>(`[data-case-tile="${id}"]`) ??
      tiles.querySelector<HTMLElement>("[data-case-tile]");
    card?.focus();
  }
  function openMenu(card: HTMLElement, actions: [string, () => void][], pointer?: MouseEvent) {
    context.replaceChildren(
      ...actions.map(([label, run]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.textContent = label;
        button.onclick = () => {
          context.hidden = true;
          run();
        };
        return button;
      }),
    );
    context.setAttribute("aria-label", `${card.getAttribute("aria-label")} actions`);
    anchor = card.dataset.caseTile!;
    placeMenu(context, overlay, card, pointer);
    context.querySelector("button")!.focus();
  }
  function gridTile(id: string, card: HTMLElement, label: string, actions: [string, () => void][]) {
    card.dataset.caseTile = id;
    card.setAttribute("aria-label", label);
    card.setAttribute("aria-haspopup", "menu");
    card.onclick = (event) => openMenu(card, actions, event.detail ? event : undefined);
    card.oncontextmenu = (event) => {
      event.preventDefault();
      openMenu(card, actions, event);
    };
    return card;
  }
  function pullTile(pull: CasePull) {
    const item = caseItem(pull.item)!;
    const card = itemTile("button", item);
    const exterior = item.skin ? ` (${wearCondition(pull.wear)})` : "";
    const choice = { id: item.skin, wear: pull.wear, seed: pull.seed };
    card.title = `${caseItemName(item)}${exterior}\nUnboxed ${new Date(pull.at).toLocaleString()}`;
    gridTile(`pull-${pull.at}`, card, `${caseItemName(item)}${exterior}, unboxed`, [
      ["Inspect", () => void inspect({ item, choice }, pull.at)],
    ]);
    if (item.weapon !== null) {
      card.onclick = (event) =>
        void skins.dropActions(pull.at, card, event.detail ? event : undefined);
      card.oncontextmenu = (event) => {
        event.preventDefault();
        void skins.dropActions(pull.at, card, event);
      };
    }
    return card;
  }
  function list(adding: boolean, filter: string) {
    context.hidden = true;
    tiles.replaceChildren();
    grid.append(tiles);
    if (adding || !["all", "containers"].includes(filter)) return;
    const query = document
      .querySelector<HTMLInputElement>("#skin-search")!
      .value.trim()
      .toLowerCase();
    const matches = (name: string) => name.toLowerCase().includes(query);
    const { keys, pulls } = store;
    const unlock: [string, () => void] = ["Unlock Container", () => void open()];
    if (matches(kilowatt.name))
      tiles.append(
        gridTile(
          "case",
          tile("button", image("case"), kilowatt.name, "Base Grade Container", "#b0c3d9"),
          kilowatt.name,
          [unlock],
        ),
      );
    if (matches(kilowatt.key))
      for (let key = 0; key < keys; key++)
        tiles.append(
          gridTile(
            "key",
            tile("button", image("key"), kilowatt.key, "Base Grade Key", "#b0c3d9"),
            kilowatt.key,
            [unlock],
          ),
        );
    // the rest of the drops are ordinary inventory items
    if (filter === "all")
      tiles.append(
        ...pulls
          .filter((pull) => {
            const item = caseItem(pull.item)!;
            return item.weapon === null && matches(caseItemName(item));
          })
          .map(pullTile),
      );
    if (filter === "containers") {
      const past = pulls.filter((pull) => matches(caseItemName(caseItem(pull.item)!)));
      if (past.length) {
        const heading = document.createElement("h4");
        heading.textContent = `Unboxed items (${past.length})`;
        tiles.append(heading, ...past.map(pullTile));
      }
    }
    const shown = tiles.querySelectorAll("button").length;
    if (shown) {
      if (grid.firstChild?.nodeType === Node.TEXT_NODE) grid.firstChild.remove();
      grid.prepend(tiles);
    }
    document.getElementById("inventory-count")!.textContent =
      `${grid.querySelectorAll(":scope > button").length + shown} items`;
  }

  loot.append(
    ...kilowatt.items
      .filter((item) => item.rarity !== "rare")
      .map((item) => {
        if (item.weapon === null) return itemTile("div", item);
        const card = itemTile("button", item);
        card.setAttribute("aria-label", `Inspect ${caseItemName(item)}, ${rarityOf(item).name}`);
        card.onclick = () =>
          void inspect({
            item,
            choice: { id: item.skin, wear: Math.max(0.01, item.wear[0]), seed: 1 },
          });
        return card;
      }),
    tile("div", image("rare"), kilowatt.rareName, "", caseRarities.rare.color),
  );
  get("case-inspect-items").onclick = () => loot.querySelector("button")!.click();

  function preparePreview() {
    previewLoad ??= import("./case-preview")
      .then(({ CasePreview }) => {
        game.casePreview = new CasePreview(get("case-stage"));
      })
      .catch((error: unknown) => {
        previewLoad = undefined;
        throw error;
      });
    return previewLoad;
  }
  async function open() {
    left();
    stopOpening();
    silence();
    const token = generation;
    pending = undefined;
    result.replaceChildren();
    get("case-unlock").removeAttribute("aria-busy");
    showKeys();
    skins.setStatus("");
    setStage("view");
    enter();
    get<HTMLButtonElement>("case-unlock").disabled = true;
    loading.textContent = "Loading case...";
    get("close-case").focus();
    try {
      await Promise.all([preparePreview(), loadSounds(), skins.loadCatalog().catch(() => {})]);
      if (token !== generation) return;
      const ready = await game.casePreview!.show(
        game.renderer,
        "/cases/kilowatt/case.glb",
        () => store.keys > 0,
      );
      if (!ready || token !== generation) return;
    } catch {
      if (token === generation)
        loading.textContent = "The case could not load. Close it and try again.";
      return;
    }
    loading.textContent = "";
    get<HTMLButtonElement>("case-unlock").disabled = false;
    if (!reducedMotion.matches) play("fall");
    if (!primed) later(PRIME_AT, () => void prime());
    if (page.contains(document.activeElement))
      get(store.keys ? "case-unlock" : "case-get-keys").focus();
  }
  /** Gets the first draw of an item out of the way, so the reveal does not stall on it. */
  async function prime() {
    const token = generation;
    const { weapon, skin, wear } = kilowatt.items.find((item) => item.weapon !== null)!;
    await skins.warm(weapon!, { id: skin, wear: wear[0], seed: 1 }).catch(() => {});
    if (token !== generation || stage() !== "view" || overlay.dataset.inspect) return;
    primed = true;
    game.weaponInspectPreview?.prime(game.renderer);
    game.casePreview!.render(game.renderer);
  }
  /** Leaves the page; an opening cut short still says what it gave. */
  function close(focus = true) {
    left();
    if (!stage()) return;
    const lost = pending;
    pending = undefined;
    stopOpening();
    silence();
    skins.cancelShow();
    game.casePreview?.hide();
    result.replaceChildren();
    setStage();
    skins.refresh();
    if (!focus) return;
    if (lost) skins.setStatus(`You unboxed ${caseItemName(lost.item)}. It is in your inventory.`);
    focusTile(anchor);
  }

  function unlock() {
    if (stage() !== "view" || !game.casePreview || get<HTMLButtonElement>("case-unlock").disabled)
      return;
    const rolled = store.open();
    if (!rolled) return showKeys();
    receive([store.pulls[0]]);
    const button = get<HTMLButtonElement>("case-unlock");
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    pending = rolled;
    stopOpening();
    const token = generation;
    setStage("opening");
    get("close-case").focus();
    silence();
    play("open");
    game.casePreview.open();
    const { weapon } = rolled.item;
    const warm = () => {
      if (weapon !== null) void skins.warm(weapon, rolled.choice).catch(() => {});
    };
    if (reducedMotion.matches) {
      warm();
      later(REDUCED_REVEAL, () => void reveal(rolled));
      return;
    }
    play("ticker");
    fillRows(rolled.item);
    later(SCROLL_AT, () => {
      if (token !== generation) return;
      setStage("scroll");
      warm();
    });
    later(SCROLL_AT + SCROLL_DELAY, scroll);
  }
  function fillRows(item: CaseItem) {
    const strip = scrollTiles(item).toReversed();
    for (const row of page.querySelectorAll(".case-row > div"))
      row.replaceChildren(
        ...strip.map((entry) => {
          const card = document.createElement("div");
          const rare = entry.rarity === "rare";
          card.style.setProperty("--item-rarity", rarityOf(entry).color);
          const art = document.createElement("img");
          art.alt = "";
          art.src = rare ? image("rare") : assetUrl(entry.image);
          card.append(art);
          return card;
        }),
      );
  }
  function scroll() {
    const slack = (Math.floor(Math.random() * 81) + 10) / 100;
    const at = SCROLL_TILES - 1 - SCROLL_RESULT;
    for (const [selector, pitch, width] of [
      [".case-row-outer", 340, 320],
      [".case-row-lens", 380, 360],
    ] as const) {
      const centered = (tiles: number) => tiles * pitch + 10 + width * slack - LENS_WIDTH / 2;
      const move = (offset: number) => `translateX(calc(${-offset} * var(--menu-unit)))`;
      // both rows start with the same part of the same tile behind the marker
      const start = (LENS_WIDTH / 2 / 380) * pitch - LENS_WIDTH / 2;
      scrolling.push(
        page
          .querySelector(`${selector} > div`)!
          .animate([{ transform: move(start) }, { transform: move(centered(at)) }], {
            duration: SCROLL_SECONDS * 1000,
            easing: SCROLL_EASING,
            fill: "both",
          }),
      );
    }
    for (const tick of TICKS) later(tick, () => play("ticker"));
    const rolled = pending!;
    later(SCROLL_SECONDS, () => void reveal(rolled));
  }
  async function reveal(rolled: Result) {
    const token = generation;
    play(rarityOf(rolled.item).sound as Sound);
    const shown = await inspect(rolled, store.pulls[0].at, () => {
      pending = undefined;
      // closing it lands on the new item
      anchor = `pull-${store.pulls[0].at}`;
      leave();
    });
    if (shown || token !== generation) return;
    pending = undefined;
    stopOpening();
    showResult(rolled);
  }
  /** The plain result card, for an item without a 3D model to inspect. */
  function showResult({ item, choice }: Result) {
    result.innerHTML = `<div class="inspect-heading"><div class="inspect-heading-text"><h3></h3><p></p></div></div><img alt=""><p></p>`;
    result.style.setProperty("--item-rarity", rarityOf(item).color);
    result.querySelector("h3")!.textContent = caseItemName(item);
    const [grade, note] = result.querySelectorAll("p");
    grade.textContent = `${rarityOf(item).name} - ${wearCondition(choice.wear)}`;
    result.querySelector("img")!.src = assetUrl(item.image);
    note.textContent =
      item.weapon === null
        ? "This game has no Zeus x27, so it can be looked at but not equipped."
        : "The 3D view could not load. Inspect it again in your inventory.";
    setStage("result");
    get("close-case").focus();
  }
  /** Resolves whether the 3D inspect view took over. */
  function inspect(shown: Result, at?: number, ready = () => {}) {
    const { item, choice } = shown;
    const back = stage() === "view" ? (document.activeElement as HTMLElement | null) : undefined;
    if (item.weapon === null) {
      if (!pending) showResult(shown);
      return Promise.resolve(false);
    }
    const { weapon } = item;
    return new Promise<boolean>((resolve) => {
      void skins.show({
        weapon,
        choice,
        at,
        reveal: stage() !== "view" && !!stage(),
        ready() {
          ready();
          resolve(true);
        },
        closed() {
          resolve(false);
          left();
          if (stage()) back?.focus();
          else {
            skins.refresh();
            focusTile(anchor);
          }
        },
      });
    });
  }

  get("case-get-keys").onclick = () => void getKeys();
  get("case-unlock").onclick = unlock;
  get("close-case").onclick = () => close();
  document.addEventListener("cs2go-inventory-render", (event) => {
    const { adding, filter } = (event as CustomEvent<{ adding: boolean; filter: string }>).detail;
    list(adding, filter);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!context.contains(event.target as Node)) context.hidden = true;
  });
  new MutationObserver(() => {
    if (!overlay.classList.contains("hidden")) return;
    context.hidden = true;
    close(false);
  }).observe(overlay, { attributes: true, attributeFilter: ["class"] });
  // runs before the inventory's own Escape handling
  overlay.addEventListener(
    "keydown",
    (event) => {
      const menu = context.hidden ? undefined : context;
      if (overlay.dataset.inspect || (!menu && !stage())) return;
      const list = menu ?? page;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (menu) {
          menu.hidden = true;
          focusTile(anchor);
        } else close();
        return;
      }
      if (event.key !== "Tab" && !(menu && ["ArrowDown", "ArrowUp"].includes(event.key))) return;
      const controls = [...list.querySelectorAll<HTMLElement>("button, select, [tabindex]")].filter(
        (node) => !node.matches(":disabled") && node.checkVisibility({ visibilityProperty: true }),
      );
      const index = controls.indexOf(document.activeElement as HTMLElement);
      const backwards = event.key === "ArrowUp" || event.shiftKey;
      event.stopPropagation();
      event.preventDefault();
      controls[(index + (backwards ? -1 : 1) + controls.length) % controls.length]?.focus();
    },
    true,
  );
}
