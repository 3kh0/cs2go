import * as T from "three";
import { rendererDiagnostics } from "./renderer-diagnostics";

export const nativeAngleBlockNamePattern =
  /^Native(?:SourceReflectionField\d*|EnvironmentParameterField)$/;
const blockPattern = /layout\(std140\)\s*uniform\s+(\w+)\s*\{([^{}]*)\}\s*;/g;
const tokenPattern =
  /\s*(?:(0x[\da-f]+|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*)|(\|\||&&|==|!=|<=|>=|<<|>>|[+\-*/%<>&^|!~?:()]))/iy;
const binaryPrecedence: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "|": 3,
  "^": 4,
  "&": 5,
  "==": 6,
  "!=": 6,
  "<": 7,
  ">": 7,
  "<=": 7,
  ">=": 7,
  "<<": 8,
  ">>": 8,
  "+": 9,
  "-": 9,
  "*": 10,
  "/": 10,
  "%": 10,
};

type Macro = { value: string; certain: boolean };
type Macros = Map<string, Macro>;
type TriState = boolean | undefined;

/** Evaluate the integer subset used by Three and native shader #if lines.
 * Unknown values stay unknown; callers include both branches in that case. */
function evaluateExpression(expression: string, macros: Macros, depth = 0): number | undefined {
  if (depth > 8) return;
  const tokens: { text: string; value?: number }[] = [];
  let offset = 0;
  while (offset < expression.length) {
    if (/^\s*$/.test(expression.slice(offset))) break;
    tokenPattern.lastIndex = offset;
    const match = tokenPattern.exec(expression);
    if (!match) return;
    if (match[1] !== undefined) tokens.push({ text: match[1], value: Number(match[1]) });
    else tokens.push({ text: match[2] ?? match[3] });
    offset = tokenPattern.lastIndex;
  }
  let at = 0;
  const peek = (text: string) => tokens[at]?.text === text;
  const take = (text: string) => {
    if (!peek(text)) return false;
    at++;
    return true;
  };
  const primary = (): number | undefined => {
    const token = tokens[at++];
    if (!token) return;
    if (token.value !== undefined) return token.value;
    if (token.text === "(") {
      const value = conditional();
      return take(")") ? value : undefined;
    }
    if (!/^[A-Za-z_]\w*$/.test(token.text)) return;
    if (token.text === "defined") {
      const parenthesized = take("(");
      const name = tokens[at++]?.text;
      if (!name || (parenthesized && !take(")"))) return;
      const macro = macros.get(name);
      return !macro ? 0 : macro.certain ? 1 : undefined;
    }
    const macro = macros.get(token.text);
    if (!macro?.certain || !macro.value.trim()) return;
    return evaluateExpression(macro.value, macros, depth + 1);
  };
  const unary = (): number | undefined => {
    if (take("+")) return unary();
    if (take("-")) {
      const value = unary();
      return value === undefined ? undefined : -value;
    }
    if (take("!")) {
      const value = unary();
      return value === undefined ? undefined : Number(!value);
    }
    if (take("~")) {
      const value = unary();
      return value === undefined ? undefined : ~value;
    }
    return primary();
  };
  const binary = (minimum: number): number | undefined => {
    let left = unary();
    while ((binaryPrecedence[tokens[at]?.text] ?? -1) >= minimum) {
      const operator = tokens[at++].text;
      const precedence = binaryPrecedence[operator];
      const right = binary(precedence + 1);
      if (operator === "&&") {
        if (left === 0 || right === 0) left = 0;
        else left = left === undefined || right === undefined ? undefined : 1;
        continue;
      }
      if (operator === "||") {
        if ((left !== undefined && left !== 0) || (right !== undefined && right !== 0)) left = 1;
        else left = left === undefined || right === undefined ? undefined : 0;
        continue;
      }
      if (left === undefined || right === undefined) {
        left = undefined;
        continue;
      }
      switch (operator) {
        case "|":
          left |= right;
          break;
        case "^":
          left ^= right;
          break;
        case "&":
          left &= right;
          break;
        case "==":
          left = Number(left === right);
          break;
        case "!=":
          left = Number(left !== right);
          break;
        case "<":
          left = Number(left < right);
          break;
        case ">":
          left = Number(left > right);
          break;
        case "<=":
          left = Number(left <= right);
          break;
        case ">=":
          left = Number(left >= right);
          break;
        case "<<":
          left <<= right;
          break;
        case ">>":
          left >>= right;
          break;
        case "+":
          left += right;
          break;
        case "-":
          left -= right;
          break;
        case "*":
          left *= right;
          break;
        case "/":
          left = right ? left / right : undefined;
          break;
        case "%":
          left = right ? left % right : undefined;
          break;
      }
    }
    return left;
  };
  const conditional = (): number | undefined => {
    const condition = binary(1);
    if (!take("?")) return condition;
    const yes = conditional();
    if (!take(":")) return;
    const no = conditional();
    return condition === undefined ? undefined : condition ? yes : no;
  };
  const result = conditional();
  return at === tokens.length && (result === undefined || Number.isFinite(result))
    ? result
    : undefined;
}

