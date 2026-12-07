import * as T from "three";
import type { MapId } from "@cs2go/protocol";
import type {
  WorldRenderFrame,
  WorldRenderReply,
  WorldRenderRequest,
  WorldRenderSettings,
} from "./world-render-worker";
import { applySourceColorCorrection } from "./map-color";
import {
  applyWorldFrameCamera,
  worldFrameDecodeGlsl,
  writeWorldFrameCamera,
  type WorldFrameCamera,
} from "./world-frame-codec";

/** Opt-in (`?renderWorker`): the native map renders in a worker one frame
 * behind, and the main thread composites its color and depth beneath actors,
 * effects and the viewmodel. Absent support or on any worker error the game
 * keeps rendering the map itself. */
export function renderWorkerRequested() {
  return (
    typeof OffscreenCanvas !== "undefined" &&
    typeof Worker !== "undefined" &&
    new URLSearchParams(location.search).has("renderWorker")
  );
}

type Breakables = NonNullable<WorldRenderFrame["breakables"]>[number];

export class WorldRenderHost {
  readonly map: MapId;
  ready = false;
  failed = false;
  /** Latest completed worker frame, kept until a newer one arrives. */
  private frame?: {
    camera: WorldFrameCamera;
    scale: number;
    display: boolean;
    width: number;
    height: number;
  };
  private texture?: T.Texture<ImageBitmap>;
  private pendingBitmap?: ImageBitmap;
  private inFlight = false;
  private nextId = 0;
  private breakables: Breakables[] = [];
  private readonly worker: Worker;
  private readonly blitScene = new T.Scene();
  private readonly blitCamera = new T.Camera();
  private readonly blitMaterial: T.ShaderMaterial;
  private readonly viewport = new T.Vector4();
  /** Diagnostics: last worker render time and frames completed. */
  stats = {
    renderMs: 0,
    frames: 0,
    loadMs: 0,
    waitMs: 0,
    compileMs: 0,
    textureMs: 0,
    warmMs: 0,
    compiledPrograms: 0,
    display: false,
    programs: 0,
    parallel: false,
  };

