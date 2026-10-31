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
out vec4 outColor;
${colorManagementGLSL}
void main() {
  ivec2 texel = ivec2(uOrigin) + ivec2(gl_FragCoord.xy);
  texel.y = int(uSourceSize.y) - 1 - texel.y;
  vec4 source = texelFetch(uSource, texel, 0);
  outColor = uMaskOnly == 1
    ? vec4(vec3(source.r), 1.0)
    : vec4(linear_to_srgb(clamp(source.rgb, 0.0, 1.0)), source.a);
}
`;

/** Owns the incidental GPU-to-CPU and Canvas2D encoding boundary. */
export class CompositorReadback {
  private readonly thumbnailProgram: Program;
  private readonly pixelSampleProgram: Program;
  private readonly regionSampleProgram: Program;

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
    const flipped = new Uint8ClampedArray(pixels.length);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) flipped.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), (height - 1 - y) * rowBytes);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(new ImageData(flipped, width, height), 0, 0);
    return canvas.toDataURL('image/png');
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
  ): void {
    this.regionSampleProgram.use();
    texture.bind(0);
    this.regionSampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.regionSampleProgram.setUniform('uOrigin', [x, y]);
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
