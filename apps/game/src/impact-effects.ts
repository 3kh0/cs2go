import * as T from "three";
import { assetUrl } from "./asset-url";
import { ParticleLayer, ParticleLibrary, type ParticleData, type ParticleTrace } from "./particles";

// CS2's bullet impacts: the surface's particles/impact_fx effect on the shared particle runtime, and a
// persistent decal from its impact decal group. Sources, assumptions and limits are in
// packages/assets/public/effects/impacts/README.md.

type DecalMaterial = {
  cell: number;
  width: number;
  height: number;
  sizeVariance: number;
  ref: [number, number, number];
  normal: boolean;
  cutoff: number;
};
type ImpactData = ParticleData & {
  surfaces: Record<string, { effect: string | null; decal: string | null; grazing: string | null }>;
  decalGroups: Record<string, { material: string; weight: number }[]>;
  decals: { cols: number; rows: number; materials: Record<string, DecalMaterial> };
};

export class ImpactLibrary extends ParticleLibrary {
  declare data?: ImpactData;
  decalColor?: T.Texture;
  decalNormal?: T.Texture;

  constructor() {
    super("/effects/impacts", "impacts.json");
  }

  override async load() {
    const loader = new T.TextureLoader();
    const [, color, normal] = await Promise.all([
      super.load(),
      loader.loadAsync(assetUrl("/effects/impacts/decals-color.webp")),
      loader.loadAsync(assetUrl("/effects/impacts/decals-detail.webp")),
    ]);
    color.colorSpace = T.SRGBColorSpace;
    normal.colorSpace = T.NoColorSpace;
    for (const texture of [color, normal]) {
      texture.anisotropy = 4;
      texture.generateMipmaps = true;
      texture.minFilter = T.LinearMipmapLinearFilter;
    }
    this.decalColor = color;
    this.decalNormal = normal;
  }
}

// the decals that stay on the map; CS:GO kept up to r_decals 2048, this keeps the most recent
export const DECAL_LIMIT = 512;
const INCH = 0.0254;
// a decal's material is cut off on surfaces more than its cutoff angle from the projection; past that
// angle from the surface normal the impact uses its surface's grazing group instead (an assumption)
const GRAZING_COS = Math.cos(T.MathUtils.degToRad(60));
// the ambient a wall in sun keeps when its normal turns from the sun, relative to the sunlight
const DECAL_AMBIENT = 0.35;

const v1 = new T.Vector3();
const v2 = new T.Vector3();
const v3 = new T.Vector3();
const m1 = new T.Matrix4();
const scale = new T.Vector3();
const quaternion = new T.Quaternion();
const ray = new T.Ray();
const along = new T.Vector3();

// a frame whose z axis is `axis` and x axis lies along `along` where it can
function frame(axis: T.Vector3, along: T.Vector3, out: T.Matrix4) {
  const z = v1.copy(axis).normalize();
  const x = v2.copy(along).addScaledVector(z, -along.dot(z));
  if (x.lengthSq() < 1e-8)
    x.set(Math.abs(z.y) < 0.9 ? 0 : 1, Math.abs(z.y) < 0.9 ? 1 : 0, 0).cross(z);
  x.normalize();
  const y = v3.crossVectors(z, x);
  return out.makeBasis(x, y, z);
}

// Source 1's mod2x decal blend, result = 2 x decal x frame: the decal keeps the wall's own lighting,
// shadow and colour, and darkens or lightens it by how the decal differs from the material it shows
const decalVertex = /* glsl */ `
attribute vec4 decalCell;
attribute vec4 decalRef;
varying vec2 vUv;
varying vec2 vNormalUv;
varying vec3 vRef;
varying float vSun;
varying vec3 vTangent;
varying vec3 vBitangent;
varying vec3 vNormal;
uniform vec2 grid;
void main() {
  vUv = (decalCell.xy + uv) / grid;
  vNormalUv = vUv;
  vRef = decalRef.rgb;
  vSun = decalRef.a;
  mat3 basis = mat3(modelMatrix) * mat3(instanceMatrix);
  vTangent = normalize(basis[0]);
  vBitangent = normalize(basis[1]);
  vNormal = normalize(basis[2]);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const decalFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D colorMap;
uniform sampler2D normalMap;
uniform vec3 sunDirection;
uniform float ambient;
varying vec2 vUv;
varying vec2 vNormalUv;
varying vec3 vRef;
varying float vSun;
varying vec3 vTangent;
varying vec3 vBitangent;
varying vec3 vNormal;
void main() {
  #include <logdepthbuf_fragment>
  vec4 decal = texture2D(colorMap, vUv);
  vec3 detail = texture2D(normalMap, vNormalUv).rgb;
  vec2 tilt = detail.xy * 2.0 - 1.0;
  vec3 bent = normalize(vTangent * tilt.x + vBitangent * tilt.y + vNormal * sqrt(max(0.0, 1.0 - dot(tilt, tilt))));
  // the decal's shading relative to the flat wall's: its ambient occlusion dims only the ambient light, as
  // in Source 2, and its normal map turns the hole's sides toward or away from the sun
  float relief = (ambient * detail.b + vSun * max(dot(bent, sunDirection), 0.0)) /
    (ambient + vSun * max(dot(vNormal, sunDirection), 0.0));
  vec3 factor = mix(vec3(1.0), decal.rgb / vRef * relief, decal.a);
  gl_FragColor = vec4(min(factor, vec3(4.0)), 1.0);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= 0.5;
}
`;

