import { beforeEach, expect, test, vi } from "vitest";
import type { Cosmetic } from "./owned-cosmetics";

const data = new Map<string, string>();
const load = async () => {
  vi.resetModules();
  return import("./owned-cosmetics");
};
const gloves = (seed: number): Cosmetic => ({ kind: "gloves", id: "5033_10052", wear: 0.2, seed });
const kit: Cosmetic = { kind: "music", id: "kit_01", wear: 0, seed: 0 };
beforeEach(() => {
  data.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  });
});

test("items from the store are kept, each on its own", async () => {
  const store = await load();
  store.addCosmetic(gloves(1));
  store.addCosmetic(gloves(1));
  store.addCosmetic(kit);
  expect(new Set(store.ownedCosmetics().map(({ at }) => at)).size).toBe(3);
  const reloaded = await load();
  expect(reloaded.ownedCosmetics()).toEqual(store.ownedCosmetics());
  expect(reloaded.ownsCosmetic("music", "kit_01")).toBe(true);
  expect(reloaded.ownsCosmetic("agents", "kit_01")).toBe(false);
  expect(store.parseCosmetics("{")).toEqual([]);
  expect(store.parseCosmetics('[null,{"kind":"hat","id":"x"},{"kind":"music","id":""}]')).toEqual(
    [],
  );
});

test("what was worn before the store is adopted once", async () => {
  data.set("cs2go-gloves", JSON.stringify({ ct: gloves(1), t: gloves(2) }));
  data.set("cs2go-music-kit", "kit_01");
  const store = await load();
  // the second pair came from a case
  store.adoptWorn([gloves(2)]);
  expect(store.ownedCosmetics()).toHaveLength(2);
  expect(store.ownedCosmetics()).toEqual(
    expect.arrayContaining([expect.objectContaining(gloves(1)), expect.objectContaining(kit)]),
  );
  const reloaded = await load();
  reloaded.adoptWorn([]);
  expect(reloaded.ownedCosmetics()).toHaveLength(2);
});

test("Steam items leave with the sign-out unless they are worn, and are not doubled later", async () => {
  data.set("cs2go-gloves", JSON.stringify({ ct: gloves(1) }));
  data.set("cs2go-cosmetics-v1", "[]");
  const store = await load();
  const steam = [
    { ...gloves(1), asset: "1" },
    { ...kit, asset: "2" },
  ];
  store.setSteamCosmetics(steam);
  expect(store.ownedCosmetics()).toEqual([]);
  store.setSteamCosmetics([]);
  expect(store.ownedCosmetics()).toMatchObject([gloves(1)]);
  store.setSteamCosmetics(steam);
  expect(store.ownedCosmetics()).toEqual([]);
});

test("two tabs keep each other's items, and one removed in either stays away", async () => {
  data.set("cs2go-cosmetics-v1", "[]");
  const first = await load();
  const second = await load();
  first.addCosmetic(gloves(1));
  second.addCosmetic(kit);
  first.addCosmetic(gloves(2));
  expect(second.ownedCosmetics()).toMatchObject([gloves(2), kit, gloves(1)]);
  data.set("cs2go-gloves", JSON.stringify({ ct: gloves(3) }));
  second.setSteamCosmetics([{ ...gloves(3), asset: "1" }]);
  second.setSteamCosmetics([]);
  expect(first.ownedCosmetics()).toMatchObject([gloves(3), gloves(2), kit, gloves(1)]);
  first.setSteamCosmetics([{ ...gloves(3), asset: "1" }]);
  second.addCosmetic(gloves(4));
  expect((await load()).ownedCosmetics()).toMatchObject([gloves(4), gloves(2), kit, gloves(1)]);
});
