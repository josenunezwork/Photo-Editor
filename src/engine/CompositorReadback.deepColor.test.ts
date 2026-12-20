import { describe, expect, it, vi } from 'vitest';

import {
  CompositorReadback,
  DEEP_READBACK_BAND_SCRATCH_BYTES,
  deepReadbackBandRows,
  quantizeFloatRgbaToU16,
  quantizeUnitFloatToU16,
} from './CompositorReadback';
import type { Texture } from './gl/texture';

/**
 * Pure halves of the deep-color readback (ADR 0017). The GPU half — float
 * framebuffer render + banded `readPixels(RGBA, FLOAT)` — executes nowhere
 * headless and is owner-verified in a real browser.
 */

describe('quantizeUnitFloatToU16', () => {
  it('maps the canonical table exactly', () => {
    expect(quantizeUnitFloatToU16(0)).toBe(0);
    expect(quantizeUnitFloatToU16(1)).toBe(65_535);
    expect(quantizeUnitFloatToU16(0.5)).toBe(32_768);
  });

  it('clamps out-of-range values instead of wrapping', () => {
    expect(quantizeUnitFloatToU16(-0.25)).toBe(0);
    expect(quantizeUnitFloatToU16(-Infinity)).toBe(0);
    expect(quantizeUnitFloatToU16(1.0001)).toBe(65_535);
    expect(quantizeUnitFloatToU16(Infinity)).toBe(65_535);
  });

  it('rounds to nearest rather than truncating', () => {
    expect(quantizeUnitFloatToU16(1 / 65_535)).toBe(1);
    expect(quantizeUnitFloatToU16(0.4 / 65_535)).toBe(0);
    expect(quantizeUnitFloatToU16(0.6 / 65_535)).toBe(1);
  });
});

describe('quantizeFloatRgbaToU16', () => {
  it('treats alpha exactly like the color channels', () => {
    const source = Float32Array.from([0, 0.5, 1, 0.5]);
    const target = new Uint16Array(4);
    quantizeFloatRgbaToU16(source, 4, target, 0);
    expect(Array.from(target)).toEqual([0, 32_768, 65_535, 32_768]);
    // The alpha slot (index 3) got the same mapping the green slot (index 1) did.
    expect(target[3]).toBe(target[1]);
  });

  it('writes only the requested band at the requested offset', () => {
    const source = Float32Array.from([1, 1, 1, 1, 0.25, 0.25, 0.25, 0.25]);
    const target = new Uint16Array(12).fill(7);
    quantizeFloatRgbaToU16(source, 4, target, 4);
    expect(Array.from(target.subarray(0, 4))).toEqual([7, 7, 7, 7]);
    expect(Array.from(target.subarray(4, 8))).toEqual([65_535, 65_535, 65_535, 65_535]);
    expect(Array.from(target.subarray(8, 12))).toEqual([7, 7, 7, 7]);
  });

  it('clamps negatives and over-range values inside the band loop', () => {
    const source = Float32Array.from([-1, 2, 0.5, Number.NaN]);
    const target = new Uint16Array(4);
    quantizeFloatRgbaToU16(source, 4, target, 0);
    // NaN fails both clamp comparisons and quantizes through Math.round(NaN * k) → NaN → 0
    // via the Uint16Array store (ToIntegerOrInfinity(NaN) = 0): a defined, bounded result.
    expect(Array.from(target)).toEqual([0, 65_535, 32_768, 0]);
  });

  it('throws instead of silently reading or writing out of range', () => {
    const source = new Float32Array(4);
    const target = new Uint16Array(4);
    expect(() => quantizeFloatRgbaToU16(source, 8, target, 0)).toThrow(/exceeds its buffers/);
    expect(() => quantizeFloatRgbaToU16(source, 4, target, 1)).toThrow(/exceeds its buffers/);
  });
});

describe('deepReadbackBandRows', () => {
  it('keeps one reused scratch at or under the 32 MB ceiling', () => {
    const width = 2550; // Print preset
    const rows = deepReadbackBandRows(width);
    expect(rows * width * 16).toBeLessThanOrEqual(DEEP_READBACK_BAND_SCRATCH_BYTES);
    expect((rows + 1) * width * 16).toBeGreaterThan(DEEP_READBACK_BAND_SCRATCH_BYTES);
  });

  it('never returns fewer than one row, even when a single row exceeds the cap', () => {
    expect(deepReadbackBandRows(16_384, 1024)).toBe(1);
  });

  it('rejects non-positive or fractional widths', () => {
    expect(() => deepReadbackBandRows(0)).toThrow(/positive integer/);
    expect(() => deepReadbackBandRows(2.5)).toThrow(/positive integer/);
  });
});