function and(a: TriState, b: TriState): TriState {
  if (a === false || b === false) return false;
  return a === undefined || b === undefined ? undefined : true;
}
function or(a: TriState, b: TriState): TriState {
  if (a === true || b === true) return true;
  return a === undefined || b === undefined ? undefined : false;
}
function not(value: TriState): TriState {
  return value === undefined ? undefined : !value;
}
function defined(macros: Macros, name: string): TriState {
  const macro = macros.get(name);
  return !macro ? false : macro.certain ? true : undefined;
}

function stripComments(source: string) {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n\r]*/g, (comment) =>
    comment.replace(/[^\n\r]/g, " "),
  );
}

function resolveIncludes(source: string): string {
  return source.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_match, include: string) => {
    const chunk = (T.ShaderChunk as Record<string, string>)[include];
    if (chunk === undefined) throw new Error(`Native SRV budget cannot resolve ${include}`);
    return resolveIncludes(chunk);
  });
}

/** Conservative preprocessing: known-false branches are removed; every branch
 * of an unknown condition is retained. Macro definitions in uncertain regions
 * remain uncertain, so sampling can be overestimated but never hidden. */
function preprocess(source: string, macros: Macros) {
  const output: string[] = [];
  const frames: { parent: TriState; taken: TriState }[] = [];
  let active: TriState = true;
  for (const line of stripComments(source).split("\n")) {
    const directive = /^\s*#\s*(\w+)\b(.*)$/.exec(line);
    if (!directive) {
      if (active !== false) output.push(line);
      continue;
    }
    const [, command, rest] = directive;
    const condition = (expression: string): TriState => {
      const value = evaluateExpression(expression, macros);
      return value === undefined ? undefined : value !== 0;
    };
    if (command === "if" || command === "ifdef" || command === "ifndef") {
      let selected: TriState = false;
      if (active !== false)
        selected =
          command === "if"
            ? condition(rest)
            : command === "ifdef"
              ? defined(macros, rest.trim())
              : not(defined(macros, rest.trim()));
      frames.push({ parent: active, taken: selected });
      active = and(active, selected);
      continue;
    }
    if (command === "elif" && frames.length) {
      const frame = frames.at(-1)!;
      const selected = frame.parent === false ? false : condition(rest);
      active = and(frame.parent, and(not(frame.taken), selected));
      frame.taken = or(frame.taken, selected);
      continue;
    }
    if (command === "else" && frames.length) {
      const frame = frames.at(-1)!;
      active = and(frame.parent, not(frame.taken));
      frame.taken = true;
      continue;
    }
    if (command === "endif" && frames.length) {
      active = frames.pop()!.parent;
      continue;
    }
    if (active === false) continue;
    if (command === "define") {
      const match = /^\s*([A-Za-z_]\w*)(\([^\n]*?\))?\s*(.*)$/.exec(rest);
      if (match) macros.set(match[1], { value: match[3] ?? "", certain: active === true });
      // Retain object-like macro bodies as possible sampler references.
      output.push(line);
    } else if (command === "undef") {
      const name = rest.trim();
      if (active === true) macros.delete(name);
      else if (/^[A-Za-z_]\w*$/.test(name)) macros.set(name, { value: "", certain: false });
    }
  }
  return output.join("\n");
}

