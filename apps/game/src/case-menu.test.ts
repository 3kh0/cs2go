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
  skins = {
    inStore: vi.fn(() => true),
    receive: vi.fn(),
    setStatus: vi.fn(),
    refresh: vi.fn(),
    loadCatalog: async () => {},
    warm: async () => {},
    show: vi.fn(async () => {}),
    cancelShow: vi.fn(),
  };
  cosmetics = { cancelShow: vi.fn(), show: vi.fn(async () => {}) };
  music = { cancelShow: vi.fn() };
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
  for (const menu of [skins, cosmetics, music]) menu.cancelShow.mockClear();
  page.get("#case-unlock").onclick();
  for (const menu of [skins, cosmetics, music]) expect(menu.cancelShow).toHaveBeenCalledOnce();
  expect(stored("cs2go-cases-v1").pulls).toHaveLength(1);
});
