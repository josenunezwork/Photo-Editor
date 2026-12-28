
import { isStillThere, rememberedParameter } from './rememberedGlState';

/**
 * Shared GPU RGBA16F -> packed binary16 (`RGBA32UI` + `packHalf2x16`) packer.
 *
 * WebGL2 only guarantees `RGBA/FLOAT` readback for `RGBA16F` framebuffers; on
 * ANGLE (Metal/D3D11) `IMPLEMENTATION_COLOR_READ_TYPE` is `FLOAT`, which forces
 * 2x DMA (16 B/px) and main-thread float32-to-half conversion. Packing two
 * RGBA16F texels into one `uvec4` (`RGBA32UI`, 16 B per 2 px = 8 B/px) on the
 * GPU halves readback bandwidth and eliminates CPU conversion.
 */

/** Upper bound for the reused strip FBO (8 MiB), matching `CONVERSION_STRIP_BYTES`. */
export const MAX_HALF_PACK_STRIP_BYTES = 8_388_608;

export interface CachedHalfPacker {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  uSourceLoc: WebGLUniformLocation | null;
  uSrcOriginLoc: WebGLUniformLocation | null;
  uDstOriginLoc: WebGLUniformLocation | null;
  uSrcMaxXLoc: WebGLUniformLocation | null;
  /** Reused by tile-pair / tile-atlas readbacks (`rawTextureTileSnapshot.ts`). */
  atlasTexture: WebGLTexture | null;
  atlasFramebuffer: WebGLFramebuffer | null;
  packedWidth: number;
  height: number;
  /** Reused by bounded strip readbacks (`rawTextureSnapshot.ts`); capped at `MAX_HALF_PACK_STRIP_BYTES`. */
  stripTexture: WebGLTexture | null;
  stripFramebuffer: WebGLFramebuffer | null;
  stripPackedWidth: number;
  stripHeight: number;
}

const cachedHalfPackers = new WeakMap<WebGL2RenderingContext, CachedHalfPacker>();

const IS_LITTLE_ENDIAN = new Uint16Array(new Uint32Array([0x0001_0002]).buffer)[0] === 0x0002;

export const HALF_PACK_VERTEX_GLSL = `#version 300 es
void main() {
  float x = (gl_VertexID == 1) ? 3.0 : -1.0;
  float y = (gl_VertexID == 2) ? 3.0 : -1.0;
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;

export const HALF_PACK_FRAGMENT_GLSL = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform ivec2 uSrcOrigin;
uniform ivec2 uDstOrigin;
uniform int uSrcMaxX;
out uvec4 outPacked;
// Exact binary16 bits of a value that came from an RGBA16F texel. packHalf2x16 is not exact for
// non-finite inputs on every implementation (Inf -> NaN, NaN payloads canonicalised, and a NaN lane
// can corrupt its finite partner), so non-finite values are converted from their float32 bits and
// finite values go through packHalf2x16 one lane at a time.
// NaN payload and sign bits carry no image meaning, so on drivers whose floatBitsToUint canonicalises
// NaN (ANGLE Metal) every NaN restores as 0x7e00; that is accepted. Finite, +-0, +-Inf and denormals
// stay exact everywhere.
uint halfBitsOf(float v) {
  uint b = floatBitsToUint(v);
  if ((b & 0x7f800000u) == 0x7f800000u) {
    uint m = b & 0x7fffffu;
    uint hm = m >> 13;
    if (m != 0u && hm == 0u) hm = 0x200u;
    return ((b >> 16) & 0x8000u) | 0x7c00u | hm;
  }
  return packHalf2x16(vec2(v, 0.0)) & 0xffffu;
}
uint packTwo(float a, float b) {
  return halfBitsOf(a) | (halfBitsOf(b) << 16);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) - uDstOrigin;
  int sx0 = uSrcOrigin.x + p.x * 2;
  int sx1 = min(uSrcMaxX, sx0 + 1);
  int sy = uSrcOrigin.y + p.y;
  vec4 c0 = texelFetch(uSource, ivec2(sx0, sy), 0);
  vec4 c1 = texelFetch(uSource, ivec2(sx1, sy), 0);
  outPacked = uvec4(packTwo(c0.r, c0.g), packTwo(c0.b, c0.a), packTwo(c1.r, c1.g), packTwo(c1.b, c1.a));
}
`;

