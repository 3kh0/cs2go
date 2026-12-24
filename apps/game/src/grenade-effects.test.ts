import { existsSync } from "node:fs";
import * as T from "three";
import { describe, expect, it } from "vitest";
import data from "../../../packages/assets/public/effects/grenades/grenades.json";
import { firePatch, GrenadeEffects, GrenadeLibrary, SCORCH_LIMIT } from "./grenade-effects";

const folder = new URL("../../../packages/assets/public/effects/grenades/", import.meta.url);
// a floor with a 20 cm step down at x = 0
const ground = (point: T.Vector3, distance: number, normal?: T.Vector3) => {
  const floor = point.x < 0 ? -0.2 : 0;
  if (floor > point.y || floor < point.y - distance) return undefined;
  normal?.set(0, 1, 0);
  return floor;
};
const cells = [-0.8, 0, 0.8].flatMap((x) =>
  [-0.8, 0, 0.8].map((z) => new T.Vector3(x, x < 0 ? -0.2 : 0, z)),
);
function setup() {
  const library = new GrenadeLibrary();
  library.data = data as never;
  library.scorch = new T.Texture();
  const scene = new T.Scene();
  const effects = new GrenadeEffects(library, scene);
  effects.ground = ground;
  const camera = new T.PerspectiveCamera();
  camera.position.set(0, 1.6, 4);
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 30) effects.update(1 / 30, camera);
  };
  return { effects, run, camera };
}

describe("grenade effects", () => {
  it("ships every system, texture and model the data refers to", () => {
    const systems = data.systems as Record<
      string,
      { children: { system?: string }[]; render: any[] }
    >;
    for (const [name, system] of Object.entries(systems))
      for (const renderer of system.render) {
        const input = renderer.vecTexturesInput?.[0];
        const texture = typeof input === "string" ? input : input?.hTexture;
        if (texture) expect(data.textures, name).toHaveProperty([texture]);
      }
    for (const { file } of Object.values(data.textures))
      expect(existsSync(new URL(file, folder)), file).toBe(true);
    for (const model of Object.values(data.models))
      for (const file of [model.file, model.texture])
        expect(existsSync(new URL(file, folder)), file).toBe(true);
  });

  it("spreads fire points over the burning cells and onto both levels of a step", () => {
    const patch = firePatch(new T.Vector3(), cells, 0.8, ground);
    expect(patch.fill.length).toBeGreaterThan(50);
    expect(patch.edge.length).toBeGreaterThan(8);
    for (const { position } of [...patch.fill, ...patch.edge]) {
      expect(position.y).toBeCloseTo(position.x < 0 ? -0.2 : 0);
      expect(cells.some((c) => Math.hypot(c.x - position.x, c.z - position.z) < 0.8)).toBe(true);
    }
    expect(new Set(patch.fill.map((p) => p.position.y))).toHaveProperty("size", 2);
  });

  it("burns until the fire ends, then goes out and leaves the ground marked", () => {
    const { effects, run, camera } = setup();
    const fire = effects.fire("molotov", new T.Vector3(), cells, 0.8, 7);
    run(5);
    expect(effects.active).toBe(true);
    expect(effects.needsDepth(camera, true)).toBe(true);
    expect(effects.needsDepth(camera, false)).toBe(false);
    effects.endFire(fire);
    run(1);
    expect(effects.needsDepth(camera, true)).toBe(false);
    run(25);
    expect(effects.active).toBe(false);
    expect(effects.scorchCount).toBeGreaterThanOrEqual(cells.length);
    effects.clear();
    expect(effects.scorchCount).toBe(0);
  });

  it("cuts an HE mark into pieces when it does not fit the floor", () => {
    const { effects } = setup();
    effects.he(new T.Vector3(0.5, 0.1, 0));
    expect(effects.scorchCount).toBe(1);
    effects.surfaceHit = () => false;
    effects.he(new T.Vector3(0.05, 0.1, 0));
    expect(effects.scorchCount).toBe(37);
    for (let i = 0; i < 10; i++) effects.he(new T.Vector3(0, 0.1, 0));
    expect(effects.scorchCount).toBe(SCORCH_LIMIT);
  });

  it("smokes while a decoy lies there and stops once it ends", () => {
    const { effects, run } = setup();
    const decoy = effects.decoy(new T.Vector3(1, 0, 0));
    run(10);
    expect(effects.active).toBe(true);
    effects.endDecoy(decoy);
    run(12);
    expect(effects.active).toBe(false);
  });
});
