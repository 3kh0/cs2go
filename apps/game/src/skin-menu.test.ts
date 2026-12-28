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
let made: any[];
async function tab(prepare = () => {}) {
  vi.resetModules();
  made = [];
  const { setupSkinMenu } = await import("./skin-menu");
  overlay = stub({ dataset: {}, classList: classList("hidden") });
  dom.document.createElement = () => {
    dom.document.createElement = () => {
      made.push(stub({ dataset: {} }));
      return made.at(-1);
    };
    return overlay;
  };
  prepare();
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("the first look at the inventory has what another tab added", async () => {
  await tab();
  dom.data.set(key, JSON.stringify([drop(1)]));
  dom.element("skins-button").onclick();
  await settle();
  expect(made.some(({ dataset }) => dataset.skin === skin.id)).toBe(true);
});

test("the inventory takes Steam items away without a catalog", async () => {
  const menu = await tab();
  await menu.setSteam([steam("1")]);
  const again = await tab();
  catalogReady = Promise.reject(new Error("offline"));
  await expect(again.setSteam([])).resolves.toBe(true);
  expect(saved()).toEqual([]);
});

test("leaving for the store or closing the inventory drops a pending inspection", async () => {
  const observers: (() => void)[] = [];
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(run: () => void) {
        observers.push(run);
      }
      observe() {}
    },
  );
  await tab();
  const { beginInspect } = await import("./pending-inspect");
  const cancel = vi.fn();
  for (const leave of [
    () => dom.element("store-button").onclick(),
    () => dom.element("inventory-gloves").onclick(),
    () => {
      overlay.classList.add("hidden");
      for (const run of observers) run();
    },
  ]) {
    cancel.mockClear();
    beginInspect(cancel);
    leave();
    expect(cancel).toHaveBeenCalledOnce();
  }
  await settle();
});

async function knives() {
  dom.data.set(
    key,
    JSON.stringify([
      { weapon: 6, id: "", wear: 0.1, seed: 1, at: 1 },
      { weapon: 6, id: "", wear: 0.2, seed: 2 },
    ]),
  );
  let click: (event: unknown) => void = () => {};
  const buttons = ["both", "ct", "t"].map((equipTeam) => stub({ dataset: { equipTeam } }));
  const menu = await tab(() => {
    overlay.querySelector = () =>
      stub({ addEventListener: (_: string, run: typeof click) => (click = run) });
    overlay.querySelectorAll = () => buttons;
  });
  const { equipKnife, equippedKnives } = await import("./equipped-knives");
  const { setSkin, skinChoice } = await import("./skins");
  for (const team of ["ct", "t"] as const) equipKnife(team, 6);
  await setSkin(6, { id: "", wear: 0.1, seed: 1 });
  const grid = dom.element("skin-grid");
  const tiles: any[] = [];
  grid.replaceChildren = () => (tiles.length = 0);
  grid.append = (tile: unknown) => tiles.push(tile);
  grid.querySelectorAll = () => tiles;
  dom.element("skins-button").onclick();
  await settle();
  const tile = (wear: number) => tiles.find(({ dataset }) => dataset.wear === String(wear));
  return {
    menu,
    tile,
    equippedKnives,
    choice: (team: "ct" | "t") => skinChoice(6, team).wear,
    choose: (wear: number) => tile(wear).onclick({ detail: 0 }),
    offered: () => buttons.filter(({ hidden }) => !hidden).map(({ dataset }) => dataset.equipTeam),
    equip: async (equipTeam: string) => {
      click({ target: { closest: () => ({ dataset: { equipTeam } }) } });
      await settle();
    },
  };
}

test("replacing a knife on one team leaves the other team's finish alone", async () => {
  const { tile, choice, choose, equip } = await knives();
  expect(tile(0.1).dataset.equipped).toBe("ct t");
  choose(0.2);
  await equip("t");
  expect([choice("ct"), choice("t")]).toEqual([0.1, 0.2]);
  expect(tile(0.1).dataset.equipped).toBe("ct");
  expect(tile(0.2).dataset.equipped).toBe("t");
  expect(dom.element("skin-status").textContent).toContain("equipped on T.");
  await equip("both");
  expect([choice("ct"), choice("t")]).toEqual([0.2, 0.2]);
  expect(tile(0.1).dataset.equipped).toBe("");
});

