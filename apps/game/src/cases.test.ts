import { expect, test } from "vitest";
import gloves from "../../../packages/assets/public/skins/gloves/catalog.json";
import catalog from "../../../packages/assets/public/skins/catalog.json";
import {
  CaseStore,
  caseItem,
  caseOdds,
  MAX_KEYS,
  parseCases,
  rollCase,
  SCROLL_RESULT,
  SCROLL_TILES,
  scrollTiles,
  weaponCases,
  type CaseRarity,
} from "./cases";
import { weapons } from "./physics";

/** mulberry32 */
function seeded(state: number) {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
function memoryStorage(initial: string | null = null) {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_: string, next: string) => void (value = next),
  };
}

const kilowatt = weaponCases.find(({ id }) => id === "kilowatt")!;
const csgo = weaponCases.filter(({ key }) => key.id === "csgo");

test("every item of every case exists in this game's catalogs", () => {
  expect(weaponCases).toHaveLength(42);
  const skins = new Map(catalog.map((entry) => [entry.id, entry]));
  const pairs = new Map(gloves.map((entry) => [entry.id, entry]));
  for (const { id, items } of weaponCases) {
    expect(new Set(items.map((item) => item.id)).size, id).toBe(items.length);
    for (const item of items) {
      const [min, max] = item.wear;
      expect(min >= 0 && min < max && max <= 1, item.id).toBe(true);
      const name = item.name.replace("\u2605 ", "");
      if (item.weapon === null) {
        expect(pairs.get(item.id)?.name).toBe(`${name} | ${item.finish}`);
        continue;
      }
      expect(name).toBe(weapons[item.weapon].name);
      if (!item.skin) continue;
      const skin = skins.get(item.skin)!;
      expect(skin.weapon).toBe(item.weapon);
      expect(skin.name.split(" | ")[0]).toBe(item.finish);
    }
  }
});

test("the drop tables keep their known shape", () => {
  const count = (id: string) => {
    const { items } = weaponCases.find((entry) => entry.id === id)!;
    return Object.keys(caseOdds).map(
      (rarity) => items.filter((item) => item.rarity === (rarity as CaseRarity)).length,
    );
  };
  expect(count("kilowatt")).toEqual([7, 5, 3, 2, 13]);
  expect(count("csgo")).toEqual([3, 3, 2, 1, 65]);
  expect(count("chroma")).toEqual([5, 4, 3, 2, 60]);
  expect(count("glove")).toEqual([7, 5, 3, 2, 24]);
  expect(csgo.map(({ id }) => id)).toEqual(["csgo-3", "csgo-2", "operation-bravo", "csgo"]);
  expect(weaponCases.filter(({ crate }) => !crate).map(({ key }) => key.name)).toEqual([
    "eSports Key",
    "eSports Key",
    "eSports Key",
  ]);
});

test("rolls follow the published odds, evenly within a tier, inside each wear range", () => {
  expect(Object.values(caseOdds).reduce((a, b) => a + b)).toBeCloseTo(100, 10);
  const random = seeded(33);
  const total = 200_000;
  const tiers: Record<string, number> = {};
  const milspec: Record<string, number> = {};
  for (let i = 0; i < total; i++) {
    const { item, choice } = rollCase(kilowatt.items, random);
    tiers[item.rarity] = (tiers[item.rarity] ?? 0) + 1;
    if (item.rarity === "milspec") milspec[item.id] = (milspec[item.id] ?? 0) + 1;
    if (item.skin) {
      expect(choice.wear).toBeGreaterThanOrEqual(item.wear[0]);
      expect(choice.wear).toBeLessThanOrEqual(item.wear[1]);
    }
    expect(Number.isInteger(choice.seed) && choice.seed >= 0 && choice.seed <= 1000).toBe(true);
  }
  for (const [rarity, odds] of Object.entries(caseOdds)) {
    const p = odds / 100;
    const deviation = Math.sqrt(total * p * (1 - p));
    expect(Math.abs(tiers[rarity] - total * p)).toBeLessThan(4 * deviation);
  }
  for (const count of Object.values(milspec))
    expect(Math.abs(count / tiers.milspec - 1 / 7)).toBeLessThan(0.005);
});

test("the scroll puts the result at its stop and never teases a rare item", () => {
  const knife = kilowatt.items.find((item) => item.rarity === "rare")!;
  const tiles = scrollTiles(knife, kilowatt.items, seeded(4));
  expect(tiles).toHaveLength(SCROLL_TILES);
  expect(tiles[SCROLL_RESULT]).toBe(knife);
  expect(tiles.filter((item) => item.rarity === "rare")).toHaveLength(1);
});

