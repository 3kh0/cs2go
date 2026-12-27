import type { SkinChoice } from "./skins";

export type CaseRarity = "milspec" | "restricted" | "classified" | "covert" | "rare";
export type CaseItem = {
  id: string;
  /** Weapon index, or null for an item the game cannot equip. */
  weapon: number | null;
  /** Finish in skins/catalog.json; empty for a knife without one. */
  skin: string;
  name: string;
  finish: string;
  image: string;
  rarity: CaseRarity;
  wear: readonly [min: number, max: number];
};

/** Percent, as Perfect World published them for China in 2017; sources in packages/assets/public/cases/README.md. */
export const caseOdds: Record<CaseRarity, number> = {
  milspec: 79.92,
  restricted: 15.98,
  classified: 3.2,
  covert: 0.64,
  rare: 0.26,
};
export const caseRarities: Record<
  CaseRarity,
  { name: string; color: string; scrollWeight: number; sound: string }
> = {
  // scroll weights are _GetDisplayWeightForScroll's and only choose the tiles that roll past
  milspec: { name: "Mil-Spec", color: "#4b69ff", scrollWeight: 1250, sound: "reveal-common" },
  restricted: { name: "Restricted", color: "#8847ff", scrollWeight: 250, sound: "reveal-uncommon" },
  classified: { name: "Classified", color: "#d32ce6", scrollWeight: 50, sound: "reveal-rare" },
  covert: { name: "Covert", color: "#eb4b4b", scrollWeight: 10, sound: "reveal-mythical" },
  rare: { name: "Rare Special Item", color: "#ffd700", scrollWeight: 0, sound: "reveal-mythical" },
};

type Row = [skin: string, weapon: number, name: string, finish: string, max?: number, min?: number];
const items = (rarity: CaseRarity, rows: Row[]): CaseItem[] =>
  rows.map(([skin, weapon, name, finish, max = 1, min = 0]) => ({
    id: skin || `${weapon}`,
    weapon,
    skin,
    name,
    finish,
    image: skin ? `/skins/thumbs/${skin}.webp` : `/skins/defaults/${weapon}.webp`,
    rarity,
    wear: [min, max],
  }));
const kukri = (paint: number, finish: string, min = 0.06, max = 0.8): Row => [
  `526_${paint}`,
  55,
  "\u2605 Kukri Knife",
  finish,
  max,
  min,
];

/** Wear ranges are each paint kit's wear_remap_min and wear_remap_max in items_game.txt. */
export const kilowatt = {
  id: "kilowatt",
  name: "Kilowatt Case",
  key: "Kilowatt Case Key",
  rareName: "\u2605 Kukri Knife \u2605",
  items: [
    ...items("milspec", [
      ["2_1169", 18, "Dual Berettas", "Hideout", 0.698529],
      ["17_1164", 26, "MAC-10", "Light Box"],
      ["35_1162", 10, "Nova", "Dark Sigil", 0.698529],
      ["40_1161", 23, "SSG 08", "Dezastre"],
      ["30_1159", 15, "Tec-9", "Slag", 0.9],
      ["24_1175", 29, "UMP-45", "Motorized", 0.801418],
      ["25_1174", 32, "XM1014", "Irezumi", 0.799353],
    ]),
    ...items("restricted", [
      ["4_1167", 7, "Glock-18", "Block-18", 0.671875],
      ["16_1165", 9, "M4A4", "Etch Lord"],
      ["3_1168", 14, "Five-SeveN", "Hybrid"],
      ["33_1163", 27, "MP7", "Just Smile"],
      ["29_1160", 34, "Sawed-Off", "Analog Input", 0.61886],
    ]),
    ...items("classified", [
      ["60_1166", 1, "M4A1-S", "Black Lotus", 0.7],
      ["61_1173", 2, "USP-S", "Jawbreaker"],
    ]),
    {
      id: "31_1172",
      weapon: null,
      skin: "31_1172",
      name: "Zeus x27",
      finish: "Olympus",
      image: "/cases/kilowatt/zeus.webp",
      rarity: "classified",
      wear: [0, 0.67],
    },
    ...items("covert", [
      ["9_1170", 3, "AWP", "Chrome Cannon"],
      ["7_1171", 0, "AK-47", "Inheritance", 0.797346],
    ]),
    ...items("rare", [
      ["", 55, "\u2605 Kukri Knife", ""],
      kukri(38, "Fade", 0, 0.08),
      kukri(59, "Slaughter", 0.01, 0.26),
      kukri(44, "Case Hardened", 0, 1),
      kukri(42, "Blue Steel", 0, 1),
      kukri(43, "Stained", 0, 1),
      kukri(12, "Crimson Web"),
      kukri(735, "Night Stripe"),
      kukri(175, "Scorched"),
      kukri(143, "Urban Masked"),
      kukri(77, "Boreal Forest"),
      kukri(72, "Safari Mesh"),
      kukri(5, "Forest DDPAT"),
    ]),
  ] satisfies CaseItem[] as CaseItem[],
};
export const caseItemName = (item: CaseItem) =>
  item.finish ? `${item.name} | ${item.finish}` : item.name;

