import * as T from "three";
import { expect, test, vi } from "vitest";
import { NativeEnvironmentParameterField } from "./native-environment-parameter-field";

test("parameter banks survive material clones, preserve other blocks and bound allocation", () => {
  const field = new NativeEnvironmentParameterField(2, 2);
  const a = new T.MeshStandardMaterial(),
    b = a.clone(),
    c = a.clone(),
    overflow = a.clone();
  const other = new T.UniformsGroup();
  const words = new Float32Array([0.1, -0, 3, 4, 5, 6, 7, 8]);
  expect(field.add(a, words)).toBeDefined();
  const clone = a.clone() as T.MeshStandardMaterial & { uniformsGroups?: T.UniformsGroup[] };
  clone.uniformsGroups = [other];
  field.attach(clone);
  expect(clone.uniformsGroups).toHaveLength(2);
  const group = clone.uniformsGroups![1];
  expect(group.uniforms).toHaveLength(2);
  expect((group.uniforms[1] as T.Uniform<T.Vector4>).value).toEqual(new T.Vector4());
  expect((group.uniforms[0] as T.Uniform<T.Vector4[]>).value.flatMap((v) => v.toArray())).toEqual([
    ...words,
  ]);
  field.add(b, words);
  field.attach(b);
  expect((b as typeof clone).uniformsGroups![0]).toBe(group);
  expect(field.add(c, new Float32Array(words).fill(1))).toBeDefined();
  field.attach(c);
  expect((c as typeof clone).uniformsGroups![0]).not.toBe(group);
  expect(field.add(overflow, new Float32Array(words).fill(2))).toBeUndefined();
  field.dispose();
  other.dispose();
  [a, b, c, overflow, clone].forEach((m) => m.dispose());
});

test("compact blocks retain Float32 bits, share clones and use only constant member accesses", () => {
  const field = new NativeEnvironmentParameterField(4096, 1, true);
  const materials: T.Material[] = [];
  const disposalChecks = [];
  const shaderFor = () =>
    ({
      uniforms: { environmentParameters: { value: null } },
      vertexShader:
        "uniform vec4 environmentParameters[60]; void main(){gl_Position=environmentParameters[59];}",
      fragmentShader:
        "uniform vec4 environmentParameters[60]; void main(){gl_FragColor=environmentParameters[0]+environmentParameters[59];}",
    }) as unknown as T.WebGLProgramParametersWithUniforms;
  // More compact groups than binding points (and than maxPages) is valid in r187.
  for (let row = 0; row < 40; row++) {
    const words = Float32Array.from({ length: 240 }, (_, i) => (i === 0 ? -0 : row + i / 10));
    const material = new T.MeshStandardMaterial();
    materials.push(material);
    const binding = field.add(material, words)!;
    expect(binding).toBeDefined();
    const clone = material.clone();
    materials.push(clone);
    field.attach(clone);
    const group = (clone as T.Material & { uniformsGroups?: T.UniformsGroup[] }).uniformsGroups![0];
    expect(group.uniforms).toHaveLength(60);
    const actual = Float32Array.from(
      group.uniforms.flatMap((u) => (u as T.Uniform<T.Vector4>).value.toArray()),
    );
    expect(new Uint32Array(actual.buffer)).toEqual(new Uint32Array(words.buffer));
    expect(field.add(clone, words)).toEqual(binding);
    const shader = shaderFor();
    field.apply(shader, binding);
    // No array member: ANGLE can't make this block a structured buffer.
    expect(shader.fragmentShader).not.toContain("[");
    expect(shader.fragmentShader).toContain(
      "nativeEnvironmentParameter0+nativeEnvironmentParameter59",
    );
    expect(shader.vertexShader).toContain("gl_Position=nativeEnvironmentParameter59;");
    expect(shader.uniforms.environmentParameters).toBeUndefined();
    expect(shader.uniforms.nativeEnvironmentParameterOffset).toBeUndefined();
    const disposed = vi.fn();
    group.addEventListener("dispose", disposed);
    disposalChecks.push(disposed);
  }
  const invalid = shaderFor();
  invalid.fragmentShader =
    "uniform vec4 environmentParameters[60]; vec4 x=environmentParameters[index];";
  expect(() => field.apply(invalid, { page: 0, offset: 0, count: 60 })).toThrow(
    "constant valid indices",
  );
  field.dispose();
  for (const disposed of disposalChecks) expect(disposed).toHaveBeenCalledTimes(1);
  materials.forEach((material) => material.dispose());
});
