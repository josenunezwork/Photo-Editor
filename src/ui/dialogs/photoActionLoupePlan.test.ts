import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { filters2WasmCallCount } from '@/lib/pixelOps/filters2Wasm';
import { filtersWasmCallCount } from '@/lib/pixelOps/filtersWasm';
import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { SelectionEditCoverage } from '@/ui/canvas/pixelOps/coverage';
import { mergeInsideSelection } from '@/ui/canvas/pixelOps/wholeLayerFilterMerge';
import { PHOTO_NOISE_FILTER, WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';
import { applyWholeLayerFilter } from '@/ui/canvas/pixelOps/wholeLayerFilterRun';
import { LOCAL_BAND_FILTERS } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { PHOTO_NOISE_METHOD } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

import {
  cropPixels, loupeCropIsRefused, LOUPE_FILTERS, LOUPE_HEIGHT, loupeKernelInput, loupeRegion, loupeResult, LOUPE_WIDTH,
  mostDetailedPoint, planLoupe, type LoupePlan, type PixelRect,
} from './photoActionLoupePlan';

interface Photo { width: number; height: number; data: Uint8ClampedArray }

/** Shading, noise, thin lines and, when asked, a cut-out hole and soft alpha. */
function photo(width: number, height: number, clear = false): Photo {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, line = (x + y * 2) % 23 < 2 ? 90 : 0;
      data[at] = 60 + (x * 110) / width + (next() & 31) + line;
      data[at + 1] = 50 + (y * 120) / height + (next() & 31) + line;
      data[at + 2] = 90 + (next() & 63) - line / 2;
      data[at + 3] = !clear ? 255 : (x >> 5) % 5 === 2 && (y >> 5) % 3 === 1 ? 0 : (x >> 6) % 4 === 3 ? 140 : 255;
    }
  }
  return { width, height, data };
}

const defaults = (method: string): EditorCommandParameters => WHOLE_LAYER_FILTER_PARAMS[method]!.defaults;
/** What the worker runs for this method: Denoise from the dialog is the full-size kernel. */
const kernel = (method: string): WholeLayerFilterSpec => (
  method === 'denoiseImage' ? PHOTO_NOISE_FILTER : (WHOLE_LAYER_FILTERS as Record<string, WholeLayerFilterSpec>)[method]!
);

/** Denoise in the worker is always handed the whole photo's noise in its encoded, rounded form. */
const noiseParams = (method: string, image: Photo): EditorCommandParameters => (
  LOUPE_FILTERS[method]!.needsPhotoNoise ? { noise: encodeNoiseProfile(measurePhotoNoise(image)) } : {}
);

/** Apply on the whole photo, as the worker runs it. */
function applied(method: string, image: Photo, params: EditorCommandParameters): Uint8ClampedArray {
  return applyWholeLayerFilter(kernel(method), { ...image, data: image.data.slice() }, { ...params, ...noiseParams(method, image) }).data;
}

function throughLoupe(
  method: string, image: Photo, params: EditorCommandParameters, region: PixelRect,
  coverage: SelectionEditCoverage | 'whole' | 'none' = 'whole', change: (plan: LoupePlan) => LoupePlan = (plan) => plan,
): Uint8ClampedArray {
  const plan = change(planLoupe(method, params, image, region)!);
  const read = cropPixels(image.data, { x: 0, y: 0, w: image.width, h: image.height }, plan.read);
  const { pixels, ...size } = loupeKernelInput(plan, read);
  const filtered = applyWholeLayerFilter(kernel(method), { ...size, data: pixels }, { ...params, ...noiseParams(method, image) });
  return loupeResult(plan, read, filtered.data, coverage);
}

/** Bytes that differ from the same region of the applied photo. */
function differences(actual: Uint8ClampedArray, image: Photo, result: Uint8ClampedArray, region: PixelRect): number {
  const expected = cropPixels(result, { x: 0, y: 0, w: image.width, h: image.height }, region);
  expect(actual.length).toBe(expected.length);
  let count = 0;
  for (let at = 0; at < expected.length; at += 1) if (actual[at] !== expected[at]) count += 1;
  return count;
}

const regions = (image: Photo): PixelRect[] => [
  loupeRegion({ x: 0, y: 0 }, image),
  loupeRegion({ x: image.width * 0.43 + 3, y: image.height * 0.51 + 1 }, image),
  loupeRegion({ x: image.width, y: image.height }, image),
];

