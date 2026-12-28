import * as T from "three";
import { assetFetch } from "./asset-url";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { fetchGzipped } from "./gltf";
import { inspectScene, type InspectionProfile, type InspectScene } from "./inspect-scenery";
import { yieldLoadingWork } from "./loading";

const loadingClearColor = new T.Color();
/** Keep the native opaque loading panel until its real camera/assets are ready. */
export function drawInspectionLoading(renderer: T.WebGLRenderer) {
  renderer.getClearColor(loadingClearColor);
  const alpha = renderer.getClearAlpha();
  const scissorTest = renderer.getScissorTest();
  try {
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
  } finally {
    renderer.setClearColor(loadingClearColor, alpha);
    renderer.setScissorTest(scissorTest);
  }
}

type NativeLight = {
  origin: number[];
  lumens: number;
  range: number;
  color: number[];
  roughness: number;
  angles?: number[];
  size?: number[];
  soft?: number[];
  skirt?: number[];
};
type Ambient = { diffuse: number[]; reflection: number };
type NativeProfile = {
  ambient?: Ambient;
  item: number[];
  camera: { origin: number[]; angles: number[]; fov: number };
  lights: NativeLight[];
  reflection: number;
};
type NativeScene = {
  sun: { angles: number[]; color: number[]; brightness: number } | null;
  ambient: Ambient;
  tone: { exposure: number; curve: number[]; white: number } | null;
  profiles: Record<InspectionProfile, NativeProfile>;
};
const directory = "/models/inspection-lighting/";
const LIGHTS = 4;
/** Overpass has no grade of its own and gets CS2's default filmic curve. */
const defaultTone = { exposure: 1, curve: [0.15, 0.5, 0.1, 0.2, 0.02, 0.3], white: 4 };

const colorCorrection = { value: null as T.Data3DTexture | null };
const colorCorrectionReady = { value: 0 };
const curve = { value: new Float32Array(6) };
const exposure = { value: new T.Vector2() };
/** Draws with the item lit more brightly than its inspect scene does. */
export function withExposure(scale: number, draw: () => void) {
  const { x } = exposure.value;
  exposure.value.x = x * scale;
  try {
    draw();
  } finally {
    exposure.value.x = x;
  }
}
let current: { id: InspectScene; data: NativeScene; environments: Map<number, T.Texture> };
let targets: T.WebGLRenderTarget[] = [];
let catalog: Promise<Record<InspectScene, NativeScene>> | undefined;
let work: { id: InspectScene; promise?: Promise<void> } | undefined;

function loadCatalog() {
  return (catalog ??= assetFetch(directory + "scenes.json")
    .then((response) => {
      if (!response.ok) throw new Error("Inspection scenes could not load");
      return response.json() as Promise<Record<InspectScene, NativeScene>>;
    })
    .catch((error: unknown) => {
      catalog = undefined;
      throw error;
    }));
}
async function loadGrade(id: InspectScene) {
  const response = await assetFetch(`${directory}${id}.lut.bin`);
  if (!response.ok) throw new Error("Inspection color correction could not load");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== 32 ** 3 * 4) throw new Error("Invalid inspection color correction");
  const texture = new T.Data3DTexture(bytes, 32, 32, 32);
  texture.colorSpace = T.NoColorSpace;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
