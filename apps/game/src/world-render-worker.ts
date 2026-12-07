/// <reference lib="webworker" />
// Renders the static native map off the main thread. See README "Render worker".
import "./worker-shims";
import * as T from "three";
import type { BreakableState, DoorState, MapId } from "@cs2go/protocol";
import { loadNativeMap } from "./dust2";
import { enableTextureTranscoding } from "./gltf";
import { applyShadowDetail, type GraphicsSettings } from "./graphics-settings";
import { gradeMapColors, withoutSourceColorCorrection } from "./map-color";
import { activateNativeMapGrade, withoutNativeMapGrade } from "./native-map-color";
import { SmokeComposite, type SceneDepthConsumer } from "./smoke-renderer";
import { warmSourceSky } from "./source-sky";
import { withSourceSkyFrame } from "./source-sky-clock";
import { movingSunLayer } from "./source-sun";
import {
  applyWorldFrameCamera,
  worldFrameEncodeGlsl,
  worldFrameScale,
  type WorldFrameCamera,
} from "./world-frame-codec";

export type WorldRenderSettings = Pick<
  GraphicsSettings,
  "shadowDetail" | "shadowFilter" | "effectsDetail" | "occlusionCulling"
>;
export type WorldRenderInit = {
  type: "init";
  map: MapId;
  antialias: boolean;
  settings: WorldRenderSettings;
};
export type WorldRenderFrame = {
  type: "frame";
  id: number;
  width: number;
  height: number;
  camera: WorldFrameCamera;
  toneExposure: number;
  settings: WorldRenderSettings;
  doors?: DoorState[];
  breakables?: {
    states: BreakableState[];
    animate: boolean;
    point?: [number, number, number];
    direction?: [number, number, number];
  }[];
  /** Water contacts: id, x, y, z, height. */
  contacts: [string, number, number, number, number][];
  casters?: WorldShadowCasters;
};
/** Main-thread geometry cast by the moving sun (bots, bodies, dropped items). */
export type WorldShadowGeometry = {
  id: number;
  position: Float32Array;
  index?: Uint32Array;
  skinIndex?: Uint16Array;
  skinWeight?: Float32Array;
  start: number;
  count: number;
};
/** Moving-sun casters for one frame. `meshes` holds six integers per caster:
 * geometry id, side, shadow side (-1 for none), matrix offset, bone offset
 * (-1 when rigid) and bone count. Each caster's matrices are its matrixWorld,
 * bindMatrix and bindMatrixInverse; bone blocks are skeleton boneMatrices. */
export type WorldShadowCasters = {
  geometries: WorldShadowGeometry[];
  meshes: Int32Array;
  matrices: Float32Array;
};
/** Sent once the main thread has compiled its own map programs. */
export type WorldRenderPrepare = { type: "prepare" };
export type WorldRenderRequest = WorldRenderInit | WorldRenderPrepare | WorldRenderFrame;
export type WorldRenderReply =
  | {
      type: "ready";
      loadMs: number;
      waitMs: number;
      compileMs: number;
      textureMs: number;
      warmMs: number;
      compiledPrograms: number;
      display: boolean;
      programs: number;
      parallel: boolean;
    }
  | {
      type: "frame";
      id: number;
      bitmap: ImageBitmap;
      camera: WorldFrameCamera;
      scale: number;
      display: boolean;
      renderMs: number;
    }
  | { type: "error"; message: string }
  /** The worker's WebGL context was lost; the host may start a new worker. */
  | { type: "lost" };

const reply = (message: WorldRenderReply, transfer: Transferable[] = []) =>
  self.postMessage(message, transfer);