describe('CompositorReadback.readTextureSrgb16 banded FBO allocation', () => {
  it('allocates a bandRows-tall RGBA32F FBO instead of full height and preserves exact top-to-bottom row ordering', () => {
    // 4096 x 1200 -> bandRows = floor(32 MiB / (4096 * 16)) = 512 rows (3 bands: 512, 512, 176).
    // FBO must be 4096 x 512 (32 MiB RGBA32F), never 4096 x 1200 (75 MiB).
    const width = 4096;
    const height = 1200;
    const expectedBandRows = deepReadbackBandRows(width);
    expect(expectedBandRows).toBe(512);

    const GL = {
      TEXTURE_2D: 0x0de1,
      TEXTURE0: 0x84c0,
      ACTIVE_TEXTURE: 0x84e0,
      TEXTURE_BINDING_2D: 0x8069,
      FRAMEBUFFER: 0x8d40,
      FRAMEBUFFER_BINDING: 0x8ca6,
      CURRENT_PROGRAM: 0x8b8d,
      VIEWPORT: 0x0ba2,
      SCISSOR_BOX: 0x0c10,
      SCISSOR_TEST: 0x0c11,
      COLOR_ATTACHMENT0: 0x8ce0,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      RGBA: 0x1908,
      RGBA16F: 0x881a,
      RGBA32F: 0x8814,
      HALF_FLOAT: 0x140b,
      FLOAT: 0x1406,
      NEAREST: 0x2600,
      CLAMP_TO_EDGE: 0x812f,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      NO_ERROR: 0,
    } as const;

    const allocatedTargets: Array<{ w: number; h: number; internalFormat: number }> = [];
    const renderCalls: Array<{ originY: number; bandHeight: number; resample: boolean }> = [];
    const readPixelCalls: Array<{ y: number; h: number }> = [];
    let activeBandOriginY = 0;

    const gl = {
      ...GL,
      isContextLost: () => false,
      isEnabled: () => false,
      enable: vi.fn(),
      disable: vi.fn(),
      getError: () => GL.NO_ERROR,
      getParameter: (param: number) => {
        if (param === GL.VIEWPORT || param === GL.SCISSOR_BOX) return new Int32Array([0, 0, 1, 1]);
        if (param === GL.ACTIVE_TEXTURE) return GL.TEXTURE0;
        return null;
      },
      activeTexture: vi.fn(),
      createTexture: vi.fn(() => ({})),
      deleteTexture: vi.fn(),
      bindTexture: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D: vi.fn((
        _target: number, _level: number, internalFormat: number,
        w: number, h: number,
      ) => {
        allocatedTargets.push({ w, h, internalFormat });
      }),
      createFramebuffer: vi.fn(() => ({})),
      deleteFramebuffer: vi.fn(),
      bindFramebuffer: vi.fn(),
      framebufferTexture2D: vi.fn(),
      checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
      viewport: vi.fn(),
      scissor: vi.fn(),
      useProgram: vi.fn(),
      readPixels: (x: number, y: number, w: number, h: number, _format: number, type: number, out: Float32Array) => {
        expect(x).toBe(0);
        expect(y).toBe(0);
        expect(type).toBe(GL.FLOAT);
        readPixelCalls.push({ y, h });
        // Simulate regionSampleFragmentShader output: row k in the band FBO holds top-down image row (activeBandOriginY + k).
        for (let row = 0; row < h; row += 1) {
          const imageY = activeBandOriginY + row;
          const r = imageY / (height - 1);
          const g = 1 - r;
          const b = 0.5;
          const a = 1;
          const rowStart = row * w * 4;
          out[rowStart] = r;
          out[rowStart + 1] = g;
          out[rowStart + 2] = b;
          out[rowStart + 3] = a;
        }
      },
    } as unknown as WebGL2RenderingContext;

    const readback = Object.create(CompositorReadback.prototype) as CompositorReadback;
    Object.assign(readback, {
      gl,
      regionSampleProgram: {},
      renderRegionSample: (
        _tex: Texture,
        _x: number,
        originY: number,
        _regionW: number,
        regionH: number,
        _srcW: number,
        _srcH: number,
        _maskOnly: boolean,
        _tx: number,
        _ty: number,
        _packed: boolean,
        resample: boolean,
      ) => {
        activeBandOriginY = originY;
        renderCalls.push({ originY, bandHeight: regionH, resample });
      },
    });

    const sourceTex = { width, height } as unknown as Texture;
    const result = readback.readTextureSrgb16(sourceTex, width, height);

    // Exactly one band-sized RGBA32F FBO allocated (4096 x 512, never 4096 x 1200).
    expect(allocatedTargets).toEqual([{ w: width, h: expectedBandRows, internalFormat: GL.RGBA32F }]);
    expect(renderCalls).toEqual([
      { originY: 0, bandHeight: 512, resample: false },
      { originY: 512, bandHeight: 512, resample: false },
      { originY: 1024, bandHeight: 176, resample: false },
    ]);
    expect(readPixelCalls).toEqual([
      { y: 0, h: 512 },
      { y: 0, h: 512 },
      { y: 0, h: 176 },
    ]);

    // Verify top-to-bottom ordering across all three bands (row 0, band boundary 512, bottom row 1199).
    for (const row of [0, 1, 511, 512, 1023, 1024, height - 1]) {
      const idx = row * width * 4;
      const expectedR = quantizeUnitFloatToU16(row / (height - 1));
      const expectedG = quantizeUnitFloatToU16(1 - row / (height - 1));
      expect(result.data[idx]).toBe(expectedR);
      expect(result.data[idx + 1]).toBe(expectedG);
      expect(result.data[idx + 2]).toBe(quantizeUnitFloatToU16(0.5));
      expect(result.data[idx + 3]).toBe(65_535);
    }
  });
});

