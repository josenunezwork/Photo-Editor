import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EDGE_SAFE_MARGIN, linearLightness } from '@/engine/ops/edgeSafeDetail';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type { AdjustmentNodeValue, Raster } from './layerProgramTypes';

/** Deterministic 64x48 photo-like raster: coloured print on grey, a hard edge, hashed noise, a transparent corner. */
function legacySource(): Raster {
  const width = 64;
  const height = 48;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      const ink = (x >= 20 && x < 28) || (y >= 30 && y < 34);
      const base = ink ? [70, 74, 92] : x >= 44 ? [200, 60, 150] : [180, 182, 178];
      for (let c = 0; c < 3; c += 1) data[p + c] = Math.max(0, Math.min(255, base[c]! + (((hash >>> (c * 8)) & 0xff) % 13) - 6));
      data[p + 3] = x < 4 && y < 4 ? 0 : 255;
    }
  }
  return { width, height, data };
}

const legacyCases: ReadonlyArray<readonly [string, AdjustmentNodeValue]> = [
  ['sharpen default', { type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0 } }],
  ['sharpen strong', { type: 'sharpen', params: { stdDev: 2, scale: 1.5, threshold: 0.01 } }],
  ['unsharp mask', { type: 'unsharp-mask', params: { stdDev: 3, scale: 0.5, threshold: 0 } }],
  ['clarity', { type: 'clarity', params: { amount: 0.3, radius: 8 } }],
  ['clarity negative half', { type: 'clarity', params: { amount: -0.4, radius: 12 }, opacity: 0.5 }],
  ['sharpen edgeSafe 0', { type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0, edgeSafe: 0 } }],
];

const whole = (raster: Raster) => ({ x: 0, y: 0, width: raster.width, height: raster.height });
const sha = (bytes: Uint8Array | Uint8ClampedArray) => createHash('sha256').update(bytes).digest('hex');

/**
 * Pinned from main at 151aa3777e (before the edge-safe rule) by running main's own `layerProgramAdjustments.ts` on
 * `legacySource()`. Saved Looks, methods and documents hold nodes without `edgeSafe: 1`; they must keep these bytes.
 */
const LEGACY_SHA256: Readonly<Record<string, string>> = {
  'sharpen default': 'e323c24001b6cba220d60c3d02602f4548bd1675843bfa7cdde61c98b3e5c061',
  'sharpen strong': '2c7e0bcf2e36cfa9462270a85d6c0542822489f015f626de8867713b861cb36d',
  'unsharp mask': '666dcc8bd79c1eae16059d939ce812796d95d00fb6b14cbb4b447ed30913dc1c',
  clarity: '4a1e43b5c58f42199b5727daeaf849a663ee1b581679fffc3d1365457dd26bd1',
  'clarity negative half': 'fa39034480990f2183d8234eb28d44b9bb9b0967c9ddbca175b1dae5bccd6d7a',
  'sharpen edgeSafe 0': 'e323c24001b6cba220d60c3d02602f4548bd1675843bfa7cdde61c98b3e5c061',
};

describe('older Sharpen, Unsharp Mask and Clarity nodes', () => {
  it.each(legacyCases)('%s renders the bytes main rendered', (name, node) => {
    const source = legacySource();
    expect(sha(applyAdjustmentNodeToRaster(source, whole(source), null, node).data)).toBe(LEGACY_SHA256[name]);
  });
});

/** Linear RGB of one pixel; its channel ratios are what hue and colourfulness follow. */
function linearAt(raster: Raster, i: number): [number, number, number] {
  return [SRGB8_TO_LINEAR[raster.data[i * 4]!]!, SRGB8_TO_LINEAR[raster.data[i * 4 + 1]!]!, SRGB8_TO_LINEAR[raster.data[i * 4 + 2]!]!];
}

function lightnessAt(raster: Raster, x: number, y: number): number {
  const [r, g, b] = linearAt(raster, y * raster.width + x);
  return linearLightness(r, g, b);
}

