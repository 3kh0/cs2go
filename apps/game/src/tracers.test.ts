import { expect, it } from "vitest";
import { Vector3 } from "three";
import { accuracyParameters } from "./accuracy";
import tracerData from "./data/tracers.json";
import { createTracer, drawsTracer, launchTracer, tracerProfile, updateTracer } from "./tracers";

it("travels toward the hit without extending behind the muzzle or through the endpoint", () => {
  const tracer = createTracer();
  launchTracer(tracer, new Vector3(), new Vector3(0, 0, -60), 0);
  updateTracer(tracer, 1 / 120);
  const first = tracer.mesh.material.uniforms.end.value.z;
  updateTracer(tracer, 1 / 120);
  expect(tracer.mesh.material.uniforms.end.value.z).toBeLessThan(first);
  for (let i = 0; i < 30; i++) {
    updateTracer(tracer, 1 / 120);
    const { start, end } = tracer.mesh.material.uniforms;
    expect(start.value.z).toBeLessThanOrEqual(0);
    expect(end.value.z).toBeGreaterThanOrEqual(-60);
    expect(start.value.z).toBeGreaterThanOrEqual(end.value.z);
  }
  expect(tracer.mesh.visible).toBe(false);
  expect(tracer.life).toBe(0);
});

it("shows sub-frame flights at low FPS and reuses the same resources on the next shot", () => {
  const tracer = createTracer();
  const geometry = tracer.mesh.geometry,
    material = tracer.mesh.material;
  for (const weapon of [0, 7, 10]) {
    for (const distance of [0.1, 1, 20]) {
      launchTracer(tracer, new Vector3(), new Vector3(0, 0, -distance), weapon);
      updateTracer(tracer, 1 / 30);
      expect(tracer.mesh.visible).toBe(true);
      expect(tracer.mesh.material.uniforms.opacity.value).toBeGreaterThan(0);
      updateTracer(tracer, 1 / 30);
      updateTracer(tracer, 1 / 30);
      updateTracer(tracer, 1 / 30);
      expect(tracer.life).toBe(0);
      expect(tracer.mesh.geometry).toBe(geometry);
      expect(tracer.mesh.material).toBe(material);
    }
  }
});

it("uses each native trail family's configured fade-in endpoints", () => {
  const opacity = (weapon: number, age: number) => {
    const tracer = createTracer();
    launchTracer(tracer, new Vector3(), new Vector3(0, 0, -100), weapon);
    // Two updates reach the requested age without relying on the fresh-flight sample.
    updateTracer(tracer, tracer.flight * 0.1);
    updateTracer(tracer, tracer.flight * (age - 0.05));
    return tracer.mesh.material.uniforms.opacity.value;
  };
  expect(opacity(10, 0.15)).toBeCloseTo(0, 10);
  expect(opacity(10, 0.175)).toBeCloseTo(0.103125);
  expect(opacity(10, 0.25)).toBeCloseTo(0.66);
  expect(opacity(7, 0.2)).toBeCloseTo(0, 10);
  expect(opacity(7, 0.3)).toBeCloseTo(0.4888888889);
  expect(opacity(7, 0.35)).toBeCloseTo(0.66);
  for (const weapon of [0, 3]) {
    expect(opacity(weapon, 0.2)).toBeCloseTo(0, 10);
    expect(opacity(weapon, 0.25)).toBeCloseTo(0.33);
    expect(opacity(weapon, 0.3)).toBeCloseTo(0.66);
  }
});

const index = (slug: string) => accuracyParameters.findIndex((weapon) => weapon.slug === slug);

it("draws tracers on the native per-mode cadence of the magazine's bullet number", () => {
  const drawn = (slug: string, suppressed: boolean) =>
    [1, 2, 3, 4, 5, 6].filter((bullet) => drawsTracer(index(slug), suppressed, bullet));
  expect(drawn("ak47", false)).toEqual([3, 6]);
  expect(drawn("mp9", false)).toEqual([3, 6]);
  expect(drawn("m4a1_silencer", false)).toEqual([3, 6]);
  expect(drawn("m4a1_silencer", true)).toEqual([]);
  expect(drawn("usp_silencer", false)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(drawn("usp_silencer", true)).toEqual([]);
  expect(drawn("mp5sd", false)).toEqual([]);
  expect(drawn("awp", false)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(drawn("negev", false)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(drawsTracer(index("knife"), false, 1)).toBe(false);
});

it("uses the vdata tracer system of every firearm", () => {
  const firearms = accuracyParameters.filter((weapon) => weapon.slug !== "knife");
  expect(Object.keys(tracerData.weapons).sort()).toEqual(firearms.map((w) => w.slug).sort());
  expect(tracerProfile(index("deagle")).speed).toBe(tracerProfile(index("glock")).speed);
  expect(tracerProfile(index("g3sg1"))).toEqual(tracerProfile(index("awp")));
  expect(tracerProfile(index("xm1014")).fadeIn).toEqual([0.15, 0.25]);
  expect(tracerProfile(index("p90"))).toEqual(tracerProfile(index("ak47")));
});
