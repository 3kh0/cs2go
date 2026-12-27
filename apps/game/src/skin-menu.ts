import { appendInspectText, loadInspectText } from "./native-inspect-text";
import type { Game } from "./game";
import type { AgentTeam } from "./soldier";
import type { WeaponInspectView } from "./weapon-inspect-preview";
import collectionIcons from "./data/collection-icons.json";
import { selectedAgentId } from "./agent-roster";
import { cosmeticName, loadCosmetics, rarities, type CosmeticItem } from "./cosmetic-menu";
import { setupInventoryTooltip } from "./inventory-tooltip";
import {
  matchesSearch,
  searchMarkup,
  searchToggleMarkup,
  setupInventorySearch,
  sortMarkup,
} from "./inventory-search";
import { equipKnife, equippedKnives } from "./equipped-knives";
import { wearCondition } from "./cosmetic-wear";
import {
  equipMarkup,
  inspectButton,
  itemInfoMarkup,
  placeMenu,
  sceneryMarkup,
  setupItemInfo,
  setupScenery,
  shrinkText,
  stepMenu,
} from "./inspect-bar";
import "./inventory-page.css";
import { assetUrl } from "./asset-url";
import {
  skinCatalog,
  skinChoices,
  setSkin,
  type Skin,
  type SkinChoice,
  skinRarityColor,
} from "./skins";
import { weapons as definitions, isKnife } from "./physics";

const defaultColor = "#b0c3d9";
// CS2 stars every knife except the two default ones
const weaponNames = definitions.map((weapon, id) =>
  isKnife(id) && id !== 37 && id !== 38 ? `\u2605 ${weapon.name}` : weapon.name,
);
const rarityOrder = [
  "Consumer Grade",
  "Industrial Grade",
  "Mil-Spec Grade",
  "Restricted",
  "Classified",
  "Covert",
  "Contraband",
];
const weaponTeams = (weapon: number): AgentTeam[] => {
  const team = weapon === 37 ? "ct" : weapon === 38 ? "t" : definitions[weapon].team;
  return team === "ct" || team === "t" ? [team] : ["ct", "t"];
};
export type ImportedItemActions = {
  weapon: number;
  choice: SkinChoice;
  anchor: HTMLElement;
  pointer?: { clientX: number; clientY: number };
  equip: () => void;
};
/** An item shown straight in the inspect view: a case's result, or a look at its contents. */
// .PopupPanel.Hidden in popups_shared
export const POPUP_MS = 500;
export const POPUP_SCALE = 1.2;
/** The case an item is one of, to step through what is in it. */
export type ShownContents = {
  name: string;
  entries: { weapon: number; choice: SkinChoice; name: string; color: string }[];
  /** Which entry is shown. */
  at: number;
  /** The entries and what cannot be inspected. */
  total: number;
};
export type ShownItem = {
  weapon: number;
  choice: SkinChoice;
  /** The drop this is, if it is owned and can be equipped. */
  at?: number;
  contents?: ShownContents;
  /** Comes in over the case page, with CS2's popup transition. */
  reveal: boolean;
  /** Runs as the inspect view takes over the screen. */
  ready: () => void;
  closed: () => void;
};
/** `at` marks a case drop: when it was unboxed, and its identity. */
type InventoryItem = SkinChoice & { weapon: number; at?: number };
export type SkinMenu = ReturnType<typeof setupSkinMenu>;

