import { wearCondition } from "./cosmetic-wear";
import { CosmeticPreview } from "./cosmetic-preview";
import type { Game } from "./game";
import type { AgentTeam } from "./soldier";
import { assetUrl } from "./asset-url";
import {
  defaultAgent,
  loadAgentCatalog,
  selectedAgentId,
  selectAgentWhenReady,
  type AgentDefinition,
} from "./agent-roster";
import { loadAgentAnimations, type AgentAnimationDefinition } from "./agent-animations";
import {
  defaultGloveChoice,
  gloveChoices,
  loadGloveCatalog,
  setGloves,
  type GloveChoice,
} from "./gloves";
import collectionIcons from "./data/collection-icons.json";
import { setItemMenu } from "./item-menu";
import { addNewItem } from "./new-items";
import { beginInspect, endInspect, focusIdle } from "./pending-inspect";
import { addCosmetic, ownsCosmetic, type Cosmetic } from "./owned-cosmetics";
import { POPUP_MS, POPUP_SCALE } from "./skin-menu";
import { setupInventoryTooltip, type TooltipItem } from "./inventory-tooltip";
import {
  matchesSearch,
  searchMarkup,
  searchToggleMarkup,
  setupInventorySearch,
  sortMarkup,
} from "./inventory-search";
import { appendInspectText } from "./native-inspect-text";
import {
  equipMarkup,
  inspectButton,
  markAdded,
  resetGet,
  itemInfoMarkup,
  sceneryMarkup,
  setupItemInfo,
  setupScenery,
  shrinkText,
} from "./inspect-bar";
import "./cosmetic-menu.css";

type Category = "agents" | "gloves";
type ItemText = {
  agents: Record<
    string,
    { rarity: string; description: string; collection?: string; taunt?: string }
  >;
  gloves: { items: Record<string, string>; paints: Record<string, string> };
};
export type CosmeticItem = {
  key: string;
  id: string;
  type: string;
  variant: string;
  image: string;
  teams: AgentTeam[];
  rarity: keyof typeof rarities;
  quality: string;
  description: string;
  collection?: string;
  group: string;
  paint?: number;
  agent?: AgentDefinition;
  /** Every catalog entry with this agent's model, which is listed once. */
  agentIds?: string[];
  taunt?: string;
  isDefault: boolean;
};
export type ShownCosmetic = {
  category: Category;
  /** Agents only use the id. */
  choice: GloveChoice;
  /** Which of the default gloves these are. */
  team?: AgentTeam;
  /** Whether this is an item that can be equipped. */
  owned: boolean;
  /** Grows in over the case page instead of fading. */
  reveal: boolean;
  /** Runs once it is on screen. */
  ready: () => void;
  /** Runs when it closes, or could not open. */
  closed: (failed?: boolean) => void;
};
const teamName = (team: AgentTeam) => (team === "ct" ? "Counter-Terrorists" : "Terrorists");
export const rarities = {
  ancient: { rank: 4, color: "#eb4b4b", agent: "Master" },
  legendary: { rank: 3, color: "#d32ce6", agent: "Superior" },
  mythical: { rank: 2, color: "#8847ff", agent: "Exceptional" },
  rare: { rank: 1, color: "#4b69ff", agent: "Distinguished" },
  common: { rank: 0, color: "#b0c3d9", agent: "Default" },
};
const groups: Record<string, string> = {
  base: "Movement and poses",
  weapon: "Weapon actions",
  taunt: "Taunts",
  additive: "Additional poses",
};
const animationName = (name: string) =>
  name
    .replace(/(?:\.vnmclip)?\+non_additive$/, "")
    .replace(/_/g, " ")
    .replace(/\bbuymenu\b/g, "buy menu")
    .replace(/\s+/g, " ")
    .trim();
const message = (error: unknown) =>
  error instanceof Error ? error.message : "This item could not load. Please try again.";
export const cosmeticName = (item: CosmeticItem) =>
  item.variant ? `${item.type} | ${item.variant}` : item.type;

