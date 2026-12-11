import * as T from "three";
import { accuracyParameters } from "./accuracy";
import { assetFetch, assetUrl } from "./asset-url";
import type { MuzzleAttachment } from "./weapon-motion";

// CS2's particle runtime for particles/unified_weapon_fx, ported from ValveResourceFormat's simulation.
// Coverage, sources and the remaining approximations are in packages/assets/public/effects/muzzle/README.md.

type Input = number | number[] | Record<string, any> | undefined;
type Operator = Record<string, any> & { _class: string };
type SystemDef = {
  group: number;
  max: number;
  behavior: number;
  pre: Operator[];
  emit: Operator[];
  init: Operator[];
  op: Operator[];
  force: Operator[];
  render: Operator[];
  children: { name: string; delay: number; disabled: boolean; endCap?: boolean }[];
  configs: Record<string, Record<string, number[]>>;
  initial?: number;
  maxSimTime?: number;
  minSimTime?: number;
  minFrames?: number;
  maxTimeStep?: number;
  minTimeStep?: number;
};
type EffectRef = { system: string; config: string | null; attachment: string; follow: boolean };
type Atlas = { file: string; cols: number; rows: number; sequences: number[][]; clamp: boolean[] };
type FlashData = {
  weapons: Record<
    string,
    {
      world: EffectRef;
      view: EffectRef;
      ironsight?: EffectRef;
      worldAlt?: EffectRef;
      viewAlt?: EffectRef;
    }
  >;
  attachments: Record<string, Record<string, MuzzleAttachment>>;
  systems: Record<string, SystemDef>;
  textures: Record<string, Atlas>;
};
export type FlashKind = "world" | "view" | "ironsight";

// particle attributes, numbered as in Source 2
const POSITION = 0,
  LIFE = 1,
  PREVIOUS = 2,
  RADIUS = 3,
  ROLL = 4,
  ROLL_SPEED = 5,
  COLOR = 6,
  ALPHA = 7,
  CREATION = 8,
  SEQUENCE = 9,
  TRAIL = 10,
  YAW = 12,
  SEQUENCE2 = 13,
  ALPHA2 = 16,
  SCRATCH_VECTOR = 17,
  PITCH = 20,
  NORMAL = 21,
  FORCE_SCALE = 34,
  FRAME = 38;
const FIELDS = 48;
const ANGLES = new Set([ROLL, YAW, PITCH, ROLL_SPEED]);
// the first step's previous step, which the velocity initializers scale by
const FIRST_FRAME_STEP = 0.05;
// CS2's particle detail level when particle detail is high
const DETAIL_LEVEL = 2;
const EPSILON = 1.1920929e-7;

// Source's lattice value noise (ValveResourceFormat Particles/Utils/Noise.cs)
const rotl = (k: number, n: number) => ((k << n) | (k >>> (32 - n))) >>> 0;
function hashScalar(x: number, y: number, z: number) {
  const index = (x + (y << 10) + (z << 20)) | 0;
  let k = (Math.imul(index, 0xcc9e2d51) >>> 0) & 0x7fffffff;
  k = (Math.imul(rotl(k, 15), 0x1b873593) >>> 0) & 0x7fffffff;
  const h = (Math.imul(rotl(k, 13), 5) + 0xe6546b64) | 0;
  const mixed = (h ^ (h >> 16)) & 0x7fffffff;
  const scaled = Math.imul(mixed, 0x04b2ae35);
  return ((scaled ^ (scaled >> 16)) & 0xffff) / 65535;
}
function hashVector(x: number, y: number, z: number, out: Float64Array, offset: number) {
  const index = (x + (y << 10) + (z << 20)) | 0;
  let k = (Math.imul(index, 0xcc9e2d51) >>> 0) & 0x7fffffff;
  k = (Math.imul(rotl(k, 15), 0x1b873593) >>> 0) & 0x7fffffff;
  k = rotl(k, 13) & 0x7fffffff;
  let mixed = Math.imul(k, 0x04b2ae35);
  mixed ^= mixed >> 16;
  out[offset] = (mixed & 255) * (2 / 255) - 1;
  out[offset + 1] = ((mixed >> 8) & 255) * (2 / 255) - 1;
  out[offset + 2] = ((mixed >> 16) & 255) * (2 / 255) - 1;
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const saturate = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function value3D(x: number, y: number, z: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const fx = x - ix,
    fy = y - iy,
    fz = z - iz;
  const c00 = lerp(hashScalar(ix, iy, iz), hashScalar(ix + 1, iy, iz), fx);
  const c10 = lerp(hashScalar(ix, iy + 1, iz), hashScalar(ix + 1, iy + 1, iz), fx);
  const c01 = lerp(hashScalar(ix, iy, iz + 1), hashScalar(ix + 1, iy, iz + 1), fx);
  const c11 = lerp(hashScalar(ix, iy + 1, iz + 1), hashScalar(ix + 1, iy + 1, iz + 1), fx);
  return (lerp(lerp(c00, c10, fy), lerp(c01, c11, fy), fz) - 0.5) * 2;
}
const corners = new Float64Array(24);
function valueVector3(x: number, y: number, z: number, out: T.Vector3) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const fx = x - ix,
    fy = y - iy,
    fz = z - iz;
  for (let c = 0; c < 8; c++)
    hashVector(ix + (c & 1), iy + ((c >> 1) & 1), iz + (c >> 2), corners, c * 3);
  const at = (axis: number) => {
    const c = (i: number) => corners[i * 3 + axis]!;
    return lerp(
      lerp(lerp(c(0), c(1), fx), lerp(c(2), c(3), fx), fy),
      lerp(lerp(c(4), c(5), fx), lerp(c(6), c(7), fx), fy),
      fz,
    );
  };
  return out.set(at(0), at(1), at(2));
}

// per particle draws: one stream per input, keyed by the particle id, as the CONSTANT random mode reads them
const inputKeys = new WeakMap<object, number>();
let nextInputKey = 1;
function inputKey(input: object) {
  let key = inputKeys.get(input);
  if (key === undefined) inputKeys.set(input, (key = nextInputKey++ * 0x9e3779b1));
  return key;
}
function mix32(h: number) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
const draw = (seed: number, key: number, id: number) =>
  mix32(mix32(seed ^ key) + Math.imul(id + 1, 0x27d4eb2f)) / 4294967296;
const random = Math.random;
function unitBall(out: T.Vector3) {
  let length: number;
  do {
    out.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
    length = out.lengthSq();
  } while (length > 1);
  return Math.sqrt(length);
}
const powQuarter = (x: number, exponent: number) =>
  Math.pow(x, Math.trunc(T.MathUtils.clamp(exponent, -255, 255) * 4) * 0.25);

function bias(x: number, b: number) {
  if (b <= 0) return 0;
  if (b >= 1) return 1;
  return x / ((1 - x) * (1 / b - 2) + 1);
}
function biasFromParameter(x: number, parameter: number, type: string | undefined) {
  if (type === "PF_BIAS_TYPE_EXPONENTIAL") {
    const exponent = parameter >= 0 ? 1 - saturate(parameter) : 20 - saturate(parameter + 1) * 19;
    if (exponent <= 0) return 1;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return Math.pow(x, Math.min(exponent, 20));
  }
  if (type && type !== "PF_BIAS_TYPE_STANDARD" && type !== "PF_BIAS_TYPE_GAIN") return 0;
  const b = saturate((parameter + 1) * 0.5);
  if (b <= 0) return 0;
  if (b >= 1) return 1;
  if (type === "PF_BIAS_TYPE_GAIN")
    return x < 0.5 ? bias(x + x, b) * 0.5 : 1 - bias(2 - x - x, b) * 0.5;
  return bias(x, b);
}

// Source 2 piecewise curves: keys [x, y, slope in, slope out, tangent in, tangent out] and a clamping domain
type Curve = { keys: (number | string)[][]; domain: number[] };
type Slopes = { x: number[]; y: number[]; incoming: number[]; outgoing: number[] };
const curveSlopes = new WeakMap<Curve, Slopes>();
function slopesOf(curve: Curve) {
  let slopes = curveSlopes.get(curve);
  if (slopes) return slopes;
  const x: number[] = [],
    y: number[] = [],
    incoming: number[] = [],
    outgoing: number[] = [];
  curve.keys.forEach((key, i) => {
    x.push(i > 0 ? Math.max(key[0] as number, x[i - 1]! + 0.0001) : (key[0] as number));
    y.push(key[1] as number);
    incoming.push(key[2] as number);
    outgoing.push(key[3] as number);
  });
  const last = x.length - 1;
  for (let i = 0; i <= last; i++) {
    let dxPrevious = 0,
      dyPrevious = 0,
      slopePrevious = 0,
      dxNext = 0,
      dyNext = 0,
      slopeNext = 0,
      central = 0;
    if (i > 0) {
      dyPrevious = y[i]! - y[i - 1]!;
      dxPrevious = x[i]! - x[i - 1]!;
      slopePrevious = dyPrevious / dxPrevious;
    }
    if (i < last) {
      if (i > 0) central = (y[i + 1]! - y[i - 1]!) / (x[i + 1]! - x[i - 1]!);
      dyNext = y[i + 1]! - y[i]!;
      dxNext = x[i + 1]! - x[i]!;
      slopeNext = dyNext / dxNext;
    } else if (i > 0) central = slopePrevious;
    if (i === 0) central = slopeNext;
    const tangentIn = curve.keys[i]![4] as string,
      tangentOut = curve.keys[i]![5] as string;
    const sine = (dx: number, steep: boolean) =>
      (dx === 0 ? 1 : 1 / dx) * (steep ? 1.60305 : 0.0413377);
    incoming[i] =
      tangentIn === "LINEAR"
        ? slopePrevious
        : tangentIn === "FREE"
          ? incoming[i]!
          : tangentIn === "SINE"
            ? -sine(dxPrevious, dyPrevious <= 0)
            : tangentIn === "MIRROR" || tangentIn === "FLAT"
              ? 0
              : central;
    outgoing[i] =
      tangentOut === "LINEAR"
        ? slopeNext
        : tangentOut === "FREE"
          ? outgoing[i]!
          : tangentOut === "MIRROR"
            ? incoming[i]!
            : tangentOut === "SINE"
              ? sine(dxNext, dyNext > 0)
              : tangentOut === "FLAT"
                ? 0
                : central;
    if (tangentIn === "MIRROR") incoming[i] = outgoing[i]!;
  }
  curveSlopes.set(curve, (slopes = { x, y, incoming, outgoing }));
  return slopes;
}
function evaluateCurve(curve: Curve, value: number, looped: boolean) {
  const { x, y, incoming, outgoing } = slopesOf(curve);
  if (x.length < 2) return 0;
  const [, minY, maxX, maxY] = curve.domain as [number, number, number, number];
  if (looped && maxX !== 0) value = (value / maxX - Math.floor(value / maxX)) * maxX;
  let end = 1;
  while (end < x.length - 1 && x[end]! < value) end++;
  const start = end - 1;
  const dx = x[end]! - x[start]!;
  const t = saturate(dx !== 0 ? (value - x[start]!) / dx : value - x[start]!);
  const t2 = t * t,
    t3 = t2 * t;
  const v =
    (2 * t3 - 3 * t2 + 1) * y[start]! +
    (t3 - 2 * t2 + t) * outgoing[start]! * dx +
    (-2 * t3 + 3 * t2) * y[end]! +
    (t3 - t2) * incoming[end]! * dx;
  return Math.min(Math.max(v, minY), maxY);
}

