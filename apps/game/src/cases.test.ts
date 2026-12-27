import { expect, test } from "vitest";
import catalog from "../../../packages/assets/public/skins/catalog.json";
import {
  CaseStore,
  caseItem,
  caseOdds,
  kilowatt,
  MAX_KEYS,
  parseCases,
  rollCase,
  SCROLL_RESULT,
  SCROLL_TILES,
  scrollTiles,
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

test("every equippable Kilowatt item matches the skin catalog", () => {
  expect(new Set(kilowatt.items.map((item) => item.id)).size).toBe(30);
  for (const item of kilowatt.items) {
    if (item.weapon === null || !item.skin) continue;
    const skin = catalog.find((entry) => entry.id === item.skin);
    expect(skin, item.id).toMatchObject({ weapon: item.weapon, name: item.finish });
    expect(item.name.replace("\u2605 ", "")).toBe(weapons[item.weapon].name);
  }
  const count = (rarity: CaseRarity) =>
    kilowatt.items.filter((item) => item.rarity === rarity).length;
  expect(
    ["milspec", "restricted", "classified", "covert", "rare"].map((r) => count(r as CaseRarity)),
  ).toEqual([7, 5, 3, 2, 13]);
});

test("rolls follow the published odds, evenly within a tier, inside each wear range", () => {
  expect(Object.values(caseOdds).reduce((a, b) => a + b)).toBeCloseTo(100, 10);
  const random = seeded(33);
  const total = 200_000;
  const tiers: Record<string, number> = {};
  const milspec: Record<string, number> = {};
  for (let i = 0; i < total; i++) {
    const { item, choice } = rollCase(random);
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
  const tiles = scrollTiles(knife, seeded(4));
  expect(tiles).toHaveLength(SCROLL_TILES);
  expect(tiles[SCROLL_RESULT]).toBe(knife);
  expect(tiles.filter((item) => item.rarity === "rare")).toHaveLength(1);
});

test("opening spends a key and records the pull before it is shown", () => {
  const storage = memoryStorage();
  const store = new CaseStore(storage);
  expect(store.open()).toBeUndefined();
  store.addKeys(2);
  const result = store.open(seeded(1))!;
  const reloaded = new CaseStore(storage);
  expect(reloaded.keys).toBe(1);
  expect(reloaded.pulls).toMatchObject([{ item: result.item.id, wear: result.choice.wear }]);
  store.open(seeded(2));
  // the other tab sees the spent key
  expect(reloaded.open()).toBeUndefined();
  expect(reloaded.pulls).toHaveLength(2);
  store.addKeys(5000);
  expect(store.keys).toBe(MAX_KEYS);
});

test("damaged or blocked storage falls back safely", () => {
  expect(parseCases("{")).toEqual({ keys: 0, pulls: [] });
  expect(parseCases('{"keys":-3,"pulls":[null,{"item":"nope"}]}')).toEqual({ keys: 0, pulls: [] });
  const blocked = {
    getItem: (): string => {
      throw new Error("blocked");
    },
    setItem: () => {},
  };
  const store = new CaseStore(blocked);
  store.addKeys(1);
  expect(caseItem(store.open()!.item.id)).toBeDefined();
  expect(store.keys).toBe(0);
});
