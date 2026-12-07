import { expect, test } from "vitest";
import * as T from "three";
import {
  characterAirPose,
  createCharacterAir,
  evaluateCurve,
  stepCharacterAir,
  type CharacterAir,
} from "./character-air";
import { PlayerHitboxes } from "./player-hitboxes";
import { createPlayer } from "./match";
import { movement, SOURCE_UNIT } from "./physics";

const durations: Record<string, number> = {
  jump_additive_start_rifle: 0.6,
  jump_additive_land_rifle: 0.6333,
  jump_additive_start: 0.6,
  jump_additive_land: 0.6333,
};
const duration = (name: string) => durations[name] ?? (name.startsWith("inair_n") ? 1 / 3 : 0.4);
const step = 1 / 64;
function fly(state: CharacterAir, seconds: number, jumped: boolean, height = 50, idle = true) {
  for (let t = 0; t < seconds - 1e-9; t += step)
    stepCharacterAir(state, step, true, jumped, height, idle);
}
function land(state: CharacterAir, seconds: number, idle = true) {
  for (let t = 0; t < seconds - 1e-9; t += step)
    stepCharacterAir(state, step, false, false, 0, idle);
}
const total = (pose: ReturnType<typeof characterAirPose>) =>
  pose.ground + pose.samples.reduce((sum, sample) => sum + sample.weight, 0);

test("installed float curves pass through their authored keys", () => {
  expect(
    evaluateCurve(
      [
        [10, 0, 0, 1.666667],
        [40, 50, 1.666667, 0],
      ],
      25,
    ),
  ).toBeCloseTo(25, 4);
  const crouch = [
    [2.54, 1, 0, -0.046243],
    [4.27, 0.92, -0.025335, -0.025335],
    [9.25, 0.83, -0.018072, -0.02707],
    [15.53, 0.66, -0.02707, -0.019147],
    [50, 0, -0.019147, 0],
  ] as const;
  expect(evaluateCurve(crouch, 0)).toBe(1);
  expect(evaluateCurve(crouch, 9.25)).toBeCloseTo(0.83, 6);
  expect(evaluateCurve(crouch, 80)).toBe(0);
});

test("a jump enters over 0.1 s and plays the forward jump blend at clip rate", () => {
  const state = createCharacterAir();
  fly(state, 1 / 16, true);
  const pose = characterAirPose(state, 225 * SOURCE_UNIT, 0, 1, 0, "rifle", duration);
  expect(pose.ground).toBeCloseTo(0.375, 6);
  expect(pose.samples).toEqual([{ name: "jump_n_rifle", weight: 0.625, progress: 0.15625 }]);
  expect(total(pose)).toBeCloseTo(1, 6);
});

test("walking off a ledge enters the in-air loop over 0.3 s at half speed", () => {
  const state = createCharacterAir();
  fly(state, 0.15625, false);
  const pose = characterAirPose(state, 0, 0, 0, 0, "pistol", duration);
  expect(pose.ground).toBeCloseTo(1 - 0.15625 / 0.3, 6);
  expect(pose.samples[0].name).toBe("inair_stand_pistol");
  expect(pose.samples[0].progress).toBeCloseTo((0.15625 * 0.5) / 0.4, 6);
});

test("low height eases from the loop to held landing poses", () => {
  const state = createCharacterAir();
  fly(state, 0.4, true);
  expect(state.spring).toBe(50);
  fly(state, 0.4, true, 4);
  expect(state.spring).toBeLessThan(10.5);
  const pose = characterAirPose(state, 0, 0, 0, 0, "rifle", duration);
  const held = pose.samples.find((sample) => sample.name === "inair_stand_rifle@held")!;
  expect(held.weight).toBeGreaterThan(0.95);
  expect(held.progress).toBe(1);
});

test("landing blends out in 0.05 s after the finishing event and 0.2 s before it", () => {
  const late = createCharacterAir();
  fly(late, 0.8, true);
  land(late, 1 / 32);
  expect(characterAirPose(late, 0, 0, 0, 0, "rifle", duration).ground).toBeCloseTo(
    1 - (1 - 1 / 64 / 0.05),
    6,
  );
  const early = createCharacterAir();
  fly(early, 0.5, true);
  land(early, 1 / 32);
  expect(characterAirPose(early, 0, 0, 0, 0, "rifle", duration).ground).toBeCloseTo(
    1 / 64 / 0.2,
    6,
  );
});

test("jump additives ramp over 0.2 s, land only while idle and use the family variant", () => {
  const state = createCharacterAir();
  fly(state, 0.125, true);
  expect(characterAirPose(state, 0, 0, 0, 0, "rifle", duration).additive).toEqual([
    { name: "jump_additive_start_rifle", weight: 0.625, progress: 0.125 / 0.6 },
  ]);
  fly(state, 0.7, true);
  land(state, 7 * step);
  const idle = characterAirPose(state, 0, 0, 0, 0, "knife", duration).additive;
  expect(idle.map((sample) => sample.name)).toEqual(["jump_additive_start", "jump_additive_land"]);
  expect(idle[1].weight).toBeCloseTo(state.land! / 0.2, 6);
  expect(idle[0].weight).toBeCloseTo(1 - state.land! / 0.2, 6);
  const moving = createCharacterAir();
  fly(moving, 0.8, true);
  land(moving, step, false);
  expect(characterAirPose(moving, 0, 0, 0, 0, "rifle", duration).additive).toEqual([]);
  land(moving, 1.1);
  expect(moving.air).toBe(0);
});

test("authoritative capsules follow the replicated air clock", () => {
  const player = createPlayer("p", "Player", "t");
  Object.assign(player, { x: 0, y: 0, z: 0, yaw: 0, weapon: 7, eye: movement.standingEye });
  const rig = new PlayerHitboxes(),
    replay = new PlayerHitboxes();
  const head = () => {
    const capsules = rig.capsules(player);
    return capsules.reduce((top, capsule) => Math.max(top, capsule.end.y, capsule.start.y), 0);
  };
  player.grounded = true;
  const standing = head();
  player.grounded = false;
  player.vertical = 2;
  for (let i = 0; i < 20; i++) rig.advance(player, step, 30);
  const airborne = head();
  expect(Math.abs(airborne - standing)).toBeGreaterThan(0.005);
  const clock = rig.clock();
  expect(clock.fall).toBe(false);
  const a = rig.capsules(player),
    b = replay.capsules(player, 0, clock);
  for (let i = 0; i < a.length; i++) expect(a[i].start.distanceTo(b[i].start)).toBeLessThan(1e-6);
  expect(new T.Vector3().copy(a[0].start).length()).toBeGreaterThan(0);
});

test("native actions enter and leave with the installed graph blend times", async () => {
  const { characterActionWeight } = await import("./character-actions");
  expect(characterActionWeight("shoot", 0, 0.3)).toBe(1);
  expect(characterActionWeight("reload", 0.1, 2)).toBeCloseTo(0.5, 6);
  expect(characterActionWeight("draw", 0.05, 1)).toBeCloseTo(0.5, 6);
  expect(characterActionWeight("draw", 1.1, 1)).toBeCloseTo(0.5, 6);
  expect(characterActionWeight("shoot", 0.5, 0.3)).toBe(0);
  expect(characterActionWeight("shoot", Infinity, 0.3)).toBe(0);
});