function mapping(v: Record<string, any>, value: number) {
  switch (v.nMapType) {
    case "PF_MAP_TYPE_MULT":
      return value * (v.flMultFactor ?? 1);
    case "PF_MAP_TYPE_REMAP":
    case "PF_MAP_TYPE_REMAP_BIASED": {
      const i0 = v.flInput0 ?? 0,
        i1 = v.flInput1 ?? 1,
        o0 = v.flOutput0 ?? 0,
        o1 = v.flOutput1 ?? 1;
      let t = i1 === i0 ? (i0 <= value ? 1 : 0) : (value - i0) / (i1 - i0);
      if (v.nMapType === "PF_MAP_TYPE_REMAP_BIASED")
        t = biasFromParameter(Math.min(t, 1), v.flBiasParameter ?? 0, v.nBiasType);
      return T.MathUtils.clamp(lerp(o0, o1, t), Math.min(o0, o1), Math.max(o0, o1));
    }
    case "PF_MAP_TYPE_CURVE":
      return v.curve ? evaluateCurve(v.curve, value, v.nInputMode === "PF_INPUT_MODE_LOOPED") : 0;
    case "PF_MAP_TYPE_NOTCHED": {
      const a = v.flNotchedRangeMin ?? 0,
        b = v.flNotchedRangeMax ?? 1;
      return value >= Math.min(a, b) && value <= Math.max(a, b)
        ? (v.flNotchedOutputInside ?? 1)
        : (v.flNotchedOutputOutside ?? 0);
    }
    default:
      return value;
  }
}

type Particle = {
  id: number;
  slot: number;
  f: Float64Array;
  initial: Float64Array;
  position: T.Vector3;
  previous: T.Vector3;
  color: T.Vector3;
  initialColor: T.Vector3;
  scratch: T.Vector3;
  normal: T.Vector3;
  vectors: Map<number, T.Vector3>;
  previousWritten: boolean;
  dead: boolean;
};
type System = {
  def: SystemDef;
  effect: Effect;
  children: System[];
  held: boolean;
  age: number;
  firstFrame: boolean;
  preSimFrames: number;
  currentStep: number;
  previousStep: number;
  stepStartAge: number;
  particles: Particle[];
  created: number;
  emitters: { computed: boolean; remaining: number }[];
  stopped: boolean;
  seed: number;
  state: Map<object, any>;
  initializing: boolean;
};
type Effect = {
  anchor: T.Matrix4;
  follow?: (out: T.Matrix4) => boolean;
  placed: boolean;
  // scene units per Source inch, and the map from the simulation space (world axes, inches) to the scene
  scale: number;
  space: T.Matrix4;
  inverse: T.Matrix4;
  base: T.Matrix4;
  cps: (T.Matrix4 | undefined)[];
  previous0: T.Matrix4;
  frameTime: number;
  root: System;
  systems: System[];
};

// Source's x forward, y left, z up as three's -z, -x, y
const sourceAxes = new T.Matrix4().set(0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 1);
const identity = new T.Matrix4();
const v1 = new T.Vector3();
const v2 = new T.Vector3();
const v3 = new T.Vector3();
const v4 = new T.Vector3();
const m1 = new T.Matrix4();
const m2 = new T.Matrix4();
const q1 = new T.Quaternion();

function cp(system: System, n: number) {
  return system.effect.cps[n];
}
function cpPosition(system: System, n: number, out: T.Vector3, fallback = 0) {
  const matrix = cp(system, n);
  return matrix ? out.setFromMatrixPosition(matrix) : out.setScalar(fallback);
}
function cpTransform(system: System, n: number) {
  return cp(system, n) ?? identity;
}
// a direction through a matrix's rotation, keeping its length
function rotate(matrix: T.Matrix4, out: T.Vector3) {
  const e = matrix.elements;
  const x = out.x,
    y = out.y,
    z = out.z;
  return out.set(
    e[0]! * x + e[4]! * y + e[8]! * z,
    e[1]! * x + e[5]! * y + e[9]! * z,
    e[2]! * x + e[6]! * y + e[10]! * z,
  );
}
const rotateByCp = (system: System, n: number, out: T.Vector3) =>
  rotate(cpTransform(system, n), out);
function ageOf(system: System, p: Particle) {
  return system.age - p.f[CREATION]!;
}

// CParticleFloatInput
function num(input: Input, system: System, p?: Particle, fallback = 0): number {
  if (input === undefined || input === null) return fallback;
  if (typeof input === "number") return input;
  if (Array.isArray(input)) return input[0] ?? fallback;
  const v = input as Record<string, any>;
  switch (v.nType) {
    case undefined:
    case "PF_TYPE_LITERAL":
      return v.flLiteralValue ?? 0;
    case "PF_TYPE_RANDOM_UNIFORM":
    case "PF_TYPE_RANDOM_BIASED": {
      const key = inputKey(v);
      const varying = v.nRandomMode === "PF_RANDOM_MODE_VARYING";
      const id = p ? p.id : 0;
      let x = varying ? random() : draw(system.seed, key, id);
      const sign = v.bHasRandomSignFlip
        ? varying
          ? random()
          : draw(system.seed, key + 37, id)
        : 1;
      if (v.nType === "PF_TYPE_RANDOM_BIASED")
        x = biasFromParameter(Math.min(1, x), v.flBiasParameter ?? 0, v.nBiasType);
      const min = v.flRandomMin ?? 0,
        max = v.flRandomMax ?? 1;
      const value = T.MathUtils.clamp(lerp(min, max, x), Math.min(min, max), Math.max(min, max));
      return sign < 0.5 ? -value : value;
    }
    case "PF_TYPE_CONTROL_POINT_COMPONENT":
      return mapping(
        v,
        cpPosition(system, v.nControlPoint ?? 0, v1).getComponent(v.nVectorComponent ?? 0),
      );
    case "PF_TYPE_PARTICLE_DETAIL_LEVEL":
      return v[`flLOD${DETAIL_LEVEL}`] ?? 0;
    case "PF_TYPE_COLLECTION_AGE":
      return mapping(v, system.age);
    case "PF_TYPE_PARTICLE_AGE":
      return mapping(v, p ? ageOf(system, p) : 0);
    case "PF_TYPE_PARTICLE_AGE_NORMALIZED": {
      if (!p) return mapping(v, 0);
      const life = p.f[LIFE]!;
      return mapping(v, life <= 0 ? 0 : ageOf(system, p) / life);
    }
    case "PF_TYPE_PARTICLE_FLOAT":
      return mapping(v, p ? p.f[v.nScalarAttribute ?? RADIUS]! : 0);
    case "PF_TYPE_PARTICLE_INITIAL_FLOAT":
      return mapping(v, p ? p.initial[v.nScalarAttribute ?? RADIUS]! : 0);
    case "PF_TYPE_PARTICLE_NUMBER":
      return mapping(v, p ? (system.initializing ? p.id : p.slot) : 0);
    case "PF_TYPE_PARTICLE_NUMBER_NORMALIZED": {
      const divisor =
        system.def.behavior >= 12
          ? Math.max(system.particles.length - 1, 1)
          : Math.max(system.particles.length, 1);
      return mapping(v, p ? p.slot / divisor : 0);
    }
    case "PF_TYPE_PARTICLE_SPEED":
      return mapping(
        v,
        p && system.currentStep > 0 ? p.position.distanceTo(p.previous) / system.currentStep : 0,
      );
    default:
      return v.flLiteralValue ?? 0;
  }
}

function vectorField(p: Particle, field: number): T.Vector3 {
  switch (field) {
    case POSITION:
      return p.position;
    case PREVIOUS:
      return p.previous;
    case COLOR:
      return p.color;
    case SCRATCH_VECTOR:
      return p.scratch;
    case NORMAL:
      return p.normal;
  }
  let v = p.vectors.get(field);
  if (!v) p.vectors.set(field, (v = new T.Vector3()));
  return v;
}
const isVectorField = (field: number) =>
  [POSITION, PREVIOUS, COLOR, 15, SCRATCH_VECTOR, NORMAL, 22, 30].includes(field);

// CParticleCollectionVecInput
function vec(input: Input, system: System, p: Particle | undefined, out: T.Vector3, fallback = 0) {
  if (input === undefined || input === null) return out.setScalar(fallback);
  if (typeof input === "number") return out.setScalar(input);
  if (Array.isArray(input)) return out.set(input[0] ?? 0, input[1] ?? 0, input[2] ?? 0);
  const v = input as Record<string, any>;
  switch (v.nType) {
    case "PVEC_TYPE_LITERAL_COLOR": {
      const c = v.LiteralColor ?? [0, 0, 0];
      return out.set(c[0] / 255, c[1] / 255, c[2] / 255);
    }
    case "PVEC_TYPE_PARTICLE_VECTOR": {
      if (!p) return out.set(0, 0, 0);
      out.copy(vectorField(p, v.nVectorAttribute ?? COLOR));
      const scale = v.vVectorAttributeScale as number[] | undefined;
      return scale ? out.multiply(v4.fromArray(scale)) : out;
    }
    case "PVEC_TYPE_FLOAT_COMPONENTS":
      return out.set(
        num(v.FloatComponentX, system, p),
        num(v.FloatComponentY, system, p),
        num(v.FloatComponentZ, system, p),
      );
    case "PVEC_TYPE_FLOAT_INTERP_CLAMPED": {
      const i0 = v.flInterpInput0 ?? 0,
        i1 = v.flInterpInput1 ?? 1;
      const t = saturate((num(v.FloatInterp, system, p) - i0) / (i1 - i0 || 1));
      const a = v.vInterpOutput0 ?? [0, 0, 0],
        b = v.vInterpOutput1 ?? [1, 1, 1];
      return out.set(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t));
    }
    case "PVEC_TYPE_CP_VALUE": {
      cpPosition(system, v.nControlPoint ?? 0, out);
      const scale = v.vCPValueScale as number[] | undefined;
      return scale ? out.multiply(v4.fromArray(scale)) : out;
    }
    default: {
      const literal = v.vLiteralValue as number[] | undefined;
      return literal ? out.fromArray(literal) : out.set(0, 0, 0);
    }
  }
}
function randomBetween(min: T.Vector3, max: T.Vector3, out: T.Vector3) {
  return out.set(
    lerp(min.x, max.x, random()),
    lerp(min.y, max.y, random()),
    lerp(min.z, max.z, random()),
  );
}

