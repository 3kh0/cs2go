import * as T from "three";
import { accuracyParameters } from "./accuracy";
import { assetFetch, assetUrl } from "./asset-url";
import type { MuzzleAttachment } from "./weapon-motion";

// subset of CS2's particle runtime for unified_weapon_fx; coverage and gaps in packages/assets/public/effects/muzzle/README.md

type Value = number | number[] | Record<string, any> | undefined;
type Operator = Record<string, any> & { _class: string };
type SystemDef = {
  group: number;
  max: number;
  pre: Operator[];
  emit: Operator[];
  init: Operator[];
  op: Operator[];
  render: Operator[];
  children: { name: string; delay: number; disabled: boolean }[];
  configs: Record<string, Record<string, number[]>>;
};
type EffectRef = { system: string; config: string | null; attachment: string; follow: boolean };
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
  textures: Record<string, { file: string; cols: number; rows: number; sequences: number[][] }>;
};
export type FlashKind = "world" | "view" | "ironsight";

const FIELDS = 40;
const LIFE = 1,
  RADIUS = 3,
  ROLL = 4,
  ROLL_SPEED = 5,
  ALPHA = 7,
  SEQUENCE = 9,
  TRAIL = 10,
  SEQUENCE2 = 13,
  SCRATCH = 18,
  FRAME = 38;

type Particle = {
  index: number;
  age: number;
  position: T.Vector3;
  previous: T.Vector3;
  velocity: T.Vector3;
  color: T.Color;
  initialColor: T.Color;
  scratch: T.Vector3;
  f: Float32Array;
  initial: Float32Array;
  cull: number;
};
type System = {
  def: SystemDef;
  effect: Effect;
  particles: Particle[];
  time: number;
  delay: number;
  emitted: boolean[];
  locked: boolean;
  frame: T.Matrix4;
  gravity: T.Vector3;
};
type Effect = {
  anchor: T.Matrix4;
  follow?: (out: T.Matrix4) => boolean;
  cps: number[][];
  systems: System[];
};

const random = (min: number, max: number) => min + Math.random() * (max - min);
function hermite(points: number[][], x: number) {
  if (x <= points[0]![0]!) return points[0]![1]!;
  const last = points[points.length - 1]!;
  if (x >= last[0]!) return last[1]!;
  let i = 0;
  while (x > points[i + 1]![0]!) i++;
  const [x0, y0, , out0] = points[i]!;
  const [x1, y1, in1] = points[i + 1]!;
  const span = x1! - x0!;
  const t = (x - x0!) / span;
  const t2 = t * t,
    t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * y0! +
    (t3 - 2 * t2 + t) * span * out0! +
    (-2 * t3 + 3 * t2) * y1! +
    (t3 - t2) * span * in1!
  );
}