export async function loadCosmetics(category: Category): Promise<CosmeticItem[]> {
  const text: ItemText = (await import("./data/cosmetic-inspect-text.json")).default;
  if (category === "agents") {
    const models = new Map<string, string[]>();
    return (await loadAgentCatalog()).flatMap((agent) => {
      const same = models.get(agent.model);
      if (same) {
        same.push(agent.id);
        return [];
      }
      const agentIds = [agent.id];
      models.set(agent.model, agentIds);
      const isDefault = agent.id === defaultAgent(agent.team).id;
      const native = text.agents[agentKey(agent)];
      const rarity = (native?.rarity ?? "common") as CosmeticItem["rarity"];
      const [type, ...variant] = agent.name.split("|").map((part) => part.trim());
      return {
        key: agent.id,
        isDefault,
        id: agent.id,
        type: isDefault ? `Default ${agent.team.toUpperCase()} Agent` : type,
        variant: isDefault ? "" : variant.join(" | "),
        image: agent.image ?? "",
        teams: [agent.team],
        rarity,
        quality: `${rarities[rarity].agent} Agent`,
        description: native?.description ?? "",
        collection: native?.collection,
        taunt: native?.taunt,
        group: agent.team,
        agent,
        agentIds,
      };
    });
  }
  return (await loadGloveCatalog()).map((glove) => {
    const team = glove.id === "5029_0" ? "ct" : glove.id === "5028_0" ? "t" : undefined;
    const [type, variant = ""] = glove.name.split(" | ");
    return {
      key: team ? `default-${team}` : glove.id,
      isDefault: !!team,
      id: team ? "" : glove.id,
      type: team ? `Default ${team.toUpperCase()} Gloves` : `\u2605 ${type}`,
      variant,
      image: glove.image,
      teams: team ? [team] : ["ct", "t"],
      rarity: team ? "common" : "ancient",
      quality: team ? "Default Gloves" : "Extraordinary Gloves",
      description: [text.gloves.items[glove.item], text.gloves.paints[glove.paint]]
        .filter(Boolean)
        .join("\n\n"),
      group: team ? "Default Gloves" : type,
      paint: glove.paint || undefined,
    };
  });
}
const agentKey = (agent: AgentDefinition) => agent.itemId ?? Number(/\d+/.exec(agent.id)?.[0]);

