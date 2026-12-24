import * as T from "three";
import { assetFetch } from "./asset-url";
import type { FootGround } from "./foot-ik";
import { movement } from "./physics";
import {
  animateSoldier,
  createSoldier,
  disposeSoldier,
  setSoldierWeapon,
  type AgentTeam,
  type Soldier,
} from "./soldier";
import { defaultGloveChoice } from "./gloves";
import { registerSourceDepth } from "./source-depth";

// The player's own agent stays in the world, at the player's origin, so
// looking down shows the legs and the body keeps its shadow, as in CS2. CS2
// 1.42.0.1 does not hide bones for this. Its `csgo_character` and
// `csgo_legs_prepass` vertex shaders distort the local body in clip space, and
// the prepass pixel shader writes a dithered depth mask that the colour passes
// draw against. This module ports both stages into the body's own materials.
// The constants are the shipped ones, in Source units (inches) with Z up; see
// the README beside this file for where each comes from.
const unit = movement.standingEye / 64;
// fov_cs_near_z (6.5) plus r_csgo_firstpersonlegs_nearz_offset (0.1), which
// client.dll adds to the view's near plane before the legs layers.
const legsNearZ = 6.6;
// r_csgo_gpu_opt_firstpersonlegs_visible_angle: the legs layers are skipped
// unless the view pitches at least this far below the horizon.
const visibleAngle = T.MathUtils.degToRad(40);
// The jump clip lifts the feet into view; this share of that lift is removed.
const AIR_EXTENSION = 0.6;
// Green channel of core/textures/dev/blue_noise_256.vtex, the texture
// scenesystem.dll binds as BlueNoise.
const blueNoisePath = "/effects/first-person-legs/blue-noise-256-g.bin";

/** Eye height to rig crouch fraction; matches the networked crouch value. */
export function firstPersonCrouch(eye: number) {
  return T.MathUtils.clamp(
    (movement.standingEye - eye) / (movement.standingEye - movement.duckEye),
    0,
    1,
  );
}

/**
 * FirstpersonLegsFade as client.dll sets it for the local player: 38 units,
 * rising to 50 as the view's forward Z falls from -0.85 to -0.95.
 */
export function firstPersonLegsFade(forwardDown: number) {
  return 38 + 12 * T.MathUtils.clamp((-0.85 + forwardDown) / 0.1, 0, 1);
}

export type FirstPersonBodyPose = {
  x: number;
  y: number;
  z: number;
  /** Rig yaw: the body faces (sin yaw, 0, cos yaw), opposite the camera's -Z. */
  yaw: number;
  speed: number;
  moveX: number;
  moveZ: number;
  crouch: number;
  airborne: boolean;
  jumping: boolean;
  airHeight: number;
  plant: number;
  weapon: number;
  suppressed: boolean;
  ground?: FootGround;
};

const vertexPars = /* glsl */ `
uniform vec3 firstPersonOrigin;
uniform float firstPersonDown;
uniform float firstPersonVisible;
attribute float firstPersonLeg;
varying vec3 firstPersonObject;
varying vec3 firstPersonWorld;
varying float firstPersonNear;
varying float firstPersonLegWeight;
`;
// csgo_character / csgo_legs_prepass VS, with g_flFirstpersonLegsFade > 0:
//   t = pow(saturate((posOs.z + 1) * 0.0125) * 0.5 * saturate(-viewForward.z)^2, 1.5)
//   clip.xy *= 1 + 5t; clip.y -= 200t; clip.z -= 40t
//   normalWs = normalize(normalWs + (0, 0, 0.5) * sign(t))
// CS2's projection maps the near plane to depth 0 and far to 1 (z = d - near
// for its infinite projection), so the offset pulls raised parts toward the
// near plane. Clip units there are inches in a [0, w] depth range; here they
// are metres in three.js's [-w, w] range, so the depth offset doubles.
const vertexMain = /* glsl */ `
vec4 firstPersonWs = modelMatrix * vec4(transformed, 1.0);
firstPersonWorld = firstPersonWs.xyz;
firstPersonLegWeight = firstPersonLeg;
firstPersonObject = (firstPersonWs.xyz - firstPersonOrigin) / ${unit};
#include <project_vertex>
float firstPersonT = pow(max(
  clamp((firstPersonObject.y + 1.0) * 0.0125, 0.0, 1.0) * 0.5 *
  firstPersonDown * firstPersonDown, 1e-12), 1.5);
gl_Position.xy *= 1.0 + 5.0 * firstPersonT;
gl_Position.y -= 200.0 * ${unit} * firstPersonT;
gl_Position.z -= 80.0 * ${unit} * firstPersonT;
// The legs pass's near plane clips where this falls below zero.
firstPersonNear = gl_Position.w - (40.0 * firstPersonT + ${legsNearZ.toFixed(1)}) * ${unit};
// Below the visible angle CS2 skips the legs layers; only the shadow remains.
if (firstPersonVisible < 0.5) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
`;
const normalMain = /* glsl */ `
#ifndef FLAT_SHADED
if (firstPersonDown > 0.0)
  vNormal = normalize(vNormal + (viewMatrix * vec4(0.0, 0.5, 0.0, 0.0)).xyz);
#endif
`;
const fragmentPars = /* glsl */ `
uniform float firstPersonFade;
uniform float firstPersonHeight;
uniform float firstPersonApex;
uniform sampler2D firstPersonNoise;
varying vec3 firstPersonObject;
varying vec3 firstPersonWorld;
varying float firstPersonNear;
varying float firstPersonLegWeight;
`;
// csgo_legs_prepass PS: discard unless
//   smoothstep(fade - 35, fade, |eye - posWs|) *
//   step(0.8, dot(normalize(posOs - (0, 0, 55)), (0, 0, -1))) * 6 - 1.5
//   + BlueNoise.Load(int2(SV_Position.xy) & 255).y >= 0
// The leg weight is an addition: a raised knee leaves that cone, which would
// slice the leg open, so vertices skinned to the legs skip the cone test. Arms
// are negative and never draw. The cone's top also lowers with the crouch, which
// otherwise brings the sleeves and collar into it.
// The colour passes then draw only where the prepass wrote depth. SV_Position
// counts rows from the top; gl_FragCoord counts them from the bottom.
const fragmentMain = /* glsl */ `
float firstPersonDither = texelFetch(firstPersonNoise,
  ivec2(int(gl_FragCoord.x), int(firstPersonHeight - gl_FragCoord.y)) & 255, 0).r;
float firstPersonMask =
  smoothstep(firstPersonFade - 35.0, firstPersonFade,
    length(cameraPosition - firstPersonWorld) / ${unit}) *
  step(-0.5, firstPersonLegWeight) * max(step(0.5, firstPersonLegWeight),
    step(0.8, dot(normalize(firstPersonObject - vec3(0.0, firstPersonApex, 0.0)), vec3(0.0, -1.0, 0.0))));
if (firstPersonNear < 0.0 || firstPersonMask * 6.0 - 1.5 + firstPersonDither < 0.0) discard;
`;
// csgo_weapon has no FirstpersonLegsPrepass mode, so the carried weapon never
// joins the legs layers; it only reaches the shadow pass.
const shadowOnlyVertex = /* glsl */ `
#include <project_vertex>
gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
`;

