import { afterEach, expect, test, vi } from "vitest";
afterEach(() => vi.restoreAllMocks());
import * as T from "three";
import { MapCollision } from "./map-collision";
import { neutralInput, type Input } from "@cs2go/protocol";
import {
  configurePlayer,
  createPlayer,
  createMatch,
  joinMatch,
  leaveMatch,
  endRound,
  STEP,
  stepMatch,
  switchTeam,
  newAppearance,
  startRound,
} from "./match";
import { movePlayer } from "./movement";
import { weapons, ZEUS, ZEUS_RECHARGE } from "./physics";
import { damagePlayer } from "./combat";
import { rulesFor } from "./economy";
import { testMap } from "./test-map";
import { dust2BombSites, dust2BuyZones } from "./buy-zones";
function fixture(mode: "casual" | "competitive" | "deathmatch" = "casual") {
  const match = createMatch(mode, testMap());
  const ct = createPlayer("ct", "CT", "ct"),
    t = createPlayer("t", "T", "t");
  joinMatch(match, ct);
  joinMatch(match, t);
  stepMatch(match, new Map());
  return { match, ct, t };
}
function live(match: ReturnType<typeof createMatch>) {
  for (const player of match.players.values()) player.cooldown = 0;
  match.state.phase = "live";
  match.state.remaining = 100;
}
function advance(
  match: ReturnType<typeof createMatch>,
  seconds: number,
  inputs = new Map<string, Input>(),
) {
  for (let step = 0; step < Math.ceil(seconds / STEP); step++) stepMatch(match, inputs);
}
test("both teams are required; freeze time gates movement and fire; shared prediction agrees", () => {
  const { match, ct } = fixture();
  expect(match.state.phase).toBe("freeze");
  const z = ct.z;
  advance(match, 1, new Map([[ct.id, { ...neutralInput(), forward: 1, fire: true }]]));
  expect(ct.z).toBe(z);
  expect(ct.ammo).toBe(12);
  live(match);
  const predicted = structuredClone(ct),
    input = { ...neutralInput(), forward: 1 };
  for (let i = 0; i < 64; i++) {
    movePlayer(predicted, input, STEP, match.map);
    stepMatch(match, new Map([[ct.id, input]]));
  }
  expect(ct.z).toBe(predicted.z);
});
test("deaths wait for round reset; post-round combat remains live and scores pay once", () => {
  const { match, ct, t } = fixture();
  live(match);
  t.health = 0;
  t.deaths++;
  stepMatch(match, new Map());
  expect(match.state.phase).toBe("post");
  expect(match.state.scores.ct).toBe(1);
  const z = ct.z,
    money = ct.money;
  advance(match, 1, new Map([[ct.id, { ...neutralInput(), forward: 1, fire: true }]]));
  expect(ct.z).toBeLessThan(z);
  expect(ct.ammo).toBeLessThan(12);
  expect(t.health).toBe(0);
  expect(ct.money).toBe(money);
  advance(match, 10);
  expect(match.state.round).toBe(2);
  expect(t.health).toBe(100);
  expect(match.state.scores.ct).toBe(1);
});
test("timeout penalizes surviving terrorists and halftime swaps teams, scores and economy", () => {
  const { match, ct, t } = fixture("competitive");
  live(match);
  match.state.remaining = STEP / 2;
  const money = t.money;
  stepMatch(match, new Map());
  expect(match.state.result?.reason).toBe("Time expired");
  expect(t.money).toBe(money);
  match.state.round = 12;
  live(match);
  endRound(match, "t", "elimination");
  const z = ct.z;
  advance(match, 1, new Map([[ct.id, { ...neutralInput(), forward: 1, fire: true }]]));
  expect(match.state.phase).toBe("halftime");
  expect(ct.z).toBe(z);
  match.state.pause = STEP / 2;
  stepMatch(match, new Map());
  expect(match.state.round).toBe(13);
  expect(ct.team).toBe("t");
  expect(t.team).toBe("ct");
  expect(ct.money).toBe(rulesFor("competitive").startMoney);
});
test("planting and defusing require held use; cancellation resets progress; objective MVP is correct", () => {
  const { match, ct, t } = fixture();
  live(match);
  const box = dust2BombSites.sites[0].hulls[0];
  const position = { x: (box.min[0] + box.max[0]) / 2, y: 0, z: (box.min[2] + box.max[2]) / 2 };
  // Rule fixture floor sits at the native site's elevation.
  position.y = box.min[1];
  Object.assign(t, position);
  match.state.bomb.carrier = t.id;
  const use = new Map([[t.id, { ...neutralInput(), use: true }]]);
  // Keep a fixed location: this test isolates trigger/action rules from terrain tests.
  match.map.collision.floor = () => position.y;
  match.map.collision.support = () => position.y;
  match.map.collision.followGround = () => true;
  advance(match, 1, use);
  expect(match.state.bomb.plantProgress).toBeGreaterThan(0.9);
  expect(t.eye).toBeLessThan(1.2);
  stepMatch(match, new Map());
  expect(match.state.bomb.plantProgress).toBe(0);
  advance(match, 0.4);
  expect(t.eye).toBeGreaterThan(1.6);
  advance(match, 3.3, use);
  expect(match.state.bomb.planted).toBe(true);
  t.health = 0;
  Object.assign(ct, position);
  ct.kit = true;
  const defuse = new Map([[ct.id, { ...neutralInput(), use: true }]]);
  advance(match, 2, defuse);
  expect(match.state.phase).toBe("live");
  expect(match.state.bomb.progress).toBeGreaterThan(1.9);
  stepMatch(match, new Map());
  expect(match.state.bomb.progress).toBe(0);
  advance(match, 5.1, defuse);
  expect(match.state.result?.reason).toBe("Bomb defused");
  expect(match.state.result?.mvp?.name).toBe("CT");
});
test("planted bomb keeps the round alive after T elimination; explosion and match completion settle once", () => {
  const { match, t } = fixture();
  live(match);
  Object.assign(match.state.bomb, { planted: true, timer: STEP / 2, planter: t.id });
  t.health = 0;
  stepMatch(match, new Map());
  expect(match.state.result?.reason).toBe("Bomb detonated");
  expect(match.state.scores.t).toBe(1);
  match.state.scores.t = 7;
  live(match);
  endRound(match, "t", "bomb");
  expect(match.state.phase).toBe("finished");
  advance(match, 20);
  expect(match.state.scores.t).toBe(8);
});

