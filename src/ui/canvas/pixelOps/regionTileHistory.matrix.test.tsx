// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { ResourceManager } from '@/engine/ResourceManager';
import type { Layer } from '@/model/Layer';
import {
  executeOrderedToolPairMatrix,
  prepareRasterMatrix,
  RASTER_MATRIX_TOOLS,
  type MatrixBackend,
} from '@/test/rasterTileHistoryMatrixHarness';

const HALF_TO_FLOAT = new Float32Array(65536);
const FLOAT_VIEW = new Float32Array(1);
const UINT32_VIEW = new Uint32Array(FLOAT_VIEW.buffer);

for (let h = 0; h < 65536; h += 1) {
  const sign = (h & 0x8000) << 16;
  const exp = (h >>> 10) & 0x1f;
  const mant = h & 0x03ff;
  let bits: number;
  if (exp === 0) {
    if (mant === 0) {
      bits = sign;
    } else {
      let m = mant;
      let e = -14;
      while ((m & 0x0400) === 0) {
        m <<= 1;
        e -= 1;
      }
      m &= 0x03ff;
      bits = sign | ((e + 127) << 23) | (m << 13);
    }
  } else if (exp === 31) {
    bits = sign | 0x7f800000 | (mant << 13);
  } else {
    bits = sign | ((exp - 15 + 127) << 23) | (mant << 13);
  }
  UINT32_VIEW[0] = bits;
  HALF_TO_FLOAT[h] = FLOAT_VIEW[0]!;
}

function floatToHalf(value: number): number {
  FLOAT_VIEW[0] = value;
  const x = UINT32_VIEW[0]!;
  const sign = (x >>> 16) & 0x8000;
  const exp = (x >>> 23) & 0xff;
  const mant = x & 0x007fffff;
  if (exp === 0xff) {
    return mant ? (sign | 0x7e00) : (sign | 0x7c00);
  }
  const halfExp = exp - 127 + 15;
  if (halfExp >= 31) return sign | 0x7c00;
  if (halfExp <= 0) {
    if (halfExp < -10) return sign;
    const subMant = mant | 0x00800000;
    const shift = 14 - halfExp;
    const roundBit = 1 << (shift - 1);
    const sticky = (subMant & (roundBit - 1)) !== 0 ? 1 : 0;
    const even = ((subMant >>> shift) & 1);
    return sign | ((subMant + roundBit - 1 + (sticky | even)) >>> shift);
  }
  const roundBit = 0x00001000;
  const sticky = (mant & 0x00000fff) !== 0 ? 1 : 0;
  const even = (mant >>> 13) & 1;
  return sign + (halfExp << 10) + ((mant + roundBit - 1 + (sticky | even)) >>> 13);
}

function srgbByteToLinear(byte: number): number {
  const c = Math.min(1, Math.max(0, byte / 255));
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgbByte(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * (c ** (1 / 2.4)) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255);
}

/** `linearToSrgbByte(HALF_TO_FLOAT[word])` for every half-float word, so readbacks avoid a `pow` per channel. */
const HALF_TO_SRGB_BYTE_LUT = Uint8Array.from({ length: 65536 }, (_, h) => linearToSrgbByte(HALF_TO_FLOAT[h]!));

const SRGB_TO_LINEAR_LUT = Float32Array.from({ length: 256 }, (_, i) => srgbByteToLinear(i));
/** Same values as `floatToHalf(SRGB_TO_LINEAR_LUT[i])` / `floatToHalf(i / 255)`, precomputed once. */
const SRGB_TO_HALF_LUT = Uint16Array.from(SRGB_TO_LINEAR_LUT, (v) => floatToHalf(v));
const ALPHA_BYTE_TO_HALF_LUT = Uint16Array.from({ length: 256 }, (_, i) => floatToHalf(i / 255));

interface MockTextureRecord {
  width: number;
  height: number;
  internalFormat: number;
  /** Bottom-left-origin row layout matching WebGL texture storage (4 channels per texel). */
  words: Uint16Array;
  deleted: boolean;
}

interface MockFboRecord {
  attachment: WebGLTexture | null;
  deleted: boolean;
}

/**
 * Faithful RGBA16F WebGL2 backing for `ResourceManager` + raster tool writes:
 * every texture stores bottom-left-origin IEEE-754 binary16 (`Uint16Array`) texels,
 * `ResourceManager.captureDrawableTilePair` / `restoreDrawableTilesChecked` run
 * against real `blitFramebuffer`, `readPixels`, and `texSubImage2D` semantics, and
 * region/full coverage & image passes execute the same straight-alpha equations as
 * `Compositor.ts` (including scissored writes over the whole dirty rectangle).
 */
