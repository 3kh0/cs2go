import * as T from "three";
import { expect, test } from "vitest";
import {
  applyNativeAngleSRVBudget,
  constrainNativeAngleSRVs,
  nativeAngleD3D11SRVGuardNeeded,
} from "./native-angle-srv-budget";
import { applySourceSurfaceLightingBegin } from "./source-surface";

const zeroLightCounts = {
  numSunLights: 0,
  numDirLights: 0,
  numPointLights: 0,
  numSpotLights: 0,
  numSpotLightMaps: 0,
  numRectAreaLights: 0,
  numHemiLights: 0,
  numSunLightShadows: 0,
  numDirLightShadows: 0,
  numPointLightShadows: 0,
  numSpotLightShadows: 0,
  numSpotLightShadowsWithMaps: 0,
  numLightProbes: 0,
  numLightProbeGrids: 0,
  numClippingPlanes: 0,
  numClipIntersection: 0,
};
function shader(fragmentShader: string, overrides: Record<string, unknown> = {}) {
  return {
    vertexShader: "",
    fragmentShader,
    uniforms: {},
    defines: {},
    ...zeroLightCounts,
    ...overrides,
  } as unknown as T.WebGLProgramParametersWithUniforms;
}
const reflection = (words = 100, bank = 0) => ({
  name: `NativeSourceReflectionField${bank || ""}`,
  member: `nativeReflectionWords${bank || ""}`,
  declaration: `layout(std140) uniform NativeSourceReflectionField${bank || ""} { vec4 nativeReflectionWords${bank || ""}[${words}]; };`,
});
const environment = (words = 4095) => ({
  name: "NativeEnvironmentParameterField",
  member: "nativeEnvironmentParameters",
  declaration: `layout(std140) uniform NativeEnvironmentParameterField { vec4 nativeEnvironmentParameters[${words}]; };`,
});
function program(count: number, blocks = [reflection()], extra = "", mainExtra = "") {
  const samplers = Array.from({ length: count }, (_, index) => `nativeSampler${index}`);
  return `
    ${count ? `uniform sampler2D ${samplers.join(",")};` : ""}
    ${blocks.map((block) => block.declaration).join("\n")}
    ${extra}
    void main() {
      vec4 color=vec4(0.0);
      ${samplers.map((name) => `color+=texture2D(${name},vec2(0.0));`).join("\n")}
      ${blocks.map((block) => `color+=${block.member}[0];`).join("\n")}
      ${mainExtra}
      gl_FragColor=color;
    }
  `;
}

test("16 combined sampler and translated-block registers keep the fast path", () => {
  const compiled = shader(program(15));
  const original = compiled.fragmentShader;
  expect(constrainNativeAngleSRVs(compiled)).toEqual({
    samplerRegisters: 15,
    structuredBufferBlocks: 1,
    paddedBlocks: [],
  });
  expect(compiled.fragmentShader).toBe(original);
  expect(compiled.fragmentShader).not.toContain("Pad");
});

test("17 registers pad only one block and Cache's 18-register maximum pads two", () => {
  const seventeen = shader(program(15, [reflection(), environment()]));
  expect(constrainNativeAngleSRVs(seventeen)).toMatchObject({
    samplerRegisters: 15,
    structuredBufferBlocks: 1,
    paddedBlocks: ["NativeSourceReflectionField"],
  });
  expect(seventeen.fragmentShader).toContain("vec4 NativeSourceReflectionFieldPad;");
  expect(seventeen.fragmentShader).not.toContain("NativeEnvironmentParameterFieldPad");

  const eighteen = shader(program(16, [reflection(), environment()]));
  expect(constrainNativeAngleSRVs(eighteen)).toMatchObject({
    samplerRegisters: 16,
    structuredBufferBlocks: 0,
    paddedBlocks: ["NativeSourceReflectionField", "NativeEnvironmentParameterField"],
  });
  expect(eighteen.fragmentShader).toContain("vec4 NativeEnvironmentParameterFieldPad;");
});

test("compact named-member environment blocks never count as structured buffers", () => {
  const compact = {
    name: "NativeEnvironmentParameterField",
    member: "nativeEnvironmentParameter1",
    declaration:
      "layout(std140) uniform NativeEnvironmentParameterField { vec4 nativeEnvironmentParameter0; vec4 nativeEnvironmentParameter1; };",
  };
  // Cache's worst case: 16 samplers + environment + reflection. Only the
  // single-array reflection block can become a structured buffer.
  const compiled = shader(program(16, [reflection(), compact]));
  expect(constrainNativeAngleSRVs(compiled)).toMatchObject({
    samplerRegisters: 16,
    structuredBufferBlocks: 0,
    paddedBlocks: ["NativeSourceReflectionField"],
  });
  expect(compiled.fragmentShader).not.toContain("NativeEnvironmentParameterFieldPad");
});
test("a padded block keeps the same declaration in the vertex shader", () => {
  const env = environment();
  const compiled = shader(program(16, [reflection(), env]));
  compiled.vertexShader = `${env.declaration}
    void main() { gl_Position = nativeEnvironmentParameters[0]; }`;
  constrainNativeAngleSRVs(compiled);
  // GLSL ES 3.0 links only if both stages declare the block identically.
  expect(compiled.vertexShader).toContain("vec4 NativeEnvironmentParameterFieldPad;");
});
test("multi-member, unused and inactive declarations do not consume ANGLE SRVs", () => {
  const block = reflection();
  const multiMember = shader(
    program(16, [
      {
        ...block,
        declaration: block.declaration.replace("]; };", "]; vec4 existing; };"),
      },
    ]),
  );
  expect(constrainNativeAngleSRVs(multiMember)).toMatchObject({
    samplerRegisters: 16,
    structuredBufferBlocks: 0,
  });
  expect(multiMember.fragmentShader).not.toContain("Pad");

  const unused = shader(program(15, [reflection()], "uniform sampler2D dfgLUT;"));
  expect(constrainNativeAngleSRVs(unused)).toMatchObject({
    samplerRegisters: 15,
    structuredBufferBlocks: 1,
  });
  expect(unused.fragmentShader).not.toContain("Pad");

  const inactive = "#ifdef USE_MAP\nuniform sampler2D inactiveMap;\n#endif";
  const withoutMap = shader(program(15, [reflection()], inactive));
  expect(constrainNativeAngleSRVs(withoutMap)).toMatchObject({ samplerRegisters: 15 });
  expect(withoutMap.fragmentShader).not.toContain("Pad");
});

