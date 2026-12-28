import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as T from "three";
import { classList, stub } from "./fixtures/stub-dom";
import { Game } from "./game";
import { defaultBindings } from "./key-bindings";
import { prepareTeamSelector } from "./team-select";

vi.mock("./end-match", () => ({ openEndMatch: () => ({ close() {}, updateVote() {} }) }));
vi.mock("./ui-audio", () => ({ setupUiAudio() {} }));
vi.mock("./soldier", async (original) => ({
  ...(await original<typeof import("./soldier")>()),
  createSoldier: () => ({ group: new T.Group() }),
  disposeSoldier: vi.fn(),
}));
vi.mock("./agent-roster", async (original) => ({
  ...(await original<typeof import("./agent-roster")>()),
  acquireAgentAppearance: () => Promise.resolve(undefined),
}));
vi.mock("./team-pose", () => ({
  prepareTeamAgent: () =>
    Promise.resolve({
      bounds: new T.Box3(new T.Vector3(), new T.Vector3(1, 1, 1)),
      update() {},
      release() {},
    }),
}));
vi.mock("./agent-stage", () => ({
  compileStage: () => Promise.resolve(),
  createStageRenderer: () => () => {},
  lightStageAgent() {},
}));
vi.mock("./team-preview-ground", () => ({
  teamPreviewGround: () => [{ point: new T.Vector3() }, { point: new T.Vector3() }],
}));

let elements: Map<string, any>;
let page: any;
const el = (id: string) => {
  if (!elements.has(id))
    elements.set(
      id,
      stub({ isConnected: false, classList: classList("hidden"), dataset: {}, style: {} }),
    );
  return elements.get(id);
};
const hidden = (id: string) => el(id).classList.contains("hidden");
const show = (...ids: string[]) => ids.forEach((id) => el(id).classList.remove("hidden"));

function setup(state: object = {}): any {
  const game = Object.create(Game.prototype);
  for (const key of ["soundscape", "notices", "utility", "groundInventory", "scene", "renderer"])
    game[key] = stub();
  for (const key of ["healthshotHealing", "healthshotAction", "matchVote"]) game[key] = stub();
  return Object.assign(game, {
    keys: new Set<string>(),
    settings: { bindings: defaultBindings() },
    position: new T.Vector3(),
    renderSize: new T.Vector2(1920, 1080),
    bots: [],
    active: true,
    team: "ct",
    mode: "deathmatch",
    dead: 0,
    roundPause: 0,
    invulnerable: 5,
    setScope: vi.fn(),
    scoreboard: vi.fn(),
    matchResult: vi.fn(),
    inventory: () => [],
    lock: vi.fn(),
    ...state,
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  elements = new Map();
  page = Object.assign(new EventTarget(), {
    getElementById: el,
    querySelector: () => stub({ classList: classList() }),
    querySelectorAll: () => [] as unknown[],
    createElement: () => el(`created-${elements.size}`),
    body: { classList: classList() },
    exitPointerLock: vi.fn(),
  });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the end of a match dismisses the popups that are on screen", () => {
  class Key extends Event {
    key: string;
    constructor(type: string, init: KeyboardEventInit) {
      super(type, init);
      this.key = init.key!;
    }
  }
  vi.stubGlobal("KeyboardEvent", Key);
  const keys: string[] = [];
  const popup = (id: string, displayed: boolean) =>
    Object.assign(new EventTarget(), {
      checkVisibility: () => displayed,
      dispatchEvent: (event: Key) => keys.push(`${id} ${event.key}`) > 0,
    });
  page.querySelectorAll = (selector: string) =>
    selector.includes(".popup-overlay") && selector.includes("#home-panel")
      ? [popup("settings-reload", true), popup("home-panel", false)]
      : [];
  const matchVote = { close: vi.fn() };
  const game = setup({ matchVote });
  show("pause", "loadout");
  game.finish();
  expect(keys).toEqual(["settings-reload Escape"]);
  expect(matchVote.close).toHaveBeenCalledOnce();
  expect([hidden("pause"), hidden("loadout")]).toEqual([true, true]);
});

test.each([
  ["match end", { active: false, endMatch: {} }, false, true],
  ["leaving", { active: false }, true, true],
  ["going back", {}, false, false],
])("team selection closed by %s restores the right menus", async (_, after, hud, pause) => {
  const game = setup({ network: undefined });
  show("hud", "pause");
  const selector = prepareTeamSelector(vi.fn(), 10, game);
  await selector.ready;
  selector.show();
  expect([hidden("hud"), hidden("pause")]).toEqual([true, true]);
  Object.assign(game, after);
  if (game.active) selector.close();
  else game.teamPreview(0);
  expect([hidden("hud"), hidden("pause")]).toEqual([hud, pause]);
});

test("the buy menu closes back into the match once buying stops being possible", () => {
  const game = setup();
  const open = () => {
    show("loadout");
    game.lock.mockClear();
    Object.assign(game, { dead: 0, invulnerable: 5 });
    game.updateBuyMenu();
  };
  const closed = () => [hidden("loadout"), game.lock.mock.calls.length, hidden("pause")];

  open();
  game.dead = 2.5;
  game.updateBuyMenu();
  expect(closed()).toEqual([true, 1, true]);

  open();
  game.invulnerable = 0;
  vi.advanceTimersByTime(100);
  game.updateBuyMenu();
  expect(closed()).toEqual([false, 0, true]);
  game.invulnerable = 5;
  vi.advanceTimersByTime(200);
  game.updateBuyMenu();
  game.invulnerable = 0;
  vi.advanceTimersByTime(200);
  game.updateBuyMenu();
  expect(closed()).toEqual([false, 0, true]);
  vi.advanceTimersByTime(100);
  game.updateBuyMenu();
  expect(closed()).toEqual([true, 1, true]);
});

test("refreshing a closed buy menu leaves the pause menu alone", () => {
  const game = setup({ dead: 2.5 });
  show("pause");
  game.updateBuyMenu();
  expect([hidden("pause"), game.lock.mock.calls.length]).toEqual([false, 0]);
});

test("practice keeps the buy menu open", () => {
  const game = setup({ mode: "practice", invulnerable: 0 });
  show("loadout");
  vi.advanceTimersByTime(60_000);
  game.updateBuyMenu();
  expect(hidden("loadout")).toBe(false);
});

test("Command shortcuts neither press nor hold game keys", () => {
  const game = setup({ locked: true, chat: { open: false } });
  game.events();
  const press = (type: string, code: string, metaKey = false) => {
    const key = code.startsWith("Meta") ? "Meta" : code;
    const event = Object.assign(new Event(type, { cancelable: true }), { code, key, metaKey });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const id of ["settings", "skin-menu", "news-menu"]) expect(hidden(id)).toBe(true);
  expect(press("keydown", "KeyW")).toBe(true);
  press("keydown", "ControlLeft");
  expect([...game.keys]).toEqual(["KeyW", "ControlLeft"]);
  press("keydown", "MetaLeft", true);
  expect(press("keydown", "KeyA", true)).toBe(false);
  expect(game.keys.has("KeyA")).toBe(false);
  show("scoreboard");
  press("keyup", "MetaLeft");
  expect([...game.keys]).toEqual([]);
  expect(hidden("scoreboard")).toBe(true);
  press("keydown", "KeyD");
  expect([...game.keys]).toEqual(["KeyD"]);
});
