import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OP_DEFINITIONS } from '@/engine/ops/registry';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import { LAYER_PROGRAM_ADJUST_PARAM_RULES } from './layerProgramContract';
import type { AdjustmentNodeValue, Raster } from './layerProgramTypes';

/** Deterministic texture: two gradients, a hashed noise term and a hard edge, opaque. */
function texture(width: number, height: number, mean = -1, spread = 0): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      for (let c = 0; c < 3; c += 1) {
        const noise = ((hash >>> (c * 8)) & 0xff) / 255 - 0.5;
        data[p + c] = mean >= 0
          ? Math.max(0, Math.min(255, Math.round(mean + noise * spread)))
          : (x * (37 + c * 11) + y * (11 + c * 7) + (x >= width / 2 ? 90 : 0) + Math.round(noise * 40)) % 256;
      }
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function stepEdge(width: number, height: number, low: number, high: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.fill((i % width) >= width / 2 ? high : low, i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function srgbEncode01(c: number): number {
  const v = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return v > 0.003130804954 ? 1.055 * v ** (1 / 2.4) - 0.055 : 12.92 * v;
}

/** Direct separable Gaussian in linear light, support 3 sigma, edge samples replicated. */
function directGaussianLinear(raster: Raster, sigma: number): Float64Array[] {
  const { width: w, height: h } = raster;
  const radius = Math.ceil(sigma * 3);
  const kernel = Float64Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const sum = kernel.reduce((a, b) => a + b, 0);
  for (let i = 0; i < kernel.length; i += 1) kernel[i] = kernel[i]! / sum;
  return [0, 1, 2].map(c => {
    const src = Float64Array.from({ length: w * h }, (_, i) => SRGB8_TO_LINEAR[raster.data[i * 4 + c]!]!);
    const tmp = new Float64Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let acc = 0;
        for (let k = -radius; k <= radius; k += 1) acc += src[y * w + Math.min(w - 1, Math.max(0, x + k))]! * kernel[k + radius]!;
        tmp[y * w + x] = acc;
      }
    }
    const out = new Float64Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let acc = 0;
        for (let k = -radius; k <= radius; k += 1) acc += tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x]! * kernel[k + radius]!;
        out[y * w + x] = acc;
      }
    }
    return out;
  });
}

/**
 * The oracle: WebGL clarity written out in TypeScript (src/engine/shaders/ops/blur.ts, clarityFragmentShader),
 * on linear-light inputs, after `applyGaussianBlur(source, width, height, radius, radius)` with
 * `radius = Math.max(1, numberParam(node, 'radius', 40))` (src/engine/ops/executor.ts, applyClarity):
 *   vec3 detail = base.rgb - blur;
 *   float luma = dot(linear_to_srgb(clamp(base.rgb, 0.0, 1.0)), vec3(0.2126, 0.7152, 0.0722));
 *   float midWeight = 1.0 - abs(luma * 2.0 - 1.0);
 *   vec3 o = base.rgb + uAmount * detail * (0.5 + 0.5 * midWeight) * 2.0;
 *   outColor = vec4(max(o, 0.0), base.a);
 * The blur here is a direct Gaussian of sigma `radius * scale`; the result is encoded to sRGB bytes.
 */
function clarityOracle(raster: Raster, radius: number, amount: number, scale = 1): Uint8Array {
  const blur = directGaussianLinear(raster, Math.max(1, radius) * scale);
  const out = raster.data.slice();
  for (let i = 0; i < raster.width * raster.height; i += 1) {
    const base = [0, 1, 2].map(c => SRGB8_TO_LINEAR[raster.data[i * 4 + c]!]!);
    const luma = srgbEncode01(base[0]!) * 0.2126 + srgbEncode01(base[1]!) * 0.7152 + srgbEncode01(base[2]!) * 0.0722;
    const midWeight = 1 - Math.abs(luma * 2 - 1);
    for (let c = 0; c < 3; c += 1) {
      const detail = base[c]! - blur[c]![i]!;
      out[i * 4 + c] = encodeLinear(Math.min(1, Math.max(0, base[c]! + amount * detail * (0.5 + 0.5 * midWeight) * 2)));
    }
  }
  return out;
}

