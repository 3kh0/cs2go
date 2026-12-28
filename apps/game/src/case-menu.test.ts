import { beforeEach, expect, test, vi } from "vitest";
import { classList, stub, stubDom } from "./fixtures/stub-dom";

vi.mock("./audio-bank", () => ({ loadAudioFile: async () => ({}) }));
vi.mock("./case-preview", () => ({
  CasePreview: class {
    show = async () => true;
    hide() {}
    open() {}
    render() {}
  },
}));

const page = new Map<string, any>();
const kilowatt = "Kilowatt Case";
let dom: ReturnType<typeof stubDom>;
let skins: any, cosmetics: any, music: any;
let tiles: any[];
beforeEach(async () => {
  vi.resetModules();
  page.clear();
  tiles = [];
  dom = stubDom();
  const query = (selector: string) => {
    if (!page.has(selector))
      page.set(selector, stub({ value: "1", dataset: {}, classList: classList() }));
    return page.get(selector);
  };
  dom.document.createElement = () => {
    const node = stub({ dataset: {}, querySelector: query, querySelectorAll: () => [] });
    tiles.push(node);
    return node;
  };
  dom.element("skin-menu").classList = classList();
  dom.element("skin-grid").querySelector = query;
  skins = {
    inStore: vi.fn(() => true),
    receive: vi.fn(),
    setStatus: vi.fn(),
    refresh: vi.fn(),
    loadCatalog: async () => {},
    warm: async () => {},
    show: vi.fn(async () => {}),
  };
  cosmetics = { show: vi.fn(async () => {}) };
  music = {};
});
async function openCase(store: boolean) {
  let render: (event: unknown) => void = () => {};
  dom.document.addEventListener = (type: string, listener: typeof render) => {
    if (type === "cs2go-inventory-render") render = listener;
  };
  const { setupCaseMenu } = await import("./case-menu");
  setupCaseMenu(stub({ casePreview: undefined }), skins, cosmetics, music, () => {});
  skins.inStore.mockReturnValue(store);
  let run = () => {};
  const itemMenu = await import("./item-menu");
  vi.spyOn(itemMenu, "setItemMenu").mockImplementation((_page, card, actions) => {
    if (card.dataset.name === kilowatt) run = actions[0][1];
  });
  dom.document.querySelector = () => ({ value: "" });
  render({ detail: { store, filter: "containers" } });
  run();
  await vi.waitFor(() => expect(page.get("#case-unlock").disabled).toBe(false));
}
const stored = (key: string) => JSON.parse(dom.data.get(key) ?? "[]");

test("a full stack of cases reports and presents only what was added", async () => {
  dom.data.set("cs2go-cases-v1", JSON.stringify({ cases: { kilowatt: 996 } }));
  await openCase(true);
  page.get("#case-key-amount").value = "20";
  page.get("#case-get").onclick();
  expect(skins.setStatus).toHaveBeenLastCalledWith(expect.stringMatching(/^3 x .* added/), true);
  expect(stored("cs2go-new-items-v1")).toHaveLength(3);
  delete page.get("#case-get").dataset.added;
  page.get("#case-get").onclick();
  expect(skins.setStatus).toHaveBeenLastCalledWith("You already have 999 x Kilowatt Case.");
  expect(stored("cs2go-new-items-v1")).toHaveLength(3);
});

test("unlocking a case drops an inspection that is still loading", async () => {
  dom.data.set("cs2go-cases-v1", JSON.stringify({ cases: { kilowatt: 1 }, keys: { kilowatt: 1 } }));
  await openCase(false);
  const { beginInspect } = await import("./pending-inspect");
  const cancel = vi.fn();
  beginInspect(cancel);
  page.get("#case-unlock").onclick();
  expect(cancel).toHaveBeenCalledOnce();
  expect(stored("cs2go-cases-v1").pulls).toHaveLength(1);
});

test("closing a case drops a pending inspection and its message", async () => {
  await openCase(true);
  const { beginInspect } = await import("./pending-inspect");
  const cancel = vi.fn();
  beginInspect(cancel);
  page.get("#close-case").onclick();
  expect(cancel).toHaveBeenCalledOnce();
  expect(skins.setStatus).toHaveBeenLastCalledWith("");
});

test("a reveal shows its own drop when another tab opens a case meanwhile", async () => {
  dom.data.set("cs2go-cases-v1", JSON.stringify({ cases: { kilowatt: 2 }, keys: { kilowatt: 2 } }));
  await openCase(false);
  const { CaseStore, weaponCases } = await import("./cases");
  const random = vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => array);
  page.get("#case-unlock").onclick();
  random.mockRestore();
  const { at } = stored("cs2go-cases-v1").pulls[0];
  new CaseStore(localStorage).open(weaponCases.find(({ id }) => id === "kilowatt")!);
  expect(stored("cs2go-cases-v1").pulls[0].at).not.toBe(at);
  await vi.waitFor(() => expect(skins.show).toHaveBeenCalled(), 3000);
  expect(skins.show.mock.calls[0][0].at).toBe(at);
});

