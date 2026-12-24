import * as T from "three";
import { assetUrl } from "./asset-url";
import {
  ParticleLayer,
  ParticleLibrary,
  type Effect,
  type ParticleGround,
  type ParticleSnapshot,
  type ParticleTrace,
} from "./particles";

// CS2's grenade detonations and fires on the shared particle runtime, with the scorch marks they leave and
// the light they throw. Sources, assumptions and limits are in
// packages/assets/public/effects/grenades/README.md.

const INCH = 0.0254;
const HE = "explosions_fx/explosion_hegrenade_brief";
const HE_DUST = "he_dust";
const FLASH = "explosions_fx/explosion_flashbang";
const FLASH_PUFF = "flash_puff";
const FIRE = {
  molotov: "inferno_fx/molotov_groundfire",
  incendiary: "inferno_fx/incendiary_groundfire",
} as const;
const REMNANT = "inferno_fx/molotov_groundfire_remnant";
const FIRE_SMOKE = "inferno_fx/molotov_groundfire_endcap_groundsmoke";
const FIRE_EMBERS = "inferno_fx/molotov_groundfire_endcap_ground";
const DECOY = "weapons/cs_weapon_fx/weapon_decoy_ground_effect";
const DECOY_SHOT = "weapons/cs_weapon_fx/weapon_decoy_ground_effect_shot";

export const SCORCH_LIMIT = 192;
const SCORCH_PIECES = 6;
const LIGHT_LIMIT = 6;
const FILL_PER_CELL = 7;
// seconds a fire takes to reach the edge of its patch
const SPREAD_TIME = 0.7;

export class GrenadeLibrary extends ParticleLibrary {
  scorch?: T.Texture;

  constructor() {
    super("/effects/grenades", "grenades.json");
  }

  override async load() {
    const [scorch] = await Promise.all([
      new T.TextureLoader().loadAsync(assetUrl("/effects/grenades/scorch.webp")),
      super.load(),
    ]);
    scorch.colorSpace = T.NoColorSpace;
    scorch.anisotropy = 4;
    this.scorch = scorch;
  }

  // sent to the GPU while loading, so the first detonation does not stall on it
  upload(renderer: T.WebGLRenderer) {
    if (this.scorch) renderer.initTexture(this.scorch);
    for (const path of Object.keys(this.data?.textures ?? {})) {
      const texture = this.texture(path);
      if (texture) renderer.initTexture(texture);
    }
  }
}

type FirePoint = { position: T.Vector3; normal: T.Vector3; distance: number; heat: number };
export type FirePatch = { fill: FirePoint[]; edge: FirePoint[]; reach: number };

// the points CS2 reads from its fire snapshots, rebuilt over the cells that burn so the flames cover the
// damaging area and sit on the floor
export function firePatch(
  center: T.Vector3,
  cells: readonly T.Vector3[],
  spacing: number,
  ground?: ParticleGround,
  random: () => number = Math.random,
): FirePatch {
  const up = new T.Vector3();
  const settle = (point: T.Vector3) => {
    if (!ground) return true;
    point.y += 0.4;
    const floor = ground(point, 1.2, up);
    if (floor === undefined) return false;
    point.y = floor;
    return true;
  };
  const make = (position: T.Vector3, normal: T.Vector3): FirePoint => {
    const distance = Math.hypot(position.x - center.x, position.z - center.z);
    return { position, normal, distance, heat: 0 };
  };
  const fill: FirePoint[] = [],
    edge: FirePoint[] = [];
  let reach = spacing;
  for (const cell of cells)
    reach = Math.max(reach, Math.hypot(cell.x - center.x, cell.z - center.z) + spacing / 2);
  for (const cell of cells) {
    for (let i = 0; i < FILL_PER_CELL; i++) {
      const position = cell.clone();
      position.x += (random() - 0.5) * spacing * 1.1;
      position.z += (random() - 0.5) * spacing * 1.1;
      if (!settle(position)) continue;
      const outward = new T.Vector3(position.x - center.x, 0, position.z - center.z);
      if (outward.lengthSq() < 1e-4) outward.set(1, 0, 0);
      const point = make(position, outward.normalize());
      point.heat = T.MathUtils.clamp(random() * 0.7 + 0.45 * (1 - point.distance / reach), 0.05, 1);
      fill.push(point);
    }
    for (let i = 0; i < 8; i++) {
      const angle = ((i + random() * 0.6) * Math.PI) / 4;
      const normal = new T.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const position = cell.clone().addScaledVector(normal, spacing * 0.6);
      const inside = cells.some(
        (other) =>
          other !== cell &&
          Math.hypot(other.x - position.x, other.z - position.z) < spacing * 0.65 &&
          Math.abs(other.y - position.y) < 0.8,
      );
      if (!inside && settle(position)) edge.push(make(position, normal));
    }
  }
  const nearest = (a: FirePoint, b: FirePoint) => a.distance - b.distance;
  return { fill: fill.sort(nearest), edge: edge.sort(nearest), reach };
}