/** Optional cosmetics stay out of startup; inventory opens their local catalogs on demand. */
export function setupCosmeticMenu(game: Game) {
  const overlay = document.getElementById("skin-menu")!;
  const dialog = document.createElement("section");
  dialog.id = "cosmetic-menu";
  dialog.className = "skin-dialog cosmetic-dialog hidden";
  dialog.innerHTML = `<nav class="inventory-sections" aria-label="Store category">${searchToggleMarkup("cosmetic-search-toggle")}<button type="button" id="cosmetic-weapons">WEAPONS</button><button type="button" data-cosmetic-category="agents">AGENTS</button><button type="button" data-cosmetic-category="gloves">GLOVES</button><button type="button" id="cosmetic-music-kits">MUSIC KITS</button><button type="button" id="cosmetic-containers">CONTAINERS</button></nav>
    <div class="inventory-toolbar"><label><img class="menu-control-icon" src="${assetUrl("/icons/menu/filter.svg")}" alt="Filter"> <select id="cosmetic-filter"></select></label><span id="cosmetic-count" class="visually-hidden"></span><span id="cosmetic-status" role="status" aria-live="polite"></span>${searchMarkup("cosmetic-search", "Search inventory")}${sortMarkup("cosmetic-sort")}</div>
    <div id="cosmetic-items" class="inventory-grid" role="group" aria-label="Available cosmetics"></div>
    <section id="cosmetic-inspect" class="inspect-panel" role="dialog" aria-modal="true" aria-labelledby="cosmetic-item-name">
      <div id="cosmetic-preview-stage" class="inspect-stage" role="img" data-fixed><span id="cosmetic-preview-caption" role="status"></span></div>
      <div class="inspect-heading"><img id="cosmetic-collection-icon" alt="" hidden><div class="inspect-heading-text"><h3 id="cosmetic-item-name"></h3><p id="cosmetic-collection"></p></div></div>
      <div id="cosmetic-description" class="inspect-description"></div>
      <div class="inspect-bar">
        ${inspectButton("agent-cheer", "/ui/inspect/cheer.svg", "Preview match end cheer", 'aria-pressed="false"')}${inspectButton("agent-defeat", "/ui/inspect/defeat_anim.svg", "Preview match end defeat", 'aria-pressed="false"')}${inspectButton("agent-zoom", "/icons/menu/search.svg", "Toggle camera angle", 'aria-pressed="false"')}
        ${itemInfoMarkup("cosmetic-info", "cosmetic-certificate")}
        ${sceneryMarkup("cosmetic-scenery")}
        <div class="inspect-actions">${inspectButton("cosmetic-customize", "/ui/inspect/moreoptions.svg", "Item actions", 'aria-expanded="false" aria-controls="cosmetic-options"')}<div id="cosmetic-options" class="item-menu inspect-options" hidden>
          ${equipMarkup}
          <div id="glove-details"><div class="item-menu-separator"></div><label for="glove-wear">Wear <output id="glove-condition">Factory New</output></label><input id="glove-wear" type="range" min="0" max="1" step="0.000001"><label>Wear Rating<input id="glove-float" type="number" min="0" max="1" step="0.000001" required></label><label>Pattern Template<input id="glove-seed" type="number" min="0" max="1000" step="1" required></label><button id="glove-random-seed" type="button">Randomize Pattern</button></div>
          <details id="agent-animation-controls"><summary>Animations</summary><input id="agent-animation-search" type="search" placeholder="Search animations..." aria-label="Search animations" autocomplete="off"><select id="agent-animation-group" aria-label="Animation category"><option value="">All animations</option>${Object.entries(
            groups,
          )
            .map(([value, label]) => `<option value="${value}">${label}</option>`)
            .join(
              "",
            )}</select><select id="agent-animation" aria-label="Animation" size="6"></select><p id="agent-animation-count"></p><button id="play-agent-animation" type="button">Play Animation</button><button id="stop-agent-animation" type="button">Restore Idle</button></details>
        </div></div>
        <p id="cosmetic-inspect-status" class="inspect-status" aria-hidden="true"></p>
        <button id="get-cosmetic" class="inspect-get" type="button">GET</button>
        <button id="close-cosmetic" class="inspect-close" type="button">CLOSE</button>
      </div>
    </section>`;
  overlay.append(dialog);
  const get = <E extends HTMLElement>(id: string) => dialog.querySelector<E>(`#${id}`)!;
  const preview = new CosmeticPreview(get("cosmetic-preview-stage"));
  game.cosmeticPreview = preview;
  const search = get<HTMLInputElement>("cosmetic-search"),
    filter = get<HTMLSelectElement>("cosmetic-filter"),
    sort = get<HTMLSelectElement>("cosmetic-sort"),
    grid = get("cosmetic-items"),
    options = get("cosmetic-options"),
    customize = get("cosmetic-customize"),
    caption = get("cosmetic-preview-caption"),
    title = get("cosmetic-item-name"),
    wear = get<HTMLInputElement>("glove-wear"),
    float = get<HTMLInputElement>("glove-float"),
    seed = get<HTMLInputElement>("glove-seed"),
    animationSearch = get<HTMLInputElement>("agent-animation-search"),
    animationGroup = get<HTMLSelectElement>("agent-animation-group"),
    animationSelect = get<HTMLSelectElement>("agent-animation");
  let category: Category = "agents",
    items: CosmeticItem[] = [],
    selected: CosmeticItem | undefined,
    draft: GloveChoice = defaultGloveChoice(),
    animations: AgentAnimationDefinition[] = [],
    busy = false,
    generation = 0,
    previewVersion = 0,
    previewTimer: ReturnType<typeof setTimeout> | undefined,
    transition: Animation[] = [],
    closing = false,
    shown: ShownCosmetic | undefined;
  const info = setupItemInfo(get<HTMLButtonElement>("cosmetic-info"), get("cosmetic-certificate"));
  const scenery = setupScenery(
    get<HTMLButtonElement>("cosmetic-scenery"),
    () => game,
    () => preview.changeScenery(game.renderer),
  );
  const visible = () =>
    !dialog.classList.contains("hidden") && !overlay.classList.contains("hidden");
  const inspecting = () => visible() && overlay.dataset.inspect === "true";
  const setStatus = (text: string, quiet = false) => {
    get("cosmetic-status").classList.toggle("visually-hidden", quiet);
    get("cosmetic-status").textContent = text;
    get("cosmetic-inspect-status").textContent = quiet ? "" : text;
  };
  const equippedTeams = (item: CosmeticItem) =>
    item.teams.filter(
      (team) => item.id === (item.agent ? selectedAgentId(team) : gloveChoices[team].id),
    );
  const cardFor = (item?: CosmeticItem) =>
    item && grid.querySelector<HTMLButtonElement>(`[data-cosmetic-item="${item.key}"]`);

  setupInventoryTooltip(overlay, {
    id: "cosmetic-item-tooltip",
    selector: "#cosmetic-items [data-cosmetic-item]",
    async describe(card): Promise<TooltipItem | undefined> {
      const item = items.find((entry) => entry.key === card.dataset.cosmeticItem);
      if (!item) return;
      const color = rarities[item.rarity].color;
      const owner = item.paint ? equippedTeams(item)[0] : undefined;
      return {
        name: cosmeticName(item),
        rarity: color,
        collection: item.collection,
        rows: [
          ["Quality", item.quality, color],
          ...(owner
            ? [["Exterior", wearCondition(gloveChoices[owner].wear)] as [string, string]]
            : []),
        ],
        teams: item.teams,
        descriptions: [item.description],
      };
    },
  });

  function setOptions(open: boolean) {
    options.hidden = !open;
    customize.setAttribute("aria-expanded", String(open));
  }
  const finder = setupInventorySearch(dialog, grid);
  function setSearch(open: boolean) {
    const listed = !filter.value && !search.value;
    if (open) filter.value = "";
    finder.setOpen(open);
    if (!listed) list();
  }
  function cancelTransition() {
    for (const animation of transition) animation.cancel();
    transition = [];
    closing = false;
  }
  function fade(opening: boolean, reveal = false) {
    cancelTransition();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const timing = {
      duration: reveal ? POPUP_MS : 220,
      easing: reveal ? "ease-in-out" : "ease-out",
      fill: "forwards" as const,
    };
    const frames: Keyframe[] = [
      { opacity: 0, ...(reveal && { transform: `scale(${POPUP_SCALE})` }) },
      { opacity: 1 },
    ];
    if (!opening) frames.reverse();
    transition = [game.renderer.domElement, get("cosmetic-inspect")].map((element) =>
      element.animate(frames, timing),
    );
    return Promise.all(transition.map((animation) => animation.finished)).catch(() => {});
  }
  function stopInspect() {
    previewVersion++;
    clearTimeout(previewTimer);
    cancelTransition();
    setOptions(false);
    scenery.close();
    info.close();
    preview.hide();
    caption.textContent = "";
    if (!dialog.classList.contains("hidden")) delete overlay.dataset.inspect;
  }
  async function closeInspect() {
    if (closing) return;
    const version = ++previewVersion;
    clearTimeout(previewTimer);
    const done = fade(false);
    closing = true;
    await done;
    if (version !== previewVersion) return;
    stopInspect();
    if (shown) {
      const { closed } = shown;
      shown = undefined;
      dialog.classList.add("hidden");
      closed();
    } else cardFor(selected)?.focus();
  }
  function close() {
    if (dialog.classList.contains("hidden")) return;
    generation++;
    shown = undefined;
    stopInspect();
    dialog.classList.add("hidden");
  }
  function closePage() {
    close();
    overlay.classList.add("hidden");
    document.getElementById("store-button")?.focus();
  }

  const fitTitle = () => {
    if (inspecting()) shrinkText(title);
  };
  new ResizeObserver(fitTitle).observe(overlay);

  const certificateFields = () => info.set(selected?.paint, draft.wear, draft.seed);
  function refreshActions() {
    const equipped = selected ? equippedTeams(selected) : [];
    const edited = (team: AgentTeam) =>
      !!selected?.paint &&
      (gloveChoices[team].wear !== draft.wear || gloveChoices[team].seed !== draft.seed);
    const canEquip = (team: AgentTeam) =>
      !!shown?.owned &&
      !!selected?.teams.includes(team) &&
      (!equipped.includes(team) || edited(team));
    for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-equip-team]")) {
      const team = button.dataset.equipTeam as AgentTeam | "both";
      button.hidden = team === "both" ? !(canEquip("ct") && canEquip("t")) : !canEquip(team);
      button.disabled = busy;
    }
    const editable = !!selected?.paint && !shown;
    get("glove-details").hidden = !editable;
    const have = !!selected?.agent && ownsCosmetic("agents", selected.id);
    const obtain = get<HTMLButtonElement>("get-cosmetic");
    obtain.hidden = !!shown;
    resetGet(obtain, have);
    for (const id of ["agent-animation-controls", "agent-cheer", "agent-defeat", "agent-zoom"])
      get(id).hidden = !selected?.agent;
    // CS2 has no scenery button on agents
    get("cosmetic-scenery").hidden = !!selected?.agent;
    customize.hidden = !selected?.agent && !editable && !canEquip("ct") && !canEquip("t");
    get<HTMLButtonElement>("play-agent-animation").disabled = busy || !animationSelect.value;
    const taunt = preview.animation?.startsWith("taunt/") ? preview.animation : "";
    get("agent-cheer").setAttribute("aria-pressed", String(taunt.includes("/celebrate_")));
    get("agent-defeat").setAttribute("aria-pressed", String(taunt.includes("/defeat_")));
    get("agent-zoom").setAttribute("aria-pressed", String(preview.zoomed));
    for (const card of grid.querySelectorAll<HTMLElement>("[data-cosmetic-item]")) {
      const item = items.find((entry) => entry.key === card.dataset.cosmeticItem)!;
      const teams = equippedTeams(item);
      card.dataset.equipped = teams.join(" ");
      card.setAttribute(
        "aria-label",
        cosmeticName(item) +
          (teams.length ? `, equipped for ${teams.map(teamName).join(" and ")}` : ""),
      );
      card.setAttribute("aria-pressed", String(item === selected));
    }
  }
  function detail() {
    if (!selected) return;
    title.textContent = cosmeticName(selected);
    get("cosmetic-inspect").style.setProperty("--item-rarity", rarities[selected.rarity].color);
    get("cosmetic-collection").textContent = selected.collection ?? "";
    const icon = collectionIcons[selected.collection as keyof typeof collectionIcons];
    const emblem = get<HTMLImageElement>("cosmetic-collection-icon");
    emblem.hidden = !icon;
    if (icon) emblem.src = assetUrl(`/ui/collections/${icon}`);
    get("cosmetic-description").replaceChildren();
    appendInspectText(get("cosmetic-description"), selected.description, true);
    get("cosmetic-preview-stage").setAttribute(
      "aria-label",
      `${cosmeticName(selected)} 3D preview`,
    );
    // the field rejects more decimals than its step, which would block equipping
    wear.value = float.value = String(Number(draft.wear.toFixed(6)));
    seed.value = String(draft.seed);
    get("glove-condition").textContent = wearCondition(draft.wear);
    certificateFields();
    refreshActions();
    fitTitle();
  }
  async function loadPreview() {
    const item = selected;
    if (!item) return false;
    const version = ++previewVersion;
    const team =
      item.teams.length === 1
        ? item.teams[0]
        : (equippedTeams(item).find((entry) => entry === game.team) ?? game.team);
    await preview.show(
      game.renderer,
      team,
      item.agent ?? defaultAgent(team),
      item.agent ? undefined : { ...draft },
    );
    return version === previewVersion;
  }
  function refreshPreview(delay = 0) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      if (!inspecting()) return;
      try {
        if (await loadPreview()) caption.textContent = "";
      } catch (error) {
        caption.textContent = message(error);
      }
      refreshActions();
    }, delay);
  }
  async function inspect() {
    const current = generation;
    setStatus("Preparing inspection...");
    try {
      if (!(await loadPreview()) || current !== generation || !visible()) return;
    } catch (error) {
      if (current === generation) setStatus(message(error));
      return;
    }
    setStatus("");
    overlay.dataset.inspect = "true";
    get<HTMLDetailsElement>("agent-animation-controls").open = false;
    setOptions(false);
    if (selected?.agent) listAnimations();
    detail();
    get("close-cosmetic").focus();
    const version = previewVersion;
    void fade(true).then(() => {
      if (version === previewVersion && !closing) cancelTransition();
    });
  }

  /** Inspects an agent or a pair of gloves from outside this page. */
  async function show(next: ShownCosmetic) {
    beginInspect(cancelShow);
    close();
    const current = ++generation;
    shown = next;
    ({ category } = next);
    try {
      [items, animations] = await Promise.all([
        loadCosmetics(category),
        category === "agents" ? loadAgentAnimations() : animations,
      ]);
      if (current !== generation) return;
      selected = items.find(
        (item) => item.id === next.choice.id && (!next.team || item.teams.includes(next.team)),
      );
      draft = { ...next.choice };
      if (!selected) throw new Error("This item is not in the catalog.");
      if (!(await loadPreview()) || current !== generation) return;
    } catch {
      if (current !== generation) return;
      endInspect(cancelShow);
      shown = undefined;
      preview.hide();
      next.closed(true);
      return;
    }
    endInspect(cancelShow);
    grid.replaceChildren();
    setStatus("");
    dialog.classList.remove("hidden");
    overlay.dataset.inspect = "true";
    next.ready();
    if (selected.agent) listAnimations();
    detail();
    get("close-cosmetic").focus();
    const version = previewVersion;
    void fade(true, next.reveal).then(() => {
      if (version === previewVersion && !closing) cancelTransition();
    });
  }
  /** Drops a pending show(). */
  function cancelShow() {
    generation++;
    previewVersion++;
    shown = undefined;
    preview.hide();
  }

  function choose(item: CosmeticItem) {
    // a pending inspection belongs to the previous selection
    previewVersion++;
    selected = item;
    draft = { ...defaultGloveChoice(), id: item.id };
    setStatus("");
    detail();
    void inspect();
  }
  function getSelected() {
    const item = selected;
    if (!item || shown || get("get-cosmetic").dataset.added !== undefined) return;
    if (item.paint && !(float.checkValidity() && seed.checkValidity())) {
      // pressing the button has closed the options
      setOptions(true);
      if (!float.reportValidity() || !seed.reportValidity()) return;
    }
    const taken: Cosmetic = item.agent
      ? { kind: "agents", id: item.id, wear: 0, seed: 0 }
      : { kind: "gloves", ...draft, id: item.id };
    addCosmetic(taken);
    addNewItem(taken);
    markAdded(get("get-cosmetic"), refreshActions);
    setStatus(`${cosmeticName(item)} added to your inventory.`, true);
  }
  function list() {
    const entries = items.filter(
      (item) =>
        (!filter.value || item.group === filter.value) &&
        matchesSearch(cosmeticName(item), search.value),
    );
    const order: Record<string, (item: CosmeticItem) => number> = {
      newest: (item) => -(item.paint ?? Number(/\d+/.exec(item.id)?.[0] ?? 0)),
      quality: (item) => -rarities[item.rarity].rank,
      equipped: (item) => -equippedTeams(item).length,
    };
    const key = order[sort.value] ?? (() => 0);
    const group = (item: CosmeticItem) =>
      sort.value === "type"
        ? item.type
        : sort.value === "collection"
          ? (item.collection ?? "\uffff")
          : "";
    entries.sort(
      (a, b) =>
        key(a) - key(b) ||
        group(a).localeCompare(group(b)) ||
        cosmeticName(a).localeCompare(cosmeticName(b)),
    );
    get("cosmetic-count").textContent =
      `${entries.length} ${entries.length === 1 ? "item" : "items"}`;
    grid.replaceChildren(
      ...entries.map((item) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "inventory-tile";
        card.dataset.cosmeticItem = item.key;
        card.style.setProperty("--item-rarity", rarities[item.rarity].color);
        card.innerHTML = `<div class="inventory-item-art"><img loading="lazy" decoding="async" alt=""><div class="item-dots"><i data-dot="ct"></i><i data-dot="t"></i></div></div><b></b><span></span>`;
        const art = card.querySelector("img")!;
        art.src = assetUrl(item.image);
        if (item.teams.length === 1) {
          const logo = document.createElement("div");
          logo.className = "item-team";
          logo.dataset.team = item.teams[0];
          logo.style.setProperty(
            "--team-logo",
            `url("${assetUrl(`/icons/hud/team-${item.teams[0]}.svg`)}")`,
          );
          art.before(logo);
        }
        card.querySelector("b")!.textContent = item.type;
        card.querySelector("span")!.textContent = item.variant;
        setItemMenu(overlay, card, [["Inspect", () => choose(item)]]);
        return card;
      }),
    );
    if (!entries.length) grid.textContent = "No matching items.";
    grid.scrollTop = 0;
    refreshActions();
  }
  function listAnimations() {
    const team = selected?.teams[0];
    const previous = animationSelect.value;
    const terms = animationSearch.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const eligible = animations.filter((animation) => !animation.team || animation.team === team);
    const filtered = eligible.filter(
      (animation) =>
        (!animationGroup.value || animation.group === animationGroup.value) &&
        terms.every((term) =>
          `${animation.name} ${animationName(animation.name)} ${animation.group} ${animation.source} ${animation.token ?? ""}`
            .toLocaleLowerCase()
            .includes(term),
        ),
    );
    animationSelect.replaceChildren();
    for (const [group, label] of Object.entries(groups)) {
      const entries = filtered.filter((animation) => animation.group === group);
      if (!entries.length) continue;
      const optionGroup = document.createElement("optgroup");
      optionGroup.label = label;
      for (const animation of entries)
        optionGroup.append(
          new Option(
            `${animationName(animation.name)} (${animation.duration < 0.1 ? "pose" : `${animation.duration.toFixed(1)}s`})`,
            animation.id,
          ),
        );
      animationSelect.append(optionGroup);
    }
    if (filtered.some((animation) => animation.id === previous)) animationSelect.value = previous;
    else animationSelect.selectedIndex = animationSelect.options.length ? 0 : -1;
    get("agent-animation-count").textContent =
      `${filtered.length} of ${eligible.length} animations`;
    refreshActions();
  }
  async function open(next: Category) {
    close();
    const current = ++generation;
    shown = undefined;
    category = next;
    items = [];
    selected = undefined;
    delete overlay.dataset.inspect;
    dialog.classList.remove("hidden");
    overlay.classList.remove("hidden");
    for (const button of dialog.querySelectorAll<HTMLElement>("[data-cosmetic-category]"))
      if (button.dataset.cosmeticCategory === category) {
        button.setAttribute("aria-current", "page");
        button.focus();
      } else button.removeAttribute("aria-current");
    search.value = "";
    setSearch(false);
    grid.replaceChildren();
    filter.replaceChildren();
    get("cosmetic-count").textContent = "";
    setStatus("Loading inventory...");
    void import("./inspection-lighting")
      .then(({ prepareInspectionLighting }) => prepareInspectionLighting(game.renderer))
      .catch(() => {});
    try {
      const [loaded, clips] = await Promise.all([
        loadCosmetics(category),
        category === "agents" ? loadAgentAnimations() : animations,
      ]);
      if (current !== generation) return;
      items = loaded.filter((item) => !item.isDefault);
      animations = clips;
      if (category === "agents")
        filter.append(
          new Option("All Agents", ""),
          new Option("Counter-Terrorist", "ct"),
          new Option("Terrorist", "t"),
        );
      else
        filter.append(
          new Option("All Gloves", ""),
          ...[...new Set(items.map((item) => item.group))].sort().map((type) => new Option(type)),
        );
      list();
      setStatus("");
    } catch (error) {
      if (current === generation) setStatus(`${message(error)} Close and reopen to retry.`);
    }
  }
  async function wearAgent(team: AgentTeam, id: string, wanted?: () => boolean) {
    if (!(await selectAgentWhenReady(team, id, wanted)) || game.active) return;
    game.homeScene.stopAnimation(team);
    game.setTeam(team);
    const settingsTeam = document.getElementById("agent-team") as HTMLSelectElement | null;
    if (settingsTeam) settingsTeam.value = team;
  }
  async function equip(teams: AgentTeam[]) {
    const item = selected;
    if (busy || !item) return;
    if (item.paint && !options.hidden && (!float.reportValidity() || !seed.reportValidity()))
      return;
    const current = generation;
    const choice = item.paint ? { ...draft, id: item.id } : defaultGloveChoice();
    busy = true;
    setStatus("Preparing your selection...");
    refreshActions();
    try {
      if (item.agent) {
        await wearAgent(teams[0], item.id, () => current === generation);
        if (current !== generation) return;
      } else await Promise.all(teams.map((team) => setGloves(team, choice)));
      if (current === generation)
        setStatus(
          `${cosmeticName(item)} equipped for ${teams.map(teamName).join(" and ")}.${item.agent && game.active ? " Applies to future spawns." : ""}`,
        );
    } catch (error) {
      if (current === generation) setStatus(message(error));
    } finally {
      busy = false;
      refreshActions();
      if (shown) {
        const idle = focusIdle(options);
        setOptions(false);
        if (idle) get("close-cosmetic").focus();
      } else if (!inspecting()) cardFor(item)?.focus();
    }
  }
  async function play(id: string) {
    setStatus("");
    try {
      await preview.playAnimation(game.renderer, id);
    } catch (error) {
      setStatus(message(error));
    }
    refreshActions();
  }
  function toggleTaunt(kind: "celebrate" | "defeat") {
    if (!selected?.agent) return;
    // agents without their own clip borrow a teammate's, like the match end does
    const name = `${kind}_${selected.taunt ?? (selected.teams[0] === "ct" ? "ricksaw" : "muhlik")}`;
    const playing = preview.animation?.startsWith(`taunt/${name}::`);
    void play(playing ? preview.idle : `taunt/${name}::${name}_start`);
  }

  get("get-cosmetic").onclick = getSelected;
  get("close-cosmetic").onclick = () => void closeInspect();
  for (const [id, target] of [
    ["cosmetic-weapons", "inventory-everything"],
    ["cosmetic-music-kits", "inventory-music-kits"],
    ["cosmetic-containers", "inventory-containers"],
  ])
    get(id).onclick = () => {
      close();
      document.getElementById(target)!.click();
    };
  get("cosmetic-search-toggle").onclick = () => setSearch(!finder.isOpen());
  for (const button of dialog.querySelectorAll<HTMLElement>("[data-cosmetic-category]"))
    button.onclick = () => void open(button.dataset.cosmeticCategory as Category);
  for (const button of dialog.querySelectorAll<HTMLElement>("[data-equip-team]"))
    button.onclick = () => {
      const team = button.dataset.equipTeam as AgentTeam | "both";
      void equip(team === "both" ? ["ct", "t"] : [team]);
    };
  search.oninput = filter.onchange = sort.onchange = list;
  customize.onclick = () => setOptions(!!options.hidden);
  function editFinish(wearValue: number, seedValue: number) {
    draft.wear = wearValue;
    draft.seed = seedValue;
    get("glove-condition").textContent = wearCondition(draft.wear);
    setStatus("");
    certificateFields();
    refreshActions();
    refreshPreview(180);
  }
  wear.oninput = () => {
    float.value = wear.value;
    editFinish(Number(wear.value), draft.seed);
  };
  float.oninput = () => {
    if (!float.validity.valid) return;
    wear.value = float.value;
    editFinish(Number(float.value), draft.seed);
  };
  seed.oninput = () => {
    if (seed.validity.valid) editFinish(draft.wear, Number(seed.value));
  };
  get("glove-random-seed").onclick = () => {
    seed.value = String(Math.floor(Math.random() * 1001));
    editFinish(draft.wear, Number(seed.value));
  };
  animationSearch.oninput = animationGroup.onchange = listAnimations;
  animationSelect.onchange = refreshActions;
  get("play-agent-animation").onclick = () => void play(animationSelect.value);
  get("stop-agent-animation").onclick = () => void play(preview.idle);
  get("agent-cheer").onclick = () => toggleTaunt("celebrate");
  get("agent-defeat").onclick = () => toggleTaunt("defeat");
  get("agent-zoom").onclick = () => {
    preview.zoomed = !preview.zoomed;
    refreshActions();
  };
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (!customize.parentElement!.contains(target)) setOptions(false);
  });
  new MutationObserver(() => {
    if (overlay.classList.contains("hidden")) close();
  }).observe(overlay, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!visible()) return;
      const scenes = dialog.querySelector<HTMLElement>(".inspect-scenery-menu")!;
      const menu = scenes.hidden ? undefined : scenes;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (info.dismiss() || scenery.dismiss()) return;
        if (!options.hidden) setOptions(false);
        else if (inspecting()) void closeInspect();
        else if (!search.parentElement!.hidden) setSearch(false);
        else closePage();
      } else if (event.key === "Tab" || (menu && ["ArrowDown", "ArrowUp"].includes(event.key))) {
        const controls = [
          ...(menu ?? dialog).querySelectorAll<HTMLElement>("button, input, select, summary"),
        ].filter(
          (element) =>
            !element.matches(":disabled") && element.checkVisibility({ visibilityProperty: true }),
        );
        const index = controls.indexOf(document.activeElement as HTMLElement);
        const back = event.key === "ArrowUp" || event.shiftKey;
        const edge = back ? index <= 0 : index < 0 || index === controls.length - 1;
        event.stopPropagation();
        if (event.key === "Tab" && !edge) return;
        event.preventDefault();
        (edge ? controls.at(back ? -1 : 0) : controls[index + (back ? -1 : 1)])?.focus();
      }
    },
    true,
  );
  document.addEventListener("cs2go-store-page", (event) => {
    const next = (event as CustomEvent<unknown>).detail;
    if (next === "agents" || next === "gloves") void open(next);
    else close();
  });
  return { open, close, show, wearAgent };
}
export type CosmeticMenu = ReturnType<typeof setupCosmeticMenu>;