type World = Awaited<ReturnType<typeof loadNativeMap>>;
let renderer: T.WebGLRenderer;
let canvas: OffscreenCanvas;
let world: World;
let target: T.WebGLRenderTarget;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera();
const smoke = new SmokeComposite();
const eye = new T.Vector3();
const contact = new T.Vector3();
const encodeScene = new T.Scene();
const encodeCamera = new T.Camera();
const encodeMaterial = new T.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  blending: T.NoBlending,
  toneMapped: false,
  uniforms: {
    color: { value: null },
    depth: { value: null },
    scale: { value: 1 },
    display: { value: false },
    near: { value: 0.1 },
    far: { value: 1000 },
  },
  vertexShader:
    "varying vec2 frameUv;void main(){frameUv=position.xy*.5+.5;gl_Position=vec4(position,1.0);}",
  fragmentShader: `#include <packing>
uniform sampler2D color;uniform sampler2D depth;uniform float scale,near,far;uniform bool display;varying vec2 frameUv;
${worldFrameEncodeGlsl}
void main(){
  bool right=frameUv.x>=.5;vec2 uv=vec2(fract(frameUv.x*2.0),frameUv.y);
  if(!right){vec3 c=texture2D(color,uv).rgb;gl_FragColor=vec4(display?c:worldFrameEncodeColor(c,scale),1.0);return;}
  float d=texture2D(depth,uv).x;
  float viewZ=d>=1.0?far:-perspectiveDepthToViewZ(d,near,far);
  gl_FragColor=vec4(worldFrameEncodeDepth(viewZ/far),1.0);
}`,
});
{
  const geometry = new T.BufferGeometry();
  geometry.setAttribute(
    "position",
    new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  const triangle = new T.Mesh(geometry, encodeMaterial);
  triangle.frustumCulled = false;
  encodeScene.add(triangle);
}
const depthConsumer: SceneDepthConsumer = {
  setDepth: (texture, viewport, inverseProjection) => {
    world.nativeEffects?.setDepth(texture, viewport, inverseProjection);
    world.nativeWater?.setDepth(texture, viewport, inverseProjection);
  },
};

// Moving-sun casters mirror main-thread actors on the moving-sun layer only:
// the view camera never draws them, the static sun never caches them.
const casterRoot = new T.Group();
casterRoot.name = "Main-thread moving-sun casters";
const casterGeometries = new Map<number, T.BufferGeometry>();
const casterPools = new Map<number, T.Mesh[]>();
const casterUse = new Map<number, number>();
const casterMaterials = new Map<number, T.MeshBasicMaterial>();
const casterMatrix = new T.Matrix4();
const casterBind = new T.Matrix4();
function casterMaterial(side: number, shadowSide: number) {
  const key = side * 4 + shadowSide + 1;
  let material = casterMaterials.get(key);
  if (!material) {
    material = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    material.side = side as T.Side;
    material.shadowSide = shadowSide < 0 ? null : (shadowSide as T.Side);
    casterMaterials.set(key, material);
  }
  return material;
}
function casterSkeleton(bones: number) {
  const skeleton = new T.Skeleton(Array.from({ length: bones }, () => new T.Bone()));
  skeleton.computeBoneTexture();
  // Bone matrices arrive final; only the texture upload remains per frame.
  skeleton.update = function () {
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  };
  return skeleton;
}
function syncCasters(casters: WorldShadowCasters | undefined) {
  for (const pool of casterPools.values()) for (const mesh of pool) mesh.visible = false;
  if (!casters) return;
  for (const source of casters.geometries) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(source.position, 3));
    if (source.index) geometry.setIndex(new T.BufferAttribute(source.index, 1));
    if (source.skinIndex && source.skinWeight) {
      geometry.setAttribute("skinIndex", new T.BufferAttribute(source.skinIndex, 4));
      geometry.setAttribute("skinWeight", new T.BufferAttribute(source.skinWeight, 4));
    }
    geometry.setDrawRange(source.start, source.count);
    casterGeometries.get(source.id)?.dispose();
    casterGeometries.set(source.id, geometry);
  }
  casterUse.clear();
  const { meshes, matrices } = casters;
  for (let i = 0; i < meshes.length; i += 6) {
    const id = meshes[i],
      matrixOffset = meshes[i + 3],
      boneOffset = meshes[i + 4],
      bones = meshes[i + 5];
    const geometry = casterGeometries.get(id);
    if (!geometry) continue;
    let pool = casterPools.get(id);
    if (!pool) casterPools.set(id, (pool = []));
    const slot = casterUse.get(id) ?? 0;
    casterUse.set(id, slot + 1);
    let mesh = pool[slot];
    if (!mesh || (mesh as T.SkinnedMesh).isSkinnedMesh !== bones > 0) {
      if (mesh) casterRoot.remove(mesh);
      mesh = bones > 0 ? new T.SkinnedMesh(geometry) : new T.Mesh(geometry);
      if (mesh instanceof T.SkinnedMesh) mesh.bindMode = T.DetachedBindMode;
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.layers.set(movingSunLayer);
      pool[slot] = mesh;
      casterRoot.add(mesh);
    }
    mesh.material = casterMaterial(meshes[i + 1], meshes[i + 2]);
    mesh.matrix.fromArray(matrices, matrixOffset);
    if (mesh instanceof T.SkinnedMesh) {
      // Fold the main mesh's bind matrices into its pose so this mesh keeps
      // identity binds: world = matrixWorld * bindInverse * Σ bone * bind * p.
      casterBind.fromArray(matrices, matrixOffset + 16);
      mesh.matrix.multiply(casterMatrix.fromArray(matrices, matrixOffset + 32));
      if (mesh.skeleton?.bones.length !== bones) {
        mesh.skeleton?.dispose();
        mesh.bind(casterSkeleton(bones), new T.Matrix4());
      }
      const out = mesh.skeleton.boneMatrices!;
      for (let bone = 0; bone < bones; bone++)
        casterMatrix
          .fromArray(matrices, boneOffset + bone * 16)
          .multiply(casterBind)
          .toArray(out, bone * 16);
    }
    mesh.matrixWorldNeedsUpdate = true;
    mesh.visible = true;
  }
}