test("holstering preserves shot/reload lockouts and empty teams cannot farm round wins", () => {
  const { match, ct, t } = fixture();
  live(match);
  ct.primary = 3;
  ct.weapon = 3;
  ct.ammo = 5;
  ct.reserve = 15;
  ct.magazines[3] = { ammo: 5, reserve: 15 };
  stepMatch(match, new Map([[ct.id, { ...neutralInput(), fire: true }]]));
  const original = ct.cooldown;
  stepMatch(match, new Map([[ct.id, { ...neutralInput(), select: ct.secondary }]]));
  advance(match, 0.1);
  stepMatch(match, new Map([[ct.id, { ...neutralInput(), select: 3 }]]));
  expect(ct.cooldown).toBeGreaterThanOrEqual(original - 0.15);
  const ammo = ct.ammo;
  stepMatch(match, new Map([[ct.id, { ...neutralInput(), fire: true }]]));
  expect(ct.ammo).toBe(ammo);
  t.health = 0;
  stepMatch(match, new Map());
  const score = match.state.scores.ct;
  match.players.delete(t.id);
  advance(match, 30);
  expect(match.state.phase).toBe("waiting");
  expect(match.state.scores.ct).toBe(score);
});

test("waiting players can move and fire without starting a round", () => {
  const match = createMatch("casual", testMap());
  const ct = createPlayer("ct", "CT", "ct");
  joinMatch(match, ct);
  ct.cooldown = 0;
  const predicted = structuredClone(ct);
  const input = { ...neutralInput(), forward: 1, jump: true, fire: true };
  const start = ct.z;
  for (let i = 0; i < 64; i++) {
    movePlayer(predicted, input, STEP, match.map);
    stepMatch(match, new Map([[ct.id, input]]));
  }
  expect(ct.z).toBeLessThan(start);
  expect(ct.z).toBe(predicted.z);
  expect(ct.ammo).toBeLessThan(12);
  expect(match.state.phase).toBe("waiting");
  expect(match.state.elapsed).toBe(0);
  joinMatch(match, createPlayer("t", "T", "t"));
  stepMatch(match, new Map());
  expect(match.state.phase).toBe("freeze");
});