function hasHalfPackProgramCapabilities(gl: WebGL2RenderingContext): boolean {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  return (
    IS_LITTLE_ENDIAN
    && typeof maybeGl.createProgram === 'function'
    && typeof maybeGl.createShader === 'function'
    && typeof maybeGl.shaderSource === 'function'
    && typeof maybeGl.compileShader === 'function'
    && typeof maybeGl.attachShader === 'function'
    && typeof maybeGl.linkProgram === 'function'
    && typeof maybeGl.deleteShader === 'function'
    && typeof maybeGl.getProgramParameter === 'function'
    && typeof maybeGl.deleteProgram === 'function'
    && typeof maybeGl.getUniformLocation === 'function'
    && typeof maybeGl.createVertexArray === 'function'
    && typeof maybeGl.deleteVertexArray === 'function'
    && typeof maybeGl.createTexture === 'function'
    && typeof maybeGl.deleteTexture === 'function'
    && typeof maybeGl.bindTexture === 'function'
    && typeof maybeGl.texParameteri === 'function'
    && typeof maybeGl.texImage2D === 'function'
    && typeof maybeGl.createFramebuffer === 'function'
    && typeof maybeGl.deleteFramebuffer === 'function'
    && typeof maybeGl.bindFramebuffer === 'function'
    && typeof maybeGl.framebufferTexture2D === 'function'
    && typeof maybeGl.checkFramebufferStatus === 'function'
    && maybeGl.VERTEX_SHADER !== undefined
    && maybeGl.FRAGMENT_SHADER !== undefined
    && maybeGl.LINK_STATUS !== undefined
    && maybeGl.RGBA32UI !== undefined
    && maybeGl.RGBA_INTEGER !== undefined
    && maybeGl.UNSIGNED_INT !== undefined
    && maybeGl.DRAW_FRAMEBUFFER !== undefined
    && maybeGl.COLOR_ATTACHMENT0 !== undefined
    && maybeGl.FRAMEBUFFER_COMPLETE !== undefined
    && maybeGl.TEXTURE_2D !== undefined
    && maybeGl.TEXTURE_MIN_FILTER !== undefined
    && maybeGl.TEXTURE_MAG_FILTER !== undefined
    && maybeGl.TEXTURE_WRAP_S !== undefined
    && maybeGl.TEXTURE_WRAP_T !== undefined
    && maybeGl.NEAREST !== undefined
    && maybeGl.CLAMP_TO_EDGE !== undefined
  );
}

function hasHalfPackRenderCapabilities(gl: WebGL2RenderingContext): boolean {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  return (
    hasHalfPackProgramCapabilities(gl)
    && typeof maybeGl.useProgram === 'function'
    && typeof maybeGl.bindVertexArray === 'function'
    && typeof maybeGl.activeTexture === 'function'
    && typeof maybeGl.uniform1i === 'function'
    && typeof maybeGl.uniform2i === 'function'
    && typeof maybeGl.viewport === 'function'
    && typeof maybeGl.scissor === 'function'
    && typeof maybeGl.enable === 'function'
    && typeof maybeGl.disable === 'function'
    && typeof maybeGl.isEnabled === 'function'
    && typeof maybeGl.drawArrays === 'function'
    && maybeGl.TEXTURE0 !== undefined
    && maybeGl.TRIANGLES !== undefined
    && maybeGl.SCISSOR_TEST !== undefined
    && maybeGl.BLEND !== undefined
    && maybeGl.CURRENT_PROGRAM !== undefined
    && maybeGl.VERTEX_ARRAY_BINDING !== undefined
    && maybeGl.SCISSOR_BOX !== undefined
    && maybeGl.VIEWPORT !== undefined
    && maybeGl.ACTIVE_TEXTURE !== undefined
    && maybeGl.TEXTURE_BINDING_2D !== undefined
  );
}

export function releaseHalfPacker(gl: WebGL2RenderingContext): void {
  const packer = cachedHalfPackers.get(gl);
  if (!packer) return;
  cachedHalfPackers.delete(gl);
  try {
    if (packer.atlasFramebuffer) gl.deleteFramebuffer(packer.atlasFramebuffer);
    if (packer.atlasTexture) gl.deleteTexture(packer.atlasTexture);
    if (packer.stripFramebuffer) gl.deleteFramebuffer(packer.stripFramebuffer);
    if (packer.stripTexture) gl.deleteTexture(packer.stripTexture);
    gl.deleteVertexArray(packer.vao);
    gl.deleteProgram(packer.program);
  } catch {
    // Ignore cleanup errors on lost contexts.
  }
}