function initialMacros(shader: T.WebGLProgramParametersWithUniforms): Macros {
  const macros: Macros = new Map();
  const define = (name: string, value: string | number = "") =>
    macros.set(name, { value: String(value), certain: true });
  for (const [name, value] of Object.entries(shader.defines ?? {}))
    if (value !== false) define(name, value === true ? 1 : value);
  const parameters = shader as unknown as Record<string, unknown>;
  const features: Record<string, string> = {
    USE_MAP: "map",
    USE_MATCAP: "matcap",
    USE_ENVMAP: "envMap",
    USE_LIGHTMAP: "lightMap",
    USE_AOMAP: "aoMap",
    USE_BUMPMAP: "bumpMap",
    USE_NORMALMAP: "normalMap",
    USE_NORMALMAP_OBJECTSPACE: "normalMapObjectSpace",
    USE_NORMALMAP_TANGENTSPACE: "normalMapTangentSpace",
    USE_DISPLACEMENTMAP: "displacementMap",
    USE_EMISSIVEMAP: "emissiveMap",
    USE_ANISOTROPY: "anisotropy",
    USE_ANISOTROPYMAP: "anisotropyMap",
    USE_CLEARCOAT: "clearcoat",
    USE_CLEARCOATMAP: "clearcoatMap",
    USE_CLEARCOAT_NORMALMAP: "clearcoatNormalMap",
    USE_CLEARCOAT_ROUGHNESSMAP: "clearcoatRoughnessMap",
    USE_DIFFUSE_ROUGHNESS: "diffuseRoughness",
    USE_DIFFUSE_ROUGHNESSMAP: "diffuseRoughnessMap",
    USE_IRIDESCENCE: "iridescence",
    USE_IRIDESCENCEMAP: "iridescenceMap",
    USE_IRIDESCENCE_THICKNESSMAP: "iridescenceThicknessMap",
    USE_SHEEN: "sheen",
    USE_SHEEN_COLORMAP: "sheenColorMap",
    USE_SHEEN_ROUGHNESSMAP: "sheenRoughnessMap",
    USE_TRANSMISSION: "transmission",
    USE_TRANSMISSIONMAP: "transmissionMap",
    USE_THICKNESSMAP: "thicknessMap",
    USE_SPECULAR: "specular",
    USE_SPECULARMAP: "specularMap",
    USE_SPECULAR_COLORMAP: "specularColorMap",
    USE_SPECULAR_INTENSITYMAP: "specularIntensityMap",
    USE_ROUGHNESSMAP: "roughnessMap",
    USE_METALNESSMAP: "metalnessMap",
    USE_ALPHAMAP: "alphaMap",
    USE_ALPHATEST: "alphaTest",
    USE_ALPHAHASH: "alphaHash",
    USE_GRADIENTMAP: "gradientMap",
    USE_BATCHING: "batching",
    USE_BATCHING_COLOR: "batchingColor",
    USE_INSTANCING: "instancing",
    USE_INSTANCING_COLOR: "instancingColor",
    USE_INSTANCING_MORPH: "instancingMorph",
    USE_UV1: "vertexUv1s",
    USE_UV2: "vertexUv2s",
    USE_UV3: "vertexUv3s",
    USE_POINTS_UV: "pointsUvs",
    FLAT_SHADED: "flatShading",
    DOUBLE_SIDED: "doubleSided",
    FLIP_SIDED: "flipSided",
    PREMULTIPLIED_ALPHA: "premultipliedAlpha",
    DECODE_VIDEO_TEXTURE: "decodeVideoTexture",
    DECODE_VIDEO_TEXTURE_EMISSIVE: "decodeVideoTextureEmissive",
    USE_LOGARITHMIC_DEPTH_BUFFER: "logarithmicDepthBuffer",
    USE_REVERSED_DEPTH_BUFFER: "reversedDepthBuffer",
    DITHERING: "dithering",
    OPAQUE: "opaque",
  };
  for (const [name, parameter] of Object.entries(features)) if (parameters[parameter]) define(name);
  if (parameters.useFog && parameters.fog) define("USE_FOG");
  if (parameters.useFog && parameters.fogExp2) define("FOG_EXP2");
  if (parameters.vertexTangents && !parameters.flatShading) define("USE_TANGENT");
  if (parameters.vertexColors || parameters.instancingColor) define("USE_COLOR");
  if (parameters.vertexAlphas || parameters.batchingColor) define("USE_COLOR_ALPHA");
  if (parameters.shadowMapEnabled) {
    define("USE_SHADOWMAP");
    define(parameters.shadowMapType === T.PCFShadowMap
      ? "SHADOWMAP_TYPE_PCF"
      : parameters.shadowMapType === T.VSMShadowMap
        ? "SHADOWMAP_TYPE_VSM"
        : "SHADOWMAP_TYPE_BASIC");
  }
  if (shader.numLightProbes > 0) define("USE_LIGHT_PROBES");
  if (parameters.toneMapping !== T.NoToneMapping) define("TONE_MAPPING");
  const counts: Record<string, number> = {
    NUM_SUN_LIGHTS: shader.numSunLights,
    NUM_DIR_LIGHTS: shader.numDirLights,
    NUM_SPOT_LIGHTS: shader.numSpotLights,
    NUM_SPOT_LIGHT_MAPS: shader.numSpotLightMaps,
    NUM_RECT_AREA_LIGHTS: shader.numRectAreaLights,
    NUM_POINT_LIGHTS: shader.numPointLights,
    NUM_HEMI_LIGHTS: shader.numHemiLights,
    NUM_SUN_LIGHT_SHADOWS: shader.numSunLightShadows,
    NUM_DIR_LIGHT_SHADOWS: shader.numDirLightShadows,
    NUM_SPOT_LIGHT_SHADOWS: shader.numSpotLightShadows,
    NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS: shader.numSpotLightShadowsWithMaps,
    NUM_POINT_LIGHT_SHADOWS: shader.numPointLightShadows,
    NUM_LIGHT_PROBE_GRIDS: shader.numLightProbeGrids,
    NUM_CLIPPING_PLANES: shader.numClippingPlanes,
    NUM_CLIP_INTERSECTION: shader.numClipIntersection,
    NUM_SPOT_LIGHT_COORDS:
      shader.numSpotLightShadows + shader.numSpotLightMaps - shader.numSpotLightShadowsWithMaps,
    UNION_CLIPPING_PLANES: shader.numClippingPlanes - shader.numClipIntersection,
  };
  for (const [name, value] of Object.entries(counts)) define(name, value || 0);
  return macros;
}