function createFaithfulHalfFloatMatrixBackend(width: number, height: number): MatrixBackend {
  const GL_RGBA16F = 0x881a;
  const GL_RGBA8 = 0x8058;
  const GL_R16F = 0x822d;
  const GL_R8 = 0x8229;
  const GL_RGBA = 0x1908;
  const GL_RED = 0x1903;
  const GL_FLOAT = 0x1406;
  const GL_HALF_FLOAT = 0x140b;
  const GL_UNSIGNED_BYTE = 0x1401;
  const GL_TEXTURE_2D = 0x0de1;
  const GL_TEXTURE0 = 0x84c0;
  const GL_ACTIVE_TEXTURE = 0x84e0;
  const GL_TEXTURE_BINDING_2D = 0x8069;
  const GL_FRAMEBUFFER = 0x8d40;
  const GL_READ_FRAMEBUFFER = 0x8ca8;
  const GL_DRAW_FRAMEBUFFER = 0x8ca9;
  const GL_FRAMEBUFFER_BINDING = 0x8ca6;
  const GL_COLOR_ATTACHMENT0 = 0x8ce0;
  const GL_FRAMEBUFFER_COMPLETE = 0x8cd5;
  const GL_PACK_ALIGNMENT = 0x0d05;
  const GL_UNPACK_ALIGNMENT = 0x0cf5;
  const GL_SCISSOR_TEST = 0x0c11;
  const GL_COLOR_BUFFER_BIT = 0x4000;
  const GL_NEAREST = 0x2600;
  const GL_CLAMP_TO_EDGE = 0x812f;
  const GL_TEXTURE_MIN_FILTER = 0x2801;
  const GL_TEXTURE_MAG_FILTER = 0x2800;
  const GL_TEXTURE_WRAP_S = 0x2802;
  const GL_TEXTURE_WRAP_T = 0x2803;
  const GL_MAX_TEXTURE_SIZE = 0x0d33;
  const GL_IMPLEMENTATION_COLOR_READ_FORMAT = 0x8b9b;
  const GL_IMPLEMENTATION_COLOR_READ_TYPE = 0x8b9a;

  const textures = new Map<WebGLTexture, MockTextureRecord>();
  const fbos = new Map<WebGLFramebuffer, MockFboRecord>();
  const boundTextures = new Map<number, WebGLTexture | null>();
  let activeUnit = GL_TEXTURE0;
  let readFbo: WebGLFramebuffer | null = null;
  let drawFbo: WebGLFramebuffer | null = null;
  let packAlignment = 4;
  let unpackAlignment = 4;
  let scissorEnabled = false;

  const gl = {
    NO_ERROR: 0,
    getError: () => 0,
    RGBA16F: GL_RGBA16F,
    RGBA8: GL_RGBA8,
    R16F: GL_R16F,
    R8: GL_R8,
    RGBA: GL_RGBA,
    RED: GL_RED,
    FLOAT: GL_FLOAT,
    HALF_FLOAT: GL_HALF_FLOAT,
    UNSIGNED_BYTE: GL_UNSIGNED_BYTE,
    TEXTURE_2D: GL_TEXTURE_2D,
    TEXTURE0: GL_TEXTURE0,
    ACTIVE_TEXTURE: GL_ACTIVE_TEXTURE,
    TEXTURE_BINDING_2D: GL_TEXTURE_BINDING_2D,
    FRAMEBUFFER: GL_FRAMEBUFFER,
    READ_FRAMEBUFFER: GL_READ_FRAMEBUFFER,
    DRAW_FRAMEBUFFER: GL_DRAW_FRAMEBUFFER,
    FRAMEBUFFER_BINDING: GL_FRAMEBUFFER_BINDING,
    COLOR_ATTACHMENT0: GL_COLOR_ATTACHMENT0,
    FRAMEBUFFER_COMPLETE: GL_FRAMEBUFFER_COMPLETE,
    PACK_ALIGNMENT: GL_PACK_ALIGNMENT,
    UNPACK_ALIGNMENT: GL_UNPACK_ALIGNMENT,
    SCISSOR_TEST: GL_SCISSOR_TEST,
    COLOR_BUFFER_BIT: GL_COLOR_BUFFER_BIT,
    NEAREST: GL_NEAREST,
    CLAMP_TO_EDGE: GL_CLAMP_TO_EDGE,
    TEXTURE_MIN_FILTER: GL_TEXTURE_MIN_FILTER,
    TEXTURE_MAG_FILTER: GL_TEXTURE_MAG_FILTER,
    TEXTURE_WRAP_S: GL_TEXTURE_WRAP_S,
    TEXTURE_WRAP_T: GL_TEXTURE_WRAP_T,
    MAX_TEXTURE_SIZE: GL_MAX_TEXTURE_SIZE,
    IMPLEMENTATION_COLOR_READ_FORMAT: GL_IMPLEMENTATION_COLOR_READ_FORMAT,
    IMPLEMENTATION_COLOR_READ_TYPE: GL_IMPLEMENTATION_COLOR_READ_TYPE,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    NONE: 0,
    createTexture(): WebGLTexture {
      const handle = {} as WebGLTexture;
      textures.set(handle, { width: 0, height: 0, internalFormat: GL_RGBA16F, words: new Uint16Array(0), deleted: false });
      return handle;
    },
    deleteTexture(tex: WebGLTexture | null): void {
      const rec = tex ? textures.get(tex) : undefined;
      if (rec) rec.deleted = true;
    },
    isTexture(tex: WebGLTexture | null): boolean {
      const rec = tex ? textures.get(tex) : undefined;
      return Boolean(rec && !rec.deleted);
    },
    createFramebuffer(): WebGLFramebuffer {
      const handle = {} as WebGLFramebuffer;
      fbos.set(handle, { attachment: null, deleted: false });
      return handle;
    },
    deleteFramebuffer(fbo: WebGLFramebuffer | null): void {
      const rec = fbo ? fbos.get(fbo) : undefined;
      if (rec) rec.deleted = true;
    },
    isFramebuffer(fbo: WebGLFramebuffer | null): boolean {
      const rec = fbo ? fbos.get(fbo) : undefined;
      return Boolean(rec && !rec.deleted);
    },
    activeTexture(unit: number): void {
      activeUnit = unit;
    },
    bindTexture(_target: number, tex: WebGLTexture | null): void {
      boundTextures.set(activeUnit, tex);
    },
    texParameteri(): void {
      // Sampler parameters tracked by Texture wrapper.
    },
    pixelStorei(pname: number, param: number): void {
      if (pname === GL_PACK_ALIGNMENT) packAlignment = param;
      if (pname === GL_UNPACK_ALIGNMENT) unpackAlignment = param;
    },
    isEnabled(cap: number): boolean {
      return cap === GL_SCISSOR_TEST ? scissorEnabled : false;
    },
    enable(cap: number): void {
      if (cap === GL_SCISSOR_TEST) scissorEnabled = true;
    },
    disable(cap: number): void {
      if (cap === GL_SCISSOR_TEST) scissorEnabled = false;
    },
    getParameter(pname: number): unknown {
      if (pname === GL_ACTIVE_TEXTURE) return activeUnit;
      if (pname === GL_TEXTURE_BINDING_2D) return boundTextures.get(activeUnit) ?? null;
      if (pname === GL_FRAMEBUFFER_BINDING) return drawFbo;
      if (pname === GL_PACK_ALIGNMENT) return packAlignment;
      if (pname === GL_UNPACK_ALIGNMENT) return unpackAlignment;
      if (pname === GL_MAX_TEXTURE_SIZE) return 8192;
      if (pname === GL_IMPLEMENTATION_COLOR_READ_FORMAT) return GL_RGBA;
      if (pname === GL_IMPLEMENTATION_COLOR_READ_TYPE) return GL_HALF_FLOAT;
      return 0;
    },
    bindFramebuffer(target: number, fbo: WebGLFramebuffer | null): void {
      if (target === GL_FRAMEBUFFER) {
        readFbo = fbo;
        drawFbo = fbo;
      } else if (target === GL_READ_FRAMEBUFFER) {
        readFbo = fbo;
      } else if (target === GL_DRAW_FRAMEBUFFER) {
        drawFbo = fbo;
      }
    },
    framebufferTexture2D(target: number, _attachment: number, _texTarget: number, tex: WebGLTexture | null): void {
      const fbo = target === GL_READ_FRAMEBUFFER ? readFbo : drawFbo;
      const rec = fbo ? fbos.get(fbo) : undefined;
      if (rec) rec.attachment = tex;
    },
    checkFramebufferStatus(target: number): number {
      const fbo = target === GL_READ_FRAMEBUFFER ? readFbo : drawFbo;
      const rec = fbo ? fbos.get(fbo) : undefined;
      return rec?.attachment ? GL_FRAMEBUFFER_COMPLETE : 0;
    },
    texImage2D(
      _target: number,
      _level: number,
      internalFormat: number,
      w: number,
      h: number,
      _border: number,
      _format: number,
      type: number,
      pixels: ArrayBufferView | null,
    ): void {
      const tex = boundTextures.get(activeUnit);
      const rec = tex ? textures.get(tex) : undefined;
      if (!rec) return;
      rec.width = w;
      rec.height = h;
      rec.internalFormat = internalFormat;
      rec.words = new Uint16Array(w * h * 4);
      if (!pixels) return;
      if (type === GL_HALF_FLOAT && pixels instanceof Uint16Array) {
        rec.words.set(pixels.subarray(0, rec.words.length));
      } else if (type === GL_FLOAT && pixels instanceof Float32Array) {
        for (let i = 0; i < rec.words.length; i += 1) rec.words[i] = floatToHalf(pixels[i]!);
      } else if (type === GL_UNSIGNED_BYTE && pixels instanceof Uint8Array) {
        for (let i = 0; i < rec.words.length; i += 1) rec.words[i] = pixels[i]!;
      }
    },
    texSubImage2D(
      _target: number,
      _level: number,
      xoffset: number,
      yoffset: number,
      w: number,
      h: number,
      _format: number,
      type: number,
      pixels: ArrayBufferView,
    ): void {
      const tex = boundTextures.get(activeUnit);
      const rec = tex ? textures.get(tex) : undefined;
      if (!rec) return;
      if (type === GL_HALF_FLOAT && pixels instanceof Uint16Array) {
        for (let row = 0; row < h; row += 1) {
          const dstStart = ((yoffset + row) * rec.width + xoffset) * 4;
          const srcStart = row * w * 4;
          rec.words.set(pixels.subarray(srcStart, srcStart + w * 4), dstStart);
        }
      } else if (type === GL_FLOAT && pixels instanceof Float32Array) {
        for (let row = 0; row < h; row += 1) {
          const dstStart = ((yoffset + row) * rec.width + xoffset) * 4;
          const srcStart = row * w * 4;
          for (let i = 0; i < w * 4; i += 1) rec.words[dstStart + i] = floatToHalf(pixels[srcStart + i]!);
        }
      } else if (type === GL_UNSIGNED_BYTE && pixels instanceof Uint8Array) {
        for (let row = 0; row < h; row += 1) {
          const dstStart = ((yoffset + row) * rec.width + xoffset) * 4;
          const srcStart = row * w * 4;
          for (let i = 0; i < w * 4; i += 1) rec.words[dstStart + i] = pixels[srcStart + i]!;
        }
      }
    },
    blitFramebuffer(
      srcX0: number,
      srcY0: number,
      srcX1: number,
      srcY1: number,
      dstX0: number,
      dstY0: number,
      _dstX1: number,
      _dstY1: number,
    ): void {
      const srcTex = readFbo ? fbos.get(readFbo)?.attachment : null;
      const dstTex = drawFbo ? fbos.get(drawFbo)?.attachment : null;
      const src = srcTex ? textures.get(srcTex) : undefined;
      const dst = dstTex ? textures.get(dstTex) : undefined;
      if (!src || !dst) return;
      const bw = srcX1 - srcX0;
      const bh = srcY1 - srcY0;
      for (let row = 0; row < bh; row += 1) {
        const sStart = ((srcY0 + row) * src.width + srcX0) * 4;
        const dStart = ((dstY0 + row) * dst.width + dstX0) * 4;
        dst.words.set(src.words.subarray(sStart, sStart + bw * 4), dStart);
      }
    },
    readPixels(
      x: number,
      y: number,
      w: number,
      h: number,
      _format: number,
      type: number,
      dstData: ArrayBufferView,
    ): void {
      const srcTex = readFbo ? fbos.get(readFbo)?.attachment : null;
      const src = srcTex ? textures.get(srcTex) : undefined;
      if (!src) return;
      if (type === GL_HALF_FLOAT && dstData instanceof Uint16Array) {
        for (let row = 0; row < h; row += 1) {
          const sStart = ((y + row) * src.width + x) * 4;
          const dStart = row * w * 4;
          dstData.set(src.words.subarray(sStart, sStart + w * 4), dStart);
        }
      } else if (type === GL_FLOAT && dstData instanceof Float32Array) {
        for (let row = 0; row < h; row += 1) {
          const sStart = ((y + row) * src.width + x) * 4;
          const dStart = row * w * 4;
          for (let i = 0; i < w * 4; i += 1) dstData[dStart + i] = HALF_TO_FLOAT[src.words[sStart + i]!]!;
        }
      } else if (type === GL_UNSIGNED_BYTE && dstData instanceof Uint8Array) {
        for (let row = 0; row < h; row += 1) {
          const sStart = ((y + row) * src.width + x) * 4;
          const dStart = row * w * 4;
          for (let i = 0; i < w * 4; i += 1) dstData[dStart + i] = src.words[sStart + i]! & 0xff;
        }
      }
    },
  } as unknown as WebGL2RenderingContext;

  const resources = new ResourceManager(gl, {
    internalFormat: GL_RGBA16F,
    format: GL_RGBA,
    type: GL_HALF_FLOAT,
  });

  const recordOf = (id: string): MockTextureRecord | null => {
    const tex = resources.getTexture(id);
    return tex ? textures.get(tex.handle) ?? null : null;
  };

  const uploadTopDownRgba8ToLayer = (layerId: string, w: number, h: number, pixels: Uint8Array): void => {
    const tex = resources.ensureLayerTexture(layerId, w, h);
    const rec = textures.get(tex.handle)!;
    for (let y = 0; y < h; y += 1) {
      const glRow = h - 1 - y;
      const srcRow = y * w * 4;
      const dstRow = glRow * w * 4;
      for (let x = 0; x < w; x += 1) {
        const s = srcRow + x * 4;
        const d = dstRow + x * 4;
        rec.words[d] = SRGB_TO_HALF_LUT[pixels[s]!]!;
        rec.words[d + 1] = SRGB_TO_HALF_LUT[pixels[s + 1]!]!;
        rec.words[d + 2] = SRGB_TO_HALF_LUT[pixels[s + 2]!]!;
        rec.words[d + 3] = ALPHA_BYTE_TO_HALF_LUT[pixels[s + 3] ?? 255]!;
      }
    }
  };

  const readRegionSrgb = (layerId: string, rect: { x: number; y: number; w: number; h: number }): ReadbackPixels | null => {
    const rec = recordOf(layerId);
    if (!rec) return null;
    const out = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) {
      const y = rect.y + row;
      const glRow = rec.height - 1 - y;
      const srcRow = (glRow * rec.width + rect.x) * 4;
      const dstRow = row * rect.w * 4;
      for (let col = 0; col < rect.w; col += 1) {
        const s = srcRow + col * 4;
        const d = dstRow + col * 4;
        out[d] = HALF_TO_SRGB_BYTE_LUT[rec.words[s]!]!;
        out[d + 1] = HALF_TO_SRGB_BYTE_LUT[rec.words[s + 1]!]!;
        out[d + 2] = HALF_TO_SRGB_BYTE_LUT[rec.words[s + 2]!]!;
        out[d + 3] = Math.round(Math.min(1, Math.max(0, HALF_TO_FLOAT[rec.words[s + 3]!]!)) * 255);
      }
    }
    return { width: rect.w, height: rect.h, data: out };
  };

  const copyTextureWords = (sourceId: string, targetId: string): boolean => {
    const src = recordOf(sourceId);
    if (!src || sourceId === targetId) return false;
    const dstTex = resources.ensureLayerTexture(targetId, src.width, src.height);
    const dst = textures.get(dstTex.handle)!;
    dst.words.set(src.words);
    return true;
  };

  const evalCoveragePixel = (
    dstWords: Uint16Array,
    srcWords: Uint16Array,
    idx: number,
    rawCovByte: number,
    color: readonly [number, number, number, number],
    opacity: number,
    erase: boolean,
    effect?: import('@/model/EditorValueTypes').PaintCoverageEffect,
  ): void => {
    const cov = (rawCovByte / 255) * Math.min(1, Math.max(0, opacity));
    if (cov <= 0) {
      dstWords[idx] = srcWords[idx]!;
      dstWords[idx + 1] = srcWords[idx + 1]!;
      dstWords[idx + 2] = srcWords[idx + 2]!;
      dstWords[idx + 3] = srcWords[idx + 3]!;
      return;
    }
    const dr = HALF_TO_FLOAT[srcWords[idx]!]!;
    const dg = HALF_TO_FLOAT[srcWords[idx + 1]!]!;
    const db = HALF_TO_FLOAT[srcWords[idx + 2]!]!;
    const da = HALF_TO_FLOAT[srcWords[idx + 3]!]!;
    if (erase) {
      dstWords[idx] = floatToHalf(dr);
      dstWords[idx + 1] = floatToHalf(dg);
      dstWords[idx + 2] = floatToHalf(db);
      dstWords[idx + 3] = floatToHalf(da * (1 - cov));
      return;
    }
    if (effect?.type === 'dodge-burn') {
      const exp = effect.exposure;
      const adjust = (v: number): number => {
        const s = Math.min(1, Math.max(0, linearToSrgbByte(v) / 255));
        const adj = exp >= 0 ? 0.333333 * exp + s - 0.333333 * exp * s : Math.max(0, s * (1 + 0.333333 * exp));
        return srgbByteToLinear(adj * 255);
      };
      dstWords[idx] = floatToHalf(dr + (adjust(dr) - dr) * cov);
      dstWords[idx + 1] = floatToHalf(dg + (adjust(dg) - dg) * cov);
      dstWords[idx + 2] = floatToHalf(db + (adjust(db) - db) * cov);
      dstWords[idx + 3] = floatToHalf(da);
      return;
    }
    if (effect?.type === 'sponge') {
      const luma = 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
      const scale = effect.mode === 'desaturate' ? 1 - 0.5 * effect.rate : 1 + 0.5 * effect.rate;
      const nr = Math.max(0, luma + (dr - luma) * scale);
      const ng = Math.max(0, luma + (dg - luma) * scale);
      const nb = Math.max(0, luma + (db - luma) * scale);
      dstWords[idx] = floatToHalf(dr + (nr - dr) * cov);
      dstWords[idx + 1] = floatToHalf(dg + (ng - dg) * cov);
      dstWords[idx + 2] = floatToHalf(db + (nb - db) * cov);
      dstWords[idx + 3] = floatToHalf(da);
      return;
    }
    const srcA = Math.min(1, Math.max(0, color[3] * cov));
    const outA = srcA + da * (1 - srcA);
    const outR = outA > 1e-6 ? (color[0] * srcA + dr * da * (1 - srcA)) / outA : 0;
    const outG = outA > 1e-6 ? (color[1] * srcA + dg * da * (1 - srcA)) / outA : 0;
    const outB = outA > 1e-6 ? (color[2] * srcA + db * da * (1 - srcA)) / outA : 0;
    dstWords[idx] = floatToHalf(outR);
    dstWords[idx + 1] = floatToHalf(outG);
    dstWords[idx + 2] = floatToHalf(outB);
    dstWords[idx + 3] = floatToHalf(outA);
  };

  const applyImageBlock = (
    layerId: string,
    sourceId: string,
    w: number,
    h: number,
    rect: { x: number; y: number; w: number; h: number },
    pixels: Uint8Array,
    opacity: number,
    replace: boolean,
  ): boolean => {
    const dst = recordOf(layerId);
    const src = replace ? dst : recordOf(sourceId);
    if (!dst || !src || dst.width !== w || dst.height !== h || src.width !== w || src.height !== h) return false;
    if (
      !Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.w) || !Number.isInteger(rect.h)
      || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
      || rect.x + rect.w > w || rect.y + rect.h > h
      || pixels.byteLength !== rect.w * rect.h * 4
    ) {
      return false;
    }
    const srcCopy = src === dst && !replace ? src.words.slice() : src.words;
    const clampedOp = Math.min(1, Math.max(0, opacity));
    for (let row = 0; row < rect.h; row += 1) {
      const y = rect.y + row;
      const glRow = h - 1 - y;
      for (let col = 0; col < rect.w; col += 1) {
        const x = rect.x + col;
        const pIdx = (row * rect.w + col) * 4;
        const wIdx = (glRow * w + x) * 4;
        const pr = SRGB_TO_LINEAR_LUT[pixels[pIdx]!]!;
        const pg = SRGB_TO_LINEAR_LUT[pixels[pIdx + 1]!]!;
        const pb = SRGB_TO_LINEAR_LUT[pixels[pIdx + 2]!]!;
        const pa = (pixels[pIdx + 3] ?? 0) / 255;
        if (replace) {
          dst.words[wIdx] = SRGB_TO_HALF_LUT[pixels[pIdx]!]!;
          dst.words[wIdx + 1] = SRGB_TO_HALF_LUT[pixels[pIdx + 1]!]!;
          dst.words[wIdx + 2] = SRGB_TO_HALF_LUT[pixels[pIdx + 2]!]!;
          dst.words[wIdx + 3] = ALPHA_BYTE_TO_HALF_LUT[pixels[pIdx + 3] ?? 0]!;
        } else {
          const srcA = Math.min(1, Math.max(0, pa * clampedOp));
          const dr = HALF_TO_FLOAT[srcCopy[wIdx]!]!;
          const dg = HALF_TO_FLOAT[srcCopy[wIdx + 1]!]!;
          const db = HALF_TO_FLOAT[srcCopy[wIdx + 2]!]!;
          const da = HALF_TO_FLOAT[srcCopy[wIdx + 3]!]!;
          if (srcA <= 0) {
            dst.words[wIdx] = srcCopy[wIdx]!;
            dst.words[wIdx + 1] = srcCopy[wIdx + 1]!;
            dst.words[wIdx + 2] = srcCopy[wIdx + 2]!;
            dst.words[wIdx + 3] = srcCopy[wIdx + 3]!;
          } else {
            const outA = srcA + da * (1 - srcA);
            dst.words[wIdx] = floatToHalf(outA > 1e-6 ? (pr * srcA + dr * da * (1 - srcA)) / outA : 0);
            dst.words[wIdx + 1] = floatToHalf(outA > 1e-6 ? (pg * srcA + dg * da * (1 - srcA)) / outA : 0);
            dst.words[wIdx + 2] = floatToHalf(outA > 1e-6 ? (pb * srcA + db * da * (1 - srcA)) / outA : 0);
            dst.words[wIdx + 3] = floatToHalf(outA);
          }
        }
      }
    }
    return true;
  };

  const compositor = {
    readLayerPixelsSrgb: (layer: Layer) => readRegionSrgb(layer.id, { x: 0, y: 0, w: layer.sourceSize.w, h: layer.sourceSize.h }),
    readLayerRegionPixelsSrgb: (layer: Layer, rect: { x: number; y: number; w: number; h: number }) => readRegionSrgb(layer.id, rect),
    readCompositePixelsSrgb: (doc: { layers: readonly Layer[] }) => {
      const top = doc.layers[0];
      return top ? readRegionSrgb(top.id, { x: 0, y: 0, w: top.sourceSize.w, h: top.sourceSize.h }) : null;
    },
    readCompositeRegionPixelsSrgb: (doc: { layers: readonly Layer[] }, rect: { x: number; y: number; w: number; h: number }) => {
      const top = doc.layers[0];
      return top ? readRegionSrgb(top.id, rect) : null;
    },
    uploadPixelsToLayer: (layerId: string, w: number, h: number, pixels: Uint8Array) => uploadTopDownRgba8ToLayer(layerId, w, h, pixels),
    layerResourceWitness: (layerId: string) => ({ tex: recordOf(layerId) }),
    layerResourceWitnessMatches: () => false,
    compositeReadbackWitness: () => null,
    compositeReadbackWitnessMatches: () => false,
    adoptCachedCompositeRevision: () => undefined,
  } as unknown as Compositor;

  const bridge: import('@/state/editorStore').LayerResourceBridge = {
    createLayer: (layer) => { resources.ensureLayerTexture(layer.id, layer.sourceSize.w, layer.sourceSize.h); },
    duplicateLayer: (sourceId, layer) => { copyTextureWords(sourceId, layer.id); },
    disposeLayer: (id) => resources.dispose(id),
    disposeBackup: (id) => resources.dispose(id),
    captureDrawableTiles: (layerId, kind, sourceId, rects, opts) => resources.captureDrawableTiles(layerId, kind, sourceId, rects, opts),
    captureDrawableTilePair: (layerId, kind, beforeId, afterId, rects, opts) =>
      resources.captureDrawableTilePair(layerId, kind, beforeId, afterId, rects, opts),
    restoreDrawableTiles: (layerId, kind, tiles) => resources.restoreDrawableTiles(layerId, kind, tiles),
    restoreDrawableTilesChecked: (layerId, kind, desired, expected) =>
      resources.restoreDrawableTilesChecked(layerId, kind, desired, expected),
    flipLayer: () => undefined,
    rotateLayer: () => undefined,
    clearLayer: (id) => {
      const rec = recordOf(id);
      rec?.words.fill(0);
    },
    createMask: () => undefined,
    deleteMask: (id) => resources.setMask(id, undefined),
    copyLayer: (s, t) => copyTextureWords(s, t),
    stageLayerBackup: (s, t) => copyTextureWords(s, t),
    restoreLayer: (s, t) => copyTextureWords(s, t),
    copyLayerChecked: (s, t) => copyTextureWords(s, t),
    restoreLayerChecked: (s, t) => copyTextureWords(s, t),
    replaceLayer: (s, t) => { copyTextureWords(s, t); },
    copyMask: () => undefined,
    restoreMask: () => undefined,
    replaceMask: () => undefined,
    uploadMask: (id, w, h, d) => resources.uploadMaskData(id, w, h, d),
    readMaskPixels: () => null,
    readLayerPixels: (layer) => readRegionSrgb(layer.id, { x: 0, y: 0, w: layer.sourceSize.w, h: layer.sourceSize.h }),
    applyMask: () => undefined,
    applyCoverage: (id, _kind, w, h, cov, color, op, erase = false, _blend = 'normal', eff) => {
      const dst = recordOf(id);
      if (!dst || dst.width !== w || dst.height !== h) return;
      const srcCopy = dst.words.slice();
      for (let y = 0; y < h; y += 1) {
        const glRow = h - 1 - y;
        for (let x = 0; x < w; x += 1) {
          const cIdx = (y * w + x) * 4;
          const wIdx = (glRow * w + x) * 4;
          evalCoveragePixel(dst.words, srcCopy, wIdx, cov[cIdx] ?? 0, color, op, erase, eff);
        }
      }
    },
    applyCoverageRegion: (id, _kind, backupId, w, h, rect, cov, color, op, erase = false, _blend = 'normal', eff) => {
      const dst = recordOf(id);
      const backup = recordOf(backupId);
      if (!dst || !backup || dst.width !== w || dst.height !== h) return;
      const rx = Math.max(0, Math.min(rect.x, w - 1));
      const ry = Math.max(0, Math.min(rect.y, h - 1));
      const rw = Math.max(0, Math.min(rect.w, w - rx));
      const rh = Math.max(0, Math.min(rect.h, h - ry));
      if (rw <= 0 || rh <= 0 || cov.length < rw * rh * 4) return;
      for (let row = 0; row < rh; row += 1) {
        const y = ry + row;
        const glRow = h - 1 - y;
        for (let col = 0; col < rw; col += 1) {
          const x = rx + col;
          const cIdx = (row * rw + col) * 4;
          const wIdx = (glRow * w + x) * 4;
          evalCoveragePixel(dst.words, backup.words, wIdx, cov[cIdx] ?? 0, color, op, erase, eff);
        }
      }
    },
    applyImage: (id, _kind, w, h, px, op, rep = false) => {
      applyImageBlock(id, id, w, h, { x: 0, y: 0, w, h }, px, op, rep);
    },
    applyImageRegion: (id, _kind, sourceId, w, h, rect, px, op, rep = false) =>
      applyImageBlock(id, sourceId, w, h, rect, px, op, rep),
    applyDisplacementWarp: () => undefined,
    resampleDrawable: () => undefined,
    invalidateEffectCache: () => undefined,
    invalidateEffectCaches: () => undefined,
    captureHistogram: () => ({ bins: 256, red: new Uint32Array(256), green: new Uint32Array(256), blue: new Uint32Array(256), luminance: new Uint32Array(256), max: 1, sampleCount: 1 }),
    captureCompositeSample: () => null,
    getPerfStats: () => null,
    runBenchmark: () => null,
  };

  return {
    width,
    height,
    compositor,
    bridge,
    resetLayerPixels: (layerId, pixels) => uploadTopDownRgba8ToLayer(layerId, width, height, pixels),
    captureRawWords: (layerId, rect = { x: 0, y: 0, width, height }) =>
      resources.captureDrawableTiles(layerId, 'layer', layerId, [rect], { preferHalfFloat: true })[0]!.data.slice(),
    dispose: () => resources.disposeAll(),
  };
}

describe('raster tile history ordered overlapping tool matrix (unit + ResourceManager)', () => {
  it('undoes and redoes every ordered overlapping pair across all 14 raster tools with bit-exact half-float pixels', async () => {
    const backend = createFaithfulHalfFloatMatrixBackend(768, 768);
    try {
      await prepareRasterMatrix();
      const result = executeOrderedToolPairMatrix(backend);
      expect(result.failures).toEqual([]);
      expect(result.passed).toBe(RASTER_MATRIX_TOOLS.length * RASTER_MATRIX_TOOLS.length);
    } finally {
      backend.dispose();
    }
  }, 300_000);
});
