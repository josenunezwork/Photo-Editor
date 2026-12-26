import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync, zlibSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { deepPixelsToBottomUpHalfFloat } from '@/engine/deepPixelUpload';
import { CompositorReadback } from '@/engine/CompositorReadback';
import { Texture } from '@/engine/gl/texture';
import { encodeTiff16 } from '@/lib/export/tiff16';
import { encodeTiff } from '@/lib/export/tiff';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  RECOVERY_RESOURCE_RECORD_VERSION,
  computeRecoveryResourceHash,
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
} from '@/lib/platform/recoveryResourceCodec';
import { IndexedDbTileStore, type StoredRecoveryResourceRecord } from '@/lib/platform/tileStore';
import {
  DEEP_RASTER_ASSET_VERSION,
  createGimpshopArchive,
  decodeDeepRasterAsset,
  encodeDeepRasterAsset,
  parseGimpshopProject,
  readProjectDeepRasterAsset,
} from '@/lib/project/gimpshop';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { decodeImageSurface } from './decodeImageSurface';
import { RAW_WASM_SOURCE_PATH, decodeRawImage } from './rawImageDecode';
import { writeSyntheticDng } from './rawDng.testFixture';
import { decodeTiffDeep } from './tiffDecoder';

const rawWasm = new Uint8Array(readFileSync(resolve(process.cwd(), RAW_WASM_SOURCE_PATH)));

function halfToFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? Number.NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