const snapshotOf = (points: FirePoint[]): ParticleSnapshot => ({
  count: 0,
  positions: points.map((p) => p.position),
  normals: points.map((p) => p.normal),
  // the shipped snapshots' opacity, and a scratch float that is 30 inches of radius at full opacity
  floats: { 7: points.map((p) => p.heat), 18: points.map((p) => Math.max(10, p.heat * 30)) },
});
const reached = (points: FirePoint[], distance: number) => {
  let count = 0;
  while (count < points.length && points[count]!.distance <= distance) count++;
  return Math.max(count, Math.min(3, points.length));
};

type Light = {
  position: T.Vector3;
  color: T.Color;
  radius: number;
  age: number;
  strength: (age: number) => number;
};
type LightView = { mesh: T.Mesh<T.BoxGeometry, T.ShaderMaterial>; sphere: T.Sphere };

export type GrenadeFire = {
  effects: Effect[];
  patch: FirePatch;
  fill: ParticleSnapshot;
  edge: ParticleSnapshot;
  position: T.Vector3;
  age: number;
  light: Light;
  stoppedAt?: number;
};
export type GrenadeDecoy = { effect?: Effect };

const scorchVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 mark;
attribute vec4 piece;
uniform float time;
varying vec2 vUv;
varying float vStrength;
void main() {
  vec2 within = piece.xy + uv * piece.zw;
  vUv = vec2((mark.x + within.x) * 0.5, within.y);
  vStrength = mark.w * clamp((time - mark.y) / mark.z, 0.0, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const scorchFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
varying vec2 vUv;
varying float vStrength;
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(vec3(1.0 - min(0.92, texture2D(map, vUv).a * vStrength)), 1.0);
}
`;

const lightVertex = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
// multiplies what is already drawn, so surfaces keep their own colour whatever material drew them
const lightFragment = /* glsl */ `
uniform highp sampler2D depthMap;
uniform vec4 viewport;
uniform mat4 inverseProjection;
uniform vec3 center;
uniform vec3 color;
uniform float radius;
void main() {
  vec2 frame = (gl_FragCoord.xy - viewport.xy) / viewport.zw;
  float depth = texture2D(depthMap, frame).r;
  if (depth >= 1.0) discard;
  vec4 view = inverseProjection * vec4(vec3(frame, depth) * 2.0 - 1.0, 1.0);
  vec3 point = view.xyz / view.w;
  vec3 toLight = center - point;
  float reach = dot(toLight, toLight) / (radius * radius);
  if (reach >= 1.0) discard;
  vec3 normal = normalize(cross(dFdx(point), dFdy(point)));
  float facing = clamp(dot(normal, normalize(toLight)), 0.0, 1.0);
  gl_FragColor = vec4(color * (1.0 - reach) * (1.0 - reach) * (0.3 + 0.7 * facing), 1.0);
}
`;

const v1 = new T.Vector3();
const v2 = new T.Vector3();
const ray = new T.Vector3();
const xAxis = new T.Vector3();
const yAxis = new T.Vector3();
const matrix = new T.Matrix4();
const basis = new T.Matrix4();
const quaternion = new T.Quaternion();
const size = new T.Vector3();
const frustum = new T.Frustum();
const projection = new T.Matrix4();
const viewCenter = new T.Vector3();

// control point 0 with Source's z axis up, scaled to inches
const anchorAt = (point: T.Vector3, scale = 1) =>
  new T.Matrix4()
    .makeRotationX(-Math.PI / 2)
    .scale(size.setScalar(INCH * scale))
    .setPosition(point);

export class GrenadeEffects {
  readonly library: GrenadeLibrary;
  private scene: T.Object3D;
  private particles: ParticleLayer;
  private fires = new Set<GrenadeFire>();
  private lights: Light[] = [];
  private lightViews: LightView[] = [];
  private lightBox = new T.BoxGeometry(2, 2, 2);
  private scorches?: T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>;
  private marks?: T.InstancedBufferAttribute;
  private pieces?: T.InstancedBufferAttribute;
  private nextMark = 0;
  private clock = 0;
  private depth = {
    depthMap: { value: null as T.Texture | null },
    viewport: { value: new T.Vector4() },
    inverseProjection: { value: new T.Matrix4() },
  };
  trace?: ParticleTrace;
  ground?: ParticleGround;
  surfaceHit?: (origin: T.Vector3, direction: T.Vector3, far: number) => boolean;
  sampleSun?: (point: T.Vector3) => number;

  constructor(library: GrenadeLibrary, scene: T.Object3D) {
    this.library = library;
    this.scene = scene;
    this.particles = new ParticleLayer(library, scene, {
      limit: 64,
      name: "grenade-effects",
      alternateAlpha: true,
    });
  }

  private options(point: T.Vector3) {
    const sun = this.sampleSun ? T.MathUtils.clamp(this.sampleSun(point), 0, 1) : 1;
    return { trace: this.trace, ground: this.ground, light: T.MathUtils.lerp(0.45, 1, sun) };
  }

  he(point: T.Vector3) {
    const normal = new T.Vector3();
    const floor = this.ground?.(point, 1.5, normal);
    const options = { ...this.options(point), softFloor: floor };
    this.particles.start(HE, anchorAt(point), options);
    this.particles.start(HE_DUST, anchorAt(point), options);
    this.light(point, 0xffb76a, 9, (age) => (age < 0.6 ? 4 * Math.exp(-age * 9) : 0));
    if (floor === undefined) return;
    const width = 78 * INCH;
    if (!this.scorch(v1.copy(point).setY(floor), normal, 0, width, 1.2, 0.12, 0))
      this.scorchPieces(point, width, 1.2, 0.12);
  }

  flash(point: T.Vector3) {
    const options = this.options(point);
    this.particles.start(FLASH, anchorAt(point), options);
    this.particles.start(FLASH_PUFF, anchorAt(point, 0.35), options);
    this.light(point, 0xe8f2ff, 13, (age) => (age < 0.45 ? 6 * Math.exp(-age * 14) : 0));
  }

  fire(
    kind: "molotov" | "incendiary",
    point: T.Vector3,
    cells: readonly T.Vector3[],
    spacing: number,
    lifetime: number,
  ): GrenadeFire {
    const patch = firePatch(point, cells, spacing, this.ground);
    const fill = snapshotOf(patch.fill),
      edge = snapshotOf(patch.edge);
    const fire: GrenadeFire = {
      effects: [],
      patch,
      fill,
      edge,
      position: point.clone(),
      age: 0,
      light: undefined as unknown as Light,
    };
    this.spread(fire);
    const options = {
      ...this.options(point),
      snapshots: { 9: edge, 10: edge, 11: fill, 12: fill },
      // the fire's lifetime, how far above the floor its points are raised, and its trace length
      values: { 3: [lifetime, 32, 48] as [number, number, number] },
    };
    for (const system of [FIRE[kind], FIRE_SMOKE, FIRE_EMBERS]) {
      const effect = this.particles.start(system, anchorAt(point), options);
      if (effect) fire.effects.push(effect);
    }
    const phase = Math.random() * 100;
    fire.light = this.light(
      v1.copy(point).setY(point.y + 0.6),
      0xff8a35,
      Math.max(4.5, patch.reach * 1.7),
      (age) => {
        const flicker =
          0.86 + 0.08 * Math.sin(age * 11 + phase) + 0.06 * Math.sin(age * 23.7 + phase * 2);
        const end =
          fire.stoppedAt === undefined ? 1 : Math.max(0, 1 - (fire.age - fire.stoppedAt) / 0.6);
        return end > 0 ? 1.5 * Math.min(1, age / SPREAD_TIME) * flicker * end : 0;
      },
    );
    this.fires.add(fire);
    for (const cell of cells) this.scorchCell(cell, spacing, lifetime);
    return fire;
  }

  private spread(fire: GrenadeFire) {
    const distance = fire.patch.reach * Math.min(1, fire.age / SPREAD_TIME);
    fire.fill.count = reached(fire.patch.fill, distance);
    fire.edge.count = reached(fire.patch.edge, distance);
  }

  // the flames die back and the ground is left smoking
  endFire(fire: GrenadeFire) {
    if (fire.stoppedAt !== undefined) return;
    fire.stoppedAt = fire.age;
    for (const effect of fire.effects) this.particles.stop(effect);
    this.particles.start(REMNANT, anchorAt(fire.position), {
      ...this.options(fire.position),
      snapshots: { 1: fire.fill, 9: fire.edge, 10: fire.edge, 11: fire.fill, 12: fire.fill },
      values: { 3: [10, 32, 48] },
    });
  }

  decoy(point: T.Vector3): GrenadeDecoy {
    return { effect: this.particles.start(DECOY, anchorAt(point), this.options(point)) };
  }

  decoyShot(point: T.Vector3) {
    this.particles.start(DECOY_SHOT, anchorAt(point), this.options(point));
    this.light(point, 0xffc070, 2.5, (age) => (age < 0.2 ? 2 * Math.exp(-age * 20) : 0));
  }

  endDecoy(decoy: GrenadeDecoy) {
    if (decoy.effect) this.particles.stop(decoy.effect);
  }

  // the decoy's own small explosion
  decoyPop(point: T.Vector3) {
    this.particles.start(HE, anchorAt(point, 0.35), this.options(point));
    this.light(point, 0xffb76a, 4, (age) => (age < 0.4 ? 3 * Math.exp(-age * 12) : 0));
  }

  private light(
    position: T.Vector3,
    color: number,
    radius: number,
    strength: (age: number) => number,
  ) {
    const light = {
      position: position.clone(),
      color: new T.Color(color),
      radius,
      age: 0,
      strength,
    };
    this.lights.push(light);
    return light;
  }

  private scorchCell(cell: T.Vector3, spacing: number, lifetime: number) {
    const width = spacing * 2.3;
    const place = (x: number, z: number, span: number, strength: number) => {
      const point = new T.Vector3(x, cell.y + 0.4, z);
      const normal = new T.Vector3(0, 1, 0);
      if (this.ground) {
        const floor = this.ground(point, 1.2, normal);
        if (floor === undefined) return true;
        point.y = floor;
      } else point.y = cell.y;
      return this.scorch(point, normal, 1, span, strength, lifetime);
    };
    if (place(cell.x, cell.z, width, 1.15)) return;
    // steps and ledges: smaller marks on each level instead of one hanging across them
    for (let i = 0; i < 4; i++)
      place(
        cell.x + (Math.random() - 0.5) * spacing,
        cell.z + (Math.random() - 0.5) * spacing,
        spacing * 0.7,
        1.3,
      );
  }

  // a mark cut into squares that each lie on the floor below them, for steps and rubble
  private scorchPieces(center: T.Vector3, width: number, strength: number, fadeIn: number) {
    const span = width / SCORCH_PIECES;
    const point = new T.Vector3(),
      normal = new T.Vector3();
    for (let i = 0; i < SCORCH_PIECES * SCORCH_PIECES; i++) {
      const u = i % SCORCH_PIECES,
        v = Math.floor(i / SCORCH_PIECES);
      point.set(
        center.x + (u + 0.5) * span - width / 2,
        center.y + 0.3,
        center.z - (v + 0.5) * span + width / 2,
      );
      const floor = this.ground?.(point, 1.2, normal);
      if (floor === undefined) continue;
      point.y = floor;
      xAxis.set(1, 0, 0).addScaledVector(normal, -normal.x).normalize();
      yAxis.crossVectors(normal, xAxis);
      const size = 1 / SCORCH_PIECES;
      this.stamp(point, normal, span, 0, strength, fadeIn, [u * size, v * size, size, size]);
    }
  }

  // false when the mark does not fit the surface after `shrinks` smaller sizes
  private scorch(
    point: T.Vector3,
    normal: T.Vector3,
    cell: 0 | 1,
    width: number,
    strength: number,
    fadeIn: number,
    shrinks = 2,
  ) {
    const angle = Math.random() * Math.PI * 2;
    xAxis.set(Math.cos(angle), 0, Math.sin(angle));
    xAxis.addScaledVector(normal, -xAxis.dot(normal)).normalize();
    yAxis.crossVectors(normal, xAxis);
    const inward = ray.copy(normal).negate();
    const fits = () =>
      !this.surfaceHit ||
      [0, 1, 2, 3].every((i) =>
        this.surfaceHit!(
          new T.Vector3()
            .copy(point)
            .addScaledVector(xAxis, (i & 1 ? 1 : -1) * width * 0.3)
            .addScaledVector(yAxis, (i & 2 ? 1 : -1) * width * 0.3)
            .addScaledVector(normal, 0.03),
          inward,
          0.07,
        ),
      );
    for (let attempt = 0; !fits(); attempt++) {
      if (attempt >= shrinks) return false;
      width *= 0.65;
    }
    this.stamp(point, normal, width, cell, strength, fadeIn, [0, 0, 1, 1]);
    return true;
  }

  // writes one mark along xAxis and yAxis, replacing the oldest at the limit
  private stamp(
    point: T.Vector3,
    normal: T.Vector3,
    width: number,
    cell: 0 | 1,
    strength: number,
    fadeIn: number,
    piece: [number, number, number, number],
  ) {
    if (!this.library.scorch) return;
    const mesh = this.ensureScorches();
    quaternion.setFromRotationMatrix(basis.makeBasis(xAxis, yAxis, normal));
    matrix.compose(
      v2.copy(point).addScaledVector(normal, 0.008),
      quaternion,
      size.set(width, width, 1),
    );
    const index = this.nextMark++ % SCORCH_LIMIT;
    mesh.setMatrixAt(index, matrix);
    this.marks!.setXYZW(index, cell, this.clock, fadeIn, strength);
    this.pieces!.setXYZW(index, ...piece);
    mesh.count = Math.min(this.nextMark, SCORCH_LIMIT);
    mesh.instanceMatrix.needsUpdate = this.marks!.needsUpdate = this.pieces!.needsUpdate = true;
    if (!mesh.parent) this.scene.add(mesh);
  }

  private ensureScorches() {
    if (this.scorches) return this.scorches;
    const geometry = new T.PlaneGeometry(1, 1);
    this.marks = new T.InstancedBufferAttribute(new Float32Array(SCORCH_LIMIT * 4), 4);
    this.pieces = new T.InstancedBufferAttribute(new Float32Array(SCORCH_LIMIT * 4), 4);
    geometry.setAttribute("mark", this.marks);
    geometry.setAttribute("piece", this.pieces);
    const material = new T.ShaderMaterial({
      name: "grenade-scorches",
      uniforms: { map: { value: this.library.scorch }, time: { value: 0 } },
      vertexShader: scorchVertex,
      fragmentShader: scorchFragment,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: T.CustomBlending,
      blendSrc: T.ZeroFactor,
      blendDst: T.SrcColorFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    const mesh = new T.InstancedMesh(geometry, material, SCORCH_LIMIT);
    mesh.name = "grenade-scorches";
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = -2;
    this.scorches = mesh;
    return mesh;
  }

  private lightView(index: number) {
    let view = this.lightViews[index];
    if (view) return view;
    const material = new T.ShaderMaterial({
      name: "grenade-light",
      uniforms: {
        ...this.depth,
        center: { value: new T.Vector3() },
        color: { value: new T.Color() },
        radius: { value: 1 },
      },
      vertexShader: lightVertex,
      fragmentShader: lightFragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side: T.BackSide,
      blending: T.CustomBlending,
      blendSrc: T.DstColorFactor,
      blendDst: T.OneFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
    });
    const mesh = new T.Mesh(this.lightBox, material);
    mesh.name = "grenade-light";
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = -1.5;
    view = { mesh, sphere: new T.Sphere() };
    this.lightViews[index] = view;
    return view;
  }

  // meshes whose shaders a match compiles before play
  preparationRoots(): T.Object3D[] {
    if (!this.library.scorch) return [];
    return [this.ensureScorches(), this.lightView(0).mesh, ...this.particles.prepare()];
  }

  update(dt: number, camera: T.Camera) {
    this.clock += dt;
    if (this.scorches) this.scorches.material.uniforms.time!.value = this.clock;
    for (const fire of this.fires) {
      fire.age += dt;
      this.spread(fire);
      if (fire.stoppedAt !== undefined && fire.age - fire.stoppedAt > 1) this.fires.delete(fire);
    }
    this.particles.update(dt, camera);
    for (const light of this.lights) light.age += dt;
    this.lights = this.lights.filter((light) => light.strength(light.age) > 0.01 || light.age < dt);
  }

  // places the lights in view; true when they need the scene's depth to draw
  needsDepth(camera: T.Camera, enabled: boolean) {
    for (const view of this.lightViews) view.mesh.visible = false;
    if (!enabled || !this.lights.length) return false;
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    let used = 0;
    // the newest are the brief flashes
    for (let i = this.lights.length - 1; i >= 0 && used < LIGHT_LIMIT; i--) {
      const light = this.lights[i]!;
      const view = this.lightView(used);
      view.sphere.set(light.position, light.radius);
      if (!frustum.intersectsSphere(view.sphere)) continue;
      const uniforms = view.mesh.material.uniforms;
      uniforms.center!.value.copy(
        viewCenter.copy(light.position).applyMatrix4(camera.matrixWorldInverse),
      );
      uniforms.color!.value.copy(light.color).multiplyScalar(light.strength(light.age));
      uniforms.radius!.value = light.radius;
      view.mesh.position.copy(light.position);
      view.mesh.scale.setScalar(light.radius);
      view.mesh.visible = true;
      if (!view.mesh.parent) this.scene.add(view.mesh);
      used++;
    }
    return used > 0;
  }

  setDepth(texture: T.DepthTexture, viewport: T.Vector4, inverseProjection: T.Matrix4) {
    this.depth.depthMap.value = texture;
    this.depth.viewport.value.copy(viewport);
    this.depth.inverseProjection.value.copy(inverseProjection);
  }

  get active() {
    return this.particles.active || this.lights.length > 0;
  }

  get scorchCount() {
    return this.scorches?.count ?? 0;
  }

  clear() {
    this.particles.clear();
    this.fires.clear();
    this.lights = [];
    for (const view of this.lightViews) view.mesh.visible = false;
    this.nextMark = 0;
    if (this.scorches) this.scorches.count = 0;
  }
}
