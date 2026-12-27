import { expect, test } from "vitest";
import {
  matchSteamSkin,
  steamChoice,
  translateSteamItem,
  type SteamCatalogs,
  type SteamItem,
} from "./steam-inventory";
import { weapons } from "./physics";
import type { Skin } from "./skins";

const skin: Skin = {
  id: "7_44",
  weapon: 0,
  paint: 44,
  name: "Case Hardened",
  rarity: "Classified",
  body: "legacy",
  image: "/skins/thumbs/7_44.webp",
};
const item: SteamItem = {
  assetId: "123",
  name: "StatTrak™ AK-47 | Case Hardened (Field-Tested)",
  weaponName: "AK-47",
  finish: "Case Hardened",
  wear: 0.231234565,
  seed: 661,
};
test("matches owned finishes to the right local weapon and preserves exact Steam properties", () => {
  expect(matchSteamSkin(item, [skin])).toEqual(skin);
  expect(steamChoice(item, skin)).toEqual({ id: "7_44", wear: 0.231234565, seed: 661 });
  expect(matchSteamSkin({ ...item, weaponName: "Five-SeveN" }, [skin])).toBeUndefined();
  expect(matchSteamSkin({ ...item, finish: "Nonexistent" }, [skin])).toBeUndefined();
});
test("does not invent missing floats or seeds", () => {
  for (const fields of [
    { wear: null },
    { seed: null },
    { wear: NaN },
    { seed: 1.5 },
    { wear: 2 },
    { seed: 1001 },
  ])
    expect(steamChoice({ ...item, ...fields }, skin)).toBeNull();
});

test("Steam items become the game's own cases, keys, finishes, gloves, agents and kits", () => {
  const doppler = (paint: number, phase: string): Skin => ({
    ...skin,
    id: `507_${paint}`,
    weapon: weapons.findIndex(({ name }) => name === "Karambit"),
    paint,
    name: `Doppler | ${phase}`,
  });
  const phases = [doppler(418, "Phase 1"), doppler(419, "Phase 2")];
  const agent = { team: "ct" as const, model: "/a.glb", image: "/a.webp" };
  const catalogs = {
    skins: [skin, ...phases],
    gloves: [
      {
        id: "5033_10052",
        item: 5033,
        paint: 10052,
        name: "Moto Gloves | Polygon",
        image: "/g.webp",
      },
    ],
    agents: [
      { ...agent, id: "first", name: "First | FBI" },
      { ...agent, id: "second", name: "Second | FBI" },
    ],
    kits: [{ id: "kit_01", name: "Artist, Song", image: "/k.webp", events: {} }],
  } as unknown as SteamCatalogs;
  const translate = (name: string, fields: Partial<SteamItem> = {}) =>
    translateSteamItem({ ...item, name, weaponName: "", finish: "", ...fields }, catalogs);
  expect(translate("Kilowatt Case")).toEqual({ kind: "container", type: "case", of: "kilowatt" });
  expect(translate("Kilowatt Case Key")).toMatchObject({ type: "key" });
  expect(translate("Dreams & Nightmares Case")).toMatchObject({ type: "case" });
  expect(translate("Paris 2023 Contenders Sticker Capsule")).toBeUndefined();
  const knife = { weaponName: "Karambit", finish: "Doppler" };
  expect(translate("Karambit | Doppler", { ...knife, catalogId: "507_419" })).toMatchObject({
    kind: "skin",
    choice: { id: "507_419", wear: item.wear, seed: item.seed },
  });
  // the phase is unknown without a certificate
  expect(translate("Karambit | Doppler", knife)).toBeUndefined();
  expect(translate("★ Karambit", { weaponName: "Karambit" })).toMatchObject({ choice: { id: "" } });
  expect(translate("AK-47", { weaponName: "AK-47" })).toEqual({ kind: "stock" });
  expect(translate("★ Moto Gloves | Polygon (Field-Tested)")).toMatchObject({
    cosmetic: { kind: "gloves", choice: { id: "5033_10052", wear: item.wear, seed: item.seed } },
  });
  expect(translate("Second | FBI")).toMatchObject({ cosmetic: { kind: "agent", id: "first" } });
  expect(translate("StatTrak™ Music Kit | Artist, Song")).toMatchObject({
    cosmetic: { kind: "music", id: "kit_01" },
  });
});