export function setupSkinMenu(selectKnife: (index: number) => void, getGame: () => Game) {
  const overlay = document.createElement("div");
  overlay.id = "skin-menu";
  overlay.className = "overlay hidden";
  overlay.innerHTML = `<section class="skin-dialog">
    <nav class="inventory-sections" aria-label="Inventory category">${searchToggleMarkup("inventory-search")}<button type="button" id="inventory-everything" aria-current="page">EVERYTHING</button><button type="button" id="inventory-agents">AGENTS</button><button type="button" id="inventory-gloves">GLOVES</button><button type="button" id="inventory-music-kits">MUSIC KITS</button><button type="button" id="inventory-containers">CONTAINERS</button></nav>
    <div class="inventory-toolbar"><label><img class="menu-control-icon" src="${assetUrl("/icons/menu/filter.svg")}" alt="Filter"> <select id="inventory-weapon"><option value="all">All Equipment</option><option value="knives">Knives</option>${definitions.map((weapon, id) => `<option value="${id}">${weapon.name}</option>`).join("")}</select></label><span id="inventory-count"></span><span id="skin-status" role="status" aria-live="polite"></span><div class="inventory-actions"><button id="add-inventory-item" type="button">ADD ITEM</button></div>${searchMarkup("skin-search", "Search inventory")}${sortMarkup("inventory-sort")}</div>
    <div id="skin-grid" class="inventory-grid" role="group" aria-label="Items"></div>
    <section id="weapon-inspect" class="inspect-panel" role="dialog" aria-modal="true" aria-labelledby="skin-title">
      <div id="weapon-inspect-stage" class="inspect-stage" tabindex="0" role="img" aria-label="3D weapon. Drag to rotate; scroll to zoom; arrow keys rotate; Home resets."><span id="weapon-inspect-loading" role="status"></span></div>
      <p id="inspect-contents-title" role="status" hidden><span></span><b></b></p>
      <div id="inspect-contents" role="group" aria-label="Container contents" hidden><button type="button" data-step="-1"><i style="--icon:url('${assetUrl("/ui/inspect/expand.svg")}')"></i><span></span></button><button type="button" data-step="1"><i style="--icon:url('${assetUrl("/ui/inspect/expand.svg")}')"></i><span></span></button></div>
      <div class="inspect-heading"><img id="weapon-inspect-collection-icon" alt="" hidden><div class="inspect-heading-text"><h3 id="skin-title"></h3><p id="weapon-inspect-collection"></p></div></div>
      <div id="weapon-inspect-description" class="inspect-description"></div>
      <div class="inspect-bar">
        ${inspectButton("inspect-view-weapon", "/ui/inspect/p250.svg", "Inspect weapon model", 'data-inspect-view="weapon" aria-pressed="true"')}
        ${inspectButton("inspect-view-first-person", "/ui/inspect/first_person.svg", "First person inspect animation", 'data-inspect-view="first-person" aria-pressed="false"')}
        ${inspectButton("inspect-view-character", "/ui/inspect/ct_silhouette.svg", "Inspect player model", 'data-inspect-view="character" aria-pressed="false"')}
        <div class="inspect-agent" hidden><button id="inspect-agent" type="button" aria-haspopup="menu" aria-expanded="false"><span></span></button><div class="item-menu" role="menu" aria-label="Agent" hidden></div></div>
        ${itemInfoMarkup("weapon-inspect-info", "weapon-inspect-certificate")}
        ${sceneryMarkup("weapon-inspect-scenery")}
        <div class="inspect-actions">${inspectButton("weapon-inspect-customize", "/ui/inspect/moreoptions.svg", "Item actions", 'aria-expanded="false" aria-controls="weapon-inspect-options"')}<div id="weapon-inspect-options" class="item-menu inspect-options" hidden>
          ${equipMarkup}<button type="button" data-add-item>Add to Inventory</button>
          <div id="weapon-inspect-parameters"><div class="item-menu-separator"></div><label for="skin-wear">Wear <output id="skin-condition">Factory New</output></label><input id="skin-wear" type="range" min="0" max="1" step="0.000001"><label>Wear Rating<input id="skin-float" type="number" min="0" max="1" step="0.000001" required></label><label>Pattern Template<input id="skin-seed" type="number" min="0" max="1000" step="1" required></label><button type="button" id="random-seed">Randomize Pattern</button></div>
        </div></div>
        <p id="weapon-inspect-status" class="inspect-status" aria-hidden="true"></p>
        <button type="button" id="close-item-details" class="inspect-close">CLOSE</button>
      </div>
    </section>
    <div id="weapon-inspect-context" class="item-menu" role="menu" aria-label="Item actions" hidden><button id="weapon-action-inspect" type="button" role="menuitem">Inspect</button><div class="item-menu-separator"></div>${equipMarkup}<button type="button" role="menuitem" data-add-item>Add to Inventory</button><button id="weapon-action-customize" type="button" role="menuitem">Edit Wear and Pattern</button></div>
  </section>`;
  document.getElementById("app")!.append(overlay);
  setupInventoryTooltip(overlay);
  const get = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
  for (const category of ["agents", "gloves"])
    get(`inventory-${category}`).onclick = () => {
      document.dispatchEvent(new CustomEvent("cs2go-cosmetic-menu", { detail: category }));
    };
  const grid = get("skin-grid"),
    search = get<HTMLInputElement>("skin-search"),
    sort = get<HTMLSelectElement>("inventory-sort"),
    weaponFilter = get<HTMLSelectElement>("inventory-weapon"),
    wear = get<HTMLInputElement>("skin-wear"),
    float = get<HTMLInputElement>("skin-float"),
    seed = get<HTMLInputElement>("skin-seed"),
    context = get("weapon-inspect-context"),
    options = get("weapon-inspect-options"),
    customize = get<HTMLButtonElement>("weapon-inspect-customize"),
    description = get("weapon-inspect-description"),
    title = get("skin-title"),
    agentButton = get<HTMLButtonElement>("inspect-agent"),
    agentHost = agentButton.parentElement!,
    agentMenu = agentButton.nextElementSibling as HTMLElement;
  const views = [...overlay.querySelectorAll<HTMLButtonElement>("[data-inspect-view]")];
  let catalog: (Skin & { phase?: string })[] = [],
    weapon = 0,
    draft: SkinChoice = { ...skinChoices[0] },
    busy = false,
    adding = false,
    filter = "all",
    collections: Awaited<ReturnType<typeof loadInspectText>> | undefined,
    view: WeaponInspectView = "weapon",
    agents: CosmeticItem[] = [],
    agent: CosmeticItem | undefined,
    importedItem: ImportedItemActions | undefined,
    shownItem: ShownItem | undefined,
    owned: InventoryItem | undefined,
    selectionAnchor: HTMLElement | undefined;
  const info = setupItemInfo(
    get<HTMLButtonElement>("weapon-inspect-info"),
    get("weapon-inspect-certificate"),
  );
  const scenery = setupScenery(get<HTMLButtonElement>("weapon-inspect-scenery"), getGame, () =>
    getGame().weaponInspectPreview!.changeScenery(getGame().renderer),
  );
  const setStatus = (text: string) => {
    get("skin-status").textContent = get("weapon-inspect-status").textContent = text;
  };
  const inspecting = () => !!overlay.dataset.inspect && !overlay.classList.contains("hidden");
  const currentSkin = () =>
    catalog.find((entry) => entry.id === draft.id && entry.weapon === weapon);
  /** The copy in use, when there are several with the same finish. */
  const wornItem = (id: number) => {
    const { id: skin, wear, seed } = skinChoices[id];
    const copies = items.filter((item) => item.weapon === id && item.id === skin);
    return copies.find((item) => item.wear === wear && item.seed === seed) ?? copies[0];
  };
  const equippedTeams = (id: number, skin: string, item?: InventoryItem) =>
    skinChoices[id].id !== skin || (item && item !== wornItem(id))
      ? []
      : isKnife(id)
        ? weaponTeams(id).filter((team) => equippedKnives[team] === id)
        : weaponTeams(id);
  function prewarmInspection() {
    return import("./inspection-lighting").then(({ prepareInspectionLighting }) =>
      prepareInspectionLighting(getGame().renderer),
    );
  }
  const finder = setupInventorySearch(overlay.querySelector(".skin-dialog")!, grid);
  function setSearch(open: boolean) {
    // the filter is out of sight while searching
    if (open && filter !== "containers") setFilter("all");
    finder.setOpen(open);
    list();
  }
  get("inventory-search").onclick = () => setSearch(!finder.isOpen());
  function setFilter(next: string) {
    filter = next;
    const containers = next === "containers";
    overlay.toggleAttribute("data-containers", containers);
    for (const [id, current] of [
      ["inventory-everything", !containers],
      ["inventory-containers", containers],
    ] as const)
      if (current) get(id).setAttribute("aria-current", "page");
      else get(id).removeAttribute("aria-current");
    if (containers) setAdding(false);
    else weaponFilter.value = next;
  }
  get("inventory-everything").onclick = () => {
    if (filter === "containers") setFilter("all");
    setSearch(false);
  };
  get("inventory-containers").onclick = () => {
    setFilter("containers");
    setSearch(false);
  };
  weaponFilter.onchange = () => {
    setFilter(weaponFilter.value);
    list();
  };
  search.oninput = () => list();
  sort.onchange = async () => {
    if (sort.value === "collection") collections ??= await loadInspectText().catch(() => undefined);
    list();
  };

  let textGeneration = 0;
  const fitTitle = () => {
    if (inspecting()) shrinkText(title);
  };
  new ResizeObserver(fitTitle).observe(overlay);
  async function updateDescription() {
    if (!overlay.dataset.inspect) return;
    const version = ++textGeneration;
    const selectedWeapon = weapon;
    const selectedFinish = draft.id;
    description.replaceChildren();
    get("weapon-inspect-collection").textContent = "";
    const icon = get<HTMLImageElement>("weapon-inspect-collection-icon");
    icon.hidden = true;
    icon.removeAttribute("src");
    try {
      const text = await loadInspectText();
      if (
        version !== textGeneration ||
        !overlay.dataset.inspect ||
        overlay.classList.contains("hidden")
      )
        return;
      const skin = catalog.find(
        (entry) => entry.id === selectedFinish && entry.weapon === selectedWeapon,
      );
      const collection = text.finishCollections[selectedFinish];
      get("weapon-inspect-collection").textContent =
        collection === undefined ? "" : text.collections[collection];
      const collectionName = collection === undefined ? "" : text.collections[collection];
      const iconFile = collectionIcons[collectionName as keyof typeof collectionIcons];
      if (iconFile) {
        icon.src = assetUrl(`/ui/collections/${iconFile}`);
        icon.hidden = false;
      }
      const weaponDescription = text.weapons[selectedWeapon];
      const paintDescription = skin ? text.paints[String(skin.paint)] : "";
      appendInspectText(
        description,
        [weaponDescription, paintDescription].filter(Boolean).join(" "),
      );
    } catch {
      // A missing optional description never prevents inspecting or equipping.
    }
  }
  let previewLoad: Promise<void> | undefined;
  let previewGeneration = 0;
  let inspectionIntent = 0;
  function ensurePreview() {
    return (previewLoad ??= import("./weapon-inspect-preview")
      .then(({ WeaponInspectPreview }) => {
        getGame().weaponInspectPreview = new WeaponInspectPreview(
          get("weapon-inspect-stage"),
          getGame().settings,
        );
      })
      .catch((error: unknown) => {
        previewLoad = undefined;
        throw error;
      }));
  }
  const closeOptions = () => {
    options.hidden = true;
    customize.setAttribute("aria-expanded", "false");
  };
  const closeAgents = () => {
    agentMenu.hidden = true;
    agentButton.setAttribute("aria-expanded", "false");
  };
  function closePopups() {
    closeOptions();
    closeAgents();
    scenery.close();
    info.close();
  }
  let inspectionTransition: Animation[] = [];
  let closingInspect = false;
  function cancelInspectionTransition() {
    for (const animation of inspectionTransition) animation.cancel();
    inspectionTransition = [];
    closingInspect = false;
  }
  function animateInspection(opening: boolean, reveal = false) {
    cancelInspectionTransition();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const timing = {
      duration: reveal ? POPUP_MS : 220,
      easing: reveal ? "ease-in-out" : "ease-out",
      fill: "forwards" as const,
    };
    const scale = `scale(${reveal ? POPUP_SCALE : 1.015})`;
    // The scene uses the shared canvas; animate it alongside the overlay so the
    // weapon and backdrop fade together without changing the draggable stage.
    inspectionTransition = [
      getGame().renderer.domElement.animate(
        opening
          ? [
              { opacity: 0, transform: scale },
              { opacity: 1, transform: "scale(1)" },
            ]
          : [
              { opacity: 1, transform: "scale(1)" },
              { opacity: 0, transform: scale },
            ],
        timing,
      ),
      get("weapon-inspect").animate(
        opening
          ? [{ opacity: 0, ...(reveal && { transform: scale }) }, { opacity: 1 }]
          : [{ opacity: 1 }, { opacity: 0 }],
        timing,
      ),
    ];
    return Promise.all(inspectionTransition.map((animation) => animation.finished)).catch(() => {});
  }
  async function closeInspect() {
    if (closingInspect) return;
    const intent = ++inspectionIntent;
    previewGeneration++;
    textGeneration++;
    closePopups();
    const transition = animateInspection(false);
    closingInspect = true;
    await transition;
    if (intent !== inspectionIntent) return;
    cancelInspectionTransition();
    delete overlay.dataset.inspect;
    getGame().weaponInspectPreview?.hide();
    const shown = shownItem;
    shownItem = undefined;
    if (shown) shown.closed();
    else selectionAnchor?.focus();
  }
  function markView(next: WeaponInspectView) {
    view = overlay.dataset.view = next;
    for (const button of views)
      button.setAttribute("aria-pressed", String(button.dataset.inspectView === next));
    agentHost.hidden = next !== "character";
    closeAgents();
  }
  /** The side whose hands and agents go with this weapon. */
  function viewTeam() {
    const teams = weaponTeams(weapon);
    const { team } = getGame();
    const owners = isKnife(weapon) ? equippedTeams(weapon, draft.id) : teams;
    return owners.includes(team) ? team : (owners[0] ?? teams[0]);
  }
  async function showCharacter(next: CosmeticItem) {
    const version = ++previewGeneration;
    const game = getGame();
    agent = next;
    const label = agentButton.querySelector("span")!;
    label.textContent = cosmeticName(next);
    label.style.setProperty("--item-rarity", rarities[next.rarity].color);
    setStatus("");
    try {
      await game.weaponInspectPreview!.showCharacter(game.renderer, next.teams[0], next.agent!);
    } catch {
      if (version === previewGeneration) setStatus("This agent could not load. Please try again.");
    }
  }
  async function setView(next: WeaponInspectView) {
    const preview = getGame().weaponInspectPreview;
    if (!preview || !inspecting()) return;
    markView(next);
    previewGeneration++;
    if (next === "weapon") return preview.showWeapon();
    if (next === "first-person") return preview.showFirstPerson(viewTeam());
    const intent = inspectionIntent;
    try {
      agents = agents.length ? agents : await loadCosmetics("agents");
    } catch {
      setStatus("Agents could not load. Please try again.");
      return;
    }
    if (intent !== inspectionIntent || view !== "character") return;
    const teams = weaponTeams(weapon);
    const wanted = selectedAgentId(viewTeam());
    const choice =
      agent && teams.includes(agent.teams[0])
        ? agent
        : (agents.find((entry) => entry.id === wanted) ??
          agents.find((entry) => entry.teams[0] === viewTeam())!);
    await showCharacter(choice);
  }
  for (const button of views)
    button.onclick = () => void setView(button.dataset.inspectView as WeaponInspectView);
  agentButton.onclick = () => {
    if (!agentMenu.hidden) return closeAgents();
    const teams = weaponTeams(weapon);
    agentMenu.replaceChildren(
      ...agents
        .filter((entry) => teams.includes(entry.teams[0]))
        .sort(
          (a, b) =>
            rarities[b.rarity].rank - rarities[a.rarity].rank ||
            cosmeticName(a).localeCompare(cosmeticName(b)),
        )
        .map((entry) => {
          const button = document.createElement("button");
          button.type = "button";
          button.setAttribute("role", "menuitemradio");
          button.setAttribute("aria-checked", String(entry === agent));
          button.style.setProperty("--item-rarity", rarities[entry.rarity].color);
          button.textContent = cosmeticName(entry);
          button.onclick = () => {
            closeAgents();
            agentButton.focus();
            void showCharacter(entry);
          };
          return button;
        }),
    );
    agentMenu.hidden = false;
    agentButton.setAttribute("aria-expanded", "true");
    agentMenu.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus();
  };
  const contents = get("inspect-contents");
  const contentsTitle = get("inspect-contents-title");
  const stepButtons = [...contents.querySelectorAll("button")];
  function showContents() {
    const list = shownItem?.contents;
    contents.hidden = contentsTitle.hidden = !list;
    if (!list) return;
    contentsTitle.querySelector("span")!.textContent = `Inspecting the ${list.name}`;
    contentsTitle.querySelector("b")!.textContent = `${list.at + 1}/${list.total}`;
    for (const button of stepButtons) {
      const back = button.dataset.step === "-1";
      const entry = list.entries[list.at + Number(button.dataset.step)];
      button.disabled = !entry;
      button.querySelector("span")!.textContent = entry?.name ?? "";
      button.ariaLabel = `${back ? "Previous" : "Next"} item${entry ? `: ${entry.name}` : ""}`;
      button.style.setProperty("--item-rarity", entry?.color ?? "transparent");
    }
  }
  function step(by: number) {
    const list = shownItem?.contents;
    const entry = list?.entries[list.at + by];
    if (!list || !entry || closingInspect) return;
    list.at += by;
    weapon = entry.weapon;
    draft = { ...entry.choice };
    closePopups();
    setStatus("");
    markView("weapon");
    getGame().weaponInspectPreview!.showWeapon();
    showContents();
    detail();
    // a disabled button drops the focus
    if (document.activeElement?.matches(":disabled"))
      (stepButtons.find((button) => !button.disabled) ?? get("weapon-inspect-stage")).focus();
  }
  for (const button of stepButtons) button.onclick = () => step(Number(button.dataset.step));
  async function updatePreview() {
    if (!inspecting()) return;
    const version = ++previewGeneration;
    info.set(currentSkin()?.paint, draft.wear, draft.seed);
    get("weapon-inspect-loading").textContent = "Loading item...";
    try {
      await ensurePreview();
      if (version !== previewGeneration || !inspecting()) return;
      await getGame().weaponInspectPreview!.show(
        getGame().renderer,
        weapon,
        { ...draft },
        !shownItem?.contents,
      );
      if (version === previewGeneration) get("weapon-inspect-loading").textContent = "";
      if (version === previewGeneration && view === "character" && agent)
        await showCharacter(agent);
    } catch {
      if (version === previewGeneration)
        get("weapon-inspect-loading").textContent =
          "This item could not load. Close and inspect again to retry.";
    }
  }
  async function inspectSelected(edit = false) {
    const intent = ++inspectionIntent;
    const selectedWeapon = weapon;
    const selectedChoice = { ...draft };
    context.hidden = true;
    setStatus("Preparing inspection...");
    try {
      await Promise.all([prewarmInspection(), ensurePreview()]);
      await getGame().weaponInspectPreview!.prepare(
        getGame().renderer,
        selectedWeapon,
        selectedChoice,
      );
    } catch {
      setStatus("Inspection could not load. Please try again.");
      if (intent === inspectionIntent && shownItem) {
        shownItem.closed();
        shownItem = undefined;
      }
      return;
    }
    if (
      intent !== inspectionIntent ||
      overlay.classList.contains("hidden") ||
      weapon !== selectedWeapon ||
      draft.id !== selectedChoice.id
    )
      return;
    context.hidden = true;
    overlay.dataset.inspect = "true";
    shownItem?.ready();
    setStatus("");
    closePopups();
    markView("weapon");
    if (edit) {
      options.hidden = false;
      customize.setAttribute("aria-expanded", "true");
    }
    showContents();
    detail();
    get("weapon-inspect-stage").focus();
    void animateInspection(true, shownItem?.reveal).then(() => {
      if (intent === inspectionIntent && !closingInspect) cancelInspectionTransition();
    });
  }
  get("close-item-details").onclick = closeInspect;
  customize.onclick = () => {
    const opening = options.hidden;
    options.hidden = !opening;
    customize.setAttribute("aria-expanded", String(opening));
  };
  get("weapon-action-inspect").onclick = () => void inspectSelected();
  get("weapon-action-customize").onclick = () => void inspectSelected(true);
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (!context.contains(target)) context.hidden = true;
    if (!customize.parentElement!.contains(target)) closeOptions();
    if (!agentHost.contains(target)) closeAgents();
  });
  new MutationObserver(() => {
    if (inspecting() && !overlay.dataset.musicKits) return;
    ++inspectionIntent;
    ++previewGeneration;
    if (overlay.classList.contains("hidden")) shownItem = undefined;
    cancelInspectionTransition();
    getGame().weaponInspectPreview?.hide();
    delete overlay.dataset.view;
    context.hidden = true;
    closePopups();
  }).observe(overlay, {
    attributes: true,
    attributeFilter: ["class", "data-inspect", "data-music-kits"],
  });
  document.addEventListener("cs2go-inventory-filter", (event) => {
    setFilter((event as CustomEvent<string>).detail);
    list();
  });
  let items: InventoryItem[] = [];
  const tileItems = new WeakMap<HTMLElement, InventoryItem>();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem("cs2go-local-inventory") || "[]");
    if (Array.isArray(saved))
      items = saved.filter(
        (item): item is InventoryItem =>
          !!item &&
          Number.isInteger(item.weapon) &&
          !!definitions[item.weapon] &&
          typeof item.id === "string" &&
          Number.isFinite(item.wear) &&
          item.wear >= 0 &&
          item.wear <= 1 &&
          Number.isInteger(item.seed) &&
          item.seed >= 0 &&
          item.seed <= 1000 &&
          (item.at === undefined || Number.isFinite(item.at)),
      );
  } catch {
    /* Use an empty collection if storage is unavailable. */
  }
  // Keep previously equipped finishes available when migrating from the catalog UI.
  skinChoices.forEach((choice, weapon) => {
    if (choice.id && !items.some((item) => item.weapon === weapon && item.id === choice.id))
      items.push({ weapon, ...choice });
  });
  function setAdding(next: boolean) {
    adding = next;
    delete overlay.dataset.inspect;
    get("add-inventory-item").textContent = adding ? "BACK TO INVENTORY" : "ADD ITEM";
  }
  get("add-inventory-item").onclick = async () => {
    if (busy) return;
    setAdding(!adding);
    setStatus("");
    if (adding) {
      setStatus("Loading finishes...");
      try {
        await loadCatalog();
        setStatus("");
      } catch {
        setStatus("Skin catalog could not load. Try again.");
      }
    }
    refresh();
  };
  /** Finishes belong to a weapon on both sides; only knives are chosen per team. */
  function refreshActions() {
    const saved = skinChoices[weapon];
    const same =
      saved.id === draft.id &&
      (!draft.id || (saved.wear === draft.wear && saved.seed === draft.seed));
    const teams = weaponTeams(weapon);
    const can = (team: AgentTeam) =>
      teams.includes(team) && !(same && equippedTeams(weapon, draft.id).includes(team));
    for (const button of overlay.querySelectorAll<HTMLButtonElement>(
      "#weapon-inspect [data-equip-team], #weapon-inspect-context [data-equip-team]",
    )) {
      const team = button.dataset.equipTeam as AgentTeam | "both";
      button.hidden =
        adding ||
        (!!shownItem && !owned) ||
        (team === "both"
          ? !(can("ct") && can("t"))
          : !can(team) || (teams.length > 1 && !isKnife(weapon)));
      button.disabled = busy;
    }
    for (const button of overlay.querySelectorAll<HTMLButtonElement>("[data-add-item]")) {
      button.hidden = !adding;
      button.disabled = busy;
    }
    const editable = !!currentSkin() && !importedItem && !shownItem && !owned?.at;
    get("weapon-action-customize").hidden = get("weapon-inspect-parameters").hidden = !editable;
    customize.hidden = !editable && !options.querySelector(":scope > button:not([hidden])");
    grid.querySelectorAll<HTMLButtonElement>("[data-skin]").forEach((button) => {
      const id = Number(button.dataset.itemWeapon);
      button.disabled = busy;
      const item = tileItems.get(button);
      button.dataset.equipped = adding
        ? ""
        : equippedTeams(id, button.dataset.skin!, item).join(" ");
      button.setAttribute(
        "aria-pressed",
        String(
          button.dataset.skin === draft.id &&
            id === weapon &&
            (!item || item === (owned ?? wornItem(id))),
        ),
      );
    });
  }
  function detail() {
    const skin = currentSkin();
    title.textContent = weaponNames[weapon] + (skin ? ` | ${skin.name}` : "");
    get("weapon-inspect").style.setProperty(
      "--item-rarity",
      skinRarityColor(draft.id) || defaultColor,
    );
    fitTitle();
    void updateDescription();
    info.set(skin?.paint, draft.wear, draft.seed);
    void updatePreview();
    // the field rejects more decimals than its step, which would block equipping
    wear.value = float.value = String(Number(draft.wear.toFixed(6)));
    seed.value = String(draft.seed);
    get("skin-condition").textContent = wearCondition(draft.wear);
    refreshActions();
  }
  function openItemActions(anchor: HTMLElement, pointer?: { clientX: number; clientY: number }) {
    context.dataset.inspects = isKnife(weapon) ? "knife" : "weapon";
    placeMenu(context, overlay, anchor, pointer);
    get("weapon-action-inspect").focus();
  }
  document.addEventListener("cs2go-imported-item-actions", async (event) => {
    const selected = (event as CustomEvent<ImportedItemActions>).detail;
    const intent = ++inspectionIntent;
    try {
      await loadCatalog();
      if (
        !catalog.some((skin) => skin.weapon === selected.weapon && skin.id === selected.choice.id)
      ) {
        const skin = (await skinCatalog()).find(
          (skin) => skin.weapon === selected.weapon && skin.id === selected.choice.id,
        );
        if (skin) catalog.push(skin);
      }
    } catch {
      setStatus("Skin catalog could not load. Try again.");
      return;
    }
    if (intent !== inspectionIntent || !selected.anchor.isConnected) return;
    importedItem = selected;
    shownItem = owned = undefined;
    selectionAnchor = selected.anchor;
    weapon = selected.weapon;
    draft = { ...selected.choice };
    setStatus("");
    detail();
    openItemActions(selected.anchor, selected.pointer);
  });
  function list() {
    context.hidden = true;
    grid.replaceChildren();
    const matches = (id: number) =>
      filter === "all" || (filter === "knives" ? isKnife(id) : id === Number(filter));
    const copies = (id: number, skin: string) =>
      adding ? [] : items.filter((item) => item.weapon === id && item.id === skin);
    type Entry = Pick<Skin, "id" | "name" | "weapon" | "image" | "rarity"> & {
      paint?: number;
      owned?: InventoryItem;
    };
    const entries: Entry[] = [
      ...definitions.flatMap((_, id) =>
        matches(id) &&
        (adding ||
          !isKnife(id) ||
          id === 37 ||
          id === 38 ||
          Object.values(equippedKnives).includes(id) ||
          items.some((item) => item.weapon === id))
          ? (copies(id, "").length ? copies(id, "") : [undefined]).map((owned) => ({
              id: "",
              name: "",
              weapon: id,
              image: `/skins/defaults/${id}.webp`,
              rarity: "",
              owned,
            }))
          : [],
      ),
      ...catalog
        .filter((skin) => matches(skin.weapon))
        .flatMap((skin): Entry[] =>
          adding
            ? skin.phase && skin.phase !== "Phase 1"
              ? []
              : [skin]
            : copies(skin.weapon, skin.id).map((owned) => ({ ...skin, owned })),
        ),
    ].filter((item) => matchesSearch(`${weaponNames[item.weapon]} ${item.name}`, search.value));
    const byName = new Intl.Collator().compare;
    const label = (item: Entry) => `${definitions[item.weapon].name} ${item.name}`;
    // knives share the top quality with gloves, above every gun
    const quality = (item: Entry) =>
      item.id ? rarityOrder.indexOf(item.rarity) + (isKnife(item.weapon) ? 10 : 1) : 0;
    const ages = new Map(items.map((item, index) => [item, index]));
    // the catalog's paint numbers follow the order the finishes were released in
    const age = (item: Entry) =>
      adding ? (item.paint ?? 0) : item.id && item.owned ? ages.get(item.owned)! + 1 : 0;
    const collection = (item: Entry) => {
      const index = collections?.finishCollections[item.id];
      return index === undefined ? "\uffff" : collections!.collections[index];
    };
    const order: Record<string, (item: Entry) => number> = {
      newest: (item) => -(item.owned?.at ?? 0),
      quality: (item) => -quality(item),
      equipped: (item) => -equippedTeams(item.weapon, item.id, item.owned).length,
    };
    const key = order[sort.value] ?? (() => 0);
    const text: Record<string, (item: Entry) => string> = {
      type: (item) => definitions[item.weapon].label,
      collection,
    };
    const group = text[sort.value] ?? (() => "");
    entries.sort(
      (a, b) =>
        key(a) - key(b) ||
        (sort.value === "newest" ? age(b) - age(a) : 0) ||
        byName(group(a), group(b)) ||
        byName(label(a), label(b)),
    );
    get("inventory-count").textContent = `${entries.length} items`;
    for (const item of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "inventory-tile";
      button.dataset.skin = item.id;
      button.dataset.itemWeapon = String(item.weapon);
      button.dataset.kind = definitions[item.weapon].label;
      if (item.owned) tileItems.set(button, item.owned);
      const tooltipChoice =
        item.owned ??
        (skinChoices[item.weapon].id === item.id ? skinChoices[item.weapon] : undefined);
      if (tooltipChoice) button.dataset.wear = String(tooltipChoice.wear);
      button.style.setProperty("--item-rarity", skinRarityColor(item.id) || defaultColor);
      button.setAttribute(
        "aria-label",
        `${definitions[item.weapon].name} | ${item.name || "Default"}`,
      );
      button.setAttribute("aria-haspopup", "menu");
      button.innerHTML = `<div class="inventory-item-art"><img loading="lazy" decoding="async" alt=""><div class="item-dots"><i data-dot="ct"></i><i data-dot="t"></i></div></div><b></b><span></span>`;
      button.querySelector("img")!.src = assetUrl(item.image);
      button.querySelector("b")!.textContent = weaponNames[item.weapon];
      button.querySelector("span")!.textContent = item.name;
      const choose = (event?: MouseEvent) => {
        inspectionIntent++;
        weapon = item.weapon;
        ({ owned } = item);
        draft = owned
          ? { id: owned.id, wear: owned.wear, seed: owned.seed }
          : { ...skinChoices[weapon], id: item.id };
        setStatus("");
        importedItem = shownItem = undefined;
        selectionAnchor = button;
        detail();
        openItemActions(button, event);
      };
      button.onclick = (event) => choose(event.detail ? event : undefined);
      button.oncontextmenu = (event) => {
        event.preventDefault();
        choose(event);
      };
      grid.append(button);
    }
    if (!entries.length)
      grid.textContent = "No matching items. Use Add Item to grow your collection.";
    refreshActions();
    document.dispatchEvent(
      new CustomEvent("cs2go-inventory-render", { detail: { adding, filter } }),
    );
  }
  function refresh() {
    list();
    detail();
  }
  function edit(change: Partial<SkinChoice>) {
    Object.assign(draft, change);
    get("skin-condition").textContent = wearCondition(draft.wear);
    setStatus("");
    refreshActions();
    void updatePreview();
  }
  wear.oninput = () => {
    float.value = wear.value;
    edit({ wear: Number(wear.value) });
  };
  float.oninput = () => {
    if (!float.validity.valid) return;
    wear.value = float.value;
    edit({ wear: Number(float.value) });
  };
  seed.oninput = () => {
    if (seed.validity.valid) edit({ seed: Number(seed.value) });
  };
  get("random-seed").onclick = () => {
    seed.value = String(Math.floor(Math.random() * 1001));
    edit({ seed: Number(seed.value) });
  };
  const editsValid = () => options.hidden || (float.reportValidity() && seed.reportValidity());
  function own(item: InventoryItem) {
    // a drop is never overwritten
    const existing = items.findIndex(
      (other) => !other.at && other.weapon === item.weapon && other.id === item.id,
    );
    if (existing >= 0) items[existing] = item;
    else items.push(item);
    return saveItems();
  }
  function saveItems() {
    try {
      localStorage.setItem("cs2go-local-inventory", JSON.stringify(items));
      return true;
    } catch {
      return false;
    }
  }
  function addItem() {
    if (busy || !editsValid()) return;
    const saved = own({ weapon, ...draft });
    finishAdding(
      saved
        ? "Added to your inventory."
        : "Added for this session. Browser storage is unavailable.",
    );
  }
  function finishAdding(status: string) {
    setAdding(false);
    setStatus(status);
    refresh();
  }
  async function equip(teams: AgentTeam[]) {
    if (busy || !editsValid()) return;
    context.hidden = true;
    const imported = importedItem;
    const selected = owned;
    const index = weapon;
    const choice = { ...draft };
    busy = true;
    setStatus("Preparing your finish...");
    refreshActions();
    try {
      if (imported) imported.equip();
      else await setSkin(index, choice);
      if (isKnife(index)) {
        for (const team of teams) equipKnife(team, index, true);
        if (teams.includes(getGame().team)) selectKnife(index);
      }
      if (!imported) {
        if (selected) {
          Object.assign(selected, choice);
          saveItems();
        }
        const team = teams.length > 1 ? "both teams" : teams[0].toUpperCase();
        setStatus(`${title.textContent} equipped on ${team}.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The finish could not load. Try again.");
    } finally {
      busy = false;
      refreshActions();
      if (!inspecting()) selectionAnchor?.focus();
      else if (shownItem) {
        // the menu that held focus has nothing left to offer
        closeOptions();
        get("weapon-inspect-stage").focus();
      }
    }
  }
  overlay.querySelector(".skin-dialog")!.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>(
      "[data-equip-team], [data-add-item]",
    );
    if (!button) return;
    if (button.hasAttribute("data-add-item")) return addItem();
    const team = button.dataset.equipTeam as AgentTeam | "both";
    void equip(team === "both" ? ["ct", "t"] : isKnife(weapon) ? [team] : weaponTeams(weapon));
  });
  for (const menu of [context, agentMenu])
    menu.addEventListener("keydown", (event) => stepMenu(menu, event));
  overlay.addEventListener("keydown", (event) => {
    if (event.code !== "Escape") return;
    event.stopPropagation();
    if (info.dismiss() || scenery.dismiss()) return;
    if (!context.hidden) {
      context.hidden = true;
      selectionAnchor?.focus();
    } else if (!agentMenu.hidden) closeAgents();
    else if (!options.hidden) closeOptions();
    else if (overlay.dataset.inspect) void closeInspect();
    else if (finder.isOpen()) setSearch(false);
    else overlay.classList.add("hidden");
  });
  async function loadCatalog() {
    catalog = (await skinCatalog()).flatMap((skin) => {
      const family = /^(Gamma Doppler|Doppler) \| (.+)$/.exec(skin.name);
      if (!family) return [skin];
      // CS2 never names the phase, and only a drop can be any but the first
      return [{ ...skin, name: family[1], phase: family[2] }];
    });
  }
  for (const id of ["skins-button", "pause-skins"])
    get(id).onclick = async () => {
      overlay.classList.remove("hidden");
      void prewarmInspection().catch(() => {});
      setStatus("Loading finishes...");
      try {
        if (adding || items.some((item) => item.id)) await loadCatalog();
        draft = { ...skinChoices[weapon] };
        setStatus("");
        setSearch(false);
        refresh();
      } catch {
        setStatus("Skin catalog could not load. Close and reopen to retry.");
      }
    };
  return {
    setStatus,
    finishAdding,
    refresh: list,
    /** Loads an item's model behind whatever is on screen. */
    async warm(weapon: number, choice: SkinChoice) {
      await Promise.all([prewarmInspection(), ensurePreview(), loadCatalog()]);
      await getGame().weaponInspectPreview!.prepare(getGame().renderer, weapon, choice);
    },
    async show(item: ShownItem) {
      const intent = ++inspectionIntent;
      setAdding(false);
      importedItem = undefined;
      shownItem = item;
      owned = item.at ? items.find(({ at }) => at === item.at) : undefined;
      weapon = item.weapon;
      draft = { ...item.choice };
      await loadCatalog().catch(() => {});
      if (intent === inspectionIntent) await inspectSelected();
    },
    loadCatalog,
    /** Puts case drops in the inventory, each as its own copy and only once. */
    receive(drops: Required<InventoryItem>[]) {
      const missing = drops.filter((drop) => !items.some(({ at }) => at === drop.at));
      for (const drop of missing) {
        const same = items.find(
          (item) =>
            !item.at &&
            item.weapon === drop.weapon &&
            item.id === drop.id &&
            item.wear === drop.wear &&
            item.seed === drop.seed,
        );
        if (same) same.at = drop.at;
        else items.push(drop);
      }
      if (missing.length) saveItems();
    },
    /** Opens the usual item menu for a drop. */
    async dropActions(drop: number, anchor: HTMLElement, pointer?: MouseEvent) {
      const item = items.find(({ at }) => at === drop);
      if (!item) return;
      const intent = ++inspectionIntent;
      await loadCatalog().catch(() => {});
      if (intent !== inspectionIntent || !anchor.isConnected) return;
      importedItem = shownItem = undefined;
      owned = item;
      selectionAnchor = anchor;
      weapon = item.weapon;
      draft = { id: item.id, wear: item.wear, seed: item.seed };
      setStatus("");
      detail();
      openItemActions(anchor, pointer);
    },
    /** Drops a pending show(). */
    cancelShow() {
      ++inspectionIntent;
      shownItem = undefined;
    },
  };
}
