import { checkedRgba16BufferByteLength, checkedRgba8BufferByteLength } from '@/lib/dimensions';

import { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { Texture } from './gl/texture';
import { colorManagementGLSL, fullscreenVertexShader } from './shaders/common';

export interface ReadbackPixels {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Deep-color readback: sRGB-encoded 16-bit RGBA (IMP19 Lane B, ADR 0017). */
export interface ReadbackPixels16 {
  width: number;
  height: number;
  data: Uint16Array;
}

const thumbnailFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform int uMaskOnly;
uniform int uExact;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  // Exact-size reads must not inherit the viewport's texture filtering.
  ivec2 texel = ivec2(gl_FragCoord.xy);
  texel.y = textureSize(uSource, 0).y - 1 - texel.y;
  vec4 source = uExact == 1 ? texelFetch(uSource, texel, 0) : texture(uSource, vec2(vUv.x, 1.0 - vUv.y));
  outColor = uMaskOnly == 1
    ? vec4(vec3(source.r), 1.0)
    : vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);
}
`;

// A one-pixel sibling of the thumbnail path.  The inspector deliberately
// samples through the same linear-to-sRGB shader as every other compositor
// readback; reading a native texture directly and encoding it in TypeScript
// would create a second, drift-prone colour path.
const pixelSampleFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uSource;
uniform vec2 uPoint;
uniform vec2 uSourceSize;
uniform int uMaskOnly;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  ivec2 texel = ivec2(uPoint);
  texel.y = int(uSourceSize.y) - 1 - texel.y;
  vec4 source = texelFetch(uSource, texel, 0);
  outColor = uMaskOnly == 1
    ? vec4(vec3(source.r), 1.0)
    : vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);
}
`;

// Renders only an explicit top-left source rectangle into a tightly packed
// target. This is intentionally a sibling of the canonical sRGB thumbnail
// path: regional destructive tools must not allocate a document-sized CPU
// buffer merely to inspect or verify their bounded upload.
const regionSampleFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uOrigin;
uniform vec2 uRegionSize;
uniform vec2 uSourceSize;
uniform int uMaskOnly;
uniform vec2 uTargetOrigin;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  ivec2 texel = ivec2(uOrigin) + ivec2(gl_FragCoord.xy - uTargetOrigin);
  texel.y = int(uSourceSize.y) - 1 - texel.y;
  vec4 source = texelFetch(uSource, texel, 0);
  outColor = uMaskOnly == 1
    ? vec4(vec3(source.r), 1.0)
    : vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);
}
`;

// Exhaustive GPU texel-by-texel round-trip verification for async checked layer
// and mask installs. Each output fragment inspects an 8x8 block of source texels
// so Keep never stalls on a document-sized synchronous CPU readPixels + byte scan.
const rgba8MatchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uInstalled;
uniform sampler2D uUpload;
uniform vec2 uSize;
uniform int uMaskAlpha8;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  ivec2 size = ivec2(uSize);
  ivec2 base = ivec2(gl_FragCoord.xy) * 8;
  float ok = 1.0;
  for (int dy = 0; dy < 8; dy += 1) {
    int y = base.y + dy;
    if (y >= size.y) continue;
    int installedY = size.y - 1 - y;
    for (int dx = 0; dx < 8; dx += 1) {
      int x = base.x + dx;
      if (x >= size.x) continue;
      if (uMaskAlpha8 == 1) {
        float exp255 = floor(texelFetch(uUpload, ivec2(x, y), 0).r * 255.0 + 0.5);
        vec4 act255 = floor(texelFetch(uInstalled, ivec2(x, installedY), 0) * 255.0 + 0.5);
        vec4 diff = abs(act255 - vec4(exp255, exp255, exp255, 255.0));
        if (max(max(diff.r, diff.g), max(diff.b, diff.a)) >= 0.49) {
          ok = 0.0;
        }
      } else {
        vec4 expected = texelFetch(uUpload, ivec2(x, y), 0);
        vec4 actualLin = texelFetch(uInstalled, ivec2(x, installedY), 0);
        vec4 actualSrgb = vec4(linear_to_srgb(clamp(actualLin.rgb, 0.0, 1.0)), clamp(actualLin.a, 0.0, 1.0));
        vec4 exp255 = floor(expected * 255.0 + 0.5);
        vec4 diff = abs(actualSrgb * 255.0 - exp255);
        if (max(max(diff.r, diff.g), max(diff.b, diff.a)) >= 0.49) {
          ok = 0.0;
        }
      }
    }
  }
  outColor = vec4(ok, ok, ok, 1.0);
}
`;

const matchReduceFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uSource;
uniform vec2 uSize;
out vec4 outColor;
void main() {
  ivec2 size = ivec2(uSize);
  ivec2 base = ivec2(gl_FragCoord.xy) * 8;
  float ok = 1.0;
  for (int dy = 0; dy < 8; dy += 1) {
    int y = base.y + dy;
    if (y >= size.y) continue;
    for (int dx = 0; dx < 8; dx += 1) {
      int x = base.x + dx;
      if (x >= size.x) continue;
      ok = min(ok, texelFetch(uSource, ivec2(x, y), 0).r);
    }
  }
  outColor = vec4(ok, ok, ok, 1.0);
}
`;

// Compares native texel bit-patterns directly on the GPU so checked stroke
// backups neither stall on multi-hundred-MB float readbacks nor trip the
// CPU recovery-snapshot byte ceiling on high-megapixel drawables.
const nativeBitExactMatchFragmentShader = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform sampler2D uDestination;
uniform vec2 uSize;
out vec4 outColor;
void main() {
  ivec2 size = ivec2(uSize);
  ivec2 base = ivec2(gl_FragCoord.xy) * 8;
  float ok = 1.0;
  for (int dy = 0; dy < 8; dy += 1) {
    int y = base.y + dy;
    if (y >= size.y) continue;
    for (int dx = 0; dx < 8; dx += 1) {
      int x = base.x + dx;
      if (x >= size.x) continue;
      uvec4 a = floatBitsToUint(texelFetch(uSource, ivec2(x, y), 0));
      uvec4 b = floatBitsToUint(texelFetch(uDestination, ivec2(x, y), 0));
      if (any(notEqual(a, b))) {
        ok = 0.0;
      }
    }
  }
  outColor = vec4(ok, ok, ok, 1.0);
}
`;

