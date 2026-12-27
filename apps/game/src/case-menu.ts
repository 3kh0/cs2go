import { matchesSearch } from "./inventory-search";
import "./case-menu.css";
import { assetUrl } from "./asset-url";
import { loadAudioFile } from "./audio-bank";
import {
  caseItem,
  caseItemName,
  caseKeys,
  caseRarities,
  CaseStore,
  SCROLL_RESULT,
  SCROLL_TILES,
  scrollTiles,
  weaponCases,
  type CaseItem,
  type CasePull,
  type SteamContainer,
  type WeaponCase,
} from "./cases";
import type { CosmeticMenu } from "./cosmetic-menu";
import { wearCondition } from "./cosmetic-wear";
import type { Game } from "./game";
import { gloveChoices, setGloves } from "./gloves";
import { placeMenu } from "./inspect-bar";
import { POPUP_MS, POPUP_SCALE, type ShownContents, type SkinMenu } from "./skin-menu";
import type { MusicKitMenu } from "./music-kit-menu";
import type { SkinChoice } from "./skins";
import { selectedAgentId } from "./agent-roster";
import type { SteamCosmetic } from "./steam-inventory";

// popup_capability_decodable.js _SetUpCaseOpeningScroll
const SCROLL_AT = 2;
const SCROLL_DELAY = 0.1;
// a flat case has no opening to wait for
const FLAT_SCROLL_AT = 0.1;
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

const teams = ["ct", "t"] as const;
const rarityOf = (item: CaseItem) => caseRarities[item.rarity];

function tile(tag: "button" | "div", art: string, name: string, detail: string, color: string) {
  const node = document.createElement(tag);
  if (node instanceof HTMLButtonElement) node.type = "button";
  node.className = "inventory-tile";
  node.style.setProperty("--item-rarity", color);
  node.innerHTML = `<div class="inventory-item-art"><img loading="lazy" decoding="async" alt=""></div><b></b><span></span>`;
  node.querySelector("img")!.src = art;
  node.querySelector("b")!.textContent = name;
  node.querySelector("span")!.textContent = detail;
  return node;
}
const itemTile = (tag: "button" | "div", item: CaseItem) =>
  tile(tag, assetUrl(item.image), item.name, item.finish, rarityOf(item).color);