describe('the 1:1 view equals what Apply writes', () => {
  let filtersBefore = 0, filters2Before = 0;
  beforeAll(() => { filtersBefore = filtersWasmCallCount(); filters2Before = filters2WasmCallCount(); });
  // The app runs the compiled kernels; a pass on the reference ones alone would say nothing about it.
  afterAll(() => {
    expect(filtersWasmCallCount()).toBeGreaterThan(filtersBefore);
    expect(filters2WasmCallCount()).toBeGreaterThan(filters2Before);
  });

  it.each([
    ['medianDenoise', { radius: 1 }, 521, 407],
    ['medianDenoise', { radius: 2 }, 521, 407],
    ['denoiseImage', {}, 521, 407],
    ['denoiseImage', { h: 64, patchRadius: 1, searchRadius: 3 }, 521, 407],
    ['generateNormalMap', {}, 521, 407],
    ['inkSketch', {}, 521, 407],
    ['surfaceBlur', {}, 521, 407],
    ['anisotropicSmooth', {}, 521, 407],
  ] as const)('%s %j at full size, clear pixels included', (method, changed, width, height) => {
    for (const image of [photo(width, height), photo(width, height, true)]) {
      const params = { ...defaults(method), ...changed };
      const result = applied(method, image, params);
      for (const region of regions(image)) {
        expect(region).toMatchObject({ w: LOUPE_WIDTH, h: LOUPE_HEIGHT });
        expect(differences(throughLoupe(method, image, params, region), image, result, region)).toBe(0);
      }
    }
  });

  it.each([
    ['surfaceBlur', 1801, 523],
    ['anisotropicSmooth', 2203, 411],
    ['tvDenoise', 1303, 517],
    ['tvDenoise', 611, 507],
  ] as const)('%s on a %i × %i photo, reduced and enlarged as Apply does', (method, width, height) => {
    const image = photo(width, height, method !== 'tvDenoise');
    const result = applied(method, image, defaults(method));
    for (const region of regions(image)) {
      expect(differences(throughLoupe(method, image, defaults(method), region), image, result, region)).toBe(0);
    }
  });

  it('blends by the selection, and shows the photo where the selection is not', () => {
    const image = photo(521, 407), params = { radius: 2 };
    const rect = { x: 120, y: 90, w: 170, h: 200 };
    const bytes = Uint8Array.from({ length: rect.w * rect.h }, (_, at) => Math.min(255, (at % rect.w) * 4));
    const coverage = { bytes, rect };
    const result = mergeInsideSelection(image.data.slice(), applied('medianDenoise', image, params), image.width, coverage);
    for (const region of regions(image)) {
      expect(differences(throughLoupe('medianDenoise', image, params, region, coverage), image, result, region)).toBe(0);
    }
    const region = regions(image)[1]!;
    expect(differences(throughLoupe('medianDenoise', image, params, region, 'none'), image, image.data, region)).toBe(0);
  });

  it.each(['medianDenoise', 'denoiseImage', 'surfaceBlur', 'inkSketch'])('%s needs its margin', (method) => {
    const image = photo(521, 407), params = defaults(method), region = regions(image)[1]!;
    const bare = throughLoupe(method, image, params, region, 'whole', (plan) => ({ ...plan, read: plan.region }));
    expect(differences(bare, image, applied(method, image, params), region)).toBeGreaterThan(0);
  });
});

describe('which filters get a 1:1 view', () => {
  it('keeps margins and working sizes in step with the worker', () => {
    for (const [method, spec] of Object.entries(LOUPE_FILTERS)) {
      expect(spec.workingEdge, method).toBe(kernel(method).workingEdge);
      const banded = LOCAL_BAND_FILTERS[method === 'denoiseImage' ? PHOTO_NOISE_METHOD : method];
      if (banded) expect(spec.margin(defaults(method)), method).toBe(banded.halo(defaults(method)));
    }
  });

  it('leaves out filters that read the whole photo or place a pattern from its corner', () => {
    const image = { width: 4000, height: 3000 }, region = loupeRegion({ x: 2000, y: 1500 }, image);
    for (const method of ['adaptiveEqualize', 'dehazeImage', 'quantizeColors', 'halftoneImage', 'crosshatchImage', 'oilPaintImage', 'cannyEdges']) {
      expect(planLoupe(method, defaults(method), image, region), method).toBeNull();
    }
    // A saved recipe's Denoise is another kernel.
    expect(planLoupe('denoiseImage', { ...defaults('denoiseImage'), savedKernel: 'x' }, image, region)).toBeNull();
  });

  it('refuses Flatten Noise where the crop holds clear pixels', () => {
    const clear = photo(64, 64), opaque = photo(64, 64);
    clear.data[4 * 100 + 3] = 0;
    expect(loupeCropIsRefused('tvDenoise', clear.data)).toBe(true);
    expect(loupeCropIsRefused('tvDenoise', opaque.data)).toBe(false);
    expect(loupeCropIsRefused('medianDenoise', clear.data)).toBe(false);
  });

  it('reads only the neighbourhood of the area, however large the photo', () => {
    const image = { width: 8000, height: 6000 }, region = loupeRegion({ x: 4000, y: 3000 }, image);
    expect(planLoupe('medianDenoise', { radius: 2 }, image, region)!.read).toEqual({ x: region.x - 2, y: region.y - 2, w: region.w + 4, h: region.h + 4 });
  });
});

describe('where the 1:1 view starts', () => {
  const sampleOf = (paint: (x: number, y: number) => number, alpha: (x: number) => number = () => 255) => {
    const data = new Uint8Array(640 * 480 * 4);
    for (let y = 0; y < 480; y += 1) for (let x = 0; x < 640; x += 1) data.set([paint(x, y), paint(x, y), paint(x, y), alpha(x)], (y * 640 + x) * 4);
    return { width: 640, height: 480, data };
  };
  const full = { width: 6400, height: 4800 };
  const texture = (x: number, y: number) => (x >= 480 && x < 560 && y >= 60 && y < 140 && (x + y) % 2 === 0 ? 220 : 120);

  it('finds the detailed part of the photo', () => {
    const point = mostDetailedPoint(sampleOf(texture), full, null);
    expect(point.x).toBeGreaterThan(4800); expect(point.x).toBeLessThan(5600);
    expect(point.y).toBeGreaterThan(600); expect(point.y).toBeLessThan(1400);
  });

  it('stays in the middle of a plain photo, and ignores a cut-out’s outline', () => {
    expect(mostDetailedPoint(sampleOf(() => 120), full, null)).toEqual({ x: 3200, y: 2400 });
    expect(mostDetailedPoint(sampleOf((x) => (x < 100 ? 0 : 120), (x) => (x < 100 ? 0 : 255)), full, null)).toEqual({ x: 3200, y: 2400 });
  });

  it('looks only inside the selection', () => {
    const point = mostDetailedPoint(sampleOf(texture), full, { x: 100, y: 200, w: 60, h: 80 });
    expect(point).toEqual({ x: 1300, y: 2400 });
  });
});