export interface PendingPboRead {
  pbo: WebGLBuffer;
  sync: WebGLSync;
  byteLength: number;
}

function encodeThumbnailDataUrl(pixels: Uint8ClampedArray, width: number, height: number): string | null {
  const flipped = new Uint8ClampedArray(pixels.length);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y += 1) {
    flipped.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), (height - 1 - y) * rowBytes);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(flipped, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

function waitGpuFenceAsync(
  gl: WebGL2RenderingContext,
  sync: WebGLSync,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const poll = () => {
      if (signal?.aborted || gl.isContextLost()) {
        resolve(false);
        return;
      }
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        resolve(true);
        return;
      }
      if (status === gl.WAIT_FAILED) {
        resolve(false);
        return;
      }
      setTimeout(poll, 2);
    };
    poll();
  });
}

/** Owns the incidental GPU-to-CPU and Canvas2D encoding boundary. */
export class CompositorReadback {
  private readonly thumbnailProgram: Program;
  private readonly pixelSampleProgram: Program;
  private readonly regionSampleProgram: Program;
  private rgba8MatchProgram: Program | null = null;
  private nativeBitExactMatchProgram: Program | null = null;
  private matchReduceProgram: Program | null = null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly quad: FullscreenQuad,
  ) {
    this.thumbnailProgram = new Program(gl, fullscreenVertexShader, thumbnailFragmentShader);
    this.pixelSampleProgram = new Program(gl, fullscreenVertexShader, pixelSampleFragmentShader);
    this.regionSampleProgram = new Program(gl, fullscreenVertexShader, regionSampleFragmentShader);
  }

  dispose(): void {
    this.thumbnailProgram.destroy();
    this.pixelSampleProgram.destroy();
    this.regionSampleProgram.destroy();
    this.rgba8MatchProgram?.destroy();
    this.rgba8MatchProgram = null;
    this.nativeBitExactMatchProgram?.destroy();
    this.nativeBitExactMatchProgram = null;
    this.matchReduceProgram?.destroy();
    this.matchReduceProgram = null;
  }

  readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {
    const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Readback image'));
    this.withGlState(() => {
      this.assertNoGlError('before texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      const target = Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderThumbnail(texture, maskOnly, width === texture.width && height === texture.height);
        this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data);
        this.assertNoGlError('during texture readback');
      } finally {
        target.destroy();
      }
    });
    return { width, height, data };
  }

  /**
   * Asynchronous banded PBO + fenceSync sibling of {@link readTextureSrgb}.
   * Submits bounded-height sRGB strips into PIXEL_PACK_BUFFERs with a single GPU
   * completion fence, then copies completed strips on budgeted slices so reading
   * 24–50 MP layers or composites never stalls the main thread.
   */
  async readTextureSrgbAsync(
    texture: Texture,
    width: number,
    height: number,
    maskOnly: boolean,
    signal?: AbortSignal,
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted) return null;
    const byteLength = checkedRgba8BufferByteLength(width, height, 'Readback image');
    const gl = this.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      return this.readTextureSrgb(texture, width, height, maskOnly);
    }

    const pbos: Array<{ pbo: WebGLBuffer | null; byteOffset: number; byteLength: number }> = [];
    let sync: WebGLSync | null = null;
    try {
      const exactSize = width === texture.width && height === texture.height;
      const rowBytes = width * 4;
      const maxStripRows = exactSize
        ? Math.max(1, Math.min(height, Math.floor(33_554_432 / Math.max(4, rowBytes))))
        : height;

      this.withGlState(() => {
        this.assertNoGlError('before async texture readback');
        gl.disable(gl.SCISSOR_TEST);
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const target = Framebuffer.create(gl, {
          width,
          height: maxStripRows,
          internalFormat: gl.RGBA8,
          format: gl.RGBA,
          type: gl.UNSIGNED_BYTE,
          filter: gl.NEAREST,
          wrap: gl.CLAMP_TO_EDGE,
        });
        try {
          if (exactSize) {
            for (let stripY = 0; stripY < height; stripY += maxStripRows) {
              const rows = Math.min(maxStripRows, height - stripY);
              const stripBytes = rows * rowBytes;
              target.bind();
              gl.viewport(0, 0, width, rows);
              this.renderRegionSample(texture, 0, stripY, width, rows, width, height, maskOnly);
              const pbo = gl.createBuffer();
              if (!pbo) throw new Error('Unable to create PIXEL_PACK_BUFFER.');
              pbos.push({ pbo, byteOffset: stripY * rowBytes, byteLength: stripBytes });
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
              gl.bufferData(gl.PIXEL_PACK_BUFFER, stripBytes, gl.STREAM_READ);
              gl.readPixels(0, 0, width, rows, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            }
          } else {
            target.bind();
            this.renderThumbnail(texture, maskOnly, false);
            const pbo = gl.createBuffer();
            if (!pbo) throw new Error('Unable to create PIXEL_PACK_BUFFER.');
            pbos.push({ pbo, byteOffset: 0, byteLength });
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
            gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          }

          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (!sync) throw new Error('Unable to create GPU fence sync.');
          gl.flush();
          this.assertNoGlError('during async texture readback submission');
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          target.destroy();
        }
      });

      const signaled = await waitGpuFenceAsync(gl, sync!, signal);
      if (!signaled || signal?.aborted || gl.isContextLost()) {
        return null;
      }

      const data = new Uint8Array(byteLength);
      let sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;

      for (let index = 0; index < pbos.length; index += 1) {
        const entry = pbos[index]!;
        if (!entry.pbo) continue;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        try {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, entry.pbo);
          gl.getBufferSubData(
            gl.PIXEL_PACK_BUFFER,
            0,
            data.subarray(entry.byteOffset, entry.byteOffset + entry.byteLength),
          );
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
          entry.pbo = null;
        }

        const now = typeof performance !== 'undefined' ? performance.now() : 0;
        if (index + 1 < pbos.length && now - sliceStart > 24) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          if (signal?.aborted || gl.isContextLost()) {
            return null;
          }
          sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;
        }
      }

      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        return null;
      }
      return { width, height, data };
    } catch {
      return null;
    } finally {
      if (sync) {
        try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      }
      for (const entry of pbos) {
        if (entry.pbo) {
          try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
          entry.pbo = null;
        }
      }
    }
  }

  /**
   * Reads an in-bounds top-left source region through the same sRGB path as a
   * full readback. The output is tightly packed and allocation-bounded by
   * `rect.w × rect.h`; callers cannot accidentally obtain a whole document.
   */
  readTextureRegionSrgb(
    texture: Texture,
    sourceWidth: number,
    sourceHeight: number,
    rect: { x: number; y: number; w: number; h: number },
    maskOnly = false,
  ): ReadbackPixels | null {
    const x = Math.floor(rect.x);
    const y = Math.floor(rect.y);
    const width = Math.ceil(rect.w);
    const height = Math.ceil(rect.h);
    if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight)
      || sourceWidth <= 0 || sourceHeight <= 0 || texture.width !== sourceWidth || texture.height !== sourceHeight
      || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > sourceWidth || y + height > sourceHeight) {
      return null;
    }
    const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Regional readback image'));
    this.withGlState(() => {
      this.assertNoGlError('before regional texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      const target = Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderRegionSample(texture, x, y, width, height, sourceWidth, sourceHeight, maskOnly);
        this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data);
        this.assertNoGlError('during regional texture readback');
      } finally {
        target.destroy();
      }
    });
    return { width, height, data };
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link readTextureRegionSrgb}.
   * Submits the regional DMA read into a WebGL2 PIXEL_PACK_BUFFER without
   * stalling the main thread on a synchronous GPU pipeline drain.
   */
  async readTextureRegionSrgbAsync(
    texture: Texture,
    sourceWidth: number,
    sourceHeight: number,
    rect: { x: number; y: number; w: number; h: number },
    maskOnly = false,
    signal?: AbortSignal,
    regions?: readonly { x: number; y: number; w: number; h: number }[],
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted) return null;
    const x = Math.floor(rect.x);
    const y = Math.floor(rect.y);
    const width = Math.ceil(rect.w);
    const height = Math.ceil(rect.h);
    if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight)
      || sourceWidth <= 0 || sourceHeight <= 0 || texture.width !== sourceWidth || texture.height !== sourceHeight
      || x < 0 || y < 0 || width <= 0 || height <= 0 || (!regions && (x + width > sourceWidth || y + height > sourceHeight))) {
      return null;
    }
    if (regions && (regions.length < 1 || regions.length > 64 || regions.some(region =>
      ![region.x, region.y, region.w, region.h].every(Number.isSafeInteger)
      || region.x < 0 || region.y < 0 || region.w !== regions[0]!.w || region.h !== regions[0]!.h
      || region.w < 1 || region.h < 1 || region.x + region.w > sourceWidth || region.y + region.h > sourceHeight))) return null;
    if (regions && regions.length > 1 && width * height > 262_144) {
      const edgeWidth = regions[0]!.w, edgeHeight = regions[0]!.h;
      const columns = width / edgeWidth;
      if (!Number.isInteger(columns) || height % edgeHeight !== 0 || regions.length > columns * height / edgeHeight) return null;
      const batchSize = Math.max(1, Math.floor(262_144 / (edgeWidth * edgeHeight)));
      const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Sample atlas'));
      // Small independent PBO submissions bound driver stalls as well as JavaScript copies.
      for (let offset = 0; offset < regions.length; offset += batchSize) {
        if (signal?.aborted) return null;
        const batch = regions.slice(offset, offset + batchSize);
        const pixels = await this.readTextureRegionSrgbAsync(texture, sourceWidth, sourceHeight,
          { x: 0, y: 0, w: edgeWidth * batch.length, h: edgeHeight }, maskOnly, signal, batch);
        if (!pixels) return null;
        for (let index = 0; index < batch.length; index += 1) {
          const tile = offset + index;
          for (let row = 0; row < edgeHeight; row += 1) data.set(
            pixels.data.subarray((row * pixels.width + index * edgeWidth) * 4, (row * pixels.width + (index + 1) * edgeWidth) * 4),
            ((Math.floor(tile / columns) * edgeHeight + row) * width + tile % columns * edgeWidth) * 4);
        }
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      return { width, height, data };
    }
    const gl = this.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      if (!regions) return this.readTextureRegionSrgb(texture, sourceWidth, sourceHeight, rect, maskOnly);
      const data = new Uint8Array(width * height * 4);
      const columns = width / regions[0]!.w;
      for (const [index, region] of regions.entries()) {
        const tile = this.readTextureRegionSrgb(texture, sourceWidth, sourceHeight, region, maskOnly);
        if (!tile) return null;
        for (let row = 0; row < region.h; row += 1) data.set(tile.data.subarray(row * region.w * 4, (row + 1) * region.w * 4),
          ((Math.floor(index / columns) * region.h + row) * width + index % columns * region.w) * 4);
      }
      return { width, height, data };
    }
    const byteLength = checkedRgba8BufferByteLength(width, height, 'Regional readback image');
    let pbo: WebGLBuffer | null = null;
    let sync: WebGLSync | null = null;
    try {
      this.withGlState(() => {
        this.assertNoGlError('before async regional texture readback');
        gl.disable(gl.SCISSOR_TEST);
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const target = Framebuffer.create(gl, {
          width, height, internalFormat: gl.RGBA8, format: gl.RGBA,
          type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
        });
        try {
          target.bind();
          if (regions) {
            const columns = width / regions[0]!.w;
            for (const [index, region] of regions.entries()) {
              const targetX = index % columns * region.w, targetY = Math.floor(index / columns) * region.h;
              gl.viewport(targetX, targetY, region.w, region.h);
              this.renderRegionSample(texture, region.x, region.y, region.w, region.h, sourceWidth, sourceHeight, maskOnly, targetX, targetY);
            }
          } else this.renderRegionSample(texture, x, y, width, height, sourceWidth, sourceHeight, maskOnly);
          pbo = gl.createBuffer();
          if (!pbo) throw new Error('Unable to create PIXEL_PACK_BUFFER.');
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (!sync) throw new Error('Unable to create GPU fence sync.');
          gl.flush();
          this.assertNoGlError('during async regional texture readback submission');
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          target.destroy();
        }
      });

      const signaled = await waitGpuFenceAsync(gl, sync!, signal);
      if (!signaled || signal?.aborted || gl.isContextLost()) {
        return null;
      }
      const data = new Uint8Array(byteLength);
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      }
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        return null;
      }
      return { width, height, data };
    } catch {
      return null;
    } finally {
      if (sync) {
        try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      }
      if (pbo) {
        try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
      }
    }
  }

  /**
   * Exhaustively checks on the GPU that every texel of `installed` round-trips
   * through `linear_to_srgb` to the exact RGBA8 byte in `upload`, reading back
   * only a tiny reduced validity pyramid asynchronously via PBO + fenceSync.
   */
  async verifyTextureMatchesUploadRgba8Async(
    installed: Texture,
    upload: Texture,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return this.verifyInstalledMatchesUploadAsync(installed, upload, width, height, false, signal);
  }

  /**
   * Exhaustively checks on the GPU that every texel of the bottom-up RGBA8 `installed`
   * mask equals `(v, v, v, 255)` for the corresponding top-down R8 `upload` alpha8 byte,
   * reusing the same 8x8 validity pyramid and PBO + fenceSync readback.
   */
  async verifyMaskMatchesUploadAlpha8Async(
    installed: Texture,
    upload: Texture,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return this.verifyInstalledMatchesUploadAsync(installed, upload, width, height, true, signal);
  }

  private async verifyInstalledMatchesUploadAsync(
    installed: Texture,
    upload: Texture,
    width: number,
    height: number,
    maskAlpha8: boolean,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const gl = this.gl;
    if (signal?.aborted || gl.isContextLost()
      || installed.width !== width || installed.height !== height
      || upload.width !== width || upload.height !== height
      || typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      return false;
    }
    let pbo: WebGLBuffer | null = null;
    let sync: WebGLSync | null = null;
    let finalCount = 0;
    try {
      this.withGlState(() => {
        if (gl.getError() !== gl.NO_ERROR) throw new Error('gl-error-before-verify');
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE1);
        const prevTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const targets: Framebuffer[] = [];
        try {
          this.rgba8MatchProgram ??= new Program(gl, fullscreenVertexShader, rgba8MatchFragmentShader);
          let curW = Math.max(1, Math.ceil(width / 8));
          let curH = Math.max(1, Math.ceil(height / 8));
          let current = Framebuffer.create(gl, {
            width: curW, height: curH, internalFormat: gl.RGBA8, format: gl.RGBA,
            type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
          });
          targets.push(current);
          current.bind();
          this.rgba8MatchProgram.use();
          installed.bind(0);
          upload.bind(1);
          this.rgba8MatchProgram.setUniform('uInstalled', { kind: 'sampler2D', value: 0 });
          this.rgba8MatchProgram.setUniform('uUpload', { kind: 'sampler2D', value: 1 });
          this.rgba8MatchProgram.setUniform('uSize', [width, height]);
          this.rgba8MatchProgram.setUniform('uMaskAlpha8', { kind: 'int', value: maskAlpha8 ? 1 : 0 });
          this.quad.drawFullscreen(this.rgba8MatchProgram);

          while (curW > 64 || curH > 64) {
            this.matchReduceProgram ??= new Program(gl, fullscreenVertexShader, matchReduceFragmentShader);
            const nextW = Math.max(1, Math.ceil(curW / 8));
            const nextH = Math.max(1, Math.ceil(curH / 8));
            const next = Framebuffer.create(gl, {
              width: nextW, height: nextH, internalFormat: gl.RGBA8, format: gl.RGBA,
              type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
            });
            targets.push(next);
            next.bind();
            this.matchReduceProgram.use();
            current.texture.bind(0);
            this.matchReduceProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
            this.matchReduceProgram.setUniform('uSize', [curW, curH]);
            this.quad.drawFullscreen(this.matchReduceProgram);
            current = next;
            curW = nextW;
            curH = nextH;
          }

          finalCount = curW * curH;
          current.bind();
          pbo = gl.createBuffer();
          if (!pbo) throw new Error('pbo-alloc-failed');
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, finalCount * 4, gl.STREAM_READ);
          gl.readPixels(0, 0, curW, curH, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (!sync) throw new Error('fence-failed');
          gl.flush();
          if (gl.getError() !== gl.NO_ERROR) throw new Error('gl-error-during-verify');
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, prevTex1);
          for (const t of targets) t.destroy();
        }
      });

      const signaled = await waitGpuFenceAsync(gl, sync!, signal);
      if (!signaled || signal?.aborted || gl.isContextLost() || finalCount <= 0) {
        return false;
      }
      const reduced = new Uint8Array(finalCount * 4);
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, reduced);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      }
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        return false;
      }
      for (let i = 0; i < reduced.length; i += 4) {
        if (reduced[i] !== 255) return false;
      }
      return true;
    } catch {
      return false;
    } finally {
      if (sync) {
        try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      }
      if (pbo) {
        try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
      }
    }
  }

  /**
   * Exhaustive GPU bit-exact comparison for native texture copies. Each fragment
   * compares an 8x8 block of texels via `floatBitsToUint`, then reduces the pass
   * pyramid down to at most 64x64 RGBA8 before reading back at most 16 KB.
   */
  verifyTexturesMatchBitExact(source: Texture, destination: Texture): boolean {
    const gl = this.gl;
    if (gl.isContextLost()
      || source.width !== destination.width
      || source.height !== destination.height
      || source.internalFormat !== destination.internalFormat
      || source.format !== destination.format
      || source.type !== destination.type
      || source.width <= 0
      || source.height <= 0) {
      return false;
    }
    try {
      return this.withGlState(() => {
        if (gl.getError() !== gl.NO_ERROR) return false;
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE1);
        const prevTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const prevPackAlign = gl.getParameter(gl.PACK_ALIGNMENT) as number;
        const prevPackRowLength = gl.getParameter(gl.PACK_ROW_LENGTH) as number;
        const prevPackSkipRows = gl.getParameter(gl.PACK_SKIP_ROWS) as number;
        const prevPackSkipPixels = gl.getParameter(gl.PACK_SKIP_PIXELS) as number;
        const targets: Framebuffer[] = [];
        try {
          this.nativeBitExactMatchProgram ??= new Program(
            gl,
            fullscreenVertexShader,
            nativeBitExactMatchFragmentShader,
          );
          let curW = Math.max(1, Math.ceil(source.width / 8));
          let curH = Math.max(1, Math.ceil(source.height / 8));
          let current = Framebuffer.create(gl, {
            width: curW, height: curH, internalFormat: gl.RGBA8, format: gl.RGBA,
            type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
          });
          targets.push(current);
          current.bind();
          this.nativeBitExactMatchProgram.use();
          source.bind(0);
          destination.bind(1);
          this.nativeBitExactMatchProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          this.nativeBitExactMatchProgram.setUniform('uDestination', { kind: 'sampler2D', value: 1 });
          this.nativeBitExactMatchProgram.setUniform('uSize', [source.width, source.height]);
          this.quad.drawFullscreen(this.nativeBitExactMatchProgram);

          while (curW > 64 || curH > 64) {
            this.matchReduceProgram ??= new Program(gl, fullscreenVertexShader, matchReduceFragmentShader);
            const nextW = Math.max(1, Math.ceil(curW / 8));
            const nextH = Math.max(1, Math.ceil(curH / 8));
            const next = Framebuffer.create(gl, {
              width: nextW, height: nextH, internalFormat: gl.RGBA8, format: gl.RGBA,
              type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
            });
            targets.push(next);
            next.bind();
            this.matchReduceProgram.use();
            current.texture.bind(0);
            this.matchReduceProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
            this.matchReduceProgram.setUniform('uSize', [curW, curH]);
            this.quad.drawFullscreen(this.matchReduceProgram);
            current = next;
            curW = nextW;
            curH = nextH;
          }

          const reduced = new Uint8Array(curW * curH * 4);
          current.bind();
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
          gl.readPixels(0, 0, curW, curH, gl.RGBA, gl.UNSIGNED_BYTE, reduced);
          if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
            return false;
          }
          for (let i = 0; i < reduced.length; i += 4) {
            if (reduced[i] !== 255) return false;
          }
          return true;
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
          gl.pixelStorei(gl.PACK_ALIGNMENT, prevPackAlign);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, prevPackRowLength);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, prevPackSkipRows);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, prevPackSkipPixels);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, prevTex1);
          for (const t of targets) t.destroy();
        }
      });
    } catch {
      return false;
    }
  }

  /**
   * Reads one top-left-origin texel through the canonical sRGB readback path.
   * This makes inspection work proportional to its explicitly bounded stage
   * count rather than allocating a document-sized CPU buffer per checkpoint.
   */
  readTexturePixelSrgb(texture: Texture, x: number, y: number, maskOnly = false): Uint8Array {
    this.assertPixelCoordinate(texture, x, y);
    const data = new Uint8Array(4);
    this.withGlState(() => {
      this.assertNoGlError('before pixel readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      const target = Framebuffer.create(this.gl, {
        width: 1, height: 1, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderPixelSample(texture, x, y, maskOnly);
        this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data);
        this.assertNoGlError('during pixel readback');
      } finally {
        target.destroy();
      }
    });
    return data;
  }

  /**
   * Deep-color sibling of {@link readTextureSrgb} (ADR 0017). The same
   * sRGB-encoding thumbnail shader renders into a float (RGBA16F) target, and
   * the result is read back with `readPixels(RGBA, FLOAT)` a band at a time
   * into one reused scratch buffer, then quantized to Uint16
   * (`round(clamp01(v) × 65535)`, alpha treated identically — alpha is never
   * gamma-encoded). Requires a float-renderable context
   * (`EXT_color_buffer_float`); callers gate on the compositor caps, and this
   * method throws rather than degrade if the float target cannot be built.
   */
  readTextureSrgb16(texture: Texture, width: number, height: number): ReadbackPixels16 {
    const byteLength = checkedRgba16BufferByteLength(width, height, 'Deep readback image');
    const data = new Uint16Array(byteLength / 2);
    const bandRows = deepReadbackBandRows(width);
    const scratch = new Float32Array(bandRows * width * 4);
    this.withGlState(() => {
      this.assertNoGlError('before deep texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      let target: Framebuffer;
      try {
        target = Framebuffer.create(this.gl, {
          width, height, internalFormat: this.gl.RGBA16F, format: this.gl.RGBA,
          type: this.gl.HALF_FLOAT, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
        });
      } catch (error) {
        throw new Error(
          '16-bit readback needs a float-renderable framebuffer, which this WebGL2 context refused'
            + (error instanceof Error ? ' (' + error.message + ').' : '.'),
        );
      }
      try {
        target.bind();
        this.renderThumbnail(texture, false, width === texture.width && height === texture.height);
        for (let y = 0; y < height; y += bandRows) {
          const bandHeight = Math.min(bandRows, height - y);
          this.gl.readPixels(0, y, width, bandHeight, this.gl.RGBA, this.gl.FLOAT, scratch);
          quantizeFloatRgbaToU16(scratch, bandHeight * width * 4, data, y * width * 4);
        }
        this.assertNoGlError('during deep texture readback');
      } finally {
        target.destroy();
      }
    });
    return { width, height, data };
  }

  /** Deep-colour companion to {@link readTexturePixelSrgb}. */
  readTexturePixelSrgb16(texture: Texture, x: number, y: number): Uint16Array {
    this.assertPixelCoordinate(texture, x, y);
    const scratch = new Float32Array(4);
    const data = new Uint16Array(4);
    this.withGlState(() => {
      this.assertNoGlError('before deep pixel readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      let target: Framebuffer;
      try {
        target = Framebuffer.create(this.gl, {
          width: 1, height: 1, internalFormat: this.gl.RGBA16F, format: this.gl.RGBA,
          type: this.gl.HALF_FLOAT, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
        });
      } catch (error) {
        throw new Error(
          '16-bit pixel readback needs a float-renderable framebuffer, which this WebGL2 context refused'
            + (error instanceof Error ? ' (' + error.message + ').' : '.'),
        );
      }
      try {
        target.bind();
        this.renderPixelSample(texture, x, y, false);
        this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.FLOAT, scratch);
        quantizeFloatRgbaToU16(scratch, 4, data, 0);
        this.assertNoGlError('during deep pixel readback');
      } finally {
        target.destroy();
      }
    });
    return data;
  }

  captureThumbnail(texture: Texture, maskOnly: boolean, width: number, height: number): string | null {
    const pixels = new Uint8ClampedArray(width * height * 4);
    this.withGlState(() => {
      const target = Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.LINEAR, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderThumbnail(texture, maskOnly);
        this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
      } finally {
        target.destroy();
      }
    });
    return encodeThumbnailDataUrl(pixels, width, height);
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link captureThumbnail} so layer
   * thumbnail readbacks do not stall the main thread waiting on the GPU.
   */
  async captureThumbnailAsync(
    texture: Texture,
    maskOnly: boolean,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    if (signal?.aborted) return null;
    const gl = this.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      return this.captureThumbnail(texture, maskOnly, width, height);
    }
    let pending: PendingPboRead | null = null;
    this.withGlState(() => {
      const target = Framebuffer.create(gl, {
        width, height, internalFormat: gl.RGBA8, format: gl.RGBA,
        type: gl.UNSIGNED_BYTE, filter: gl.LINEAR, wrap: gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderThumbnail(texture, maskOnly);
        pending = this.submitBoundFramebufferPboRead(width, height);
      } finally {
        target.destroy();
      }
    });
    if (!pending) return null;
    const raw = await this.finishPboReadRgba8Async(pending, signal);
    if (!raw) return null;
    return encodeThumbnailDataUrl(new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength), width, height);
  }

  submitBoundFramebufferPboRead(width: number, height: number): PendingPboRead | null {
    const gl = this.gl;
    if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
      return null;
    }
    const byteLength = width * height * 4;
    const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
    let pbo: WebGLBuffer | null = null;
    let sync: WebGLSync | null = null;
    try {
      pbo = gl.createBuffer();
      if (!pbo) return null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        gl.deleteBuffer(pbo);
        return null;
      }
      gl.flush();
      return { pbo, sync, byteLength };
    } catch {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      if (sync) try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      if (pbo) try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
      return null;
    }
  }

  async finishPboReadRgba8Async(pending: PendingPboRead, signal?: AbortSignal): Promise<Uint8Array | null> {
    const gl = this.gl;
    const { pbo, sync, byteLength } = pending;
    try {
      const signaled = await waitGpuFenceAsync(gl, sync, signal);
      if (!signaled || signal?.aborted || gl.isContextLost()) {
        return null;
      }
      const data = new Uint8Array(byteLength);
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
      }
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        return null;
      }
      return data;
    } catch {
      return null;
    } finally {
      try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
      try { gl.deleteBuffer(pbo); } catch { /* Ignore cleanup on lost context. */ }
    }
  }

  private renderThumbnail(texture: Texture, maskOnly: boolean, exact = false): void {
    this.thumbnailProgram.use();
    texture.bind(0);
    this.thumbnailProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.thumbnailProgram.setUniform('uMaskOnly', { kind: 'int', value: maskOnly ? 1 : 0 });
    this.thumbnailProgram.setUniform('uExact', { kind: 'int', value: exact ? 1 : 0 });
    this.quad.drawFullscreen(this.thumbnailProgram);
  }

  private renderPixelSample(texture: Texture, x: number, y: number, maskOnly: boolean): void {
    this.pixelSampleProgram.use();
    texture.bind(0);
    this.pixelSampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.pixelSampleProgram.setUniform('uPoint', [x, y]);
    this.pixelSampleProgram.setUniform('uSourceSize', [texture.width, texture.height]);
    this.pixelSampleProgram.setUniform('uMaskOnly', { kind: 'int', value: maskOnly ? 1 : 0 });
    this.quad.drawFullscreen(this.pixelSampleProgram);
  }

  private renderRegionSample(
    texture: Texture,
    x: number,
    y: number,
    width: number,
    height: number,
    sourceWidth: number,
    sourceHeight: number,
    maskOnly: boolean,
    targetX = 0, targetY = 0,
  ): void {
    this.regionSampleProgram.use();
    texture.bind(0);
    this.regionSampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.regionSampleProgram.setUniform('uOrigin', [x, y]);
    this.regionSampleProgram.setUniform('uTargetOrigin', [targetX, targetY]);
    this.regionSampleProgram.setUniform('uRegionSize', [width, height]);
    this.regionSampleProgram.setUniform('uSourceSize', [sourceWidth, sourceHeight]);
    this.regionSampleProgram.setUniform('uMaskOnly', { kind: 'int', value: maskOnly ? 1 : 0 });
    this.quad.drawFullscreen(this.regionSampleProgram);
  }

  private assertPixelCoordinate(texture: Texture, x: number, y: number): void {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= texture.width || y >= texture.height) {
      throw new Error('Pixel readback coordinate is outside the source texture.');
    }
  }

  private assertNoGlError(stage: string): void {
    if (this.gl.getError() !== this.gl.NO_ERROR) throw new Error(`WebGL error ${stage}.`);
  }

  private withGlState<T>(operation: () => T): T {
    const gl = this.gl;
    const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    const activeTextureBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(gl.TEXTURE0);
    const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    if (activeTexture !== gl.TEXTURE0) gl.activeTexture(activeTexture);
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const scissor = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
    const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
    try { return operation(); } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer); gl.useProgram(program);
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]); gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);
      if (scissorEnabled) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture0);
      gl.activeTexture(activeTexture); gl.bindTexture(gl.TEXTURE_2D, activeTextureBinding);
    }
  }
}