// The texture starts mid-grey and fills in once its 64 KiB arrive.
const blueNoise = new T.DataTexture(
  new Uint8Array(256 * 256).fill(128),
  256,
  256,
  T.RedFormat,
  T.UnsignedByteType,
);
blueNoise.unpackAlignment = 1;
blueNoise.magFilter = blueNoise.minFilter = T.NearestFilter;
blueNoise.needsUpdate = true;
let blueNoiseRequested = false;
function loadBlueNoise() {
  if (blueNoiseRequested) return;
  blueNoiseRequested = true;
  void assetFetch(blueNoisePath)
    .then((response) => {
      if (!response.ok) throw new Error(`${blueNoisePath}: ${response.status}`);
      return response.arrayBuffer();
    })
    .then((buffer) => {
      (blueNoise.image.data as Uint8Array).set(new Uint8Array(buffer, 0, 256 * 256));
      blueNoise.needsUpdate = true;
    })
    .catch((error: unknown) => {
      blueNoiseRequested = false;
      console.warn("First-person legs dither unavailable", error);
    });
}

function firstPersonProgram(
  shader: T.WebGLProgramParametersWithUniforms,
  uniforms: Record<string, T.IUniform>,
  shadowOnly: boolean,
  normals: boolean,
) {
  if (shadowOnly) {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      shadowOnlyVertex,
    );
    return;
  }
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${vertexPars}`)
    .replace("#include <project_vertex>", normals ? vertexMain + normalMain : vertexMain);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${fragmentPars}`)
    .replace(
      "#include <clipping_planes_fragment>",
      `#include <clipping_planes_fragment>\n${fragmentMain}`,
    );
}

const ARM_BONE = /^(clavicle_|arm_|hand_|finger_|wrist_)/;
// How much of each vertex follows the legs, or, below zero, the arms.
function markLegs(mesh: T.Mesh) {
  const geometry = mesh.geometry;
  if (geometry.getAttribute("firstPersonLeg")) return;
  const count = geometry.getAttribute("position").count;
  const weights = new Int8Array(count);
  const joints = geometry.getAttribute("skinIndex"),
    influence = geometry.getAttribute("skinWeight");
  if (mesh instanceof T.SkinnedMesh && joints && influence) {
    const signs = mesh.skeleton.bones.map((bone) =>
      /^(leg_|ankle_|ball_)/.test(bone.name) ? 1 : ARM_BONE.test(bone.name) ? -1 : 0,
    );
    for (let i = 0; i < count; i++) {
      let weight = 0;
      for (let j = 0; j < 4; j++)
        weight += (signs[joints.getComponent(i, j)] ?? 0) * influence.getComponent(i, j);
      weights[i] = Math.round(T.MathUtils.clamp(weight, -1, 1) * 127);
    }
  }
  geometry.setAttribute("firstPersonLeg", new T.BufferAttribute(weights, 1, true));
}

