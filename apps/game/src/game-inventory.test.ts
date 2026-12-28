import { expect, test, vi } from "vitest";
import * as T from "three";
import { GameInventory } from "./game-inventory";
import { defaultLoadouts, loadoutCategory, loadoutChoices } from "./loadouts";
import { createWeaponInstance } from "./weapon-instance";

function inventory() {
  const game = {
    active: true,
    dead: 0,
    health: 100,
    mode: "casual",
    primary: 1,
    secondary: 2,
    position: new T.Vector3(),
    visible: vi.fn(() => true),
    suppressors: [{ attached: false, cancel: vi.fn() }],
    equip: vi.fn(),
    magazines: [{}],
    updateUI: vi.fn(),
    bots: [],
    world: {},
    bomb: { defuser: "player" },
    armor: 100,
    helmet: true,
  };
  const value = Object.assign(Object.create(GameInventory.prototype), {
    game,
    drops: [],
    grenadeDrops: [],
    instances: new Map(),
    receipts: new Map(),
    equipmentReceipts: [],
    sidearmDropped: false,
    playerAlive: true,
    clock: 0,
  }) as GameInventory;
  const drop = vi.spyOn(value, "drop").mockReturnValue(true);
  return { value, game, drop };
}

function dropped(id = 0): GameInventory["drops"][number] {
  return {
    id,
    instance: createWeaponInstance(id, "bot:0"),
    ammo: 12,
    reserve: 34,
    mesh: new T.Group(),
    velocity: new T.Vector3(),
    tossed: false,
    age: 2,
    sleeping: true,
    owner: 0,
    suppressed: true,
  };
}

test("automatic pickup skips visibility checks for occupied primary and sidearm slots", () => {
  const { value, game } = inventory();
  value.drops.push(dropped(), dropped(2));
  expect(value.pickup()).toBe(false);
  expect(game.visible).not.toHaveBeenCalled();
  expect(value.drops).toHaveLength(2);
});

test("manual pickup still replaces an occupied slot using the first visible drop", () => {
  const { value, game, drop } = inventory();
  const first = dropped();
  const second = dropped();
  value.drops.push(first, second);
  expect(value.pickup(true)).toBe(true);
  expect(game.visible).toHaveBeenCalledTimes(1);
  expect(drop).toHaveBeenCalledWith(1);
  expect(game.equip).toHaveBeenCalledWith(first.id);
  expect(value.instances.get(first.id)).toBe(first.instance);
  expect(game.magazines[first.id]).toEqual({ ammo: 12, reserve: 34 });
  expect(value.drops).toEqual([second]);
});

test("defusing removes kit receipts once while preserving armor refund receipts", () => {
  const { value } = inventory();
  const state = { armor: 100, helmet: true, kit: true };
  const armor = { kind: "helmet" as const, price: 1000, before: state, after: state };
  value.equipmentReceipts = [armor, { kind: "kit", price: 400, before: state, after: state }];
  value.update(1 / 128);
  expect(value.equipmentReceipts).toEqual([armor]);
  const remaining = value.equipmentReceipts;
  value.update(1 / 128);
  expect(value.equipmentReceipts).toBe(remaining);
  value.invalidateEquipment();
  expect(value.equipmentReceipts).toEqual([]);
  const kit = { kind: "kit" as const, price: 400, before: state, after: state };
  value.equipmentReceipts = [armor, kit];
  value.invalidateEquipment();
  expect(value.equipmentReceipts).toEqual([kit]);
});

test("two tabs change different loadout slots without undoing each other", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  });
  const place = (slot: number, id: number) => {
    const tab = Object.assign(Object.create(GameInventory.prototype), {
      loadouts: defaultLoadouts(),
      editorTeam: "ct",
      editorCategory: "Rifles",
      editorSlot: slot,
    });
    tab.placeWeapon(id);
  };
  const rifles = (list: number[]) => list.filter((id) => loadoutCategory(id) === "Rifles");
  const [first, second] = loadoutChoices("ct", "Rifles", 0).filter(
    (id) => !defaultLoadouts().ct.includes(id),
  );
  place(0, first);
  place(2, second);
  const saved = rifles(JSON.parse(data.get("cs2go-loadouts")!).ct);
  const before = rifles(defaultLoadouts().ct);
  expect(saved).toEqual([first, before[1], second, ...before.slice(3)]);
  vi.unstubAllGlobals();
});