export type Random = () => number;
/** Uniform in [0, 1) with 53 random bits. */
export const secureRandom: Random = () => {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return ((high >>> 5) * 2 ** 26 + (low >>> 6)) / 2 ** 53;
};

function pickWeighted<V>(entries: readonly (readonly [V, number])[], random: Random): V {
  let left = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of entries) if ((left -= weight) < 0) return value;
  return entries.findLast(([, weight]) => weight > 0)![0];
}

// exterior share and range before the paint kit's own range, measured by CSFloat
const wearShares: readonly (readonly [readonly [number, number], number])[] = [
  [[0, 0.07], 3],
  [[0.07, 0.15], 24],
  [[0.15, 0.38], 33],
  [[0.38, 0.45], 24],
  [[0.45, 1], 16],
];

export type CasePull = { item: string; wear: number; seed: number; at: number };
export function rollCase(
  random: Random = secureRandom,
  pool = kilowatt.items,
): { item: CaseItem; choice: SkinChoice } {
  const rarity = pickWeighted(
    Object.entries(caseOdds).map(([key, odds]) => [key as CaseRarity, odds] as const),
    random,
  );
  const tier = pool.filter((item) => item.rarity === rarity);
  const item = tier[Math.floor(random() * tier.length)];
  const [low, high] = pickWeighted(wearShares, random);
  const raw = low + (high - low) * random();
  const [min, max] = item.wear;
  const seed = Math.floor(random() * 1001);
  return {
    item,
    choice: { id: item.skin, wear: item.skin ? min + (max - min) * raw : 0, seed },
  };
}

export const SCROLL_TILES = 38;
/** Counted from the right, as CS2's row flows left. */
export const SCROLL_RESULT = 3;
/** The tiles of one opening, right to left. The rare item only shows up as the result. */
export function scrollTiles(
  result: CaseItem,
  random: Random = Math.random,
  pool = kilowatt.items,
): CaseItem[] {
  const weights = pool.map((item) => [item, caseRarities[item.rarity].scrollWeight] as const);
  return Array.from({ length: SCROLL_TILES }, (_, index) =>
    index === SCROLL_RESULT ? result : pickWeighted(weights, random),
  );
}

const storageKey = "cs2go-cases-v1";
export const MAX_KEYS = 999;
export const MAX_PULLS = 200;
type Saved = { keys: number; pulls: CasePull[] };
const known = new Map(kilowatt.items.map((item) => [item.id, item]));
export const caseItem = (id: string) => known.get(id);

export function parseCases(text: string | null): Saved {
  let raw: Partial<Saved> | null = null;
  try {
    raw = JSON.parse(text ?? "null") as Partial<Saved> | null;
  } catch {
    /* start empty */
  }
  const keys = raw?.keys;
  return {
    keys: Number.isInteger(keys) ? Math.min(MAX_KEYS, Math.max(0, keys!)) : 0,
    pulls: (Array.isArray(raw?.pulls) ? raw.pulls : [])
      .filter(
        (pull) =>
          !!pull &&
          known.has(pull.item) &&
          Number.isFinite(pull.wear) &&
          pull.wear >= 0 &&
          pull.wear <= 1 &&
          Number.isInteger(pull.seed) &&
          pull.seed >= 0 &&
          pull.seed <= 1000 &&
          Number.isFinite(pull.at),
      )
      .slice(0, MAX_PULLS),
  };
}

/** Case keys and past pulls, newest first, kept in this browser. */
export class CaseStore {
  private storage?: Pick<Storage, "getItem" | "setItem">;
  private memory: Saved = { keys: 0, pulls: [] };

  constructor(storage?: Pick<Storage, "getItem" | "setItem">) {
    this.storage = storage;
    this.read();
  }
  private read() {
    try {
      // another tab may have spent a key since
      if (this.storage) this.memory = parseCases(this.storage.getItem(storageKey));
    } catch {
      this.storage = undefined;
    }
    return this.memory;
  }
  private write(next: Saved) {
    this.memory = next;
    try {
      this.storage?.setItem(storageKey, JSON.stringify(next));
    } catch {
      this.storage = undefined;
    }
  }
  get keys() {
    return this.read().keys;
  }
  get pulls(): readonly CasePull[] {
    return this.read().pulls;
  }
  addKeys(count: number) {
    const { keys, pulls } = this.read();
    this.write({ keys: Math.min(MAX_KEYS, keys + count), pulls });
  }
  /** Spends a key and records the result before anything is shown; undefined without a key. */
  open(random: Random = secureRandom) {
    const { keys, pulls } = this.read();
    if (keys < 1) return;
    const result = rollCase(random);
    const { wear, seed } = result.choice;
    const pull = { item: result.item.id, wear, seed, at: Date.now() };
    this.write({ keys: keys - 1, pulls: [pull, ...pulls].slice(0, MAX_PULLS) });
    return result;
  }
}