async function loadReflection(id: InspectScene, index: number) {
  const parsed = new HDRLoader().parse(await fetchGzipped(`${directory}${id}-${index}.hdr.gz`));
  const texture = new T.DataTexture(
    parsed.data as Uint16Array<ArrayBuffer>,
    parsed.width,
    parsed.height,
    T.RGBAFormat,
    T.HalfFloatType,
  );
  texture.flipY = true;
  texture.mapping = T.EquirectangularReflectionMapping;
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
function filterReflections(renderer: T.WebGLRenderer, sources: T.Texture[]) {
  const target = renderer.getRenderTarget();
  const viewport = renderer.getViewport(new T.Vector4());
  const scissor = renderer.getScissor(new T.Vector4());
  const scissorTest = renderer.getScissorTest();
  const autoClear = renderer.autoClear;
  const toneMapping = renderer.toneMapping;
  const clearColor = renderer.getClearColor(new T.Color());
  const clearAlpha = renderer.getClearAlpha();
  const generator = new T.PMREMGenerator(renderer);
  try {
    return sources.map((source) => {
      const filtered = generator.fromEquirectangular(source);
      source.dispose();
      return filtered;
    });
  } finally {
    generator.dispose();
    renderer.setRenderTarget(target);
    renderer.setViewport(viewport);
    renderer.setScissor(scissor);
    renderer.setScissorTest(scissorTest);
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.setClearColor(clearColor, clearAlpha);
  }
}

/** Loads the chosen scene's light. Called on inventory intent, never at startup. */
export function prepareInspectionLighting(renderer: T.WebGLRenderer) {
  const id = inspectScene();
  if (work?.id === id) return work.promise!;
  const job: typeof work = { id };
  work = job;
  job.promise = (async (): Promise<void> => {
    const data = (await loadCatalog())[id];
    const indices = [...new Set(Object.values(data.profiles).map((entry) => entry.reflection))];
    const [grade, ...reflections] = await Promise.all([
      data.tone ? loadGrade(id) : null,
      ...indices.map((index) => loadReflection(id, index)),
    ]);
    await yieldLoadingWork();
    if (work !== job) {
      grade?.dispose();
      for (const reflection of reflections) reflection.dispose();
      return work?.promise;
    }
    const filtered = filterReflections(renderer, reflections);
    if (grade) renderer.initTexture(grade);
    colorCorrection.value?.dispose();
    for (const target of targets) target.dispose();
    targets = filtered;
    colorCorrection.value = grade;
    colorCorrectionReady.value = grade ? 1 : 0;
    const tone = data.tone ?? defaultTone;
    curve.value.set(tone.curve);
    // Source's 2.8 linear exposure in front of the volume's own
    exposure.value.set(2.8 * tone.exposure, 2 ** tone.white);
    current = {
      id,
      data,
      environments: new Map(indices.map((index, at) => [index, filtered[at].texture])),
    };
  })().catch((error: unknown) => {
    if (work === job) work = undefined;
    throw error;
  });
  return job.promise;
}

const point = ([x, y, z]: number[], out = new T.Vector3()) => out.set(x, z, -y);
/** Source forward, right and up for pitch, yaw and roll in degrees. */
function basis(angles: number[]) {
  const [p, y, r] = angles.map(T.MathUtils.degToRad);
  const forward = new T.Vector3(Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p));
  const up = new T.Vector3(
    Math.cos(r) * Math.sin(p) * Math.cos(y) + Math.sin(r) * Math.sin(y),
    Math.cos(r) * Math.sin(p) * Math.sin(y) - Math.sin(r) * Math.cos(y),
    Math.cos(r) * Math.cos(p),
  );
  return { forward, up, right: new T.Vector3().crossVectors(forward, up) };
}

/** A CS2 inspect scene's light on the item in front of its camera.
 * Native sources: the vanity map's entities and grade, and Panorama inspect.js.
 * Barn geometry/photometry adapted from Source2Viewer20.1 SceneLight.cs and
 * lighting.barn.slang (MIT), Copyright(c)2015 ValveResourceFormat Contributors.
 * Full notice: packages/assets/public/models/maps/licenses/ValveResourceFormat-MIT.txt. */
export class InspectionLighting {
  private scene: T.Scene;
  private sun = new T.DirectionalLight(0xffffff, 0);
  private patched = new WeakSet<T.Material>();
  private versions = new WeakMap<T.Object3D, { version: number; children: number }>();
  private origin = { value: new T.Vector3() };
  private sourceFromPreview = { value: new T.Matrix3() };
  private previewFromSource = { value: new T.Matrix3() };
  private sourceScale = { value: 1 / 0.0254 };
  private eyes = { value: Array.from({ length: LIGHTS }, () => new T.Vector3()) };
  private forwards = { value: Array.from({ length: LIGHTS }, () => new T.Vector3()) };
  private rights = { value: Array.from({ length: LIGHTS }, () => new T.Vector3()) };
  private ups = { value: Array.from({ length: LIGHTS }, () => new T.Vector3()) };
  private projections = { value: Array.from({ length: LIGHTS }, () => new T.Vector4()) };
  private shapes = { value: Array.from({ length: LIGHTS }, () => new T.Vector4()) };
  private colors = { value: Array.from({ length: LIGHTS }, () => new T.Color()) };
  private roughness = { value: new Array<number>(LIGHTS).fill(0) };
  /** Where the scene's own camera stands, with the item at the origin and -Z ahead. */
  readonly view = { position: new T.Vector3(), fov: 35 };
  private diffuse = { value: new T.Color() };
  private directSpecularScale = { value: 1 / Math.PI };