function referenced(source: string, declaration: string, name: string) {
  return new RegExp(`\\b${name}\\b`).test(source.replace(declaration, ""));
}

interface Candidate {
  name: string;
  words: number | undefined;
}
interface Analysis {
  samplers: number;
  candidates: Candidate[];
}
function analyzeFragment(
  shader: T.WebGLProgramParametersWithUniforms,
  maxTextures: number,
): Analysis {
  const macros = initialMacros(shader);
  const source = preprocess(resolveIncludes(shader.fragmentShader), macros);
  const candidates: Candidate[] = [];
  for (const match of source.matchAll(blockPattern)) {
    const [declaration, name, body] = match;
    if (!nativeAngleBlockNamePattern.test(name)) continue;
    const fields = body
      .split(";")
      .map((field) => field.trim())
      .filter(Boolean);
    const field =
      fields.length === 1
        ? /^(?:(?:lowp|mediump|highp)\s+)?\w+\s+(\w+)\s*\[\s*([^\]]+)\s*\]$/.exec(fields[0])
        : null;
    if (!field || !referenced(source, declaration, field[1])) continue;
    const words = evaluateExpression(field[2], macros);
    candidates.push({ name, words });
  }
  const samplers = new Map<string, number>();
  let uncertainArray = false;
  let remaining = source;
  const samplerPattern = /\buniform\s+(?:(?:lowp|mediump|highp)\s+)?[iu]?sampler\w+\s+([^;]+);/g;
  for (const match of source.matchAll(samplerPattern)) {
    const declaration = match[0];
    remaining = remaining.replace(declaration, "");
    for (const declarator of match[1].split(",")) {
      const parsed = /^\s*(\w+)\s*(?:\[\s*([^\]]+)\s*\])?\s*$/.exec(declarator);
      if (!parsed) {
        uncertainArray = true;
        continue;
      }
      const count = parsed[2] === undefined ? 1 : evaluateExpression(parsed[2], macros);
      if (count === undefined || !Number.isInteger(count) || count < 0) uncertainArray = true;
      else if (new RegExp(`\\b${parsed[1]}\\b`).test(remaining))
        samplers.set(parsed[1], Math.max(samplers.get(parsed[1]) ?? 0, count));
    }
  }
  let samplerCount = [...samplers.values()].reduce((sum, count) => sum + count, 0);
  if (uncertainArray) samplerCount = Math.max(maxTextures, samplerCount);
  return { samplers: samplerCount, candidates };
}

