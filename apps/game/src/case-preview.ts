import * as T from "three";
import { assetUrl } from "./asset-url";
import type { WeaponCase } from "./cases";
import { loadModel } from "./gltf";
import { InspectPlate, drawInspection } from "./inspect-scenery";
import {
  InspectionLighting,
  drawInspectionLoading,
  prepareInspectionLighting,
} from "./inspection-lighting";
import { yieldLoadingWork } from "./loading";

const INCH = 0.0254;
// item6 stands 60 degrees off its camera
const FRONT = T.MathUtils.degToRad(-120);
const HALF_LENS = T.MathUtils.degToRad(15);
type Shot = { back: number; up: number; pitch: number };
// cam_case_intro, cam_case and cam_case_open around item6, the same in all 15 vanity maps
const shots = {
  intro: { back: 228, up: 48, pitch: 11.935 },
  view: { back: 186, up: 38, pitch: 11.935 },
  open: { back: 167.5, up: 30.5, pitch: 3.413 },
} satisfies Record<string, Shot>;
// inspect.js _TransitionCamera
const INTRO_HOLD = 0.25;
const INTRO_SECONDS = 1;
// popup_capability_decodable.js _SetUpCaseOpeningScroll
const OPEN_SECONDS = 1.5;
const OPEN_DELAY = 0.75;
const BACK_SECONDS = 0.5;
// the ground each model covers, for its shadow
const footprints = { classic: [1.85, 1.65], modern: [2.1, 1.65] };

async function loadTexture(path: string, color: boolean) {
  const texture = await new T.TextureLoader().loadAsync(assetUrl(path));
  texture.flipY = false;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 8;
  if (color) texture.colorSpace = T.SRGBColorSpace;
  return texture;
}
/** Paints the decal over the body, as csgo_vertexlitgeneric does with its second UV set. */
function addDecal(material: T.MeshStandardMaterial, decalMap: T.Texture) {
  // a material property, so that disposing the material's textures finds it
  Object.assign(material, { decalMap });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.decalMap = { value: decalMap };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "attribute vec2 uv1; varying vec2 vDecalUv;\n#include <common>")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvDecalUv = uv1;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "uniform sampler2D decalMap; varying vec2 vDecalUv;\n#include <common>",
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec4 decal = texture2D(decalMap, vDecalUv);
        diffuseColor.rgb = mix(diffuseColor.rgb, decal.rgb, decal.a);`,
      );
  };
  material.customProgramCacheKey = () => "case-decal";
}
/** The two crate models are shared; what a case adds is its paint. */
async function loadCrate({ id, crate }: WeaponCase) {
  const { rig, body, rough, flat, metalness = 0 } = crate!;
  const classic = rig === "classic";
  const [gltf, decal, side, bodyMap, roughnessMap] = await Promise.all([
    loadModel(`/cases/crates/${rig}.glb`),
    loadTexture(`/cases/${id}/decal.webp`, true),
    classic ? loadTexture(`/cases/${id}/side.webp`, true) : undefined,
    classic ? loadTexture(`/cases/crates/${body}.webp`, true) : undefined,
    classic ? loadTexture(`/cases/crates/${rough}.webp`, false) : undefined,
  ]);
  gltf.scene.traverse((object) => {
    if (!(object instanceof T.Mesh)) return;
    const material = object.material as T.MeshStandardMaterial;
    if (!classic) {
      if (material.name === "decal") material.map = decal;
      return;
    }
    material.map = bodyMap!;
    material.metalness = metalness;
    if (flat && material.name === "body") material.roughness = 0.5;
    else material.roughnessMap = roughnessMap!;
    if (material.name !== "body") addDecal(material, material.name === "side" ? side! : decal);
  });
  return gltf;
}

/** Where a level horizon falls in a 30 degree view, from its bottom edge. */
const horizon = (pitch: number) =>
  0.5 + Math.tan(T.MathUtils.degToRad(pitch)) / (2 * Math.tan(HALF_LENS));

function contactShadow() {
  const mesh = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShaderMaterial({
      uniforms: { strength: { value: 1 } },
      vertexShader:
        "varying vec2 vUv; void main(){vUv=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec2 vUv; uniform float strength;
        void main(){
          vec2 edge = max(abs(vUv) - vec2(.6, .46), 0.) / vec2(.4, .54);
          float fade = 1. - smoothstep(0., 1., length(edge));
          gl_FragColor = vec4(0., 0., 0., fade * fade * .75 * strength);
        }`,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  mesh.scale.set(2.1, 1.65, 1);
  mesh.renderOrder = -1;
  return mesh;
}

