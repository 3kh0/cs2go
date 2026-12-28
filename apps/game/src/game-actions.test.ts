import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as T from "three";
import { MatchStatsTracker } from "@cs2go/simulation/match-stats";
import { rulesFor } from "@cs2go/simulation/economy";
import { MapCollision } from "./map-collision";
import { Game } from "./game";

vi.mock("./soldier", async (original) => ({
  ...(await original<typeof import("./soldier")>()),
  createSoldier: (_index: number, team: string) => ({ group: new T.Group(), team }),
  disposeSoldier: vi.fn(),
}));

// accepts any property read or call, for collaborators a test does not observe
const inert = (): any => {
  const values: Record<PropertyKey, unknown> = {};
  return new Proxy(() => {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : (values[key] ??= inert())),
    set: (_, key, value) => ((values[key] = value), true),
    apply: () => inert(),
  });
};
const body = (x: number) => {
  const group = new T.Group();
  group.position.x = x;
  return group;
};
const bot = (team: "t" | "ct", x = 0) => ({
  name: `BOT ${team}${x}`,
  team,
  health: 100,
  money: 0,
  kills: 0,
  deaths: 0,
  tracking: false,
  memory: new T.Vector3(),
  rig: { group: new T.Group() },
  group: body(x),
});
function setup(state: object): any {
  const game = Object.create(Game.prototype);
  for (const key of ["soundscape", "notices", "utility", "groundInventory", "scene", "bombMesh"])
    game[key] = inert();
  return Object.assign(game, {
    keys: new Set<string>(),
    position: new T.Vector3(),
    velocity: { x: 0, z: 0 },
    active: true,
    mode: "competitive",
    dead: 0,
    round: 1,
    roundPause: 0,
    freezeTime: 0,
    time: 60,
    yaw: 0,
    world: {},
    bots: [],
    matchStats: new MatchStatsTracker(),
    updateUI: vi.fn(),
    setScope: vi.fn(),
    updateBombSelection: vi.fn(),
    restoreMapBomb: vi.fn(),
    ...state,
  });
}
beforeEach(() => vi.stubGlobal("document", inert()));
afterEach(() => vi.unstubAllGlobals());

test("a defuse in progress is not taken over by another counter-terrorist", () => {
  const game = setup({
    team: "ct",
    bots: [bot("t", 50), bot("ct", 50), bot("ct", 1)],
    bomb: { position: new T.Vector3(), planted: true, timer: 30, progress: 0, defuser: null },
  });
  game.updateRound(1);
  game.bots[1].group.position.x = 0.5;
  game.keys.add("KeyE");
  game.updateRound(1);
  expect([game.bomb.defuser, game.bomb.progress]).toEqual([2, 2]);
  game.bots[2].health = 0;
  game.updateRound(0.5);
  expect([game.bomb.defuser, game.bomb.progress]).toEqual(["player", 0.5]);
});

test("a thrown bomb leaves the player's hands but stays recoverable", () => {
  const floor = new T.Mesh(new T.PlaneGeometry(40, 40).rotateX(-Math.PI / 2));
  const wall = new T.Mesh(new T.BoxGeometry(10, 4, 0.2));
  wall.position.set(0, 2, -0.6);
  for (const mesh of [floor, wall]) mesh.updateMatrixWorld(true);
  const game = setup({
    team: "t",
    bots: [bot("t", 15), bot("ct", 18)],
    world: { collision: new MapCollision([floor, wall]) },
    bomb: { position: new T.Vector3(), planted: false, carrier: "player", plantProgress: 0 },
  });
  game.dropBomb("player", true);
  game.updateRound(1);
  expect(game.bomb.carrier).toBe(-1);
  game.updateRound(0.6);
  expect(game.bomb.carrier).toBe("player");
  game.dropBomb("player", true);
  game.bots[0].group.position.x = 1;
  game.updateRound(1 / 128);
  expect(game.bomb.carrier).toBe(0);
});