/**
 * Pure helpers for the deep-color readback (ADR 0017). GL-free on purpose so
 * the quantizer and band mathematics are unit-testable in the Node lanes; the
 * GPU half above is exercised only in a real browser context.
 */

/** Band scratch ceiling for {@link CompositorReadback.readTextureSrgb16}: 32 MB of Float32 RGBA. */
export const DEEP_READBACK_BAND_SCRATCH_BYTES = 32 * 1024 * 1024;

const FLOAT32_RGBA_ROW_BYTES_PER_PIXEL = 16;

/**
 * Rows per `readPixels` band so one reused `Float32Array` scratch stays at or
 * under `maxBandBytes`. Always at least one row: a single row wider than the
 * cap is read whole rather than split (readPixels has no sub-row granularity),
 * which at the 16,384 px dimension cap is ~256 KB — far inside the ceiling.
 */
export function deepReadbackBandRows(width: number, maxBandBytes = DEEP_READBACK_BAND_SCRATCH_BYTES): number {
  if (!Number.isInteger(width) || width < 1) {
    throw new Error('Deep readback band width must be a positive integer.');
  }

  return Math.max(1, Math.floor(maxBandBytes / (width * FLOAT32_RGBA_ROW_BYTES_PER_PIXEL)));
}

/** `round(clamp01(v) × 65535)` — the only float→u16 step in the deep path (no transfer math). */
export function quantizeUnitFloatToU16(value: number): number {
  const clamped = value <= 0 ? 0 : value >= 1 ? 1 : value;
  return Math.round(clamped * 65535);
}

