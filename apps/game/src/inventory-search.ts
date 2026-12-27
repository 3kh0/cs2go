import { assetUrl } from "./asset-url";

const sorts = {
  newest: "Newest",
  quality: "Quality",
  name: "Alphabetical",
  type: "Type",
  collection: "Collection",
  equipped: "Equipped",
};
export type InventorySort = keyof typeof sorts;
const sortKeys = Object.keys(sorts) as InventorySort[];

export const toolbarIcon = (name: string) =>
  `<img class="menu-control-icon" src="${assetUrl(`/icons/menu/${name}.svg`)}" alt="">`;
export const searchToggleMarkup = (id: string) =>
  `<button type="button" id="${id}" class="inventory-search-toggle" aria-label="Search inventory" aria-expanded="false"><i style="--icon:url('${assetUrl("/icons/menu/search.svg")}')"></i></button>`;
export const searchMarkup = (id: string, label: string) =>
  `<label class="inventory-search" hidden><span class="visually-hidden">${label}</span><input id="${id}" type="search" placeholder="Type search here" autocomplete="off"></label>`;
export const sortMarkup = (id: string, keys = sortKeys) =>
  `<label class="inventory-sort"><img class="menu-control-icon" src="${assetUrl("/icons/menu/sort.svg")}" alt="Sort"> <select id="${id}">${keys.map((key) => `<option value="${key}">${sorts[key]}</option>`).join("")}</select></label>`;

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[|\u2605]/g, " ")
    .trim();
/** Whether a name has every word of a search in it. */
export function matchesSearch(name: string, search: string) {
  const text = plain(name);
  return plain(search)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export const rarityColors = [
  "#b0c3d9",
  "#5e98d9",
  "#4b69ff",
  "#8847ff",
  "#d32ce6",
  "#eb4b4b",
  "#e4ae39",
];
const SUGGESTIONS = 7;
const TOP = 5;
// mainmenu_inventory_search takes a good knife, something that is not equipment, then a good gun of each sort
const suggestedKinds = [
  ["KNIFE"],
  ["CONTAINER"],
  ["ASSAULT RIFLE", "SNIPER RIFLE"],
  ["SUBMACHINE GUN"],
  ["SHOTGUN", "MACHINE GUN"],
  ["SIDEARM", "EQUIPMENT"],
];
export type Suggestion = { name: string; kind?: string; rank: number };
/** One of the five best items of each kind, filled up with the best of the rest. */
export function suggest<S extends Suggestion>(items: S[], dice: number[]) {
  const best = [...new Map(items.map((item) => [item.name, item])).values()].sort(
    (a, b) => b.rank - a.rank,
  );
  const picks: S[] = [];
  const pick = (from: S[]) => {
    // stock weapons only come up when there is nothing better
    const good = from.filter((item) => item.rank > 0).length || from.length;
    const [item] = from.splice(Math.floor(dice[picks.length] * Math.min(TOP, good)), 1);
    if (item) picks.push(item);
  };
  for (const kinds of suggestedKinds) pick(best.filter((item) => kinds.includes(item.kind ?? "")));
  const rest = best.filter((item) => !picks.includes(item));
  while (picks.length < SUGGESTIONS && rest.length) pick(rest);
  return picks;
}

/** The search field of an inventory page, with suggested items while nothing is found. */
export function setupInventorySearch(dialog: HTMLElement, grid: HTMLElement) {
  const box = dialog.querySelector<HTMLElement>(".inventory-search")!;
  const input = box.querySelector("input")!;
  const toggle = dialog.querySelector(".inventory-search-toggle")!;
  const panel = document.createElement("section");
  panel.className = "inventory-suggested";
  panel.setAttribute("aria-label", "Suggested");
  panel.innerHTML = `<h4>Suggested</h4><div></div>`;
  grid.after(panel);
  let dice: number[] = [];
  function entry(tile: HTMLElement) {
    const name =
      tile.dataset.name ??
      [...tile.querySelectorAll(":scope > :is(b, span)")]
        .map((part) => part.textContent)
        .filter(Boolean)
        .join(" | ");
    const color = tile.style.getPropertyValue("--item-rarity");
    const { kind } = tile.dataset;
    return { name, kind, color, rank: rarityColors.indexOf(color), tile };
  }
  function card({ name, color, tile }: ReturnType<typeof entry>) {
    const button = document.createElement("button");
    button.type = "button";
    button.style.setProperty("--item-rarity", color);
    const image = document.createElement("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.src = tile.querySelector("img")?.src ?? "";
    image.hidden = !image.src;
    const label = document.createElement("span");
    label.textContent = name;
    button.append(image, label);
    button.onclick = () => {
      input.value = name;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    };
    return button;
  }
  function update() {
    const tiles = box.hidden ? [] : [...grid.querySelectorAll<HTMLElement>(".inventory-tile")];
    const empty = !input.value.trim();
    if (!box.hidden && empty)
      panel.lastElementChild!.replaceChildren(...suggest(tiles.map(entry), dice).map(card));
    dialog.toggleAttribute("data-suggested", !box.hidden && (empty || !tiles.length));
  }
  new MutationObserver(update).observe(grid, { childList: true, subtree: true });
  return {
    isOpen: () => !box.hidden,
    setOpen(open: boolean) {
      box.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) {
        dice = Array.from({ length: SUGGESTIONS }, Math.random);
        input.focus();
      } else input.value = "";
      update();
    },
  };
}
