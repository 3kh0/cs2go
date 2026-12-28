import * as T from "three";
import { assetUrl } from "./asset-url";

/** ui_inspect_bkgnd_map's values, in CS2's order and with its names. */
export const inspectScenes = {
  ancient: "Ancient (Day)",
  ancient_night: "Ancient (Night)",
  anubis: "Anubis",
  baggage: "Baggage",
  cache: "Cache",
  dust2: "Dust II",
  inferno: "Inferno",
  italy: "Italy",
  mirage: "Mirage",
  nuke: "Nuke",
  office: "Office",
  overpass: "Overpass",
  train: "Train",
  vertigo: "Vertigo",
  warehouse: "Warehouse",
} as const;
export type InspectScene = keyof typeof inspectScenes;
export type InspectionProfile = "weapon" | "melee" | "music" | "agent" | "gloves" | "case";

const storageKey = "cs2go-inspect-scenery";
const isScene = (value: string): value is InspectScene => Object.hasOwn(inspectScenes, value);
let choice: InspectScene | "mainmenu" = "mainmenu";
try {
  const saved = localStorage.getItem(storageKey) ?? "";
  if (isScene(saved)) choice = saved;
} catch {
  /* keep following the main menu */
}

function mainMenuScene(): InspectScene {
  const map = (document.getElementById("home-background") as HTMLSelectElement | null)?.value ?? "";
  return isScene(map) ? map : "dust2";
}
export const inspectSceneChoice = () => choice;
export const inspectScene = () => (choice === "mainmenu" ? mainMenuScene() : choice);
export const inspectSceneOptions = () => [
  { id: "mainmenu" as const, name: `Main Menu - ${inspectScenes[mainMenuScene()]}` },
  ...Object.entries(inspectScenes).map(([id, name]) => ({ id: id as InspectScene, name })),
];
export function setInspectScene(next: InspectScene | "mainmenu") {
  choice = next;
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    /* the choice lasts for this session */
  }
}

/** A still: an item type's camera, or `weapon-<n>` for the weapon classes and `-look` for first person. */
export type InspectShot =
  | Exclude<InspectionProfile, "weapon" | "case">
  | `weapon-${string}`
  | "melee-look"
  | "character";
/** Width over height of the baked stills, whose height is the CS2 camera's own view. */
const PLATE_ASPECT = 2.4;
const plates = new Map<string, Promise<T.Texture>>();
const loadPlate = (key: string) => {
  let plate = plates.get(key);
  if (!plate) {
    plate = new T.TextureLoader()
      .loadAsync(assetUrl(`/ui/inspect/scenery/${key}.webp`))
      .then((texture) => {
        texture.colorSpace = T.SRGBColorSpace;
        texture.generateMipmaps = false;
        texture.minFilter = T.LinearFilter;
        return texture;
      });
    plate.catch(() => plates.delete(key));
    plates.set(key, plate);
  }
  return plate;
};

/** The still of a CS2 inspect scene behind an inspected item. */
export class InspectPlate {
  private material = new T.ShaderMaterial({
    uniforms: {
      image: { value: null as T.Texture | null },
      span: { value: new T.Vector2(1, 1) },
      offset: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `uniform sampler2D image; uniform vec2 span; uniform float offset; varying vec2 vUv;
      void main(){
        gl_FragColor = vec4(texture2D(image, (vUv - .5) * span + vec2(.5, .5 + offset)).rgb, 1.);
        #include <colorspace_fragment>
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.material);
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private key = "";

  /** Resolves once this item type's still is on screen; the last one stays until then. */
  async load(shot: InspectShot, scene = inspectScene()) {
    const key = `${scene}-${shot}`;
    this.key = key;
    const texture = await loadPlate(key);
    if (this.key === key) this.material.uniforms.image.value = texture;
  }
  /** `zoom` and `rise` follow a camera that moves toward its subject. */
  render(renderer: T.WebGLRenderer, aspect: number, zoom = 1, rise = 0) {
    const height = Math.min(1, PLATE_ASPECT / aspect) / zoom;
    this.material.uniforms.span.value.set((height * aspect) / PLATE_ASPECT, height);
    this.material.uniforms.offset.value = T.MathUtils.clamp(
      rise,
      (height - 1) / 2,
      (1 - height) / 2,
    );
    renderer.clear();
    if (this.material.uniforms.image.value) renderer.render(this.quad, this.camera);
  }
}

/** Draws in the lower left corner, `width` by `height` canvas pixels, over its own backdrop. */
export type Inset = { width: number; height: number; backdrop: (aspect: number) => void };
let inset: Inset | undefined;
const fullViewport = new T.Vector4();
export function drawInset(renderer: T.WebGLRenderer, next: Inset, draw: () => void) {
  const { autoClear } = renderer;
  const ratio = renderer.getPixelRatio();
  renderer.getViewport(fullViewport);
  inset = next;
  try {
    renderer.autoClear = false;
    renderer.setViewport(0, 0, next.width / ratio, next.height / ratio);
    draw();
  } finally {
    inset = undefined;
    renderer.autoClear = autoClear;
    renderer.setViewport(fullViewport);
  }
}

/** Runs a draw over a plate with the inspect scenes' tone curve, leaving the renderer as it was. */
export function drawInspection(
  renderer: T.WebGLRenderer,
  plate: Pick<InspectPlate, "render">,
  camera: T.PerspectiveCamera,
  scene?: T.Scene,
  zoom = 1,
  rise = 0,
) {
  // the canvas can be stretched, so its shape on the page decides the lens
  const { clientWidth, clientHeight } = renderer.domElement;
  const aspect = inset ? inset.width / inset.height : clientWidth / Math.max(1, clientHeight);
  if (Math.abs(camera.aspect - aspect) > 0.0001) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }
  const { autoClear, toneMapping } = renderer;
  const scissorTest = renderer.getScissorTest();
  try {
    renderer.setScissorTest(false);
    renderer.autoClear = false;
    if (inset) inset.backdrop(aspect);
    else plate.render(renderer, aspect, zoom, rise);
    if (!scene) return;
    renderer.toneMapping = T.CustomToneMapping;
    renderer.clearDepth();
    renderer.render(scene, camera);
  } finally {
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.setScissorTest(scissorTest);
  }
}