/**
 * Quantize `valueCount` leading values of `source` into `target` starting at
 * `targetOffset`. Color and alpha channels are treated identically (alpha is
 * never gamma-encoded; the shader already applied `linear_to_srgb` to RGB).
 * Hot path: no allocation, plain indexed loop.
 */
export function quantizeFloatRgbaToU16(
  source: Float32Array,
  valueCount: number,
  target: Uint16Array,
  targetOffset: number,
): void {
  if (valueCount > source.length || targetOffset + valueCount > target.length) {
    throw new Error('Deep readback quantization range exceeds its buffers.');
  }

  for (let index = 0; index < valueCount; index += 1) {
    const value = source[index] ?? 0;
    const clamped = value <= 0 ? 0 : value >= 1 ? 1 : value;
    target[targetOffset + index] = Math.round(clamped * 65535);
  }
}

/**
 * Layer-thumbnail retention. GL-free on purpose — the caller supplies the
 * resource proof and the readback, so the retention rules stay unit-testable
 * in the Node lanes while the GPU half above is exercised in a real browser.
 *
 * {@link CompositorReadback.captureThumbnail} is a synchronous `readPixels`
 * plus a row flip, a second buffer, an `ImageData` copy and a PNG encode, and
 * a committed document revision advances for selection-only and metadata-only
 * edits that move no pixel source at all. Re-reading every layer on every
 * revision is therefore mostly waste. This planner keeps each encoded image
 * next to the resource proof it was read under and re-reads only the entries
 * whose proof no longer holds.
 */

