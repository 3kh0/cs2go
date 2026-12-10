import type * as T from "three";
import { nativeAngleBlockNamePattern, nativeAngleD3D11Guarded } from "./native-angle-srv-budget";

/** Development-only audit of linked programs against ANGLE D3D11's fragment
 * SRV table (see native-angle-srv-budget.ts). Load it behind
 * `import.meta.env.DEV` with a dynamic import so production omits it. */

// ANGLE's table size, independent of the MAX_TEXTURE_IMAGE_UNITS a backend reports.
const ANGLE_D3D11_FRAGMENT_SRVS = 16;
// ANGLE converts a block whose only member is an array this long or longer.
const STRUCTURED_BUFFER_MIN_ARRAY = 50;
const COMPLETION_STATUS_KHR = 0x91b1;

export interface SRVAudit {
  samplers: number;
  structuredBlocks: string[];
}

function samplerType(gl: WebGL2RenderingContext, type: number) {
  const types: number[] = [
    gl.SAMPLER_2D,
    gl.SAMPLER_3D,
    gl.SAMPLER_CUBE,
    gl.SAMPLER_2D_SHADOW,
    gl.SAMPLER_2D_ARRAY,
    gl.SAMPLER_2D_ARRAY_SHADOW,
    gl.SAMPLER_CUBE_SHADOW,
    gl.INT_SAMPLER_2D,
    gl.INT_SAMPLER_3D,
    gl.INT_SAMPLER_CUBE,
    gl.INT_SAMPLER_2D_ARRAY,
    gl.UNSIGNED_INT_SAMPLER_2D,
    gl.UNSIGNED_INT_SAMPLER_3D,
    gl.UNSIGNED_INT_SAMPLER_CUBE,
    gl.UNSIGNED_INT_SAMPLER_2D_ARRAY,
  ];
  return types.includes(type);
}

/** Count one linked program's fragment SRVs as ANGLE D3D11 would allocate them.
 * When the D3D11 guard isn't active on this backend, blocks it would pad are
 * left out, so the result answers "would D3D11 still overflow with the guard?". */
export function auditProgramSRVs(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  fragmentShader: WebGLShader,
  guardActive: boolean,
): SRVAudit {
  const source = (gl.getShaderSource(fragmentShader) ?? "").replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n\r]*/g,
    "",
  );
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  const indices = Array.from({ length: count }, (_, i) => i);
  const blockIndices = gl.getActiveUniforms(program, indices, gl.UNIFORM_BLOCK_INDEX) as number[];
  let samplers = 0;
  for (const index of indices) {
    if (blockIndices[index] !== -1) continue;
    const info = gl.getActiveUniform(program, index);
    if (!info || !samplerType(gl, info.type)) continue;
    const name = info.name.replace(/\[0\]$/, "");
    if (new RegExp(`\\b${name}\\b`).test(source)) samplers += info.size;
  }
  const structuredBlocks: string[] = [];
  const blocks = gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS) as number;
  for (let block = 0; block < blocks; block++) {
    if (
      !gl.getActiveUniformBlockParameter(
        program,
        block,
        gl.UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER,
      )
    )
      continue;
    const members = gl.getActiveUniformBlockParameter(
      program,
      block,
      gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES,
    ) as Uint32Array;
    if (members.length !== 1) continue;
    const size = gl.getActiveUniform(program, members[0])?.size ?? 0;
    if (size < STRUCTURED_BUFFER_MIN_ARRAY) continue;
    const name = gl.getActiveUniformBlockName(program, block) ?? `block ${block}`;
    if (!guardActive && nativeAngleBlockNamePattern.test(name)) continue;
    structuredBlocks.push(name);
  }
  return { samplers, structuredBlocks };
}

/** Warn once per program whose fragment samplers plus single-array uniform
 * blocks exceed 16. Polls `renderer.info.programs`, skipping programs that are
 * still compiling in parallel so the audit never forces a link to finish. */
export function watchNativeAngleSRVs(renderer: T.WebGLRenderer, label = "main") {
  const gl = renderer.getContext();
  if (!(gl instanceof WebGL2RenderingContext)) return;
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const guardActive = nativeAngleD3D11Guarded(renderer);
  const seen = new WeakSet<object>();
  const audit = () => {
    if (gl.isContextLost()) return;
    for (const entry of renderer.info.programs ?? []) {
      if (seen.has(entry)) continue;
      const program = entry.program as WebGLProgram;
      if (parallel && !gl.getProgramParameter(program, COMPLETION_STATUS_KHR)) continue;
      seen.add(entry);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) continue;
      const result = auditProgramSRVs(gl, program, entry.fragmentShader, guardActive);
      const total = result.samplers + result.structuredBlocks.length;
      if (total <= ANGLE_D3D11_FRAGMENT_SRVS) continue;
      console.warn(
        `[${label}] Program "${entry.name}" needs ${total} fragment SRVs on ANGLE D3D11 ` +
          `(${result.samplers} samplers + single-array blocks ${result.structuredBlocks.join(", ")}); ` +
          `more than ${ANGLE_D3D11_FRAGMENT_SRVS} crashes the GPU process. ` +
          `Add a second member to a block or route it through applyNativeAngleSRVBudget.`,
      );
    }
  };
  setInterval(audit, 1000);
}