function acquireOrCreatePacker(gl: WebGL2RenderingContext): CachedHalfPacker | null {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if ((typeof maybeGl.isContextLost === 'function' && gl.isContextLost()) || !hasHalfPackProgramCapabilities(gl)) {
    return null;
  }
  let packer = cachedHalfPackers.get(gl);
  if (packer && typeof maybeGl.isProgram === 'function' && !isStillThere(gl, packer.program, () => gl.isProgram(packer!.program))) {
    // The handles belong to a previous context generation (context restore). Deleting them on the
    // restored context raises INVALID_OPERATION, so just forget them; the old objects died with it.
    cachedHalfPackers.delete(gl);
    packer = undefined;
  }
  if (!packer) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const prog = gl.createProgram();
    const vao = gl.createVertexArray();
    if (!vs || !fs || !prog || !vao) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (prog) gl.deleteProgram(prog);
      if (vao) gl.deleteVertexArray(vao);
      return null;
    }
    gl.shaderSource(vs, HALF_PACK_VERTEX_GLSL);
    gl.compileShader(vs);
    gl.shaderSource(fs, HALF_PACK_FRAGMENT_GLSL);
    gl.compileShader(fs);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      return null;
    }
    packer = {
      program: prog,
      vao,
      uSourceLoc: gl.getUniformLocation(prog, 'uSource'),
      uSrcOriginLoc: gl.getUniformLocation(prog, 'uSrcOrigin'),
      uDstOriginLoc: gl.getUniformLocation(prog, 'uDstOrigin'),
      uSrcMaxXLoc: gl.getUniformLocation(prog, 'uSrcMaxX'),
      atlasTexture: null,
      atlasFramebuffer: null,
      packedWidth: 0,
      height: 0,
      stripTexture: null,
      stripFramebuffer: null,
      stripPackedWidth: 0,
      stripHeight: 0,
    };
    cachedHalfPackers.set(gl, packer);
  }
  return packer;
}

function createIntegerRenderTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): { texture: WebGLTexture; framebuffer: WebGLFramebuffer } | null {
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) {
    if (fbo) gl.deleteFramebuffer(fbo);
    if (tex) gl.deleteTexture(tex);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, width, height, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return null;
  }
  return { texture: tex, framebuffer: fbo };
}

function isTargetHandleValid(
  gl: WebGL2RenderingContext,
  texture: WebGLTexture | null,
  framebuffer: WebGLFramebuffer | null,
): boolean {
  if (!texture || !framebuffer) return false;
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (typeof maybeGl.isTexture === 'function' && !isStillThere(gl, texture, () => gl.isTexture(texture))) return false;
  if (typeof maybeGl.isFramebuffer === 'function' && !isStillThere(gl, framebuffer, () => gl.isFramebuffer(framebuffer))) return false;
  return true;
}

/**
 * Acquires the shared half-packer and ensures its tile-atlas target is at least
 * `(packedWidth, height)`. Callers using the tile atlas save/restore texture
 * and framebuffer bindings around the capture.
 */
export function acquireHalfPacker(
  gl: WebGL2RenderingContext,
  packedWidth: number,
  height: number,
): CachedHalfPacker | null {
  const packer = acquireOrCreatePacker(gl);
  if (!packer) return null;

  const valid = isTargetHandleValid(gl, packer.atlasTexture, packer.atlasFramebuffer);
  if (!valid || packer.packedWidth < packedWidth || packer.height < height) {
    const nextW = valid ? Math.max(packer.packedWidth, packedWidth) : packedWidth;
    const nextH = valid ? Math.max(packer.height, height) : height;
    if (packer.atlasFramebuffer) gl.deleteFramebuffer(packer.atlasFramebuffer);
    if (packer.atlasTexture) gl.deleteTexture(packer.atlasTexture);
    const created = createIntegerRenderTarget(gl, nextW, nextH);
    if (!created) {
      packer.atlasTexture = null;
      packer.atlasFramebuffer = null;
      packer.packedWidth = 0;
      packer.height = 0;
      return null;
    }
    packer.atlasTexture = created.texture;
    packer.atlasFramebuffer = created.framebuffer;
    packer.packedWidth = nextW;
    packer.height = nextH;
  }
  return packer;
}

/**
 * Acquires the shared half-packer and ensures its dedicated strip FBO can hold
 * `(packedWidth, height)` without growing past `maxStripBytes` (8 MiB default).
 * Preserves active texture, unit-0 texture binding, and draw framebuffer.
 */