function applySet(
  method: string | undefined,
  value: number,
  initial: number,
  current: number,
  dt: number,
) {
  switch (method) {
    case "PARTICLE_SET_SCALE_INITIAL_VALUE":
      return value * initial;
    case "PARTICLE_SET_ADD_TO_INITIAL_VALUE":
      return value + initial;
    case "PARTICLE_SET_SCALE_CURRENT_VALUE":
      return value * current;
    case "PARTICLE_SET_ADD_TO_CURRENT_VALUE":
      return value + current;
    case "PARTICLE_SET_RAMP_CURRENT_VALUE":
      return current + value * dt;
    default:
      return value;
  }
}
function setRange(field: number): [number, number] {
  if (field === ALPHA || field === ALPHA2) return [0, 1];
  if (field === RADIUS || field === TRAIL) return [0, Infinity];
  return [-Infinity, Infinity];
}
const scalesByMethod = (method: string | undefined) =>
  method === "PARTICLE_SET_SCALE_INITIAL_VALUE" || method === "PARTICLE_SET_SCALE_CURRENT_VALUE";

// Source's QAngle (pitch, yaw, roll in degrees) as a rotation
function angleMatrix(pitch: number, yaw: number, roll: number, out: T.Matrix4) {
  const [sp, cp_] = [Math.sin(T.MathUtils.degToRad(pitch)), Math.cos(T.MathUtils.degToRad(pitch))];
  const [sy, cy] = [Math.sin(T.MathUtils.degToRad(yaw)), Math.cos(T.MathUtils.degToRad(yaw))];
  const [sr, cr] = [Math.sin(T.MathUtils.degToRad(roll)), Math.cos(T.MathUtils.degToRad(roll))];
  return out.set(
    cp_ * cy,
    sr * sp * cy - cr * sy,
    cr * sp * cy + sr * sy,
    0,
    cp_ * sy,
    sr * sp * sy + cr * cy,
    cr * sp * sy - sr * cy,
    0,
    -sp,
    sr * cp_,
    cr * cp_,
    0,
    0,
    0,
    0,
    1,
  );
}

function newParticle(system: System, creation: number): Particle {
  const f = new Float64Array(FIELDS);
  f[LIFE] = 1;
  f[RADIUS] = 5;
  f[ALPHA] = 1;
  f[ALPHA2] = 1;
  f[TRAIL] = 0.1;
  f[FORCE_SCALE] = 1;
  f[CREATION] = creation;
  const p: Particle = {
    id: system.created++,
    slot: system.particles.length,
    f,
    initial: f,
    position: new T.Vector3(),
    previous: new T.Vector3(),
    color: new T.Vector3(1, 1, 1),
    initialColor: new T.Vector3(1, 1, 1),
    scratch: new T.Vector3(),
    normal: new T.Vector3(0, 0, 1),
    vectors: new Map(),
    previousWritten: false,
    dead: false,
  };
  f[11] = p.id;
  return p;
}