test("both sidearms fire in waiting; knives emit melee events and never bullet tracers", () => {
  for (const team of ["ct", "t"] as const) {
    const match = createMatch("casual", testMap());
    const player = createPlayer("p", "Player", team);
    joinMatch(match, player);
    expect(player.knife).toBe(team === "ct" ? 37 : 38);
    player.cooldown = 0;
    const ammo = player.ammo;
    const events = stepMatch(match, new Map([[player.id, { ...neutralInput(), fire: true }]]));
    expect(events.find((event) => event.kind === "shot")).toMatchObject({ bullet: 1 });
    expect(player.ammo).toBe(ammo - 1);
    stepMatch(match, new Map([[player.id, { ...neutralInput(), select: player.knife }]]));
    advance(match, 2);
    const swing = stepMatch(match, new Map([[player.id, { ...neutralInput(), fire: true }]]));
    expect(swing).toEqual([{ kind: "melee", shooter: player.id, stab: false, hit: false }]);
    advance(match, 1);
    const stab = stepMatch(match, new Map([[player.id, { ...neutralInput(), stab: true }]]));
    expect(stab).toEqual([{ kind: "melee", shooter: player.id, stab: true, hit: false }]);
    expect(player.weapon).toBe(player.knife);
  }
});
test("sidearm drops preserve ammo, leave the knife usable and can be picked up by another player", () => {
  const match = createMatch("casual", testMap());
  const player = createPlayer("p", "Player", "ct");
  joinMatch(match, player);
  player.ammo = 3;
  stepMatch(match, new Map([[player.id, { ...neutralInput(), drop: true }]]));
  expect(player.weapon).toBe(player.knife);
  expect(player.magazines[2]).toBeUndefined();
  expect(match.state.drops).toHaveLength(1);
  expect(match.state.drops[0]).toMatchObject({ weapon: 2, ammo: 3, owner: "p" });
  advance(match, 1);
  expect(player.weapon).toBe(player.knife);
  const other = createPlayer("other", "Other", "ct");
  joinMatch(match, other);
  Object.assign(other, {
    x: match.state.drops[0].x,
    y: match.state.drops[0].y,
    z: match.state.drops[0].z,
  });
  stepMatch(match, new Map([[other.id, { ...neutralInput(), pickup: true }]]));
  expect(other.weapon).toBe(2);
  expect(other.ammo).toBe(3);
  expect(match.state.drops.some((drop) => drop.owner === "other")).toBe(true);
  expect(match.state.drops.some((drop) => drop.owner === "p")).toBe(false);
});

test("shot feedback distinguishes wall impacts, sky misses and confirmed player hits", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const { match, ct, t } = fixture();
  live(match);
  Object.assign(ct, { x: 4, z: -61, y: 0, yaw: 0, pitch: 0, cooldown: 0 });
  Object.assign(t, { x: 4, z: -65, y: 0 });
  const wall = new T.Mesh(new T.BoxGeometry(4, 4, 0.5), new T.MeshBasicMaterial());
  wall.position.set(4, 2, -63);
  wall.updateMatrixWorld();
  match.map.collision = new MapCollision([wall]);
  const fire = (pitch = 0) =>
    stepMatch(match, new Map([[ct.id, { ...neutralInput(), pitch, fire: true }]])).find(
      (event) => event.kind === "shot",
    );
  const impact = fire();
  expect(impact?.normal?.z).toBeCloseTo(1);
  expect(impact?.victim).toBeUndefined();
  expect(t.health).toBe(100);
  match.map = testMap();
  ct.cooldown = 0;
  match.shotsHeld.clear();
  const hit = fire();
  expect(hit).toMatchObject({ victim: t.id, headshot: true });
  expect(hit?.normal).toBeUndefined();
  expect(t.health).toBeLessThan(100);
  t.x = 20;
  ct.cooldown = 0;
  match.shotsHeld.clear();
  const miss = fire(-0.25);
  expect(miss?.normal).toBeUndefined();
  expect(miss?.victim).toBeUndefined();
  expect(Math.hypot(miss!.to.x - ct.x, miss!.to.z - ct.z)).toBeLessThanOrEqual(90);
});

