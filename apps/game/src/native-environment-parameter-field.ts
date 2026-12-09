import * as T from "three";

type Binding = { page: number; offset: number; count: number };
let nextField = 1;

/** Bank immutable material constants without adding texture samplers or
 * compiling their values into hundreds of distinct shader programs. Capacity
 * excludes a trailing vec4 allocated for selective ANGLE D3D11 padding.
 *
 * With `compactBlocks` (ANGLE D3D11), each distinct parameter set gets its own
 * block of individually named vec4 members instead. ANGLE would turn the
 * shared single-array bank into a structured buffer that takes a fragment
 * texture slot (see native-angle-srv-budget.ts), and padding that 4095-row bank
 * into a constant buffer makes FXC compile its dynamic indexing very slowly.
 * Named members use neither a slot nor dynamic indexing. */
export class NativeEnvironmentParameterField {
  private readonly id = nextField++;
  private readonly pages: { group: T.UniformsGroup; values: T.Vector4[]; used: number }[] = [];
  private readonly bindings = new Map<string, Binding>();

  private readonly capacity: number;
  private readonly maxPages: number;
  private readonly compactBlocks: boolean;
  constructor(capacity: number, maxPages: number, compactBlocks = false) {
    this.capacity = capacity;
    this.maxPages = maxPages;
    this.compactBlocks = compactBlocks;
  }

  add(material: T.Material, words: Float32Array): Binding | undefined {
    if (!words.length || words.length % 4 || words.length / 4 > this.capacity) return;
    // Preserve Float32 identity, including signed zero, when sharing rows.
    const key = new Uint32Array(words.buffer, words.byteOffset, words.length).join(",");
    let binding = this.bindings.get(key);
    if (!binding) {
      let page = this.pages.at(-1);
      if (this.compactBlocks || !page || page.used + words.length / 4 > this.capacity) {
        // Three r187 binds each block at its program's own block index, so the
        // number of compact groups is not limited by MAX_UNIFORM_BUFFER_BINDINGS.
        if (!this.compactBlocks && this.pages.length >= this.maxPages) return;
        const values = Array.from(
          { length: this.compactBlocks ? words.length / 4 : this.capacity },
          () => new T.Vector4(0, 0, 0, 0),
        );
        const group = new T.UniformsGroup().setName("NativeEnvironmentParameterField");
        if (this.compactBlocks) for (const value of values) group.add(new T.Uniform(value));
        else group.add(new T.Uniform(values)).add(new T.Uniform(new T.Vector4()));
        page = { group, values, used: 0 };
        this.pages.push(page);
      }
      binding = { page: this.pages.length - 1, offset: page.used, count: words.length / 4 };
      for (let i = 0; i < words.length; i += 4) page.values[page.used++].fromArray(words, i);
      this.bindings.set(key, binding);
    }
    // Material clones retain numeric ownership tags; no GPU resources enter
    // userData's JSON cloning path.
    material.userData.nativeEnvironmentField = this.id;
    material.userData.nativeEnvironmentPage = binding.page;
    return binding;
  }

  apply(shader: T.WebGLProgramParametersWithUniforms, binding: Binding) {
    delete shader.uniforms.environmentParameters;
    if (!this.compactBlocks)
      shader.uniforms.nativeEnvironmentParameterOffset = { value: binding.offset };
    const convert = (source: string) =>
      source
        .replace(
          /uniform vec4 environmentParameters\[\d+\];/g,
          this.compactBlocks
            ? `layout(std140) uniform NativeEnvironmentParameterField { ${Array.from(
                { length: binding.count },
                (_, i) => `vec4 nativeEnvironmentParameter${i};`,
              ).join(" ")} };`
            : `layout(std140) uniform NativeEnvironmentParameterField { vec4 nativeEnvironmentParameters[${this.capacity}]; };uniform int nativeEnvironmentParameterOffset;`,
        )
        .replace(/environmentParameters\[([^\]]+)\]/g, (_, index: string) => {
          if (!this.compactBlocks)
            return `nativeEnvironmentParameters[nativeEnvironmentParameterOffset+(${index})]`;
          if (!/^\d+$/.test(index.trim()) || Number(index) >= binding.count)
            throw new Error("Native compact parameter block requires constant valid indices");
          return `nativeEnvironmentParameter${index.trim()}`;
        });
    shader.vertexShader = convert(shader.vertexShader);
    shader.fragmentShader = convert(shader.fragmentShader);
  }

  attach(material: T.Material) {
    if (material.userData.nativeEnvironmentField !== this.id) return;
    const group = this.pages[material.userData.nativeEnvironmentPage]?.group;
    if (!group) throw new Error("Native environment parameter bank unavailable");
    const target = material as T.Material & { uniformsGroups?: T.UniformsGroup[] };
    if (!target.uniformsGroups?.includes(group))
      target.uniformsGroups = [...(target.uniformsGroups ?? []), group];
  }

  get cacheKey() {
    // Compact declarations depend on the count, which the material's program
    // template already distinguishes (environmentParameters[N]).
    return `environment-parameter-field:${this.compactBlocks ? "compact-v1" : this.capacity}`;
  }
  dispose() {
    for (const page of this.pages) page.group.dispose();
  }
}
