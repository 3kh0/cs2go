import { caseKeys, weaponCases } from "./cases";
import { appendInspectText, loadInspectText, type InspectText } from "./native-inspect-text";
import collectionIcons from "./data/collection-icons.json";
import { assetUrl } from "./asset-url";
import { wearCondition } from "./cosmetic-wear";
import { weapons } from "./physics";
import type { Skin } from "./skins";
import "./inventory-tooltip.css";

export type TooltipItem = {
  name: string;
  rarity: string;
  collection?: string;
  rows: [label: string, value: string, color?: string][];
  /** Who can use it; both teams read as "Any". */
  teams?: ("ct" | "t")[];
  descriptions: string[];
};
type TooltipSource = {
  id: string;
  selector: string;
  describe: (card: HTMLElement) => Promise<TooltipItem | undefined>;
};
// Native Panorama delegates opening to UiToolkitAPI; its engine-side delay is
// not in the exported tooltip XML. Keep a cancellable half-second hover dwell.
const hoverDelay = 500;

async function describeWeapon(card: HTMLElement): Promise<TooltipItem | undefined> {
  let text: InspectText | undefined;
  let skin: Skin | undefined;
  try {
    const [nativeText, skins] = await Promise.all([
      loadInspectText(),
      import("./skins").then((module) => module.skinCatalog()),
    ]);
    text = nativeText;
    skin = skins.find(
      (entry) => entry.id === card.dataset.skin && entry.weapon === Number(card.dataset.itemWeapon),
    );
  } catch {
    // Basic cached card details remain useful if optional text cannot load.
  }
  const weapon = Number(card.dataset.itemWeapon);
  const definition = weapons[weapon];
  if (!definition) return;
  const finish = skin?.name ?? card.querySelector("span")?.textContent ?? "";
  const rarity = card.style.getPropertyValue("--item-rarity") || "#b0c3d9";
  const type =
    definition.label === "SIDEARM"
      ? "Pistol"
      : definition.label === "ASSAULT RIFLE"
        ? "Rifle"
        : definition.label.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
  const rows: TooltipItem["rows"] = [
    ["Quality", skin ? `${skin.rarity} ${type}` : type, skin ? rarity : undefined],
  ];
  const wear = card.hasAttribute("data-wear") ? Number(card.dataset.wear) : NaN;
  if (skin && Number.isFinite(wear) && wear >= 0 && wear <= 1)
    rows.push(["Exterior", wearCondition(wear)]);
  // Gameplay shares knife rules across teams; the two native default
  // inventory definitions retain their own CT/T availability labels.
  const team = weapon === 37 ? "ct" : weapon === 38 ? "t" : definition.team;
  const collectionKey = text?.finishCollections[card.dataset.skin ?? ""];
  const collection = collectionKey === undefined ? undefined : text?.collections[collectionKey];
  return {
    name: card.dataset.skin ? `${definition.name} | ${finish}` : definition.name,
    rarity,
    collection,
    rows,
    teams: team === "ct" || team === "t" ? [team] : ["ct", "t"],
    descriptions: [
      text?.weapons[weapon] ?? "",
      (skin && text?.paints[String(skin.paint)]) ?? "",
    ].filter(Boolean),
  };
}
const inventorySource: TooltipSource = {
  id: "inventory-item-tooltip",
  selector: '#skin-grid [data-item-weapon][data-skin], #skin-grid [data-case-tile^="key-"]',
  async describe(card) {
    const tile = card.dataset.caseTile;
    if (!tile) return describeWeapon(card);
    const key = caseKeys.find(({ id }) => tile === `key-${id}`);
    if (!key) return;
    const names = weaponCases.filter((entry) => entry.key === key).map((entry) => entry.name);
    const cases =
      names.length === 1
        ? names[0].replace(/ Case$/, " cases")
        : new Intl.ListFormat("en", { type: "disjunction" }).format(names);
    const rarity = "#b0c3d9";
    return {
      name: key.name,
      rarity,
      rows: [["Quality", "Base Grade Key", rarity]],
      descriptions: [`This key only opens ${cases}`],
    };
  },
};

/** Native inventory hover details, independent of the 3D inspection renderer.
 * Cards can provide data-wear for a real owned item's Exterior. Missing wear
 * stays absent, matching native faux/catalog items rather than inventing it.
 */
