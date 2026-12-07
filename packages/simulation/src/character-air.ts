import { blend, createBlendSpace, type CharacterMotion } from "./character-locomotion";
import { SOURCE_UNIT } from "./physics";

export type CharacterAir = {
  air: number;
  fall: boolean;
  land: number | null;
  height: number;
  spring: number;
  velocity: number;
  cut: boolean;
};
export type CharacterAirSample = { name: string; weight: number; progress: number };
export type CharacterAirPose = {
  ground: number;
  samples: CharacterAirSample[];
  additive: CharacterAirSample[];
};
export type CharacterFamily = "rifle" | "pistol" | "knife";

const jumpSeconds = 0.4,
  finishing = 0.3,
  additiveBlend = 0.2,
  settled = 1,
  omega = 2 * Math.PI * 5;
const space = (prefix: string, r: number) =>
  createBlendSpace(
    [
      [0, 0, `${prefix}stand`, 0],
      [r, 0, `${prefix}n`, 0],
      [0, -r, `${prefix}e`, 0],
      [-r, 0, `${prefix}s`, 0],
      [0, r, `${prefix}w`, 0],
    ],
    [0, 4, 1, 3, 4, 0, 3, 0, 2, 2, 0, 1],
    [3, 4, 1, 2, 3],
  );
const jumpSpaces = [space("jump_", 225), space("jump_crouch_", 96)];
const inairSpaces = [space("inair_", 225), space("inair_crouch_", 96)];
type Key = readonly [x: number, y: number, slopeIn: number, slopeOut: number];
const heightBlend: Key[] = [
  [10, 0, 0, 1.666667],
  [40, 50, 1.666667, 0],
];
const standHold: Key[] = [
  [0, 1, 0, 0],
  [5.81295, 1, 0, -0.022631],
  [50, 0, -0.022631, 0],
];
const crouchHold: Key[] = [
  [2.54, 1, 0, -0.046243],
  [4.27, 0.92, -0.025335, -0.025335],
  [9.25, 0.83, -0.018072, -0.02707],
  [15.53, 0.66, -0.02707, -0.019147],
  [50, 0, -0.019147, 0],
];

export function evaluateCurve(keys: readonly Key[], x: number) {
  if (!(x > keys[0][0])) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1, m1] = keys[i];
    if (x > x1) continue;
    const [x0, y0, , m0] = keys[i - 1],
      h = x1 - x0,
      u = (x - x0) / h,
      u2 = u * u,
      u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * y0 +
      (u3 - 2 * u2 + u) * h * m0 +
      (-2 * u3 + 3 * u2) * y1 +
      (u3 - u2) * h * m1
    );
  }
  return keys[keys.length - 1][1];
}

export function createCharacterAir(): CharacterAir {
  return { air: 0, fall: false, land: null, height: 0, spring: 50, velocity: 0, cut: false };
}

export function resetCharacterAir(state: CharacterAir) {
  Object.assign(state, createCharacterAir());
}

/** Inches between the feet and the supporting floor, capped past the graph's last curve key. */
export function characterAirHeight(
  collision: {
    support(x: number, z: number, ceiling: number, bottom: number, radius?: number): number;
  },
  x: number,
  y: number,
  z: number,
  radius: number,
) {
  const floor = collision.support(x, z, y, y - 50 * SOURCE_UNIT, radius);
  return Number.isFinite(floor) ? Math.max(0, (y - floor) / SOURCE_UNIT) : 50;
}

function inAirSeconds(state: CharacterAir, timeline: number) {
  return state.fall ? timeline : timeline - jumpSeconds;
}

/** One fixed step of the InAir state machine and its 5 Hz critically damped height spring. */
export function stepCharacterAir(
  state: CharacterAir,
  dt: number,
  airborne: boolean,
  jumped: boolean,
  height: number,
  idle: boolean,
) {
  if (airborne) {
    if (state.air === 0 || state.land !== null) {
      resetCharacterAir(state);
      state.fall = !jumped;
    }
    state.air += dt;
    state.height = height;
  } else {
    if (state.air === 0) return;
    state.land = state.land === null ? 0 : state.land + dt;
    state.height = 0;
    if (!idle) state.cut = true;
    if (state.land >= settled) {
      resetCharacterAir(state);
      return;
    }
  }
  if (inAirSeconds(state, state.air + (state.land ?? 0)) < 0) return;
  const target = evaluateCurve(heightBlend, state.height),
    error = state.spring - target,
    k = state.velocity + omega * error,
    decay = Math.exp(-omega * dt);
  state.spring = target + (error + k * dt) * decay;
  state.velocity = (state.velocity - omega * k * dt) * decay;
}

