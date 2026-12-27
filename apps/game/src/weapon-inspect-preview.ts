import * as T from "three";
import type { AgentDefinition } from "./agent-roster";
import { CosmeticPreview } from "./cosmetic-preview";
import { unregisterGloveModel } from "./gloves";
import { InspectPlate, drawInspection } from "./inspect-scenery";
import {
  InspectionLighting,
  drawInspectionLoading,
  prepareInspectionLighting,
} from "./inspection-lighting";
import { createInspectsWorldKnife, sourceKnifeInspectDuration } from "./inspects-knife";
import { knifeInspectDuration } from "./knife-motion";
import { yieldLoadingWork } from "./loading";
import { isKnife } from "./physics";
import { bindWeaponInstance, unregisterSkinModel, type SkinChoice } from "./skins";
import type { AgentTeam } from "./soldier";
import {
  applyViewmodelCamera,
  viewmodelRanges,
  viewmodelVerticalFov,
  type ViewmodelSettings,
} from "./viewmodel-settings";
import { createNativeWorldGun, nativeInspectDuration } from "./weapon-motion";
import { animateGun, createGun, createWorldBayonet, disposeWorldGun } from "./weapons";
import nativeCameras from "./data/weapon-inspect-cameras.json";

const INCH = 0.0254;
const MAX_ZOOM = 4;
export type WeaponInspectView = "weapon" | "first-person" | "character";

const lookDuration = (weapon: number) =>
  weapon === 4
    ? knifeInspectDuration(false)
    : isKnife(weapon)
      ? sourceKnifeInspectDuration(weapon, 0)
      : nativeInspectDuration(weapon);

// the Dual Berettas' crossed display pose, solved from CS2 stills: weapon bones, Source inches
const crossedBerettas = {
  weapon_r: { p: [2.388, 0.826, 0.136], q: [0.5732, -0.0389, 0.8183, -0.0151], s: 1 },
  // carries the holstered pair, which CS2 leaves out here
  eholster: { p: [0, 0, 0], q: [0, 0, 0, 1], s: 1e-6 },
  weapon_l: { p: [-2.558, -0.649, 0.481], q: [0.0263, -0.5446, -0.019, 0.838], s: 1 },
};
const sideOn = new T.Matrix4().makeRotationY(Math.PI / 2);
const plateShot = (weapon: number) =>
  isKnife(weapon) ? ("melee" as const) : (`weapon-${nativeCameras.weaponCameras[weapon]}` as const);
const spread = (fov: number) => Math.tan(T.MathUtils.degToRad(fov / 2));

/** Turns an exported item to CS2's inspect pose, where CS2 places it. */
function placeItem(model: T.Group, weapon: number) {
  const turn = sideOn.clone();
  if (weapon === 4) {
    // this export is shorter than CS2's bayonet
    model.scale.setScalar(1.19);
    turn.premultiply(new T.Matrix4().makeRotationZ(-Math.PI / 2));
  }
  // the nomad's export faces the other way
  if (weapon === 51) turn.premultiply(new T.Matrix4().makeRotationY(Math.PI));
  if (weapon === 55) turn.premultiply(new T.Matrix4().makeRotationZ(T.MathUtils.degToRad(9)));
  model.traverse((object) => {
    if (object instanceof T.SkinnedMesh) object.skeleton.pose();
  });
  model.quaternion.setFromRotationMatrix(turn);
  model.updateMatrixWorld(true);
  model.position.sub(new T.Box3().setFromObject(model, true).getCenter(new T.Vector3()));
  if (weapon === 18) model.position.y += 1.16 * INCH;
  const shift = (nativeCameras.placement.units as Record<number, number[]>)[weapon];
  if (shift) model.position.add(new T.Vector3().fromArray(shift).multiplyScalar(INCH));
}