/** Case and key tiles in the inventory, and the page that opens a case. */
export function setupCaseMenu(
  game: Game,
  skins: SkinMenu,
  cosmetics: CosmeticMenu,
  music: MusicKitMenu,
) {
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
  page.innerHTML = `<div id="case-stage" tabindex="0" role="img"><img id="case-flat" alt="" hidden><span id="case-loading" role="status"></span></div>
    <div id="case-heading"><h3 id="case-title">Unlock Container</h3><p>Unlock <b id="case-name"></b></p><p class="case-warning"><i style="--icon:url('${assetUrl("/ui/inspect/info.svg")}')"></i>This Container can only be opened once</p></div>
    <div id="case-scroll" aria-hidden="true"><div><div class="case-row case-row-outer"><div></div></div><div class="case-row case-row-lens"><div></div></div><i></i></div></div>
    <div id="case-result" role="status"></div>
    <div id="case-footer">
      <section id="case-contents" aria-label="Container contents">
        <h4>Open and receive one of the following</h4>
        <button type="button" id="case-inspect-items">INSPECT ITEMS</button>
        <div id="case-loot"></div>
      </section>
      <div class="inspect-bar">
        <img id="case-key-art" alt="">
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
  let steam: (SteamCosmetic & { asset: string })[] = [];
  let current = weaponCases[0];
  let anchor = `case-${current.id}`;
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
    get("case-stage").prepend(still);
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
    const keys = store.keys(current.key);
    const name = document.createElement("b");
    name.textContent = current.key.name;
    get("case-key-text").replaceChildren(keys ? "Use " : "This action requires a ", name);
    get("case-unlock").hidden = !keys;
    get("case-get-keys").hidden = get("case-amount").hidden = !!keys;
    get("case-get-keys").textContent = Number(amount.value) > 1 ? "GET KEYS" : "GET KEY";
    page.toggleAttribute("data-keyless", !keys);
  }
  amount.onchange = showKeys;
  async function getKeys() {
    store.addKeys(current.key, Number(amount.value));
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
    if (/^(case|key)-/.test(id)) Object.assign(card.dataset, { kind: "CONTAINER", name: label });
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
  function add(entry: WeaponCase) {
    store.addCase(entry);
    skins.finishAdding(`${entry.name} added to your inventory.`);
    focusTile(anchor);
  }
  async function wear(name: string, on: string, apply: () => Promise<unknown>) {
    skins.setStatus("Preparing your selection...");
    try {
      await apply();
      skins.setStatus(`${name} equipped${on}.`);
    } catch {
      skins.setStatus(`${name} could not load. Please try again.`);
    }
    skins.refresh();
    if (!stage()) focusTile(anchor);
  }
  function showWorn(card: HTMLElement, worn: string) {
    card.dataset.equipped = worn;
    card
      .querySelector("img")!
      .insertAdjacentHTML(
        "afterend",
        `<div class="item-dots"><i data-dot="ct"></i><i data-dot="t"></i><i data-dot="any"></i></div>`,
      );
  }
  function gloveActions(card: HTMLElement, name: string, choice: SkinChoice) {
    const worn = teams.filter((team) => {
      const { id, wear, seed } = gloveChoices[team];
      return id === choice.id && wear === choice.wear && seed === choice.seed;
    });
    showWorn(card, worn.join(" "));
    const replace = (chosen: readonly (typeof teams)[number][]) => () =>
      void wear(
        name,
        ` on ${chosen.length > 1 ? "both teams" : chosen[0].toUpperCase()}`,
        async () => {
          for (const team of chosen) await setGloves(team, choice);
        },
      );
    const actions: [string, () => void][] = [];
    if (!worn.length) actions.push(["Replace on Both Teams", replace(teams)]);
    for (const team of teams)
      if (!worn.includes(team)) actions.push([`Replace on ${team.toUpperCase()}`, replace([team])]);
    return actions;
  }
  /** Gloves, agents and music kits from Steam. */
  function steamTile(item: SteamCosmetic & { asset: string }) {
    const { kind, detail, color } = item;
    const card = tile("button", assetUrl(item.image), item.name, detail, color);
    const name = `${item.name} | ${detail}`;
    const actions: [string, () => void][] = [];
    if (kind === "music") {
      const kits = game.soundscape.musicKits;
      const worn = kits.kitId === item.id;
      showWorn(card, worn ? "any" : "");
      actions.push(["Inspect", () => void music.inspect(item.id)]);
      if (!worn)
        actions.push(["Equip Music Kit", () => void wear(name, "", () => kits.setKit(item.id))]);
    } else {
      const choice = kind === "gloves" ? item.choice : { id: item.id, wear: 0, seed: 0 };
      const category = kind === "gloves" ? "gloves" : "agents";
      const closed = () => {
        skins.refresh();
        focusTile(anchor);
      };
      const view = { category, choice, owned: true, reveal: false, ready() {}, closed } as const;
      actions.push(["Inspect", () => void cosmetics.show(view)]);
      if (kind === "gloves") {
        card.title = `${name} (${wearCondition(choice.wear)})`;
        actions.push(...gloveActions(card, name, choice));
      } else {
        const { team } = item;
        const worn = selectedAgentId(team) === item.id;
        showWorn(card, worn ? team : "");
        const on = ` on ${team.toUpperCase()}`;
        if (!worn)
          actions.push([
            `Replace${on}`,
            () => void wear(name, on, () => cosmetics.wearAgent(team, item.id)),
          ]);
      }
    }
    return gridTile(`steam-${item.asset}`, card, name, actions);
  }
  function pullTile(pull: CasePull) {
    const item = caseItem(pull.item)!;
    const card = itemTile("button", item);
    const exterior = item.skin ? ` (${wearCondition(pull.wear)})` : "";
    const choice = { id: item.skin, wear: pull.wear, seed: pull.seed };
    card.title = `${caseItemName(item)}${exterior}\nUnboxed ${new Date(pull.at).toLocaleString()}`;
    const actions: [string, () => void][] = [
      ["Inspect", () => void inspect({ item, choice }, pull.at)],
    ];
    if (item.weapon === null) actions.push(...gloveActions(card, caseItemName(item), choice));
    gridTile(`pull-${pull.at}`, card, `${caseItemName(item)}${exterior}, unboxed`, actions);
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
    if (!["all", "containers"].includes(filter)) return;
    const query = document.querySelector<HTMLInputElement>("#skin-search")!.value;
    const matches = (name: string) => matchesSearch(name, query);
    const { pulls } = store;
    for (const key of caseKeys) {
      if (adding || !matches(key.name)) continue;
      const opens = weaponCases.filter((entry) => entry.key === key);
      const actions = opens.map((entry): [string, () => void] => [
        opens.length > 1 ? `Unlock ${entry.name}` : "Unlock Container",
        () => void open(entry),
      ]);
      for (let count = store.keys(key); count > 0; count--)
        tiles.append(
          gridTile(
            `key-${key.id}`,
            tile("button", assetUrl(key.image), key.name, "Base Grade Key", "#b0c3d9"),
            key.name,
            actions,
          ),
        );
    }
    for (const entry of weaponCases) {
      if (!matches(entry.name)) continue;
      // every case can always be opened from containers; everything has those added or with a key
      const listed = adding || filter === "containers" || store.keys(entry.key) > 0;
      const copies = adding ? 1 : Math.max(Number(listed), store.cases(entry));
      for (let count = copies; count > 0; count--)
        tiles.append(
          gridTile(
            `case-${entry.id}`,
            tile("button", assetUrl(entry.image), entry.name, "Base Grade Container", "#b0c3d9"),
            entry.name,
            [
              adding
                ? ["Add to Inventory", () => add(entry)]
                : ["Unlock Container", () => void open(entry)],
            ],
          ),
        );
    }
    // the rest of the drops are ordinary inventory items
    if (filter === "all" && !adding)
      tiles.append(
        ...pulls
          .filter((pull) => {
            const item = caseItem(pull.item)!;
            return item.weapon === null && matches(caseItemName(item));
          })
          .map(pullTile),
        ...steam.filter(({ name, detail }) => matches(`${name} ${detail}`)).map(steamTile),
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

  function fillPage() {
    const { name, image, crate, items, key, rareName, rareImage } = current;
    get("case-stage").setAttribute(
      "aria-label",
      crate ? `${name}. Drag or use the arrow keys to spin it; Home resets.` : name,
    );
    get("case-name").textContent = name;
    get<HTMLImageElement>("case-key-art").src = assetUrl(key.image);
    const flat = get<HTMLImageElement>("case-flat");
    flat.hidden = !!crate;
    if (!crate) flat.src = assetUrl(image);
    const inspected = items.flatMap((item) =>
      item.rarity === "rare" || item.weapon === null
        ? []
        : [
            {
              item,
              weapon: item.weapon,
              choice: { id: item.skin, wear: Math.max(0.01, item.wear[0]), seed: 1 },
              name: caseItemName(item),
              color: rarityOf(item).color,
            },
          ],
    );
    loot.replaceChildren(
      ...inspected.map((entry, at) => {
        const { item } = entry;
        const card = itemTile("button", item);
        card.setAttribute("aria-label", `Inspect ${caseItemName(item)}, ${rarityOf(item).name}`);
        card.onclick = () =>
          void inspect(entry, undefined, undefined, {
            name,
            entries: inspected,
            at,
            // the rare special item counts too
            total: inspected.length + 1,
          });
        return card;
      }),
      tile("div", assetUrl(rareImage), rareName, "", caseRarities.rare.color),
    );
    loot.scrollLeft = loot.scrollTop = 0;
  }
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
  async function open(next: WeaponCase) {
    left();
    current = next;
    fillPage();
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
        next,
        () => store.keys(next.key) > 0,
      );
      if (!ready || token !== generation) return;
    } catch {
      if (token === generation)
        loading.textContent = "The case could not load. Close it and try again.";
      return;
    }
    loading.textContent = "";
    get<HTMLButtonElement>("case-unlock").disabled = false;
    if (next.crate && !reducedMotion.matches) play("fall");
    if (!primed) later(PRIME_AT, () => void prime());
    if (page.contains(document.activeElement))
      get(store.keys(next.key) ? "case-unlock" : "case-get-keys").focus();
  }
  /** Gets the first draw of an item out of the way, so the reveal does not stall on it. */
  async function prime() {
    if (primed) return;
    const token = generation;
    const { weapon, skin, wear } = current.items.find((item) => item.weapon !== null)!;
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
    cosmetics.cancelShow();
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
    const rolled = store.open(current);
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
    const at = current.crate ? SCROLL_AT : FLAT_SCROLL_AT;
    later(at, () => {
      if (token !== generation) return;
      setStage("scroll");
      warm();
    });
    later(at + SCROLL_DELAY, scroll);
  }
  function fillRows(item: CaseItem) {
    const strip = scrollTiles(item, current.items).toReversed();
    for (const row of page.querySelectorAll(".case-row > div"))
      row.replaceChildren(
        ...strip.map((entry) => {
          const card = document.createElement("div");
          const rare = entry.rarity === "rare";
          card.style.setProperty("--item-rarity", rarityOf(entry).color);
          const art = document.createElement("img");
          art.alt = "";
          art.src = assetUrl(rare ? current.rareImage : entry.image);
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
  /** The plain result card, for when the 3D view cannot load. */
  function showResult({ item, choice }: Result) {
    result.innerHTML = `<div class="inspect-heading"><div class="inspect-heading-text"><h3></h3><p></p></div></div><img alt=""><p></p>`;
    result.style.setProperty("--item-rarity", rarityOf(item).color);
    result.querySelector("h3")!.textContent = caseItemName(item);
    const [grade, note] = result.querySelectorAll("p");
    grade.textContent = `${rarityOf(item).name} - ${wearCondition(choice.wear)}`;
    result.querySelector("img")!.src = assetUrl(item.image);
    note.textContent = "The 3D view could not load. Inspect it again in your inventory.";
    setStage("result");
    get("close-case").focus();
  }
  /** Resolves whether the 3D inspect view took over. */
  function inspect(shown: Result, at?: number, ready = () => {}, contents?: ShownContents) {
    const { item, choice } = shown;
    // warming up now would replace the item in the inspect view
    primed = true;
    const back = stage() === "view" ? (document.activeElement as HTMLElement | null) : undefined;
    const { weapon } = item;
    return new Promise<boolean>((resolve) => {
      const view = {
        choice,
        contents,
        reveal: stage() !== "view" && !!stage(),
        ready() {
          ready();
          resolve(true);
        },
        closed() {
          resolve(false);
          left();
          if (stage())
            (contents ? loot.querySelectorAll<HTMLElement>("button")[contents.at] : back)?.focus();
          else {
            skins.refresh();
            focusTile(anchor);
          }
        },
      };
      if (weapon === null)
        void cosmetics.show({ ...view, category: "gloves", owned: at !== undefined });
      else void skins.show({ ...view, weapon, at });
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
  return {
    /** Replaces what came from Steam; the caller redraws the inventory. */
    setSteam(containers: SteamContainer[], items: typeof steam) {
      store.setSteam(containers);
      steam = items;
    },
  };
}
export type CaseMenu = ReturnType<typeof setupCaseMenu>;