test("equipping gloves updates their tile without redrawing the inventory", async () => {
  const glove = { kind: "gloves", id: "5030_1", wear: 0.1, seed: 1, at: 1 };
  dom.data.set("cs2go-cosmetics-v1", JSON.stringify([glove]));
  vi.doMock("./owned-cosmetics", async (original) => ({
    ...(await original<typeof import("./owned-cosmetics")>()),
    loadCosmeticInfo: async () =>
      new Map([
        [
          "gloves:5030_1",
          { id: "5030_1", name: "Gloves", detail: "One", image: "", color: "", teams: ["ct", "t"] },
        ],
      ]),
  }));
  let finish = () => {};
  const { gloveChoices } = await import("./gloves");
  vi.doMock("./gloves", () => ({
    gloveChoices,
    setGloves: async (team: "ct" | "t", choice: typeof glove) => {
      await new Promise<void>((resolve) => (finish = resolve));
      gloveChoices[team] = choice;
    },
  }));
  let render: (event: unknown) => void = () => {};
  dom.document.addEventListener = (type: string, listener: typeof render) => {
    if (type === "cs2go-inventory-render") render = listener;
  };
  const { setupCaseMenu } = await import("./case-menu");
  setupCaseMenu(stub(), skins, cosmetics, music, () => {});
  skins.inStore.mockReturnValue(false);
  const menus = new Map<any, [string, () => void][]>();
  const itemMenu = await import("./item-menu");
  vi.spyOn(itemMenu, "setItemMenu").mockImplementation((_page, card, actions) => {
    menus.set(card, actions);
  });
  dom.document.querySelector = () => ({ value: "" });
  render({ detail: { store: false, filter: "gloves" } });
  await vi.waitFor(() => expect(menus.size).toBe(1));
  const [card] = [...menus.keys()];
  const focus = vi.fn();
  page.set(`[data-case-tile="${card.dataset.caseTile}"]`, stub({ focus }));
  menus
    .get(card)!
    .find(([name]) => name === "Replace on CT")![1]();
  expect(focus).toHaveBeenCalledOnce();
  await vi.waitFor(() => {
    finish();
    expect(card.dataset.equipped).toBe("ct");
  });
  expect(menus.get(card)!.map(([name]) => name)).toEqual(["Inspect", "Replace on T"]);
  expect(focus).toHaveBeenCalledOnce();
  expect(skins.refresh).not.toHaveBeenCalled();
  expect(skins.setStatus).toHaveBeenLastCalledWith("Gloves | One equipped on CT.", true);

  menus.get(card)![0][1]();
  expect(skins.setStatus).toHaveBeenLastCalledWith("Preparing inspection...");
  cosmetics.show.mock.calls[0][0].closed(true);
  expect(skins.setStatus).toHaveBeenLastCalledWith(
    "Gloves | One could not load. Please try again.",
  );
  vi.doUnmock("./owned-cosmetics");
  vi.doUnmock("./gloves");
});

test("everything lists the default agents, and an owned one that is now the default", async () => {
  dom.data.set("cs2go-agents", JSON.stringify({ t: "agent-5036-t" }));
  dom.data.set(
    "cs2go-cosmetics-v1",
    JSON.stringify([{ kind: "agents", id: "agent-5036-t", wear: 0, seed: 0, at: 1 }]),
  );
  const agent = (id: string, team: string, model: string, name = "") => ({ id, team, model, name });
  vi.doMock("./asset-url", () => ({
    assetUrl: (path: string) => path,
    assetFetch: async (path: string) =>
      Response.json(
        path.includes("music")
          ? { defaultKitId: "kit", kits: [{ id: "kit", name: "Kit", image: "", events: {} }] }
          : path.includes("roster")
            ? [
                agent("agent-5036-t", "t", "/models/agents/roster/tm-phoenix.glb", "Phoenix"),
                agent(
                  "agent-5105-t",
                  "t",
                  "/models/agents/roster/leet.glb",
                  "Ground Rebel | Elite",
                ),
              ]
            : [{ id: "5028_0", item: 5028, paint: 0, name: "Default", model: "", image: "" }],
      ),
  }));
  let render: (event: unknown) => void = () => {};
  dom.document.addEventListener = (type: string, listener: typeof render) => {
    if (type === "cs2go-inventory-render") render = listener;
  };
  const { setupCaseMenu } = await import("./case-menu");
  setupCaseMenu(stub(), skins, cosmetics, music, () => {});
  const menus = new Map<string, [any, string[]]>();
  const itemMenu = await import("./item-menu");
  vi.spyOn(itemMenu, "setItemMenu").mockImplementation((_page, card, actions) => {
    menus.set(card.dataset.caseTile!, [card, actions.map(([name]) => name)]);
  });
  const placeAgent = vi.fn();
  let query = "";
  dom.document.querySelector = () => ({ value: query });
  render({ detail: { store: false, filter: "all", placeAgent } });
  await vi.waitFor(() => expect(placeAgent).toHaveBeenCalledTimes(2));
  expect(placeAgent.mock.calls.map(([card, name]) => [card.dataset.caseTile, name])).toEqual([
    ["default-agents:default-ct", "Default CT Agent"],
    ["default-agents:default-t", "Default T Agent"],
  ]);
  expect([...menus.keys()].sort()).toEqual([
    "default-agents:default-ct",
    "default-agents:default-t",
    "own-1",
  ]);
  expect(menus.get("default-agents:default-ct")![0].dataset.equipped).toBe("ct");
  expect(menus.get("default-agents:default-t")![1]).toEqual(["Inspect"]);
  // the same agent, so both are worn
  expect(menus.get("own-1")![0].dataset.equipped).toBe("t");

  placeAgent.mockClear();
  query = "default ct";
  render({ detail: { store: false, filter: "all", placeAgent } });
  expect(placeAgent).toHaveBeenCalledOnce();

  const { loadCosmetics } = await import("./cosmetic-menu");
  const sold = (await loadCosmetics("agents")).filter(({ isDefault }) => !isDefault);
  expect(sold.map(({ id, type }) => [id, type])).toEqual([["agent-5105-t", "Ground Rebel"]]);
  vi.doUnmock("./asset-url");
});
