import { waitGpuFenceAsync, whenGpuCaughtUp } from './gl/waitGpuFence';
import type { AsyncReadbackPorts } from './asyncTextureReadback';
import { checkedRgba16BufferByteLength, checkedRgba8BufferByteLength } from '@/lib/dimensions';

import { Framebuffer } from './gl/framebuffer';
import { discardStaleGlErrors, glBatchClean, glCallClean, glErrorsSeen } from './gl/glErrorPolicy';
import { keepGlState } from './gl/keptGlState';
import { Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { readPixelsThroughBuffer } from './gl/readPixelsThroughBuffer';
import { Texture } from './gl/texture';
import { colorManagementGLSL, fullscreenVertexShader } from './shaders/common';
import { rememberedParameter } from './gl/rememberedGlState';

let asyncTextureReadback = null as typeof import('./asyncTextureReadback') | null;

/**
 * Load the async reader ahead of a read. Once it is here, {@link CompositorReadback.readTextureSrgbAsync} submits the
 * whole read before it returns to its caller; until then even an already fetched `import()` takes a task, in which an
 * edit or Undo can redraw or recycle the texture just drawn.
 */
export async function loadAsyncTextureReadback(): Promise<typeof import('./asyncTextureReadback') | null> {
  asyncTextureReadback ??= await import('./asyncTextureReadback').catch(() => null);
  return asyncTextureReadback;
}

export interface ReadbackPixels {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface RegionReadbackRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional GPU-downsampled output width (1 <= outputWidth <= w). */
  outputWidth?: number;
  /** Optional GPU-downsampled output height (1 <= outputHeight <= h). */
  outputHeight?: number;
}

export interface LayerSelectionPixels extends ReadbackPixels {
  /** Native alpha encoded as one little-endian float per texel. */
  packedAlpha?: boolean;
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
precision highp int;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uOrigin;
uniform vec2 uRegionSize;
uniform vec2 uSourceSize;
uniform int uMaskOnly;
uniform vec2 uTargetOrigin;
uniform int uPackedAlpha;
uniform int uResample;
out vec4 outColor;
${colorManagementGLSL}
void main() {
  vec4 source;
  if (uResample == 1) {
    vec2 srcTopDown = uOrigin + vUv * uRegionSize;
    vec2 uv = vec2(srcTopDown.x / uSourceSize.x, 1.0 - srcTopDown.y / uSourceSize.y);
    source = texture(uSource, uv);
  } else {
    ivec2 texel = ivec2(uOrigin) + ivec2(gl_FragCoord.xy - uTargetOrigin);
    texel.y = int(uSourceSize.y) - 1 - texel.y;
    source = texelFetch(uSource, texel, 0);
  }
  if (uPackedAlpha == 1) {
    uint bits = floatBitsToUint(source.a);
    outColor = vec4((uvec4(bits) >> uvec4(0u, 8u, 16u, 24u)) & 255u) / 255.0;
    return;
  }
  outColor = uMaskOnly == 1
    ? vec4(vec3(source.r), 1.0)
    : vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);
}
`;

// Exhaustive GPU texel-by-texel round-trip verification for checked layer and
// mask installs. Each output fragment inspects an 8x8 block of source texels
// so commits never stall on a document-sized synchronous CPU readPixels + scan.
export const rgba8MatchFragmentShader = `#version 300 es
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

export const matchReduceFragmentShader = `#version 300 es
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

function everyByteIsFull(reduced: Uint8Array): boolean {
  for (let i = 0; i < reduced.length; i += 4) {
    if (reduced[i] !== 255) return false;
  }
  return true;
}

export interface PendingPboRead {
  pbo: WebGLBuffer;
  sync: WebGLSync;
  byteLength: number;
  errorsBefore: number;
}

/**
 * Encodes a thumbnail read back through the thumbnail shader. That shader
 * already samples the bottom-up layer texture flipped, so `pixels` arrive
 * top row first, like every `readTextureSrgb` result, and are written as is.
 */
export function encodeThumbnailDataUrl(pixels: Uint8ClampedArray, width: number, height: number): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // The copy gives ImageData the plain ArrayBuffer it requires; PBO reads may be views.
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

/** Owns the incidental GPU-to-CPU and Canvas2D encoding boundary. */
export class CompositorReadback {
  private disposed = false;
  private readonly thumbnailProgram: Program;
  private readonly pixelSampleProgram: Program;
  private readonly regionSampleProgram: Program;
  private uploadVerifier: import('./TextureUploadVerifier').TextureUploadVerifier | null = null;
  private rgba8MatchProgram: Program | null = null;
  private nativeBitExactMatchProgram: Program | null = null;
  private matchReduceProgram: Program | null = null;
  private regionReadbackTarget: Framebuffer | null = null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly quad: FullscreenQuad,
  ) {
    this.thumbnailProgram = new Program(gl, fullscreenVertexShader, thumbnailFragmentShader);
    this.pixelSampleProgram = new Program(gl, fullscreenVertexShader, pixelSampleFragmentShader);
    this.regionSampleProgram = new Program(gl, fullscreenVertexShader, regionSampleFragmentShader);
  }

  releaseTransientResources(): void {
    this.regionReadbackTarget?.destroy();
    this.regionReadbackTarget = null;
  }

  warm(sampleTexture: Texture): void {
    if (this.disposed || this.regionReadbackTarget || sampleTexture.width < 1 || sampleTexture.height < 1) {
      return;
    }
    try {
      this.withGlState(() => {
        if (!glCallClean(this.gl)) return;
        this.gl.disable(this.gl.SCISSOR_TEST);
        this.regionReadbackTarget = Framebuffer.create(this.gl, {
          width: 128, height: 128, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
          type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
        });
        this.regionReadbackTarget.bind();
        this.gl.viewport(0, 0, 1, 1);
        this.renderRegionSample(sampleTexture, 0, 0, 1, 1, sampleTexture.width, sampleTexture.height, false);
        this.gl.flush();
      });
    } catch {
      this.releaseTransientResources();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.releaseTransientResources();
    this.thumbnailProgram.destroy();
    this.pixelSampleProgram.destroy();
    this.regionSampleProgram.destroy();
    this.uploadVerifier?.dispose();
    this.uploadVerifier = null;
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
      this.assertNoGlCallError('before texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      const target = Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        target.bind();
        this.renderThumbnail(texture, maskOnly, width === texture.width && height === texture.height);
        readPixelsThroughBuffer(this.gl, 0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data);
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
    linearDownsample = false,
  ): Promise<ReadbackPixels | null> {
    const readback = asyncTextureReadback ?? await loadAsyncTextureReadback();
    if (!readback || this.disposed) return null;
    return readback.readTextureSrgbAsync(this.asyncReadbackPorts(), texture, width, height, maskOnly, signal, linearDownsample);
  }

  async readResolvedTextureSrgbAsync(
    resolveSource: () => Texture | null,
    maskOnly: boolean,
    signal?: AbortSignal,
  ): Promise<ReadbackPixels | null> {
    const readback = await import('./asyncTextureReadback').catch(() => null);
    // The first question a read puts to the card would hold the page until everything drawn before it is done.
    await whenGpuCaughtUp(this.gl, signal);
    if (!readback || this.disposed || signal?.aborted) return null;
    // Resolve pooled textures after the import so they cannot be recycled before submission.
    const texture = resolveSource();
    return texture
      ? readback.readTextureSrgbAsync(this.asyncReadbackPorts(), texture, texture.width, texture.height, maskOnly, signal)
      : null;
  }

  async readLayerSelectionPixelsAsync(
    resolveSource: () => Texture | null,
    alpha: boolean,
    signal: AbortSignal,
  ): Promise<LayerSelectionPixels | null> {
    const readback = await import('./asyncTextureReadback').catch(() => null);
    if (!readback || this.disposed || signal.aborted) return null;
    return readback.readTextureSelectionAsync(this.asyncReadbackPorts(), resolveSource, alpha, signal);
  }

  /**
   * Loads the async readback helper before resolving a composite or direct layer
   * texture so no asynchronous import separates `composite(document)` from the
   * PBO submission that samples it.
   */
  async readSampleTextureSrgbAsync(
    resolveSource: () => Readonly<{ texture: Texture; linearDownsample: boolean; release?: () => void }> | null,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<ReadbackPixels | null> {
    const readback = await import('./asyncTextureReadback').catch(() => null);
    await whenGpuCaughtUp(this.gl, signal);
    if (!readback || this.disposed || signal?.aborted) return null;
    const source = resolveSource();
    if (!source) return null;
    // The read is submitted before this call returns, so a texture made for it can go at once.
    try {
      return readback.readTextureSrgbAsync(this.asyncReadbackPorts(), source.texture, width, height, false, signal, source.linearDownsample);
    } finally {
      source.release?.();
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
    rect: RegionReadbackRect,
    maskOnly = false,
  ): ReadbackPixels | null {
    const bounds = this.parseRegionReadbackBounds(texture, sourceWidth, sourceHeight, rect);
    if (!bounds) {
      return null;
    }
    const { x, y, width, height, outputWidth, outputHeight, resample } = bounds;
    const data = new Uint8Array(checkedRgba8BufferByteLength(outputWidth, outputHeight, 'Regional readback image'));
    this.withGlState(() => {
      this.assertNoGlCallError('before regional texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      const { target, reusable } = this.acquireRegionReadbackTarget(outputWidth, outputHeight);
      try {
        target.bind();
        this.gl.viewport(0, 0, outputWidth, outputHeight);
        this.renderRegionSample(texture, x, y, width, height, sourceWidth, sourceHeight, maskOnly, 0, 0, false, resample);
        readPixelsThroughBuffer(this.gl, 0, 0, outputWidth, outputHeight, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data);
        this.assertNoGlError('during regional texture readback');
      } finally {
        if (!reusable) target.destroy();
      }
    });
    return { width: outputWidth, height: outputHeight, data };
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link readTextureRegionSrgb}.
   * Submits the regional DMA read into a WebGL2 PIXEL_PACK_BUFFER without
   * stalling the main thread on a synchronous GPU pipeline drain.
   * When `rect.outputWidth`/`rect.outputHeight` are provided without `regions`,
   * renders into the reused `regionReadbackTarget` (GPU-downsampling when smaller
   * than `rect.w × rect.h`) so interactive hover previews avoid per-move FBO churn.
   */
  async readTextureRegionSrgbAsync(
    texture: Texture,
    sourceWidth: number,
    sourceHeight: number,
    rect: RegionReadbackRect,
    maskOnly = false,
    signal?: AbortSignal,
    regions?: readonly { x: number; y: number; w: number; h: number }[],
  ): Promise<ReadbackPixels | null> {
    if (!regions && (rect.outputWidth !== undefined || rect.outputHeight !== undefined)) {
      if (this.disposed || signal?.aborted || this.gl.isContextLost()) return null;
      const bounds = this.parseRegionReadbackBounds(texture, sourceWidth, sourceHeight, rect);
      if (!bounds) return null;
      if (typeof this.gl.fenceSync !== 'function' || typeof this.gl.getBufferSubData !== 'function') {
        return this.readTextureRegionSrgb(texture, sourceWidth, sourceHeight, rect, maskOnly);
      }
      const { x, y, width, height, outputWidth, outputHeight, resample } = bounds;
      checkedRgba8BufferByteLength(outputWidth, outputHeight, 'Regional readback image');
      let pending = null as PendingPboRead | null;
      try {
        this.withGlState(() => {
          this.assertNoGlCallError('before async regional texture readback');
          this.gl.disable(this.gl.SCISSOR_TEST);
          const { target, reusable } = this.acquireRegionReadbackTarget(outputWidth, outputHeight);
          try {
            target.bind();
            this.gl.viewport(0, 0, outputWidth, outputHeight);
            this.renderRegionSample(texture, x, y, width, height, sourceWidth, sourceHeight, maskOnly, 0, 0, false, resample);
            pending = this.submitBoundFramebufferPboRead(outputWidth, outputHeight);
            this.assertNoGlError('during async regional texture readback submission');
          } finally {
            if (!reusable) target.destroy();
          }
        });
      } catch {
        return null;
      }
      if (!pending) return null;
      const data = await this.finishPboReadRgba8Async(pending, signal);
      if (!data || this.disposed || signal?.aborted) return null;
      return { width: outputWidth, height: outputHeight, data };
    }
    const readback = await import('./asyncTextureReadback').catch(() => null);
    if (!readback || this.disposed) return null;
    return readback.readTextureRegionSrgbAsync(this.asyncReadbackPorts(), texture, sourceWidth, sourceHeight, rect, maskOnly, signal, regions);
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
    const module = await import('./TextureUploadVerifier').catch(() => null);
    if (!module || this.disposed) return false;
    const { TextureUploadVerifier } = module;
    this.uploadVerifier ??= new TextureUploadVerifier({
      gl: this.gl,
      quad: this.quad,
      withGlState: operation => this.withGlState(operation),
    });
    return this.uploadVerifier.verify(installed, upload, width, height, maskAlpha8, signal);
  }

  /**
   * Synchronous sibling of {@link verifyTextureMatchesUploadRgba8Async} for atomic
   * publication fences that must not yield. Reduces every 8x8 block of texels on
   * the GPU down to at most 64x64 RGBA8 (<= 16 KB; 384 B on 24 MP) before one
   * tiny `readPixels`, avoiding a 96+ MB full-document readback + CPU byte scan.
   */
  verifyInstalledMatchesUploadRgba8Sync(
    installed: Texture,
    upload: Texture,
    width: number,
    height: number,
    maskAlpha8 = false,
  ): boolean {
    const gl = this.gl;
    if (this.disposed
      || gl.isContextLost()
      || width <= 0
      || height <= 0
      || installed.width !== width
      || installed.height !== height
      || upload.width !== width
      || upload.height !== height) {
      return false;
    }
    try {
      return this.withGlState(() => {
        if (!glCallClean(gl)) return false;
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE1);
        const prevTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const prevPackAlign = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
        const prevPackRowLength = rememberedParameter(gl, gl.PACK_ROW_LENGTH) as number;
        const prevPackSkipRows = rememberedParameter(gl, gl.PACK_SKIP_ROWS) as number;
        const prevPackSkipPixels = rememberedParameter(gl, gl.PACK_SKIP_PIXELS) as number;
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

          const reduced = new Uint8Array(curW * curH * 4);
          current.bind();
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
          gl.readPixels(0, 0, curW, curH, gl.RGBA, gl.UNSIGNED_BYTE, reduced);
          if (gl.isContextLost() || !glBatchClean(gl)) {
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
   * Exhaustive GPU bit-exact comparison for native texture copies. Each fragment
   * compares an 8x8 block of texels via `floatBitsToUint`, then reduces the pass
   * pyramid down to at most 64x64 RGBA8 before reading back at most 16 KB.
   */
  verifyTexturesMatchBitExact(source: Texture, destination: Texture): boolean {
    const gl = this.gl;
    return this.compareBitExact(source, destination, (width, height) => {
      const reduced = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, reduced);
      return !gl.isContextLost() && glBatchClean(gl) && everyByteIsFull(reduced);
    }) ?? false;
  }

  /** The programs of the check, made ready without holding the page while the card builds them. */
  async bitExactCheckReady(signal?: AbortSignal): Promise<void> {
    if (this.disposed || this.gl.isContextLost()) return;
    this.nativeBitExactMatchProgram ??= new Program(this.gl, fullscreenVertexShader, nativeBitExactMatchFragmentShader, 'compositor', true);
    this.matchReduceProgram ??= new Program(this.gl, fullscreenVertexShader, matchReduceFragmentShader, 'compositor', true);
    while (!signal?.aborted && !this.disposed && [this.nativeBitExactMatchProgram, this.matchReduceProgram].some(program => program?.poll() === 'issued')) {
      await new Promise<void>(resolve => { setTimeout(resolve, 4); });
    }
  }

  /** The same check of the same pixels, as they are at this call, with the answer behind a fence. */
  async texturesMatchBitExactAsync(source: Texture, destination: Texture): Promise<boolean> {
    const pending = this.compareBitExact(source, destination, (width, height) => this.submitBoundFramebufferPboRead(width, height));
    const reduced = pending && await this.finishPboReadRgba8Async(pending);
    return !!reduced && everyByteIsFull(reduced);
  }

  /** Draws the comparison of two textures down to a small target of full bytes, one differing bit empties one, and has `read` read it. */
  private compareBitExact<T>(source: Texture, destination: Texture, read: (width: number, height: number) => T): T | null {
    const gl = this.gl;
    if (gl.isContextLost()
      || source.width !== destination.width
      || source.height !== destination.height
      || source.internalFormat !== destination.internalFormat
      || source.format !== destination.format
      || source.type !== destination.type
      || source.width <= 0
      || source.height <= 0) {
      return null;
    }
    try {
      return this.withGlState(() => {
        if (!glCallClean(gl)) return null;
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE1);
        const prevTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const prevPackAlign = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
        const prevPackRowLength = rememberedParameter(gl, gl.PACK_ROW_LENGTH) as number;
        const prevPackSkipRows = rememberedParameter(gl, gl.PACK_SKIP_ROWS) as number;
        const prevPackSkipPixels = rememberedParameter(gl, gl.PACK_SKIP_PIXELS) as number;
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

          current.bind();
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
          return read(curW, curH);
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
      return null;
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
      this.assertNoGlCallError('before pixel readback');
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
   * sRGB-encoding thumbnail shader renders into a float (RGBA32F) target, and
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
    const targetHeight = Math.min(height, bandRows);
    const scratch = new Float32Array(targetHeight * width * 4);
    const exactSize = width === texture.width && height === texture.height;
    const useRegionSample = Boolean(this.regionSampleProgram)
      || this.renderRegionSample !== CompositorReadback.prototype.renderRegionSample;
    this.withGlState(() => {
      this.assertNoGlCallError('before deep texture readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      let target: Framebuffer;
      try {
        target = this.createDeepReadbackTarget(width, useRegionSample ? targetHeight : height);
      } catch (error) {
        throw new Error(
          '16-bit readback needs a float-renderable framebuffer, which this WebGL2 context refused'
            + (error instanceof Error ? ' (' + error.message + ').' : '.'),
        );
      }
      try {
        if (useRegionSample) {
          for (let y = 0; y < height; y += bandRows) {
            const bandHeight = Math.min(bandRows, height - y);
            const originY = exactSize ? y : (y / height) * texture.height;
            const regionW = exactSize ? width : texture.width;
            const regionH = exactSize ? bandHeight : (bandHeight / height) * texture.height;
            target.bind();
            this.gl.viewport(0, 0, width, bandHeight);
            this.renderRegionSample(
              texture, 0, originY, regionW, regionH, texture.width, texture.height, false, 0, 0, false, !exactSize,
            );
            readPixelsThroughBuffer(this.gl, 0, 0, width, bandHeight, this.gl.RGBA, this.gl.FLOAT, scratch);
            quantizeFloatRgbaToU16(scratch, bandHeight * width * 4, data, y * width * 4);
          }
        } else {
          target.bind();
          this.renderThumbnail(texture, false, exactSize);
          for (let y = 0; y < height; y += bandRows) {
            const bandHeight = Math.min(bandRows, height - y);
            readPixelsThroughBuffer(this.gl, 0, y, width, bandHeight, this.gl.RGBA, this.gl.FLOAT, scratch);
            quantizeFloatRgbaToU16(scratch, bandHeight * width * 4, data, y * width * 4);
          }
        }
        this.assertNoGlError('during deep texture readback');
      } finally {
        target.destroy();
      }
    });
    return { width, height, data };
  }

  /**
   * Float target for the 16-bit readbacks. The shader writes sRGB-encoded
   * values, so a half-float (10-bit mantissa) target would snap every code in
   * 32768..65535 to a step of 32. RGBA32F removes that second rounding, but the
   * composite it encodes is itself half-float, so the result has about twice as
   * many distinct codes, not all 65,536. RGBA16F remains
   * the fallback for a context that refuses a 32-bit float attachment, and the
   * refusal's GL error is drained so the readback's own error check stays true.
   */
  private createDeepReadbackTarget(width: number, height: number): Framebuffer {
    const gl = this.gl;
    try {
      return Framebuffer.create(gl, {
        width, height, internalFormat: gl.RGBA32F, format: gl.RGBA,
        type: gl.FLOAT, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
      });
    } catch {
      discardStaleGlErrors(gl); // The refusal, counted: it may have been a waiting read's.
      return Framebuffer.create(gl, {
        width, height, internalFormat: gl.RGBA16F, format: gl.RGBA,
        type: gl.HALF_FLOAT, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
      });
    }
  }

  /** Deep-colour companion to {@link readTexturePixelSrgb}. */
  readTexturePixelSrgb16(texture: Texture, x: number, y: number): Uint16Array {
    this.assertPixelCoordinate(texture, x, y);
    const scratch = new Float32Array(4);
    const data = new Uint16Array(4);
    this.withGlState(() => {
      this.assertNoGlCallError('before deep pixel readback');
      this.gl.disable(this.gl.SCISSOR_TEST);
      let target: Framebuffer;
      try {
        target = this.createDeepReadbackTarget(1, 1);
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
        readPixelsThroughBuffer(this.gl, 0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
      } finally {
        target.destroy();
      }
    });
    return encodeThumbnailDataUrl(pixels, width, height);
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link captureThumbnail} so layer
   * thumbnail readbacks do not stall the main thread waiting on the GPU.
   * Accepts a resolver so callers can look up the live texture after the module
   * import settles (preventing reads from a preview texture replaced mid-open).
   */
  async captureThumbnailAsync(
    source: Texture | (() => Texture | null),
    maskOnly: boolean,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const readback = asyncTextureReadback ?? await loadAsyncTextureReadback();
    if (typeof source === 'function') await whenGpuCaughtUp(this.gl, signal);
    if (!readback || this.disposed || signal?.aborted || this.gl?.isContextLost?.()) return null;
    const texture = typeof source === 'function' ? source() : source;
    return texture
      ? readback.captureThumbnailAsync(this.asyncReadbackPorts(), texture, maskOnly, width, height, signal)
      : null;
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
    const errorsBefore = glErrorsSeen(gl);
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
      return { pbo, sync, byteLength, errorsBefore };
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
      if (gl.isContextLost() || !glBatchClean(gl) || glErrorsSeen(gl) !== pending.errorsBefore) {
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

  private parseRegionReadbackBounds(
    texture: Texture,
    sourceWidth: number,
    sourceHeight: number,
    rect: RegionReadbackRect,
  ): { x: number; y: number; width: number; height: number; outputWidth: number; outputHeight: number; resample: boolean } | null {
    const x = Math.floor(rect.x);
    const y = Math.floor(rect.y);
    const width = Math.ceil(rect.w);
    const height = Math.ceil(rect.h);
    const outputWidth = rect.outputWidth !== undefined ? Math.floor(rect.outputWidth) : width;
    const outputHeight = rect.outputHeight !== undefined ? Math.floor(rect.outputHeight) : height;
    if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight)
      || sourceWidth <= 0 || sourceHeight <= 0 || texture.width !== sourceWidth || texture.height !== sourceHeight
      || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)
      || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || !Number.isSafeInteger(outputWidth) || !Number.isSafeInteger(outputHeight)
      || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > sourceWidth || y + height > sourceHeight
      || outputWidth <= 0 || outputHeight <= 0 || outputWidth > width || outputHeight > height) {
      return null;
    }
    return {
      x,
      y,
      width,
      height,
      outputWidth,
      outputHeight,
      resample: outputWidth !== width || outputHeight !== height,
    };
  }

  private acquireRegionReadbackTarget(width: number, height: number): { target: Framebuffer; reusable: boolean } {
    const reusable = width <= 1024 && height <= 1024;
    if (reusable) {
      if (!this.regionReadbackTarget || this.regionReadbackTarget.texture.width < width || this.regionReadbackTarget.texture.height < height) {
        const allocW = Math.min(1024, Math.max(this.regionReadbackTarget?.texture.width ?? 0, Math.ceil(width / 128) * 128));
        const allocH = Math.min(1024, Math.max(this.regionReadbackTarget?.texture.height ?? 0, Math.ceil(height / 128) * 128));
        this.regionReadbackTarget?.destroy();
        this.regionReadbackTarget = Framebuffer.create(this.gl, {
          width: allocW, height: allocH, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
          type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
        });
      }
      return { target: this.regionReadbackTarget, reusable: true };
    }
    return {
      target: Framebuffer.create(this.gl, {
        width, height, internalFormat: this.gl.RGBA8, format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
      }),
      reusable: false,
    };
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
    packedAlpha = false,
    resample = false,
  ): void {
    const gl = this.gl;
    this.regionSampleProgram.use();
    if (resample) texture.setFilter(gl.LINEAR);
    texture.bind(0);
    this.regionSampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.regionSampleProgram.setUniform('uOrigin', [x, y]);
    this.regionSampleProgram.setUniform('uTargetOrigin', [targetX, targetY]);
    this.regionSampleProgram.setUniform('uRegionSize', [width, height]);
    this.regionSampleProgram.setUniform('uSourceSize', [sourceWidth, sourceHeight]);
    this.regionSampleProgram.setUniform('uMaskOnly', { kind: 'int', value: maskOnly ? 1 : 0 });
    this.regionSampleProgram.setUniform('uPackedAlpha', { kind: 'int', value: packedAlpha ? 1 : 0 });
    this.regionSampleProgram.setUniform('uResample', { kind: 'int', value: resample ? 1 : 0 });
    // The packed bytes must reach the color attachment without blending or dithering.
    const restoreBlend = packedAlpha && gl.isEnabled(gl.BLEND);
    const restoreDither = packedAlpha && gl.isEnabled(gl.DITHER);
    if (restoreBlend) gl.disable(gl.BLEND);
    if (restoreDither) gl.disable(gl.DITHER);
    try {
      this.quad.drawFullscreen(this.regionSampleProgram);
    } finally {
      if (restoreDither) gl.enable(gl.DITHER);
      if (restoreBlend) gl.enable(gl.BLEND);
      if (resample) texture.setFilter(gl.NEAREST);
    }
  }

  private asyncReadbackPorts(): AsyncReadbackPorts {
    return {
      gl: this.gl,
      withGlState: (operation) => this.withGlState(operation),
      // Entry checks ('before …') are per-call; the submission check before the fence await is the batch boundary.
      assertNoGlError: (stage) => (stage.startsWith('before ') ? this.assertNoGlCallError(stage) : this.assertNoGlError(stage)),
      readTextureSrgb: (...args) => this.readTextureSrgb(...args),
      readTextureRegionSrgb: (...args) => this.readTextureRegionSrgb(...args),
      renderRegionSample: (...args) => this.renderRegionSample(...args),
      renderThumbnail: (...args) => this.renderThumbnail(...args),
      captureThumbnail: (...args) => this.captureThumbnail(...args),
      submitBoundFramebufferPboRead: (...args) => this.submitBoundFramebufferPboRead(...args),
      finishPboReadRgba8Async: (...args) => this.finishPboReadRgba8Async(...args),
    };
  }

  private assertPixelCoordinate(texture: Texture, x: number, y: number): void {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= texture.width || y >= texture.height) {
      throw new Error('Pixel readback coordinate is outside the source texture.');
    }
  }

  /** Batch boundary: always drains the GL error queue (see glErrorPolicy). */
  private assertNoGlError(stage: string): void {
    if (!glBatchClean(this.gl)) throw new Error(`WebGL error ${stage}.`);
  }

  /** Per-call check: dev builds or the debug flag only (see glErrorPolicy). */
  private assertNoGlCallError(stage: string): void {
    if (!glCallClean(this.gl)) throw new Error(`WebGL error ${stage}.`);
  }

  private withGlState<T>(operation: () => T): T {
    return keepGlState(this.gl, operation);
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

export type { RetainedLayerThumbnail, RetainedThumbnailImage } from './layerThumbnailRetention';