function directional(
  spaces: typeof jumpSpaces,
  x: number,
  y: number,
  crouch: number,
): CharacterMotion[] {
  const output: CharacterMotion[] = [];
  if (crouch < 1) blend(spaces[0], x, y, 1 - crouch, output);
  if (crouch > 0) blend(spaces[1], x, y, crouch, output);
  return output;
}

/** Installed worldmodel_locomotion InAir state and worldmodel BodyAdditives jump states,
 * with the same velocity inputs as characterLocomotion. Durations come from the caller's clips. */
export function characterAirPose(
  state: CharacterAir,
  speed: number,
  moveX: number,
  moveZ: number,
  crouch: number,
  family: CharacterFamily,
  duration: (name: string) => number,
): CharacterAirPose {
  const pose: CharacterAirPose = { ground: 1, samples: [], additive: [] };
  if (state.air === 0) return pose;
  const length = Math.hypot(moveX, moveZ),
    scale = length > 0.01 ? Math.max(0, speed) / (length * SOURCE_UNIT) : 0,
    x = moveZ * scale,
    y = -moveX * scale;
  const c = Math.max(0, Math.min(1, crouch)),
    timeline = state.air + (state.land ?? 0),
    entered = Math.min(1, state.air / (state.fall ? 0.3 : 0.1));
  let weight = entered;
  if (state.land !== null) {
    const touchdown = inAirSeconds(state, state.air);
    weight *= Math.max(0, 1 - state.land / (touchdown >= finishing ? 0.05 : 0.2));
  }
  pose.ground = 1 - weight;
  const push = (samples: CharacterMotion[], scale: number, progress: (name: string) => number) => {
    for (const sample of samples)
      if (sample.weight * scale > 0)
        pose.samples.push({
          name: sample.name,
          weight: sample.weight * scale,
          progress: progress(sample.name),
        });
  };
  const suffix = (samples: CharacterMotion[], tail: string) => {
    for (const sample of samples) sample.name += tail;
    return samples;
  };
  const inAir = inAirSeconds(state, timeline);
  if (weight > 0 && inAir < 0)
    push(suffix(directional(jumpSpaces, x, y, c), `_${family}`), weight, (name) =>
      Math.min(1, timeline / duration(name)),
    );
  else if (weight > 0) {
    const loop = Math.max(0, Math.min(1, (state.spring - 10) / 40));
    push(suffix(directional(inairSpaces, x, y, c), `_${family}`), weight * loop, (name) => {
      const length = duration(name);
      return ((inAir * 0.5) % length) / length;
    });
    const stand = evaluateCurve(standHold, state.height),
      crouched = evaluateCurve(crouchHold, state.height);
    push(
      suffix(directional(inairSpaces, x, y, c), `_${family}@held`),
      weight * (1 - loop),
      (name) => (name.includes("_crouch_") ? crouched : stand),
    );
  }
  if (state.cut) return pose;
  const variant = (kind: "start" | "land") =>
    `jump_additive_${c >= 0.5 ? "crouch_" : ""}${kind}${family === "knife" ? "" : `_${family}`}`;
  const start = variant("start"),
    land = variant("land"),
    ramp = Math.min(1, state.air / additiveBlend);
  const fade = state.land === null ? 1 : Math.max(0, 1 - state.land / additiveBlend);
  if (ramp * fade > 0)
    pose.additive.push({
      name: start,
      weight: ramp * fade,
      progress: Math.min(1, timeline / duration(start)),
    });
  if (state.land !== null && state.land > 0 && state.land < duration(land))
    pose.additive.push({
      name: land,
      weight: Math.min(1, state.land / additiveBlend),
      progress: state.land / duration(land),
    });
  return pose;
}
