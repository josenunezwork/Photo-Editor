/**
 * IMP32's safety net.
 *
 * The milestone's whole claim is that giving 21 filters parameters changed nothing for anyone who
 * does not touch them. Three properties carry that claim, and all three are asserted here rather
 * than by storing 22 golden images:
 *
 *  1. `process(img, {})` is byte-identical to `process(img, defaults)`. Existing recipes, agent
 *     runs, and menu invocations pass no parameters, so this IS the no-regression proof.
 *  2. The history label at defaults is the bare label it has always been.
 *  3. Every descriptor is internally coherent — a default outside its own range, or of the wrong
 *     type, would produce a dialog that cannot round-trip its own initial value.
 */
import { describe, expect, it } from 'vitest';

import type { CarveImage } from '@/lib/seamCarving';

import { WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';
import {
  WHOLE_LAYER_FILTER_PARAMS,
  photoActionHistoryLabel,
} from './wholeLayerFilterParams';

const METHODS = Object.keys(WHOLE_LAYER_FILTERS) as (keyof typeof WHOLE_LAYER_FILTERS)[];

/** Small deterministic image with a gradient, an alpha ramp, and saturated corners. */
function fixture(width = 24, height = 18): CarveImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = (x * 11) % 256;
      data[i + 1] = (y * 17) % 256;
      data[i + 2] = (x * y) % 256;
      data[i + 3] = x === 0 || y === 0 ? 128 : 255;
    }
  }
  return { width, height, data };
}

describe('whole-layer filter parameter table', () => {
  it('covers exactly the filters the registry declares, in both directions', () => {
    expect(Object.keys(WHOLE_LAYER_FILTER_PARAMS).sort()).toEqual([...METHODS].sort());
  });

  it('gives every declared parameter a default of the right type, inside its own range', () => {
    for (const method of METHODS) {
      const table = WHOLE_LAYER_FILTER_PARAMS[method];
      expect(table, `${method} has a table`).toBeDefined();

      for (const spec of table.params) {
        const value = table.defaults[spec.name];
        expect(value, `${method}.${spec.name} has a default`).toBeDefined();

        if (spec.kind === 'number') {
          expect(typeof value, `${method}.${spec.name} is a number`).toBe('number');
          const numeric = value as number;
          expect(numeric, `${method}.${spec.name} >= min`).toBeGreaterThanOrEqual(spec.min);
          expect(numeric, `${method}.${spec.name} <= max`).toBeLessThanOrEqual(spec.max);
          if (spec.integer) {
            expect(Number.isInteger(numeric), `${method}.${spec.name} is an integer`).toBe(true);
          }
          expect(spec.min, `${method}.${spec.name} range is non-empty`).toBeLessThan(spec.max);
        } else if (spec.kind === 'boolean') {
          expect(typeof value, `${method}.${spec.name} is a boolean`).toBe('boolean');
        } else if (spec.kind === 'enum') {
          expect(spec.options, `${method}.${spec.name} default is an option`).toContain(value);
          expect(spec.options.length, `${method}.${spec.name} has options`).toBeGreaterThan(1);
        }
      }
    }
  });

  it('declares no default for a parameter it does not declare', () => {
    // Catches a default left behind after a descriptor was removed — it would silently keep
    // feeding `numberParam` a value no control can edit.
    for (const method of METHODS) {
      const table = WHOLE_LAYER_FILTER_PARAMS[method];
      const declared = new Set(table.params.map((spec) => spec.name));
      for (const name of Object.keys(table.defaults)) {
        expect(declared.has(name), `${method}.${name} is declared`).toBe(true);
      }
    }
  });

  it('leaves equalize deliberately parameterless', () => {
    // Global histogram equalization has nothing to tune. A dialog with no controls is worse than
    // no dialog, so this entry exists only to keep the coverage test total.
    expect(WHOLE_LAYER_FILTER_PARAMS.equalizeImage.params).toEqual([]);
  });
});