describe('edge-safe Sharpen and Clarity (edgeSafe: 1)', () => {
  const nodes: ReadonlyArray<readonly [string, AdjustmentNodeValue, AdjustmentNodeValue]> = [
    ['sharpen', { type: 'sharpen', params: { stdDev: 1.5, scale: 1.5, threshold: 0, edgeSafe: 1 } }, { type: 'sharpen', params: { stdDev: 1.5, scale: 1.5, threshold: 0 } }],
    ['clarity', { type: 'clarity', params: { amount: 0.7, radius: 12, edgeSafe: 1 } }, { type: 'clarity', params: { amount: 0.7, radius: 12 } }],
  ];

  it.each(nodes)('%s keeps hue and colourfulness: channel ratios hold where the old rule moved them', (_name, node, legacy) => {
    const source = legacySource();
    const now = applyAdjustmentNodeToRaster(source, whole(source), null, node);
    const old = applyAdjustmentNodeToRaster(source, whole(source), null, legacy);
    let worstNow = 0;
    let worstOld = 0;
    for (let i = 0; i < source.width * source.height; i += 1) {
      if (source.data[i * 4 + 3] === 0) continue;
      const s = linearAt(source, i);
      const ratio = (rgb: readonly number[]) => [rgb[0]! / (rgb[0]! + rgb[1]! + rgb[2]!), rgb[2]! / (rgb[0]! + rgb[1]! + rgb[2]!)];
      const r0 = ratio(s);
      // A pixel crushed to black has no ratio left: the old rule's dark-print fault, scored as full drift.
      const drift = (rgb: readonly number[]) => rgb[0]! + rgb[1]! + rgb[2]! < 1e-6 ? 1 : Math.max(...ratio(rgb).map((v, k) => Math.abs(v - r0[k]!)));
      worstNow = Math.max(worstNow, drift(linearAt(now, i)));
      worstOld = Math.max(worstOld, drift(linearAt(old, i)));
    }
    // 8-bit rounding of a ratio near 0.3 at the darkest ink moves it by under 0.01.
    expect(worstNow).toBeLessThan(0.012);
    expect(worstOld).toBeGreaterThan(worstNow * 3);
  });

  it.each(nodes)('%s stays within the margin of its neighbours\' lightness', (_name, node) => {
    const source = legacySource();
    const now = applyAdjustmentNodeToRaster(source, whole(source), null, node);
    let worst = 0;
    for (let y = 1; y < source.height - 1; y += 1) {
      for (let x = 1; x < source.width - 1; x += 1) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (source.data[((y + dy) * source.width + x + dx) * 4 + 3] === 0) continue;
            const l = lightnessAt(source, x + dx, y + dy);
            lo = Math.min(lo, l);
            hi = Math.max(hi, l);
          }
        }
        if (source.data[(y * source.width + x) * 4 + 3] === 0) continue;
        const l = lightnessAt(now, x, y);
        worst = Math.max(worst, l - (hi + EDGE_SAFE_MARGIN), lo - EDGE_SAFE_MARGIN - l);
      }
    }
    // One 8-bit step of the output is at most ~0.004 lightness.
    expect(worst).toBeLessThan(0.005);
  });

  it('adds less noise to a flat noisy patch than the old Sharpen at the same values', () => {
    const width = 48;
    const data = new Uint8Array(width * width * 4);
    for (let i = 0; i < width * width; i += 1) {
      const hash = ((i * 2654435761) >>> 0) % 7;
      data.fill(128 + hash - 3, i * 4, i * 4 + 3);
      data[i * 4 + 3] = 255;
    }
    const flat: Raster = { width, height: width, data };
    const spread = (raster: Raster) => {
      const values = Array.from({ length: width * width }, (_, i) => raster.data[i * 4]!);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    };
    const params = { stdDev: 0.75, scale: 1.5, threshold: 0 };
    const now = spread(applyAdjustmentNodeToRaster(flat, whole(flat), null, { type: 'sharpen', params: { ...params, edgeSafe: 1 } }));
    const old = spread(applyAdjustmentNodeToRaster(flat, whole(flat), null, { type: 'sharpen', params }));
    expect(now).toBeLessThan(old * 0.85);
  });

  it('still sharpens: a soft edge gets steeper', () => {
    const width = 40;
    const data = new Uint8Array(width * 4 * 4);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const v = Math.round(60 + 140 / (1 + Math.exp(-(x - width / 2) / 1.2)));
        data.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3);
        data[(y * width + x) * 4 + 3] = 255;
      }
    }
    const edge: Raster = { width, height: 4, data };
    const out = applyAdjustmentNodeToRaster(edge, whole(edge), null, { type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0, edgeSafe: 1 } });
    const slope = (raster: Raster) => raster.data[(width + width / 2) * 4]! - raster.data[(width + width / 2 - 1) * 4]!;
    expect(slope(out)).toBeGreaterThan(slope(edge));
  });
});