/** IEEE binary16 rounding (round-to-nearest), the precision an RGBA16F target stores. */
function roundToHalf(value: number): number {
  if (value === 0) return 0;
  const exponent = Math.max(Math.floor(Math.log2(Math.abs(value))), -14);
  const ulp = 2 ** (exponent - 10);
  return Math.round(value / ulp) * ulp;
}

/**
 * Mock WebGL2 whose float framebuffer stores what its internal format can
 * hold: RGBA32F keeps the shader's float exactly, RGBA16F rounds it to half.
 */
function deepPrecisionGl(options: { refuse32F?: boolean; shaderValue: (pixelIndex: number) => number }) {
  const GL = {
    TEXTURE_2D: 0x0de1, TEXTURE0: 0x84c0, ACTIVE_TEXTURE: 0x84e0, TEXTURE_BINDING_2D: 0x8069,
    FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6, CURRENT_PROGRAM: 0x8b8d, VIEWPORT: 0x0ba2,
    SCISSOR_BOX: 0x0c10, SCISSOR_TEST: 0x0c11, COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5,
    FRAMEBUFFER_UNSUPPORTED: 0x8cdd, RGBA: 0x1908, RGBA16F: 0x881a, RGBA32F: 0x8814, HALF_FLOAT: 0x140b,
    FLOAT: 0x1406, NEAREST: 0x2600, CLAMP_TO_EDGE: 0x812f, TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, NO_ERROR: 0,
    INVALID_OPERATION: 0x0502,
  } as const;
  const allocated: Array<{ internalFormat: number; type: number }> = [];
  const pendingErrors: number[] = [];
  let storedFormat = 0;
  const gl = {
    ...GL,
    isContextLost: () => false,
    isEnabled: () => false,
    enable: vi.fn(),
    disable: vi.fn(),
    getError: () => pendingErrors.shift() ?? GL.NO_ERROR,
    getParameter: (param: number) => {
      if (param === GL.VIEWPORT || param === GL.SCISSOR_BOX) return new Int32Array([0, 0, 1, 1]);
      if (param === GL.ACTIVE_TEXTURE) return GL.TEXTURE0;
      return null;
    },
    activeTexture: vi.fn(),
    createTexture: vi.fn(() => ({})),
    deleteTexture: vi.fn(),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn((_t: number, _l: number, internalFormat: number, _w: number, _h: number, _b: number, _f: number, type: number) => {
      allocated.push({ internalFormat, type });
      storedFormat = internalFormat;
      if (options.refuse32F && internalFormat === GL.RGBA32F) pendingErrors.push(GL.INVALID_OPERATION);
    }),
    createFramebuffer: vi.fn(() => ({})),
    deleteFramebuffer: vi.fn(),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: () => (options.refuse32F && storedFormat === GL.RGBA32F
      ? GL.FRAMEBUFFER_UNSUPPORTED : GL.FRAMEBUFFER_COMPLETE),
    viewport: vi.fn(),
    scissor: vi.fn(),
    useProgram: vi.fn(),
    readPixels: (_x: number, _y: number, w: number, h: number, _format: number, _type: number, out: Float32Array) => {
      for (let index = 0; index < w * h; index += 1) {
        const exact = Math.fround(options.shaderValue(index));
        const stored = storedFormat === GL.RGBA16F ? roundToHalf(exact) : exact;
        out.fill(stored, index * 4, index * 4 + 3);
        out[index * 4 + 3] = 1;
      }
    },
  } as unknown as WebGL2RenderingContext;
  return { GL, gl, allocated, pendingErrors };
}

