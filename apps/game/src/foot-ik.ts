import * as T from "three";
import { SOURCE_UNIT } from "@cs2go/simulation/physics";

export type FootGround = {
  floor(x: number, z: number, ceiling: number, bottom: number, normal?: T.Vector3): number;
};
type Leg = {
  hip: T.Object3D;
  knee: T.Object3D;
  ankle: T.Object3D;
  offset: number;
  normal: T.Vector3;
};
export type FootPlacement = {
  /** The map under the feet; unset turns placement off (off-screen, distant or climbing). */
  ground?: FootGround;
  /** How far the hips may drop to reach a lower step. */
  maxDrop: number;
  /** Share of the jump clip's foot lift that is removed while airborne. */
  airExtension: number;
  weight: number;
  air: number;
  drop: number;
  pelvis: T.Object3D;
  legs: Leg[];
  posed: boolean;
  pose: { position: T.Vector3; rotations: T.Quaternion[] };
};

const REACH = 18 * SOURCE_UNIT;
export const PELVIS_DROP = 12 * SOURCE_UNIT;
// server hit capsules do not follow the hips, so networked players stay close to them
export const NETWORK_PELVIS_DROP = 2 * SOURCE_UNIT;
const ANKLE_HEIGHT = 4.4 * SOURCE_UNIT;
const MID_FOOT = 0.5;
const MAX_TILT = T.MathUtils.degToRad(35);
const FULL_SPEED = 1.2;
const NO_SPEED = 5.5;

const up = new T.Vector3(0, 1, 0);
const origin = new T.Vector3();
const hip = new T.Vector3();
const knee = new T.Vector3();
const ankle = new T.Vector3();
const target = new T.Vector3();
const nextKnee = new T.Vector3();
const direction = new T.Vector3();
const bend = new T.Vector3();
const from = new T.Vector3();
const to = new T.Vector3();
const toe = new T.Vector3();
const sampled = new T.Vector3();
const world = new T.Quaternion();
const parent = new T.Quaternion();
const turn = new T.Quaternion();
const footRotation = new T.Quaternion();

export function createFootPlacement(pelvis: T.Object3D, legs: T.Object3D[][]): FootPlacement {
  return {
    maxDrop: PELVIS_DROP,
    airExtension: 0,
    weight: 0,
    air: 0,
    drop: 0,
    pelvis,
    legs: legs.map(([hip, knee, ankle]) => ({
      hip: hip!,
      knee: knee!,
      ankle: ankle!,
      offset: 0,
      normal: up.clone(),
    })),
    posed: false,
    pose: {
      position: new T.Vector3(),
      rotations: Array.from({ length: legs.length * 3 }, () => new T.Quaternion()),
    },
  };
}

/** Placement strength by horizontal speed in metres a second: full when standing, none at a run. */
export const footPlacementWeight = (speed: number) =>
  1 - T.MathUtils.smoothstep(speed, FULL_SPEED, NO_SPEED);

/** Puts the clip's own pose back. The mixer skips bones whose sampled value has not changed,
 * so this has to run before every mixer update. */
export function restoreFeet(feet: FootPlacement) {
  if (!feet.posed) return;
  feet.posed = false;
  feet.pelvis.position.copy(feet.pose.position);
  feet.legs.forEach((leg, i) => {
    leg.hip.quaternion.copy(feet.pose.rotations[i * 3]!);
    leg.knee.quaternion.copy(feet.pose.rotations[i * 3 + 1]!);
    leg.ankle.quaternion.copy(feet.pose.rotations[i * 3 + 2]!);
  });
}

export function resetFeet(feet: FootPlacement) {
  restoreFeet(feet);
  feet.weight = feet.air = feet.drop = 0;
  for (const leg of feet.legs) {
    leg.offset = 0;
    leg.normal.copy(up);
  }
}

function aim(bone: T.Object3D, a: T.Vector3, b: T.Vector3) {
  bone.getWorldQuaternion(world);
  world.premultiply(turn.setFromUnitVectors(a.normalize(), b.normalize()));
  bone.quaternion.copy(bone.parent!.getWorldQuaternion(parent).invert().multiply(world));
  bone.updateWorldMatrix(false, true);
}

/** Two-bone solve: moves the ankle to `goal` as far as the leg reaches, bending the knee in the
 * plane it is already bent in, and keeps the foot's world rotation. */