const forward = new T.Vector3();
const bufferSize = new T.Vector2();

export class FirstPersonBody {
  readonly soldier: Soldier;
  private readonly uniforms = {
    firstPersonOrigin: { value: new T.Vector3() },
    firstPersonDown: { value: 0 },
    firstPersonVisible: { value: 0 },
    firstPersonFade: { value: 38 },
    firstPersonHeight: { value: 1 },
    firstPersonApex: { value: 55 },
    firstPersonNoise: { value: blueNoise },
  };
  private readonly meshes: T.Mesh[] = [];
  private readonly patched = new WeakSet<T.Material>();
  // Materials cloned here because they were shared with other rigs.
  private readonly owned = new Map<T.Material, T.Material>();

  constructor(team: AgentTeam) {
    loadBlueNoise();
    const soldier = createSoldier(-1, team, undefined, true, defaultGloveChoice());
    this.soldier = soldier;
    soldier.model.traverse((object) => {
      if (!(object instanceof T.Mesh)) return;
      // The player's body must never take their own shots.
      object.raycast = () => {};
      markLegs(object);
      this.meshes.push(object);
    });
    if (soldier.feet) soldier.feet.airExtension = AIR_EXTENSION;
    soldier.group.visible = false;
  }

  // Actor lighting already gives each rig its own standard materials; clone
  // any other material before patching so bots sharing it stay whole. Runs
  // every update because weapon, glove and appearance changes swap materials.
  private patchMaterials(mesh: T.Mesh, shadowOnly: boolean) {
    const patch = (material: T.Material) => {
      if (this.patched.has(material)) return material;
      let own = material;
      if (!(material instanceof T.MeshStandardMaterial)) {
        own = this.owned.get(material) ?? material.clone();
        this.owned.set(material, own);
      }
      this.patchProgram(own, shadowOnly);
      return own;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(patch) : patch(mesh.material);
  }

  // The patch changes the colour programs and, through the source depth hook,
  // the smoke depth pass, so hidden parts of the body never occlude smoke.
  // Shadow maps draw with three.js's own depth material, so the shadow keeps
  // the whole agent and its weapon.
  private patchProgram(material: T.Material, shadowOnly: boolean) {
    this.patched.add(material);
    const uniforms = this.uniforms;
    // oxlint-disable-next-line typescript/unbound-method -- Called with the owning material via .call below.
    const compile = material.onBeforeCompile,
      // oxlint-disable-next-line typescript/unbound-method -- Called with the owning material via .call below.
      key = material.customProgramCacheKey;
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(material, shader, renderer);
      firstPersonProgram(shader, uniforms, shadowOnly, true);
    };
    const tag = shadowOnly ? "first-person-shadow" : "first-person-legs";
    material.customProgramCacheKey = function () {
      return `${key.call(material)}|${tag}`;
    };
    material.needsUpdate = true;
    registerSourceDepth(material, {
      cacheKey: tag,
      apply: (shader) => firstPersonProgram(shader, uniforms, shadowOnly, false),
    });
  }

  update(pose: FirstPersonBodyPose, camera: T.Camera, renderer: T.WebGLRenderer, dt: number) {
    const soldier = this.soldier;
    // The held weapon picks the native knife, pistol or rifle locomotion.
    setSoldierWeapon(soldier, pose.weapon, pose.suppressed);
    soldier.group.position.set(pose.x, pose.y, pose.z);
    soldier.group.rotation.y = pose.yaw;
    soldier.moveX = pose.moveX;
    soldier.moveZ = pose.moveZ;
    soldier.crouch = pose.crouch;
    soldier.airborne = pose.airborne;
    soldier.jumping = pose.jumping;
    soldier.airHeight = pose.airHeight;
    soldier.plant = pose.plant;
    if (soldier.feet) soldier.feet.ground = pose.ground;
    animateSoldier(soldier, pose.speed, dt, true);
    soldier.weapon.visible = true;
    soldier.carriedBomb.visible = false;
    for (const mesh of this.meshes) this.patchMaterials(mesh, false);
    soldier.weapon.traverse((object) => {
      if (object instanceof T.Mesh) {
        object.raycast = () => {};
        this.patchMaterials(object, true);
      }
    });
    camera.getWorldDirection(forward);
    const down = T.MathUtils.clamp(-forward.y, 0, 1);
    const uniforms = this.uniforms;
    uniforms.firstPersonOrigin.value.set(pose.x, pose.y, pose.z);
    uniforms.firstPersonDown.value = down;
    uniforms.firstPersonVisible.value = Math.asin(down) >= visibleAngle ? 1 : 0;
    uniforms.firstPersonFade.value = firstPersonLegsFade(down);
    uniforms.firstPersonApex.value =
      55 - ((movement.standingEye - movement.duckEye) / unit) * pose.crouch;
    uniforms.firstPersonHeight.value = renderer.getDrawingBufferSize(bufferSize).y;
  }

  dispose() {
    disposeSoldier(this.soldier);
    this.owned.forEach((material) => material.dispose());
    this.owned.clear();
  }
}