test("editing a knife for one team keeps the copy the other team wears", async () => {
  const { choice, choose, equip } = await knives();
  choose(0.2);
  await equip("both");
  dom.element("skin-wear").value = "0.5";
  dom.element("skin-wear").oninput();
  await equip("t");
  expect([choice("ct"), choice("t")]).toEqual([0.2, 0.5]);
  expect(saved().map(({ wear }: { wear: number }) => wear)).toEqual([0.1, 0.2, 0.5]);
});

test("signing out keeps the Steam knife of either team", async () => {
  const { menu, equippedKnives } = await knives();
  const { setSkin } = await import("./skins");
  const steamKnife = (wear: number) => ({ weapon: 6, id: "", wear, seed: 3, steam: String(wear) });
  await menu.setSteam([steamKnife(0.6), steamKnife(0.7), steamKnife(0.8)]);
  await setSkin(6, { id: "", wear: 0.6, seed: 3 }, true, ["ct"]);
  await setSkin(6, { id: "", wear: 0.7, seed: 3 }, true, ["t"]);
  expect(equippedKnives).toEqual({ ct: 6, t: 6 });
  await menu.setSteam([]);
  expect(saved().map(({ wear }: { wear: number }) => wear)).toEqual([0.1, 0.2, 0.6, 0.7]);
});

test("a finished equip leaves focus where the player has moved it", async () => {
  dom.data.set(key, JSON.stringify([drop(1)]));
  await tab();
  let click: (event: unknown) => void = () => {};
  overlay.querySelector = () =>
    stub({ addEventListener: (_: string, run: typeof click) => (click = run) });
  vi.resetModules();
  const { setupSkinMenu } = await import("./skin-menu");
  dom.document.createElement = () => {
    dom.document.createElement = () => {
      made.push(stub({ dataset: {} }));
      return made.at(-1);
    };
    return overlay;
  };
  setupSkinMenu(
    () => {},
    () => stub(),
  );
  dom.element("skins-button").onclick();
  await settle();
  const tile = made.filter(({ dataset }) => dataset.skin === "").at(-1);
  tile.focus = vi.fn();
  const context = dom.element("weapon-inspect-context");
  context.contains = () => false;
  const equip = async (activeElement: unknown) => {
    tile.focus.mockClear();
    tile.onclick({ detail: 0 });
    dom.document.activeElement = activeElement;
    click({ target: { closest: () => ({ dataset: { equipTeam: "both" } }) } });
    await settle();
    return tile.focus.mock.calls.length;
  };
  expect(await equip(dom.document.body)).toBe(1);
  expect(await equip(dom.element("skin-search"))).toBe(0);
  // a menu opened over another tile while the finish loaded
  tile.onclick({ detail: 0 });
  dom.document.activeElement = dom.document.body;
  tile.focus.mockClear();
  click({ target: { closest: () => ({ dataset: { equipTeam: "both" } }) } });
  context.hidden = false;
  await settle();
  expect(tile.focus).not.toHaveBeenCalled();
});

test("a default agent is placed among the stock weapons", async () => {
  dom.data.set(key, JSON.stringify([drop(1)]));
  let detail: any;
  dom.document.dispatchEvent = (event: CustomEvent) => {
    if (event.type === "cs2go-inventory-render") ({ detail } = event);
  };
  await tab();
  const tiles: any[] = [];
  const grid = dom.element("skin-grid");
  grid.replaceChildren = () => (tiles.length = 0);
  grid.append = (tile: unknown) => tiles.push(tile);
  grid.insertBefore = (tile: unknown, next: unknown) => tiles.splice(tiles.indexOf(next), 0, tile);
  const { weapons } = await import("./physics");
  const agent = stub({ dataset: { equipped: "t" } });
  for (const sort of ["newest", "name", "equipped", "quality"]) {
    dom.element("inventory-sort").value = sort;
    dom.element("skins-button").onclick();
    await settle();
    detail.placeAgent(agent, "Default T Agent");
    const at = tiles.indexOf(agent);
    const name = (tile: any) => weapons[Number(tile.dataset.itemWeapon)].name;
    const before = tiles[at - 1];
    const after = tiles[at + 1];
    expect(name(before).localeCompare("Default T Agent")).toBeLessThan(0);
    expect(name(after).localeCompare("Default T Agent")).toBeGreaterThan(0);
    if (sort !== "name") expect(tiles[0].dataset.skin === skin.id).toBe(sort !== "equipped");
  }
});

test("messages also reach the case page, which covers the toolbar", async () => {
  const menu = await tab();
  menu.setStatus("You already have 999 x Kilowatt Case.");
  expect(dom.element("case-status").textContent).toBe("You already have 999 x Kilowatt Case.");
});