  constructor(scene: T.Scene) {
    this.scene = scene;
    scene.add(this.sun, this.sun.target);
  }

  /** Call after prepareInspectionLighting; the item sits at the preview's origin. */
  setProfile(profile: InspectionProfile) {
    const { data, environments } = current;
    const { camera, item, lights, reflection, ambient = data.ambient } = data.profiles[profile];
    this.scene.environmentIntensity = ambient.reflection;
    this.diffuse.value
      .setRGB(...(ambient.diffuse as [number, number, number]))
      .multiplyScalar(1 / ambient.reflection);
    const { forward, right, up } = basis(camera.angles);
    this.sourceFromPreview.value.set(
      right.x,
      up.x,
      -forward.x,
      right.y,
      up.y,
      -forward.y,
      right.z,
      up.z,
      -forward.z,
    );
    this.previewFromSource.value.copy(this.sourceFromPreview.value).transpose();
    const world = new T.Matrix4().makeBasis(
      point(right.toArray()),
      point(up.toArray()),
      point(forward.toArray()).negate(),
    );
    this.scene.environmentRotation.setFromRotationMatrix(world.transpose());
    this.scene.environment = environments.get(reflection)!;
    if (data.sun) {
      this.sun.position
        .copy(basis(data.sun.angles).forward)
        .applyMatrix3(this.previewFromSource.value)
        .multiplyScalar(-100);
      this.sun.color.setRGB(...(data.sun.color as [number, number, number]));
    }
    // Source diffuse omits Lambert's 1/pi, hence the same pi conversion as dust2.ts
    this.sun.intensity = (data.sun?.brightness ?? 0) * Math.PI;
    this.origin.value.fromArray(item);
    this.view.position
      .fromArray(camera.origin)
      .sub(this.origin.value)
      .applyMatrix3(this.previewFromSource.value)
      .multiplyScalar(0.0254);
    this.view.fov = camera.fov;
    for (let i = 0; i < LIGHTS; i++) this.setLight(i, lights[i]);
  }
  /** Lights a first-person model, which hangs off the camera instead of the item's spot. */
  attachToCamera() {
    this.origin.value.add(
      this.view.position.clone().divideScalar(0.0254).applyMatrix3(this.sourceFromPreview.value),
    );
  }
  private setLight(i: number, light?: NativeLight) {
    const color = this.colors.value[i].setRGB(0, 0, 0);
    if (!light) return;
    color.setRGB(...(light.color as [number, number, number]));
    this.roughness.value[i] = light.roughness;
    const eye = this.eyes.value[i].fromArray(light.origin);
    if (!light.angles) {
      // an omni light; a negative near plane marks it for the shader
      this.projections.value[i].set(1, 1, -1, light.range);
      // the factor is fitted to CS2 screenshots
      color.multiplyScalar(light.lumens * 20);
      return;
    }
    const { forward, right, up } = basis(light.angles);
    this.forwards.value[i].copy(forward);
    this.rights.value[i].copy(right);
    this.ups.value[i].copy(up);
    const [width, height, inverseNear] = light.size!;
    const near = 1 / Math.max(inverseNear, 1e-4),
      far = near + light.range;
    eye.addScaledVector(forward, -near);
    this.projections.value[i].set(width, height, near, far);
    const [skirtNear, skirt] = light.skirt!;
    this.shapes.value[i].set(
      1 - light.soft![0],
      1 - light.soft![1],
      (near + skirtNear * light.range) / (far * skirtNear),
      (near + (1 - skirt) * light.range) / (near * skirt),
    );
    const solidAngle =
      4 *
      Math.atan(
        (width * height) / (near * Math.sqrt(near * near + width * width + height * height)),
      );
    color.multiplyScalar((light.lumens * 40 * Math.PI) / (solidAngle * near * near));
  }