export function setupInventoryTooltip(
  overlay: HTMLElement,
  source: TooltipSource = inventorySource,
): () => void {
  const tooltip = document.createElement("section");
  tooltip.className = "inventory-item-tooltip";
  tooltip.id = source.id;
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  document.body.append(tooltip);
  let active: HTMLElement | undefined;
  let trigger: "pointer" | "focus" | undefined;
  let described: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;

  const cardFrom = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>(source.selector) : null;
  const available = (card: HTMLElement) =>
    card.isConnected &&
    overlay.contains(card) &&
    !overlay.hidden &&
    !overlay.classList.contains("hidden") &&
    !overlay.dataset.inspect &&
    !overlay.dataset.caseView &&
    overlay.dataset.musicKits !== "true" &&
    !card.matches(":disabled") &&
    !overlay.querySelector("[role=menu]:not([hidden])") &&
    card.getClientRects().length > 0;

  function hide() {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    active = undefined;
    trigger = undefined;
    tooltip.hidden = true;
    if (described) {
      const ids = (described.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((id) => id && id !== tooltip.id);
      if (ids.length) described.setAttribute("aria-describedby", ids.join(" "));
      else described.removeAttribute("aria-describedby");
      described = undefined;
    }
  }

  function position() {
    if (!active || tooltip.hidden) return;
    const anchor = active.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const margin = 10;
    let left = anchor.right + margin;
    if (left + width > window.innerWidth - margin) left = anchor.left - width - margin;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    const top = Math.max(margin, Math.min(anchor.top, window.innerHeight - height - margin));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function render(item: TooltipItem) {
    tooltip.style.setProperty("--tooltip-rarity", item.rarity);
    tooltip.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = item.name;
    tooltip.append(heading);
    if (item.collection) {
      const label = document.createElement("p");
      label.className = "inventory-tooltip-collection";
      label.textContent = item.collection;
      tooltip.append(label);
    }
    const icon = collectionIcons[item.collection as keyof typeof collectionIcons];
    if (icon) {
      const logo = document.createElement("img");
      logo.alt = "";
      logo.src = assetUrl(`/ui/collections/${icon}`);
      tooltip.prepend(logo);
    }
    const facts = document.createElement("dl");
    for (const [label, value, color] of item.rows) {
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = `${label}:`;
      dd.textContent = value;
      if (color) dd.style.color = color;
      facts.append(dt, dd);
    }
    if (item.teams) {
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = "Team:";
      for (const team of item.teams) {
        const emblem = document.createElement("img");
        emblem.alt = "";
        emblem.src = assetUrl(`/icons/team-${team}.png`);
        dd.append(emblem);
      }
      const [team] = item.teams;
      dd.append(item.teams.length > 1 ? "Any" : team === "ct" ? "Counter-Terrorist" : "Terrorist");
      facts.append(dt, dd);
    }
    tooltip.append(facts);
    const details = document.createElement("div");
    details.className = "inventory-tooltip-description";
    for (const text of item.descriptions) appendInspectText(details, text, true);
    if (details.childElementCount) tooltip.append(details);
  }

  async function show(card: HTMLElement, version: number) {
    const item = await source.describe(card);
    if (!item || generation !== version || active !== card || !available(card)) return;
    render(item);
    tooltip.hidden = false;
    described = card;
    const ids = new Set((card.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean));
    ids.add(tooltip.id);
    card.setAttribute("aria-describedby", [...ids].join(" "));
    position();
  }

  function schedule(card: HTMLElement | null, source: "pointer" | "focus") {
    if (!card || active === card) return;
    hide();
    if (!available(card)) return;
    active = card;
    trigger = source;
    const version = generation;
    timer = setTimeout(() => {
      timer = undefined;
      void show(card, version);
    }, hoverDelay);
  }
  const pointerOver = (event: PointerEvent) => schedule(cardFrom(event.target), "pointer");
  const pointerOut = (event: PointerEvent) => {
    const card = cardFrom(event.target);
    if (trigger === "pointer" && card && card !== cardFrom(event.relatedTarget) && active === card)
      hide();
  };
  const focusIn = (event: FocusEvent) => schedule(cardFrom(event.target), "focus");
  const focusOut = (event: FocusEvent) => {
    if (
      trigger === "focus" &&
      active === cardFrom(event.target) &&
      cardFrom(event.target) !== cardFrom(event.relatedTarget)
    )
      hide();
  };
  const scroll = () => {
    if (trigger === "focus" && active?.contains(document.activeElement)) position();
    else hide();
  };
  const keyDown = (event: KeyboardEvent) => {
    if (["Escape", "Enter", " ", "Tab"].includes(event.key)) hide();
  };
  overlay.addEventListener("pointerover", pointerOver);
  overlay.addEventListener("pointerout", pointerOut);
  overlay.addEventListener("focusin", focusIn);
  overlay.addEventListener("focusout", focusOut);
  overlay.addEventListener("keydown", keyDown);
  overlay.addEventListener("scroll", scroll, true);
  overlay.addEventListener("contextmenu", hide, true);
  document.addEventListener("pointerdown", hide, true);
  window.addEventListener("blur", hide);
  window.addEventListener("resize", position);
  const observer = new MutationObserver(() => {
    if (active && !available(active)) hide();
  });
  observer.observe(overlay, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "disabled", "data-inspect", "data-music-kits"],
  });
  return () => {
    hide();
    observer.disconnect();
    overlay.removeEventListener("pointerover", pointerOver);
    overlay.removeEventListener("pointerout", pointerOut);
    overlay.removeEventListener("focusin", focusIn);
    overlay.removeEventListener("focusout", focusOut);
    overlay.removeEventListener("keydown", keyDown);
    overlay.removeEventListener("scroll", scroll, true);
    overlay.removeEventListener("contextmenu", hide, true);
    document.removeEventListener("pointerdown", hide, true);
    window.removeEventListener("blur", hide);
    window.removeEventListener("resize", position);
    tooltip.remove();
  };
}