function float(value: Value, system: System | undefined, p?: Particle, fallback = 0): number {
  if (value === undefined) return fallback;
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return value[0] ?? fallback;
  const v = value as Record<string, any>;
  let input: number;
  switch (v.nType) {
    case "PF_TYPE_LITERAL":
      return v.flLiteralValue ?? 0;
    case "PF_TYPE_RANDOM_UNIFORM":
    case "PF_TYPE_RANDOM_BIASED":
      input = random(v.flRandomMin ?? 0, v.flRandomMax ?? 1);
      break;
    case "PF_TYPE_PARTICLE_NUMBER":
      input = p?.index ?? 0;
      break;
    case "PF_TYPE_PARTICLE_NUMBER_NORMALIZED":
      input = p ? p.index / Math.max(1, (system?.def.max ?? 1) - 1) : 0;
      break;
    case "PF_TYPE_PARTICLE_FLOAT":
      input = p?.f[v.nScalarAttribute ?? 3] ?? 0;
      break;
    case "PF_TYPE_PARTICLE_AGE":
      input = p?.age ?? 0;
      break;
    case "PF_TYPE_PARTICLE_AGE_NORMALIZED":
      input = p ? p.age / Math.max(1e-4, p.f[LIFE]!) : 0;
      break;
    case "PF_TYPE_CONTROL_POINT_COMPONENT":
      input = system?.effect.cps[v.nControlPoint ?? 0]?.[v.nVectorComponent ?? 0] ?? 0;
      break;
    default:
      input = v.flLiteralValue ?? 0;
  }
  let out = input;
  switch (v.nMapType) {
    case "PF_MAP_TYPE_REMAP":
    case "PF_MAP_TYPE_REMAP_BIASED": {
      const i0 = v.flInput0 ?? 0,
        i1 = v.flInput1 ?? 1;
      const t = T.MathUtils.clamp((input - i0) / (i1 - i0 || 1), 0, 1);
      out = T.MathUtils.lerp(v.flOutput0 ?? 0, v.flOutput1 ?? 1, t);
      break;
    }
    case "PF_MAP_TYPE_CURVE":
      out = v.curve ? hermite(v.curve, input) : input;
      break;
    case "PF_MAP_TYPE_MULT":
      out = input * (v.flMultFactor ?? 1);
  }
  if (v.bHasRandomSignFlip && Math.random() < 0.5) out = -out;
  return out;
}
function vector(value: Value, out: T.Vector3, p?: Particle) {
  if (value === undefined) return out.set(0, 0, 0);
  if (Array.isArray(value)) return out.set(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
  const v = value as Record<string, any>;
  if (v.nType === "PVEC_TYPE_PARTICLE_VECTOR" && p) {
    const field = v.nVectorAttribute ?? 6;
    if (field === 0) return out.copy(p.position);
    if (field === 2) return out.copy(p.previous);
    if (field === 17) return out.copy(p.scratch);
    return out.set(p.color.r, p.color.g, p.color.b);
  }
  if (v.nType === "PVEC_TYPE_LITERAL_COLOR") {
    const c = v.LiteralColor ?? [255, 255, 255];
    return out.set(c[0] / 255, c[1] / 255, c[2] / 255);
  }
  if (v.vLiteralValue) return out.fromArray(v.vLiteralValue);
  return out.set(0, 0, 0);
}
function setField(p: Particle, field: number, value: number, method?: string) {
  if (method === "PARTICLE_SET_SCALE_INITIAL_VALUE") p.f[field] = p.initial[field]! * value;
  else if (method === "PARTICLE_SET_SCALE_CURRENT_VALUE") p.f[field] = p.f[field]! * value;
  else if (method === "PARTICLE_SET_ADD_TO_INITIAL_VALUE") p.f[field] = p.initial[field]! + value;
  else p.f[field] = value;
}

const scratchA = new T.Vector3();
const scratchB = new T.Vector3();
function initialize(system: System, p: Particle) {
  const cps = system.effect.cps;
  for (const o of system.def.init) {
    switch (o._class) {
      case "C_INIT_CreateWithinSphereTransform": {
        const radius = random(o.fRadiusMin ?? 0, o.fRadiusMax ?? 0);
        const bias = vector(o.vecDistanceBias ?? [1, 1, 1], scratchA);
        const dir = scratchB.randomDirection().multiply(bias);
        const abs = o.vecDistanceBiasAbs as number[] | undefined;
        if (abs) {
          if (abs[0]) dir.x = Math.abs(dir.x);
          if (abs[1]) dir.y = Math.abs(dir.y);
          if (abs[2]) dir.z = Math.abs(dir.z);
        }
        p.position.addScaledVector(dir, radius);
        const speed = random(o.fSpeedMin ?? 0, o.fSpeedMax ?? 0);
        p.velocity.addScaledVector(dir.normalize(), speed);
        const min = vector(o.LocalCoordinateSystemSpeedMin, scratchA);
        const max = vector(o.LocalCoordinateSystemSpeedMax, scratchB);
        p.velocity.x += random(min.x, max.x);
        p.velocity.y += random(min.y, max.y);
        p.velocity.z += random(min.z, max.z);
        break;
      }
      case "C_INIT_PositionOffset": {
        const min = vector(o.OffsetMin, scratchA);
        const max = vector(o.OffsetMax, scratchB);
        p.position.x += random(min.x, max.x);
        p.position.y += random(min.y, max.y);
        p.position.z += random(min.z, max.z);
        break;
      }
      case "C_INIT_PositionWarp": {
        const min = vector(o.vecWarpMin ?? [1, 1, 1], scratchA);
        const max = vector(o.vecWarpMax ?? [1, 1, 1], scratchB);
        const t = Math.random();
        p.position.x *= T.MathUtils.lerp(min.x, max.x, t);
        p.position.y *= T.MathUtils.lerp(min.y, max.y, t);
        p.position.z *= T.MathUtils.lerp(min.z, max.z, t);
        break;
      }
      case "C_INIT_PositionWarpScalar": {
        const min = vector(o.vecWarpMin ?? [1, 1, 1], scratchA);
        const max = vector(o.vecWarpMax ?? [1, 1, 1], scratchB);
        const t = T.MathUtils.clamp(float(o.InputValue, system, p), 0, 1);
        p.position.x *= T.MathUtils.lerp(min.x, max.x, t);
        p.position.y *= T.MathUtils.lerp(min.y, max.y, t);
        p.position.z *= T.MathUtils.lerp(min.z, max.z, t);
        break;
      }
      case "C_INIT_VelocityRandom": {
        const speed = random(o.fSpeedMin ?? 0, o.fSpeedMax ?? 0);
        p.velocity.addScaledVector(scratchA.randomDirection(), speed);
        const min = vector(o.LocalCoordinateSystemSpeedMin, scratchA);
        const max = vector(o.LocalCoordinateSystemSpeedMax, scratchB);
        p.velocity.x += random(min.x, max.x);
        p.velocity.y += random(min.y, max.y);
        p.velocity.z += random(min.z, max.z);
        break;
      }
      case "C_INIT_InitialVelocityNoise": {
        const min = vector(o.vecOutputMin, scratchA);
        const max = vector(o.vecOutputMax ?? [1, 1, 1], scratchB);
        p.velocity.x += random(min.x, max.x);
        p.velocity.y += random(min.y, max.y);
        p.velocity.z += random(min.z, max.z);
        break;
      }
      case "C_INIT_VelocityFromNormal":
        p.velocity.addScaledVector(
          scratchA.randomDirection(),
          random(o.fSpeedMin ?? 0, o.fSpeedMax ?? 0),
        );
        break;
      case "C_INIT_RingWave": {
        const perOrbit = float(o.flParticlesPerOrbit, system, p, 1) || 1;
        const angle = o.bEvenDistribution
          ? (p.index / perOrbit) * Math.PI * 2
          : Math.random() * Math.PI * 2;
        const radius = float(o.flInitialRadius, system, p);
        // ring in the plane across the barrel once pitched 90 degrees
        const ring = scratchA.set(0, Math.cos(angle), Math.sin(angle));
        if (!float(o.flPitch, system, p)) ring.set(Math.cos(angle), Math.sin(angle), 0);
        p.position.addScaledVector(ring, radius);
        p.velocity.addScaledVector(
          ring,
          random(float(o.flInitialSpeedMin, system, p), float(o.flInitialSpeedMax, system, p)),
        );
        break;
      }
      case "C_INIT_InitFloat":
      case "C_INIT_InitFloatCollection": {
        const field = o.nOutputField ?? RADIUS;
        let value = float(o.InputValue, system, p);
        if (field === ROLL || field === 12) value = T.MathUtils.degToRad(value);
        setField(p, field, value, o.nSetMethod);
        if (!o.nSetMethod) p.initial[field] = p.f[field]!;
        break;
      }
      case "C_INIT_CreationNoise": {
        const field = o.nFieldOutput ?? RADIUS;
        p.f[field] = random(o.flOutputMin ?? 0, o.flOutputMax ?? 1);
        p.initial[field] = p.f[field]!;
        break;
      }
      case "C_INIT_InitVec": {
        const field = o.nOutputField ?? 6;
        const value = vector(o.InputValue, scratchA, p);
        if (field === 0) p.position.copy(value);
        else if (field === 2) p.previous.copy(value);
        else if (field === 17) p.scratch.copy(value);
        else if (field === 6) p.color.setRGB(value.x, value.y, value.z);
        break;
      }
      case "C_INIT_RemapScalarToVector": {
        const input = p.f[o.nFieldInput ?? SCRATCH]!;
        const t = T.MathUtils.clamp(
          (input - (o.flInputMin ?? 0)) / ((o.flInputMax ?? 1) - (o.flInputMin ?? 0) || 1),
          0,
          1,
        );
        const out = vector(o.vecOutputMin, scratchA).lerp(
          vector(o.vecOutputMax ?? [1, 1, 1], scratchB),
          t,
        );
        const field = o.nFieldOutput ?? 0;
        if (field === 0) p.position.copy(out);
        else if (field === 17) p.scratch.copy(out);
        else if (field === 6) p.color.setRGB(out.x, out.y, out.z);
        break;
      }
      case "C_INIT_RandomColor": {
        const min = o.ColorMin ?? [255, 255, 255];
        const max = o.ColorMax ?? [255, 255, 255];
        const t = Math.random();
        p.color.setRGB(
          T.MathUtils.lerp(min[0], max[0], t) / 255,
          T.MathUtils.lerp(min[1], max[1], t) / 255,
          T.MathUtils.lerp(min[2], max[2], t) / 255,
          T.SRGBColorSpace,
        );
        break;
      }
      case "C_INIT_RandomSequence":
        p.f[SEQUENCE] = Math.floor(random(o.nSequenceMin ?? 0, (o.nSequenceMax ?? 0) + 1));
        break;
      case "C_INIT_RandomSecondSequence":
        p.f[SEQUENCE2] = Math.floor(random(o.nSequenceMin ?? 0, (o.nSequenceMax ?? 0) + 1));
        break;
      case "C_INIT_GlobalScale":
        p.f[RADIUS] = p.f[RADIUS]! * (cps[o.nScaleControlPointNumber ?? -1]?.[0] ?? 1);
        break;
    }
  }
  p.initial.set(p.f);
  p.initialColor.copy(p.color);
  p.previous.copy(p.position);
}

function spawnParticle(system: System, index: number): Particle {
  const p: Particle = {
    index,
    age: 0,
    position: new T.Vector3(),
    previous: new T.Vector3(),
    velocity: new T.Vector3(),
    color: new T.Color(1, 1, 1),
    initialColor: new T.Color(1, 1, 1),
    scratch: new T.Vector3(),
    f: new Float32Array(FIELDS),
    initial: new Float32Array(FIELDS),
    cull: Math.random(),
  };
  p.f[LIFE] = 1;
  p.f[RADIUS] = 5;
  p.f[ALPHA] = 1;
  p.f[TRAIL] = 0.1;
  p.initial.set(p.f);
  initialize(system, p);
  return p;
}

function update(system: System, dt: number) {
  system.time += dt;
  if (system.time < 0) return;
  system.def.emit.forEach((o, i) => {
    if (system.emitted[i] || system.time < float(o.flStartTime, system)) return;
    system.emitted[i] = true;
    // a delayed child of a following effect emits at the attachment's current place
    if (system.effect.follow && !system.particles.length) {
      system.frame.copy(system.effect.anchor);
      const e = system.frame.elements;
      system.gravity.set(e[1]!, e[5]!, e[9]!).normalize();
    }
    const count = Math.min(
      Math.round(float(o.nParticlesToEmit, system, undefined, 100)),
      system.def.max - system.particles.length,
    );
    for (let k = 0; k < count; k++)
      system.particles.push(spawnParticle(system, system.particles.length));
  });
  for (const p of system.particles) {
    p.age += dt;
    p.previous.copy(p.position);
    for (const o of system.def.op) {
      switch (o._class) {
        case "C_OP_BasicMovement": {
          const drag = o.fDrag ?? 0;
          // Source gravity is world z; the particles live in the muzzle frame
          p.velocity.addScaledVector(system.gravity, vector(o.Gravity, scratchA).z * dt);
          if (drag) p.velocity.multiplyScalar(Math.pow(1 - Math.min(drag, 0.99), dt * 30));
          p.position.addScaledVector(p.velocity, dt);
          break;
        }
        case "C_OP_MaxVelocity": {
          const max = o.flMaxVelocity ?? 0;
          if (p.velocity.length() > max) p.velocity.setLength(max);
          break;
        }
        case "C_OP_FadeOut": {
          const fade = random(o.flFadeOutTimeMin ?? 0.25, o.flFadeOutTimeMax ?? 0.25);
          const life = p.f[LIFE]!;
          const window = o.bProportional === false ? fade : fade * life;
          const t = T.MathUtils.clamp((life - p.age) / Math.max(1e-4, window), 0, 1);
          p.f[ALPHA] = p.initial[ALPHA]! * t;
          break;
        }
        case "C_OP_FadeIn": {
          const fade = random(o.flFadeInTimeMin ?? 0.25, o.flFadeInTimeMax ?? 0.25);
          const window = o.bProportional === false ? fade : fade * p.f[LIFE]!;
          p.f[ALPHA] = p.f[ALPHA]! * T.MathUtils.clamp(p.age / Math.max(1e-4, window), 0, 1);
          break;
        }
        case "C_OP_InterpolateRadius": {
          const t = T.MathUtils.clamp(p.age / Math.max(1e-4, p.f[LIFE]!), 0, 1);
          const bias = o.flBias ?? 0.5;
          const biased = t / ((1 / bias - 2) * (1 - t) + 1);
          p.f[RADIUS] =
            p.initial[RADIUS]! * T.MathUtils.lerp(o.flStartScale ?? 1, o.flEndScale ?? 1, biased);
          break;
        }
        case "C_OP_RampScalarLinearSimple": {
          if (p.age < (o.flStartTime ?? 0) || ((o.flEndTime ?? -1) >= 0 && p.age > o.flEndTime))
            break;
          const field = o.nField ?? RADIUS;
          p.f[field] = p.f[field]! + (o.Rate ?? 0) * dt;
          break;
        }
        case "C_OP_SetFloat":
          setField(p, o.nOutputField ?? RADIUS, float(o.InputValue, system, p), o.nSetMethod);
          break;
        case "C_OP_LerpScalar": {
          const field = o.nFieldOutput ?? RADIUS;
          const t = T.MathUtils.clamp(
            (p.age / Math.max(1e-4, p.f[LIFE]!) - (o.flStartTime ?? 0)) /
              ((o.flEndTime ?? 1) - (o.flStartTime ?? 0) || 1),
            0,
            1,
          );
          p.f[field] = T.MathUtils.lerp(p.initial[field]!, o.flOutput ?? 1, t);
          break;
        }
        case "C_OP_ColorInterpolate": {
          const fade = o.ColorFade ?? [255, 255, 255];
          const start = o.flFadeStartTime ?? 0,
            end = o.flFadeEndTime ?? 1;
          const t = T.MathUtils.clamp(
            (p.age / Math.max(1e-4, p.f[LIFE]!) - start) / (end - start || 1),
            0,
            1,
          );
          p.color.setRGB(fade[0] / 255, fade[1] / 255, fade[2] / 255, T.SRGBColorSpace);
          p.color.lerpColors(p.initialColor, p.color, t);
          break;
        }
        case "C_OP_SpinUpdate":
          p.f[ROLL] = p.f[ROLL]! + p.f[ROLL_SPEED]! * dt;
          break;
        case "C_OP_Spin":
          p.f[ROLL] = p.f[ROLL]! + T.MathUtils.degToRad(o.nSpinRateDegrees ?? 0) * dt;
          break;
        case "C_OP_Cull":
          if (p.age / p.f[LIFE]! > (o.flCullStart ?? 0) && p.cull < (o.flCullPerc ?? 0.5))
            p.age = p.f[LIFE]!;
          break;
      }
    }
  }
  system.particles = system.particles.filter((p) => p.age < p.f[LIFE]!);
}

function instantiate(effect: Effect, name: string, defs: Record<string, SystemDef>, delay: number) {
  const def = defs[name];
  if (!def) return;
  const locked = def.op.some((o) => o._class === "C_OP_PositionLock");
  const system: System = {
    def,
    effect,
    particles: [],
    time: -delay,
    delay,
    emitted: def.emit.map(() => false),
    locked,
    frame: effect.anchor.clone(),
    gravity: new T.Vector3(),
  };
  const e = system.frame.elements;
  system.gravity.set(e[1]!, e[5]!, e[9]!).normalize();
  if (def.max > 0) effect.systems.push(system);
  const disabled = new Set<number>();
  for (const o of def.pre) {
    if (o._class !== "C_OP_ChooseRandomChildrenInGroup") continue;
    const group = o.nChildGroupID ?? 1;
    const members = def.children
      .map((child, i) => ({ i, group: defs[child.name]?.group ?? 0 }))
      .filter((m) => m.group === group)
      .map((m) => m.i);
    const keep = Math.round(float(o.flNumberOfChildren, system, undefined, 1));
    for (let k = members.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1));
      [members[k], members[j]] = [members[j]!, members[k]!];
    }
    for (const i of members.slice(keep)) disabled.add(i);
  }
  def.children.forEach((child, i) => {
    if (!child.disabled && !disabled.has(i))
      instantiate(effect, child.name, defs, delay + child.delay);
  });
}