function gaussianOracle(raster: Raster, sigma: number): Uint8Array {
  const blur = directGaussianLinear(raster, sigma);
  const out = raster.data.slice();
  for (let i = 0; i < raster.width * raster.height; i += 1) {
    for (let c = 0; c < 3; c += 1) out[i * 4 + c] = encodeLinear(Math.min(1, Math.max(0, blur[c]![i]!)));
  }
  return out;
}

/** Largest per-channel difference in 8-bit levels, RGB only. */
function maxLevels(a: Uint8Array, b: Uint8Array): number {
  let max = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (i % 4 !== 3) max = Math.max(max, Math.abs(a[i]! - b[i]!));
  }
  return max;
}

function whole(raster: Raster) {
  return { x: 0, y: 0, width: raster.width, height: raster.height };
}

/** Distance between the 10% and 90% crossings of the middle row's red channel, in linear light. */
function edgeWidth(raster: Raster | { width: number; height: number; data: Uint8Array }): number {
  const y = raster.height >> 1;
  const row = Float64Array.from({ length: raster.width }, (_, x) => SRGB8_TO_LINEAR[raster.data[(y * raster.width + x) * 4]!]!);
  const low = row[0]!;
  const high = row[row.length - 1]!;
  const crossing = (fraction: number): number => {
    const level = low + (high - low) * fraction;
    for (let x = 1; x < row.length; x += 1) {
      if (row[x]! >= level) return x - 1 + (level - row[x - 1]!) / (row[x]! - row[x - 1]!);
    }
    return row.length;
  };
  return crossing(0.9) - crossing(0.1);
}

describe('draft clarity follows the WebGL clarity Keep runs', () => {
  const sources = {
    'step edge': stepEdge(400, 6, 50, 200),
    'mid-grey texture': texture(180, 180, 128, 90),
  } as const;

  it.each([
    ['step edge', 8, 1],
    ['step edge', 40, 2],
    ['mid-grey texture', 8, 1],
    ['mid-grey texture', 40, 2],
  ] as const)('%s, clarity radius %d amount 0.3, agrees with the shader oracle within %d level(s)', (name, radius, tolerance) => {
    const source = sources[name];
    const node = { type: 'clarity', params: { radius, amount: 0.3 } } as const;
    const draft = applyAdjustmentNodeToRaster(source, whole(source), null, node);
    const oracle = clarityOracle(source, radius, 0.3);
    const levels = maxLevels(draft.data, oracle);
    console.info(`clarity ${name} radius=${radius}: max |draft - oracle| = ${levels} levels`);
    expect(levels).toBeLessThanOrEqual(tolerance);
  });

  it('scales the clarity radius onto the working grid', () => {
    const source = sources['step edge'];
    const node = { type: 'clarity', params: { radius: 40, amount: 0.3 } } as const;
    const draft = applyAdjustmentNodeToRaster(source, whole(source), null, node, undefined, undefined, 0.5);
    const levels = maxLevels(draft.data, clarityOracle(source, 40, 0.3, 0.5));
    console.info(`clarity step edge radius=40 scale=0.5: max |draft - oracle| = ${levels} levels`);
    expect(levels).toBeLessThanOrEqual(1);
  });

  it('follows the shader for a negative amount and partial opacity', () => {
    const source = sources['mid-grey texture'];
    const node = { type: 'clarity', params: { radius: 12, amount: -0.6 }, opacity: 1 } as const;
    const draft = applyAdjustmentNodeToRaster(source, whole(source), null, node);
    expect(maxLevels(draft.data, clarityOracle(source, 12, -0.6))).toBeLessThanOrEqual(1);
    const half = applyAdjustmentNodeToRaster(source, whole(source), null, { ...node, opacity: 0.5 });
    const oracle = clarityOracle(source, 12, -0.6);
    const mixed = source.data.slice();
    for (let i = 0; i < mixed.length; i += 1) {
      if (i % 4 === 3) continue;
      const o = SRGB8_TO_LINEAR[source.data[i]!]!;
      mixed[i] = encodeLinear(o + (SRGB8_TO_LINEAR[oracle[i]!]! - o) * 0.5);
    }
    expect(maxLevels(half.data, mixed)).toBeLessThanOrEqual(1);
  });
});