function deepReadback(gl: WebGL2RenderingContext): CompositorReadback {
  const readback = Object.create(CompositorReadback.prototype) as CompositorReadback;
  Object.assign(readback, { gl, regionSampleProgram: {}, renderRegionSample: vi.fn(), renderPixelSample: vi.fn() });
  return readback;
}

describe('CompositorReadback 16-bit precision', () => {
  it('keeps every one of 65,536 sRGB codes in a 16-bit export, midtones and highlights included', () => {
    // 256 x 256 = 65,536 pixels, pixel i carries sRGB code i: one band (bandRows 8192).
    const { GL, gl, allocated } = deepPrecisionGl({ shaderValue: (index) => index / 65_535 });
    const result = deepReadback(gl).readTextureSrgb16({ width: 256, height: 256 } as unknown as Texture, 256, 256);
    // Highlights (32768..65535) hold all 32,768 distinct codes, not 1,024 steps of 32.
    expect(new Set(Array.from({ length: 32_768 }, (_, i) => result.data[(32_768 + i) * 4])).size).toBe(32_768);
    let wrong = 0;
    for (let index = 0; index < 65_536; index += 1) if (result.data[index * 4] !== index) wrong += 1;
    expect(wrong).toBe(0);
    expect(allocated).toEqual([{ internalFormat: GL.RGBA32F, type: GL.FLOAT }]);
  });

  it('reads one 16-bit pixel sample at full precision', () => {
    const { GL, gl, allocated } = deepPrecisionGl({ shaderValue: () => 50_001 / 65_535 });
    const sample = deepReadback(gl).readTexturePixelSrgb16({ width: 4, height: 4 } as unknown as Texture, 1, 2);
    expect(Array.from(sample)).toEqual([50_001, 50_001, 50_001, 65_535]);
    expect(allocated).toEqual([{ internalFormat: GL.RGBA32F, type: GL.FLOAT }]);
  });

  it('falls back to a half-float target when the context refuses RGBA32F, without leaving a GL error behind', () => {
    const exported = deepPrecisionGl({ refuse32F: true, shaderValue: (index) => index / 65_535 });
    const result = deepReadback(exported.gl).readTextureSrgb16({ width: 16, height: 16 } as unknown as Texture, 16, 16);
    expect(exported.allocated).toEqual([
      { internalFormat: exported.GL.RGBA32F, type: exported.GL.FLOAT },
      { internalFormat: exported.GL.RGBA16F, type: exported.GL.HALF_FLOAT },
    ]);
    expect(result.data[255 * 4]).toBe(255);
    expect(exported.pendingErrors).toEqual([]);

    const sampled = deepPrecisionGl({ refuse32F: true, shaderValue: () => 0.25 });
    const sample = deepReadback(sampled.gl).readTexturePixelSrgb16({ width: 4, height: 4 } as unknown as Texture, 0, 0);
    expect(sampled.allocated.map((entry) => entry.internalFormat)).toEqual([sampled.GL.RGBA32F, sampled.GL.RGBA16F]);
    expect(sample[0]).toBe(quantizeUnitFloatToU16(0.25));
  });
});
