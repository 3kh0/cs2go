import * as T from "three";
import { describe, expect, it } from "vitest";
import {
  createFootPlacement,
  footPlacementWeight,
  placeFeet,
  PELVIS_DROP,
  restoreFeet,
  type FootGround,
} from "./foot-ik";

const ANKLE = 0.11;
function rig() {
  const root = new T.Object3D(),
    pelvis = new T.Object3D();
  pelvis.position.y = 0.88;
  root.add(pelvis);
  const legs = [-0.1, 0.1].map((x) => {
    const [hip, knee, ankle, ball] = Array.from({ length: 4 }, () => new T.Object3D());
    hip!.position.set(x, 0, 0);
    knee!.position.set(0, -0.38, 0.08);
    ankle!.position.set(0, -0.39, -0.08);
    ball!.position.set(0, -0.08, 0.12);
    pelvis.add(hip!);
    hip!.add(knee!);
    knee!.add(ankle!);
    ankle!.add(ball!);
    return [hip!, knee!, ankle!];
  });
  root.updateMatrixWorld(true);
  return { root, pelvis, legs, feet: createFootPlacement(pelvis, legs) };
}
const ground = (height: (x: number, z: number) => number, slope = new T.Vector3(0, 1, 0)) =>
  ({
    floor(x, z, _ceiling, _bottom, normal) {
      normal?.copy(slope);
      return height(x, z);
    },
  }) satisfies FootGround;
const worldY = (object: T.Object3D) => object.getWorldPosition(new T.Vector3()).y;
function settle(r: ReturnType<typeof rig>, speed = 0, airborne = false) {
  for (let i = 0; i < 120; i++) {
    restoreFeet(r.feet);
    placeFeet(r.feet, r.root, speed, airborne, 1 / 60);
  }
}

describe("foot placement", () => {
  it("reaches a lower step by dropping the hips and bending the other knee", () => {
    const r = rig();
    r.feet.ground = ground((x) => (x < 0 ? -0.2 : 0));
    const rest = r.legs.map((leg) => worldY(leg[2]!));
    settle(r);
    expect(worldY(r.legs[0]![2]!)).toBeCloseTo(rest[0]! - 0.2, 2);
    expect(worldY(r.legs[1]![2]!)).toBeCloseTo(rest[1]!, 2);
    expect(r.pelvis.position.y).toBeCloseTo(0.88 - 0.2, 2);
  });

  it("limits the hip drop", () => {
    const r = rig();
    r.feet.ground = ground((x) => (x < 0 ? -0.44 : 0));
    settle(r);
    expect(r.pelvis.position.y).toBeCloseTo(0.88 - PELVIS_DROP, 2);
  });

  it("leaves the clip alone in the air, at a run and with no floor", () => {
    for (const [speed, airborne, height] of [
      [0, true, -0.2],
      [6, false, -0.2],
      [0, false, -Infinity],
    ] as const) {
      const r = rig();
      r.feet.ground = ground(() => height);
      const rest = r.legs.map((leg) => worldY(leg[2]!));
      settle(r, speed, airborne);
      r.legs.forEach((leg, i) => expect(worldY(leg[2]!)).toBeCloseTo(rest[i]!, 3));
    }
    expect(footPlacementWeight(0)).toBe(1);
    expect(footPlacementWeight(6)).toBe(0);
  });

  it("tilts the feet to a slope, up to the limit", () => {
    for (const [degrees, expected] of [
      [20, 20],
      [44, 35],
    ] as const) {
      const r = rig();
      const angle = T.MathUtils.degToRad(degrees);
      r.feet.ground = ground(() => 0, new T.Vector3(Math.sin(angle), Math.cos(angle), 0));
      settle(r);
      const up = new T.Vector3(0, 1, 0).applyQuaternion(
        r.legs[0]![2]!.getWorldQuaternion(new T.Quaternion()),
      );
      expect(T.MathUtils.radToDeg(up.angleTo(new T.Vector3(0, 1, 0)))).toBeCloseTo(expected, 0);
    }
  });

  it("restores the clip's pose exactly", () => {
    const r = rig();
    r.feet.ground = ground((x) => (x < 0 ? -0.2 : 0));
    settle(r);
    restoreFeet(r.feet);
    expect(r.pelvis.position.y).toBe(0.88);
    for (const leg of r.legs)
      for (const bone of leg) expect(bone.quaternion.toArray()).toEqual([0, 0, 0, 1]);
  });

  it("lowers feet the jump clip lifts, only when asked to", () => {
    const heights = [0, 0.6].map((share) => {
      const r = rig();
      r.root.children[0]!.position.y = 0.88;
      r.legs[0]![0]!.rotation.x = -0.9;
      r.legs[0]![1]!.rotation.x = 1.4;
      r.feet.airExtension = share;
      r.root.updateMatrixWorld(true);
      settle(r, 0, true);
      return worldY(r.legs[0]![2]!);
    });
    expect(heights[0]!).toBeGreaterThan(ANKLE + 0.1);
    expect(heights[1]!).toBeLessThan(heights[0]! - 0.05);
  });
});