/** The encoded images the layers panel shows for one layer. */
export interface RetainedThumbnailImage {
  layer?: string;
  mask?: string;
}

/** One retained image and the resource proof it was read under. */
export interface RetainedLayerThumbnail<Witness> {
  witness: Witness | null;
  image: RetainedThumbnailImage;
}

export interface LayerThumbnailRetentionPorts<Witness> {
  /**
   * A proof of the layer's current pixel sources, or `null` when none can be
   * taken. `null` means "unprovable", never "unchanged": an entry retained
   * under a null witness is always re-read.
   */
  captureWitness(layerId: string): Witness | null;
  /** True only while `witness` still proves its layer's sources are unwritten. */
  witnessCurrent(witness: Witness): boolean;
  /** The synchronous GPU readback this planner exists to avoid repeating. */
  captureImage(layerId: string): RetainedThumbnailImage;
}

export interface LayerThumbnailRetentionResult {
  /** The full id → image map for the requested layers. */
  images: Record<string, RetainedThumbnailImage>;
  /** True when an image or the id set changed, so the caller must publish. */
  changed: boolean;
  /** The layers that were actually read back — the cost this planner reports. */
  readbackLayerIds: readonly string[];
}

function retainedThumbnailImagesEqual(left: RetainedThumbnailImage, right: RetainedThumbnailImage): boolean {
  return left.layer === right.layer && left.mask === right.mask;
}

