import type { NewItem } from "./new-items";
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
  MAX_KEYS,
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
import { markAdded, resetGet } from "./inspect-bar";
import { defaultMusicKitId } from "./music-kits";
import { closeItemMenu, setItemMenu, type ItemAction } from "./item-menu";
import { addNewItem } from "./new-items";
import { cancelInspect, focusIdle } from "./pending-inspect";
import {
  adoptWorn,
  loadCosmeticInfo,
  ownedCosmetics,
  setSteamCosmetics,
  steamCosmetics,
  type Cosmetic,
  type CosmeticInfo,
  type SteamCosmetic,
} from "./owned-cosmetics";
import { POPUP_MS, POPUP_SCALE, type ShownContents, type SkinMenu } from "./skin-menu";
import type { MusicKitMenu } from "./music-kit-menu";
import type { SkinChoice } from "./skins";
import type { AgentTeam } from "./soldier";
import { selectedAgentId } from "./agent-roster";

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
  showDrop: (drop: NewItem) => void,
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
  const pulledGloves = () =>
    store.pulls.flatMap(({ item, wear, seed, at }) => {
      const { weapon, skin } = caseItem(item)!;
      return weapon === null ? [{ kind: "gloves" as const, id: skin, wear, seed, at }] : [];
    });
  adoptWorn(pulledGloves());
  const overlay = document.getElementById("skin-menu")!;
  const grid = document.getElementById("skin-grid")!;
  const tiles = document.createElement("div");
  tiles.id = "case-items";
  const page = document.createElement("section");
  page.id = "case-menu";
  page.setAttribute("role", "dialog");
  page.setAttribute("aria-modal", "true");
  page.setAttribute("aria-labelledby", "case-title");
  page.innerHTML = `<div id="case-stage" tabindex="0" role="img"><img id="case-flat" alt="" hidden><span id="case-loading" role="status"></span></div>
    <div id="case-heading"><h3 id="case-title">Unlock Container</h3><p>Unlock <b id="case-name"></b></p><p class="case-warning"><i style="--icon:url('${assetUrl("/ui/inspect/info.svg")}')"></i>This Container can only be opened once</p></div>
    <p id="case-status" role="status"></p>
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
        <button type="button" id="case-get" class="inspect-get">GET</button>
        <button type="button" id="close-case" class="inspect-close">CLOSE</button>
      </div>
    </div>`;
  overlay.append(page);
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
  let cosmeticInfo: Map<string, CosmeticInfo> | undefined;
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
    get("case-get-keys").hidden = !!keys;
    get("case-amount").hidden = !!keys && !page.hasAttribute("data-store");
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
    // the last key is gone once it is used, and weapon drops are not among these tiles
    const card =
      grid.querySelector<HTMLElement>(`[data-case-tile="${id}"]`) ??
      tiles.querySelector<HTMLElement>(`[data-case-tile="case-${current.id}"]`) ??
      tiles.querySelector<HTMLElement>("[data-case-tile]") ??
      document.getElementById("inventory-search");
    card?.focus();
  }
  function gridTile(id: string, card: HTMLElement, label: string, actions: ItemAction[]) {
    if (/^(case|key)-/.test(id)) Object.assign(card.dataset, { kind: "CONTAINER", name: label });
    card.dataset.caseTile = id;
    card.setAttribute("aria-label", label);
    setItemMenu(
      overlay,
      card,
      actions.map(([name, run]) => [
        name,
        () => {
          anchor = id;
          run();
        },
      ]),
    );
    return card;
  }
  function getCase() {
    const button = get<HTMLButtonElement>("case-get");
    if (button.dataset.added !== undefined) return;
    const count = store.addCase(current, Number(amount.value));
    if (!count) {
      skins.setStatus(`You already have ${MAX_KEYS} x ${current.name}.`);
      return;
    }
    addNewItem({ kind: "case", id: current.id }, count);
    // A spare key opens just the offer over the current inventory.
    if (!skins.inStore()) {
      anchor = `case-${current.id}`;
      close();
      document.dispatchEvent(new Event("cs2go-inventory-open"));
      return;
    }
    markAdded(button, () => resetGet(button));
    skins.setStatus(
      `${count > 1 ? `${count} x ` : ""}${current.name} added to your inventory.`,
      true,
    );
  }
  let picks = 0;
  let updates: (() => void)[] = [];
  async function wear(name: string, on: string, apply: () => Promise<unknown>) {
    const pick = ++picks;
    focusTile(anchor);
    skins.setStatus("Preparing your selection...");
    try {
      await apply();
      if (pick === picks) skins.setStatus(`${name} equipped${on}.`, true);
    } catch {
      skins.setStatus(`${name} could not load. Please try again.`);
    }
    for (const update of updates) update();
  }
  /** Gloves, agents and music kits, whichever way they came. */
  function cosmeticTile(id: string, item: Cosmetic, info: CosmeticInfo) {
    const { kind, wear: rating, seed } = item;
    const { name: type, detail } = info;
    const choice = { id: info.id, wear: rating, seed };
    const card = tile("button", assetUrl(info.image), type, detail, info.color);
    const name = detail ? `${type} | ${detail}` : type;
    const closed = (failed = false) => {
      skins.setStatus(failed ? `${name} could not load. Please try again.` : "");
      if (!failed) skins.refresh();
      if (!failed || focusIdle(page)) focusTile(anchor);
    };
    const prepare = () => {
      skins.setStatus("Preparing inspection...");
      focusTile(anchor);
    };
    if (kind === "gloves" && choice.id) card.title = `${name} (${wearCondition(rating)})`;
    card
      .querySelector("img")!
      .insertAdjacentHTML(
        "afterend",
        `<div class="item-dots"><i data-dot="ct"></i><i data-dot="t"></i><i data-dot="any"></i></div>`,
      );
    const update = () => {
      const actions: [string, () => void][] = [];
      let worn: string[];
      if (kind === "music") {
        const kits = game.soundscape.musicKits;
        const equipped =
          kits.kitId === item.id || (info.isDefault && kits.kitId === defaultMusicKitId);
        worn = equipped ? ["any"] : [];
        actions.push([
          "Inspect",
          () => {
            prepare();
            void music.inspect(item.id, closed);
          },
        ]);
        if (!equipped)
          actions.push(["Equip Music Kit", () => void wear(name, "", () => kits.setKit(item.id))]);
      } else {
        const chosen = info.teams.filter((team) => {
          if (kind === "agents") return selectedAgentId(team) === choice.id;
          const now = gloveChoices[team];
          return now.id === choice.id && (!now.id || (now.wear === rating && now.seed === seed));
        });
        worn = chosen;
        const [team] = info.teams;
        const view = { category: kind, choice, team, owned: true, reveal: false, closed };
        actions.push([
          "Inspect",
          () => {
            prepare();
            void cosmetics.show({ ...view, ready: () => skins.setStatus("") });
          },
        ]);
        const replace = (on: AgentTeam[]) => () =>
          void wear(name, ` on ${on.length > 1 ? "both teams" : on[0].toUpperCase()}`, () =>
            Promise.all(
              on.map((team) =>
                kind === "agents" ? cosmetics.wearAgent(team, choice.id) : setGloves(team, choice),
              ),
            ),
          );
        if (info.teams.length > 1 && !chosen.length)
          actions.push(["Replace on Both Teams", replace(info.teams)]);
        for (const team of info.teams)
          if (!chosen.includes(team))
            actions.push([`Replace on ${team.toUpperCase()}`, replace([team])]);
      }
      card.dataset.equipped = worn.join(" ");
      gridTile(id, card, name, actions);
    };
    update();
    updates.push(update);
    return card;
  }
  type PlaceAgent = (tile: HTMLElement, name: string) => void;
  let listing = 0;
  function listCosmetics(
    filter: string,
    matches: (name: string) => boolean,
    placeAgent: PlaceAgent,
  ) {
    const every = filter === "all";
    const owned: [string, Cosmetic][] = [
      ...ownedCosmetics().map((item): [string, Cosmetic] => [`own-${item.at}`, item]),
      ...pulledGloves().map((item): [string, Cosmetic] => [`pull-${item.at}`, item]),
      ...steamCosmetics().map((item): [string, Cosmetic] => [`steam-${item.asset}`, item]),
    ].filter(([, { kind }]) => every || kind === filter);
    if (!cosmeticInfo) {
      const current = listing;
      void loadCosmeticInfo().then(
        (info) => {
          cosmeticInfo = info;
          if (current !== listing) return;
          listCosmetics(filter, matches, placeAgent);
          showTiles();
        },
        () => skins.setStatus("Some items could not load. Close and reopen to retry."),
      );
      return;
    }
    // everything leaves the default gloves and music kit to their own sections
    const kind = every ? "agents" : (filter as Cosmetic["kind"]);
    const defaults = [...cosmeticInfo]
      .filter(([key, { isDefault }]) => isDefault && key.startsWith(`${kind}:`))
      .map(([key]): [string, Cosmetic] => [
        `default-${key}`,
        { kind, id: key.slice(kind.length + 1), wear: 0.01, seed: 1 },
      ]);
    for (const [id, item] of [...defaults, ...owned]) {
      const info = cosmeticInfo.get(`${item.kind}:${item.id}`);
      if (!info || !matches(`${info.name} ${info.detail}`)) continue;
      const card = cosmeticTile(id, item, info);
      if (every && info.isDefault) placeAgent(card, info.name);
      else tiles.append(card);
    }
  }
  function showTiles() {
    const shown = grid.querySelectorAll(".inventory-tile").length;
    if (shown && grid.firstChild?.nodeType === Node.TEXT_NODE) grid.firstChild.remove();
    if (tiles.childElementCount && grid.firstChild !== tiles) grid.prepend(tiles);
    document.getElementById("inventory-count")!.textContent = `${shown} items`;
  }
  function list(inStore: boolean, filter: string, placeAgent: PlaceAgent) {
    listing++;
    closeItemMenu();
    updates = [];
    tiles.replaceChildren();
    grid.append(tiles);
    if (!["all", "agents", "gloves", "music", "containers"].includes(filter)) return;
    const query = document.querySelector<HTMLInputElement>("#skin-search")!.value;
    const matches = (name: string) => matchesSearch(name, query);
    const containers = filter === "all" || filter === "containers";
    for (const key of caseKeys) {
      if (inStore || !containers || !matches(key.name)) continue;
      const opens = weaponCases.filter((entry) => entry.key === key);
      const ready = opens.filter((entry) => store.cases(entry) > 0);
      const actions = (ready.length ? ready : opens).map((entry): [string, () => void] => {
        const name = opens.length > 1 ? entry.name : "Container";
        if (ready.length) return [`Unlock ${name}`, () => void open(entry)];
        return [`Get ${entry.name}`, () => void open(entry, true)];
      });
      for (let count = store.keys(key); count > 0; count--)
        tiles.append(
          gridTile(
            `key-${key.id}`,
            tile("button", assetUrl(key.image), key.name, "", "#b0c3d9"),
            key.name,
            actions,
          ),
        );
    }
    for (const entry of weaponCases) {
      if (!containers || !matches(entry.name)) continue;
      // the weapons page of the store only finds cases by name
      const copies = inStore ? Number(filter === "containers" || !!query) : store.cases(entry);
      for (let count = copies; count > 0; count--)
        tiles.append(
          gridTile(
            `case-${entry.id}`,
            tile("button", assetUrl(entry.image), entry.name, "", "#b0c3d9"),
            entry.name,
            [[inStore ? "Inspect" : "Unlock Container", () => void open(entry)]],
          ),
        );
    }
    if (!inStore && filter !== "containers") listCosmetics(filter, matches, placeAgent);
    showTiles();
  }

  function fillPage(inStore: boolean) {
    const { name, image, crate, items, key, rareName, rareImage } = current;
    get("case-stage").setAttribute(
      "aria-label",
      crate ? `${name}. Drag or use the arrow keys to spin it; Home resets.` : name,
    );
    amount.value = "1";
    resetGet(get<HTMLButtonElement>("case-get"));
    page.toggleAttribute("data-store", inStore);
    get("case-title").textContent = inStore ? name : "Unlock Container";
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
        const inspectItem = () =>
          void inspect(entry, undefined, undefined, {
            name,
            entries: inspected,
            at,
            // the rare special item counts too
            total: inspected.length + 1,
          });
        setItemMenu(page, card, [["Inspect", inspectItem]]);
        if (at === 0) get("case-inspect-items").onclick = inspectItem;
        return card;
      }),
      tile("div", assetUrl(rareImage), rareName, "", caseRarities.rare.color),
    );
    loot.scrollLeft = loot.scrollTop = 0;
  }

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
  async function open(next: WeaponCase, offer = skins.inStore()) {
    left();
    cancelInspect();
    current = next;
    fillPage(offer);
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
        () => !offer && store.keys(next.key) > 0,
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
      get(offer ? "case-get" : store.keys(next.key) ? "case-unlock" : "case-get-keys").focus();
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
    closeItemMenu();
    const lost = pending;
    pending = undefined;
    stopOpening();
    silence();
    cancelInspect();
    skins.setStatus("");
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
    cancelInspect();
    skins.setStatus("");
    const [pull] = store.pulls;
    receive([pull]);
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
      later(REDUCED_REVEAL, () => void reveal(rolled, pull.at));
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
    later(at + SCROLL_DELAY, () => scroll(rolled, pull.at));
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
  function scroll(rolled: Result, pulledAt: number) {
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
    later(SCROLL_SECONDS, () => void reveal(rolled, pulledAt));
  }
  async function reveal(rolled: Result, at: number) {
    const token = generation;
    play(rarityOf(rolled.item).sound as Sound);
    const shown = await inspect(rolled, at, () => {
      pending = undefined;
      // closing it lands on the new item
      anchor = `pull-${at}`;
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
  get("case-get").onclick = getCase;
  get("close-case").onclick = () => close();
  document.addEventListener("cs2go-inventory-render", (event) => {
    const { store, filter, placeAgent } = (
      event as CustomEvent<{ store: boolean; filter: string; placeAgent: PlaceAgent }>
    ).detail;
    list(store, filter, placeAgent);
  });
  new MutationObserver(() => {
    if (!overlay.classList.contains("hidden")) return;
    closeItemMenu();
    close(false);
  }).observe(overlay, { attributes: true, attributeFilter: ["class"] });
  // runs before the inventory's own Escape handling
  overlay.addEventListener(
    "keydown",
    (event) => {
      if (overlay.dataset.inspect || !stage()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const drop = pending;
        pending = undefined;
        close();
        if (drop) {
          const {
            item: { weapon },
            choice,
          } = drop;
          showDrop(
            weapon === null ? { kind: "gloves", ...choice } : { kind: "weapon", weapon, ...choice },
          );
        }
        return;
      }
      if (event.key !== "Tab") return;
      const controls = [...page.querySelectorAll<HTMLElement>("button, select, [tabindex]")].filter(
        (node) => !node.matches(":disabled") && node.checkVisibility({ visibilityProperty: true }),
      );
      const index = controls.indexOf(document.activeElement as HTMLElement);
      event.stopPropagation();
      event.preventDefault();
      controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
    },
    true,
  );
  return {
    /** Every owned glove, agent and music kit, newest of each source first. */
    cosmetics: (): Cosmetic[] => [...ownedCosmetics(), ...pulledGloves(), ...steamCosmetics()],
    /** Replaces what came from Steam; the caller redraws the inventory. */
    setSteam(containers: SteamContainer[], items: SteamCosmetic[]) {
      store.setSteam(containers);
      setSteamCosmetics(items);
    },
  };
}
export type CaseMenu = ReturnType<typeof setupCaseMenu>;