test("the last knife clicked in the loadout is equipped", async () => {
  vi.stubGlobal("window", new EventTarget());
  const { equippedKnives } = await import("./equipped-knives");
  const skins = await import("./skins");
  const slow = new Promise<void>((resolve) => setTimeout(resolve, 20));
  const setSkin = vi
    .spyOn(skins, "setSkin")
    .mockImplementation((weapon) => (weapon === 6 ? slow : Promise.resolve()));
  const { value } = inventory();
  Object.assign(value, {
    editorTeam: "ct",
    editorFilter: "Knives",
    loadouts: defaultLoadouts(),
    skinCatalog: [],
    owned: {
      weapons: () => [6, 5].map((weapon) => ({ weapon, id: "", wear: 0.1, seed: 1 })),
      wornWeapon: () => undefined,
      cosmetics: () => [],
    },
  });
  const items = (value as any).candidates() as { id: string; wear: () => Promise<void> }[];
  await Promise.all(["6", "5"].map((id) => items.find((item) => item.id === id)!.wear()));
  expect(equippedKnives.ct).toBe(5);
  expect(setSkin.mock.calls.map(([, , , teams]) => teams)).toEqual([["ct"], ["ct"]]);
  setSkin.mockRestore();
  vi.unstubAllGlobals();
});

test("a dropped grenade is tossed away and comes back only when it fits", () => {
  const { value, game } = inventory();
  const smoke = { he: 0, flash: 0, smoke: 0, molotov: 0, incendiary: 0, decoy: 0 };
  Object.assign(game, {
    scene: new T.Scene(),
    yaw: 0,
    pitch: 0,
    eye: 1.6,
    velocity: { x: 0, z: 0 },
    utility: { inventory: smoke },
  });
  value.dropGrenade("smoke");
  const [drop] = value.grenadeDrops;
  expect(drop).toMatchObject({ kind: "smoke", tossed: true });
  expect(drop.velocity.z).toBeLessThan(-4);
  expect(game).toHaveProperty("scene.children.length", 1);
  Object.assign(drop, { sleeping: true, age: 1 });
  drop.mesh.position.set(0, 0.06, 0);
  value.update(0.2);
  expect(smoke.smoke).toBe(0);
  drop.age = 2;
  smoke.smoke = 1;
  value.update(0.2);
  expect(value.grenadeDrops).toHaveLength(1);
  smoke.smoke = 0;
  value.update(0.2);
  expect([smoke.smoke, value.grenadeDrops.length]).toEqual([1, 0]);
  expect(game).toHaveProperty("scene.children.length", 0);
});

test("the player's knife has the finish of the team it is played on", async () => {
  const skins = await import("./skins");
  const { value, game } = inventory();
  skins.teamSkins["ct:6"] = { id: "doppler", wear: 0.1, seed: 1 };
  skins.teamSkins["t:6"] = { id: "fade", wear: 0.1, seed: 1 };
  Object.assign(game, { team: "ct" });
  expect(value.playerWeapon(6).skin.id).toBe("doppler");
  Object.assign(game, { team: "t" });
  value.reset();
  expect(value.playerWeapon(6).skin.id).toBe("fade");
  delete skins.teamSkins["ct:6"];
  delete skins.teamSkins["t:6"];
});

test("the dead drop their grenades and a bot takes what it can use", () => {
  const { value, game } = inventory();
  const empty = { he: 0, flash: 0, smoke: 0, molotov: 0, incendiary: 0, decoy: 0 };
  const mine = { ...empty, flash: 1, decoy: 1 };
  const own = { ...empty, smoke: 1 };
  const taker = { ...empty };
  const bot = (health: number) => ({
    health,
    target: null,
    reloadTime: 0,
    ammo: 30,
    reserve: 90,
    facing: 0,
    group: Object.assign(new T.Group(), { visible: true }),
    rig: { weaponIndex: 0, suppressed: true },
  });
  const bots = [bot(100), bot(100)];
  const cancelThrow = vi.fn();
  Object.assign(game, {
    scene: new T.Scene(),
    yaw: 0,
    bots,
    teamMode: true,
    competitive: true,
    inventory: () => [],
    utility: {
      inventory: mine,
      selected: "flash",
      receipts: { ...empty, flash: 1 },
      cancelThrow,
      botInventories: new Map([
        [0, own],
        [1, taker],
      ]),
    },
  });
  Object.assign(value, { alive: new WeakMap(), dropEye: new T.Vector3(), botEye: new T.Vector3() });
  vi.spyOn(value, "spawn").mockReturnValue(undefined);
  bots[1].group.position.set(50, 0, 0);
  value.update(0);
  game.dead = 1;
  game.health = 0;
  bots[0].health = 0;
  value.update(0);
  expect(value.grenadeDrops.map(({ kind, owner }) => [kind, owner])).toEqual([
    ["flash", "player"],
    ["decoy", "player"],
    ["smoke", 0],
  ]);
  expect([mine, own]).toEqual([empty, empty]);
  expect(cancelThrow).toHaveBeenCalled();
  expect(game).toMatchObject({ utility: { selected: null, receipts: empty } });
  for (const drop of value.grenadeDrops) {
    Object.assign(drop, { sleeping: true, age: 1 });
    drop.mesh.position.set(50, 0.06, 0);
  }
  for (let i = 0; i < 4; i++) value.update(0.2);
  expect(taker).toEqual({ ...empty, flash: 1, smoke: 1 });
  expect(value.grenadeDrops.map(({ kind }) => kind)).toEqual(["decoy"]);
});