/**
 * Re-reads only the thumbnails whose resource proof no longer holds, drops
 * entries for ids that left the document, and reports whether anything the
 * caller published has actually changed. `retained` is updated in place.
 */
export function retainLayerThumbnails<Witness>(
  layerIds: readonly string[],
  retained: Map<string, RetainedLayerThumbnail<Witness>>,
  ports: LayerThumbnailRetentionPorts<Witness>,
): LayerThumbnailRetentionResult {
  const images: Record<string, RetainedThumbnailImage> = {};
  const readbackLayerIds: string[] = [];
  const live = new Set<string>();
  let changed = false;

  for (const layerId of layerIds) {
    live.add(layerId);
    const entry = retained.get(layerId);

    if (entry && entry.witness !== null && ports.witnessCurrent(entry.witness)) {
      images[layerId] = entry.image;
      continue;
    }

    readbackLayerIds.push(layerId);
    // The proof is taken before the readback so it describes the sources the
    // readback is about to read. Taking it afterwards could retain an image
    // under a proof for a state the image does not show.
    const witness = ports.captureWitness(layerId);
    const image = ports.captureImage(layerId);

    if (entry && retainedThumbnailImagesEqual(entry.image, image)) {
      // Identical pixels under a fresh proof — a layer with no pixel source to
      // prove, or a re-encode that reproduced the same PNG. Keep the published
      // object so an unchanged panel is not asked to re-render.
      entry.witness = witness;
      images[layerId] = entry.image;
      continue;
    }

    retained.set(layerId, { witness, image });
    images[layerId] = image;
    changed = true;
  }

  for (const layerId of [...retained.keys()]) {
    if (!live.has(layerId)) {
      retained.delete(layerId);
      changed = true;
    }
  }

  return { images, changed, readbackLayerIds };
}