describe('Gaussian blur above sigma 24 on the raster grid', () => {
  it('blurs a sigma-60 step edge as wide as a direct sigma-60 Gaussian', () => {
    const source = stepEdge(640, 4, 0, 255);
    const node = { type: 'gaussian-blur', params: { stdDevX: 60, stdDevY: 60 } } as const;
    const draft = applyAdjustmentNodeToRaster(source, whole(source), null, node);
    const oracle = gaussianOracle(source, 60);
    const sigma24 = applyAdjustmentNodeToRaster(source, whole(source), null, { type: 'gaussian-blur', params: { stdDevX: 24, stdDevY: 24 } });
    const width = edgeWidth(draft);
    const oracleWidth = edgeWidth({ ...source, data: oracle });
    const levels = maxLevels(draft.data, oracle);
    console.info(`gaussian sigma=60 10-90 width draft=${width.toFixed(2)} direct=${oracleWidth.toFixed(2)} sigma24=${edgeWidth(sigma24).toFixed(2)}; max |draft - direct| = ${levels} levels`);
    expect(Math.abs(width / oracleWidth - 1)).toBeLessThan(0.01);
    expect(levels).toBeLessThanOrEqual(2);
  });

  it('keeps a wide blur independent of where the write rectangle starts', () => {
    const source = texture(220, 90);
    const node = { type: 'gaussian-blur', params: { stdDevX: 40, stdDevY: 31 } } as const;
    const full = applyAdjustmentNodeToRaster(source, whole(source), null, node);
    const roi = { x: 37, y: 21, width: 101, height: 44 };
    const part = applyAdjustmentNodeToRaster(source, roi, null, node);
    for (let y = roi.y; y < roi.y + roi.height; y += 1) {
      const start = (y * source.width + roi.x) * 4;
      const end = start + roi.width * 4;
      expect(Buffer.from(part.data.subarray(start, end)).equals(Buffer.from(full.data.subarray(start, end)))).toBe(true);
    }
  });

  it('keeps the wide-blur bytes recorded before its kernel and scratch lines were built once per axis', () => {
    // Both axes wide, one axis wide, a clarity past the cap, whole frame and an inner rectangle.
    const source = texture(180, 120);
    const hash = createHash('sha256');
    const nodes: AdjustmentNodeValue[] = [
      { type: 'gaussian-blur', params: { stdDevX: 40, stdDevY: 31 } },
      { type: 'gaussian-blur', params: { stdDevX: 60, stdDevY: 2 } },
      { type: 'gaussian-blur', params: { stdDevX: 1.5, stdDevY: 26 } },
      { type: 'clarity', params: { radius: 48, amount: 0.4 } },
    ];
    for (const node of nodes) {
      for (const roi of [whole(source), { x: 23, y: 17, width: 97, height: 61 }]) {
        hash.update(applyAdjustmentNodeToRaster(source, roi, null, node).data);
      }
    }
    // Recorded on tl11-clarityreland with 63f8e13c40's per-line allocations, before the hoist.
    expect(hash.digest('hex')).toBe('02327cff36f48adbe9cb0b5a3a24c49cc87a19ec4c5e68b9ee03a6e8815c0fcd');
  });
});

