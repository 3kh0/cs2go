import { wearCondition } from "./cosmetic-wear";
import { CosmeticPreview } from "./cosmetic-preview";
import type { Game } from "./game";
import type { AgentTeam } from "./soldier";
import { assetUrl } from "./asset-url";
import {
  acquireAgentAppearance,
  defaultAgent,
  loadAgentCatalog,
  selectedAgentId,
  setSelectedAgent,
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
import { setupInventoryTooltip, type TooltipItem } from "./inventory-tooltip";
import { appendInspectText } from "./native-inspect-text";
import finishStyles from "./data/paint-finish-styles.json";
import "./cosmetic-menu.css";

type Category = "agents" | "gloves";
type ItemText = {
  agents: Record<
    string,
    { rarity: string; description: string; collection?: string; taunt?: string }
  >;
  gloves: { items: Record<string, string>; paints: Record<string, string> };
};
type Item = {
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
  taunt?: string;
};
const teamName = (team: AgentTeam) => (team === "ct" ? "Counter-Terrorists" : "Terrorists");
const rarities = {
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
const itemName = (item: Item) => (item.variant ? `${item.type} | ${item.variant}` : item.type);
const equipButtons = `<button type="button" role="menuitem" data-equip-team="both">Replace on Both Teams</button><button type="button" role="menuitem" data-equip-team="ct">Replace on <b>CT</b></button><button type="button" role="menuitem" data-equip-team="t">Replace on <b>T</b></button>`;
const icon = (path: string) => `<img src="${assetUrl(path)}" alt="">`;

async function loadItems(category: Category): Promise<Item[]> {
  const text: ItemText = (await import("./data/cosmetic-inspect-text.json")).default;
  if (category === "agents") {
    const seen = new Set<string>();
    return (await loadAgentCatalog()).flatMap((agent) => {
      if (seen.has(agent.model)) return [];
      seen.add(agent.model);
      const isDefault = agent.id === defaultAgent(agent.team).id;
      const native = text.agents[isDefault ? (agent.team === "ct" ? 5600 : 5100) : agentKey(agent)];
      const rarity = (native?.rarity ?? "common") as Item["rarity"];
      const [type, ...variant] = agent.name.split("|").map((part) => part.trim());
      return {
        key: agent.id,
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
      };
    });
  }
  return (await loadGloveCatalog()).map((glove) => {
    const team = glove.id === "5029_0" ? "ct" : glove.id === "5028_0" ? "t" : undefined;
    const [type, variant = ""] = glove.name.split(" | ");
    return {
      key: team ? `default-${team}` : glove.id,
      id: team ? "" : glove.id,
      type: team ? `Default ${team.toUpperCase()} Gloves` : type,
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
  dialog.innerHTML = `<nav class="inventory-sections" aria-label="Inventory category"><button type="button" id="cosmetic-search-toggle" aria-label="Search inventory">${icon("/icons/menu/search.svg")}</button><button type="button" id="cosmetic-weapons">EVERYTHING</button><button type="button" data-cosmetic-category="agents">AGENTS</button><button type="button" data-cosmetic-category="gloves">GLOVES</button><button type="button" id="cosmetic-music-kits">MUSIC KITS</button></nav>
    <div class="inventory-toolbar"><label><img class="menu-control-icon" src="${assetUrl("/icons/menu/filter.svg")}" alt="Filter"> <select id="cosmetic-filter"></select></label><span id="cosmetic-count"></span><span id="cosmetic-status" role="status" aria-live="polite"></span><label class="inventory-sort"><img class="menu-control-icon" src="${assetUrl("/icons/menu/sort.svg")}" alt="Sort"> <select id="cosmetic-sort"><option value="quality">Quality</option><option value="name">Name</option><option value="equipped">Equipped</option></select></label></div>
    <div class="skin-layout"><div class="skin-browser"><label class="skin-search" hidden><span class="visually-hidden">Search inventory</span><input id="cosmetic-search" type="search" placeholder="Search inventory..." autocomplete="off"></label><div id="cosmetic-items" role="group" aria-label="Available cosmetics"></div></div></div>
    <section id="cosmetic-inspect" class="skin-details" role="dialog" aria-modal="true" aria-labelledby="cosmetic-item-name">
      <header class="weapon-inspect-heading"><div class="weapon-inspect-heading-text"><h3 id="cosmetic-item-name"></h3><p id="cosmetic-collection"></p></div></header>
      <div id="cosmetic-preview-stage" role="img"><span id="cosmetic-preview-caption" role="status"></span></div>
      <div class="weapon-inspect-caption"><div id="cosmetic-description" class="weapon-inspect-description"></div><p id="cosmetic-inspect-status" aria-hidden="true"></p></div>
      <footer class="weapon-inspect-footer">
        <div class="weapon-inspect-info"><button id="cosmetic-info" type="button" aria-label="Item information" aria-describedby="cosmetic-certificate" aria-expanded="false">${icon("/ui/inspect/info.svg")}</button><div id="cosmetic-certificate" role="tooltip" hidden></div></div>
        <div class="weapon-inspect-customizer"><button id="cosmetic-customize" type="button" aria-expanded="false" aria-controls="cosmetic-options" aria-label="Item actions" title="Item actions"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg></button>
          <div id="cosmetic-options" hidden>
            <div id="glove-details"><label for="glove-wear">Wear <output id="glove-condition">Factory New</output></label><input id="glove-wear" type="range" min="0" max="1" step="0.000001"><label class="skin-number">Wear rating<input id="glove-float" type="number" min="0" max="1" step="0.000001" required></label><label class="skin-number">Pattern template<input id="glove-seed" type="number" min="0" max="1000" step="1" required></label><button id="glove-random-seed" type="button">RANDOMIZE PATTERN</button></div>
            ${equipButtons}
            <details id="agent-animation-controls"><summary>Animations</summary><input id="agent-animation-search" type="search" placeholder="Search animations..." aria-label="Search animations" autocomplete="off"><select id="agent-animation-group" aria-label="Animation category"><option value="">All animations</option>${Object.entries(
              groups,
            )
              .map(([value, label]) => `<option value="${value}">${label}</option>`)
              .join(
                "",
              )}</select><select id="agent-animation" aria-label="Animation" size="6"></select><p id="agent-animation-count"></p><button id="play-agent-animation" type="button">PLAY ANIMATION</button><button id="stop-agent-animation" type="button">RESTORE IDLE</button></details>
          </div>
        </div>
        <div id="agent-buttons"><button type="button" id="agent-cheer" aria-pressed="false" aria-label="Preview match end cheer" title="Preview match end cheer">${icon("/ui/inspect/cheer.svg")}</button><button type="button" id="agent-defeat" aria-pressed="false" aria-label="Preview match end defeat" title="Preview match end defeat">${icon("/ui/inspect/defeat_anim.svg")}</button><button type="button" id="agent-zoom" aria-pressed="false" aria-label="Toggle camera angle" title="Toggle camera angle">${icon("/icons/menu/search.svg")}</button></div>
        <button id="close-cosmetic" type="button">CLOSE</button>
      </footer>
    </section>
    <div id="cosmetic-context" role="menu" aria-label="Item actions" hidden><button id="inspect-cosmetic" type="button" role="menuitem">Inspect</button><button id="edit-cosmetic" type="button" role="menuitem">Edit finish...</button>${equipButtons}</div>`;
  overlay.append(dialog);
  const get = <E extends HTMLElement>(id: string) => dialog.querySelector<E>(`#${id}`)!;
  const preview = new CosmeticPreview(get("cosmetic-preview-stage"));
  game.cosmeticPreview = preview;
  const search = get<HTMLInputElement>("cosmetic-search"),
    filter = get<HTMLSelectElement>("cosmetic-filter"),
    sort = get<HTMLSelectElement>("cosmetic-sort"),
    grid = get("cosmetic-items"),
    context = get("cosmetic-context"),
    options = get("cosmetic-options"),
    customize = get("cosmetic-customize"),
    info = get("cosmetic-info"),
    certificate = get("cosmetic-certificate"),
    caption = get("cosmetic-preview-caption"),
    title = get("cosmetic-item-name"),
    wear = get<HTMLInputElement>("glove-wear"),
    float = get<HTMLInputElement>("glove-float"),
    seed = get<HTMLInputElement>("glove-seed"),
    animationSearch = get<HTMLInputElement>("agent-animation-search"),
    animationGroup = get<HTMLSelectElement>("agent-animation-group"),
    animationSelect = get<HTMLSelectElement>("agent-animation");
  let category: Category = "agents",
    items: Item[] = [],
    selected: Item | undefined,
    draft: GloveChoice = defaultGloveChoice(),
    animations: AgentAnimationDefinition[] = [],
    busy = false,
    generation = 0,
    previewVersion = 0,
    previewTimer: ReturnType<typeof setTimeout> | undefined,
    transition: Animation[] = [],
    closing = false,
    infoPinned = false;
  const visible = () =>
    !dialog.classList.contains("hidden") && !overlay.classList.contains("hidden");
  const inspecting = () => visible() && overlay.dataset.inspect === "true";
  const setStatus = (text: string) => {
    get("cosmetic-status").textContent = get("cosmetic-inspect-status").textContent = text;
  };
  const equippedTeams = (item: Item) =>
    item.teams.filter(
      (team) => item.id === (item.agent ? selectedAgentId(team) : gloveChoices[team].id),
    );
  const cardFor = (item?: Item) =>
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
        name: itemName(item),
        rarity: color,
        collection: item.collection,
        rows: [
          ["Quality", item.quality, color],
          ...(owner
            ? [["Exterior", wearCondition(gloveChoices[owner].wear)] as [string, string]]
            : []),
          ["Team", item.teams.length > 1 ? "Both Teams" : teamName(item.teams[0])],
        ],
        descriptions: [item.description],
      };
    },
  });

  function closeInfo() {
    infoPinned = false;
    certificate.hidden = true;
    info.setAttribute("aria-expanded", "false");
  }
  function showInfo() {
    certificate.hidden = false;
    info.setAttribute("aria-expanded", "true");
  }
  function setOptions(open: boolean) {
    options.hidden = !open;
    customize.setAttribute("aria-expanded", String(open));
  }
  function setSearch(open: boolean) {
    search.closest<HTMLElement>(".skin-search")!.hidden = !open;
    get("cosmetic-search-toggle").setAttribute("aria-expanded", String(open));
    if (open) search.focus();
    else if (search.value) {
      search.value = "";
      list();
    }
  }
  function cancelTransition() {
    for (const animation of transition) animation.cancel();
    transition = [];
    closing = false;
  }
  function fade(opening: boolean) {
    cancelTransition();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const timing = { duration: 220, easing: "ease-out", fill: "forwards" as const };
    const frames = [{ opacity: 0 }, { opacity: 1 }];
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
    closeInfo();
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
    cardFor(selected)?.focus();
  }
  function close() {
    if (dialog.classList.contains("hidden")) return;
    generation++;
    stopInspect();
    context.hidden = true;
    dialog.classList.add("hidden");
  }
  function closePage() {
    close();
    overlay.classList.add("hidden");
    document.getElementById(game.active ? "pause-skins" : "skins-button")?.focus();
  }

  function fitTitle() {
    if (!inspecting()) return;
    title.style.fontSize = "";
    const size = Number.parseFloat(getComputedStyle(title).fontSize);
    if (title.clientWidth && title.scrollWidth > title.clientWidth)
      title.style.fontSize = `${Math.max(size * 0.4, (size * title.clientWidth) / title.scrollWidth)}px`;
  }
  new ResizeObserver(fitTitle).observe(overlay);

  function certificateFields() {
    info.hidden = !selected?.paint;
    certificate.replaceChildren();
    if (!selected?.paint) return closeInfo();
    const styles: Record<string, number> = finishStyles.styles;
    const labels: Record<string, string> = finishStyles.labels;
    for (const [label, value] of [
      ["Finish Style", labels[styles[selected.paint]] ?? labels.Unknown],
      ["Finish Catalog", String(selected.paint)],
      ["Pattern Template", String(draft.seed)],
      ["Wear Rating", Math.fround(draft.wear).toFixed(9)],
      ["Exterior", wearCondition(draft.wear)],
    ]) {
      const row = document.createElement("p");
      const heading = document.createElement("b");
      heading.textContent = `${label}: `;
      row.append(heading, value);
      certificate.append(row);
    }
  }
  function refreshActions() {
    const equipped = selected ? equippedTeams(selected) : [];
    const edited = (team: AgentTeam) =>
      !!selected?.paint &&
      (gloveChoices[team].wear !== draft.wear || gloveChoices[team].seed !== draft.seed);
    const canEquip = (team: AgentTeam) =>
      !!selected?.teams.includes(team) && (!equipped.includes(team) || edited(team));
    for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-equip-team]")) {
      const team = button.dataset.equipTeam as AgentTeam | "both";
      button.hidden = team === "both" ? !(canEquip("ct") && canEquip("t")) : !canEquip(team);
      button.disabled = busy;
    }
    get("edit-cosmetic").hidden = !selected?.paint;
    get("glove-details").hidden = !selected?.paint;
    get("agent-animation-controls").hidden = get("agent-buttons").hidden = !selected?.agent;
    customize.hidden = !selected?.agent && !selected?.paint && !canEquip("ct") && !canEquip("t");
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
        itemName(item) +
          (teams.length ? `, equipped for ${teams.map(teamName).join(" and ")}` : ""),
      );
      card.setAttribute("aria-pressed", String(item === selected));
    }
  }
  function detail() {
    if (!selected) return;
    title.textContent = itemName(selected);
    get("cosmetic-inspect").style.setProperty("--item-rarity", rarities[selected.rarity].color);
    get("cosmetic-collection").textContent = selected.collection ?? "";
    get("cosmetic-description").replaceChildren();
    appendInspectText(get("cosmetic-description"), selected.description, true);
    get("cosmetic-preview-stage").setAttribute("aria-label", `${itemName(selected)} 3D preview`);
    wear.value = float.value = String(draft.wear);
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
  async function inspect(edit = false) {
    context.hidden = true;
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
    setOptions(edit);
    if (selected?.agent) listAnimations();
    detail();
    get("close-cosmetic").focus();
    const version = previewVersion;
    void fade(true).then(() => {
      if (version === previewVersion && !closing) cancelTransition();
    });
  }

  function choose(item: Item, card: HTMLElement, event?: MouseEvent) {
    // a pending inspection belongs to the previous selection
    previewVersion++;
    selected = item;
    const owner = equippedTeams(item).find((team) => team === game.team) ?? equippedTeams(item)[0];
    draft =
      item.paint && owner ? { ...gloveChoices[owner] } : { ...defaultGloveChoice(), id: item.id };
    setStatus("");
    detail();
    context.hidden = false;
    const bounds = overlay.getBoundingClientRect();
    const anchor = card.getBoundingClientRect();
    const scale = bounds.width / overlay.clientWidth;
    const place = (point: number, size: number, limit: number) =>
      `${Math.max(0, Math.min(point / scale, limit - size))}px`;
    context.style.left = place(
      (event?.clientX ?? anchor.left) - bounds.left,
      context.offsetWidth,
      overlay.clientWidth,
    );
    context.style.top = place(
      (event?.clientY ?? anchor.bottom) - bounds.top,
      context.offsetHeight,
      overlay.clientHeight,
    );
    get("inspect-cosmetic").focus();
  }
  function list() {
    context.hidden = true;
    const query = search.value.toLocaleLowerCase().trim();
    const entries = items.filter(
      (item) =>
        (!filter.value || item.group === filter.value) &&
        itemName(item).toLocaleLowerCase().includes(query),
    );
    entries.sort(
      (a, b) =>
        (sort.value === "equipped"
          ? Number(equippedTeams(b).length > 0) - Number(equippedTeams(a).length > 0)
          : 0) ||
        (sort.value === "name" ? 0 : rarities[b.rarity].rank - rarities[a.rarity].rank) ||
        itemName(a).localeCompare(itemName(b)),
    );
    get("cosmetic-count").textContent =
      `${entries.length} ${entries.length === 1 ? "item" : "items"}`;
    grid.replaceChildren(
      ...entries.map((item) => {
        const card = document.createElement("button");
        card.type = "button";
        card.dataset.cosmeticItem = item.key;
        card.style.setProperty("--item-rarity", rarities[item.rarity].color);
        card.setAttribute("aria-haspopup", "menu");
        card.innerHTML = `<div class="inventory-item-art"><img loading="lazy" decoding="async" alt=""><i class="cosmetic-dot" data-dot="t"></i><i class="cosmetic-dot" data-dot="ct"></i></div><b></b><span></span>`;
        const art = card.querySelector("img")!;
        art.src = assetUrl(item.image);
        if (item.teams.length === 1) {
          const logo = document.createElement("div");
          logo.className = "cosmetic-team-logo";
          logo.dataset.team = item.teams[0];
          logo.style.setProperty(
            "--team-logo",
            `url("${assetUrl(`/icons/hud/team-${item.teams[0]}.svg`)}")`,
          );
          art.after(logo);
        }
        card.querySelector("b")!.textContent = item.type;
        card.querySelector("span")!.textContent = item.variant;
        card.onclick = (event) => choose(item, card, event.detail ? event : undefined);
        card.oncontextmenu = (event) => {
          event.preventDefault();
          choose(item, card, event);
        };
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
        loadItems(category),
        category === "agents" ? loadAgentAnimations() : animations,
      ]);
      if (current !== generation) return;
      items = loaded;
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
  async function equip(teams: AgentTeam[]) {
    const item = selected;
    if (busy || !item) return;
    if (item.paint && !options.hidden && (!float.reportValidity() || !seed.reportValidity()))
      return;
    const current = generation;
    const choice = item.paint ? { ...draft, id: item.id } : defaultGloveChoice();
    context.hidden = true;
    busy = true;
    setStatus("Preparing your selection...");
    refreshActions();
    try {
      if (item.agent) {
        const [team] = teams;
        const appearance = await acquireAgentAppearance(item.id);
        try {
          if (current !== generation) return;
          setSelectedAgent(team, item.id);
          if (!game.active) {
            game.homeScene.stopAnimation(team);
            game.setTeam(team);
            const settingsTeam = document.getElementById("agent-team") as HTMLSelectElement | null;
            if (settingsTeam) settingsTeam.value = team;
          }
        } finally {
          appearance?.release();
        }
      } else for (const team of teams) await setGloves(team, choice);
      if (current === generation)
        setStatus(
          `${itemName(item)} equipped for ${teams.map(teamName).join(" and ")}.${item.agent && game.active ? " Applies to future spawns." : ""}`,
        );
    } catch (error) {
      if (current === generation) setStatus(message(error));
    } finally {
      busy = false;
      refreshActions();
      if (!inspecting()) cardFor(item)?.focus();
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

  get("inspect-cosmetic").onclick = () => void inspect();
  get("edit-cosmetic").onclick = () => void inspect(true);
  get("close-cosmetic").onclick = () => void closeInspect();
  get("cosmetic-weapons").onclick = () => {
    close();
    document.getElementById("inventory-everything")!.click();
  };
  get("cosmetic-search-toggle").onclick = () =>
    setSearch(!!search.closest<HTMLElement>(".skin-search")!.hidden);
  for (const button of dialog.querySelectorAll<HTMLElement>("[data-cosmetic-category]"))
    button.onclick = () => void open(button.dataset.cosmeticCategory as Category);
  for (const button of dialog.querySelectorAll<HTMLElement>("[data-equip-team]"))
    button.onclick = () => {
      const team = button.dataset.equipTeam as AgentTeam | "both";
      void equip(team === "both" ? ["ct", "t"] : [team]);
    };
  search.oninput = filter.onchange = sort.onchange = list;
  customize.onclick = () => setOptions(!!options.hidden);
  info.parentElement!.onpointerenter = showInfo;
  info.parentElement!.onpointerleave = () => {
    if (!infoPinned) closeInfo();
  };
  info.onfocus = showInfo;
  info.onblur = () => {
    if (!infoPinned) closeInfo();
  };
  info.onclick = () => {
    infoPinned = !infoPinned;
    if (infoPinned) showInfo();
    else closeInfo();
  };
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
    if (!context.contains(target)) context.hidden = true;
    if (!customize.parentElement!.contains(target)) setOptions(false);
    if (!info.parentElement!.contains(target)) closeInfo();
  });
  new MutationObserver(() => {
    if (overlay.classList.contains("hidden")) close();
  }).observe(overlay, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!visible()) return;
      const menu = context.hidden ? undefined : context;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!certificate.hidden && infoPinned) closeInfo();
        else if (menu) {
          menu.hidden = true;
          cardFor(selected)?.focus();
        } else if (!options.hidden) setOptions(false);
        else if (inspecting()) void closeInspect();
        else if (!search.closest<HTMLElement>(".skin-search")!.hidden) setSearch(false);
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
  document.addEventListener("cs2go-cosmetic-menu", (event) => {
    const next = (event as CustomEvent<unknown>).detail;
    if (next === "agents" || next === "gloves") void open(next);
  });
  return { open, close };
}