export interface AsyncLayerThumbnailRetentionPorts<Witness> {
  captureWitness(layerId: string): Witness | null;
  witnessCurrent(witness: Witness): boolean;
  captureImage(layerId: string): Promise<RetainedThumbnailImage>;
}

/**
 * Asynchronous sibling of {@link retainLayerThumbnails} for PBO + fenceSync
 * readbacks. Returns `null` if aborted before completion without mutating
 * `retained`.
 */
export async function retainLayerThumbnailsAsync<Witness>(
  layerIds: readonly string[],
  retained: Map<string, RetainedLayerThumbnail<Witness>>,
  ports: AsyncLayerThumbnailRetentionPorts<Witness>,
  signal?: AbortSignal,
): Promise<LayerThumbnailRetentionResult | null> {
  const images: Record<string, RetainedThumbnailImage> = {};
  const readbackLayerIds: string[] = [];
  const live = new Set<string>();
  const pending: Array<{
    layerId: string;
    entry: RetainedLayerThumbnail<Witness> | undefined;
    witness: Witness | null;
    promise: Promise<RetainedThumbnailImage>;
  }> = [];
  let changed = false;

  for (const layerId of layerIds) {
    live.add(layerId);
    const entry = retained.get(layerId);

    if (entry && entry.witness !== null && ports.witnessCurrent(entry.witness)) {
      images[layerId] = entry.image;
      continue;
    }

    readbackLayerIds.push(layerId);
    const witness = ports.captureWitness(layerId);
    pending.push({
      layerId,
      entry,
      witness,
      promise: ports.captureImage(layerId),
    });
  }

  const resolvedImages = await Promise.all(pending.map((item) => item.promise));
  if (signal?.aborted) {
    return null;
  }

  for (let index = 0; index < pending.length; index += 1) {
    const { layerId, entry, witness } = pending[index]!;
    const image = resolvedImages[index]!;
    if (entry && retainedThumbnailImagesEqual(entry.image, image)) {
      entry.witness = witness;
      images[layerId] = entry.image;
      continue;
    }
    retained.set(layerId, { witness, image });
    images[layerId] = image;
    changed = true;
  }

  for (const layerId of [...retained.keys()]) {
    if (!live.has(layerId)) {
      retained.delete(layerId);
      changed = true;
    }
  }

  return { images, changed, readbackLayerIds };
}
