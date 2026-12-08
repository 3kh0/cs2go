import * as T from "three";
import type { MapId } from "@cs2go/protocol";
import type {
  WorldRenderFrame,
  WorldRenderReply,
  WorldRenderRequest,
  WorldRenderSettings,
  WorldShadowCasters,
  WorldShadowGeometry,
} from "./world-render-worker";
import { applySourceColorCorrection } from "./map-color";
import { movingSunLayer } from "./source-sun";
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

/** A worker frame this late lets the main thread draw the map itself. */
const staleMs = 120;
/** This many late frames within lateWindowMs disable the worker. */
const lateLimit = 20,
  lateWindowMs = 10_000;

function attributeArray<A extends Float32Array | Uint16Array>(
  attribute: T.BufferAttribute | T.InterleavedBufferAttribute,
  out: A,
) {
  const size = attribute.itemSize;
  for (let i = 0; i < attribute.count; i++) {
    out[i * size] = attribute.getX(i);
    if (size > 1) out[i * size + 1] = attribute.getY(i);
    if (size > 2) out[i * size + 2] = attribute.getZ(i);
    if (size > 3) out[i * size + 3] = attribute.getW(i);
  }
  return out;
}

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
  private requestedAt = 0;
  private late: number[] = [];
  private nextId = 0;
  /** The worker lost its WebGL context; a replacement worker may recover. */
  lost = false;
  private geometryIds = new WeakMap<T.BufferGeometry, number>();
  private nextGeometry = 0;
  private casterMeshes: T.Mesh[] = [];
  private casterSkeletons = new Map<T.Skeleton, number>();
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
    /** Main-thread frames drawn while the worker frame was stale. */
    staleFrames: 0,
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
    if (data.type === "lost") {
      this.lost = true;
      return this.fail("WebGL context lost");
    }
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
    const now = performance.now();
    if (now - this.requestedAt > staleMs) {
      this.late.push(now);
      while (this.late[0] < now - lateWindowMs) this.late.shift();
      if (this.late.length > lateLimit) return this.fail("frames arrive too late");
      // The main thread drew the map meanwhile; going back to this old pose
      // would jump the view backwards. Draw on until the next frame arrives.
      data.bitmap.close();
      this.frame = undefined;
      return;
    }
    this.stats.renderMs = data.renderMs;
    this.stats.programs = data.programs;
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
    casters?: WorldShadowCasters,
  ) {
    if (!this.ready || this.failed || this.inFlight) return;
    this.inFlight = true;
    this.requestedAt = performance.now();
    const breakables = this.breakables;
    this.breakables = [];
    this.post(
      {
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
        casters,
      },
      casters ? this.casterTransfer(casters) : [],
    );
  }

  private casterTransfer(casters: WorldShadowCasters) {
    const transfer: Transferable[] = [casters.meshes.buffer, casters.matrices.buffer];
    for (const g of casters.geometries)
      for (const array of [g.position, g.index, g.skinIndex, g.skinWeight])
        if (array) transfer.push(array.buffer);
    return transfer;
  }

  private collectCaster = (object: T.Object3D) => {
    const mesh = object as T.Mesh;
    if (
      !mesh.isMesh ||
      (mesh as T.InstancedMesh).isInstancedMesh ||
      !mesh.castShadow ||
      mesh.userData.sourceSunDynamic !== true ||
      !mesh.layers.isEnabled(movingSunLayer)
    )
      return;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!material?.visible) return;
    if (
      (mesh as T.SkinnedMesh).isSkinnedMesh &&
      !(mesh.geometry.attributes.skinIndex && mesh.geometry.attributes.skinWeight)
    )
      return;
    this.casterMeshes.push(mesh);
  };

  private geometryId(geometry: T.BufferGeometry, added: WorldShadowGeometry[], skinned: boolean) {
    let id = this.geometryIds.get(geometry);
    if (id !== undefined) return id;
    id = this.nextGeometry++;
    this.geometryIds.set(geometry, id);
    const position = geometry.attributes.position;
    const { skinIndex, skinWeight } = geometry.attributes;
    added.push({
      id,
      position: attributeArray(position, new Float32Array(position.count * 3)),
      index: geometry.index ? Uint32Array.from(geometry.index.array) : undefined,
      skinIndex: skinned
        ? attributeArray(skinIndex, new Uint16Array(skinIndex.count * 4))
        : undefined,
      skinWeight: skinned
        ? attributeArray(skinWeight, new Float32Array(skinWeight.count * 4))
        : undefined,
      start: geometry.drawRange.start,
      count: geometry.drawRange.count,
    });
    return id;
  }

  /** Moving-sun casters under these roots (map excluded), posed this frame:
   * bots, bodies and dropped items keep their shadows on the worker's map. */
  collectCasters(roots: readonly T.Object3D[], map: T.Object3D): WorldShadowCasters | undefined {
    if (!this.ready || this.failed || this.inFlight) return;
    const meshes = this.casterMeshes,
      skeletons = this.casterSkeletons;
    meshes.length = 0;
    skeletons.clear();
    for (const root of roots) {
      if (root === map || !root.visible) continue;
      root.updateMatrixWorld();
      root.traverseVisible(this.collectCaster);
    }
    let floats = meshes.length * 48;
    for (const mesh of meshes) {
      const skeleton = (mesh as T.SkinnedMesh).skeleton;
      if (!(mesh as T.SkinnedMesh).isSkinnedMesh || skeletons.has(skeleton)) continue;
      skeletons.set(skeleton, floats);
      floats += skeleton.bones.length * 16;
    }
    const matrices = new Float32Array(floats),
      ints = new Int32Array(meshes.length * 6),
      geometries: WorldShadowGeometry[] = [];
    for (const [skeleton, offset] of skeletons) {
      skeleton.update();
      matrices.set(skeleton.boneMatrices!.subarray(0, skeleton.bones.length * 16), offset);
    }
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i] as T.SkinnedMesh,
        skinned = !!mesh.isSkinnedMesh,
        material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      mesh.matrixWorld.toArray(matrices, i * 48);
      if (skinned) {
        mesh.bindMatrix.toArray(matrices, i * 48 + 16);
        mesh.bindMatrixInverse.toArray(matrices, i * 48 + 32);
      }
      ints[i * 6] = this.geometryId(mesh.geometry, geometries, skinned);
      ints[i * 6 + 1] = material.side;
      ints[i * 6 + 2] = material.shadowSide ?? -1;
      ints[i * 6 + 3] = i * 48;
      ints[i * 6 + 4] = skinned ? skeletons.get(mesh.skeleton)! : -1;
      ints[i * 6 + 5] = skinned ? mesh.skeleton.bones.length : 0;
    }
    meshes.length = 0;
    skeletons.clear();
    return { geometries, meshes: ints, matrices };
  }

  /** The latest worker frame, unless the worker has stalled past staleMs.
   * After a resize the previous frame stretches until a new size arrives. */
  current() {
    const frame = this.frame;
    if (!this.ready || this.failed || !frame) return;
    if (this.inFlight && performance.now() - this.requestedAt > staleMs) {
      this.stats.staleFrames++;
      return;
    }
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
    this.syncDisplay(frame.display);
    const uniforms = this.blitMaterial.uniforms;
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

  private syncDisplay(display: boolean) {
    const material = this.blitMaterial;
    if ("WORLD_FRAME_DISPLAY" in material.defines === display) return;
    if (display) material.defines.WORLD_FRAME_DISPLAY = "";
    else delete material.defines.WORLD_FRAME_DISPLAY;
    material.needsUpdate = true;
  }

  private blitWarm?: boolean;
  private blitTarget?: T.WebGLRenderTarget;
  /** Compile the blit for the canvas and for render targets (the smoke depth
   * pass, frame composites) outside a frame: three keys its program on the
   * output target, and a variant first compiled mid-frame stalls that frame. */
  warmBlit(renderer: T.WebGLRenderer) {
    const frame = this.frame;
    if (!frame || this.blitWarm === frame.display) return;
    this.blitWarm = frame.display;
    this.syncDisplay(frame.display);
    const destination = renderer.getRenderTarget();
    this.blitTarget ??= new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
    try {
      for (const target of [null, this.blitTarget]) {
        renderer.setRenderTarget(target);
        renderer.compile(this.blitScene, this.blitCamera);
      }
    } finally {
      renderer.setRenderTarget(destination);
    }
  }

  dispose() {
    this.ready = false;
    this.blitTarget?.dispose();
    this.worker.terminate();
    this.pendingBitmap?.close();
    this.pendingBitmap = undefined;
    this.texture?.image.close();
    this.texture?.dispose();
    this.texture = undefined;
    this.blitMaterial.dispose();
  }
}