test("post-round planting continues and restarts without changing the settled result or payout", () => {
  for (const mode of ["casual", "competitive"] as const) {
    const { match, ct, t } = fixture(mode);
    live(match);
    const box = dust2BombSites.sites[0].hulls[0];
    const position = {
      x: (box.min[0] + box.max[0]) / 2,
      y: box.min[1],
      z: (box.min[2] + box.max[2]) / 2,
    };
    Object.assign(t, position);
    match.map.collision.floor = () => position.y;
    match.map.collision.support = () => position.y;
    match.map.collision.followGround = () => true;
    match.state.bomb.carrier = t.id;
    const use = new Map([[t.id, { ...neutralInput(), use: true }]]);
    advance(match, 0.5, use);
    const progress = match.state.bomb.plantProgress;
    ct.health = 0;
    stepMatch(match, use);
    expect(match.state.phase).toBe("post");
    expect(match.state.bomb.plantProgress).toBe(progress);
    const result = structuredClone(match.state.result);
    const scores = { ...match.state.scores };
    const money = t.money;
    stepMatch(match, new Map());
    expect(match.state.bomb.plantProgress).toBe(0);
    advance(match, 3.3, use);
    expect(match.state.bomb.planted).toBe(true);
    expect(match.state.bomb.planter).toBe(t.id);
    expect(match.state.result).toEqual(result);
    expect(match.state.scores).toEqual(scores);
    expect(t.money).toBe(money);
    const timer = match.state.bomb.timer;
    advance(match, 0.2);
    expect(match.state.bomb.timer).toBe(timer);
    advance(match, match.state.pause + STEP);
    expect(match.state.round).toBe(2);
    expect(match.state.phase).toBe("freeze");
    expect(match.state.bomb.planted).toBe(false);
  }
});

test("switching teams releases C4, retains identity and money, and waits for a fresh round", () => {
  const { match, ct, t } = fixture();
  live(match);
  t.money = 4321;
  t.kills = 3;
  Object.assign(match.state.bomb, { carrier: t.id, plantProgress: 1 });
  const position = { x: t.x, y: t.y, z: t.z };
  expect(switchTeam(match, t, "ct")).toBeNull();
  expect(match.players.get(t.id)).toBe(t);
  expect(t).toMatchObject({
    team: "ct",
    knife: 37,
    money: 4321,
    kills: 3,
    health: 0,
    waiting: true,
  });
  expect(match.state.bomb).toMatchObject({ ...position, carrier: null, plantProgress: 0 });
  const spawn = t.spawn;
  expect(switchTeam(match, t, "ct")).toBeNull();
  expect(t.spawn).toBe(spawn);
  expect(t.health).toBe(0);
  Object.assign(match.state.bomb, { planted: true, defuser: ct.id, progress: 1 });
  expect(switchTeam(match, ct, "t")).toBeNull();
  expect(match.state.bomb).toMatchObject({ planted: true, defuser: null, progress: 0 });
  startRound(match);
  expect(t).toMatchObject({ team: "ct", health: 100, waiting: false, money: 4321 });
});

test("team capacity rejects changes atomically, while waiting lobbies allow a fresh spawn", () => {
  const match = createMatch("competitive", testMap());
  const player = createPlayer("player", "Player", "ct");
  joinMatch(match, player);
  expect(switchTeam(match, player, "t")).toBeNull();
  expect(player).toMatchObject({ team: "t", health: 100, waiting: false, secondary: 7 });
  for (let i = 0; i < 5; i++) joinMatch(match, createPlayer(`ct${i}`, "CT", "ct"));
  match.state.bomb.carrier = player.id;
  const before = JSON.stringify(player);
  expect(switchTeam(match, player, "ct")).toBe("That team is full.");
  expect(JSON.stringify(player)).toBe(before);
  expect(match.state.bomb.carrier).toBe(player.id);
});