  constructor(map: MapId, antialias: boolean, settings: WorldRenderSettings) {
    this.map = map;
    this.blitMaterial = new T.ShaderMaterial({
      depthTest: true,
      depthWrite: true,
      depthFunc: T.AlwaysDepth,
      blending: T.NoBlending,
      // Display frames (no HDR composite) arrive already tone mapped, encoded
      // and graded by the map's own programs and are copied as is. HDR frames
      // take the map's output transform, which an HDR composite target disables.
      toneMapped: true,
      uniforms: {
        frame: { value: null },
        scale: { value: 1 },
        far: { value: 1000 },
        viewport: { value: this.viewport },
        projection: { value: new T.Matrix4() },
      },
      vertexShader: "void main(){gl_Position=vec4(position.xy,0.0,1.0);}",
      fragmentShader: `uniform sampler2D frame;uniform float scale,far;uniform vec4 viewport;uniform mat4 projection;
${worldFrameDecodeGlsl}
void main(){
  vec2 uv=clamp((gl_FragCoord.xy-viewport.xy)/viewport.zw,0.0,1.0);
  // ImageBitmap uploads (flipY off) put the top row at v=0.
  uv.y=1.0-uv.y;
  vec3 color=texture2D(frame,vec2(uv.x*.5,uv.y)).rgb;
  float depth=worldFrameDecodeDepth(texture2D(frame,vec2(.5+uv.x*.5,uv.y)).rgb);
  if(depth>=1.0)gl_FragDepth=1.0;
  else{
    float viewZ=-depth*far;
    vec4 clip=projection*vec4(0.0,0.0,viewZ,1.0);
    gl_FragDepth=clamp(clip.z/clip.w*.5+.5,0.0,1.0);
  }
  #ifdef WORLD_FRAME_DISPLAY
  gl_FragColor=vec4(color,1.0);
  #else
  gl_FragColor=vec4(worldFrameDecodeColor(color,scale),1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #endif
}`,
    });
    this.blitMaterial.onBeforeCompile = (shader) => applySourceColorCorrection(shader);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute(
      "position",
      new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    const triangle = new T.Mesh(geometry, this.blitMaterial);
    triangle.frustumCulled = false;
    this.blitScene.add(triangle);
    this.worker = new Worker(new URL("./world-render-worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker.onmessage = ({ data }: MessageEvent<WorldRenderReply>) => this.receive(data);
    this.worker.onerror = (event) => this.fail(event.message);
    this.post({ type: "init", map, antialias, settings });
  }

  private post(message: WorldRenderRequest, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }
  private fail(message: string) {
    if (this.failed) return;
    this.failed = true;
    console.warn("World render worker disabled:", message);
    this.dispose();
  }
  private receive(data: WorldRenderReply) {
    if (data.type === "error") return this.fail(data.message);
    if (data.type === "ready") {
      this.ready = true;
      this.stats.loadMs = data.loadMs;
      this.stats.compileMs = data.compileMs;
      this.stats.waitMs = data.waitMs;
      this.stats.warmMs = data.warmMs;
      this.stats.textureMs = data.textureMs;
      this.stats.compiledPrograms = data.compiledPrograms;
      this.stats.display = data.display;
      this.stats.programs = data.programs;
      this.stats.parallel = data.parallel;
      return;
    }
    this.inFlight = false;
    this.stats.renderMs = data.renderMs;
    this.stats.frames++;
    this.pendingBitmap?.close();
    this.pendingBitmap = data.bitmap;
    this.frame = {
      camera: data.camera,
      scale: data.scale,
      display: data.display,
      width: data.bitmap.width / 2,
      height: data.bitmap.height,
    };
  }

  private prepared = false;
  /** Let the worker compile: call once the main thread's map programs exist. */
  prepare() {
    if (this.prepared || this.failed) return;
    this.prepared = true;
    this.post({ type: "prepare" });
  }

  queueBreakables(change: Breakables) {
    if (!this.failed) this.breakables.push(change);
  }

  /** Ask for the world at this camera; ignored while the previous one renders. */
  request(
    camera: T.PerspectiveCamera,
    size: T.Vector2,
    toneExposure: number,
    settings: WorldRenderSettings,
    doors: WorldRenderFrame["doors"],
    contacts: WorldRenderFrame["contacts"],
  ) {
    if (!this.ready || this.failed || this.inFlight) return;
    this.inFlight = true;
    const breakables = this.breakables;
    this.breakables = [];
    this.post({
      type: "frame",
      id: this.nextId++,
      width: size.x,
      height: size.y,
      camera: writeWorldFrameCamera(camera),
      toneExposure,
      settings,
      doors,
      breakables: breakables.length ? breakables : undefined,
      contacts,
    });
  }

  /** A worker frame matching this drawing-buffer size, or undefined. */
  current(size: T.Vector2) {
    const frame = this.frame;
    if (!this.ready || this.failed || !frame) return;
    if (frame.width !== size.x || frame.height !== size.y) return;
    return frame;
  }

  /** Pose the camera as the worker frame saw it; returns a restore callback. */
  poseCamera(camera: T.PerspectiveCamera) {
    const frame = this.frame!;
    const saved = writeWorldFrameCamera(camera);
    applyWorldFrameCamera(camera, frame.camera);
    return () => applyWorldFrameCamera(camera, saved);
  }

  /** Seed the current target with the worker's color and depth. */
  readonly beforeOpaque = (camera: T.PerspectiveCamera, renderer: T.WebGLRenderer) => {
    const frame = this.frame;
    if (!frame) return;
    if (this.pendingBitmap) {
      const bitmap = this.pendingBitmap;
      this.pendingBitmap = undefined;
      if (
        !this.texture ||
        this.texture.image.width !== bitmap.width ||
        this.texture.image.height !== bitmap.height
      ) {
        this.texture?.image.close();
        this.texture?.dispose();
        this.texture = new T.Texture(bitmap);
        this.texture.flipY = false;
        this.texture.premultiplyAlpha = false;
        this.texture.generateMipmaps = false;
        this.texture.minFilter = this.texture.magFilter = T.NearestFilter;
        this.texture.colorSpace = T.NoColorSpace;
      } else {
        this.texture.image.close();
        this.texture.image = bitmap;
      }
      this.texture.needsUpdate = true;
    }
    if (!this.texture) return;
    const material = this.blitMaterial;
    if ("WORLD_FRAME_DISPLAY" in material.defines !== frame.display) {
      if (frame.display) material.defines.WORLD_FRAME_DISPLAY = "";
      else delete material.defines.WORLD_FRAME_DISPLAY;
      material.needsUpdate = true;
    }
    const uniforms = material.uniforms;
    uniforms.frame.value = this.texture;
    uniforms.scale.value = frame.scale;
    uniforms.far.value = frame.camera[10];
    uniforms.projection.value.copy(camera.projectionMatrix);
    renderer.getCurrentViewport(this.viewport);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.render(this.blitScene, this.blitCamera);
    } finally {
      renderer.autoClear = autoClear;
    }
  };

  dispose() {
    this.ready = false;
    this.worker.terminate();
    this.pendingBitmap?.close();
    this.pendingBitmap = undefined;
    this.texture?.image.close();
    this.texture?.dispose();
    this.texture = undefined;
    this.blitMaterial.dispose();
  }
}
