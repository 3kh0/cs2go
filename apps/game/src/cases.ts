import table from "./data/cases.json";
import { weapons } from "./physics";
import type { SkinChoice } from "./skins";

export type CaseRarity = "milspec" | "restricted" | "classified" | "covert" | "rare";
export type CaseItem = {
  id: string;
  /** Weapon index, or null for gloves. */
  weapon: number | null;
  /** Finish in the skin or glove catalog; empty for a knife without one. */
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

export type CaseCrate = {
  rig: "classic" | "modern";
  body?: string;
  rough?: string;
  /** The body has one roughness instead of a map. */
  flat?: boolean;
  metalness?: number;
};
export type CaseKey = { id: string; name: string; image: string };
export type WeaponCase = {
  id: string;
  name: string;
  image: string;
  key: CaseKey;
  rareName: string;
  rareImage: string;
  /** Null for the eSports cases, which CS2 shows as a flat picture. */
  crate: CaseCrate | null;
  items: CaseItem[];
};

type Row = [weapon: number, finish: string, min: number, max: number];
type NamedRow = [weapon: null, name: string, finish: string, min: number, max: number];
type Tier = Exclude<CaseRarity, "rare">;
type CaseRow = Record<Tier, string[]> & {
  id: string;
  name: string;
  key: string;
  keyName: string;
  rareName: string;
  rareImage: string;
  crate: CaseCrate | null;
  /** Index of the shared pool. */
  rare: number;
};
const rows = table as unknown as {
  items: Record<string, Row | NamedRow>;
  rare: string[][];
  cases: CaseRow[];
};

function readItem(id: string, rarity: CaseRarity): CaseItem {
  const row = rows.items[id];
  const star = rarity === "rare" ? "\u2605 " : "";
  if (!row) {
    const weapon = Number(id);
    const image = `/skins/defaults/${weapon}.webp`;
    const name = star + weapons[weapon].name;
    return { id, weapon, skin: "", name, finish: "", image, rarity, wear: [0, 1] };
  }
  if (row[0] === null) {
    const [, name, finish, min, max] = row as NamedRow;
    const image = `/skins/gloves/thumbs/${id}.webp`;
    const wear = [min, max] as const;
    return { id, weapon: null, skin: id, name: star + name, finish, image, rarity, wear };
  }
  const [weapon, finish, min, max] = row as Row;
  return {
    id,
    weapon,
    skin: id,
    name: star + weapons[weapon].name,
    // like CS2, which never names the phase
    finish: finish.split(" | ")[0],
    image: `/skins/thumbs/${id}.webp`,
    rarity,
    wear: [min, max],
  };
}
const known = new Map<string, CaseItem>();
function item(id: string, rarity: CaseRarity) {
  let found = known.get(id);
  if (!found) known.set(id, (found = readItem(id, rarity)));
  return found;
}
export const caseItem = (id: string) => known.get(id);

const keys = new Map<string, CaseKey>();
/** Every weapon case, newest first; built by scripts/import-case/import.py. */
export const weaponCases: WeaponCase[] = rows.cases.map((row) => {
  if (!keys.has(row.key))
    keys.set(row.key, { id: row.key, name: row.keyName, image: `/cases/${row.key}/key.webp` });
  const { id, name, rareName, crate } = row;
  return {
    id,
    name,
    rareName,
    crate,
    image: `/cases/${id}/case.webp`,
    key: keys.get(row.key)!,
    rareImage: `/cases/${row.rareImage}.webp`,
    items: [
      ...(["milspec", "restricted", "classified", "covert"] as const).flatMap((tier) =>
        row[tier].map((entry) => item(entry, tier)),
      ),
      ...rows.rare[row.rare].map((entry) => item(entry, "rare")),
    ],
  };
});
export const caseKeys: readonly CaseKey[] = [...keys.values()];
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
  pool: readonly CaseItem[],
  random: Random = secureRandom,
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
  pool: readonly CaseItem[],
  random: Random = Math.random,
): CaseItem[] {
  const weights = pool.map((item) => [item, caseRarities[item.rarity].scrollWeight] as const);
  return Array.from({ length: SCROLL_TILES }, (_, index) =>
    index === SCROLL_RESULT ? result : pickWeighted(weights, random),
  );
}

const storageKey = "cs2go-cases-v1";
export const MAX_KEYS = 999;
export const MAX_PULLS = 200;
type Counts = Record<string, number>;
/** A case or key from a Steam inventory. */
export type SteamContainer = { asset: string; type: "case" | "key"; of: string };
type Saved = {
  keys: Counts;
  cases: Counts;
  pulls: CasePull[];
  steam: SteamContainer[];
  /** Steam items already used here, which another sync must not bring back. */
  used: string[];
};
const steamCount = (steam: SteamContainer[], type: SteamContainer["type"], id: string) =>
  steam.filter((entry) => entry.type === type && entry.of === id).length;
