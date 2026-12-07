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
import { withSourceSkyFrame } from "./source-sky-clock";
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
  | { type: "error"; message: string };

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
    worldOutput(() => {
      pending = renderer.compileAsync(scene, camera);
    });
    renderer.setRenderTarget(null);
  };
  withSourceSkyFrame(() =>
    world.nativeLocalLights ? world.nativeLocalLights.render(renderer, compile) : compile(),
  );
  await pending;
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
  frame(
    {
      type: "frame",
      id: -1,
      width: 1,
      height: 1,
      camera: [0, 10, 0, 0, 0, 0, 1, 75, 1, 0.1, 250, 1],
      toneExposure: 1,
      settings: { ...settings, occlusionCulling: "off" },
      contacts: [],
    },
    false,
  );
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
}

function frame(request: WorldRenderFrame, send = true) {
  const started = performance.now();
  const width = Math.max(1, request.width),
    height = Math.max(1, request.height);
  if (canvas.width !== width * 2 || canvas.height !== height) {
    renderer.setSize(width * 2, height, false);
    target.setSize(width, height);
  }
  applySettings(request.settings);
  applyWorldFrameCamera(camera, request.camera);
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
  const waterVisible = water?.needsDepth(camera) ?? false;
  if (water)
    for (const [id, x, y, z, height] of request.contacts)
      water.contact(id, contact.set(x, y, z), time, height);
  if (waterVisible) water!.prepareFrame(camera, time, world.sun);
  depthConsumer.color = waterVisible ? water!.color : undefined;
  const effectsVisible = world.nativeEffects?.needsDepth(camera) ?? false;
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
    reply({ type: "error", message: String((error as Error)?.stack ?? error) });
  }
};