const SPATIAL_TYPES = new Set(['gaussian-blur', 'unsharp-mask', 'sharpen', 'clarity']);

/** Spatial cases whose sigma on the raster grid is at or below 24, and every pointwise op. */
const IDENTITY_CASES: ReadonlyArray<readonly [string, AdjustmentNodeValue, number]> = [
  ['blur 0.5', { type: 'gaussian-blur', params: { stdDevX: 0.5, stdDevY: 0.5 } }, 1],
  ['blur default', { type: 'gaussian-blur', params: {} }, 1],
  ['blur 7x3', { type: 'gaussian-blur', params: { stdDevX: 7, stdDevY: 3 } }, 1],
  ['blur 24', { type: 'gaussian-blur', params: { stdDevX: 24, stdDevY: 24 } }, 1],
  ['blur 24x0', { type: 'gaussian-blur', params: { stdDevX: 24, stdDevY: 0 } }, 1],
  ['blur 48 at 0.5', { type: 'gaussian-blur', params: { stdDevX: 48, stdDevY: 48 } }, 0.5],
  ['blur 30 at 0.8', { type: 'gaussian-blur', params: { stdDevX: 30, stdDevY: 30 } }, 0.8],
  ['unsharp default', { type: 'unsharp-mask', params: {} }, 1],
  ['unsharp 24', { type: 'unsharp-mask', params: { stdDev: 24, scale: 1.2, threshold: 0.02 } }, 1],
  ['unsharp 40 at 0.6', { type: 'unsharp-mask', params: { stdDev: 40, scale: 2 } }, 0.6],
  ['sharpen default', { type: 'sharpen', params: {} }, 1],
  ['sharpen 4', { type: 'sharpen', params: { stdDev: 4, scale: 3, threshold: 0.1 } }, 1],
  ['clarity opacity 0', { type: 'clarity', params: { radius: 40, amount: 0.3 }, opacity: 0 }, 1],
  ...OP_DEFINITIONS.filter(def => !SPATIAL_TYPES.has(def.type)).map(def => [
    `${def.type} defaults`,
    { type: def.type, params: Object.fromEntries(def.params.map(param => [param.name, param.defaultValue])) } as AdjustmentNodeValue,
    1,
  ] as const),
  ...Object.keys(LAYER_PROGRAM_ADJUST_PARAM_RULES).filter(type => !SPATIAL_TYPES.has(type)).map(type => [
    `${type} contract`, { type, params: {} } as AdjustmentNodeValue, 0.5,
  ] as const),
];

function runIdentityCase(node: AdjustmentNodeValue, scale: number): string {
  const source = texture(64, 52);
  const roi = { x: 5, y: 7, width: 47, height: 38 };
  const alpha = Uint8Array.from({ length: roi.width * roi.height }, (_, i) => (i * 53) % 256);
  try {
    const out = applyAdjustmentNodeToRaster(source, roi, alpha, node, undefined, undefined, scale);
    return createHash('sha256').update(out.data).digest('hex').slice(0, 24);
  } catch (error) {
    return `throws ${(error as Error).message}`;
  }
}

describe('everything but clarity stays byte-identical to main', () => {
  it('matches the digests recorded on main', () => {
    const got = Object.fromEntries(IDENTITY_CASES.map(([name, node, scale]) => [name, runIdentityCase(node, scale)]));
    if (process.env.PRINT_MAIN_DIGESTS) console.info(JSON.stringify(got, null, 2));
    expect(Object.keys(got).length).toBeGreaterThan(40);
    expect(got).toStrictEqual(MAIN_DIGESTS);
  });
});