function initialize(system: System, run: Particle[]) {
  if (!run.length) return;
  system.initializing = true;
  for (const o of system.def.init) {
    switch (o._class) {
      case "C_INIT_CreateWithinSphereTransform": {
        const n = o.TransformInput?.nControlPoint ?? 0;
        const transform = cpTransform(system, n);
        const abs = (o.vecDistanceBiasAbs as number[] | undefined) ?? [0, 0, 0];
        for (const p of run) {
          const fraction = unitBall(v1);
          if (abs[0]) v1.x = Math.abs(v1.x);
          if (abs[1]) v1.y = Math.abs(v1.y);
          if (abs[2]) v1.z = Math.abs(v1.z);
          const b = vec(o.vecDistanceBias, system, p, v2, 1);
          const direction = v1.multiply(b);
          if (direction.lengthSq() > 0) direction.normalize();
          const biased = b.x !== 1 || b.y !== 1 || b.z !== 1 || abs.some((a) => a);
          if (o.bLocalCoords && biased) rotateByCp(system, n, direction);
          const distance = lerp(
            num(o.fRadiusMin, system, p),
            num(o.fRadiusMax, system, p),
            fraction,
          );
          v3.setFromMatrixPosition(transform).addScaledVector(direction, distance);
          p.position.copy(v3);
          if (!p.previousWritten) {
            const speed = lerp(
              num(o.fSpeedMin, system, p),
              num(o.fSpeedMax, system, p),
              powQuarter(random(), o.fSpeedRandExp ?? 1),
            );
            const local = randomBetween(
              vec(o.LocalCoordinateSystemSpeedMin, system, p, v2),
              vec(o.LocalCoordinateSystemSpeedMax, system, p, v4),
              v4,
            );
            rotateByCp(system, n, local);
            // the previous point trails the outward motion by one previous step
            p.previous
              .copy(v3)
              .addScaledVector(direction, -speed * system.previousStep)
              .addScaledVector(local, -system.previousStep);
            p.previousWritten = true;
          }
        }
        break;
      }
      case "C_INIT_CreateWithinBox": {
        const n = o.nControlPointNumber ?? 0;
        for (const p of run) {
          const box = randomBetween(vec(o.vecMin, system, p, v1), vec(o.vecMax, system, p, v2), v3);
          if (o.bLocalSpace) box.applyMatrix4(cpTransform(system, n));
          else box.add(cpPosition(system, n, v1));
          p.position.copy(box);
          if (!p.previousWritten) p.previous.copy(box);
          p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_RingWave": {
        const n = o.TransformInput?.nControlPoint ?? 0;
        const transform = cpTransform(system, n);
        const perOrbit = num(o.flParticlesPerOrbit, system, undefined, -1);
        for (const p of run) {
          const orbit = (system.state.get(o) ?? 0) + 1;
          system.state.set(o, orbit);
          const angle = o.bEvenDistribution
            ? orbit *
              ((Math.PI * 2) / Math.max(1, perOrbit === -1 ? system.particles.length : perOrbit))
            : orbit * random() * Math.PI * 2;
          const radius = num(o.flInitialRadius, system, p);
          unitBall(v2);
          v2.multiplyScalar(num(o.flThickness, system, p));
          angleMatrix(
            num(o.flPitch, system, p),
            num(o.flYaw, system, p),
            num(o.flRoll, system, p),
            m1,
          );
          const ring = rotate(m1, v1.set(radius * Math.cos(angle), radius * Math.sin(angle), 0));
          ring.add(v2).applyMatrix4(transform);
          p.position.copy(ring);
          const outward = v3.subVectors(ring, v4.setFromMatrixPosition(transform));
          if (outward.lengthSq() > 0) outward.normalize();
          const speed = lerp(
            num(o.flInitialSpeedMin, system, p),
            num(o.flInitialSpeedMax, system, p),
            random(),
          );
          if (!p.previousWritten) {
            p.previous.copy(ring).addScaledVector(outward, -speed * system.previousStep);
            if (o.bXYVelocityOnly !== false) p.previous.z = ring.z;
            p.previousWritten = true;
          }
        }
        break;
      }
      case "C_INIT_RandomSequence": {
        const min = o.nSequenceMin ?? 0,
          max = o.nSequenceMax ?? 0;
        if (o.bShuffle || o.bLinear) {
          let table = system.state.get(o) as { order: number[]; next: number } | undefined;
          const shuffle = (order: number[]) => {
            for (let i = order.length - 1; i > 0; i--) {
              const j = Math.floor(random() * (i + 1));
              [order[i], order[j]] = [order[j]!, order[i]!];
            }
          };
          if (!table) {
            table = { order: Array.from({ length: max - min + 1 }, (_, i) => min + i), next: 0 };
            if (o.bShuffle) shuffle(table.order);
            system.state.set(o, table);
          }
          for (const p of run) {
            if (table.next >= table.order.length) {
              if (o.bShuffle) shuffle(table.order);
              table.next = 0;
            }
            p.f[SEQUENCE] = table.order[table.next++]!;
          }
        } else for (const p of run) p.f[SEQUENCE] = min + Math.floor(random() * (max - min + 1));
        break;
      }
      case "C_INIT_RandomSecondSequence":
        for (const p of run)
          p.f[SEQUENCE2] =
            (o.nSequenceMin ?? 0) +
            Math.floor(random() * ((o.nSequenceMax ?? 0) - (o.nSequenceMin ?? 0) + 1));
        break;
      case "C_INIT_InitFloat":
      case "C_INIT_InitFloatCollection": {
        const field = o.nOutputField ?? RADIUS;
        const collection =
          o._class === "C_INIT_InitFloatCollection" ? num(o.InputValue, system) : 0;
        for (const p of run) {
          let value =
            o._class === "C_INIT_InitFloatCollection" ? collection : num(o.InputValue, system, p);
          if (ANGLES.has(field) && !scalesByMethod(o.nSetMethod))
            value = T.MathUtils.degToRad(value);
          const strength = num(o.InputStrength, system, p, 1);
          if (isVectorField(field)) {
            const target = vectorField(p, field);
            target.x = lerp(
              target.x,
              applySet(o.nSetMethod, value, target.x, target.x, system.currentStep),
              strength,
            );
          } else {
            const current = p.f[field]!;
            p.f[field] = lerp(
              current,
              applySet(o.nSetMethod, value, current, current, system.currentStep),
              strength,
            );
          }
        }
        break;
      }
      case "C_INIT_CreationNoise": {
        const field = o.nFieldOutput ?? RADIUS;
        const angle = field === ROLL || field === YAW || field === PITCH;
        const min = angle ? T.MathUtils.degToRad(o.flOutputMin ?? 0) : (o.flOutputMin ?? 0);
        const max = angle ? T.MathUtils.degToRad(o.flOutputMax ?? 1) : (o.flOutputMax ?? 1);
        const offsetLoc = (o.vecOffsetLoc as number[] | undefined) ?? [0, 0, 0];
        const scaleLoc = o.flNoiseScaleLoc ?? 0.001;
        const worldTime = performance.now() / 1000;
        for (const p of run) {
          const time =
            (p.f[CREATION]! + (o.flOffset ?? 0)) * (o.flNoiseScale ?? 0.1) +
            worldTime * 1000 * (o.flWorldTimeScale ?? 0);
          const noise = value3D(
            (p.position.x + offsetLoc[0]!) * scaleLoc + time,
            (p.position.y + offsetLoc[1]!) * scaleLoc + time,
            (p.position.z + offsetLoc[2]!) * scaleLoc + time,
          );
          let value = mapToRange(noise, !!o.bAbsVal, !!o.bAbsValInv, min, max);
          if (field === ALPHA || field === ALPHA2) value = saturate(value);
          p.f[field] = value;
        }
        break;
      }
      case "C_INIT_AgeNoise": {
        const offsetLoc = (o.vecOffsetLoc as number[] | undefined) ?? [0, 0, 0];
        const scaleLoc = o.flNoiseScaleLoc ?? 1;
        for (const p of run) {
          const time = (p.f[CREATION]! + (o.flOffset ?? 0)) * (o.flNoiseScale ?? 1);
          const noise = value3D(
            (p.position.x + offsetLoc[0]!) * scaleLoc + time,
            (p.position.y + offsetLoc[1]!) * scaleLoc + time,
            (p.position.z + offsetLoc[2]!) * scaleLoc + time,
          );
          const fraction = saturate(
            mapToRange(noise, !!o.bAbsVal, !!o.bAbsValInv, o.flAgeMin ?? 0, o.flAgeMax ?? 1),
          );
          p.f[CREATION] = p.f[CREATION]! - fraction * p.f[LIFE]!;
        }
        break;
      }
      case "C_INIT_InitialVelocityNoise": {
        const absolute = (o.vecAbsVal as number[] | undefined) ?? [0, 0, 0];
        for (const p of run) {
          const offsetLoc = vec(o.vecOffsetLoc, system, p, v1);
          const scaleLoc = num(o.flNoiseScaleLoc, system, p, 0.01);
          const time =
            (p.f[CREATION]! + num(o.flOffset, system, p)) * num(o.flNoiseScale, system, p, 1);
          const sx = (p.position.x + offsetLoc.x) * scaleLoc + time,
            sy = (p.position.y + offsetLoc.y) * scaleLoc + time,
            sz = (p.position.z + offsetLoc.z) * scaleLoc + time;
          const noise = [
            value3D(sx, sy, sz),
            value3D(sx + 100000.5, sy + 300000.25, sz + 9000001),
            value3D(sx + 110000.25, sy + 310000.75, sz + 9100000),
          ];
          const min = vec(o.vecOutputMin, system, p, v2);
          const max = vec(o.vecOutputMax, system, p, v3, 1);
          const velocity = v4.set(
            ...([0, 1, 2].map((axis) => {
              const a = !!absolute[axis];
              const value = a ? Math.abs(noise[axis]!) : noise[axis]!;
              const scale = a ? 1 : 0.5;
              const span = max.getComponent(axis) - min.getComponent(axis);
              return value * span * scale + min.getComponent(axis) + span * (1 - scale);
            }) as [number, number, number]),
          );
          if (o.TransformInput) rotateByCp(system, o.TransformInput.nControlPoint ?? 0, velocity);
          p.previous.addScaledVector(velocity, -(o.bIgnoreDt ? 1 : system.previousStep));
          p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_GlobalScale": {
        let scale = o.flScale ?? 1;
        const scaleCp = o.nScaleControlPointNumber ?? -1;
        if (scaleCp >= 0) {
          const x = cpPosition(system, scaleCp, v1, 1).x;
          if (x !== 0) scale *= x;
        }
        if (scale === 1) break;
        const origin = cpPosition(system, o.nControlPointNumber ?? 0, v2);
        for (const p of run) {
          if (o.bScaleRadius !== false) p.f[RADIUS] = p.f[RADIUS]! * scale;
          const velocity = v3.subVectors(p.position, p.previous);
          const position = o.bScalePosition !== false;
          if (position) p.position.lerpVectors(origin, p.position, scale);
          if (o.bScaleVelocity !== false) {
            if (position) p.previous.lerpVectors(origin, p.previous, scale);
            else p.previous.copy(p.position).addScaledVector(velocity, -scale);
          } else if (position) p.previous.copy(p.position).sub(velocity);
          p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_InheritVelocity": {
        if (system.currentStep <= 0) break;
        const n = o.nControlPointNumber ?? 0;
        const now = cpPosition(system, n, v1);
        const before = n === 0 ? v2.setFromMatrixPosition(system.effect.previous0) : v2.copy(now);
        const step = v3
          .subVectors(now, before)
          .multiplyScalar(system.previousStep / system.currentStep);
        if (step.length() >= 100) break;
        step.multiplyScalar(o.flVelocityScale ?? 1);
        for (const p of run) {
          p.previous.sub(step);
          p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_PositionOffset": {
        const n = o.TransformInput?.nControlPoint ?? 0;
        for (const p of run) {
          const offset = randomBetween(
            vec(o.OffsetMin, system, p, v1),
            vec(o.OffsetMax, system, p, v2),
            v3,
          );
          if (o.bProportional) offset.multiplyScalar(p.f[RADIUS]!);
          if (o.bLocalCoords) rotateByCp(system, n, offset);
          p.position.add(offset);
          p.previous.add(offset);
          p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_PositionWarp":
      case "C_INIT_PositionWarpScalar": {
        const scalar = o._class === "C_INIT_PositionWarpScalar";
        const start = vec(o.vecWarpMin, system, undefined, v1, 1);
        const end = vec(o.vecWarpMax, system, undefined, v2, 1);
        if (!scalar && o.bInvertWarp) {
          v3.copy(start);
          start.copy(end);
          end.copy(v3);
        }
        const scaleCp = o.nScaleControlPointNumber ?? -1;
        if (scaleCp >= 0) {
          cpPosition(system, scaleCp, v3, 1);
          start.multiply(v3);
          end.multiply(v3);
        }
        const frame = cpTransform(system, o.nControlPointNumber ?? 0);
        m2.copy(frame).invert();
        for (const p of run) {
          const warp = scalar
            ? v3.lerpVectors(start, end, num(o.InputValue, system, p))
            : (o.flWarpTime ?? 0) === 0
              ? randomBetween(start, end, v3)
              : v3.copy(end);
          p.position.applyMatrix4(m2).multiply(warp).applyMatrix4(frame);
          p.previous
            .applyMatrix4(m2)
            .multiply(warp)
            .multiplyScalar(o.flPrevPosScale ?? 1)
            .applyMatrix4(frame);
          p.previousWritten = true;
          if (!scalar && (o.nRadiusComponent ?? -1) >= 0)
            p.f[RADIUS] = p.f[RADIUS]! * warp.getComponent(o.nRadiusComponent);
        }
        break;
      }
      case "C_INIT_RandomColor": {
        const min = (o.ColorMin as number[] | undefined) ?? [255, 255, 255];
        const max = (o.ColorMax as number[] | undefined) ?? [255, 255, 255];
        const field = o.nFieldOutput ?? COLOR;
        for (const p of run) {
          const t = random();
          vectorField(p, field).set(
            lerp(min[0]!, max[0]!, t) / 255,
            lerp(min[1]!, max[1]!, t) / 255,
            lerp(min[2]!, max[2]!, t) / 255,
          );
        }
        break;
      }
      case "C_INIT_RemapInitialDirectionToTransformToVector": {
        const origin = cpPosition(system, o.TransformInput?.nControlPoint ?? 0, v1);
        const field = o.nFieldOutput ?? POSITION;
        for (const p of run) {
          const direction = v2.subVectors(p.position, origin);
          if (o.flOffsetRot) {
            const axis = v3
              .fromArray((o.vecOffsetAxis as number[] | undefined) ?? [0, 0, 1])
              .normalize();
            direction.applyAxisAngle(axis, T.MathUtils.degToRad(o.flOffsetRot));
          }
          if (o.bNormalize && direction.lengthSq() > 0) direction.normalize();
          vectorField(p, field)
            .copy(direction)
            .multiplyScalar(o.flScale ?? 1);
        }
        break;
      }
      case "C_INIT_RemapScalarToVector": {
        const input = o.nFieldInput ?? CREATION;
        const field = o.nFieldOutput ?? POSITION;
        const inMin = o.flInputMin ?? 0,
          inMax = o.flInputMax ?? 1;
        const outMin = (o.vecOutputMin as number[] | undefined) ?? [0, 0, 0];
        const outMax = (o.vecOutputMax as number[] | undefined) ?? [1, 1, 1];
        const remapBias = o.flRemapBias ?? 0.5;
        for (const p of run) {
          const x = p.f[input]!;
          const value = v1.set(
            ...([0, 1, 2].map((axis) => {
              const t =
                inMax === inMin ? (x >= inMax ? 1 : 0) : saturate((x - inMin) / (inMax - inMin));
              const v = lerp(outMin[axis]!, outMax[axis]!, t);
              return remapBias !== 0.5 ? bias(saturate(v), remapBias) : v;
            }) as [number, number, number]),
          );
          if (field === POSITION) {
            if (o.bLocalCoords !== false)
              value.applyMatrix4(cpTransform(system, o.nControlPointNumber ?? 0));
            p.position.copy(value);
            p.previous.copy(value);
            p.previousWritten = true;
          } else {
            const target = vectorField(p, field);
            target.set(
              applySet(o.nSetMethod, value.x, target.x, target.x, system.currentStep),
              applySet(o.nSetMethod, value.y, target.y, target.y, system.currentStep),
              applySet(o.nSetMethod, value.z, target.z, target.z, system.currentStep),
            );
          }
        }
        break;
      }
      case "C_INIT_InitVec": {
        const field = o.nOutputField ?? COLOR;
        for (const p of run) {
          const value = vec(o.InputValue, system, p, v1);
          const target = vectorField(p, field);
          target.set(
            applySet(o.nSetMethod, value.x, target.x, target.x, system.currentStep),
            applySet(o.nSetMethod, value.y, target.y, target.y, system.currentStep),
            applySet(o.nSetMethod, value.z, target.z, target.z, system.currentStep),
          );
          if (field === PREVIOUS) p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_VelocityFromNormal":
        for (const p of run) {
          const speed = lerp(o.fSpeedMin ?? 0, o.fSpeedMax ?? 0, random());
          p.previous.addScaledVector(p.normal, -speed * (o.bIgnoreDt ? 1 : system.previousStep));
          p.previousWritten = true;
        }
        break;
      case "C_INIT_VelocityRandom": {
        const n = o.nControlPointNumber ?? 0;
        for (const p of run) {
          const min = vec(o.LocalCoordinateSystemSpeedMin, system, p, v1);
          const max = vec(o.LocalCoordinateSystemSpeedMax, system, p, v2);
          const velocity = v3.set(0, 0, 0);
          if (min.lengthSq() || max.lengthSq())
            rotateByCp(system, n, randomBetween(min, max, velocity));
          const speedMin = num(o.fSpeedMin, system, p),
            speedMax = num(o.fSpeedMax, system, p);
          if (speedMin || speedMax) {
            unitBall(v4);
            if (v4.lengthSq() > 0) v4.normalize();
            velocity.addScaledVector(v4, lerp(speedMin, speedMax, random()));
          }
          p.previous.addScaledVector(velocity, -(o.bIgnoreDT ? 1 : system.previousStep));
          p.previousWritten = true;
        }
        break;
      }
      case "C_INIT_PositionPlaceOnGround":
        // no collision traces here: every trace misses
        if (o.nTraceMissBehavior === "PARTICLE_TRACE_MISS_BEHAVIOR_KILL")
          for (const p of run) p.dead = true;
        break;
    }
  }
  for (const p of run) {
    if (!p.previousWritten) p.previous.copy(p.position);
    p.initial = p.f.slice();
    p.initialColor.copy(p.color);
  }
  system.initializing = false;
}

function mapToRange(noise: number, absolute: boolean, inverted: boolean, min: number, max: number) {
  const scale = absolute ? 1 : 0.5;
  let normalized = absolute ? Math.abs(noise) : noise;
  if (inverted) normalized = 1 - normalized;
  const span = max - min;
  return min + (1 - scale) * span + scale * span * normalized;
}

function strengthOf(o: Operator, system: System) {
  return o.flOpStrength === undefined ? 1 : num(o.flOpStrength, system);
}

const forces: T.Vector3[] = [];
function generateForces(system: System, count: number) {
  while (forces.length < count) forces.push(new T.Vector3());
  for (let i = 0; i < count; i++) forces[i]!.set(0, 0, 0);
  for (const o of system.def.force) {
    const strength = strengthOf(o, system);
    if (strength <= 0) continue;
    switch (o._class) {
      case "C_OP_LocalAccelerationForce": {
        const force = vec(o.vecAccel, system, undefined, v1);
        const n = o.nCP ?? 0;
        if (n >= 0) {
          if ((o.nScaleCP ?? -1) >= 0) force.multiply(cpPosition(system, o.nScaleCP, v2, 1));
          rotateByCp(system, n, force);
        }
        for (let i = 0; i < count; i++) forces[i]!.add(force);
        break;
      }
      case "C_OP_PerParticleForce":
        system.particles.forEach((p, i) => {
          const force = vec(o.vForce, system, p, v1);
          if ((o.nCP ?? -1) >= 0) rotateByCp(system, o.nCP, force);
          forces[i]!.addScaledVector(force, num(o.flForceScale, system, p, 1) * strength);
        });
        break;
      case "C_OP_CurlNoiseForce":
        system.particles.forEach((p, i) => {
          const frequency = vec(o.vecNoiseFreq, system, p, v1, 0.02);
          const scale = vec(o.vecNoiseScale, system, p, v2, 1000);
          const offset = vec(o.vecOffset, system, p, v3);
          const rate = vec(o.vecOffsetRate, system, p, v4);
          offset.addScaledVector(rate, system.age).add(rate.copy(p.position).multiply(frequency));
          // the default type, PARTICLE_DIR_NOISE_PERLIN, is lattice vector noise
          valueVector3(offset.x, offset.y, offset.z, rate).multiply(scale);
          forces[i]!.addScaledVector(rate, strength);
        });
        break;
      case "C_OP_TurbulenceForce": {
        const octaves = [
          [o.flNoiseCoordScale0 ?? 1, o.vecNoiseAmount0 ?? [1, 1, 1]],
          [o.flNoiseCoordScale1 ?? 0, o.vecNoiseAmount1 ?? [0.5, 0.5, 0.5]],
          [o.flNoiseCoordScale2 ?? 0, o.vecNoiseAmount2 ?? [0.25, 0.25, 0.25]],
          [o.flNoiseCoordScale3 ?? 0, o.vecNoiseAmount3 ?? [0.125, 0.125, 0.125]],
        ] as [number, number[]][];
        system.particles.forEach((p, i) => {
          for (const [scale, amount] of octaves) {
            valueVector3(p.position.x * scale, p.position.y * scale, p.position.z * scale, v1);
            forces[i]!.add(v1.multiply(v2.fromArray(amount)));
          }
        });
        break;
      }
      // C_OP_ExternalWindForce samples no wind or gravity unless asked to, so it adds nothing here
    }
  }
}

function operate(system: System, dt: number) {
  const particles = system.particles;
  particles.forEach((p, i) => (p.slot = i));
  for (const o of system.def.op) {
    if (!particles.length) break;
    const strength = strengthOf(o, system);
    if (strength <= 0) continue;
    switch (o._class) {
      case "C_OP_BasicMovement": {
        const gravity = vec(o.Gravity, system, undefined, v1);
        const drag = T.MathUtils.clamp(num(o.fDrag, system), 0, 1 - EPSILON);
        const ratio = system.previousStep > 0 ? dt / system.previousStep : 1;
        const dragFactor = ratio * Math.pow(1 - drag, dt * 30);
        generateForces(system, particles.length);
        particles.forEach((p, i) => {
          const acceleration = forces[i]!.add(gravity);
          const step = v2
            .subVectors(p.position, p.previous)
            .multiplyScalar(dragFactor)
            .addScaledVector(acceleration, p.f[FORCE_SCALE]! * dt * dt);
          p.previous.copy(p.position);
          p.position.add(step);
        });
        break;
      }
      case "C_OP_Decay":
        for (const p of particles) if (p.f[LIFE]! <= ageOf(system, p)) p.dead = true;
        break;
      case "C_OP_FadeOut":
      case "C_OP_FadeIn": {
        const out = o._class === "C_OP_FadeOut";
        const prefix = out ? "flFadeOutTime" : "flFadeInTime";
        let min = o[`${prefix}Min`] ?? 0.25,
          max = o[`${prefix}Max`] ?? 0.25;
        if (out && min !== max && min === 0) min = max = EPSILON;
        const proportional = o.bProportional !== false;
        const key = inputKey(o);
        for (const p of particles) {
          const fade =
            min === max
              ? min
              : powQuarter(draw(system.seed, key, p.id), o[`${prefix}Exp`] ?? 1) * (max - min) +
                min;
          const age = ageOf(system, p),
            life = p.f[LIFE]!;
          if (out) {
            const left = proportional ? 1 - (life > 0 ? age / life : 0) : life - age;
            if (!(left < fade)) continue;
            const elapsed = saturate(1 - left / fade);
            p.f[ALPHA] =
              o.bEaseInAndOut === false
                ? (1 - elapsed) * p.initial[ALPHA]!
                : Math.max(0, (1 - smoothstep(0, 1, elapsed)) * p.initial[ALPHA]!);
          } else {
            if (!(Math.max(0, age - dt) < fade)) continue;
            const time = proportional ? saturate(life > 0 ? age / life : 0) : age;
            p.f[ALPHA] = smoothstep(0, fade, time) * p.initial[ALPHA]!;
          }
        }
        break;
      }
      case "C_OP_InterpolateRadius": {
        const start = o.flStartTime ?? 0,
          end = o.flEndTime ?? 1;
        if (end <= start) break;
        const b = o.flBias || 0.5;
        for (const p of particles) {
          const life = p.f[LIFE]!;
          const time = life > 0 ? ageOf(system, p) / life : 0;
          const frameFraction = dt / life;
          const windowEnd = life * (end - start) <= dt ? start + frameFraction : end;
          if (!(life > 0 && time >= start && time <= frameFraction + windowEnd)) continue;
          let t = (time - start) / (end - start);
          if (o.bEaseInAndOut) t = t * t * (3 - 2 * t);
          else if (b !== 0.5) t = bias(t, b);
          const from = num(o.flStartScale, system, p, 1),
            to = num(o.flEndScale, system, p, 1);
          p.f[RADIUS] =
            p.initial[RADIUS]! *
            T.MathUtils.clamp(lerp(from, to, t), Math.min(from, to), Math.max(from, to));
        }
        break;
      }
      case "C_OP_ColorInterpolate": {
        const start = o.flFadeStartTime ?? 0,
          end = o.flFadeEndTime ?? 1;
        if (end === start) break;
        const fade = (o.ColorFade as number[] | undefined) ?? [255, 255, 255];
        v1.set(fade[0]! / 255, fade[1]! / 255, fade[2]! / 255);
        for (const p of particles) {
          const life = p.f[LIFE]!;
          let t = saturate((ageOf(system, p) / life - start) / (end - start));
          if (o.bEaseInOut !== false) t = t * t * (3 - 2 * t);
          const target = vectorField(p, o.nFieldOutput ?? COLOR);
          if (life > 0) target.lerpVectors(p.initialColor, v1, t);
          target.lerpVectors(p.initialColor, target, strength);
        }
        break;
      }
      case "C_OP_LerpScalar": {
        const field = o.nFieldOutput ?? RADIUS;
        const start = o.flStartTime ?? 0,
          end = o.flEndTime ?? 1;
        for (const p of particles) {
          const time = ageOf(system, p) / (p.f[LIFE]! + EPSILON);
          if (!(time >= start && time <= end)) continue;
          const target = num(o.flOutput, system, p, 1);
          const initial = p.initial[field]!;
          const value =
            start === end
              ? time - end < 0
                ? initial
                : target
              : lerp(initial, target, saturate((time - start) / (end - start)));
          p.f[field] = lerp(p.f[field]!, value, strength);
        }
        break;
      }
      case "C_OP_RampScalarLinearSimple": {
        const field = o.nField ?? RADIUS;
        const [min, max] = setRange(field);
        const step = (o.Rate ?? 0) * strength * dt;
        const start = o.flStartTime ?? 0,
          end = o.flEndTime ?? 1;
        for (const p of particles) {
          const life = p.f[LIFE]!;
          const age = ageOf(system, p) / life;
          if (life > 0 && start <= age && age < end)
            p.f[field] = T.MathUtils.clamp(p.f[field]! + step, min, max);
        }
        break;
      }
      case "C_OP_SetFloat": {
        const field = o.nOutputField ?? RADIUS;
        const [min, max] = setRange(field);
        const radians = ANGLES.has(field) && !scalesByMethod(o.nSetMethod);
        for (const p of particles) {
          let value = num(o.InputValue, system, p);
          if (radians) value = T.MathUtils.degToRad(value);
          const amount = saturate(num(o.Lerp, system, p, 1));
          if (o.nSetMethod === "PARTICLE_SET_RAMP_CURRENT_VALUE") {
            p.f[field] = T.MathUtils.clamp(p.f[field]! + amount * strength * dt * value, min, max);
            continue;
          }
          const set = applySet(
            o.nSetMethod,
            value,
            p.initial[field]!,
            p.f[field]!,
            system.currentStep,
          );
          const result = T.MathUtils.clamp(lerp(p.f[field]!, set, amount), min, max);
          const base =
            o.nSetMethod === "PARTICLE_SET_SCALE_INITIAL_VALUE" ||
            o.nSetMethod === "PARTICLE_SET_ADD_TO_INITIAL_VALUE"
              ? p.initial[field]!
              : p.f[field]!;
          p.f[field] = strength >= 1 ? result : lerp(base, result, strength);
        }
        break;
      }
      case "C_OP_SetVec": {
        const field = o.nOutputField ?? COLOR;
        for (const p of particles) {
          const value = vec(o.InputValue, system, p, v1);
          const target = vectorField(p, field);
          target.set(
            applySet(o.nSetMethod, value.x, target.x, target.x, dt),
            applySet(o.nSetMethod, value.y, target.y, target.y, dt),
            applySet(o.nSetMethod, value.z, target.z, target.z, dt),
          );
        }
        break;
      }
      case "C_OP_Spin": {
        const rate = strength * T.MathUtils.degToRad(o.nSpinRateDegrees ?? 0);
        if (rate === 0) break;
        let step = Math.abs(rate * Math.PI * 2) * dt;
        const stop = o.fSpinRateStopTime ?? 0;
        if (stop === 0) step %= Math.PI * 2;
        if (rate < 0) step = -step;
        const minimum = T.MathUtils.degToRad(o.nSpinRateMinDegrees ?? 0) * Math.PI * 2 * dt;
        for (const p of particles) {
          let delta = step;
          if (stop !== 0) {
            const stopAge = p.f[LIFE]! * stop;
            delta = stopAge === 0 ? 0 : Math.max(0, 1 - ageOf(system, p) / stopAge) * step;
          }
          delta = rate >= 0 ? Math.max(delta, minimum) : Math.min(delta, minimum);
          p.f[ROLL] = (p.f[ROLL]! + delta) % (Math.PI * 2);
        }
        break;
      }
      case "C_OP_SpinUpdate":
        for (const p of particles)
          p.f[ROLL] = p.f[ROLL]! + p.f[ROLL_SPEED]! * Math.min(ageOf(system, p), dt) * strength;
        break;
      case "C_OP_MaxVelocity":
        for (const p of particles) {
          const step = v1.subVectors(p.position, p.previous);
          const length = step.length();
          const maxStep = num(o.flMaxVelocity, system, p) * dt;
          const minStep = num(o.flMinVelocity, system, p) * dt;
          let scale = 1;
          if (maxStep < length && length > 0) scale = maxStep / length;
          if (length < minStep && length > 0) scale = minStep / length;
          v2.copy(p.previous).addScaledVector(step, scale);
          p.position.lerp(v2, strength);
        }
        break;
      case "C_OP_Cull": {
        const chance = strength * (o.flCullPerc ?? 0.5);
        const start = o.flCullStart ?? 0,
          end = o.flCullEnd ?? 1;
        for (const p of particles) {
          const roll = random();
          const cullTime = lerp(start, end, powQuarter(random(), o.flCullExp ?? 1));
          if (roll > chance) continue;
          const age = saturate(ageOf(system, p) / p.f[LIFE]!);
          if (age >= start && end >= age && age >= cullTime) p.dead = true;
        }
        break;
      }
      case "C_OP_PositionLock":
        positionLock(system, o, dt, strength);
        break;
    }
    if (particles.some((p) => p.dead)) {
      system.particles = system.particles.filter((p) => !p.dead);
      return operateRest(system, o, dt);
    }
  }
}
// after a kill the remaining operators run on the survivors
function operateRest(system: System, after: Operator, dt: number) {
  const ops = system.def.op;
  const index = ops.indexOf(after);
  const rest = { ...system.def, op: ops.slice(index + 1) };
  const def = system.def;
  system.def = rest;
  operate(system, dt);
  system.def = def;
}

function positionLock(system: System, o: Operator, dt: number, strength: number) {
  const n = o.TransformInput?.nControlPoint ?? 0;
  const transform = cpTransform(system, n);
  let state = system.state.get(o) as { previous: T.Matrix4 } | undefined;
  if (!state) {
    state = { previous: (n === 0 ? system.effect.previous0 : transform).clone() };
    system.state.set(o, state);
  }
  const delta = v1.setFromMatrixPosition(transform).sub(v2.setFromMatrixPosition(state.previous));
  const rotation = m1.copy(transform).multiply(m2.copy(state.previous).invert());
  state.previous.copy(transform);
  const jumpThreshold = o.flJumpThreshold ?? 512;
  const instantJump = jumpThreshold !== 0 && delta.lengthSq() > jumpThreshold * jumpThreshold;
  const startMin = o.flStartTime_min ?? 1,
    startMax = o.flStartTime_max ?? 1,
    endMin = o.flEndTime_min ?? 1,
    endMax = o.flEndTime_max ?? 1;
  const alwaysLocked = startMin >= 1;
  const scale = vec(o.vecScale, system, undefined, v3, 1);
  const previousScale = o.flPrevPosScale ?? 1;
  for (const p of system.particles) {
    let window = 1;
    const age = ageOf(system, p);
    if (!alwaysLocked) {
      const start = lerp(startMin, startMax, powQuarter(random(), o.flStartTime_exp ?? 1));
      const end = lerp(endMin, endMax, powQuarter(random(), o.flEndTime_exp ?? 1));
      const lifeFraction = saturate(age / p.f[LIFE]!);
      window = instantJump ? 1 : 1 - saturate((lifeFraction - start) / (end - start));
      if (window <= 0) continue;
    }
    const creationFraction = Math.min(age, dt) / dt;
    if (o.bLockRot) {
      const weight = (alwaysLocked ? strength : window) * creationFraction;
      for (const point of [p.position, p.previous]) {
        const moved = v4
          .copy(point)
          .applyMatrix4(rotation)
          .sub(point)
          .multiply(scale)
          .multiplyScalar(weight);
        if (point === p.previous) moved.multiplyScalar(previousScale);
        point.add(moved);
      }
    } else {
      const move = v4
        .copy(delta)
        .multiplyScalar(strength * creationFraction * window)
        .multiply(scale);
      p.position.add(move);
      p.previous.addScaledVector(move, previousScale);
    }
  }
}

function preEmission(system: System, firstFrame: boolean) {
  for (const o of system.def.pre) {
    if (!firstFrame && o.bRunOnce) continue;
    if (strengthOf(o, system) <= 0) continue;
    switch (o._class) {
      case "C_OP_ChooseRandomChildrenInGroup":
        if (system.stopped || system.state.get(o)) break;
        chooseChildren(
          system,
          o.nChildGroupID ?? 1,
          num(o.flNumberOfChildren, system, undefined, 1),
        );
        system.state.set(o, true);
        break;
      case "C_OP_StopAfterCPDuration":
        if (system.age > num(o.flDuration, system, undefined, 1))
          stop(system, !!o.bDestroyImmediately);
        break;
      case "C_OP_SetSingleControlPointPosition": {
        if (o.bSetOnce && system.state.get(o)) break;
        system.state.set(o, true);
        const head = o.nHeadLocation ?? 0;
        const base = head === 0 ? system.effect.base : cpTransform(system, head);
        const offset = vec(o.vecCP1Pos, system, undefined, v1, 128);
        if (o.vecCP1Pos === undefined) offset.set(128, 0, 0);
        const target = o.nCP1 ?? 1;
        const matrix = (system.effect.cps[target] ??= new T.Matrix4());
        matrix.copy(base).multiply(m1.makeTranslation(offset));
        break;
      }
      case "C_OP_SetControlPointOrientation": {
        if (o.bSetOnce && system.state.get(o)) break;
        system.state.set(o, true);
        const target = o.nCP ?? 0;
        const matrix = (system.effect.cps[target] ??= new T.Matrix4());
        const rotation = (o.vecRotation as number[] | undefined) ?? [0, 0, 0];
        v1.setFromMatrixPosition(matrix);
        angleMatrix(rotation[0]!, rotation[1]!, rotation[2]!, matrix).setPosition(v1);
        break;
      }
    }
  }
}

function chooseChildren(system: System, group: number, count: number) {
  const candidates = system.children.filter((child) => child.def.group === group && child.held);
  if (!candidates.length || count <= 0) return;
  let picked = 0;
  do {
    if (candidates.length) {
      const [child] = candidates.splice(Math.floor(random() * candidates.length), 1);
      child!.held = false;
      child!.age = 0;
    }
    picked++;
  } while (count > picked);
}

function stop(system: System, destroy: boolean) {
  system.stopped = true;
  if (destroy) system.particles = [];
  for (const child of system.children) stop(child, destroy);
}

function emit(system: System) {
  system.def.emit.forEach((o, i) => {
    if (o._class !== "C_OP_InstantaneousEmitter" || system.stopped) return;
    const state = system.emitters[i]!;
    const strength = strengthOf(o, system);
    if (strength <= 0) return;
    const emitTime = num(o.flStartTime, system);
    if (emitTime > system.age) return;
    if (!state.computed) {
      state.remaining = Math.max(Math.trunc(num(o.nParticlesToEmit, system, undefined, 100)), 0);
      state.computed = true;
    }
    if (state.remaining <= 0) return;
    const cap = (o.nMaxEmittedPerFrame ?? -1) >= 0 ? o.nMaxEmittedPerFrame : system.def.max;
    const claimed = Math.min(cap, state.remaining);
    state.remaining -= claimed;
    const count = Math.min(
      system.def.max - system.particles.length,
      Math.trunc(claimed * strength),
    );
    create(system, count, emitTime);
  });
}

function create(system: System, count: number, creation: number) {
  const run: Particle[] = [];
  for (let k = 0; k < count; k++) {
    const p = newParticle(system, creation);
    system.particles.push(p);
    run.push(p);
  }
  initialize(system, run);
  if (run.some((p) => p.dead)) system.particles = system.particles.filter((p) => !p.dead);
}

function simulateStep(system: System, step: number) {
  if (system.currentStep !== 0) system.previousStep = system.currentStep;
  system.stepStartAge = system.age;
  system.age += step;
  system.currentStep = step;
  preEmission(system, false);
  emit(system);
  if (system.particles.length) operate(system, step);
}

function simulate(system: System, frameTime: number) {
  if (system.held) return;
  if (system.age < 0) {
    system.age += frameTime;
    if (system.age < 0) return;
    frameTime = system.age;
    system.age = 0;
  }
  if (system.firstFrame) {
    system.firstFrame = false;
    system.currentStep = 0;
    system.preSimFrames = 0;
    preEmission(system, true);
    create(system, Math.min(system.def.initial ?? 0, system.def.max), system.age);
  }
  if (frameTime > 1e-22) {
    let requested = frameTime;
    const maxSim = system.def.maxSimTime ?? 0;
    if (maxSim !== 0 && system.preSimFrames <= (system.def.minFrames ?? 0)) {
      if (system.age + frameTime > maxSim)
        requested = Math.max(system.def.minSimTime ?? 0, maxSim - system.age);
      system.preSimFrames++;
    }
    const maxStep = system.def.maxTimeStep || 0.1;
    let remaining = Math.min(requested, maxStep * 10);
    while (remaining > 0) {
      const step = remaining > maxStep ? maxStep : remaining;
      remaining -= step;
      simulateStep(system, step);
    }
  }
  for (const child of system.children) simulate(child, frameTime);
}

function alive(system: System): boolean {
  if (system.held) return false;
  if (system.particles.length || system.age < 0 || system.firstFrame) return true;
  if (
    !system.stopped &&
    system.def.emit.some(
      (o, i) => o._class === "C_OP_InstantaneousEmitter" && !system.emitters[i]!.computed,
    )
  )
    return true;
  if (system.emitters.some((e) => e.remaining > 0) && !system.stopped) return true;
  return system.children.some(alive);
}

function instantiate(
  effect: Effect,
  name: string,
  defs: Record<string, SystemDef>,
  delay: number,
): System | undefined {
  const def = defs[name];
  if (!def) return undefined;
  const system: System = {
    def,
    effect,
    children: [],
    held: false,
    age: -delay,
    firstFrame: true,
    preSimFrames: 0,
    currentStep: 0,
    previousStep: FIRST_FRAME_STEP,
    stepStartAge: 1e23,
    particles: [],
    created: 0,
    emitters: def.emit.map(() => ({ computed: false, remaining: 0 })),
    stopped: false,
    seed: (random() * 4294967296) >>> 0,
    state: new Map(),
    initializing: false,
  };
  effect.systems.push(system);
  for (const child of def.children) {
    if (child.disabled || child.endCap) continue;
    const instance = instantiate(effect, child.name, defs, child.delay);
    if (instance) system.children.push(instance);
  }
  for (const o of def.pre)
    if (o._class === "C_OP_ChooseRandomChildrenInGroup")
      for (const child of system.children)
        if (child.def.group === (o.nChildGroupID ?? 1)) child.held = true;
  return system;
}

type Batch = {
  mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  position: Float32Array;
  uv: Float32Array;
  uvB: Float32Array;
  color: Float32Array;
  blend: Float32Array;
  count: number;
};
const MAX_QUADS = 768;
const vertexShader = `attribute vec4 tint; attribute vec2 uvB; attribute float blend;
  varying vec2 vUv; varying vec2 vUvB; varying vec4 vTint; varying float vBlend;
  void main(){ vUv=uv; vUvB=uvB; vTint=tint; vBlend=blend; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`;
// the spritecard output: colour times alpha, and alpha scaled by the blend mode's factor (0 for additive)
const fragmentShader = `uniform sampler2D map; uniform float alphaFactor;
  varying vec2 vUv; varying vec2 vUvB; varying vec4 vTint; varying float vBlend;
  void main(){ vec4 texel=mix(texture2D(map,vUv),texture2D(map,vUvB),vBlend);
    vec3 color=texel.rgb*vTint.rgb; float alpha=texel.a*vTint.a;
    gl_FragColor=vec4(color*alpha,alpha*alphaFactor);
    #include <colorspace_fragment>
  }`;

const right = new T.Vector3();
const up = new T.Vector3();
const cameraPosition = new T.Vector3();
const head = new T.Vector3();
const tail = new T.Vector3();
const width = new T.Vector3();
const corner = new T.Vector3();
const lightColor = new T.Color();
const lightPosition = new T.Vector3();
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
// what the diffuse term of a lit particle is multiplied by, standing in for the scene's light at the particle
const PARTICLE_LIGHT = 1;

type Frame = {
  a: [number, number, number, number];
  b: [number, number, number, number];
  blend: number;
};
const frame: Frame = { a: [0, 0, 1, 1], b: [0, 0, 1, 1], blend: 0 };
// a sheet sequence's two frames and cross-fade at the sheet age, as particle_spritecard's FetchSheetFrame
function sheetFrame(atlas: Atlas, sequenceNumber: number, sheetAge: number) {
  let sequence = Math.round(sequenceNumber);
  if (sequence >= atlas.sequences.length || sequence < 0) sequence = 0;
  const [first, count] = atlas.sequences[sequence] as [number, number];
  const clamp = atlas.clamp[sequence] ?? true;
  // the sheet cache samples a pass through the sequence 256 times
  let position = sheetAge;
  if (clamp) position = Math.min(Math.max(position, 0), 255 / 256);
  else position -= Math.floor(position);
  const x = position * count;
  const a = Math.min(Math.floor(x), count - 1);
  const b = clamp ? Math.min(a + 1, count - 1) : (a + 1) % count;
  const cell = (index: number, out: number[]) => {
    const n = first + index;
    out[0] = n % atlas.cols;
    out[1] = Math.floor(n / atlas.cols);
  };
  cell(a, frame.a);
  cell(b, frame.b);
  frame.blend = x - Math.floor(x);
  return frame;
}

export class MuzzleFlashLayer {
  private effects: Effect[] = [];
  private batches = new Map<string, Batch>();
  private group = new T.Group();
  private view = new T.Matrix4();
  light?: T.PointLight;

  private library: MuzzleFlashLibrary;

  constructor(library: MuzzleFlashLibrary, scene: T.Object3D, withLight = false) {
    this.library = library;
    this.group.name = "muzzle-flashes";
    this.group.frustumCulled = false;
    scene.add(this.group);
    if (withLight) {
      // stays in the scene at zero intensity so toggling it never recompiles lit materials
      this.light = new T.PointLight(0xffffff, 0, 1, 2);
      scene.add(this.light);
    }
  }

  // `place` writes the attachment's frame in the scene, scaled to Source inches; PATTACH_POINT_FOLLOW keeps calling it
  spawn(
    weapon: string,
    kind: FlashKind,
    alternate: boolean,
    place: (attachment: MuzzleAttachment, out: T.Matrix4) => boolean,
  ) {
    const data = this.library.data;
    const entry = data?.weapons[weapon];
    if (!entry) return;
    const ref =
      (alternate && entry[kind === "world" ? "worldAlt" : "viewAlt"]) ||
      (kind === "ironsight" ? (entry.ironsight ?? entry.view) : entry[kind]);
    const attachment = data.attachments[weapon]?.[ref.attachment];
    const anchor = new T.Matrix4();
    if (!attachment || !place(attachment, anchor)) return;
    const effect: Effect = {
      anchor,
      follow: ref.follow ? (out) => place(attachment, out) : undefined,
      placed: false,
      scale: anchor.getMaxScaleOnAxis(),
      space: new T.Matrix4(),
      inverse: new T.Matrix4(),
      base: new T.Matrix4(),
      cps: [],
      previous0: new T.Matrix4(),
      frameTime: 0,
      root: undefined as unknown as System,
      systems: [],
    };
    const offsets = (ref.config && data.systems[ref.system]?.configs[ref.config]) || {};
    for (const [n, value] of Object.entries(offsets))
      if (n !== "0")
        effect.cps[Number(n)] = new T.Matrix4().makeTranslation(value[0]!, value[1]!, value[2]!);
    const root = instantiate(effect, ref.system, data.systems, 0);
    if (!root) return;
    effect.root = root;
    if (this.effects.length > 48) this.effects.shift();
    this.effects.push(effect);
  }

  get active() {
    return this.effects.length > 0;
  }

  // `worldCamera` places a camera-relative layer (the viewmodel's) in the world, so particles that are
  // not locked to the muzzle stay where they were emitted as the view turns, as they do in CS2
  update(dt: number, camera: T.Camera, worldCamera?: T.Camera) {
    if (worldCamera) {
      worldCamera.updateMatrixWorld();
      this.view.copy(worldCamera.matrixWorld).invert();
    } else this.view.identity();
    for (const effect of this.effects) {
      effect.space
        .copy(this.view)
        .multiply(sourceAxes)
        .multiply(m1.makeScale(effect.scale, effect.scale, effect.scale));
      effect.inverse.copy(effect.space).invert();
      if (effect.follow && !effect.follow(effect.anchor)) effect.follow = undefined;
      if (effect.follow || !effect.placed) {
        // the control point is a rigid transform in the simulation space
        effect.base.multiplyMatrices(effect.inverse, effect.anchor).decompose(v1, q1, v2);
        effect.base.compose(v1, q1, v2.set(1, 1, 1));
      }
      effect.previous0.copy(effect.cps[0] ?? effect.base);
      effect.cps[0] = (effect.cps[0] ?? new T.Matrix4()).copy(effect.base);
      if (!effect.placed) effect.previous0.copy(effect.base);
      effect.placed = true;
      simulate(effect.root, dt);
    }
    this.effects = this.effects.filter((effect) => alive(effect.root));
    this.render(camera);
  }

  private render(camera: T.Camera) {
    for (const batch of this.batches.values()) batch.count = 0;
    camera.updateMatrixWorld();
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    let light = 0;
    let lightRadius = 0;
    for (const effect of this.effects)
      for (const system of effect.systems) {
        if (!system.particles.length) continue;
        for (const renderer of system.def.render) {
          if (renderer.bOnlyRenderInEffectsBloomPass) continue;
          if (renderer._class === "C_OP_RenderStandardLight") {
            const colorScale = vec(renderer.vecColorScale, system, undefined, v3, 1);
            for (const p of system.particles) {
              const strength = p.f[ALPHA]! * num(renderer.flIntensity, system, p, 1);
              if (strength <= light) continue;
              light = strength;
              lightColor.setRGB(
                linear(p.color.x * colorScale.x),
                linear(p.color.y * colorScale.y),
                linear(p.color.z * colorScale.z),
              );
              lightPosition.copy(p.position).applyMatrix4(effect.space);
              lightRadius =
                p.f[RADIUS]! * num(renderer.flRadiusMultiplier, system, p, 8) * effect.scale;
            }
            continue;
          }
          if (renderer._class === "C_OP_RenderSprites" || renderer._class === "C_OP_RenderTrails")
            this.draw(effect, system, renderer);
        }
      }
    for (const batch of this.batches.values()) {
      const geometry = batch.mesh.geometry;
      geometry.setDrawRange(0, batch.count * 6);
      for (const name of ["position", "uv", "uvB", "tint", "blend"])
        geometry.getAttribute(name).needsUpdate = true;
      batch.mesh.visible = batch.count > 0;
    }
    if (this.light) {
      this.light.color.copy(lightColor);
      this.light.position.copy(lightPosition);
      this.light.distance = Math.max(0.01, lightRadius);
      // fake light intensity tuned so a rifle flash lifts the hands about as much as in CS2
      this.light.intensity = light * 6;
    }
  }

  private draw(effect: Effect, system: System, renderer: Operator) {
    const input = renderer.vecTexturesInput?.[0] as
      | string
      | { hTexture: string; TextureControls?: Record<string, number> }
      | undefined;
    const texture = typeof input === "string" ? input : input?.hTexture;
    const atlas = texture && this.library.data?.textures[texture];
    if (!atlas) return;
    const blendMode =
      (renderer.nOutputBlendMode as string | undefined) ?? "PARTICLE_OUTPUT_BLEND_MODE_ALPHA";
    const batch = this.batch(texture, blendMode);
    if (!batch) return;
    const controls = (typeof input === "object" && input.TextureControls) || {};
    const scaleU = controls.flFinalTextureScaleU ?? 1,
      scaleV = controls.flFinalTextureScaleV ?? 1,
      offsetU = controls.flFinalTextureOffsetU ?? 0,
      offsetV = controls.flFinalTextureOffsetV ?? 0;
    const clampV = !!renderer.bClampV;
    const trail = renderer._class === "C_OP_RenderTrails";
    // the spritecard shade: the self-illuminated colour plus the lit diffuse one, overbright, then added to itself
    const shade =
      num(renderer.flOverbrightFactor, system, undefined, 1) *
      (num(renderer.flSelfIllumAmount, system) +
        num(renderer.flDiffuseAmount, system, undefined, 1) * PARTICLE_LIGHT) *
      (1 + num(renderer.flAddSelfAmount, system));
    const radiusScale = num(renderer.flRadiusScale, system, undefined, 1);
    const alphaScale = num(renderer.flAlphaScale, system, undefined, 1);
    const colorScale = vec(renderer.vecColorScale, system, undefined, new T.Vector3(), 1);
    const manual = renderer.nAnimationType === "ANIMATION_TYPE_MANUAL_FRAMES";
    const fit = renderer.nAnimationType === "ANIMATION_TYPE_FIT_LIFETIME";
    const animationRate = manual ? 1 : num(renderer.flAnimationRate, system, undefined, 0.1);
    const clampSize = !trail || !!renderer.bEnableFadingAndClamping;
    const minSize = num(renderer.flMinSize, system, undefined, 0);
    const maxSize = num(renderer.flMaxSize, system, undefined, 5000);
    const startFade = num(renderer.flStartFadeSize, system, undefined, 100000000);
    const endFade = num(renderer.flEndFadeSize, system, undefined, 200000000);
    const lengthScale = num(renderer.flLengthScale, system, undefined, 1);
    const minLength = num(renderer.flMinLength, system, undefined, 0);
    const maxLength = num(renderer.flMaxLength, system, undefined, 2000);
    const fadeIn = Math.max(num(renderer.flLengthFadeInTime, system), 1e-9);
    const constrain = num(renderer.flConstrainRadiusToLengthRatio, system, undefined, 1);
    const forwardShift = num(renderer.flForwardShift, system);
    const oneOverDt = renderer.bIgnoreDT || system.currentStep === 0 ? 1 : 1 / system.currentStep;
    const headColor = vec(renderer.vecHeadColorScale, system, undefined, new T.Vector3(), 1);
    const tailColor = vec(renderer.vecTailColorScale, system, undefined, new T.Vector3(), 1);
    const du = 1 / atlas.cols,
      dv = 1 / atlas.rows;
    for (const p of system.particles) {
      if (batch.count >= MAX_QUADS) break;
      const age = ageOf(system, p);
      const r = saturate(p.color.x * colorScale.x),
        g = saturate(p.color.y * colorScale.y),
        b = saturate(p.color.z * colorScale.z);
      let alpha = saturate(p.f[ALPHA]! * alphaScale);
      let radius = p.f[RADIUS]! * radiusScale;
      const positionScene = v1.copy(p.position).applyMatrix4(effect.space);
      const quad = batch.count;
      const offset = quad * 12;
      // card corners in the order (-1,-1), (1,-1), (1,1), (-1,1), with card uv for each
      const cardU = [0, 1, 1, 0];
      const cardV = [0, 0, 1, 1];
      let headAlpha = alpha,
        tailAlpha = alpha;
      if (trail) {
        const difference = v2.subVectors(p.previous, p.position);
        const distance = Math.max(difference.length(), EPSILON);
        const direction = difference.divideScalar(distance);
        let length = lengthScale * p.f[TRAIL]! * distance * oneOverDt;
        length *= Math.min(1, age / fadeIn);
        length = Math.max(minLength, Math.min(maxLength, length));
        // a short trail is narrowed so it cannot render wider than it is long
        radius = Math.min(radius, constrain * length);
        const headHalf = radius * num(renderer.flRadiusHeadTaper, system, p, 1) * effect.scale;
        const tailHalf = radius * num(renderer.flRadiusTaper, system, p, 1) * effect.scale;
        headAlpha = saturate(alpha * num(renderer.flHeadAlphaScale, system, p, 1));
        tailAlpha = saturate(alpha * num(renderer.flTailAlphaScale, system, p, 1));
        head
          .copy(p.position)
          .addScaledVector(direction, -length * forwardShift)
          .applyMatrix4(effect.space);
        tail
          .copy(p.position)
          .addScaledVector(direction, length * (1 - forwardShift))
          .applyMatrix4(effect.space);
        const along = v3.subVectors(tail, head);
        width.crossVectors(along, v4.subVectors(cameraPosition, positionScene));
        if (width.lengthSq() < 1e-12) width.crossVectors(along, up);
        width.normalize();
        // head at card v 0, tail at 1, u across the width
        corner.copy(head).addScaledVector(width, -headHalf).toArray(batch.position, offset);
        corner
          .copy(head)
          .addScaledVector(width, headHalf)
          .toArray(batch.position, offset + 3);
        corner
          .copy(tail)
          .addScaledVector(width, tailHalf)
          .toArray(batch.position, offset + 6);
        corner
          .copy(tail)
          .addScaledVector(width, -tailHalf)
          .toArray(batch.position, offset + 9);
        if (!(headHalf > 0 || tailHalf > 0)) continue;
      } else {
        const distance = Math.max(1e-6, positionScene.distanceTo(cameraPosition));
        let sceneRadius = radius * effect.scale;
        if (clampSize) {
          sceneRadius = Math.min(Math.max(sceneRadius, minSize * distance), maxSize * distance);
          const fadeStart = startFade * distance;
          if (sceneRadius > endFade * distance) alpha = 0;
          else if (sceneRadius > fadeStart)
            alpha *= 1 - (sceneRadius - fadeStart) / (distance * (endFade - startFade));
        }
        headAlpha = tailAlpha = alpha;
        const roll = p.f[ROLL]!;
        const c = Math.cos(roll) * sceneRadius,
          s = Math.sin(roll) * sceneRadius;
        // card v runs down the screen: (x, y) = (-1, -1) is the bottom left
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].forEach(([x, y], i) => {
          corner
            .copy(positionScene)
            .addScaledVector(right, x! * c - y! * s)
            .addScaledVector(up, x! * s + y! * c)
            .toArray(batch.position, offset + i * 3);
          cardU[i] = (x! + 1) / 2;
          cardV[i] = (1 - y!) / 2;
        });
        if (!(sceneRadius > 0)) continue;
      }
      if (!(headAlpha > 0.002 || tailAlpha > 0.002)) continue;
      const sheetAge = manual ? p.f[FRAME]! : fit ? (p.f[LIFE]! > 0 ? age / p.f[LIFE]! : 0) : age;
      const { a, b: next, blend } = sheetFrame(atlas, p.f[SEQUENCE]!, sheetAge * animationRate);
      for (let i = 0; i < 4; i++) {
        let u = cardU[i]! / scaleU + offsetU;
        let v = cardV[i]! / scaleV + offsetV;
        if (clampV) v = saturate(v);
        u = saturate(u);
        // atlas tiles count rows from the top; three's v runs up from the bottom
        batch.uv[(quad * 4 + i) * 2] = (a[0] + u) * du;
        batch.uv[(quad * 4 + i) * 2 + 1] = 1 - (a[1] + v) * dv;
        batch.uvB[(quad * 4 + i) * 2] = (next[0] + u) * du;
        batch.uvB[(quad * 4 + i) * 2 + 1] = 1 - (next[1] + v) * dv;
        batch.blend[quad * 4 + i] = blend;
        const headEnd = !trail || i < 2;
        const scale = trail ? (headEnd ? headColor : tailColor) : undefined;
        batch.color.set(
          [
            linear(saturate(r * (scale?.x ?? 1))) * shade,
            linear(saturate(g * (scale?.y ?? 1))) * shade,
            linear(saturate(b * (scale?.z ?? 1))) * shade,
            headEnd ? headAlpha : tailAlpha,
          ],
          (quad * 4 + i) * 4,
        );
      }
      batch.count++;
    }
  }

  clear() {
    this.effects = [];
  }

  private batch(texture: string, blend: string) {
    const key = `${texture}|${blend}`;
    let batch = this.batches.get(key);
    if (batch) return batch;
    const map = this.library.texture(texture);
    if (!map) return undefined;
    const lighten = blend === "PARTICLE_OUTPUT_BLEND_MODE_LIGHTEN";
    const additive = blend === "PARTICLE_OUTPUT_BLEND_MODE_ADD";
    const material = new T.ShaderMaterial({
      uniforms: { map: { value: map }, alphaFactor: { value: additive ? 0 : 1 } },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: T.DoubleSide,
      blending: T.CustomBlending,
      blendEquation: lighten ? T.MaxEquation : T.AddEquation,
      blendSrc: T.OneFactor,
      blendDst: lighten ? T.OneFactor : T.OneMinusSrcAlphaFactor,
    });
    const geometry = new T.BufferGeometry();
    const position = new Float32Array(MAX_QUADS * 4 * 3);
    const uv = new Float32Array(MAX_QUADS * 4 * 2);
    const uvB = new Float32Array(MAX_QUADS * 4 * 2);
    const color = new Float32Array(MAX_QUADS * 4 * 4);
    const blendWeights = new Float32Array(MAX_QUADS * 4);
    const index = new Uint16Array(MAX_QUADS * 6);
    for (let q = 0; q < MAX_QUADS; q++)
      index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    const attribute = (array: Float32Array, size: number) =>
      new T.BufferAttribute(array, size).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute("position", attribute(position, 3));
    geometry.setAttribute("uv", attribute(uv, 2));
    geometry.setAttribute("uvB", attribute(uvB, 2));
    geometry.setAttribute("tint", attribute(color, 4));
    geometry.setAttribute("blend", attribute(blendWeights, 1));
    geometry.setIndex(new T.BufferAttribute(index, 1));
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = additive || lighten ? 3 : 2;
    this.group.add(mesh);
    batch = { mesh, position, uv, uvB, color, blend: blendWeights, count: 0 };
    this.batches.set(key, batch);
    return batch;
  }
}

export class MuzzleFlashLibrary {
  data?: FlashData;
  private textures = new Map<string, T.Texture>();

  async load() {
    const response = await assetFetch("/effects/muzzle/flashes.json");
    if (!response.ok) throw new Error("Muzzle flashes could not load");
    this.data = (await response.json()) as FlashData;
    const loader = new T.TextureLoader();
    await Promise.all(
      Object.entries(this.data.textures).map(async ([path, atlas]) => {
        const texture = await loader.loadAsync(assetUrl(`/effects/muzzle/${atlas.file}`));
        texture.colorSpace = T.SRGBColorSpace;
        this.textures.set(path, texture);
      }),
    );
  }

  texture(path: string) {
    return this.textures.get(path);
  }
}

export function flashWeapon(index: number, suppressed: boolean) {
  const slug = accuracyParameters[index]?.slug ?? "";
  if (slug === "m4a1_silencer" || slug === "usp_silencer") return suppressed ? slug : `${slug}_off`;
  return slug;
}
