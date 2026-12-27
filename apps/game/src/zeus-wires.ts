import * as T from "three";
import { assetUrl } from "./asset-url";
import { SOURCE_UNIT } from "./physics";

// weapon_tracers_taser: two arcing wires (wire1a, wire1b and their wire2 child) from the muzzle to the
// endpoint. The other half of the effect, weapon_taser_glow_impact, runs on the particle runtime.
const POINTS = 15;
const STEPS = 4;
const RINGS = (POINTS - 1) * STEPS + 1;
const DELAY = 0.05;
const LIFE = 0.4;
const FADE = 0.1;
const TILE = 20 * SOURCE_UNIT;
const gravities = [-350 * SOURCE_UNIT, -500 * SOURCE_UNIT];
// the radius over the particle number, Source units
const radii = new T.CubicInterpolant(
  new Float32Array([0, 3.04, 7.06, 11.28, 15]),
  new Float32Array([0, 0.501, 2, 0.549, 0]),
  1,
  new Float32Array(1),
);

type Wire = { mesh: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>; points: T.Vector3[] };
type Bolt = { age: number; from: T.Vector3; to: T.Vector3; wires: Wire[] };

const map = new T.Texture();
map.wrapS = map.wrapT = T.RepeatWrapping;
map.colorSpace = T.SRGBColorSpace;
export async function loadZeusWires() {
  const loaded = await new T.TextureLoader().loadAsync(assetUrl("/effects/taser-wire.webp"));
  map.image = loaded.image;
  map.needsUpdate = true;
}

const side = new T.Vector3();
const eye = new T.Vector3();
const point = new T.Vector3();

export class ZeusWires {
  readonly group = new T.Group();
  private bolts: Bolt[] = [];

  constructor() {
    // a second bolt covers another Zeus going off within half a second
    for (let i = 0; i < 2; i++) {
      const wires = gravities.map(() => {
        const geometry = new T.BufferGeometry();
        for (const [name, size] of [
          ["position", 3],
          ["uv", 2],
        ] as const)
          geometry.setAttribute(
            name,
            new T.BufferAttribute(new Float32Array(RINGS * 2 * size), size).setUsage(
              T.DynamicDrawUsage,
            ),
          );
        geometry.setIndex(
          Array.from({ length: RINGS - 1 }, (_, k) => k * 2).flatMap((k) => [
            k,
            k + 1,
            k + 2,
            k + 2,
            k + 1,
            k + 3,
          ]),
        );
        const mesh = new T.Mesh(
          geometry,
          new T.MeshBasicMaterial({
            map,
            transparent: true,
            blending: T.AdditiveBlending,
            depthWrite: false,
            side: T.DoubleSide,
            toneMapped: false,
          }),
        );
        mesh.frustumCulled = false;
        this.group.add(mesh);
        return { mesh, points: Array.from({ length: POINTS }, () => new T.Vector3()) };
      });
      this.bolts.push({ age: Infinity, from: new T.Vector3(), to: new T.Vector3(), wires });
    }
    this.group.visible = false;
  }

  fire(from: T.Vector3, to: T.Vector3) {
    const bolt = this.bolts.reduce((a, b) => (b.age > a.age ? b : a));
    bolt.age = 0;
    bolt.from.copy(from);
    bolt.to.copy(to);
    for (const wire of bolt.wires) {
      side.randomDirection().multiplyScalar(SOURCE_UNIT);
      wire.points.forEach((p, i) => {
        const t = i / (POINTS - 1);
        p.lerpVectors(from, to, t).addScaledVector(side, 4 * t * (1 - t));
      });
      wire.mesh.material.color
        .setRGB(149 / 255, T.MathUtils.lerp(218, 232, Math.random()) / 255, 1, T.SRGBColorSpace)
        .multiplyScalar(4);
    }
    this.group.visible = true;
  }

  update(dt: number, camera: T.Camera) {
    if (!this.group.visible) return;
    let alive = false;
    for (const bolt of this.bolts) {
      bolt.age += dt;
      const age = bolt.age - DELAY;
      const visible = age >= 0 && age < LIFE;
      if (bolt.age < DELAY + LIFE) alive = true;
      bolt.wires.forEach((wire, i) => {
        wire.mesh.visible = visible;
        if (visible) this.draw(wire, bolt, gravities[i], age, camera);
      });
    }
    this.group.visible = alive;
  }

  private draw(wire: Wire, bolt: Bolt, gravity: number, age: number, camera: T.Camera) {
    const { position, uv } = wire.mesh.geometry.attributes as Record<string, T.BufferAttribute>;
    const curve = new T.CatmullRomCurve3(
      wire.points.map((p, i) => {
        // the ends hold to the muzzle and the target
        const slack = Math.min(1, Math.min(i, POINTS - 1 - i) / 3);
        const sag = 0.5 * gravity * (bolt.age * slack) ** 2;
        return point
          .copy(p)
          .setY(p.y + sag)
          .clone();
      }),
    );
    const shrink = T.MathUtils.lerp(1, 0.35, (age / LIFE) ** 0.85);
    const length = bolt.from.distanceTo(bolt.to);
    camera.getWorldPosition(eye);
    for (let k = 0; k < RINGS; k++) {
      const t = k / (RINGS - 1);
      curve.getPoint(t, point);
      curve
        .getTangent(t, side)
        .cross(eye.clone().sub(point))
        .normalize()
        .multiplyScalar(0.5 * shrink * radii.evaluate(t * POINTS)[0] * SOURCE_UNIT);
      position.setXYZ(k * 2, point.x + side.x, point.y + side.y, point.z + side.z);
      position.setXYZ(k * 2 + 1, point.x - side.x, point.y - side.y, point.z - side.z);
      const v = (t * length) / TILE - age * 100;
      uv.setXY(k * 2, 0, v);
      uv.setXY(k * 2 + 1, 1, v);
    }
    position.needsUpdate = uv.needsUpdate = true;
    wire.mesh.material.opacity = Math.min(1, (LIFE - age) / FADE);
  }
}
