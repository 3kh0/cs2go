import * as T from "three";
import { describe, expect, it } from "vitest";
import data from "../../../packages/assets/public/effects/impacts/impacts.json";
import { ImpactEffects, ImpactLibrary } from "./impact-effects";

type Seen = { system: string; position: T.Vector3; model: boolean };

// a shot into a wall at z = 0 (facing +z) half a metre above a floor at y = 0, stepped at 60 fps
function shoot(surface: string, seconds: number) {
  const library = new ImpactLibrary();
  library.data = data as never;
  const impacts = new ImpactEffects(library, new T.Scene());
  const floor = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const wall = new T.Plane(new T.Vector3(0, 0, 1), 0);
  const hit = new T.Vector3();
  impacts.setCollision((ray, far) => {
    let best: { distance: number; normal: T.Vector3 } | undefined;
    for (const plane of [floor, wall]) {
      // front faces only, as the game's trace
      if (ray.direction.dot(plane.normal) >= 0 || !ray.intersectPlane(plane, hit)) continue;
      const distance = hit.distanceTo(ray.origin);
      if (distance <= far && (!best || distance < best.distance))
        best = { distance, normal: plane.normal.clone() };
    }
    return best;
  });
  const camera = new T.PerspectiveCamera();
  camera.position.set(0, 1.6, 3);
  impacts.hit(
    new T.Vector3(0, 0.5, 0),
    new T.Vector3(0, 0, 1),
    new T.Vector3(0, -0.3, -1).normalize(),
    surface,
    camera,
    { decal: false },
  );
  const names = new Map(Object.entries(data.systems).map(([name, def]) => [def, name]));
  const seen: Seen[] = [];
  const layer = (impacts as any).particles;
  for (let t = 0; t < seconds; t += 1 / 60) {
    impacts.update(1 / 60, camera);
    for (const effect of layer.effects)
      for (const system of effect.systems)
        for (const p of system.particles)
          seen.push({
            system: names.get(system.def)!,
            position: p.position.clone().applyMatrix4(effect.space),
            model: system.def.render.some((r: any) => r._class === "C_OP_RenderModels"),
          });
  }
  return { seen, active: impacts.active };
}

describe("bullet impacts", () => {
  it("resolves every surface to an effect and a baked decal", () => {
    for (const [name, entry] of Object.entries(data.surfaces)) {
      if (entry.effect) expect(data.systems, name).toHaveProperty([entry.effect]);
      for (const group of [entry.decal, entry.grazing])
        if (group)
          for (const option of (data.decalGroups as Record<string, { material: string }[]>)[group]!)
            expect(data.decals.materials, `${name} ${group}`).toHaveProperty([option.material]);
    }
  });

  it("throws concrete chips off the wall and lands them on the floor", () => {
    const { seen, active } = shoot("concrete", 6);
    expect(active).toBe(false);
    const chips = seen.filter((p) => p.model && p.system === "impact_fx/impact_concrete");
    expect(chips.length).toBeGreaterThan(0);
    for (const p of chips) {
      // CreateWithinSphereTransform starts a chip up to an inch inside the wall, and it leaves it outward.
      // None falls through the floor
      expect(p.position.z).toBeGreaterThan(-0.0254);
      expect(p.position.y).toBeGreaterThan(-0.01);
    }
    // the dust rises off the wall rather than staying at the hit
    expect(seen.some((p) => !p.model && p.position.z > 0.15)).toBe(true);
  });

  it("plays and finishes every surface's effect", () => {
    for (const [name, entry] of Object.entries(data.surfaces)) {
      if (!entry.effect) continue;
      const { seen, active } = shoot(name, 8);
      expect(seen.length, name).toBeGreaterThan(0);
      expect(active, name).toBe(false);
      for (const p of seen) expect(Number.isFinite(p.position.x), `${name} ${p.system}`).toBe(true);
    }
  });
});
