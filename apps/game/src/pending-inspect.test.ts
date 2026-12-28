import { beforeEach, expect, test, vi } from "vitest";
import { classList, stub, stubDom } from "./fixtures/stub-dom";

const glove = { id: "5030_1", item: 5030, paint: 1, name: "Gloves | One", model: "", image: "" };
const kit = { id: "kit", name: "Kit", image: "", events: {} };
let load: () => Promise<void>;
vi.mock("./asset-url", () => ({
  assetUrl: (path: string) => path,
  assetFetch: async (path: string) =>
    Response.json(path.includes("music") ? { defaultKitId: "", kits: [kit] } : [glove]),
}));
vi.mock("./cosmetic-preview", () => ({
  CosmeticPreview: class {
    show = () => load();
    hide() {}
  },
}));
vi.mock("./music-kit-preview", () => ({
  MusicKitPreview: class {
    prepare = () => load();
    show = async () => {};
    hide() {}
  },
}));

let finish: (() => void) | undefined;
let overlay: any;
const loading = async () => {
  const run = await vi.waitFor(() => finish ?? Promise.reject(new Error("not loading")), 5000);
  finish = undefined;
  return run;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
beforeEach(() => {
  vi.resetModules();
  const dom = stubDom();
  overlay = dom.element("skin-menu");
  overlay.classList = classList();
  const parts = new Map([["#music-kit-inspect", stub({ hidden: true })]]);
  dom.document.createElement = () =>
    stub({
      dataset: {},
      classList: classList("hidden"),
      querySelector: (selector: string) => {
        if (!parts.has(selector)) parts.set(selector, stub({ dataset: {}, value: "" }));
        return parts.get(selector);
      },
    });
  finish = undefined;
  load = () => new Promise<void>((resolve) => (finish = resolve));
});
async function menus() {
  const { setupCosmeticMenu } = await import("./cosmetic-menu");
  const { setupMusicKitMenu } = await import("./music-kit-menu");
  const cosmetics = setupCosmeticMenu(stub());
  const music = setupMusicKitMenu(stub(), () => {});
  const closed = vi.fn();
  const view = { choice: { id: glove.id, wear: 0.1, seed: 1 }, owned: true, reveal: false };
  return {
    closed,
    gloves: () => void cosmetics.show({ ...view, category: "gloves", ready: vi.fn(), closed }),
    kit: () => void music.inspect(kit.id, closed),
  };
}
const shown = () => [overlay.dataset.inspect, overlay.dataset.musicInspect];

test.each(["gloves", "kit"] as const)("a dropped inspection never opens: %s", async (kind) => {
  const menu = await menus();
  const { cancelInspect } = await import("./pending-inspect");
  menu[kind]();
  const dropped = await loading();
  expect(cancelInspect()).toBe(true);
  dropped();
  await settle();
  expect(shown()).toEqual([undefined, undefined]);
  menu[kind]();
  (await loading())();
  await settle();
  expect(shown()).toEqual(kind === "gloves" ? ["true", undefined] : [undefined, "true"]);
  expect(cancelInspect()).toBe(false);
});

test("a newer inspection of another kind replaces one that is loading", async () => {
  const menu = await menus();
  menu.gloves();
  const first = await loading();
  menu.kit();
  const second = await loading();
  first();
  second();
  await settle();
  expect(shown()).toEqual([undefined, "true"]);
});

test.each(["gloves", "kit"] as const)("an inspection reports that it failed: %s", async (kind) => {
  const menu = await menus();
  load = () => Promise.reject(new Error("offline"));
  menu[kind]();
  await vi.waitFor(() => expect(menu.closed).toHaveBeenCalledExactlyOnceWith(true), 5000);
  expect(shown()).toEqual([undefined, undefined]);
});