test("equipped knives stay independent across multiplayer team switches", () => {
  const match = createMatch("casual", testMap());
  const player = createPlayer("p", "Player", "ct");
  joinMatch(match, player);
  configurePlayer(match, player, {
    skins: { ct: {}, t: {} },
    agents: { ct: "default-ct", t: "default-t" },
    loadouts: { ct: [], t: [] },
    knives: { ct: 4, t: 38 },
  });
  expect(player.knife).toBe(4);
  expect(switchTeam(match, player, "t")).toBeNull();
  expect(player.knife).toBe(38);
  expect(switchTeam(match, player, "ct")).toBeNull();
  expect(player.knife).toBe(4);
});

test("each team's finish of the same weapon follows joining, buying, switching and halftime", () => {
  const match = createMatch("competitive", testMap());
  const player = createPlayer("p", "Player", "ct");
  joinMatch(match, player);
  const finish = (id: string) => ({ id, wear: 0.1, seed: 1 });
  const configure = (ct: string, t: string) =>
    configurePlayer(match, player, {
      skins: {
        ct: { 3: finish("asiimov"), 6: finish(ct) },
        t: { 3: finish("fade"), 6: finish(t) },
      },
      agents: { ct: "default-ct", t: "default-t" },
      loadouts: { ct: [], t: [] },
      knives: { ct: 6, t: 6 },
    });
  const worn = () => player.appearances[player.knife]!.skin.id;
  configure("doppler", "");
  expect([player.knife, worn()]).toEqual([6, "doppler"]);
  configure("fade", "");
  expect(worn()).toBe("doppler");
  stepMatch(match, new Map([["p", { ...neutralInput(), buy: 6 }]]));
  expect(worn()).toBe("fade");
  expect(switchTeam(match, player, "t")).toBeNull();
  expect([player.knife, worn()]).toEqual([6, ""]);
  joinMatch(match, createPlayer("q", "Other", "ct"));
  match.state.round = 13;
  startRound(match);
  expect([player.team, worn()]).toEqual(["ct", "fade"]);
  expect(newAppearance(match, player, 3).skin.id).toBe("asiimov");
  expect(switchTeam(match, player, "t")).toBeNull();
  expect(newAppearance(match, player, 3).skin.id).toBe("fade");
});

const press = (id: string, input: Partial<Input>) =>
  new Map([[id, { ...neutralInput(), ...input }]]);
/** A live competitive match whose CT bought a Zeus; `buy` runs one step in the buy zone. */
function zeusFixture() {
  const f = fixture("competitive");
  const zone = dust2BuyZones.zones.find(({ team }) => team === "ct")!;
  const center = [0, 1, 2].map((axis) => (zone.min[axis]! + zone.max[axis]!) / 2);
  Object.assign(f.ct, { money: 10000, x: center[0], y: center[1], z: center[2] });
  const buy = (input: Partial<Input> = { buy: ZEUS }) => {
    stepMatch(f.match, press("ct", input));
    stepMatch(f.match, new Map());
  };
  buy();
  return { ...f, buy };
}

test("a Zeus goes to its own slot, can be refunded and is limited per round", () => {
  const { match, ct, buy } = zeusFixture();
  const held = ct.weapon;
  expect(ct.money).toBe(9800);
  expect(ct.magazines[ZEUS]).toEqual({ ammo: 1, reserve: 0 });
  expect(ct.magazines[ct.secondary]).toBeDefined();
  expect(ct.weapon).toBe(held);
  buy({ refund: ZEUS });
  expect(ct.money).toBe(10000);
  expect(ct.magazines[ZEUS]).toBeUndefined();
  // the refund gave its purchase back
  for (let i = 0; i < 7; i++) buy({ buy: ZEUS, buyDrop: true });
  expect(match.state.drops.filter(({ weapon }) => weapon === ZEUS)).toHaveLength(
    rulesFor("competitive").zeusLimit,
  );
  expect(ct.money).toBe(10000 - 200 * rulesFor("competitive").zeusLimit);
});