function linearToSrgbFloat(linear: number): number {
  const c = linear <= 0 ? 0 : linear >= 1 ? 1 : linear;
  return c <= 0.003_130_8 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function srgbToLinearFloat(srgb: number): number {
  const c = srgb <= 0 ? 0 : srgb >= 1 ? 1 : srgb;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Faithful headless WebGL2 mock that stores RGBA16F binary16 texels uploaded via `texImage2D`
 * and executes the exact `linear_to_srgb` readback when `CompositorReadback.readTextureSrgb16`
 * calls `readPixels(..., RGBA, FLOAT, scratch)`.
 */
function createRgba16fPipelineMock() {
  const GL = {
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    UNSIGNED_BYTE: 0x1401,
    HALF_FLOAT: 0x140b,
    FLOAT: 0x1406,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    SCISSOR_TEST: 0x0c11,
    BLEND: 0x0be2,
    COLOR_BUFFER_BIT: 0x4000,
    NO_ERROR: 0,
    VIEWPORT: 0x0ba2,
    SCISSOR_BOX: 0x0c10,
    FRAMEBUFFER_BINDING: 0x8ca6,
    CURRENT_PROGRAM: 0x8b8d,
    ACTIVE_TEXTURE: 0x84e0,
    TEXTURE_BINDING_2D: 0x8069,
    VERTEX_ARRAY_BINDING: 0x85b5,
    UNPACK_ALIGNMENT: 0x0cf5,
    PACK_ALIGNMENT: 0x0d05,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    NONE: 0,
  };
  // Handles are objects, as WebGL's are.
  const textures = new Map<object | null, { width: number; height: number; internalFormat: number; halfData: Uint16Array | null; u8Data: Uint8Array | null }>();
  let boundTexture: object | null = null;
  let boundFramebuffer: object | null = null;
  let renderedSourceTexture: object | null = null;
  const fboAttachments = new Map<object | null, object>();
  const gl = {
    ...GL,
    createTexture: () => { const id = {}; textures.set(id, { width: 0, height: 0, internalFormat: 0, halfData: null, u8Data: null }); return id; },
    deleteTexture: (id: object) => { textures.delete(id); },
    activeTexture: vi.fn(),
    bindTexture: (_target: number, id: object | null) => { boundTexture = id; },
    texParameteri: vi.fn(),
    pixelStorei: vi.fn(),
    texImage2D: (
      _target: number, _level: number, internalFormat: number,
      width: number, height: number, _border: number, _format: number, type: number, data: ArrayBufferView | null,
    ) => {
      const rec = textures.get(boundTexture);
      if (!rec) return;
      rec.width = width;
      rec.height = height;
      rec.internalFormat = internalFormat;
      if (data instanceof Uint16Array && type === GL.HALF_FLOAT) {
        rec.halfData = data.slice();
      } else if (data instanceof Uint8Array && type === GL.UNSIGNED_BYTE) {
        rec.u8Data = data.slice();
      } else if (data === null) {
        rec.halfData = internalFormat === GL.RGBA16F ? new Uint16Array(width * height * 4) : null;
        rec.u8Data = internalFormat === GL.RGBA8 ? new Uint8Array(width * height * 4) : null;
      }
    },
    createFramebuffer: () => ({}),
    deleteFramebuffer: vi.fn(),
    bindFramebuffer: (_target: number, id: object | null) => { boundFramebuffer = id; },
    framebufferTexture2D: (_target: number, _att: number, _textarget: number, tex: object) => {
      fboAttachments.set(boundFramebuffer, tex);
    },
    checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
    viewport: vi.fn(),
    scissor: vi.fn(),
    disable: vi.fn(),
    enable: vi.fn(),
    isEnabled: () => false,
    clearColor: vi.fn(),
    clear: vi.fn(),
    useProgram: vi.fn(),
    bindVertexArray: vi.fn(),
    getError: () => GL.NO_ERROR,
    getParameter: (param: number) => {
      if (param === GL.VIEWPORT || param === GL.SCISSOR_BOX) return new Int32Array([0, 0, 1, 1]);
      if (param === GL.ACTIVE_TEXTURE) return GL.TEXTURE0;
      if (param === GL.UNPACK_ALIGNMENT || param === GL.PACK_ALIGNMENT) return 4;
      return null;
    },
    readPixels: (x: number, y: number, w: number, h: number, _format: number, type: number, out: Float32Array) => {
      expect(type).toBe(GL.FLOAT);
      const src = textures.get(renderedSourceTexture);
      expect(src?.halfData).not.toBeNull();
      // CompositorReadback's thumbnail shader flips bottom-up texture -> top-down output
      // and applies `linear_to_srgb(rgb)` while passing linear `a` through.
      for (let row = 0; row < h; row += 1) {
        const dstY = y + row;
        const texY = src!.height - 1 - dstY;
        for (let col = 0; col < w; col += 1) {
          const srcAt = (texY * src!.width + (x + col)) * 4;
          const dstAt = (row * w + col) * 4;
          out[dstAt] = linearToSrgbFloat(halfToFloat(src!.halfData![srcAt]!));
          out[dstAt + 1] = linearToSrgbFloat(halfToFloat(src!.halfData![srcAt + 1]!));
          out[dstAt + 2] = linearToSrgbFloat(halfToFloat(src!.halfData![srcAt + 2]!));
          out[dstAt + 3] = halfToFloat(src!.halfData![srcAt + 3]!);
        }
      }
    },
  } as unknown as WebGL2RenderingContext;

  const readback = Object.create(CompositorReadback.prototype) as CompositorReadback;
  Object.assign(readback, {
    gl,
    renderThumbnail: (texture: Texture) => {
      renderedSourceTexture = texture.handle;
    },
  });

  const layerTextures = new Map<string, Texture>();
  const compositor = Object.create(Compositor.prototype) as Compositor;
  const convertProgram = { use: vi.fn(), setUniform: vi.fn() };
  Object.assign(compositor, {
    gl,
    convertProgram,
    quad: {
      drawFullscreen: () => {
        // Simulates convertFragmentShader: reads RGBA8 sRGB staging texture (`boundTexture`),
        // flips Y, converts sRGB -> linear RGBA16F into the bound FBO's RGBA16F attachment.
        const src = textures.get(boundTexture);
        const dstId = fboAttachments.get(boundFramebuffer);
        const dst = dstId ? textures.get(dstId) : undefined;
        if (!src?.u8Data || !dst?.halfData) return;
        const { width, height } = dst;
        const f32 = new Float32Array(1);
        const u32 = new Uint32Array(f32.buffer);
        const toHalf = (v: number) => {
          f32[0] = v;
          const b = u32[0]!;
          const exp = ((b >>> 23) & 0xff) - 127;
          const mant = b & 0x7fffff;
          if (v <= 0) return 0;
          if (exp < -14) return Math.round(v * 2 ** 24);
          return ((exp + 15) << 10) | ((mant + 0x1000) >>> 13);
        };
        for (let ty = 0; ty < height; ty += 1) {
          const sy = height - 1 - ty;
          for (let x = 0; x < width; x += 1) {
            const s = (sy * width + x) * 4;
            const d = (ty * width + x) * 4;
            dst.halfData[d] = toHalf(srgbToLinearFloat(src.u8Data[s]! / 255));
            dst.halfData[d + 1] = toHalf(srgbToLinearFloat(src.u8Data[s + 1]! / 255));
            dst.halfData[d + 2] = toHalf(srgbToLinearFloat(src.u8Data[s + 2]! / 255));
            dst.halfData[d + 3] = toHalf(src.u8Data[s + 3]! / 255);
          }
        }
      },
    },
    previewTargetSizes: new Map(),
    resources: {
      ensureLayerTexture: (layerId: string, width: number, height: number) => {
        let tex = layerTextures.get(layerId);
        if (!tex) {
          tex = new Texture(gl, {
            width, height, internalFormat: GL.RGBA16F, format: GL.RGBA, type: GL.HALF_FLOAT,
          });
          layerTextures.set(layerId, tex);
        }
        return tex;
      },
      getTexture: (layerId: string) => layerTextures.get(layerId) ?? null,
    },
    materializeLazyBackupsForSource: vi.fn(),
    bumpLayerSourceRevision: vi.fn(),
    readback,
  });

  return { gl, compositor, readback, layerTextures, textures };
}

function encodePng16Rgba(width: number, height: number, samples: Uint16Array): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = crcTable[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 16;
  ihdr[9] = 6;
  const raw = new Uint8Array(height * (1 + width * 8));
  for (let y = 0; y < height; y += 1) {
    const rowAt = y * (1 + width * 8);
    raw[rowAt] = 0;
    for (let x = 0; x < width * 4; x += 1) {
      const v = samples[y * width * 4 + x]!;
      raw[rowAt + 1 + x * 2] = (v >>> 8) & 0xff;
      raw[rowAt + 1 + x * 2 + 1] = v & 0xff;
    }
  }
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function measureRampBanding(u16Rgba: Uint16Array, width: number, row: number): { distinct: number; maxStep: number } {
  const levels = new Set<number>();
  let maxStep = 0;
  let prev = -1;
  for (let x = 0; x < width; x += 1) {
    const v = u16Rgba[(row * width + x) * 4]!;
    levels.add(v);
    if (prev >= 0) maxStep = Math.max(maxStep, Math.abs(v - prev));
    prev = v;
  }
  return { distinct: levels.size, maxStep };
}

describe('decodeImageSurface deep-source flag, RGBA16F layer pipeline, and 16-bit TIFF export', () => {
  it('defaults to the bit-exact 8-bit path when deepSource is omitted or false', async () => {
    const width = 16;
    const height = 4;
    const src16 = new Uint16Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      src16[i * 4] = i * 1000;
      src16[i * 4 + 1] = i * 500;
      src16[i * 4 + 2] = 65_535 - i * 1000;
      src16[i * 4 + 3] = 65_535;
    }
    const tiff16Bytes = encodeTiff16({ width, height, data: src16 });
    const file = new File([tiff16Bytes as Uint8Array<ArrayBuffer>], 'ramp.tif', { type: 'image/tiff' });

    const defaultPayload = await decodeImageSurface({ file, width, height, resized: false, preview: false }, tiff16Bytes);
    const explicitFalse = await decodeImageSurface({ file, width, height, resized: false, preview: false, deepSource: false }, tiff16Bytes);
    expect('pixels' in defaultPayload).toBe(true);
    expect('deepPixels' in defaultPayload).toBe(false);
    expect(explicitFalse).toEqual(defaultPayload);

    // 8-bit PNG stays on 8-bit path even when deepSource is true.
    const png8Bytes = encodeRgba8Png({ width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(180) });
    const png8File = new File([png8Bytes as Uint8Array<ArrayBuffer>], 'flat.png', { type: 'image/png' });
    const png8Payload = await decodeImageSurface({ file: png8File, width: 4, height: 2, resized: false, preview: false, deepSource: true }, png8Bytes);
    expect('pixels' in png8Payload).toBe(true);

    // 8-bit TIFF stays on 8-bit path even when deepSource is true.
    const tiff8Bytes = encodeTiff({ width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(120) });
    const tiff8File = new File([tiff8Bytes as Uint8Array<ArrayBuffer>], 'flat8.tif', { type: 'image/tiff' });
    const tiff8Payload = await decodeImageSurface({ file: tiff8File, width: 4, height: 2, resized: false, preview: false, deepSource: true }, tiff8Bytes);
    expect('pixels' in tiff8Payload).toBe(true);
  });

  it('routes DNG RAW to linear RGBA16F (before TIFF sniffing) when deepSource is true', async () => {
    const { bytes, width, height } = writeSyntheticDng({
      patches: [[200, 120, 60], [60, 180, 220]], columns: 2, patchSize: 12,
    });
    const file = new File([bytes as Uint8Array<ArrayBuffer>], 'sample.dng', { type: 'image/x-adobe-dng' });
    const payload = await decodeImageSurface(
      { file, width, height, resized: false, preview: false, deepSource: true, rawWasm },
      bytes,
    );
    expect('deepPixels' in payload).toBe(true);
    if (!('deepPixels' in payload)) return;
    expect(payload.deepPixels.format).toBe('rgba16f-linear');
    expect(payload.deepPixels.width).toBe(width);
    expect(payload.deepPixels.height).toBe(height);
    // Left patch is warm orange (R > G > B in linear light).
    const p = (6 * width + 6) * 4;
    expect(halfToFloat(payload.deepPixels.data[p]!)).toBeGreaterThan(halfToFloat(payload.deepPixels.data[p + 1]!));
    expect(halfToFloat(payload.deepPixels.data[p + 1]!)).toBeGreaterThan(halfToFloat(payload.deepPixels.data[p + 2]!));
  });

  it('proves end-to-end 16-bit TIFF and 16-bit PNG gradients survive RGBA16F layer upload and 16-bit TIFF export without 8-bit banding', async () => {
    const width = 1024;
    const height = 4;
    // Ramp spanning sRGB 16384..49120 in steps of 32 (1024 distinct 16-bit values),
    // with row 0 bright and row 3 darker to also verify top-down <-> bottom-up orientation.
    const src16 = new Uint16Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4;
        const val = y === 3 ? 4_000 : 16_384 + x * 32;
        src16[at] = val;
        src16[at + 1] = val;
        src16[at + 2] = val;
        src16[at + 3] = 65_535;
      }
    }

    const tiffBytes = encodeTiff16({ width, height, data: src16 });
    const pngBytes = encodePng16Rgba(width, height, src16);
    const tiffFile = new File([tiffBytes as Uint8Array<ArrayBuffer>], 'ramp16.tif', { type: 'image/tiff' });
    const pngFile = new File([pngBytes as Uint8Array<ArrayBuffer>], 'ramp16.png', { type: 'image/png' });

    const { compositor, readback, layerTextures } = createRgba16fPipelineMock();

    // 1. Old 8-bit path (TIFF 16 -> 8-bit decode -> RGBA16F layer -> 16-bit readback -> 16-bit TIFF export).
    const oldPayload = await decodeImageSurface({ file: tiffFile, width, height, resized: false, preview: false }, tiffBytes);
    expect('pixels' in oldPayload).toBe(true);
    if (!('pixels' in oldPayload)) return;
    compositor.uploadPixelsToLayer('layer-8bit', width, height, oldPayload.pixels.data);
    const oldExportBytes = encodeTiff16(readback.readTextureSrgb16(layerTextures.get('layer-8bit')!, width, height));
    const oldReopened = decodeTiffDeep(oldExportBytes);
    const oldBand = measureRampBanding(oldReopened.data, width, 0);

    // 2. New 16-bit TIFF path.
    const deepTiffPayload = await decodeImageSurface({ file: tiffFile, width, height, resized: false, preview: false, deepSource: true }, tiffBytes);
    expect('deepPixels' in deepTiffPayload).toBe(true);
    if (!('deepPixels' in deepTiffPayload)) return;
    compositor.uploadDeepPixelsToLayer('layer-tiff16', deepTiffPayload.deepPixels);
    const deepTiffExport = encodeTiff16(readback.readTextureSrgb16(layerTextures.get('layer-tiff16')!, width, height));
    const deepTiffReopened = decodeTiffDeep(deepTiffExport);
    const deepTiffBand = measureRampBanding(deepTiffReopened.data, width, 0);

    // 3. New 16-bit PNG path.
    const deepPngPayload = await decodeImageSurface({ file: pngFile, width, height, resized: false, preview: false, deepSource: true }, pngBytes);
    expect('deepPixels' in deepPngPayload).toBe(true);
    if (!('deepPixels' in deepPngPayload)) return;
    compositor.uploadDeepPixelsToLayer('layer-png16', deepPngPayload.deepPixels);
    const deepPngExport = encodeTiff16(readback.readTextureSrgb16(layerTextures.get('layer-png16')!, width, height));
    const deepPngReopened = decodeTiffDeep(deepPngExport);
    const deepPngBand = measureRampBanding(deepPngReopened.data, width, 0);

    // Old 8-bit path is heavily banded (~129 levels, 257-unit steps).
    expect(oldBand.distinct).toBeLessThanOrEqual(135);
    expect(oldBand.maxStep).toBeGreaterThanOrEqual(256);

    // New 16-bit TIFF & PNG paths eliminate 8-bit banding (~1000+ levels, max step <= 48).
    expect(deepTiffBand.distinct).toBeGreaterThanOrEqual(950);
    expect(deepTiffBand.maxStep).toBeLessThanOrEqual(48);
    expect(deepPngBand.distinct).toBe(deepTiffBand.distinct);
    expect(deepPngBand.maxStep).toBe(deepTiffBand.maxStep);

    // Orientation check: row 0 stays ramp (~16384 at x=0, ~49120 at x=1023), row 3 stays dark (~4000).
    expect(Math.abs(deepTiffReopened.data[0]! - 16_384)).toBeLessThan(32);
    expect(Math.abs(deepTiffReopened.data[(0 * width + 1023) * 4]! - 49_120)).toBeLessThan(32);
    expect(Math.abs(deepTiffReopened.data[(3 * width + 0) * 4]! - 4_000)).toBeLessThan(32);
  });

  it('proves end-to-end synthetic DNG RAW ramp eliminates 8-bit banding through RGBA16F layer and 16-bit TIFF export', async () => {
    const width = 1024;
    const height = 8;
    // Build a 16-bit Bayer DNG with a smooth linear ramp (0.05..0.55) across 1024 pixels.
    const pixels = new Uint8Array(width * height * 2);
    const pv = new DataView(pixels.buffer);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const linear = 0.05 + (x / (width - 1)) * 0.5;
        pv.setUint16((y * width + x) * 2, Math.round(linear * 65_535), true);
      }
    }
    const XYZ_TO_SRGB = [
      3.2404542, -1.5371385, -0.4985314,
      -0.969266, 1.8760108, 0.041556,
      0.0556434, -0.2040259, 1.0572252,
    ];
    const SHORT = 3, LONG = 4, BYTE = 1, ASCII = 2, RATIONAL = 5, SRATIONAL = 10;
    const le = (type: number, values: readonly number[]) => {
      const size = type === SHORT ? 2 : type === LONG ? 4 : type === RATIONAL || type === SRATIONAL ? 8 : 1;
      const out = new Uint8Array(values.length * size);
      const dv = new DataView(out.buffer);
      values.forEach((v, i) => {
        if (type === SHORT) dv.setUint16(i * 2, v, true);
        else if (type === LONG) dv.setUint32(i * 4, v, true);
        else if (type === RATIONAL || type === SRATIONAL) {
          const d = 1_000_000;
          const n = Math.round(v * d);
          if (type === SRATIONAL) dv.setInt32(i * 8, n, true); else dv.setUint32(i * 8, n, true);
          dv.setUint32(i * 8 + 4, d, true);
        } else out[i] = v;
      });
      return out;
    };
    type E = { tag: number; type: number; count: number; value: Uint8Array };
    const mk = (tag: number, type: number, values: readonly number[]): E => ({ tag, type, count: values.length, value: le(type, values) });
    const asc = (tag: number, s: string): E => { const value = new TextEncoder().encode(s + '\0'); return { tag, type: ASCII, count: value.length, value }; };
    const entries: E[] = [
      mk(254, LONG, [0]), mk(256, LONG, [width]), mk(257, LONG, [height]), mk(258, SHORT, [16]),
      mk(259, SHORT, [1]), mk(262, SHORT, [32803]), asc(271, 'Synthetic'), asc(272, 'Ramp DNG'),
      mk(273, LONG, [0]), mk(274, SHORT, [1]), mk(277, SHORT, [1]), mk(278, LONG, [height]),
      mk(279, LONG, [pixels.length]), mk(33421, SHORT, [2, 2]), mk(33422, BYTE, [0, 1, 1, 2]),
      mk(50706, BYTE, [1, 4, 0, 0]), asc(50708, 'Synthetic Ramp DNG'),
      mk(50714, LONG, [0]), mk(50717, LONG, [65_535]),
      mk(50721, SRATIONAL, XYZ_TO_SRGB), mk(50728, RATIONAL, [1, 1, 1]),
    ];
    let extra = 8 + 2 + entries.length * 12 + 4;
    const placed = entries.map(item => {
      if (item.value.length <= 4) return { item, at: -1 };
      const at = extra;
      extra += item.value.length + (item.value.length & 1);
      return { item, at };
    });
    const dngBytes = new Uint8Array(extra + pixels.length);
    const dv = new DataView(dngBytes.buffer);
    dngBytes.set([0x49, 0x49, 42, 0]);
    dv.setUint32(4, 8, true);
    dv.setUint16(8, entries.length, true);
    placed.forEach(({ item, at }, idx) => {
      const base = 10 + idx * 12;
      dv.setUint16(base, item.tag, true);
      dv.setUint16(base + 2, item.type, true);
      dv.setUint32(base + 4, item.count, true);
      if (item.tag === 273) dv.setUint32(base + 8, extra, true);
      else if (at < 0) dngBytes.set(item.value, base + 8);
      else { dv.setUint32(base + 8, at, true); dngBytes.set(item.value, at); }
    });
    dngBytes.set(pixels, extra);

    const dngFile = new File([dngBytes as Uint8Array<ArrayBuffer>], 'ramp.dng', { type: 'image/x-adobe-dng' });
    const { compositor, readback, layerTextures } = createRgba16fPipelineMock();

    // Old 8-bit RAW path -> RGBA16F layer -> 16-bit TIFF export.
    const oldRaw = await decodeRawImage(dngBytes, { maxPixels: width * height, wasm: rawWasm });
    compositor.uploadPixelsToLayer('raw-8bit', width, height, oldRaw.data);
    const oldTiff = decodeTiffDeep(encodeTiff16(readback.readTextureSrgb16(layerTextures.get('raw-8bit')!, width, height)));
    const oldBand = measureRampBanding(oldTiff.data, width, 4);

    // New deep RAW path -> decodeImageSurface({ deepSource: true }) -> RGBA16F layer -> 16-bit TIFF export.
    const deepPayload = await decodeImageSurface(
      { file: dngFile, width, height, resized: false, preview: false, deepSource: true, rawWasm },
      dngBytes,
    );
    expect('deepPixels' in deepPayload).toBe(true);
    if (!('deepPixels' in deepPayload)) return;
    compositor.uploadDeepPixelsToLayer('raw-16f', deepPayload.deepPixels);
    const deepTiff = decodeTiffDeep(encodeTiff16(readback.readTextureSrgb16(layerTextures.get('raw-16f')!, width, height)));
    const deepBand = measureRampBanding(deepTiff.data, width, 4);

    expect(oldBand.distinct).toBeLessThan(150);
    expect(oldBand.maxStep).toBeGreaterThanOrEqual(256);
    expect(deepBand.distinct).toBeGreaterThan(800);
    expect(deepBand.maxStep).toBeLessThan(100);
  });
});