let display = false;
let prepare!: () => void;
const prepared = new Promise<void>((resolve) => (prepare = resolve));
/** Display mode mirrors the main canvas path; HDR mode its frame composite. */
function worldOutput(draw: () => void) {
  if (display) {
    renderer.toneMapping = T.CustomToneMapping;
    return draw();
  }
  renderer.toneMapping = T.NoToneMapping;
  withoutSourceColorCorrection(() => withoutNativeMapGrade(draw));
}

function applySettings(settings: WorldRenderSettings) {
  applyShadowDetail([scene], settings as GraphicsSettings, renderer.capabilities.maxTextureSize);
  renderer.shadowMap.enabled = settings.shadowDetail !== "off";
  renderer.shadowMap.type = settings.shadowFilter === "hard" ? T.BasicShadowMap : T.PCFShadowMap;
}

async function init({ map, antialias, settings }: WorldRenderInit) {
  const started = performance.now();
  canvas = new OffscreenCanvas(2, 1);
  renderer = new T.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.autoClear = false;
  // A lost context cannot be rebuilt in place (every map upload is gone);
  // the host restarts the worker and draws the map itself meanwhile.
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    contextLost();
  });
  enableTextureTranscoding(renderer);
  world = await loadNativeMap(scene, renderer, map);
  if (world.sourceLighting || map === "dust2") gradeMapColors(world.root);
  activateNativeMapGrade(world.grade);
  // Mirror Game.useWorld's scene state for map materials.
  scene.background = world.skybox ? null : world.sky;
  scene.environment = world.sky;
  scene.backgroundRotation.y = scene.environmentRotation.y = Math.PI;
  scene.backgroundIntensity = world.config.backgroundIntensity ?? 1;
  scene.environmentIntensity = world.config.environmentIntensity ?? 0.35;
  world.root.visible = true;
  scene.add(casterRoot);
  applySettings(settings);
  // Without an HDR frame composite, map materials tone map, encode and grade
  // in their own shaders. Render those exact programs (as on the main canvas)
  // into RGBA8: three treats an XR-flagged target as display-referred, and the
  // explicit internal format keeps the shader-side sRGB encoding single. The
  // identical sources also let the GPU process reuse the main thread's
  // compiled programs instead of compiling a linear variant of each.
  display = !world.frameComposite;
  target = new T.WebGLRenderTarget(1, 1, {
    type: display ? T.UnsignedByteType : T.HalfFloatType,
    samples: antialias ? 4 : 0,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    generateMipmaps: false,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
  });
  if (display) {
    (target as T.WebGLRenderTarget & { isXRRenderTarget?: boolean }).isXRRenderTarget = true;
    target.texture.internalFormat = "RGBA8";
    target.texture.colorSpace = T.SRGBColorSpace;
  } else target.texture.colorSpace = T.LinearSRGBColorSpace;
  const loaded = performance.now();
  // Display-mode programs are the main thread's own sources. Compiling them
  // after its warm-up lets the GPU process reuse those binaries; compiling
  // concurrently would miss the cache on both threads.
  await prepared;
  const released = performance.now();
  // Compile every map program in parallel before the first frame; a cold
  // synchronous first render otherwise compiles them one by one.
  camera.position.set(0, 10, 0);
  camera.updateMatrixWorld();
  // Programs key on the destination color space, so compile against the real
  // target and local-light binding the frames use.
  let pending!: Promise<unknown>;
  const compile = () => {
    renderer.setRenderTarget(target);
    // As Game.warmUp: effects and coverage compile their own roots, which
    // the scene pass does not reach in their drawn state.
    worldOutput(() => {
      pending = Promise.all([
        renderer.compileAsync(scene, camera),
        world.nativeEffects?.prepare(camera),
        world.nativeCoverage?.prepare(camera),
      ]);
    });
    renderer.setRenderTarget(null);
  };
  withSourceSkyFrame(() =>
    world.nativeLocalLights ? world.nativeLocalLights.render(renderer, compile) : compile(),
  );
  // The 3D skybox renders its own scene into its own target.
  await Promise.all([pending, warmSourceSky(world.skybox)]);
  const compiled = performance.now();
  const compiledPrograms = renderer.info.programs?.length ?? 0;
  const textures = new Set<T.Texture>();
  scene.traverse((object) => {
    const material = (object as T.Mesh).material;
    for (const m of Array.isArray(material) ? material : material ? [material] : [])
      for (const value of [
        ...Object.values(m),
        ...Object.values((m as T.ShaderMaterial).uniforms ?? {}).map((u) => u?.value),
      ])
        if (value instanceof T.Texture) textures.add(value);
  });
  for (const texture of textures) renderer.initTexture(texture);
  const uploaded = performance.now();
  // compileAsync skips shadow depth and smoke depth variants; one hidden frame
  // at a 1x1 size compiles those before the first visible request.
  frame({ ...warmRequest(settings), casters: warmCasters() }, false);
  reply({
    type: "ready",
    loadMs: loaded - started,
    waitMs: released - loaded,
    compileMs: compiled - released,
    textureMs: uploaded - compiled,
    warmMs: performance.now() - uploaded,
    compiledPrograms,
    display,
    programs: renderer.info.programs?.length ?? 0,
    parallel: renderer.extensions.has("KHR_parallel_shader_compile"),
  });
  // Water and effects capture the map into linear depth/color targets with
  // their own program variants. Compile those now, in parallel and off the
  // frame path, instead of stalling the first frame that looks at water.
  withSourceSkyFrame(() => {
    const compile = () => {
      captures = smoke.compileCaptures(renderer, scene, camera);
    };
    if (world.nativeLocalLights) world.nativeLocalLights.render(renderer, compile);
    else compile();
  });
  await captures;
  // A few capture programs belong to passes compileAsync does not visit (the
  // sky frame's effects and 3D skybox). One hidden frame with both captures
  // forced compiles those now rather than on the first frame of a match.
  forceCaptures = true;
  try {
    frame({ ...warmRequest(settings), id: -2 }, false);
  } finally {
    forceCaptures = false;
  }
}
let forceCaptures = false;
function warmRequest(settings: WorldRenderSettings): WorldRenderFrame {
  return {
    type: "frame",
    id: -1,
    width: 1,
    height: 1,
    camera: [0, 10, 0, 0, 0, 0, 1, 75, 1, 0.1, 250, 1],
    toneExposure: 1,
    settings: { ...settings, occlusionCulling: "off" },
    contacts: [],
  };
}
let captures: Promise<unknown> | undefined;
/** One rigid and one skinned triangle compile both moving-sun depth programs. */
function warmCasters(): WorldShadowCasters {
  const triangle = () => new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0]);
  const identity = new T.Matrix4().toArray();
  return {
    geometries: [
      { id: -1, position: triangle(), start: 0, count: Infinity },
      {
        id: -2,
        position: triangle(),
        skinIndex: new Uint16Array(12),
        skinWeight: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
        start: 0,
        count: Infinity,
      },
    ],
    meshes: new Int32Array([-1, T.FrontSide, -1, 0, -1, 0, -2, T.FrontSide, -1, 0, 48, 1]),
    matrices: new Float32Array([...identity, ...identity, ...identity, ...identity]),
  };
}
let lost = false;
/** Report a lost context once; calls on a lost context may throw before the
 * webglcontextlost event arrives. */