/** The case on the floor of the inspect scene, drawn by the game's existing renderer and clock. */
export class CasePreview {
  private scene = new T.Scene();
  private lighting = new InspectionLighting(this.scene);
  private camera = new T.PerspectiveCamera(30, 1, 0.05, 50);
  private plate = new InspectPlate();
  private item = new T.Group();
  private shadow = contactShadow();
  private stage: HTMLElement;
  private model?: T.Group;
  private root?: T.Object3D;
  private mixer?: T.AnimationMixer;
  private clips: T.AnimationClip[] = [];
  private action?: T.AnimationAction;
  private from: Shot = shots.view;
  private to: Shot = shots.view;
  private now: Shot = shots.view;
  private elapsed = 0;
  private hold = 0;
  private seconds = 0;
  private opening = false;
  private yaw = 0;
  private dragging?: { id: number; x: number };
  private generation = 0;
  private active = false;
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private plateHorizon = 0.5;

  constructor(stage: HTMLElement) {
    this.stage = stage;
    this.item.rotation.y = FRONT;
    this.item.add(this.shadow);
    this.shadow.rotation.z = Math.PI / 2;
    this.scene.add(this.item);
    stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || this.opening || !stage.dataset.case) return;
      stage.setPointerCapture(event.pointerId);
      stage.focus({ preventScroll: true });
      this.dragging = { id: event.pointerId, x: event.clientX };
    });
    stage.addEventListener("pointermove", (event) => {
      if (this.dragging?.id !== event.pointerId) return;
      this.turn(((event.clientX - this.dragging.x) * Math.PI) / Math.max(1, stage.clientHeight));
      this.dragging.x = event.clientX;
    });
    stage.addEventListener("lostpointercapture", () => (this.dragging = undefined));
    stage.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") this.turn(-0.12);
      else if (event.key === "ArrowRight") this.turn(0.12);
      else if (event.key === "Home") this.turn(-this.yaw);
      else return;
      event.preventDefault();
    });
  }

  /** Spins the case on the floor, until it is unlocked. */
  private turn(angle: number) {
    if (this.opening || !this.model) return;
    this.yaw = T.MathUtils.euclideanModulo(this.yaw + angle + Math.PI, Math.PI * 2) - Math.PI;
    this.stage.dataset.yaw = String(this.yaw);
  }

  private light() {
    this.lighting.setProfile("case");
    this.plateHorizon = horizon(this.lighting.pitch("agent"));
  }
  async changeScenery(renderer: T.WebGLRenderer) {
    await Promise.all([prepareInspectionLighting(renderer), this.plate.load("agent")]);
    this.light();
  }
  private play(name: string) {
    this.mixer!.stopAllAction();
    // the older rig has no clip of its own for standing open
    const clip =
      T.AnimationClip.findByName(this.clips, name) ??
      T.AnimationClip.findByName(this.clips, "open")!;
    const action = this.mixer!.clipAction(clip);
    action.setLoop(T.LoopOnce, 1);
    action.clampWhenFinished = true;
    this.action = action.reset().play();
    if (clip.name !== name) action.time = clip.duration;
    this.mixer!.update(0);
    this.stage.dataset.clip = name;
  }
  private move(from: Shot, to: Shot, hold: number, seconds: number) {
    const still = this.reducedMotion.matches;
    Object.assign(this, { from, to, elapsed: 0, hold: still ? 0 : hold });
    this.seconds = still ? 0 : seconds;
  }
  /** Resolves false when hide() or a newer show() came first. */
  async show(renderer: T.WebGLRenderer, shown: WeaponCase, keyed: () => boolean) {
    this.hide();
    const generation = ++this.generation;
    this.active = true;
    const [gltf] = await Promise.all([
      shown.crate && loadCrate(shown),
      this.changeScenery(renderer),
    ]).catch((error: unknown) => {
      if (generation === this.generation) this.hide();
      throw error;
    });
    if (generation !== this.generation) {
      if (gltf) this.dispose(gltf.scene);
      return false;
    }
    this.shadow.visible = !!gltf;
    if (!gltf) {
      this.move(shots.view, shots.view, 0, 0);
      this.stage.dataset.case = "ready";
      return true;
    }
    const [width, depth] = footprints[shown.crate!.rig];
    this.shadow.scale.set(width, depth, 1);
    this.model = gltf.scene;
    this.clips = gltf.animations;
    this.root = gltf.scene.getObjectByName(shown.crate!.rig === "modern" ? "crate_root" : "case")!;
    this.mixer = new T.AnimationMixer(gltf.scene);
    // the clips move the case outside its bind-pose bounds
    gltf.scene.traverse((object) => (object.frustumCulled = false));
    this.item.add(gltf.scene);
    this.lighting.update(gltf.scene, true);
    await yieldLoadingWork();
    const { toneMapping } = renderer;
    let compiled: Promise<unknown>;
    try {
      renderer.toneMapping = T.CustomToneMapping;
      compiled = renderer.compileAsync(this.scene, this.camera);
    } finally {
      renderer.toneMapping = toneMapping;
    }
    await compiled;
    if (generation !== this.generation) return false;
    this.play(this.reducedMotion.matches ? "idle" : "fall");
    this.move(shots.intro, keyed() ? shots.intro : shots.view, INTRO_HOLD, INTRO_SECONDS);
    this.stage.dataset.case = "ready";
    return true;
  }
  /** With a key in hand CS2 waits at the intro camera, so the opening moves in from there. */
  stepBack() {
    if (this.model && !this.opening) this.move(this.now, shots.intro, 0, BACK_SECONDS);
  }
  open() {
    this.dragging = undefined;
    if (!this.model) return;
    this.opening = true;
    this.move(this.now, shots.open, 0, OPEN_SECONDS);
  }
  hide() {
    ++this.generation;
    this.active = this.opening = false;
    this.yaw = 0;
    this.dragging = undefined;
    delete this.stage.dataset.yaw;
    this.mixer?.stopAllAction();
    if (this.model) {
      this.mixer!.uncacheRoot(this.model);
      this.model.removeFromParent();
      this.dispose(this.model);
    }
    this.model = this.mixer = this.root = this.action = undefined;
    this.clips = [];
    delete this.stage.dataset.case;
    delete this.stage.dataset.clip;
  }
  private dispose(model: T.Group) {
    model.traverse((object) => {
      if (!(object instanceof T.Mesh)) return;
      object.geometry.dispose();
      if (object instanceof T.SkinnedMesh) object.skeleton.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        for (const value of Object.values(material))
          if (value instanceof T.Texture) value.dispose();
        material.dispose();
      }
    });
  }

  render(renderer: T.WebGLRenderer, dt = 0) {
    if (!this.active || !this.stage.checkVisibility()) return false;
    if (!this.stage.dataset.case) {
      drawInspectionLoading(renderer);
      return true;
    }
    const step = T.MathUtils.clamp(dt, 0, 0.1);
    this.elapsed += step;
    if (
      this.opening &&
      this.stage.dataset.clip !== "open" &&
      this.stage.dataset.clip !== "open_idle"
    ) {
      if (this.reducedMotion.matches) this.play("open_idle");
      else if (this.elapsed >= OPEN_DELAY) this.play("open");
    } else this.mixer?.update(step);
    this.stage.dataset.settled = String(!this.action?.isRunning());

    const progress = this.seconds
      ? T.MathUtils.smoothstep(this.elapsed - this.hold, 0, this.seconds)
      : 1;
    const at = (key: keyof Shot) => T.MathUtils.lerp(this.from[key], this.to[key], progress);
    this.now = { back: at("back"), up: at("up"), pitch: at("pitch") };
    const { back, up, pitch } = this.now;
    // the opening camera expects the front, so a turned case swings back with it
    this.item.rotation.y = FRONT + this.yaw * (this.opening ? 1 - progress : 1);
    this.camera.position.set(0, up * INCH, back * INCH);
    this.camera.rotation.x = -T.MathUtils.degToRad(pitch);
    if (this.root) {
      const { x, y, z } = this.root.position;
      (this.shadow.material.uniforms.strength as T.IUniform<number>).value =
        1 / (1 + Math.max(0, y) * 6);
      this.shadow.position.x = x;
      this.shadow.position.z = z;
    }
    // The agent still is level, so its horizon is moved to where this camera's would be.
    const zoom = T.MathUtils.clamp(horizon(pitch) / this.plateHorizon, 1, 2.2);
    drawInspection(renderer, this.plate, this.camera, this.scene, zoom, -1);
    return true;
  }
}
