import { beforeEach, expect, test, vi } from "vitest";
import { classList, stub, stubDom } from "./fixtures/stub-dom";

const skin = { id: "7_1", weapon: 0, paint: 1, name: "One", rarity: "Covert", image: "" };
let catalogReady: Promise<unknown>;
vi.mock("./asset-url", () => ({
  assetUrl: (path: string) => path,
  assetFetch: async () => {
    await catalogReady;
    return Response.json([skin]);
  },
}));
vi.mock("./inspection-lighting", () => ({ prepareInspectionLighting: async () => {} }));

let dom: ReturnType<typeof stubDom>;
let overlay: any;
beforeEach(() => {
  dom = stubDom();
  catalogReady = Promise.resolve();
});
const key = "cs2go-local-inventory";
const saved = () => JSON.parse(dom.data.get(key)!);
async function tab() {
  vi.resetModules();
  const { setupSkinMenu } = await import("./skin-menu");
  overlay = stub({ dataset: {}, classList: classList("hidden") });
  dom.document.createElement = () => {
    dom.document.createElement = () => stub({ dataset: {} });
    return overlay;
  };
  return setupSkinMenu(
    () => {},
    () => stub(),
  );
}
const drop = (at: number) => ({ weapon: 0, id: skin.id, wear: 0.1, seed: 1, at });
const steam = (asset: string) => ({ weapon: 0, id: skin.id, wear: 0.2, seed: 2, steam: asset });

test("two tabs keep each other's items, and signing out in one is not undone", async () => {
  const first = await tab();
  const second = await tab();
  await first.setSteam([steam("1")]);
  second.receive([drop(1)]);
  first.receive([drop(2)]);
  expect(saved()).toEqual([steam("1"), drop(1), drop(2)]);
  await second.setSteam([]);
  first.receive([drop(3)]);
  expect(saved()).toEqual([drop(1), drop(2), drop(3)]);
  expect(second.owned()).toEqual(saved());
});

test("signing out keeps an unpainted Steam knife only while it is equipped", async () => {
  const menu = await tab();
  const knife = { weapon: 6, id: "", wear: 0.01, seed: 1, steam: "1" };
  await menu.setSteam([knife]);
  await menu.setSteam([]);
  expect(saved()).toEqual([]);
  const { equipKnife } = await import("./equipped-knives");
  equipKnife("t", 6);
  await menu.setSteam([{ ...knife }]);
  await menu.setSteam([]);
  expect(saved()).toEqual([{ weapon: 6, id: "", wear: 0.01, seed: 1 }]);
});

test("an inventory closed while it loads presents nothing", async () => {
  dom.data.set(key, JSON.stringify([drop(1)]));
  await tab();
  for (const closed of [true, false]) {
    let load = () => {};
    catalogReady = new Promise<void>((resolve) => (load = resolve));
    dom.events.length = 0;
    dom.element("skins-button").onclick();
    if (closed) overlay.classList.add("hidden");
    load();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(dom.events.includes("cs2go-inventory-open")).toBe(!closed);
  }
});