function contextLost() {
  if (lost) return true;
  if (!renderer?.getContext().isContextLost()) return false;
  lost = true;
  reply({ type: "lost" });
  return true;
}

function frame(request: WorldRenderFrame, send = true) {
  if (contextLost()) return;
  const started = performance.now();
  const width = Math.max(1, request.width),
    height = Math.max(1, request.height);
  if (canvas.width !== width * 2 || canvas.height !== height) {
    renderer.setSize(width * 2, height, false);
    target.setSize(width, height);
  }
  applySettings(request.settings);
  applyWorldFrameCamera(camera, request.camera);
  syncCasters(request.casters);
  if (request.doors && world.doorView?.sync(request.doors)) world.sun.shadow.needsUpdate = true;
  for (const change of request.breakables ?? []) {
    world.breakableView.sync(
      change.states,
      change.animate,
      change.point && new T.Vector3(...change.point),
      change.direction && new T.Vector3(...change.direction),
    );
    if (world.breakableView.visibilityChanged) world.sun.shadow.needsUpdate = true;
  }
  const time = performance.now() / 1000;
  world.nativeEffects?.update(time);
  world.nativeEnvironment?.update(time);
  world.nativeCoverage?.update(time);
  const scale = worldFrameScale(
    request.toneExposure,
    world.grade?.exposure ?? 1,
    world.grade?.parameters.m_flExposureBias ?? 0,
  );
  withSourceSkyFrame(() => {
    world.nativeCables?.update(camera, height);
    const render = () => {
      renderer.setRenderTarget(target);
      renderer.clear();
      worldOutput(() => drawWorld(request, time));
      encodeMaterial.uniforms.color.value = target.texture;
      encodeMaterial.uniforms.depth.value = target.depthTexture;
      encodeMaterial.uniforms.scale.value = scale;
      encodeMaterial.uniforms.display.value = display;
      encodeMaterial.uniforms.near.value = camera.near;
      encodeMaterial.uniforms.far.value = camera.far;
      renderer.setRenderTarget(null);
      renderer.render(encodeScene, encodeCamera);
    };
    if (world.nativeLocalLights) world.nativeLocalLights.render(renderer, render);
    else render();
  });
  const bitmap = canvas.transferToImageBitmap();
  if (!send) return bitmap.close();
  reply(
    {
      type: "frame",
      id: request.id,
      bitmap,
      camera: request.camera,
      scale,
      display,
      renderMs: performance.now() - started,
    },
    [bitmap],
  );
}