export function acquireHalfPackStrip(
  gl: WebGL2RenderingContext,
  packedWidth: number,
  height: number,
  maxStripBytes = MAX_HALF_PACK_STRIP_BYTES,
): CachedHalfPacker | null {
  if (packedWidth <= 0 || height <= 0 || !hasHalfPackRenderCapabilities(gl)) {
    return null;
  }
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  const maxTexSize = maybeGl.MAX_TEXTURE_SIZE !== undefined
    ? (gl.getParameter(maybeGl.MAX_TEXTURE_SIZE) as number)
    : 0;
  if (Number.isFinite(maxTexSize) && maxTexSize > 0 && (packedWidth > maxTexSize || height > maxTexSize)) {
    return null;
  }

  const packer = acquireOrCreatePacker(gl);
  if (!packer) return null;

  const valid = isTargetHandleValid(gl, packer.stripTexture, packer.stripFramebuffer);
  if (valid && packer.stripPackedWidth >= packedWidth && packer.stripHeight >= height) {
    return packer;
  }

  let nextW = packedWidth;
  let nextH = height;
  if (valid) {
    const growW = Math.max(packer.stripPackedWidth, packedWidth);
    const growH = Math.max(packer.stripHeight, height);
    const withinBudget = growW * growH * 16 <= maxStripBytes;
    const withinTexLimit = !(Number.isFinite(maxTexSize) && maxTexSize > 0) || (growW <= maxTexSize && growH <= maxTexSize);
    if (withinBudget && withinTexLimit) {
      nextW = growW;
      nextH = growH;
    }
  }

  const prevDrawFbo = gl.getParameter(
    maybeGl.DRAW_FRAMEBUFFER_BINDING ?? gl.FRAMEBUFFER_BINDING,
  ) as WebGLFramebuffer | null;
  const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  gl.activeTexture(gl.TEXTURE0);
  const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  try {
    if (packer.stripFramebuffer) gl.deleteFramebuffer(packer.stripFramebuffer);
    if (packer.stripTexture) gl.deleteTexture(packer.stripTexture);
    const created = createIntegerRenderTarget(gl, nextW, nextH);
    if (!created) {
      packer.stripTexture = null;
      packer.stripFramebuffer = null;
      packer.stripPackedWidth = 0;
      packer.stripHeight = 0;
      return null;
    }
    packer.stripTexture = created.texture;
    packer.stripFramebuffer = created.framebuffer;
    packer.stripPackedWidth = nextW;
    packer.stripHeight = nextH;
    return packer;
  } finally {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActive);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);
  }
}

export type DrawHalfPackedStripFn = (
  srcX: number,
  srcY: number,
  width: number,
  rows: number,
  packedWidth: number,
) => void;

/**
 * Sets up the shared half-pack shader and binds `packer.stripFramebuffer` as
 * `gl.FRAMEBUFFER` (both draw and read) for `body`, then restores every touched
 * WebGL state bit in `finally`.
 */