  private material(material: T.Material) {
    if (!(material instanceof T.MeshStandardMaterial)) return;
    // Native weapon/knife clones inherit the armory's procedural RoomEnvironment.
    // That explicit map wins over scene.environment; clear only owned clones.
    if (material.envMap) {
      material.envMap = null;
      material.envMapIntensity = 1;
      material.needsUpdate = true;
    }
    if (this.patched.has(material)) return;
    this.patched.add(material);
    const priorCompile = material.onBeforeCompile.bind(material);
    const priorKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      priorCompile(shader, renderer);
      shader.uniforms.inspectionColorCorrection = colorCorrection;
      shader.uniforms.inspectionColorCorrectionReady = colorCorrectionReady;
      Object.assign(shader.uniforms, {
        inspectionItemOrigin: this.origin,
        inspectionSourceFromPreview: this.sourceFromPreview,
        inspectionPreviewFromSource: this.previewFromSource,
        inspectionSourceScale: this.sourceScale,
        inspectionCurve: curve,
        inspectionExposure: exposure,
        inspectionLightEye: this.eyes,
        inspectionLightForward: this.forwards,
        inspectionLightRight: this.rights,
        inspectionLightUp: this.ups,
        inspectionLightProjection: this.projections,
        inspectionLightShape: this.shapes,
        inspectionLightColor: this.colors,
        inspectionLightRoughness: this.roughness,
        inspectionDirectSpecularScale: this.directSpecularScale,
        inspectionDiffuse: this.diffuse,
      });
      shader.fragmentShader =
        `uniform highp sampler3D inspectionColorCorrection;
uniform float inspectionColorCorrectionReady;
uniform vec3 inspectionItemOrigin;
uniform vec3 inspectionLightEye[${LIGHTS}], inspectionLightForward[${LIGHTS}], inspectionLightRight[${LIGHTS}], inspectionLightUp[${LIGHTS}], inspectionLightColor[${LIGHTS}];
uniform vec4 inspectionLightProjection[${LIGHTS}], inspectionLightShape[${LIGHTS}];
uniform float inspectionLightRoughness[${LIGHTS}];
uniform mat3 inspectionSourceFromPreview, inspectionPreviewFromSource;
uniform float inspectionSourceScale;
uniform float inspectionDirectSpecularScale;
uniform vec3 inspectionDiffuse;
uniform float inspectionCurve[6];
uniform vec2 inspectionExposure;
float inspectionHable(float x) {
  // expanded so the near-linear curves of Dust II and Warehouse keep their precision
  float a = inspectionCurve[0], b = inspectionCurve[1], c = inspectionCurve[2], d = inspectionCurve[3], e = inspectionCurve[4], f = inspectionCurve[5];
  return x*(a*x*(f-e)+b*(c*f-e))/(f*(x*(a*x+b)+d*f));
}\n` + shader.fragmentShader;
      // Perspective barn-door geometry/photometry follows VRF20.1 SceneLight.cs
      // and lighting.barn.slang. CS2 uses the modern lumen branch, not ADJ's
      // legacy brightness. Source fixtures have no cookie, shear or shadows.
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `{
          vec3 inspectionLocalPosition = cameraPosition + transpose(mat3(viewMatrix))*(-vViewPosition);
          vec3 inspectionSourcePosition = inspectionItemOrigin + inspectionSourceFromPreview*inspectionLocalPosition*inspectionSourceScale;
          float inspectionOriginalRoughness = material.roughness;
          for(int i = 0; i < ${LIGHTS}; i++) {
            if(inspectionLightColor[i] == vec3(0.0)) continue;
            vec3 inspectionDelta = inspectionSourcePosition-inspectionLightEye[i];
            vec4 inspectionLens = inspectionLightProjection[i];
            float inspectionSquared = dot(inspectionDelta,inspectionDelta);
            float inspectionAttenuation;
            if(inspectionLens.z < 0.0) {
              float inspectionReach = clamp(1.0-pow(inspectionSquared/(inspectionLens.w*inspectionLens.w),2.0),0.0,1.0);
              inspectionAttenuation = inspectionReach*inspectionReach/max(inspectionSquared,16.0);
            } else {
              float inspectionDepth = dot(inspectionDelta, inspectionLightForward[i]);
              float inspectionNear = inspectionLens.z, inspectionFar = inspectionLens.w;
              if(inspectionDepth <= inspectionNear || inspectionDepth >= inspectionFar) continue;
              vec4 inspectionShape = inspectionLightShape[i];
              vec2 inspectionBorder = abs(vec2(dot(inspectionDelta,inspectionLightRight[i]),dot(inspectionDelta,inspectionLightUp[i]))*inspectionNear/(inspectionDepth*inspectionLens.xy));
              if(any(greaterThanEqual(inspectionBorder,vec2(1.0)))) continue;
              float inspectionZ = inspectionFar/(inspectionFar-inspectionNear)*(1.0-inspectionNear/inspectionDepth);
              vec2 inspectionSmooth = smoothstep(vec2(0.0),vec2(1.0),(inspectionBorder-vec2(1.0))/(inspectionShape.xy-vec2(1.0)));
              inspectionAttenuation = inspectionNear*inspectionNear/max(inspectionSquared,inspectionNear*inspectionNear);
              inspectionAttenuation *= inspectionSmooth.x*inspectionSmooth.y*smoothstep(0.0,1.0,inspectionZ*inspectionShape.z)*smoothstep(0.0,1.0,(1.0-inspectionZ)*inspectionShape.w);
            }
            directLight.direction = mat3(viewMatrix)*(inspectionPreviewFromSource*normalize(-inspectionDelta));
            directLight.color = inspectionLightColor[i]*(PI*inspectionAttenuation);
            directLight.visible = true;
            material.roughness = max(inspectionOriginalRoughness,inspectionLightRoughness[i]);
            RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
          }
          material.roughness = inspectionOriginalRoughness;
        }
        // Source's diffuse has no Lambert1/pi; its GGX distribution already
        // includes1/pi. Sun/barn lights therefore use pi-scaled irradiance for
        // Three's diffuse, while direct specular must undo that scale. IBL is
        // untouched. VRF20.1 common/pbr.slang35-42,193,292-309.
        reflectedLight.directSpecular *= inspectionDirectSpecularScale;
        #include <lights_fragment_end>
        // CS2 takes diffuse ambient from light volumes, not from the reflection
        reflectedLight.indirectDiffuse *= inspectionDiffuse;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <tonemapping_fragment>",
        `#ifdef TONE_MAPPING
          vec3 inspectionExposed = min(max(gl_FragColor.rgb, vec3(0.0))*inspectionExposure.x, vec3(inspectionExposure.y));
          gl_FragColor.rgb = vec3(inspectionHable(inspectionExposed.r),inspectionHable(inspectionExposed.g),inspectionHable(inspectionExposed.b))/inspectionHable(inspectionExposure.y);
        #endif`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <colorspace_fragment>",
        `#include <colorspace_fragment>
        if (inspectionColorCorrectionReady > 0.5) {
          vec3 inspectionLutUv = clamp(gl_FragColor.rgb, 0.0, 1.0)*(31.0/32.0)+(0.5/32.0);
          gl_FragColor.rgb = texture(inspectionColorCorrection, inspectionLutUv).rgb;
        }`,
      );
    };
    material.customProgramCacheKey = () => `${priorKey}:source2-inspection-v4`;
    material.needsUpdate = true;
  }

  private object = (object: T.Object3D) => {
    if (!(object instanceof T.Mesh)) return;
    if (Array.isArray(object.material))
      for (const material of object.material) this.material(material);
    else this.material(object.material);
  };

  update(root: T.Object3D, streaming = false) {
    const version = root.userData.skinVisualVersion ?? 0;
    const previous = this.versions.get(root);
    if (
      !streaming &&
      previous &&
      previous.version === version &&
      previous.children === root.children.length
    )
      return;
    // Legacy finish bodies publish a visual version when their async material
    // commit completes. Static inspectors need no repeated material traversal.
    root.traverse(this.object);
    this.versions.set(root, { version, children: root.children.length });
  }
}