test("a Zeus fires once, charges for 30 seconds even while holstered, and fires again", () => {
  const { match, ct } = zeusFixture();
  live(match);
  match.state.remaining = 1000;
  stepMatch(match, press("ct", { select: ZEUS }));
  expect(ct.weapon).toBe(ZEUS);
  advance(match, 1.1);
  stepMatch(match, press("ct", { fire: true }));
  expect(ct.ammo).toBe(0);
  expect(ct.recharge).toBeGreaterThan(ZEUS_RECHARGE - 0.1);
  advance(match, 1);
  stepMatch(match, press("ct", { fire: true, reload: true }));
  expect(ct.ammo).toBe(0);
  expect(ct.reloadTime).toBe(0);
  stepMatch(match, press("ct", { select: ct.knife }));
  advance(match, ZEUS_RECHARGE - 2);
  expect(ct.magazines[ZEUS]!.ammo).toBe(0);
  advance(match, 1.5);
  expect(ct.recharge).toBe(0);
  expect(ct.magazines[ZEUS]!.ammo).toBe(1);
  stepMatch(match, press("ct", { select: ZEUS }));
  expect(ct.ammo).toBe(1);
});

test("a dropped Zeus keeps the charge it had, and a dead player leaves theirs behind", () => {
  const { match, ct, t } = zeusFixture();
  live(match);
  match.state.remaining = 1000;
  stepMatch(match, press("ct", { select: ZEUS }));
  advance(match, 1.1);
  stepMatch(match, press("ct", { fire: true }));
  stepMatch(match, press("ct", { drop: true }));
  expect(ct.magazines[ZEUS]).toBeUndefined();
  expect(ct.weapon).not.toBe(ZEUS);
  const drop = match.state.drops.find(({ weapon }) => weapon === ZEUS)!;
  expect(drop.recharge).toBeGreaterThan(29);
  advance(match, 2);
  const held = t.weapon;
  Object.assign(t, { x: drop.x, y: drop.y, z: drop.z });
  advance(match, 0.2);
  expect(t.magazines[ZEUS]).toEqual({ ammo: 0, reserve: 0 });
  expect(t.weapon).toBe(held);
  expect(t.recharge).toBeLessThan(28.5);
  expect(t.recharge).toBeGreaterThan(26);
});

test("a surviving player carries a charged Zeus into the next round", () => {
  const { match, ct } = zeusFixture();
  live(match);
  ct.recharge = 20;
  ct.magazines[ZEUS]!.ammo = 0;
  endRound(match, "ct", "timeout");
  match.state.round = 2;
  startRound(match);
  expect(ct.magazines[ZEUS]).toEqual({ ammo: 1, reserve: 0 });
  expect(ct.recharge).toBe(0);
});
test("use at a planted bomb leaves a gun lying beside it alone", () => {
  const { match, ct, t } = fixture();
  live(match);
  ct.primary = 0;
  ct.weapon = 0;
  ct.magazines[0] = { ammo: 5, reserve: 10 };
  stepMatch(match, new Map([[ct.id, { ...neutralInput(), drop: true }]]));
  advance(match, 2);
  const [drop] = match.state.drops;
  const use = new Map([[ct.id, { ...neutralInput(), use: true, pickup: true }]]);
  Object.assign(ct, { x: drop.x, y: drop.y, z: drop.z, primary: 1, weapon: 1 });
  ct.magazines[1] = { ammo: 5, reserve: 10 };
  t.x += 20;
  Object.assign(match.state.bomb, {
    planted: true,
    carrier: null,
    timer: 40,
    x: ct.x,
    y: ct.y,
    z: ct.z,
  });
  drop.age = 5;
  stepMatch(match, use);
  expect(ct.primary).toBe(1);
  expect(match.state.bomb.defuser).toBe(ct.id);
  match.state.bomb.planted = false;
  stepMatch(match, use);
  expect(ct.primary).toBe(0);
});