/** A lazy inventory inspection, drawn by the game's existing renderer and clock. */
export class WeaponInspectPreview {
  private scene = new T.Scene();
  private lighting = new InspectionLighting(this.scene);
  private plate = new InspectPlate();
  private lookPlate = new InspectPlate();
  private camera = new T.PerspectiveCamera(35, 1, 0.01, 20);
  private handCamera = new T.PerspectiveCamera(35, 1, 0.01, 20);
  private pivot = new T.Group();
  private model?: T.Group;
  private gun?: { group: T.Group; weapon: number; team: AgentTeam };
  private character: CosmeticPreview;
  private view: WeaponInspectView = "weapon";
  private weapon = -1;
  private choice: SkinChoice = { id: "", wear: 0, seed: 0 };
  private lookElapsed = Infinity;
  private clock = 0;
  private distance = 1;
  private introDistanceRatio = 1;
  private introElapsed = nativeCameras.intro.holdSeconds + nativeCameras.intro.transitionSeconds;
  private zoom = 1;
  private generation = 0;
  private open = false;
  private idle = true;
  private idleElapsed = 0;
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private dragging?: { id: number; x: number; y: number };
  private stage: HTMLElement;
  private settings: ViewmodelSettings;

  constructor(stage: HTMLElement, settings: ViewmodelSettings) {
    this.stage = stage;
    this.settings = settings;
    // the tilt follows the item's turn, which matched recordings of all 56 weapons
    this.pivot.rotation.order = "YXZ";
    this.character = new CosmeticPreview(stage);
    this.scene.add(this.pivot);
    stage.addEventListener("pointerdown", this.pointerDown);
    stage.addEventListener("pointermove", this.pointerMove);
    stage.addEventListener("pointerup", this.pointerUp);
    stage.addEventListener("pointercancel", this.pointerUp);
    stage.addEventListener("lostpointercapture", this.pointerUp);
    stage.addEventListener("keydown", this.keyDown);
    stage.addEventListener("dblclick", this.reset);
    stage.addEventListener("wheel", this.wheel, { passive: false });
    this.reset();
  }