test("Three light arrays use their resolved count and unknown sizes fail safe", () => {
  const shadows = `
    #if NUM_DIR_LIGHT_SHADOWS > 0
    uniform sampler2D directionalShadowMap[NUM_DIR_LIGHT_SHADOWS];
    #endif
  `;
  const shadowRead =
    "#if NUM_DIR_LIGHT_SHADOWS > 0\ncolor+=texture2D(directionalShadowMap[0],vec2(0.0));\n#endif";
  const withShadows = shader(program(14, [reflection()], shadows, shadowRead), {
    numDirLightShadows: 2,
  });
  expect(constrainNativeAngleSRVs(withShadows)).toMatchObject({
    samplerRegisters: 16,
    structuredBufferBlocks: 0,
  });
  const withoutShadows = shader(program(14, [reflection()], shadows, shadowRead));
  expect(constrainNativeAngleSRVs(withoutShadows)).toMatchObject({
    samplerRegisters: 14,
    structuredBufferBlocks: 1,
  });

  const unknown = shader(
    program(0, [reflection()], "uniform sampler2D unknownSamplers[UNKNOWN_COUNT];"),
  );
  expect(constrainNativeAngleSRVs(unknown)).toMatchObject({
    structuredBufferBlocks: 0,
    paddedBlocks: ["NativeSourceReflectionField"],
  });
});

test("uncertain preprocessor branches conservatively include their samplers", () => {
  const conditional = `
    #if UNKNOWN_FLAG > 0
    uniform sampler2D conditionalMap;
    #else
    #define conditionalMapAlias conditionalMap
    #endif
  `;
  const compiled = shader(program(15, [reflection()], conditional));
  expect(constrainNativeAngleSRVs(compiled)).toMatchObject({
    samplerRegisters: 16,
    structuredBufferBlocks: 0,
  });
});

test("expanded Three native lighting excludes its inactive stock DFG sampler", () => {
  const block = reflection();
  const source = `
    uniform sampler2DArray nativeCube;
    ${block.declaration}
    ${T.ShaderLib.standard.fragmentShader}
  `.replace(
    "vec4 diffuseColor = vec4( diffuse, opacity );",
    `vec4 diffuseColor = vec4( diffuse, opacity );
     diffuseColor+=texture(nativeCube,vec3(0.0));
     diffuseColor+=${block.member}[0];`,
  );
  const compiled = shader(source, {
    defines: { STANDARD: "" },
    map: true,
    normalMap: true,
    numDirLights: 1,
    numDirLightShadows: 2,
    shadowMapEnabled: true,
    shadowMapType: T.BasicShadowMap,
  });
  applySourceSurfaceLightingBegin(compiled);
  expect(constrainNativeAngleSRVs(compiled, 6)).toMatchObject({
    samplerRegisters: 5,
    structuredBufferBlocks: 1,
    paddedBlocks: [],
  });
});

test("only D3D11 or privacy-hidden adapters require the workaround", () => {
  expect(nativeAngleD3D11SRVGuardNeeded("ANGLE (NVIDIA, D3D11)")).toBe(true);
  expect(nativeAngleD3D11SRVGuardNeeded("ANGLE (NVIDIA, Vulkan 1.4)")).toBe(false);
  expect(nativeAngleD3D11SRVGuardNeeded("ANGLE (Apple, Metal)")).toBe(false);
  expect(nativeAngleD3D11SRVGuardNeeded("Renderer information unavailable")).toBe(true);
  expect(nativeAngleD3D11SRVGuardNeeded("WebKit WebGL")).toBe(true);
});

test("the final material wrapper runs after earlier hooks and uses the renderer limit", () => {
  const material = new T.MeshStandardMaterial();
  const group = new T.UniformsGroup().setName("NativeSourceReflectionField");
  (material as T.Material & { uniformsGroups?: T.UniformsGroup[] }).uniformsGroups = [group];
  const root = new T.Group();
  root.add(new T.Mesh(new T.BufferGeometry(), material));
  const gl = {
    RENDERER: 0x1f01,
    getParameter: () => "ANGLE (Test, Direct3D11)",
    getContextAttributes: () => ({}),
  };
  const renderer = {
    getContext: () => gl,
    capabilities: { maxTextures: 16 },
  } as unknown as T.WebGLRenderer;
  let earlyHookRan = false;
  material.onBeforeCompile = () => {
    earlyHookRan = true;
  };
  applyNativeAngleSRVBudget(root, renderer);
  const compiled = shader(program(16));
  material.onBeforeCompile(compiled, renderer);
  expect(earlyHookRan).toBe(true);
  expect(compiled.fragmentShader).toContain("vec4 NativeSourceReflectionFieldPad;");
  expect(material.customProgramCacheKey()).toContain("native-angle-srv-budget-v1");
  material.dispose();
  group.dispose();
  root.clear();
});