describe('running at defaults is unchanged (the no-regression proof)', () => {
  // The expensive spatial filters are bounded by their own `workingEdge`, and this fixture is far
  // below every cap, so each of these runs in microseconds.
  it.each(METHODS)('%s: process(img, {}) === process(img, defaults)', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method];
    const defaults = WHOLE_LAYER_FILTER_PARAMS[method].defaults;

    const fromEmpty = spec.process(fixture(), {});
    const fromDefaults = spec.process(fixture(), defaults);

    expect(fromEmpty.width).toBe(fromDefaults.width);
    expect(fromEmpty.height).toBe(fromDefaults.height);
    expect(Array.from(fromEmpty.data)).toEqual(Array.from(fromDefaults.data));
  });

  it.each(METHODS)('%s: the history label at defaults is the bare label', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method];
    const defaults = WHOLE_LAYER_FILTER_PARAMS[method].defaults;
    expect(photoActionHistoryLabel(method, spec.label, defaults)).toBe(spec.label);
    expect(photoActionHistoryLabel(method, spec.label, {})).toBe(spec.label);
  });
});

describe('photoActionHistoryLabel', () => {
  it('names only the parameters that moved', () => {
    expect(photoActionHistoryLabel('denoiseImage', 'Non-local means denoise', {
      patchRadius: 2, searchRadius: 5, h: 48,
    })).toBe('Non-local means denoise (h 48)');
  });

  it('keeps integers integral and trims float noise', () => {
    expect(photoActionHistoryLabel('surfaceBlur', 'Surface blur', { radius: 6 }))
      .toBe('Surface blur (radius 6)');
    expect(photoActionHistoryLabel('crosshatchImage', 'Crosshatch', { lineWidth: 2.5 }))
      .toBe('Crosshatch (lineWidth 2.5)');
    // A float that would otherwise print 15 digits of binary noise.
    expect(photoActionHistoryLabel('inkSketch', 'Ink sketch', { epsilon: 0.1 + 0.2 }))
      .toBe('Ink sketch (epsilon 0.3)');
  });

  it('reads booleans and enums as prose, not as a serialization', () => {
    expect(photoActionHistoryLabel('pixelSortImage', 'Pixel sort', { ascending: false }))
      .toBe('Pixel sort (no ascending)');
    expect(photoActionHistoryLabel('pixelSortImage', 'Pixel sort', { direction: 'vertical' }))
      .toBe('Pixel sort (vertical)');
  });

  it('caps the suffix so a one-line History row keeps showing the action name', () => {
    const label = photoActionHistoryLabel('inkSketch', 'Ink sketch', {
      sigma: 2, k: 2, sharpen: 20, epsilon: 0.9, phi: 20,
    });
    expect(label).toBe('Ink sketch (sigma 2, k 2, sharpen 20, +2 more)');
  });

  it('returns the bare label for a filter with no parameters', () => {
    expect(photoActionHistoryLabel('equalizeImage', 'Equalize', {})).toBe('Equalize');
  });

  it('returns the bare label for an unknown method rather than throwing', () => {
    expect(photoActionHistoryLabel('notAFilter', 'Whatever', { a: 1 })).toBe('Whatever');
  });
});

describe('selection clipping is opt-in', () => {
  it('refuses clipping for every filter whose output depends on global statistics', () => {
    // Clipping these computes the transform from the whole layer and applies it to part of it,
    // which seams at the selection boundary — a worse defect than the one IMP32 fixes.
    const globalStatistics = [
      'adaptiveEqualize', 'equalizeImage', 'retinexImage', 'dehazeImage',
      'quantizeColors', 'ditherImage', 'pixelArtImage', 'cannyEdges', 'stippleImage',
    ] as const;
    for (const method of globalStatistics) {
      expect(WHOLE_LAYER_FILTER_PARAMS[method].selectionClippable, method).toBe(false);
    }
  });

  it('allows clipping for the purely local filters', () => {
    const local = ['surfaceBlur', 'denoiseImage', 'tvDenoise', 'anisotropicSmooth', 'oilPaintImage'] as const;
    for (const method of local) {
      expect(WHOLE_LAYER_FILTER_PARAMS[method].selectionClippable, method).toBe(true);
    }
  });
});
