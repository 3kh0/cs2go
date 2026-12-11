import * as T from "three";
import { describe, expect, it } from "vitest";
import data from "../../../packages/assets/public/effects/muzzle/flashes.json";
import { MuzzleFlashLayer, MuzzleFlashLibrary } from "./muzzle-flash";

type Probe = { name: string; age: number; radius: number; distance: number };

// one first-person shot with the muzzle 1 m ahead of the camera, stepped at 60 fps
function shoot(weapon: string, seconds: number) {
  const library = new MuzzleFlashLibrary();
  library.data = data as never;
  const layer = new MuzzleFlashLayer(library, new T.Scene());
  const muzzle = new T.Vector3(0, 0, -1);
  const anchor = new T.Matrix4()
    .makeBasis(new T.Vector3(0, 0, -1), new T.Vector3(-1, 0, 0), new T.Vector3(0, 1, 0))
    .scale(new T.Vector3(0.0254, 0.0254, 0.0254))
    .setPosition(muzzle);
  layer.spawn(weapon, "view", false, (_attachment, out) => (out.copy(anchor), true));
  const names = new Map(Object.entries(data.systems).map(([name, def]) => [def, name]));
  const seen: Probe[] = [];
  const camera = new T.PerspectiveCamera();
  for (let t = 0; t < seconds; t += 1 / 60) {
    layer.update(1 / 60, camera);
    for (const effect of (layer as any).effects)
      for (const system of effect.systems)
        for (const p of system.particles) {
          const scene = p.position.clone().applyMatrix4(effect.space);
          seen.push({
            name: names.get(system.def)!,
            age: system.age - p.f[8],
            radius: p.f[3] * 0.0254,
            distance: scene.distanceTo(muzzle),
          });
        }
  }
  return { seen, active: layer.active };
}

describe("muzzle flashes", () => {
  it("keeps the AK-47 fireball brief and at the muzzle", () => {
    for (let shot = 0; shot < 20; shot++) {
      const { seen, active } = shoot("ak47", 2);
      expect(active).toBe(false);
      const fire = seen.filter((p) => /primaryflash|compensator/.test(p.name));
      for (const p of fire) {
        expect(p.age).toBeLessThan(0.15);
        // within about 25 cm of the muzzle, as GlobalScale pulls the view flash in
        expect(p.distance).toBeLessThan(0.25);
      }
      for (const p of seen.filter((p) => p.name.endsWith("gen_spark")))
        expect(p.radius).toBeLessThan(0.01);
    }
  });

  it("draws no fireball for the suppressed USP-S", () => {
    const { seen } = shoot("usp_silencer", 1);
    expect(seen.some((p) => /primaryflash|fireball/.test(p.name))).toBe(false);
  });
});