function carry(player: ReturnType<typeof createPlayer>, weapon: number) {
  player.primary = player.weapon = weapon;
  player.magazines[weapon] = { ammo: weapons[weapon].mag, reserve: weapons[weapon].reserve };
  Object.assign(player, player.magazines[weapon]);
}
test("holding a grenade does not skip the rest of a reload", () => {
  const { match, ct } = fixture();
  live(match);
  carry(ct, 0);
  ct.ammo = 5;
  ct.grenades.smoke = 1;
  const step = (input: Partial<Input>) =>
    stepMatch(match, new Map([[ct.id, { ...neutralInput(), ...input }]]));
  step({ reload: true });
  while (ct.ammo === 5) step({});
  const remaining = ct.reloadTime;
  expect(remaining).toBeGreaterThan(1);
  step({ utility: "smoke" });
  step({ select: 0 });
  let waited = 2 * STEP;
  while (ct.ammo === weapons[0].mag && waited < 3) {
    step({ fire: true });
    waited += STEP;
  }
  expect(waited).toBeGreaterThanOrEqual(remaining);
  expect(waited).toBeLessThan(remaining + 0.1);
});
test("a shot does not block a grenade throw, and the throw does not shorten the gun's cooldown", () => {
  const { match, ct } = fixture();
  live(match);
  carry(ct, 3);
  ct.grenades.smoke = ct.grenades.he = 1;
  const step = (input: Partial<Input>) =>
    stepMatch(match, new Map([[ct.id, { ...neutralInput(), ...input }]]));
  step({ fire: true });
  for (let i = 0; i < 0.6 / STEP; i++) step({ utility: "smoke" });
  const cooldown = ct.cooldown;
  expect(cooldown).toBeGreaterThan(0.8);
  step({ throwKind: "smoke", throwStrength: 1 });
  expect(match.state.projectiles).toHaveLength(1);
  expect(ct.cooldown).toBeCloseTo(cooldown - STEP);
  for (let i = 0; i < 0.6 / STEP; i++) step({ utility: "he" });
  step({ throwKind: "he", throwStrength: 1 });
  expect(match.state.projectiles).toHaveLength(1);
});
test("dropping or swapping a gun ends its silencer change", () => {
  for (const swap of [false, true]) {
    const { match, ct } = fixture();
    live(match);
    carry(ct, 1);
    if (swap) {
      match.state.drops.push({
        id: 99,
        weapon: 0,
        ammo: 30,
        reserve: 90,
        suppressed: false,
        owner: "t",
        x: ct.x,
        y: ct.y + 0.06,
        z: ct.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        rz: 0,
        sleeping: true,
        tossed: false,
        yaw: 0,
        age: 2,
        appearance: { ...ct.appearances[2], weapon: 0 },
      });
    }
    stepMatch(match, new Map([[ct.id, { ...neutralInput(), toggleSuppressor: true }]]));
    expect(ct.suppressorAction).toBe("silencer_detach");
    const input = { ...neutralInput(), drop: !swap, pickup: swap };
    stepMatch(match, new Map([[ct.id, input]]));
    expect([ct.weapon, ct.suppressorAction]).toEqual([swap ? 0 : 2, ""]);
    advance(match, 4);
    expect(match.actions.get(ct.id)!.attached[ct.weapon]).toBe(weapons[ct.weapon].suppressed);
  }
});
test("the drop key leaves the gun alone while a grenade is held or being thrown", () => {
  const { match, ct } = fixture();
  live(match);
  carry(ct, 0);
  ct.grenades.he = 1;
  const press = (input: Partial<Input>) =>
    stepMatch(match, new Map([[ct.id, { ...neutralInput(), ...input }]]));
  for (let i = 0; i < 0.6 / STEP; i++) press({ utility: "he", drop: true });
  press({ throwKind: "he", throwStrength: 1 });
  press({ drop: true });
  expect([ct.weapon, match.state.drops.length, ct.grenades.he]).toEqual([0, 0, 0]);
  advance(match, 0.8);
  press({ drop: true });
  expect(match.state.drops.map((drop) => drop.weapon)).toEqual([0]);
});
test("C4 released in the air lands below, while grounded releases stay put", () => {
  for (const release of [
    (match: ReturnType<typeof createMatch>, t: ReturnType<typeof createPlayer>) =>
      damagePlayer(match, undefined, t, 500, false, -1, 1, true),
    (match: ReturnType<typeof createMatch>) => leaveMatch(match, "t"),
    (match: ReturnType<typeof createMatch>, t: ReturnType<typeof createPlayer>) =>
      switchTeam(match, t, "ct"),
  ])
    for (const [y, expected] of [
      [3, 0],
      [0.03, 0.03],
    ]) {
      const { match, t } = fixture();
      live(match);
      Object.assign(t, { x: 1, y, z: 2, grounded: y < 1 });
      release(match, t);
      expect(match.state.bomb).toMatchObject({ carrier: null, x: 1, z: 2 });
      expect(match.state.bomb.y).toBeCloseTo(expected);
    }
});
test("a gun bought for a teammate only carries a silencer it has", () => {
  const { match, buy } = zeusFixture();
  for (const weapon of [3, 1]) buy({ buy: weapon, buyDrop: true });
  expect(match.state.drops.map(({ weapon, suppressed }) => [weapon, suppressed])).toEqual([
    [3, false],
    [1, true],
  ]);
});

