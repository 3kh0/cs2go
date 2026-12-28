import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaultBindings } from "./key-bindings";

const game = { active: true, settings: { bindings: defaultBindings() } };
const createPage = () =>
  Object.assign(new EventTarget(), {
    fullscreenElement: null as object | null,
    pointerLockElement: null as object | null,
  });
let page: ReturnType<typeof createPage>;
const keyboard = { lock: vi.fn(() => Promise.resolve()), unlock: vi.fn() };
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

async function setup(platform: string) {
  vi.stubGlobal("navigator", { platform, keyboard });
  const exit = await import("./page-exit");
  exit.setupPageExit(game);
  return exit;
}
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  game.active = true;
  page = createPage();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", page);
  vi.stubGlobal("location", { reload: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

test("leaving warns only during a match and never for the game's own reload", async () => {
  const { reloadPage } = await setup("Win32");
  expect(leaves()).toBe(false);
  game.active = false;
  expect(leaves()).toBe(true);
  game.active = true;
  reloadPage();
  expect(location.reload).toHaveBeenCalledOnce();
  expect(leaves()).toBe(true);
});

test("bound keys are locked only while playing in fullscreen", async () => {
  await setup("Win32");
  page.pointerLockElement = {};
  page.dispatchEvent(new Event("pointerlockchange"));
  expect(keyboard.lock).not.toHaveBeenCalled();
  page.fullscreenElement = {};
  page.dispatchEvent(new Event("fullscreenchange"));
  expect(keyboard.lock).toHaveBeenCalledWith(expect.arrayContaining(["KeyW", "ControlLeft"]));
  keyboard.unlock.mockClear();
  page.pointerLockElement = null;
  page.dispatchEvent(new Event("pointerlockchange"));
  expect(keyboard.unlock).toHaveBeenCalledOnce();
});

test("Command shortcuts keep working on a Mac", async () => {
  await setup("MacIntel");
  page.fullscreenElement = page.pointerLockElement = {};
  page.dispatchEvent(new Event("fullscreenchange"));
  expect(keyboard.lock).not.toHaveBeenCalled();
});