describe('versioned deep project (.gimpshop V8) and recovery (rgba16f-half) stored-data compatibility', () => {
  it('round-trips a V8 deep project, opens legacy V2 fixtures unchanged, and refuses unknown versions', async () => {
    const width = 64;
    const height = 4;
    const layer = createRasterLayer({ id: 'deep-layer', name: 'Deep Photo', width, height });
    const doc = createDocument({ id: 'doc-deep', name: 'Deep Project', width, height, layers: [layer], activeLayerId: layer.id });
    const viewport = { zoom: 1, panX: 0, panY: 0 };

    // 1. Legacy V2 fixture written without deep pixels (identical to current code).
    const pixels8 = new Uint8Array(width * height * 4).fill(150);
    const legacyV2Bytes = await createGimpshopArchive({
      document: doc,
      viewport,
      readLayerPixels: () => ({ width, height, data: pixels8 }),
      readMaskPixels: () => null,
    });
    const parsedLegacy = await parseGimpshopProject(new File([legacyV2Bytes as Uint8Array<ArrayBuffer>], 'legacy.gimpshop'));
    expect(parsedLegacy.manifest.version).toBe(2);
    expect(parsedLegacy.manifest.layers[0]?.deepRasterAsset).toBeUndefined();
    expect(parsedLegacy.manifest.layers[0]?.rasterAsset).toBe('layers/deep-layer.png');

    // 2. V8 deep project carrying linear half-float pixels.
    const src16 = new Uint16Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      src16[i * 4] = 16_384 + (i % width) * 64;
      src16[i * 4 + 1] = 20_000;
      src16[i * 4 + 2] = 30_000;
      src16[i * 4 + 3] = 65_535;
    }
    const halfData = deepPixelsToBottomUpHalfFloat({ format: 'rgba16-srgb', width, height, data: src16 });
    const deepV8Bytes = await createGimpshopArchive({
      document: doc,
      viewport,
      // Deep pixels are additive: the 8-bit pixels are still written (review F2).
      readLayerPixels: () => ({ width, height, data: pixels8 }),
      readLayerDeepPixels: () => ({ format: 'rgba16f-half', width, height, data: halfData }),
      readMaskPixels: () => null,
    });
    const parsedV8 = await parseGimpshopProject(new File([deepV8Bytes as Uint8Array<ArrayBuffer>], 'deep.gimpshop'));
    expect(parsedV8.manifest.version).toBe(8);
    expect(parsedV8.manifest.layers[0]?.deepRasterAsset).toBe('layers/deep-layer.deep.bin');
    expect(parsedV8.manifest.layers[0]?.deepRasterFormat).toBe('rgba16f-half');
    expect(parsedV8.manifest.layers[0]?.rasterAsset).toBe('layers/deep-layer.png');
    const restored = readProjectDeepRasterAsset(parsedV8, parsedV8.manifest.layers[0]!.deepRasterAsset!);
    expect(restored.format).toBe('rgba16f-half');
    expect(restored.width).toBe(width);
    expect(restored.height).toBe(height);
    expect(restored.data).toEqual(halfData);

    // 3. Unknown manifest version (V10) refused.
    const entries = unzipSync(deepV8Bytes);
    const manifestObj = JSON.parse(strFromU8(entries['manifest.json']!)) as Record<string, unknown>;
    manifestObj.version = 10;
    const futureManifestArchive = zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify(manifestObj)) });
    await expect(parseGimpshopProject(new File([futureManifestArchive as Uint8Array<ArrayBuffer>], 'future.gimpshop')))
      .rejects.toThrow(/newer build of /i);

    // 4. Unknown binary deep-asset version (GSDP v2 and v0) refused.
    const badVersionAsset = encodeDeepRasterAsset({ format: 'rgba16f-half', width, height, data: halfData });
    new DataView(badVersionAsset.buffer).setUint16(4, DEEP_RASTER_ASSET_VERSION + 1, true);
    expect(() => decodeDeepRasterAsset(badVersionAsset)).toThrow(/Unsupported deep raster asset version/i);
    const badAssetArchive = zipSync({ ...entries, 'layers/deep-layer.deep.bin': badVersionAsset });
    await expect(parseGimpshopProject(new File([badAssetArchive as Uint8Array<ArrayBuffer>], 'bad-asset-ver.gimpshop')))
      .rejects.toThrow(/Unsupported deep raster asset version/i);

    // 5. Truncated deep-asset payload (torn write) refused.
    const truncatedAsset = encodeDeepRasterAsset({ format: 'rgba16f-half', width, height, data: halfData }).subarray(0, 32);
    expect(() => decodeDeepRasterAsset(truncatedAsset)).toThrow(/payload length/i);
  });

  it('round-trips deep rgba16f-half recovery resources, keeps old rgba8/mask8 fixtures identical, and refuses unknown versions/corrupt bytes', () => {
    // 1. Old-format fixture produced as current code writes it (no recordVersion property).
    const rgba8 = new Uint8Array(8 * 4 * 4);
    for (let i = 0; i < rgba8.length; i += 1) rgba8[i] = (i * 17) & 0xff;
    const legacyHash = computeRecoveryResourceHash('rgba8', 8, 4, rgba8);
    expect(legacyHash.startsWith('rgba8:8x4:')).toBe(true);
    const encodedLegacy = encodeRecoveryPixelResource({ kind: 'rgba8', width: 8, height: 4, pixels: rgba8 });
    expect('recordVersion' in encodedLegacy).toBe(false);
    const oldFixtureRecord = {
      contentHash: legacyHash,
      format: 'rgba8' as const,
      width: 8,
      height: 4,
      rawByteLength: rgba8.byteLength,
      compression: 'raw' as const,
      compressed: rgba8.slice(),
    };
    const decodedOld = decodeRecoveryPixelResource(oldFixtureRecord);
    expect(decodedOld).not.toBeNull();
    expect(decodedOld!.format).toBe('rgba8');
    expect(decodedOld!.data).toEqual(rgba8);

    // 2. Deep rgba16f-half recovery resource round-trip.
    const width = 32;
    const height = 4;
    const halfWords = new Uint16Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      halfWords[i * 4] = 0x3000 + (i & 0x3ff);
      halfWords[i * 4 + 1] = 0x3400;
      halfWords[i * 4 + 2] = 0x3800;
      halfWords[i * 4 + 3] = 0x3c00;
    }
    const deepRaw = new Uint8Array(halfWords.buffer.slice(0));
    const encodedDeep = encodeRecoveryPixelResource({ kind: 'rgba16f-half', width, height, pixels: deepRaw });
    expect(encodedDeep.format).toBe('rgba16f-half');
    expect(encodedDeep.recordVersion).toBe(RECOVERY_RESOURCE_RECORD_VERSION);
    expect(encodedDeep.contentHash.startsWith('rgba16f-half:32x4:')).toBe(true);
    expect(encodedDeep.rawByteLength).toBe(width * height * 8);

    const decodedDeep = decodeRecoveryPixelResource({
      contentHash: encodedDeep.contentHash,
      format: encodedDeep.format,
      recordVersion: encodedDeep.recordVersion,
      width,
      height,
      rawByteLength: encodedDeep.rawByteLength,
      compression: encodedDeep.compression,
      compressed: encodedDeep.compressed!,
    });
    expect(decodedDeep).not.toBeNull();
    expect(decodedDeep!.format).toBe('rgba16f-half');
    expect(decodedDeep!.data).toEqual(deepRaw);

    // 3. Unknown recordVersion refused.
    for (const badVersion of [0, 2, 99, -1]) {
      expect(decodeRecoveryPixelResource({
        contentHash: encodedDeep.contentHash,
        format: encodedDeep.format,
        recordVersion: badVersion,
        width,
        height,
        rawByteLength: encodedDeep.rawByteLength,
        compression: encodedDeep.compression,
        compressed: encodedDeep.compressed!,
      })).toBeNull();
    }

    // 4. Unknown format refused.
    expect(decodeRecoveryPixelResource({
      contentHash: encodedDeep.contentHash,
      format: 'rgba32f' as unknown as 'rgba16f-half',
      recordVersion: 1,
      width,
      height,
      rawByteLength: encodedDeep.rawByteLength,
      compression: encodedDeep.compression,
      compressed: encodedDeep.compressed!,
    })).toBeNull();

    // 5. Torn/corrupt byte refused by contentHash guard.
    const damaged = encodedDeep.compressed!.slice();
    damaged[0] ^= 0xff;
    expect(decodeRecoveryPixelResource({
      contentHash: encodedDeep.contentHash,
      format: encodedDeep.format,
      recordVersion: 1,
      width,
      height,
      rawByteLength: encodedDeep.rawByteLength,
      compression: encodedDeep.compression,
      compressed: damaged,
    })).toBeNull();
  });

  it('round-trips deep rgba16f-half and legacy rgba8 resources through IndexedDbTileStore and refuses unknown versions and torn writes', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const dbName = `deep-recovery-test-${String(Math.random()).slice(2)}`;
    const store = new IndexedDbTileStore({ databaseName: dbName });

    const width = 16;
    const height = 4;
    const halfWords = new Uint16Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      halfWords[i * 4] = 0x3100 + i;
      halfWords[i * 4 + 1] = 0x3500;
      halfWords[i * 4 + 2] = 0x3900;
      halfWords[i * 4 + 3] = 0x3c00;
    }
    const deepRaw = new Uint8Array(halfWords.buffer.slice(0));
    const encodedDeep = encodeRecoveryPixelResource({ kind: 'rgba16f-half', width, height, pixels: deepRaw });
    const legacyRaw = new Uint8Array(width * height * 4).fill(99);
    const encodedLegacy = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels: legacyRaw });

    const deepRecord: StoredRecoveryResourceRecord = {
      contentHash: encodedDeep.contentHash,
      format: encodedDeep.format,
      recordVersion: encodedDeep.recordVersion,
      width,
      height,
      rawByteLength: encodedDeep.rawByteLength,
      byteLength: encodedDeep.byteLength,
      compression: encodedDeep.compression,
      compressedChecksum: encodedDeep.compressedChecksum,
      data: encodedDeep.compressed!,
      savedAt: 1,
    };
    const legacyRecord: StoredRecoveryResourceRecord = {
      contentHash: encodedLegacy.contentHash,
      format: encodedLegacy.format,
      width,
      height,
      rawByteLength: encodedLegacy.rawByteLength,
      byteLength: encodedLegacy.byteLength,
      compression: encodedLegacy.compression,
      compressedChecksum: encodedLegacy.compressedChecksum,
      data: encodedLegacy.compressed!,
      savedAt: 1,
    };

    await store.putResource(deepRecord);
    await store.putResource(legacyRecord);
    await store.commitResourceDocument(
      {
        documentId: 'doc-1',
        estimatedBytes: encodedDeep.byteLength + encodedLegacy.byteLength,
        payload: { kind: 'deep-test' },
        resourceIds: ['layer-deep', 'layer-8bit'],
        resourceHashes: [encodedDeep.contentHash, encodedLegacy.contentHash],
        savedAt: 1,
        sessionKey: 'tab-1',
        version: 1,
      },
      [encodedDeep.contentHash, encodedLegacy.contentHash],
    );

    const snapshot = await store.loadResourceDocumentSnapshotIf('doc-1', () => [
      { resourceId: 'layer-deep', contentHash: encodedDeep.contentHash, format: 'rgba16f-half', width, height },
      { resourceId: 'layer-8bit', contentHash: encodedLegacy.contentHash, format: 'rgba8', width, height },
    ]);
    expect(snapshot).not.toBeNull();
    const loadedDeep = snapshot!.resourcesByHash.get(encodedDeep.contentHash)!;
    expect(loadedDeep.recordVersion).toBe(RECOVERY_RESOURCE_RECORD_VERSION);
    expect(decodeRecoveryPixelResource(loadedDeep)?.data).toEqual(deepRaw);
    const loadedLegacy = snapshot!.resourcesByHash.get(encodedLegacy.contentHash)!;
    expect(loadedLegacy.recordVersion).toBeUndefined();
    expect(decodeRecoveryPixelResource(loadedLegacy)?.data).toEqual(legacyRaw);

    // Unknown recordVersion refused on both write (putResource) and raw IDB read (loadRecoveryResource).
    await expect(store.putResource({ ...deepRecord, contentHash: 'rgba16f-half:16x4:future-v2', recordVersion: 2 }))
      .rejects.toThrow(/Invalid recovery pixel resource record/i);
    await new Promise<void>((resolveWrite, rejectWrite) => {
      const openReq = indexedDB.open(dbName);
      openReq.onerror = () => rejectWrite(openReq.error);
      openReq.onsuccess = () => {
        try {
          const db = openReq.result;
          const tx = db.transaction('resources', 'readwrite');
          tx.objectStore('resources').put({ ...deepRecord, contentHash: 'rgba16f-half:16x4:future-v2', recordVersion: 2 }, 'rgba16f-half:16x4:future-v2');
          tx.oncomplete = () => { db.close(); resolveWrite(); };
          tx.onerror = () => { db.close(); rejectWrite(tx.error); };
        } catch (err) {
          rejectWrite(err);
        }
      };
    });
    const futureLoaded = await store.loadRecoveryResource('rgba16f-half:16x4:future-v2');
    expect(futureLoaded).toBeNull();

    // Torn-write / crash between putResource and commitResourceDocument: missing resource refused cleanly.
    await expect(store.commitResourceDocument(
      {
        documentId: 'doc-torn',
        estimatedBytes: encodedDeep.byteLength,
        payload: { kind: 'deep-torn' },
        resourceIds: ['layer-deep'],
        resourceHashes: ['rgba16f-half:16x4:never-written'],
        savedAt: 2,
        sessionKey: 'tab-1',
        version: 1,
      },
      ['rgba16f-half:16x4:never-written'],
    )).rejects.toThrow(/missing pixel resource/i);
  });
});