type Batch = {
  mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  position: Float32Array;
  uv: Float32Array;
  color: Float32Array;
  count: number;
};
const MAX_QUADS = 768;
const vertexShader = `attribute vec4 tint; varying vec2 vUv; varying vec4 vTint;
  void main(){ vUv=uv; vTint=tint; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`;
const fragmentShader = (
  premultiply: boolean,
) => `uniform sampler2D map; varying vec2 vUv; varying vec4 vTint;
  void main(){ vec4 texel=texture2D(map,vUv);
    ${premultiply ? "gl_FragColor=vec4(texel.rgb*texel.a*vTint.rgb*vTint.a,1.);" : "gl_FragColor=vec4(texel.rgb*vTint.rgb,texel.a*vTint.a);"}
    #include <colorspace_fragment>
  }`;

const corner = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];
const right = new T.Vector3();
const up = new T.Vector3();
const world = new T.Vector3();
const axis = new T.Vector3();
const lateral = new T.Vector3();
const toCamera = new T.Vector3();
const local = new T.Vector3();
const tail = new T.Vector3();
const lightColor = new T.Color();
const lightTint = new T.Color();
const lightPosition = new T.Vector3();

export class MuzzleFlashLayer {
  private effects: Effect[] = [];
  private batches = new Map<string, Batch>();
  private group = new T.Group();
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

