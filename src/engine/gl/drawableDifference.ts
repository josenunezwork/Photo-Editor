import { Framebuffer } from './framebuffer';
import { glBatchClean } from './glErrorPolicy';
import type { Program } from './program';
import type { FullscreenQuad } from './quad';
import type { Texture } from './texture';

const BLOCK = 8;

/** One flag per block, comparing native sampled components including hidden RGB. */
export const drawableDifferenceFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uBefore;
uniform sampler2D uAfter;
uniform vec4 uRect;
out vec4 outColor;

void main() {
  ivec2 origin = ivec2(uRect.xy) + ivec2(gl_FragCoord.xy) * ${BLOCK};
  ivec2 end = min(origin + ${BLOCK}, ivec2(uRect.zw));
  for (int y = origin.y; y < end.y; ++y) {
    for (int x = origin.x; x < end.x; ++x) {
      ivec2 p = ivec2(x, y);
      if (any(notEqual(floatBitsToUint(texelFetch(uBefore, p, 0)), floatBitsToUint(texelFetch(uAfter, p, 0))))) {
        outColor = vec4(1.0);
        return;
      }
    }
  }
  outColor = vec4(0.0);
}`;

export interface PendingDrawableDifference {
  pollReady(): boolean;
  /** Null means the comparison failed and the caller must retain Undo. */
  finishSync(): boolean | null;
  cancel(): void;
}

export function beginDrawableDifference(
  gl: WebGL2RenderingContext,
  quad: FullscreenQuad,
  program: Program,
  before: Texture,
  after: Texture,
  rect: { x: number; y: number; w: number; h: number },
): PendingDrawableDifference | null {
  const width = Math.ceil(rect.w / BLOCK);
  const height = Math.ceil(rect.h / BLOCK);
  const bytes = width * height * 4;
  const pack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  const packParameters = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS];
  const packValues = packParameters.map((parameter) => gl.getParameter(parameter) as number);
  const pbo = gl.createBuffer();
  if (!pbo) return null;
  let framebuffer: Framebuffer | null = null;
  let sync: WebGLSync | null = null;
  try {
    framebuffer = Framebuffer.create(gl, {
      width, height, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE,
    });
    framebuffer.bind();
    gl.disable(gl.SCISSOR_TEST);
    program.use();
    before.bind(0);
    after.bind(1);
    program.setUniform('uBefore', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAfter', { kind: 'sampler2D', value: 1 });
    program.setUniform('uRect', [rect.x, after.height - rect.y - rect.h, rect.x + rect.w, after.height - rect.y]);
    quad.drawFullscreen(program);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    for (const parameter of packParameters) gl.pixelStorei(parameter, parameter === gl.PACK_ALIGNMENT ? 4 : 0);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    if (glBatchClean(gl)) sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  } finally {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    packParameters.forEach((parameter, index) => gl.pixelStorei(parameter, packValues[index]!));
    framebuffer?.destroy();
    if (!sync) gl.deleteBuffer(pbo);
  }
  if (!sync) return null;
  const fence = sync;
  let settled = false;
  const cancel = () => {
    if (settled) return;
    settled = true;
    gl.deleteSync(fence);
    gl.deleteBuffer(pbo);
  };
  return {
    pollReady: () => gl.clientWaitSync(fence, 0, 0) !== gl.TIMEOUT_EXPIRED,
    finishSync: () => {
      if (settled) return null;
      const previousPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        if (gl.isContextLost()) return null;
        const flags = new Uint8Array(bytes);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, flags);
        if (!glBatchClean(gl) || gl.isContextLost()) return null;
        for (let index = 0; index < flags.length; index += 4) {
          if (flags[index] !== 0) return true;
        }
        return false;
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPack);
        cancel();
      }
    },
    cancel,
  };
}