test("opening spends that case's key and records the pull before it is shown", () => {
  const storage = memoryStorage();
  const store = new CaseStore(storage);
  const [first, second] = csgo;
  expect(store.open(first)).toBeUndefined();
  store.addKeys(first.key, 2);
  // a key is no use without its case
  expect(store.open(first)).toBeUndefined();
  for (const entry of [first, first, second, kilowatt]) store.addCase(entry);
  expect(store.open(kilowatt)).toBeUndefined();
  const result = store.open(first, seeded(1))!;
  const reloaded = new CaseStore(storage);
  expect(reloaded.keys(first.key)).toBe(1);
  expect(reloaded.pulls).toMatchObject([{ item: result.item.id, wear: result.choice.wear }]);
  // the four CS:GO cases share a key, and the other tab sees it spent
  store.open(second, seeded(2));
  expect(reloaded.open(first)).toBeUndefined();
  const [newest, oldest] = reloaded.pulls;
  expect(newest.at).toBeGreaterThan(oldest.at);
  store.addKeys(first.key, 5000);
  expect(store.keys(first.key)).toBe(MAX_KEYS);
});

test("an added case is kept until it is opened", () => {
  const storage = memoryStorage();
  const store = new CaseStore(storage);
  store.addCase(kilowatt);
  store.addCase(kilowatt);
  store.addKeys(kilowatt.key, 3);
  expect(new CaseStore(storage).cases(kilowatt)).toBe(2);
  for (const left of [1, 0]) {
    expect(store.open(kilowatt)).toBeDefined();
    expect(store.cases(kilowatt)).toBe(left);
  }
  expect(store.open(kilowatt)).toBeUndefined();
  expect(store.keys(kilowatt.key)).toBe(1);
});

test("adding cases says how many fit", () => {
  const store = new CaseStore(memoryStorage());
  expect(store.addCase(kilowatt, MAX_KEYS - 5)).toBe(MAX_KEYS - 5);
  expect(store.addCase(kilowatt, 20)).toBe(5);
  expect(store.addCase(kilowatt, 20)).toBe(0);
  expect(store.cases(kilowatt)).toBe(MAX_KEYS);
});

test("keys and pulls of the first version carry over", () => {
  const pull = { item: "7_1171", wear: 0.2, seed: 1, at: 5 };
  const store = new CaseStore(memoryStorage(JSON.stringify({ keys: 3, pulls: [pull] })));
  expect(store.keys(kilowatt.key)).toBe(3);
  expect(store.pulls).toEqual([pull]);
});

test("the history is capped, but never loses gloves", () => {
  const gun = (at: number) => ({ item: "7_1171", wear: 0.2, seed: 1, at });
  const pair = weaponCases
    .find(({ id }) => id === "glove")!
    .items.find((item) => item.weapon === null)!;
  const pulls = [
    ...Array.from({ length: 250 }, (_, index) => gun(1000 - index)),
    { ...gun(1), item: pair.id },
  ];
  const kept = parseCases(JSON.stringify({ keys: {}, pulls })).pulls;
  expect(kept).toHaveLength(201);
  expect(kept.at(-1)!.item).toBe(pair.id);
});

test("damaged or blocked storage falls back safely", () => {
  const empty = { keys: {}, cases: {}, pulls: [], steam: [], used: [] };
  expect(parseCases("{")).toEqual(empty);
  expect(parseCases('{"keys":-3,"pulls":[null,{"item":"nope"}]}')).toEqual(empty);
  expect(parseCases('{"keys":{"kilowatt":1.5,"nope":4,"csgo":"2"}}')).toEqual(empty);
  const blocked = {
    getItem: (): string => {
      throw new Error("blocked");
    },
    setItem: () => {},
  };
  const store = new CaseStore(blocked);
  store.addKeys(kilowatt.key, 1);
  store.addCase(kilowatt);
  expect(caseItem(store.open(kilowatt)!.item.id)).toBeDefined();
  expect(store.keys(kilowatt.key)).toBe(0);
});

test("Steam cases and keys open once and a later sync does not bring them back", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  const kilowatt = weaponCases.find(({ id }) => id === "kilowatt")!;
  const steam = [
    { asset: "11", type: "case" as const, of: "kilowatt" },
    { asset: "12", type: "case" as const, of: "kilowatt" },
    { asset: "13", type: "key" as const, of: kilowatt.key.id },
  ];
  const store = new CaseStore(storage);
  store.addCase(kilowatt);
  store.setSteam(steam);
  store.setSteam(steam);
  expect([store.cases(kilowatt), store.keys(kilowatt.key)]).toEqual([3, 1]);
  expect(store.open(kilowatt)).toBeDefined();
  expect([store.cases(kilowatt), store.keys(kilowatt.key)]).toEqual([2, 0]);
  expect(store.open(kilowatt)).toBeUndefined();
  store.addKeys(kilowatt.key, 1);
  store.open(kilowatt);
  const reloaded = new CaseStore(storage);
  reloaded.setSteam(steam);
  expect([reloaded.cases(kilowatt), reloaded.keys(kilowatt.key)]).toEqual([1, 0]);
  reloaded.setSteam([]);
  expect(reloaded.cases(kilowatt)).toBe(0);
});