// Recorded on main at 869f02fbc2 with the inputs above (PRINT_MAIN_DIGESTS=1).
const MAIN_DIGESTS: Readonly<Record<string, string>> = {
  'blur 0.5': '699e131c426b13b54d0fcbfb',
  'blur default': '9d35fbc3b283a56af766eb72',
  'blur 7x3': 'f78cc571ea8c30260471e5a7',
  'blur 24': '71804d52b8fd3714f03855d5',
  'blur 24x0': 'e5fee7d6212e31aa00eca6fc',
  'blur 48 at 0.5': '71804d52b8fd3714f03855d5',
  'blur 30 at 0.8': '71804d52b8fd3714f03855d5',
  'unsharp default': 'e6a0f6a5c96dc3f45ada5bc4',
  'unsharp 24': 'e6fcd399101ca74c38302819',
  'unsharp 40 at 0.6': '8b485222af171842871e3e88',
  'sharpen default': 'cbcd0538c1f1e33f01c112f9',
  'sharpen 4': 'e4c71c5697caab01f05c0267',
  'clarity opacity 0': 'dad4e4dc853cc8b46ff0ccb5',
  'brightness-contrast defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'levels defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'curves defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'shadows-highlights defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'exposure defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'threshold defaults': '89e9bb599e12b182af12c7c8',
  'invert-perceptual defaults': '7f094b96012f790c3088ec0c',
  'invert-linear defaults': 'a0ceb5c24795ea4831c528bc',
  'desaturate defaults': '8f838fe24c37a6172dd62865',
  'posterize defaults': '1bb32c9939970a5b5cfc89ea',
  'hue-saturation defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'color-balance defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'selective-color defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'noise-rgb defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'noise-hsv defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'spread defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'pixelize defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'vibrance defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'color-temperature defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'black-white defaults': '24c798bb528a03ce1c0f07be',
  'channel-mixer defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'solarize defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'box-blur defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'motion-blur defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'radial-blur defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'vignette defaults': '1fec4f99d2dc7eccd19de05a',
  'emboss defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'edge-detect defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'glow defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'halftone defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'twirl defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'ripple defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'waves defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'pinch defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'lens-distortion defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'lens-correction defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'polar-coords defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'gradient-map defaults': 'dad4e4dc853cc8b46ff0ccb5',
  '3d-lut defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'tritone defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'sepia defaults': 'd11b4dde85b219aee0e232ee',
  'photo-filter defaults': '5f27747ef8d9bb39e7e57a24',
  'color-fill defaults': '7ce571b40df92ef6c8a57911',
  'split-toning defaults': 'faadb8ecf13d20ff1b16129c',
  'chromatic-aberration defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'film-grain defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'kaleidoscope defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'oil-paint defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'tilt-shift defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'scanlines defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'high-pass defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'comic defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'sketch defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'dither defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'lens-flare defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'light-leak defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'clouds defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'glitch defaults': 'dad4e4dc853cc8b46ff0ccb5',
  'exposure contract': 'dad4e4dc853cc8b46ff0ccb5',
  'brightness-contrast contract': 'dad4e4dc853cc8b46ff0ccb5',
  'shadows-highlights contract': 'dad4e4dc853cc8b46ff0ccb5',
  'color-temperature contract': 'dad4e4dc853cc8b46ff0ccb5',
  'vibrance contract': 'dad4e4dc853cc8b46ff0ccb5',
  'levels contract': 'dad4e4dc853cc8b46ff0ccb5',
  'hue-saturation contract': 'dad4e4dc853cc8b46ff0ccb5',
  'color-balance contract': 'dad4e4dc853cc8b46ff0ccb5',
  'vignette contract': '1fec4f99d2dc7eccd19de05a',
  'black-white contract': '24c798bb528a03ce1c0f07be',
  'sepia contract': 'd11b4dde85b219aee0e232ee',
  'desaturate contract': '8f838fe24c37a6172dd62865',
  'posterize contract': '1bb32c9939970a5b5cfc89ea',
  'threshold contract': '89e9bb599e12b182af12c7c8',
  'invert-perceptual contract': '7f094b96012f790c3088ec0c',
};
