import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import { LAYER_PROGRAM_ADJUST_PARAM_RULES } from './layerProgramContract';
import type { AdjustmentNodeValue, Raster } from './layerProgramTypes';

const NATIVE_WIDTH = 256;
const NATIVE_HEIGHT = 8;
const FACTOR = 2;

function stepEdge(width: number, height: number, low: number, high: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      data.fill(x >= width / 2 ? high : low, p, p + 3);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Middle row of the red channel in linear light, box-downsampled by `factor` on both axes. */
function linearRow(raster: Raster, factor: number): Float64Array {
  const width = raster.width / factor;
  const y0 = Math.floor(raster.height / factor / 2) * factor;
  return Float64Array.from({ length: width }, (_, x) => {
    let sum = 0;
    for (let dy = 0; dy < factor; dy += 1) {
      for (let dx = 0; dx < factor; dx += 1) sum += SRGB8_TO_LINEAR[raster.data[((y0 + dy) * raster.width + x * factor + dx) * 4]!]!;
    }
    return sum / (factor * factor);
  });
}

/** Distance between the 10% and 90% crossings of a rising edge, in pixels of `row`. */
function edgeWidth(row: Float64Array): number {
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

/** Overshoot above the bright plateau summed over pixels of `row` (linear light times pixels). */
function overshootArea(row: Float64Array): number {
  const plateau = row[row.length - 1]!;
  return row.reduce((sum, value) => sum + Math.max(0, value - plateau), 0);
}

/** Applies `node` at native resolution and box-downsamples, and on the working grid with `scale`. */
function nativeAndWorking(node: AdjustmentNodeValue, low: number, high: number, scale?: number) {
  const native = stepEdge(NATIVE_WIDTH, NATIVE_HEIGHT, low, high);
  const working = stepEdge(NATIVE_WIDTH / FACTOR, NATIVE_HEIGHT / FACTOR, low, high);
  const nativeOut = applyAdjustmentNodeToRaster(native, { x: 0, y: 0, width: native.width, height: native.height }, null, node);
  const workingRoi = { x: 0, y: 0, width: working.width, height: working.height };
  const workingOut = scale === undefined
    ? applyAdjustmentNodeToRaster(working, workingRoi, null, node)
    : applyAdjustmentNodeToRaster(working, workingRoi, null, node, undefined, undefined, scale);
  return { native: linearRow(nativeOut, FACTOR), working: linearRow(workingOut, 1) };
}

const digest = (rasters: readonly Raster[]): string => {
  const hash = createHash('sha256');
  for (const raster of rasters) hash.update(raster.data);
  return hash.digest('hex');
};

function gradient(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      data[p] = (x * 37 + y * 11) % 256;
      data[p + 1] = (x * 5 + y * 29) % 256;
      data[p + 2] = x >= width / 2 ? 230 : 25;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

const SPATIAL: Readonly<Record<string, Record<string, number>>> = {
  'gaussian-blur': { stdDevX: 8, stdDevY: 3 },
  'unsharp-mask': { stdDev: 6, scale: 1.2 },
  sharpen: { stdDev: 2, scale: 1 },
  clarity: { radius: 32, amount: 0.8 },
};

/** Every op the planner contract admits, with spatial ops at a non-trivial radius. */
const everyAdmittedNode: readonly AdjustmentNodeValue[] = Object.keys(LAYER_PROGRAM_ADJUST_PARAM_RULES)
  .map(type => ({ type, params: SPATIAL[type] ?? {} }) as AdjustmentNodeValue);

describe('spatial adjustment radii on the working grid', () => {
  it('blurs a step edge as wide as the native blur seen at working size', () => {
    const node = { type: 'gaussian-blur', params: { stdDevX: 8, stdDevY: 8 } } as const;
    const unscaled = nativeAndWorking(node, 0, 255);
    const scaled = nativeAndWorking(node, 0, 255, 1 / FACTOR);
    const nativeWidth = edgeWidth(scaled.native);
    const workingWidth = edgeWidth(scaled.working);
    console.info(`blur 10-90 width native=${nativeWidth.toFixed(2)} unscaled=${edgeWidth(unscaled.working).toFixed(2)} scaled=${workingWidth.toFixed(2)}`);
    // A 10-90% Gaussian edge is 2.563 sigma wide: 8 native px is 10.25 working px.
    expect(nativeWidth).toBeGreaterThan(9.5);
    expect(nativeWidth).toBeLessThan(11);
    expect(edgeWidth(unscaled.working) / nativeWidth).toBeGreaterThan(1.8);
    expect(Math.abs(workingWidth - nativeWidth)).toBeLessThan(0.5);
  });

  it.each([
    ['unsharp-mask', { type: 'unsharp-mask', params: { stdDev: 8, scale: 0.8 } }],
    // Clarity's sigma is its radius (WebGL applyClarity): radius 8 keeps the halo inside the 128 px working row.
    ['clarity', { type: 'clarity', params: { radius: 8, amount: 0.8 } }],
  ] as const)('gives %s the native overshoot seen at working size', (_name, node) => {
    const unscaled = nativeAndWorking(node, 60, 160);
    const scaled = nativeAndWorking(node, 60, 160, 1 / FACTOR);
    const native = overshootArea(scaled.native);
    const working = overshootArea(scaled.working);
    console.info(`${node.type} overshoot native=${native.toFixed(4)} unscaled=${overshootArea(unscaled.working).toFixed(4)} scaled=${working.toFixed(4)}`);
    expect(native).toBeGreaterThan(0.05);
    expect(overshootArea(unscaled.working) / native).toBeGreaterThan(1.8);
    expect(Math.abs(working / native - 1)).toBeLessThan(0.1);
  });

  it('keeps every admitted op byte-identical to main when the grids are equal', () => {
    const source = gradient(48, 40);
    const roi = { x: 5, y: 6, width: 33, height: 27 };
    const alpha = Uint8Array.from({ length: roi.width * roi.height }, (_, i) => (i * 53) % 256);
    const absent = everyAdmittedNode.map(node => applyAdjustmentNodeToRaster(source, roi, alpha, node));
    const one = everyAdmittedNode.map(node => applyAdjustmentNodeToRaster(source, roi, alpha, node, undefined, undefined, 1));
    expect(everyAdmittedNode.map(node => node.type)).toEqual(expect.arrayContaining(Object.keys(SPATIAL)));
    expect(digest(one)).toBe(digest(absent));
    // Clarity follows the WebGL shader since tl10-clarityparity; every other op keeps main's bytes.
    // Digest recorded on main at 869f02fbc2 with the same inputs, clarity left out, and no scale argument.
    const notClarity = (_raster: Raster, index: number): boolean => everyAdmittedNode[index]!.type !== 'clarity';
    expect(digest(absent.filter(notClarity))).toBe(MAIN_DIGEST);
    expect(digest(one.filter(notClarity))).toBe(MAIN_DIGEST);
  });

  it('leaves pointwise ops byte-identical at any ratio', () => {
    const source = gradient(48, 40);
    const roi = { x: 0, y: 0, width: 48, height: 40 };
    for (const node of everyAdmittedNode.filter(item => !(item.type in SPATIAL))) {
      const expected = applyAdjustmentNodeToRaster(source, roi, null, node);
      for (const scale of [0.25, 0.5, 0.9]) {
        expect(applyAdjustmentNodeToRaster(source, roi, null, node, undefined, undefined, scale).data).toEqual(expected.data);
      }
    }
    const exposure = { type: 'exposure', params: { exposure: 0.7 } } as const;
    expect(applyAdjustmentNodeToRaster(source, roi, null, exposure, undefined, undefined, 0.3).data)
      .toEqual(applyAdjustmentNodeToRaster(source, roi, null, exposure).data);
  });
});

const MAIN_DIGEST = '3aebaf302745ed4795673f59c64d7ad0ec7917e0df69da6041c4be6b7c5f63d1';