/** GameUtility.renderWorld without smoke: water, effects and coverage depth. */
function drawWorld(request: WorldRenderFrame, time: number) {
  const water = world.nativeWater;
  const waterVisible = !!water && (forceCaptures || water.needsDepth(camera));
  if (water)
    for (const [id, x, y, z, height] of request.contacts)
      water.contact(id, contact.set(x, y, z), time, height);
  if (waterVisible) water!.prepareFrame(camera, time, world.sun);
  depthConsumer.color = waterVisible ? water!.color : undefined;
  const effectsVisible =
    !!world.nativeEffects && (forceCaptures || world.nativeEffects.needsDepth(camera));
  const draw = () =>
    smoke.render(
      renderer,
      scene,
      camera,
      [],
      request.settings.effectsDetail === "low",
      waterVisible || effectsVisible ? depthConsumer : undefined,
      world.nativeCoverage?.renderDepth,
      true,
    );
  const visibility =
    request.settings.occlusionCulling === "off" || world.sun.shadow.needsUpdate
      ? undefined
      : world.visibility;
  if (visibility) visibility.render(camera.getWorldPosition(eye), draw);
  else draw();
}

self.onmessage = async ({ data }: MessageEvent<WorldRenderRequest>) => {
  try {
    if (data.type === "init") await init(data);
    else if (data.type === "prepare") prepare();
    else frame(data);
  } catch (error) {
    if (contextLost()) return;
    reply({ type: "error", message: String((error as Error)?.stack ?? error) });
  }
};