/** Add std140 members only where required to keep ANGLE D3D11's sampler + SRV
 * register allocation within its fragment texture-unit table. The uploaded
 * groups always carry the optional trailing member. Smaller arrays are converted
 * first to minimize FXC's slow dynamic constant-buffer indexing cost. */
export function constrainNativeAngleSRVs(
  shader: T.WebGLProgramParametersWithUniforms,
  maxTextures = 16,
) {
  if (!Number.isInteger(maxTextures) || maxTextures < 1)
    throw new Error("Invalid native fragment SRV budget");
  const analysis = analyzeFragment(shader, maxTextures);
  const overflow = analysis.samplers + analysis.candidates.length - maxTextures;
  const selected =
    overflow > 0
      ? analysis.candidates
          .slice()
          .sort(
            (a, b) => (a.words ?? Number.MAX_SAFE_INTEGER) - (b.words ?? Number.MAX_SAFE_INTEGER),
          )
          .slice(0, Math.min(overflow, analysis.candidates.length))
      : [];
  const names = new Set(selected.map((candidate) => candidate.name));
  let replacements = 0;
  const pad = (source: string, count: boolean) =>
    source.replace(blockPattern, (declaration: string, name: string, body: string) => {
      if (!names.has(name)) return declaration;
      if (count) replacements++;
      return declaration.replace(body, `${body} vec4 ${name}Pad;`);
    });
  shader.fragmentShader = pad(shader.fragmentShader, true);
  // A block declared in both stages must match member for member, or the
  // program fails to link (Cache's environment field is used by both).
  shader.vertexShader = pad(shader.vertexShader, false);
  if (replacements !== names.size)
    throw new Error("Native ANGLE SRV guard could not update a uniform block declaration");
  return {
    samplerRegisters: analysis.samplers,
    structuredBufferBlocks: analysis.candidates.length - replacements,
    paddedBlocks: [...names],
  };
}

/** Chromium privacy settings can hide the backend. Analyze those programs too;
 * known Vulkan/Metal/GL backends retain their original declarations. Firefox on
 * Windows reports "Direct3D11" and is guarded. */
export function nativeAngleD3D11SRVGuardNeeded(rendererName: string) {
  return /d3d11|direct3d\s*11|renderer information unavailable|webkit webgl/i.test(rendererName);
}

/** One decision for every native transport that must avoid ANGLE D3D11 SRVs. */
export function nativeAngleD3D11Guarded(renderer: T.WebGLRenderer) {
  return nativeAngleD3D11SRVGuardNeeded(rendererDiagnostics(renderer.getContext()).name);
}

export function applyNativeAngleSRVBudget(root: T.Object3D, renderer: T.WebGLRenderer) {
  if (!nativeAngleD3D11Guarded(renderer)) return;
  const patched = new Set<T.Material>();
  root.traverse((object) => {
    if (!(object instanceof T.Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (patched.has(material)) continue;
      const groups = (material as T.Material & { uniformsGroups?: T.UniformsGroup[] })
        .uniformsGroups;
      if (
        !groups?.some((group) =>
          nativeAngleBlockNamePattern.test((group as T.UniformsGroup & { name: string }).name),
        )
      )
        continue;
      patched.add(material);
      const compile = material.onBeforeCompile.bind(material);
      const key = material.customProgramCacheKey();
      material.onBeforeCompile = (
        shader: T.WebGLProgramParametersWithUniforms,
        activeRenderer: T.WebGLRenderer,
      ) => {
        compile(shader, activeRenderer);
        constrainNativeAngleSRVs(shader, activeRenderer.capabilities.maxTextures);
      };
      material.customProgramCacheKey = () => `${key}:native-angle-srv-budget-v1`;
      material.needsUpdate = true;
    }
  });
}
