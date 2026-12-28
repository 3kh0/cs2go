import { parseCosmetics, type Cosmetic } from "./owned-cosmetics";

/** Something from the store that the inventory has not presented yet. */
export type NewItem =
  | { kind: "weapon"; weapon: number; id: string; wear: number; seed: number }
  | { kind: "case"; id: string }
  | Cosmetic;

const storageKey = "cs2go-new-items-v1";
export const MAX_NEW_ITEMS = 999;

export function parseNewItems(text: string | null): NewItem[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "[]");
  } catch {
    return [];
  }
  return (Array.isArray(raw) ? (raw as NewItem[]) : [])
    .filter((item) => {
      if (!item || typeof item.id !== "string") return false;
      if (item.kind === "case") return !!item.id;
      if (item.kind !== "weapon")
        return parseCosmetics(JSON.stringify([{ ...item, at: 0 }])).length > 0;
      return (
        Number.isInteger(item.weapon) &&
        item.weapon >= 0 &&
        Number.isFinite(item.wear) &&
        Number.isInteger(item.seed)
      );
    })
    .slice(0, MAX_NEW_ITEMS);
}

let items: NewItem[] = [];
try {
  items = parseNewItems(localStorage.getItem(storageKey));
} catch {
  /* They last until the page closes. */
}
/** The counter below INVENTORY. */
export function showNewItemCount() {
  for (const id of ["skins-button", "pause-skins"]) {
    const button = document.getElementById(id);
    if (!button) continue;
    if (items.length) button.dataset.newItems = String(items.length);
    else delete button.dataset.newItems;
  }
}
function set(next: NewItem[]) {
  items = next.slice(0, MAX_NEW_ITEMS);
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch {
    /* They last until the page closes. */
  }
  showNewItemCount();
}
/** The newest first. */
export const newItems = (): readonly NewItem[] => items;
export const addNewItem = (item: NewItem, count = 1) =>
  set([...Array.from({ length: count }, () => item), ...items]);
export const clearNewItems = () => set([]);