/** Takes one away, the game's own before those from Steam. */
function spend(saved: Saved, type: SteamContainer["type"], id: string): Saved {
  const group = type === "key" ? "keys" : "cases";
  const own = saved[group][id] ?? 0;
  if (own) return { ...saved, [group]: { ...saved[group], [id]: own - 1 } };
  const spent = saved.steam.find((entry) => entry.type === type && entry.of === id);
  if (!spent) return saved;
  return {
    ...saved,
    steam: saved.steam.filter((entry) => entry !== spent),
    used: [...saved.used, spent.asset],
  };
}

/** Only the case history is capped: gloves are kept nowhere else. */
const trim = (pulls: CasePull[]) =>
  pulls.filter((pull, index) => index < MAX_PULLS || known.get(pull.item)!.weapon === null);

const readCounts = (entries: readonly { id: string }[], saved: unknown): Counts =>
  Object.fromEntries(
    entries.flatMap(({ id }) => {
      const count = (saved as Record<string, unknown> | null | undefined)?.[id];
      return Number.isInteger(count) && (count as number) > 0
        ? [[id, Math.min(MAX_KEYS, count as number)]]
        : [];
    }),
  );

export function parseCases(text: string | null): Saved {
  type Raw = { keys?: unknown; cases?: unknown; pulls?: CasePull[] } & {
    steam?: SteamContainer[];
    used?: unknown[];
  };
  let raw = null as Raw | null;
  try {
    raw = JSON.parse(text ?? "null") as Raw;
  } catch {
    /* start empty */
  }
  // the first version only had the Kilowatt Case and stored a plain number
  const keys = typeof raw?.keys === "number" ? { kilowatt: raw.keys } : raw?.keys;
  return {
    keys: readCounts(caseKeys, keys),
    cases: readCounts(weaponCases, raw?.cases),
    pulls: trim(
      (Array.isArray(raw?.pulls) ? raw.pulls : []).filter(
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
      ),
    ),
    steam: (Array.isArray(raw?.steam) ? raw.steam : []).filter(
      (entry) =>
        typeof entry?.asset === "string" &&
        ((entry.type === "case" && weaponCases.some(({ id }) => id === entry.of)) ||
          (entry.type === "key" && caseKeys.some(({ id }) => id === entry.of))),
    ),
    used: (Array.isArray(raw?.used) ? raw.used : []).filter((id) => typeof id === "string"),
  };
}

/** Case keys, added cases and past pulls, newest first, kept in this browser. */
export class CaseStore {
  private storage?: Pick<Storage, "getItem" | "setItem">;
  private memory: Saved = { keys: {}, cases: {}, pulls: [], steam: [], used: [] };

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
  keys(key: CaseKey) {
    const { keys, steam } = this.read();
    return (keys[key.id] ?? 0) + steamCount(steam, "key", key.id);
  }
  get pulls(): readonly CasePull[] {
    return this.read().pulls;
  }
  addKeys(key: CaseKey, count: number) {
    const saved = this.read();
    const total = Math.min(MAX_KEYS, (saved.keys[key.id] ?? 0) + count);
    this.write({ ...saved, keys: { ...saved.keys, [key.id]: total } });
  }
  cases({ id }: WeaponCase) {
    const { cases, steam } = this.read();
    return (cases[id] ?? 0) + steamCount(steam, "case", id);
  }
  /** Replaces everything from Steam with these, without what was used here. */
  setSteam(entries: SteamContainer[]) {
    const saved = this.read();
    const used = new Set(saved.used);
    this.write({ ...saved, steam: entries.filter(({ asset }) => !used.has(asset)) });
  }
  addCase({ id }: WeaponCase, count = 1) {
    const saved = this.read();
    const own = saved.cases[id] ?? 0;
    const total = Math.min(MAX_KEYS, own + count);
    this.write({ ...saved, cases: { ...saved.cases, [id]: total } });
    return total - own;
  }
  /** Spends a key and a case, and records the result before anything is shown; undefined without them. */
  open(entry: WeaponCase, random: Random = secureRandom) {
    const { id, key, items } = entry;
    if (!this.keys(key) || !this.cases(entry)) return;
    const saved = spend(spend(this.memory, "key", key.id), "case", id);
    const { pulls } = saved;
    const result = rollCase(items, random);
    const { wear, seed } = result.choice;
    // two openings in the same millisecond must stay two items
    const at = Math.max(Date.now(), (pulls[0]?.at ?? 0) + 1);
    const pull = { item: result.item.id, wear, seed, at };
    this.write({ ...saved, pulls: trim([pull, ...pulls]) });
    return result;
  }
}