test("changing sides keeps each bot and its match stats", () => {
  const bots = [bot("t"), bot("t", 1), bot("ct", 2)];
  const game = setup({
    team: "ct",
    bots,
    teamScores: { t: 4, ct: 8 },
    spawnBot: vi.fn(),
    resetBotStrategies: vi.fn(),
  });
  const stats = game.matchStats.of(bots[0]);
  stats.damage = 900;
  bots[0].kills = 9;
  const kept = [...bots];
  game.switchTeam("t");
  expect(game.bots.map((b: unknown, i: number) => b === kept[i])).toEqual([true, true, true]);
  expect(bots[0]).toMatchObject({ name: "BOT t0", team: "ct", kills: 9, health: 0 });
  expect(bots[0].group).toBe(bots[0].rig.group);
  expect(game.matchStats.of(game.bots[0])).toBe(stats);

  for (const key of ["impacts", "grenades", "doorAudio", "mapHazards", "bombReset", "radar"])
    game[key] = inert();
  Object.assign(game, {
    round: 13,
    tracers: [],
    roundHighlights: new Map(),
    world: { breakables: inert() },
    syncMapDoors: vi.fn(),
    syncMapBreakables: vi.fn(),
    spawnPlayer: vi.fn(),
    rememberMapBomb: vi.fn(),
  });
  game.groundInventory.loadouts = { t: [], ct: [] };
  game.startRound();
  expect(game.bots.map((b: unknown, i: number) => b === kept[i])).toEqual([true, true, true]);
  expect([game.team, ...bots.map((b) => b.team)]).toEqual(["ct", "t", "ct", "t"]);
  expect(bots[0]).toMatchObject({ kills: 9, money: rulesFor("competitive").startMoney });
  expect(game.matchStats.of(game.bots[0])).toBe(stats);
});

test("reselecting the held gun does nothing unless something else is in hand", () => {
  const game = setup({
    selected: 0,
    primary: 0,
    secondary: 7,
    bombSelected: false,
    utility: { selected: null, throwingKind: null },
    healthshotAction: { selected: false },
    inventory: () => [0, 7],
    equip: vi.fn(),
  });
  game.selectWeapon(0);
  expect(game.buy(0)).toBe(true);
  expect(game.equip).not.toHaveBeenCalled();
  game.selectWeapon(7);
  game.bombSelected = true;
  game.selectWeapon(0);
  game.bombSelected = false;
  game.utility.selected = "smoke";
  game.buy(0);
  game.utility.selected = null;
  game.healthshotAction.selected = true;
  game.selectWeapon(0);
  expect(game.equip.mock.calls).toEqual([[7], [0], [0], [0]]);
});

test("use belongs to the bomb only while it can be planted or defused", () => {
  const site = { site: 0, hulls: [{ min: [-2, -1, -2], max: [2, 3, 2] }] };
  const game = setup({ team: "ct", eye: 1.6 });
  expect(game.objectiveUse).toBe(false);
  game.bomb = { position: new T.Vector3(1, 0, 0), planted: true, defuser: null };
  expect(game.objectiveUse).toBe(true);
  game.bomb.defuser = 3;
  expect(game.objectiveUse).toBe(false);
  game.bomb.defuser = "player";
  expect(game.objectiveUse).toBe(true);
  game.position.x = 5;
  expect(game.objectiveUse).toBe(false);
  Object.assign(game, { team: "t", dust: { triggers: { zones: [], sites: [site] } } });
  game.bomb = { position: new T.Vector3(), planted: false, carrier: "player" };
  expect(game.objectiveUse).toBe(false);
  game.position.x = 1;
  expect(game.objectiveUse).toBe(true);
  game.bomb.carrier = -1;
  expect(game.objectiveUse).toBe(false);
});

test("taking over a bot inherits its tagging and stamina", () => {
  const target = Object.assign(bot("ct"), {
    velocity: new T.Vector2(),
    vertical: 0,
    stamina: 12,
    flinchStack: 0.5,
    velocityModifier: 0.24,
    shot: 0,
  });
  Object.assign(target.rig, { weaponIndex: 2, weaponInstance: {}, crouch: 0 });
  const game = setup({
    team: "ct",
    dead: 1,
    locked: true,
    spectated: target,
    bots: [target],
    stamina: 0,
    flinchStack: 1,
    velocityModifier: 1,
    isBlocked: () => false,
    equip: vi.fn(),
    deathDamage: inert(),
    weaponAudio: inert(),
    weaponCooldowns: [],
    reloadLockouts: [],
  });
  game.takeOverBot();
  expect(game.dead).toBe(0);
  expect([game.stamina, game.flinchStack, game.velocityModifier]).toEqual([12, 0.5, 0.24]);
});