export class ImpactEffects {
  readonly library: ImpactLibrary;
  private particles: ParticleLayer;
  private decals?: T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>;
  private cells?: T.InstancedBufferAttribute;
  private refs?: T.InstancedBufferAttribute;
  private next = 0;
  private count = 0;
  private scene: T.Object3D;
  private segment = new T.Vector3();
  trace?: ParticleTrace;
  // scene-space direction toward the sun, and the baked sun visibility at a point (1 in full sun)
  sunDirection = new T.Vector3(0, 1, 0);
  sampleSun?: (point: T.Vector3) => number;
  // rays for checking that a decal's corners lie on the surface it marks
  surfaceHit?: (origin: T.Vector3, direction: T.Vector3, far: number) => boolean;

  constructor(library: ImpactLibrary, scene: T.Object3D) {
    this.library = library;
    this.scene = scene;
    this.particles = new ParticleLayer(library, scene, { limit: 64, name: "bullet-impacts" });
  }

  // the trace the particles' world collision uses, against a scene-space ray caster that returns the
  // first hit's distance and world normal
  setCollision(
    intersect: (ray: T.Ray, far: number) => { distance: number; normal: T.Vector3 } | undefined,
  ) {
    const result = { fraction: 0, normal: new T.Vector3() };
    this.trace = (start, end) => {
      const length = this.segment.subVectors(end, start).length();
      if (length < 1e-6) return null;
      ray.set(start, this.segment.divideScalar(length));
      const hit = intersect(ray, length);
      if (!hit) return null;
      result.fraction = hit.distance / length;
      result.normal.copy(hit.normal);
      return result;
    };
    this.surfaceHit = (origin, direction, far) => !!intersect(ray.set(origin, direction), far);
  }

  // a bullet stopping at or passing `point` on a surface facing `normal`, travelling along `direction`
  hit(
    point: T.Vector3,
    normal: T.Vector3,
    direction: T.Vector3,
    surface: string | undefined,
    camera: T.Camera,
    options: { effect?: boolean; decal?: boolean } = {},
  ) {
    const data = this.library.data;
    if (!data) return;
    const entry =
      data.surfaces[(surface ?? "default").toLowerCase()] ?? data.surfaces.default ?? undefined;
    if (!entry) return;
    const facing = -direction.dot(normal);
    const sun = this.sampleSun ? T.MathUtils.clamp(this.sampleSun(point), 0, 1) : 1;
    if (options.decal !== false) {
      const grazing = facing < GRAZING_COS;
      const group = grazing ? entry.grazing : entry.decal;
      if (group) this.decal(point, normal, direction, group, grazing, sun);
    }
    if (options.effect !== false && entry.effect)
      this.effect(entry.effect, point, normal, direction, camera, sun);
  }

  private effect(
    system: string,
    point: T.Vector3,
    normal: T.Vector3,
    direction: T.Vector3,
    camera: T.Camera,
    sun: number,
  ) {
    // CP0: the hit with its z axis along the surface normal. CP1: the hit with its z axis along the shot
    // reflected off the surface, which every CP1 reader (chips, glass, dirt, ricochet sparks) ejects along
    const anchor = frame(normal, direction, new T.Matrix4())
      .scale(scale.setScalar(INCH))
      .setPosition(point);
    const reflected = along.copy(direction).reflect(normal);
    const shot = frame(reflected, normal, new T.Matrix4()).setPosition(point);
    camera.updateMatrixWorld();
    const eye = new T.Matrix4().makeTranslation(v1.setFromMatrixPosition(camera.matrixWorld));
    this.particles.spawnSystem(system, anchor, {
      cps: { 1: shot, 5: eye },
      trace: this.trace,
      // lit sprites take the light at the impact: CS2 lights them from the scene, here from sun visibility
      light: T.MathUtils.lerp(0.45, 1, sun),
    });
  }

