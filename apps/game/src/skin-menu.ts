import { appendInspectText, loadInspectText } from "./native-inspect-text";
import type { Game } from "./game";
import type { AgentTeam } from "./soldier";
import type { WeaponInspectView } from "./weapon-inspect-preview";
import collectionIcons from "./data/collection-icons.json";
import { selectedAgentId } from "./agent-roster";
import { cosmeticName, loadCosmetics, rarities, type CosmeticItem } from "./cosmetic-menu";
import { setupInventoryTooltip } from "./inventory-tooltip";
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

export function setupSkinMenu(selectKnife: (index: number) => void, getGame: () => Game) {
  const overlay = document.createElement("div");
  overlay.id = "skin-menu";
  overlay.className = "overlay hidden";
  overlay.innerHTML = `<section class="skin-dialog">
    <nav class="inventory-sections" aria-label="Inventory category"><button type="button" id="inventory-search" class="inventory-search-toggle" aria-label="Search inventory" aria-expanded="false"><img src="${assetUrl("/icons/menu/search.svg")}" alt=""></button><button type="button" id="inventory-everything" aria-current="page">EVERYTHING</button><button type="button" id="inventory-agents">AGENTS</button><button type="button" id="inventory-gloves">GLOVES</button><button type="button" id="inventory-music-kits">MUSIC KITS</button></nav>
    <div class="inventory-toolbar"><label><img class="menu-control-icon" src="${assetUrl("/icons/menu/filter.svg")}" alt="Filter"> <select id="inventory-weapon"><option value="all">All Equipment</option><option value="knives">Knives</option>${definitions.map((weapon, id) => `<option value="${id}">${weapon.name}</option>`).join("")}</select></label><span id="inventory-count"></span><span id="skin-status" role="status" aria-live="polite"></span><div class="inventory-actions"><button id="add-inventory-item" type="button">ADD ITEM</button></div><label class="inventory-sort"><img class="menu-control-icon" src="${assetUrl("/icons/menu/sort.svg")}" alt="Sort"> <select id="inventory-sort"><option value="quality">Quality</option><option value="name">Alphabetical</option><option value="weapon">Equip Slot</option><option value="equipped">Equipped</option></select></label></div>
    <label class="inventory-search" hidden><span class="visually-hidden">Search inventory</span><input id="skin-search" type="search" placeholder="Search Items" autocomplete="off"></label>
    <div id="skin-grid" class="inventory-grid" role="group" aria-label="Items"></div>
    <section id="weapon-inspect" class="inspect-panel" role="dialog" aria-modal="true" aria-labelledby="skin-title">
      <div id="weapon-inspect-stage" class="inspect-stage" tabindex="0" role="img" aria-label="3D weapon. Drag to rotate; scroll to zoom; arrow keys rotate; Home resets."><span id="weapon-inspect-loading" role="status"></span></div>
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
  let catalog: Skin[] = [],
    weapon = 0,
    draft: SkinChoice = { ...skinChoices[0] },
    busy = false,
    adding = false,
    filter = "all",
    view: WeaponInspectView = "weapon",
    agents: CosmeticItem[] = [],
    agent: CosmeticItem | undefined,
    importedItem: ImportedItemActions | undefined,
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
  const equippedTeams = (id: number, skin: string) =>
    skinChoices[id].id !== skin
      ? []
      : isKnife(id)
        ? weaponTeams(id).filter((team) => equippedKnives[team] === id)
        : weaponTeams(id);
  function prewarmInspection() {
    return import("./inspection-lighting").then(({ prepareInspectionLighting }) =>
      prepareInspectionLighting(getGame().renderer),
    );
  }
  function setSearch(open: boolean) {
    search.parentElement!.hidden = !open;
    get("inventory-search").setAttribute("aria-expanded", String(open));
    if (open) search.focus();
    else {
      search.value = "";
      list();
    }
  }
  const searching = () => !search.parentElement!.hidden;
  get("inventory-search").onclick = () => setSearch(!searching());
  get("inventory-everything").onclick = () => setSearch(false);
  weaponFilter.onchange = () => {
    filter = weaponFilter.value;
    list();
  };
  sort.onchange = search.oninput = () => list();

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
  function animateInspection(opening: boolean) {
    cancelInspectionTransition();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const timing = { duration: 220, easing: "ease-out", fill: "forwards" as const };
    // The scene uses the shared canvas; animate it alongside the overlay so the
    // weapon and backdrop fade together without changing the draggable stage.
    inspectionTransition = [
      getGame().renderer.domElement.animate(
        opening
          ? [
              { opacity: 0, transform: "scale(1.015)" },
              { opacity: 1, transform: "scale(1)" },
            ]
          : [
              { opacity: 1, transform: "scale(1)" },
              { opacity: 0, transform: "scale(1.015)" },
            ],
        timing,
      ),
      get("weapon-inspect").animate(
        opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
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
    selectionAnchor?.focus();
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
  async function updatePreview() {
    if (!inspecting()) return;
    const version = ++previewGeneration;
    info.set(currentSkin()?.paint, draft.wear, draft.seed);
    get("weapon-inspect-loading").textContent = "Loading item...";
    try {
      await ensurePreview();
      if (version !== previewGeneration || !inspecting()) return;
      await getGame().weaponInspectPreview!.show(getGame().renderer, weapon, { ...draft });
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
    setStatus("");
    closePopups();
    markView("weapon");
    if (edit) {
      options.hidden = false;
      customize.setAttribute("aria-expanded", "true");
    }
    detail();
    get("weapon-inspect-stage").focus();
    void animateInspection(true).then(() => {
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
    filter = (event as CustomEvent<string>).detail;
    weaponFilter.value = filter;
    list();
  });
  type InventoryItem = SkinChoice & { weapon: number };
  let items: InventoryItem[] = [];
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
          item.seed <= 1000,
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
        (team === "both"
          ? !(can("ct") && can("t"))
          : !can(team) || (teams.length > 1 && !isKnife(weapon)));
      button.disabled = busy;
    }
    for (const button of overlay.querySelectorAll<HTMLButtonElement>("[data-add-item]")) {
      button.hidden = !adding;
      button.disabled = busy;
    }
    const editable = !!currentSkin() && !importedItem;
    get("weapon-action-customize").hidden = get("weapon-inspect-parameters").hidden = !editable;
    customize.hidden = !editable && !options.querySelector(":scope > button:not([hidden])");
    grid.querySelectorAll<HTMLButtonElement>("[data-skin]").forEach((button) => {
      const id = Number(button.dataset.itemWeapon);
      button.disabled = busy;
      button.dataset.equipped = adding ? "" : equippedTeams(id, button.dataset.skin!).join(" ");
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.skin === draft.id && id === weapon),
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
    wear.value = float.value = String(draft.wear);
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
    const entries = [
      ...definitions.flatMap((_, id) =>
        matches(id) &&
        (adding ||
          !isKnife(id) ||
          id === 37 ||
          id === 38 ||
          Object.values(equippedKnives).includes(id) ||
          items.some((item) => item.weapon === id))
          ? [{ id: "", name: "", weapon: id, image: `/skins/defaults/${id}.webp`, rarity: "" }]
          : [],
      ),
      ...catalog.filter(
        (skin) =>
          matches(skin.weapon) &&
          (adding || items.some((item) => item.weapon === skin.weapon && item.id === skin.id)),
      ),
    ].filter((item) =>
      `${weaponNames[item.weapon]} ${item.name}`
        .toLowerCase()
        .includes(search.value.toLowerCase().trim()),
    );
    const byName = new Intl.Collator().compare;
    const label = (item: (typeof entries)[number]) =>
      `${definitions[item.weapon].name} ${item.name}`;
    // knives share the top quality with gloves, above every gun
    const quality = (item: (typeof entries)[number]) =>
      item.id ? rarityOrder.indexOf(item.rarity) + (isKnife(item.weapon) ? 10 : 1) : 0;
    const order: Record<string, (item: (typeof entries)[number]) => number> = {
      quality: (item) => -quality(item),
      weapon: (item) => item.weapon,
      equipped: (item) => -equippedTeams(item.weapon, item.id).length,
      name: () => 0,
    };
    const key = order[sort.value];
    entries.sort((a, b) => key(a) - key(b) || byName(label(a), label(b)));
    get("inventory-count").textContent = `${entries.length} items`;
    for (const item of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "inventory-tile";
      button.dataset.skin = item.id;
      button.dataset.itemWeapon = String(item.weapon);
      const tooltipChoice =
        items.find((entry) => entry.weapon === item.weapon && entry.id === item.id) ??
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
        const owned = items.find((entry) => entry.weapon === weapon && entry.id === item.id);
        draft =
          !adding && owned
            ? { id: owned.id, wear: owned.wear, seed: owned.seed }
            : { ...skinChoices[weapon], id: item.id };
        setStatus("");
        importedItem = undefined;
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
  function addItem() {
    if (busy || !editsValid()) return;
    const item = { weapon, ...draft };
    const existing = items.findIndex((other) => other.weapon === weapon && other.id === draft.id);
    if (existing >= 0) items[existing] = item;
    else items.push(item);
    let saved = true;
    try {
      localStorage.setItem("cs2go-local-inventory", JSON.stringify(items));
    } catch {
      saved = false;
    }
    setAdding(false);
    setStatus(
      saved
        ? "Added to your inventory."
        : "Added for this session. Browser storage is unavailable.",
    );
    refresh();
  }
  async function equip(teams: AgentTeam[]) {
    if (busy || !editsValid()) return;
    context.hidden = true;
    const imported = importedItem;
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
        const owned = items.find((item) => item.weapon === index && item.id === choice.id);
        if (owned) Object.assign(owned, choice);
        const team = teams.length > 1 ? "both teams" : teams[0].toUpperCase();
        setStatus(`${title.textContent} equipped on ${team}.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The finish could not load. Try again.");
    } finally {
      busy = false;
      refreshActions();
      if (!inspecting()) selectionAnchor?.focus();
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
    else if (searching()) setSearch(false);
    else overlay.classList.add("hidden");
  });
  async function loadCatalog() {
    catalog = (await skinCatalog()).flatMap((skin) => {
      const family = /^(Gamma Doppler|Doppler) \| (.+)$/.exec(skin.name);
      if (!family) return [skin];
      return family[2] === "Phase 1" ? [{ ...skin, name: family[1] }] : [];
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
}