export function solveLeg(leg: Pick<Leg, "hip" | "knee" | "ankle">, goal: T.Vector3) {
  hip.setFromMatrixPosition(leg.hip.matrixWorld);
  knee.setFromMatrixPosition(leg.knee.matrixWorld);
  ankle.setFromMatrixPosition(leg.ankle.matrixWorld);
  leg.ankle.getWorldQuaternion(footRotation);
  const upper = hip.distanceTo(knee),
    lower = knee.distanceTo(ankle);
  direction.subVectors(goal, hip);
  const length = direction.length();
  if (!(length > 1e-6) || !(upper > 0) || !(lower > 0)) return;
  direction.divideScalar(length);
  const distance = T.MathUtils.clamp(
    length,
    Math.abs(upper - lower) + 1e-4,
    (upper + lower) * 0.999,
  );
  bend.subVectors(knee, hip);
  bend.addScaledVector(direction, -bend.dot(direction));
  if (bend.lengthSq() < 1e-10) return;
  bend.normalize();
  const along = (upper * upper - lower * lower + distance * distance) / (2 * distance);
  nextKnee
    .copy(hip)
    .addScaledVector(direction, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, upper * upper - along * along)));
  aim(leg.hip, from.subVectors(knee, hip), to.subVectors(nextKnee, hip));
  ankle.setFromMatrixPosition(leg.ankle.matrixWorld);
  target.copy(hip).addScaledVector(direction, distance);
  aim(leg.knee, from.subVectors(ankle, nextKnee), to.subVectors(target, nextKnee));
  leg.ankle.quaternion.copy(
    leg.ankle.parent!.getWorldQuaternion(parent).invert().multiply(footRotation),
  );
  leg.ankle.updateWorldMatrix(false, true);
}

/** Runs after the mixer: sets both feet on the map under them, or eases the jump pose. */
export function placeFeet(
  feet: FootPlacement,
  root: T.Object3D,
  speed: number,
  airborne: boolean,
  dt: number,
) {
  const active = !!feet.ground && !airborne;
  feet.weight = T.MathUtils.damp(
    feet.weight,
    active ? footPlacementWeight(speed) : 0,
    airborne ? 30 : 12,
    dt,
  );
  feet.air = T.MathUtils.damp(feet.air, airborne ? feet.airExtension : 0, 16, dt);
  if (feet.weight < 0.001 && feet.air < 0.001) {
    feet.drop = 0;
    for (const leg of feet.legs) leg.offset = 0;
    return;
  }
  feet.posed = true;
  feet.pose.position.copy(feet.pelvis.position);
  feet.legs.forEach((leg, i) => {
    feet.pose.rotations[i * 3]!.copy(leg.hip.quaternion);
    feet.pose.rotations[i * 3 + 1]!.copy(leg.knee.quaternion);
    feet.pose.rotations[i * 3 + 2]!.copy(leg.ankle.quaternion);
  });
  feet.pelvis.updateWorldMatrix(true, true);
  origin.setFromMatrixPosition(root.matrixWorld);

  let drop = 0;
  for (const leg of feet.legs) {
    let offset = 0;
    sampled.copy(up);
    if (active) {
      ankle.setFromMatrixPosition(leg.ankle.matrixWorld);
      const ball = leg.ankle.children[0];
      if (ball) ankle.lerp(toe.setFromMatrixPosition(ball.matrixWorld), MID_FOOT);
      const height = feet.ground!.floor(
        ankle.x,
        ankle.z,
        origin.y + REACH,
        origin.y - REACH,
        sampled,
      );
      if (Number.isFinite(height)) offset = height - origin.y;
      else sampled.copy(up);
    }
    leg.offset = T.MathUtils.damp(leg.offset, offset, 18, dt);
    leg.normal.lerp(sampled, 1 - Math.exp(-18 * dt)).normalize();
    drop = Math.min(drop, leg.offset);
  }
  feet.drop = Math.max(drop, -feet.maxDrop) * feet.weight;

  const goals = feet.legs.map((leg) =>
    new T.Vector3().setFromMatrixPosition(leg.ankle.matrixWorld),
  );
  if (feet.drop < 0) {
    const pelvis = feet.pelvis;
    from.setFromMatrixPosition(pelvis.matrixWorld);
    from.y += feet.drop;
    pelvis.position.copy(pelvis.parent!.worldToLocal(from));
    pelvis.updateWorldMatrix(false, true);
  }
  feet.legs.forEach((leg, i) => {
    const goal = goals[i]!;
    const lift = Math.max(0, goal.y - origin.y - ANKLE_HEIGHT);
    goal.y += leg.offset * feet.weight - lift * feet.air;
    solveLeg(leg, goal);
    // a foot in mid-stride keeps the clip's angle
    const planted = feet.weight * (1 - T.MathUtils.clamp(lift / 0.15, 0, 1));
    const angle = Math.min(up.angleTo(leg.normal), MAX_TILT) * planted;
    if (angle < 0.001) return;
    direction.crossVectors(up, leg.normal).normalize();
    leg.ankle.getWorldQuaternion(world).premultiply(turn.setFromAxisAngle(direction, angle));
    leg.ankle.quaternion.copy(
      leg.ankle.parent!.getWorldQuaternion(parent).invert().multiply(world),
    );
    leg.ankle.updateWorldMatrix(false, true);
  });
}