  private ensureDecals() {
    if (this.decals) return this.decals;
    const library = this.library;
    const data = library.data!;
    const geometry = new T.PlaneGeometry(1, 1);
    this.cells = new T.InstancedBufferAttribute(new Float32Array(DECAL_LIMIT * 4), 4);
    this.refs = new T.InstancedBufferAttribute(new Float32Array(DECAL_LIMIT * 4), 4);
    geometry.setAttribute("decalCell", this.cells);
    geometry.setAttribute("decalRef", this.refs);
    const material = new T.ShaderMaterial({
      name: "bullet-impact-decals",
      uniforms: {
        colorMap: { value: library.decalColor },
        normalMap: { value: library.decalNormal },
        grid: { value: new T.Vector2(data.decals.cols, data.decals.rows) },
        sunDirection: { value: this.sunDirection },
        ambient: { value: DECAL_AMBIENT },
      },
      vertexShader: decalVertex,
      fragmentShader: decalFragment,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: T.CustomBlending,
      blendEquation: T.AddEquation,
      blendSrc: T.DstColorFactor,
      blendDst: T.SrcColorFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    const mesh = new T.InstancedMesh(geometry, material, DECAL_LIMIT);
    mesh.name = "bullet-impact-decals";
    mesh.count = 0;
    mesh.frustumCulled = false;
    // after the opaque map and before particles and other blended effects
    mesh.renderOrder = -1;
    this.scene.add(mesh);
    this.decals = mesh;
    return mesh;
  }

  private decal(
    point: T.Vector3,
    normal: T.Vector3,
    direction: T.Vector3,
    group: string,
    grazing: boolean,
    sun: number,
  ) {
    const data = this.library.data!;
    if (!this.library.decalColor) return;
    const options = data.decalGroups[group];
    if (!options?.length) return;
    let pick = Math.random() * options.reduce((sum, o) => sum + o.weight, 0);
    let option = options[0]!;
    for (const o of options)
      if ((pick -= o.weight) <= 0) {
        option = o;
        break;
      }
    const material = data.decals.materials[option.material];
    if (!material) return;
    const mesh = this.ensureDecals();
    // DecalSizeVariance scales the whole decal; its distribution is not in the shipped data (README)
    let size = 1 + material.sizeVariance * (Math.random() - 0.5) * 0.5;
    const rotation = new T.Matrix4();
    if (grazing) {
      // a grazing decal's image runs up the surface along the bullet's path
      frame(
        normal,
        along.copy(direction).addScaledVector(normal, -direction.dot(normal)),
        rotation,
      );
      // x along the path, so turn the image's up (y) onto it
      rotation.multiply(m1.makeRotationZ(-Math.PI / 2));
    } else {
      frame(normal, direction, rotation);
      rotation.multiply(m1.makeRotationZ(Math.random() * Math.PI * 2));
    }
    // a decal hanging off an edge shrinks until its corners lie on the surface
    for (
      let attempt = 0;
      attempt < 2 && !this.onSurface(point, normal, rotation, material, size);
      attempt++
    )
      size *= 0.6;
    const width = material.width * size * INCH;
    const height = material.height * size * INCH;
    quaternion.setFromRotationMatrix(rotation);
    m1.compose(
      // a centimetre off the collision surface, which can sit a little behind the drawn one
      v2.copy(point).addScaledVector(normal, 0.01),
      quaternion,
      scale.set(width, height, 1),
    );
    const index = this.next;
    mesh.setMatrixAt(index, m1);
    const cols = data.decals.cols;
    // PlaneGeometry's v runs up the image, the atlas rows down it
    this.cells!.setXYZW(
      index,
      material.cell % cols,
      data.decals.rows - 1 - Math.floor(material.cell / cols),
      0,
      0,
    );
    this.refs!.setXYZW(index, material.ref[0], material.ref[1], material.ref[2], sun);
    this.next = (this.next + 1) % DECAL_LIMIT;
    this.count = Math.min(this.count + 1, DECAL_LIMIT);
    mesh.count = this.count;
    mesh.instanceMatrix.needsUpdate = true;
    this.cells!.needsUpdate = true;
    this.refs!.needsUpdate = true;
  }

  private onSurface(
    point: T.Vector3,
    normal: T.Vector3,
    rotation: T.Matrix4,
    material: DecalMaterial,
    size: number,
  ) {
    if (!this.surfaceHit) return true;
    const x = new T.Vector3().setFromMatrixColumn(rotation, 0);
    const y = new T.Vector3().setFromMatrixColumn(rotation, 1);
    const inward = v3.copy(normal).negate();
    // the texture's opaque part sits inside the square, so test at 70% of the half extent
    const hx = material.width * size * INCH * 0.35;
    const hy = material.height * size * INCH * 0.35;
    const corner = new T.Vector3();
    for (const [sx, sy] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ] as const) {
      corner
        .copy(point)
        .addScaledVector(x, sx * hx)
        .addScaledVector(y, sy * hy)
        .addScaledVector(normal, 0.02);
      if (!this.surfaceHit(corner, inward, 0.045)) return false;
    }
    return true;
  }

  update(dt: number, camera: T.Camera) {
    this.particles.update(dt, camera);
  }

  get active() {
    return this.particles.active;
  }

  // the decals currently on the map
  get decalCount() {
    return this.count;
  }

  clear() {
    this.particles.clear();
    this.next = 0;
    this.count = 0;
    if (this.decals) this.decals.count = 0;
  }
}