test("a dropped grenade lands, can be picked up within the carry limits and cannot be refunded", () => {
  const { match, ct, t } = fixture("competitive");
  live(match);
  ct.grenades.flash = 2;
  match.utility.get(ct.id)!.receipts.flash = 2;
  const drop = press(ct.id, { dropGrenade: "flash" });
  stepMatch(match, drop);
  stepMatch(match, drop);
  expect(ct.grenades.flash).toBe(1);
  expect(match.utility.get(ct.id)!.receipts.flash).toBe(1);
  expect(match.state.grenadeDrops).toMatchObject([{ kind: "flash", owner: ct.id }]);
  advance(match, 1.6);
  const [landed] = match.state.grenadeDrops;
  expect([landed.sleeping, landed.y]).toEqual([true, expect.closeTo(0.06, 2)]);
  const { x, y, z } = landed;
  Object.assign(t, { x, y, z });
  t.grenades.flash = 2;
  advance(match, 0.1);
  expect(match.state.grenadeDrops).toHaveLength(1);
  t.grenades.flash = 1;
  advance(match, 0.1);
  expect([t.grenades.flash, match.state.grenadeDrops.length]).toEqual([2, 0]);
  expect(match.utility.get(t.id)!.receipts.flash).toBe(0);
});
test("dropped grenades clear with the round, and one that is not carried cannot be dropped", () => {
  const { match, ct } = fixture();
  live(match);
  stepMatch(match, press(ct.id, { dropGrenade: "he" }));
  expect(match.state.grenadeDrops).toHaveLength(0);
  ct.grenades.he = 1;
  stepMatch(match, press(ct.id, { dropGrenade: "he" }));
  expect([ct.grenades.he, match.state.grenadeDrops.length]).toEqual([0, 1]);
  startRound(match);
  expect(match.state.grenadeDrops).toHaveLength(0);
});
test("a dead player's grenades fall together and an enemy can take one", () => {
  const { match, ct, t } = fixture("competitive");
  live(match);
  Object.assign(ct.grenades, { flash: 2, smoke: 1 });
  match.utility.get(ct.id)!.receipts.flash = 2;
  damagePlayer(match, t, ct, 500, false, 0);
  expect(ct.health).toBe(0);
  expect(Object.values(ct.grenades).every((count) => !count)).toBe(true);
  expect(match.utility.get(ct.id)!.receipts.flash).toBe(0);
  expect(match.state.grenadeDrops.map((drop) => drop.kind).sort()).toEqual([
    "flash",
    "flash",
    "smoke",
  ]);
  advance(match, 1);
  const smoke = match.state.grenadeDrops.find((drop) => drop.kind === "smoke")!;
  expect(smoke.sleeping).toBe(true);
  Object.assign(t, { x: smoke.x, y: smoke.y, z: smoke.z });
  advance(match, 0.1);
  expect(t.grenades.smoke).toBe(1);
});
test("grenades do not fall in deathmatch", () => {
  const { match, ct } = fixture("deathmatch");
  live(match);
  ct.grenades.he = 1;
  ct.protection = 0;
  damagePlayer(match, undefined, ct, 500, false, 0);
  expect(ct.health).toBe(0);
  expect(match.state.grenadeDrops).toHaveLength(0);
});