export function withHalfPackStripPass<T>(
  gl: WebGL2RenderingContext,
  packer: CachedHalfPacker,
  sourceHandle: WebGLTexture,
  body: (drawStrip: DrawHalfPackedStripFn) => T,
): T {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  const prevDrawFbo = gl.getParameter(
    maybeGl.DRAW_FRAMEBUFFER_BINDING ?? gl.FRAMEBUFFER_BINDING,
  ) as WebGLFramebuffer | null;
  const prevReadFbo = maybeGl.READ_FRAMEBUFFER_BINDING !== undefined
    ? (gl.getParameter(maybeGl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null)
    : prevDrawFbo;
  const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  const prevViewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const prevScissorBox = rememberedParameter(gl, gl.SCISSOR_BOX) as Int32Array;
  const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
  const prevBlend = gl.isEnabled(gl.BLEND);
  const prevCull = maybeGl.CULL_FACE !== undefined ? gl.isEnabled(maybeGl.CULL_FACE) : false;
  const prevColorMask = maybeGl.COLOR_WRITEMASK !== undefined && typeof maybeGl.colorMask === 'function'
    ? (rememberedParameter(gl, maybeGl.COLOR_WRITEMASK) as readonly [boolean, boolean, boolean, boolean] | null)
    : null;
  const needsColorMaskReset = prevColorMask !== null
    && (!prevColorMask[0] || !prevColorMask[1] || !prevColorMask[2] || !prevColorMask[3]);
  const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  gl.activeTexture(gl.TEXTURE0);
  const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;

  try {
    if (prevBlend) gl.disable(gl.BLEND);
    if (prevCull && maybeGl.CULL_FACE !== undefined) gl.disable(maybeGl.CULL_FACE);
    if (needsColorMaskReset) gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, packer.stripFramebuffer);
    gl.enable(gl.SCISSOR_TEST);
    gl.useProgram(packer.program);
    gl.bindVertexArray(packer.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sourceHandle);
    if (packer.uSourceLoc !== null) gl.uniform1i(packer.uSourceLoc, 0);
    if (packer.uDstOriginLoc !== null) gl.uniform2i(packer.uDstOriginLoc, 0, 0);

    const drawStrip: DrawHalfPackedStripFn = (srcX, srcY, width, rows, packedWidth) => {
      gl.viewport(0, 0, packedWidth, rows);
      gl.scissor(0, 0, packedWidth, rows);
      if (packer.uSrcOriginLoc !== null) gl.uniform2i(packer.uSrcOriginLoc, srcX, srcY);
      if (packer.uSrcMaxXLoc !== null) gl.uniform1i(packer.uSrcMaxXLoc, srcX + width - 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    return body(drawStrip);
  } finally {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActive);
    if (needsColorMaskReset && prevColorMask) {
      gl.colorMask(prevColorMask[0], prevColorMask[1], prevColorMask[2], prevColorMask[3]);
    }
    if (prevCull && maybeGl.CULL_FACE !== undefined) gl.enable(maybeGl.CULL_FACE);
    if (prevBlend) gl.enable(gl.BLEND);
    gl.scissor(
      prevScissorBox[0] ?? 0,
      prevScissorBox[1] ?? 0,
      prevScissorBox[2] ?? 0,
      prevScissorBox[3] ?? 0,
    );
    if (prevScissor) gl.enable(gl.SCISSOR_TEST);
    else gl.disable(gl.SCISSOR_TEST);
    gl.viewport(
      prevViewport[0] ?? 0,
      prevViewport[1] ?? 0,
      prevViewport[2] ?? 1,
      prevViewport[3] ?? 1,
    );
    gl.bindVertexArray(prevVao);
    gl.useProgram(prevProgram);
    if (maybeGl.READ_FRAMEBUFFER !== undefined && maybeGl.DRAW_FRAMEBUFFER !== undefined) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevReadFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevDrawFbo);
    }
  }
}

/**
 * Copies `rows` half-packed rows of `width` RGBA16F pixels from a padded
 * `packedWidth * 8`-element stride (`Uint16Array` view over `RGBA32UI` output)
 * into tightly packed `targetU16` starting at row `dstRowOffset`.
 */
export function unpackHalfPackedRows(
  srcU16: Uint16Array,
  targetU16: Uint16Array,
  dstRowOffset: number,
  rows: number,
  width: number,
  packedWidth: number,
): void {
  const rowValues = width * 4;
  const packedRowValues = packedWidth * 8;
  for (let row = 0; row < rows; row += 1) {
    const srcStart = row * packedRowValues;
    targetU16.set(srcU16.subarray(srcStart, srcStart + rowValues), (dstRowOffset + row) * rowValues);
  }
}

export function warmHalfPacker(gl: WebGL2RenderingContext): void {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (
    typeof maybeGl.getParameter !== 'function'
    || typeof maybeGl.bindFramebuffer !== 'function'
    || typeof maybeGl.bindTexture !== 'function'
    || maybeGl.FRAMEBUFFER_BINDING === undefined
    || maybeGl.DRAW_FRAMEBUFFER === undefined
    || maybeGl.TEXTURE_BINDING_2D === undefined
    || maybeGl.TEXTURE_2D === undefined
  ) {
    return;
  }
  const prevDrawFbo = gl.getParameter(
    maybeGl.DRAW_FRAMEBUFFER_BINDING ?? gl.FRAMEBUFFER_BINDING,
  ) as WebGLFramebuffer | null;
  const prevActive = maybeGl.ACTIVE_TEXTURE !== undefined ? (gl.getParameter(maybeGl.ACTIVE_TEXTURE) as number) : null;
  if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
    gl.activeTexture(maybeGl.TEXTURE0);
  }
  const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  try {
    acquireHalfPacker(gl, 256, 512);
  } catch {
    // Best-effort warmup; fallback readback paths remain available.
  } finally {
    if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(maybeGl.TEXTURE0);
    }
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(prevActive);
    }
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);
  }
}