  private syncRotation() {
    this.stage.dataset.yaw = String(this.pivot.rotation.y);
    this.stage.dataset.pitch = String(this.pivot.rotation.x);
  }
  private setZoom(zoom: number) {
    this.zoom = T.MathUtils.clamp(zoom, 0.75, MAX_ZOOM);
    this.camera.zoom = this.zoom;
    this.camera.updateProjectionMatrix();
    this.stage.dataset.zoom = String(this.zoom);
  }
  private reset = () => {
    this.idle = true;
    this.idleElapsed = 0;
    this.stage.dataset.idle = String(!this.reducedMotion.matches);
    this.pivot.rotation.set(0, 0, 0);
    this.setZoom(1);
    this.syncRotation();
  };
  private freezeIdle() {
    // inspect.js turns auto_recenter off: taking control keeps the current pose
    this.idle = false;
    this.stage.dataset.idle = "false";
  }
  private updateIdle(dt: number) {
    this.stage.dataset.idle = String(this.idle && !this.reducedMotion.matches);
    if (!this.idle || this.reducedMotion.matches || !(dt > 0)) return;
    this.idleElapsed += Math.min(dt, 0.1);
    // inspect.js: auto_rotate_x 35 over 15 s, auto_rotate_y 10 over 25 s. The sine
    // and its zero phase match recordings of the panel.
    this.pivot.rotation.set(
      T.MathUtils.degToRad(10) * Math.sin((this.idleElapsed * Math.PI * 2) / 25),
      T.MathUtils.degToRad(35) * Math.sin((this.idleElapsed * Math.PI * 2) / 15),
      0,
    );
    this.syncRotation();
  }
  private updateIntro(dt: number) {
    const { holdSeconds, transitionSeconds } = nativeCameras.intro;
    const end = holdSeconds + transitionSeconds;
    this.introElapsed = this.reducedMotion.matches
      ? end
      : Math.min(end, this.introElapsed + Math.max(0, Math.min(dt, 0.1)));
    const progress = T.MathUtils.clamp((this.introElapsed - holdSeconds) / transitionSeconds, 0, 1);
    this.stage.dataset.intro =
      this.introElapsed >= end
        ? "settled"
        : this.introElapsed < holdSeconds
          ? "hold"
          : "transition";
    return T.MathUtils.lerp(this.introDistanceRatio, 1, progress);
  }
  private wheel = (event: WheelEvent) => {
    if (!this.open || this.view !== "weapon") return;
    event.preventDefault();
    this.freezeIdle();
    this.setZoom(this.zoom * Math.exp(-event.deltaY * 0.001));
  };
  private pointerDown = (event: PointerEvent) => {
    if (!this.open || this.view === "first-person" || event.button !== 0) return;
    event.preventDefault();
    this.freezeIdle();
    this.stage.focus({ preventScroll: true });
    this.stage.setPointerCapture(event.pointerId);
    this.dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.stage.dataset.dragging = "true";
  };
  private pointerMove = (event: PointerEvent) => {
    const drag = this.dragging;
    if (!drag || drag.id !== event.pointerId) return;
    const scale = (Math.PI * 2) / Math.max(1, this.stage.clientWidth);
    if (this.view === "character") this.character.turn((event.clientX - drag.x) * scale);
    else {
      this.pivot.rotation.y += (event.clientX - drag.x) * scale;
      this.pivot.rotation.x = T.MathUtils.clamp(
        this.pivot.rotation.x + (event.clientY - drag.y) * scale,
        -Math.PI / 2,
        Math.PI / 2,
      );
      this.syncRotation();
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
  };
  private pointerUp = (event: PointerEvent) => {
    if (this.dragging?.id !== event.pointerId) return;
    this.dragging = undefined;
    delete this.stage.dataset.dragging;
    if (this.stage.hasPointerCapture(event.pointerId))
      this.stage.releasePointerCapture(event.pointerId);
  };
  private keyDown = (event: KeyboardEvent) => {
    if (!this.open || this.view !== "weapon") return;
    const { rotation } = this.pivot;
    if (event.key === "Home") this.reset();
    else if (event.key === "ArrowLeft") rotation.y -= 0.12;
    else if (event.key === "ArrowRight") rotation.y += 0.12;
    else if (event.key === "ArrowUp") rotation.x = Math.max(-Math.PI / 2, rotation.x - 0.12);
    else if (event.key === "ArrowDown") rotation.x = Math.min(Math.PI / 2, rotation.x + 0.12);
    else return;
    if (event.key !== "Home") this.freezeIdle();
    event.preventDefault();
    this.syncRotation();
  };

  private get profile() {
    return isKnife(this.weapon) ? ("melee" as const) : ("weapon" as const);
  }
  private light() {
    this.lighting.setProfile(this.profile);
    this.camera.fov = this.lighting.view.fov;
    this.camera.position.copy(this.lighting.view.position);
    if (this.view === "first-person") this.lighting.attachToCamera();
    this.camera.updateProjectionMatrix();
  }
  private instance(weapon: number, choice: SkinChoice) {
    return {
      serial: -this.generation,
      creator: "inventory-inspection",
      weapon,
      skin: Object.freeze({ ...choice }),
    };
  }
  private setModel(weapon: number, choice: SkinChoice) {
    if (!this.model || this.weapon !== weapon) {
      if (this.model) disposeWorldGun(this.model);
      this.pivot.clear();
      const model = isKnife(weapon)
        ? weapon === 4
          ? createWorldBayonet()
          : createInspectsWorldKnife(weapon)
        : createNativeWorldGun(weapon, true, weapon === 18 ? crossedBerettas : undefined, true);
      model.userData.ownedWorldGun = true;
      this.model = model;
      this.weapon = weapon;
      placeItem(model, weapon);
      this.pivot.add(model);
      const cameraName = nativeCameras.weaponCameras[weapon];
      const camera = nativeCameras.cameras[cameraName as keyof typeof nativeCameras.cameras];
      this.distance = camera.distanceSourceUnits * INCH;
      this.introDistanceRatio = camera.introDistanceSourceUnits / camera.distanceSourceUnits;
      this.stage.dataset.nativeCamera = cameraName;
    }
    this.choice = choice;
    this.light();
    bindWeaponInstance(this.model, this.instance(weapon, choice));
    if (this.gun) bindWeaponInstance(this.gun.group, this.instance(weapon, choice));
  }
  /** Warm only the selected item while its inventory remains visible. */
  async prepare(renderer: T.WebGLRenderer, weapon: number, choice: SkinChoice) {
    const generation = ++this.generation;
    await Promise.all([
      prepareInspectionLighting(renderer),
      this.plate.load(plateShot(weapon)),
      this.lookPlate.load(isKnife(weapon) ? "melee-look" : "weapon-look"),
    ]);
    if (generation !== this.generation) return;
    this.view = "weapon";
    this.setModel(weapon, choice);
    this.lighting.update(this.model!);
    await yieldLoadingWork();
    if (generation !== this.generation) return;
    const programs = new Set(renderer.info.programs ?? []);
    const toneMapping = renderer.toneMapping;
    let compiled: Promise<unknown>;
    try {
      renderer.toneMapping = T.CustomToneMapping;
      compiled = renderer.compileAsync(this.scene, this.camera);
    } finally {
      renderer.toneMapping = toneMapping;
    }
    await compiled;
    if (generation !== this.generation) return;
    for (const program of renderer.info.programs ?? [])
      if (!programs.has(program)) program.getUniforms();
    const textures = new Set<T.Texture>();
    this.model!.traverse((object) => {
      if (!(object instanceof T.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        for (const value of Object.values(material))
          if (value instanceof T.Texture) textures.add(value);
    });
    for (const texture of textures) {
      if (generation !== this.generation) return;
      renderer.initTexture(texture);
      await yieldLoadingWork();
    }
  }
  /** `intro` moves the camera in from further away, which CS2 skips for a case's contents. */
  async show(renderer: T.WebGLRenderer, weapon: number, choice: SkinChoice, intro = true) {
    const generation = ++this.generation;
    const wasOpen = this.open;
    const fresh = !wasOpen || this.weapon !== weapon;
    this.open = true;
    if (!wasOpen) this.reset();
    await Promise.all([
      prepareInspectionLighting(renderer),
      this.plate.load(plateShot(weapon)),
      this.lookPlate.load(isKnife(weapon) ? "melee-look" : "weapon-look"),
    ]);
    if (generation !== this.generation) return;
    this.setModel(weapon, choice);
    if (fresh || !intro) {
      if (wasOpen && !intro) this.reset();
      this.introElapsed = intro ? 0 : Infinity;
      this.stage.dataset.intro = !intro || this.reducedMotion.matches ? "settled" : "hold";
    }
    this.stage.dataset.weapon = String(weapon);
    this.stage.dataset.skin = choice.id;
    this.stage.dataset.wear = String(choice.wear);
    this.stage.dataset.seed = String(choice.seed);
  }
  /** Loads the chosen scenery's light and still for whichever view is up. */
  async changeScenery(renderer: T.WebGLRenderer) {
    await Promise.all([
      prepareInspectionLighting(renderer),
      this.plate.load(plateShot(this.weapon)),
      this.lookPlate.load(isKnife(this.weapon) ? "melee-look" : "weapon-look"),
    ]);
    if (this.view === "character") await this.character.changeScenery(renderer);
    this.light();
  }
  showWeapon() {
    this.view = "weapon";
    this.stage.dataset.view = this.view;
    this.character.hide();
    this.disposeGun();
    this.light();
  }
  /** CS2 plays the look-at animation once, then holds the weapon. */
  showFirstPerson(team: AgentTeam) {
    this.character.hide();
    this.view = "first-person";
    this.stage.dataset.view = this.view;
    this.light();
    this.lookElapsed = 0;
    if (this.gun?.weapon === this.weapon && this.gun.team === team) return;
    this.disposeGun();
    const group = createGun(this.weapon, team);
    this.gun = { group, weapon: this.weapon, team };
    bindWeaponInstance(group, this.instance(this.weapon, this.choice));
    this.scene.add(group);
  }
  async showCharacter(renderer: T.WebGLRenderer, team: AgentTeam, agent: AgentDefinition) {
    const weapon = this.weapon;
    await this.character.show(renderer, team, agent, undefined, {
      weapon,
      instance: this.instance(weapon, this.choice),
    });
    if (!this.open || this.weapon !== weapon) return this.character.hide();
    this.view = "character";
    this.stage.dataset.view = this.view;
    this.disposeGun();
  }
  private disposeGun() {
    if (!this.gun) return;
    const { group } = this.gun;
    this.gun = undefined;
    group.removeFromParent();
    unregisterGloveModel(group);
    group.traverse((object) => {
      if (object instanceof T.Group) unregisterSkinModel(object);
      if (!(object instanceof T.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        material.dispose();
    });
  }
  hide() {
    ++this.generation;
    this.open = false;
    this.view = "weapon";
    this.character.hide();
    this.disposeGun();
    delete this.stage.dataset.intro;
    delete this.stage.dataset.view;
    if (this.dragging && this.stage.hasPointerCapture(this.dragging.id))
      this.stage.releasePointerCapture(this.dragging.id);
    this.dragging = undefined;
    delete this.stage.dataset.dragging;
    if (this.model) disposeWorldGun(this.model);
    this.model = undefined;
    this.pivot.clear();
    delete this.stage.dataset.weapon;
  }

  private poseGun(renderer: T.WebGLRenderer, dt: number) {
    const { group, weapon, team } = this.gun!;
    const step = Math.max(0, Math.min(dt, 0.1));
    this.clock += step;
    this.lookElapsed += step;
    const duration = lookDuration(weapon);
    const looking = this.lookElapsed < duration;
    this.stage.dataset.look = looking ? "playing" : "idle";
    animateGun(group, {
      gloveTeam: team,
      suppressed: true,
      clock: this.clock,
      time: looking ? 0 : this.lookElapsed - duration,
      inspect: looking ? this.lookElapsed / duration : 0,
      inspectActive: looking,
      reload: 0,
      draw: 0,
      bolt: 0,
      recoil: 0,
      bob: 0,
      sway: 0,
    });
    // gloves and sleeves arrive after the gun
    this.lighting.update(group, true);
    const { clientWidth, clientHeight } = renderer.domElement;
    applyViewmodelCamera(this.handCamera, clientWidth, clientHeight, this.settings);
  }

  /** Draws the prepared item once, since some drivers only finish compiling on the first draw. */
  prime(renderer: T.WebGLRenderer) {
    if (!this.model || this.open) return;
    this.camera.position.z = this.distance * this.introDistanceRatio;
    drawInspection(renderer, this.plate, this.camera, this.scene);
  }
  render(renderer: T.WebGLRenderer, dt = 0) {
    if (!this.open || !this.stage.checkVisibility()) return false;
    if (!this.stage.dataset.weapon) {
      drawInspectionLoading(renderer);
      return true;
    }
    if (this.view === "character") return this.character.render(renderer, dt);
    const inHands = this.view === "first-person" && !!this.gun;
    this.pivot.visible = !inHands;
    if (inHands) {
      this.poseGun(renderer, dt);
      // the still shows the widest viewmodel lens
      const zoom = spread(viewmodelVerticalFov(viewmodelRanges.viewmodelFov[1]));
      drawInspection(
        renderer,
        this.lookPlate,
        this.handCamera,
        this.scene,
        zoom / spread(this.handCamera.fov),
      );
      return true;
    }
    this.updateIdle(dt);
    this.camera.position.z = this.distance * this.updateIntro(dt);
    if (this.model) this.lighting.update(this.model);
    drawInspection(renderer, this.plate, this.camera, this.scene);
    return true;
  }
}