  // `place` writes the attachment's frame in Source inches; PATTACH_POINT_FOLLOW keeps calling it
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
    const offsets = (ref.config && data.systems[ref.system]?.configs[ref.config]) || {};
    const cps: number[][] = [];
    for (const [cp, value] of Object.entries(offsets)) cps[Number(cp)] = value;
    const effect: Effect = {
      anchor,
      follow: ref.follow ? (out) => place(attachment, out) : undefined,
      cps,
      systems: [],
    };
    instantiate(effect, ref.system, data.systems, 0);
    if (this.effects.length > 48) this.effects.shift();
    this.effects.push(effect);
  }

  get active() {
    return this.effects.length > 0;
  }

  update(dt: number, camera: T.Camera) {
    for (const effect of this.effects) {
      if (effect.follow && !effect.follow(effect.anchor)) effect.follow = undefined;
      for (const system of effect.systems) update(system, Math.min(dt, 0.05));
    }
    this.effects = this.effects.filter((effect) =>
      effect.systems.some((s) => s.particles.length > 0 || s.emitted.some((e) => !e)),
    );
    for (const batch of this.batches.values()) batch.count = 0;
    camera.updateMatrixWorld();
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    const cameraPosition = toCamera.setFromMatrixPosition(camera.matrixWorld);
    const projection = (camera as T.PerspectiveCamera).projectionMatrix?.elements[5] ?? 1;
    let light = 0;
    let lightRadius = 0;
    for (const effect of this.effects)
      for (const system of effect.systems) {
        const frame = system.locked ? effect.anchor : system.frame;
        const scale = frame.getMaxScaleOnAxis();
        for (const renderer of system.def.render) {
          if (renderer._class === "C_OP_RenderStandardLight") {
            const colorScale = vector(renderer.vecColorScale ?? [1, 1, 1], scratchA);
            for (const p of system.particles) {
              const strength = p.f[ALPHA]! * (renderer.flIntensity ?? 1);
              if (strength <= light) continue;
              light = strength;
              lightColor
                .copy(p.color)
                .multiply(lightTint.setRGB(colorScale.x, colorScale.y, colorScale.z));
              lightPosition.copy(p.position).applyMatrix4(frame);
              lightRadius = p.f[RADIUS]! * (renderer.flRadiusMultiplier ?? 1) * scale;
            }
            continue;
          }
          const texture = renderer.vecTexturesInput?.[0] as string | undefined;
          const atlas = texture && this.library.data?.textures[texture];
          if (!atlas) continue;
          const batch = this.batch(texture, renderer.nOutputBlendMode as string | undefined);
          if (!batch) continue;
          const overbright = float(renderer.flOverbrightFactor, system, undefined, 1);
          const radiusScale = float(renderer.flRadiusScale, system, undefined, 1);
          const alphaScale = float(renderer.flAlphaScale, system, undefined, 1);
          const colorScale = vector(renderer.vecColorScale ?? [1, 1, 1], scratchB);
          if (colorScale.lengthSq() === 0) colorScale.set(1, 1, 1);
          const trail = renderer._class === "C_OP_RenderTrails";
          const maxSize = float(renderer.flMaxSize, system, undefined, Infinity);
          const startFade = float(renderer.flStartFadeSize, system, undefined, Infinity);
          const endFade = float(renderer.flEndFadeSize, system, undefined, Infinity);
          const lengthScale = float(renderer.flLengthScale, system, undefined, 1);
          const minLength = float(renderer.flMinLength, system, undefined, 0);
          const maxLength = float(renderer.flMaxLength, system, undefined, 2000);
          const lengthFadeIn = float(renderer.flLengthFadeInTime, system, undefined, 0);
          for (const p of system.particles) {
            if (batch.count >= MAX_QUADS) break;
            world.copy(p.position).applyMatrix4(frame);
            let radius = p.f[RADIUS]! * radiusScale * scale;
            const distance = Math.max(1e-3, world.distanceTo(cameraPosition));
            const screen = (radius * projection) / distance;
            if (screen > maxSize) radius *= maxSize / screen;
            let alpha = p.f[ALPHA]! * alphaScale;
            if (endFade < Infinity)
              alpha *=
                1 - T.MathUtils.clamp((screen - startFade) / (endFade - startFade || 1), 0, 1);
            if (!(alpha > 0.002) || !(radius > 0)) continue;
            const sequences = atlas.sequences;
            const [start, count] = sequences[Math.min(sequences.length - 1, p.f[SEQUENCE]! | 0)]!;
            const fraction =
              renderer.nAnimationType === "ANIMATION_TYPE_MANUAL_FRAMES"
                ? p.f[FRAME]!
                : p.age / Math.max(1e-4, p.f[LIFE]!);
            const cell = start! + Math.min(count! - 1, Math.max(0, Math.floor(fraction * count!)));
            const u0 = (cell % atlas.cols) / atlas.cols;
            const v0 = 1 - (Math.floor(cell / atlas.cols) + 1) / atlas.rows;
            const du = 1 / atlas.cols,
              dv = 1 / atlas.rows;
            const quad = batch.count++;
            const r = p.color.r * colorScale.x * overbright,
              g = p.color.g * colorScale.y * overbright,
              b = p.color.b * colorScale.z * overbright;
            if (trail) {
              // trails grow from nothing over flLengthFadeInTime, as in Source's sprite trails
              const fadeIn = lengthFadeIn > 0 ? Math.min(1, p.age / lengthFadeIn) : 1;
              const length = T.MathUtils.clamp(
                p.velocity.length() * p.f[TRAIL]! * lengthScale * fadeIn,
                minLength,
                maxLength,
              );
              axis
                .copy(p.velocity.lengthSq() > 1e-6 ? p.velocity : local.set(1, 0, 0))
                .normalize()
                .transformDirection(frame)
                .multiplyScalar(length * scale);
              lateral
                .copy(axis)
                .cross(local.subVectors(cameraPosition, world))
                .normalize()
                .multiplyScalar(radius);
              const offset = quad * 12;
              tail.subVectors(world, axis);
              local.subVectors(tail, lateral).toArray(batch.position, offset);
              local.addVectors(tail, lateral).toArray(batch.position, offset + 3);
              local.addVectors(world, lateral).toArray(batch.position, offset + 6);
              local.subVectors(world, lateral).toArray(batch.position, offset + 9);
            } else {
              const roll = p.f[ROLL]!;
              const c = Math.cos(roll) * radius,
                s = Math.sin(roll) * radius;
              corner.forEach(([x, y], i) => {
                local
                  .copy(world)
                  .addScaledVector(right, x! * c - y! * s)
                  .addScaledVector(up, x! * s + y! * c)
                  .toArray(batch.position, (quad * 4 + i) * 3);
              });
            }
            corner.forEach(([x, y], i) => {
              batch.uv[(quad * 4 + i) * 2] = u0 + ((x! + 1) / 2) * du;
              batch.uv[(quad * 4 + i) * 2 + 1] = v0 + ((y! + 1) / 2) * dv;
              batch.color.set([r, g, b, alpha], (quad * 4 + i) * 4);
            });
          }
        }
      }
    for (const batch of this.batches.values()) {
      const geometry = batch.mesh.geometry;
      geometry.setDrawRange(0, batch.count * 6);
      for (const name of ["position", "uv", "tint"]) geometry.getAttribute(name).needsUpdate = true;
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

  clear() {
    this.effects = [];
  }

  private batch(texture: string, blend: string | undefined) {
    const key = `${texture}|${blend ?? "alpha"}`;
    let batch = this.batches.get(key);
    if (batch) return batch;
    const map = this.library.texture(texture);
    if (!map) return undefined;
    const additive = blend === "PARTICLE_OUTPUT_BLEND_MODE_ADD";
    const lighten = blend === "PARTICLE_OUTPUT_BLEND_MODE_LIGHTEN";
    const material = new T.ShaderMaterial({
      uniforms: { map: { value: map } },
      vertexShader,
      fragmentShader: fragmentShader(additive || lighten),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: T.DoubleSide,
      blending: additive || lighten ? T.CustomBlending : T.NormalBlending,
      blendEquation: lighten ? T.MaxEquation : T.AddEquation,
      blendSrc: T.OneFactor,
      blendDst: T.OneFactor,
    });
    const geometry = new T.BufferGeometry();
    const position = new Float32Array(MAX_QUADS * 4 * 3);
    const uv = new Float32Array(MAX_QUADS * 4 * 2);
    const color = new Float32Array(MAX_QUADS * 4 * 4);
    const index = new Uint16Array(MAX_QUADS * 6);
    for (let q = 0; q < MAX_QUADS; q++)
      index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    geometry.setAttribute(
      "position",
      new T.BufferAttribute(position, 3).setUsage(T.DynamicDrawUsage),
    );
    geometry.setAttribute("uv", new T.BufferAttribute(uv, 2).setUsage(T.DynamicDrawUsage));
    geometry.setAttribute("tint", new T.BufferAttribute(color, 4).setUsage(T.DynamicDrawUsage));
    geometry.setIndex(new T.BufferAttribute(index, 1));
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = additive || lighten ? 3 : 2;
    this.group.add(mesh);
    batch = { mesh, position, uv, color, count: 0 };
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
