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

import { WHOLE_LAYER_FILTERS } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';
import { EDITOR_COMMAND_PARAMETERS_V1 } from './automation/recipe/editorCommandExecution';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { DENOISE_PHOTO_ACTION_COPY, photoActionOptionLabel, photoActionParamLabel, photoActionParamUnit } from './wholeLayerFilterCopy';

import {
  WHOLE_LAYER_FILTER_COMMAND_IDS,
  WHOLE_LAYER_FILTER_PARAMS,
  photoActionCommandParameters,
  photoActionHistoryLabel,
  photoActionParamsInOrder,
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
  //
  // GR1 Lane H moved the descriptor fallback out of the kernels and onto the boundary: the
  // registry now lives inside the Worker bundle, and importing the descriptor table there would
  // ship a second copy of it. So the empty record is resolved by `resolveWholeLayerFilterParams`
  // before it reaches `process`, exactly as `runWholeLayerPixelOp` does in production — which is
  // what this now runs. The property under test is unchanged ("supplying no parameters runs the
  // filter at its shipped defaults"); only the seam it is measured at moved, and the missing half
  // — that resolving nothing yields exactly the defaults — is asserted for all 22 in
  // `src/ui/canvas/pixelOps/wholeLayerFilterResolvedParams.test.ts`, alongside a new guarantee
  // that no kernel reads a parameter name its descriptor does not declare.
  it.each(METHODS)('%s: process(img, resolve({})) === process(img, resolve(defaults))', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method];
    const defaults = WHOLE_LAYER_FILTER_PARAMS[method].defaults;

    const fromEmpty = spec.process(fixture(), resolveWholeLayerFilterParams(method, {}));
    const fromDefaults = spec.process(fixture(), resolveWholeLayerFilterParams(method, defaults));

    expect(fromEmpty.width).toBe(fromDefaults.width);
    expect(fromEmpty.height).toBe(fromDefaults.height);
    expect(Array.from(fromEmpty.data)).toEqual(Array.from(fromDefaults.data));
  });

  it.each(METHODS)('%s: the history label at defaults is the bare label', (method) => {
    // The label moved to the main thread's catalogue when GR1 Lane H put the kernels inside the
    // Worker bundle; the registry keeps only the processor. The two tables are pinned to the same
    // key set by `wholeLayerFilterCatalog.test.ts`.
    const { label } = WHOLE_LAYER_FILTER_CATALOG[method];
    const defaults = WHOLE_LAYER_FILTER_PARAMS[method].defaults;
    expect(photoActionHistoryLabel(method, label, defaults)).toBe(label);
    expect(photoActionHistoryLabel(method, label, {})).toBe(label);
  });
});

describe('photoActionHistoryLabel', () => {
  it('names only the parameters that moved', () => {
    const copy = DENOISE_PHOTO_ACTION_COPY;
    expect(photoActionHistoryLabel('denoiseImage', copy.title, {
      patchRadius: 2, searchRadius: 5, h: 48,
    })).toBe(`${copy.title} (${copy.params.h} 48)`);
  });

  it('keeps integers integral and trims float noise', () => {
    expect(photoActionHistoryLabel('surfaceBlur', 'Surface blur', { radius: 6 }))
      .toBe('Surface blur (Radius 6 px)');
    expect(photoActionHistoryLabel('crosshatchImage', 'Crosshatch', { lineWidth: 2.5 }))
      .toBe('Crosshatch (Line width 2.5 px)');
    // A float that would otherwise print 15 digits of binary noise.
    expect(photoActionHistoryLabel('inkSketch', 'Ink sketch', { epsilon: 0.1 + 0.2 }))
      .toBe('Ink sketch (Threshold 30%)');
  });

  it('reads 0-1 parameters as whole percents, matching the dialog', () => {
    expect(photoActionHistoryLabel('dehazeImage', 'Dehaze', { patchRadius: 7, omega: 0.8, smoothRadius: 12 }))
      .toBe('Dehaze (Haze removal 80%)');
    expect(photoActionHistoryLabel('cannyEdges', 'Canny', { highPercentile: 0.9, lowRatio: 0.25 }))
      .toBe('Canny (Edge threshold 90%, Edge linking 25%)');
  });

  it('opts units in by name, never by range', () => {
    // 0.05-0.25 looks like a fraction but is a diffusion step, not a share of anything.
    expect(photoActionParamUnit('anisotropicSmooth', 'lambda')).toBeNull();
    // Labelled 'Line width' but it is a ratio between two blurs.
    expect(photoActionParamUnit('inkSketch', 'k')).toBeNull();
    expect(photoActionParamUnit('dehazeImage', 'omega')).toBe('percent');
    expect(photoActionParamUnit('medianDenoise', 'radius')).toBe('px');
    expect(photoActionParamUnit('notAFilter', 'radius')).toBeNull();
  });

  it('declares percent only on parameters that live inside 0-1', () => {
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      for (const spec of table.params) {
        if (photoActionParamUnit(method, spec.name) !== 'percent') continue;
        expect(spec.kind, `${method}.${spec.name}`).toBe('number');
        if (spec.kind !== 'number') continue;
        expect(spec.min, `${method}.${spec.name}`).toBeGreaterThanOrEqual(0);
        expect(spec.max, `${method}.${spec.name}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('reads booleans and enums as prose, not as a serialization', () => {
    expect(photoActionHistoryLabel('pixelSortImage', 'Pixel sort', { ascending: false }))
      .toBe('Pixel sort (Ascending off)');
    expect(photoActionHistoryLabel('pixelSortImage', 'Pixel sort', { direction: 'vertical' }))
      .toBe('Pixel sort (Vertical)');
  });

  it('caps the suffix so a one-line History row keeps showing the action name', () => {
    const label = photoActionHistoryLabel('inkSketch', 'Ink sketch', {
      sigma: 2, k: 2, sharpen: 20, epsilon: 0.9, phi: 20,
    });
    expect(label).toBe('Ink sketch (Line scale 2, Line width 2, Sharpen 20, +2 more)');
  });

  it('names the deciding setting first, as the dialog does', () => {
    expect(photoActionHistoryLabel('denoiseImage', 'Denoise', { patchRadius: 1, searchRadius: 3, h: 48 }))
      .toBe('Denoise (Strength 48, Patch radius 1 px, Search radius 3 px)');
  });

  it('orders every declared parameter exactly once', () => {
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      expect(new Set(photoActionParamsInOrder(method)), method).toEqual(new Set(table.params));
      expect(photoActionParamsInOrder(method), method).toHaveLength(table.params.length);
    }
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
    const wholeLayerOnly = [
      'adaptiveEqualize', 'equalizeImage', 'retinexImage', 'dehazeImage',
      'quantizeColors', 'ditherImage', 'pixelArtImage', 'cannyEdges', 'stippleImage',
      'pixelSortImage',
    ] as const;
    for (const method of wholeLayerOnly) {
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

describe('headless parameter surface', () => {
  it('maps every parameterised filter to a real pinned command id', () => {
    const pinned = new Set(PINNED_EDITOR_COMMANDS.map((command) => command.id));
    for (const [method, id] of Object.entries(WHOLE_LAYER_FILTER_COMMAND_IDS)) {
      expect(pinned.has(id), `${method} -> ${id} is pinned`).toBe(true);
    }
  });

  it('covers every filter that has parameters, and only those', () => {
    // A filter with a dialog but no headless entry would be reachable only by a human with
    // allowUi, which is the capability regression these entries exist to prevent.
    const mapped = new Set(Object.keys(WHOLE_LAYER_FILTER_COMMAND_IDS));
    for (const method of METHODS) {
      const hasParams = WHOLE_LAYER_FILTER_PARAMS[method].params.length > 0;
      expect(mapped.has(method), `${method} mapped iff parameterised`).toBe(hasParams);
    }
  });

  it('publishes descriptors identical to the ones the dialog renders', () => {
    // The whole point of deriving rather than transcribing: a criterion added to the dialog cannot
    // be refused forever by the automation table, and one removed cannot keep being advertised.
    const derived = photoActionCommandParameters();
    for (const [method, id] of Object.entries(WHOLE_LAYER_FILTER_COMMAND_IDS)) {
      expect(derived[id], `${id} published`).toBe(WHOLE_LAYER_FILTER_PARAMS[method].params);
      expect(EDITOR_COMMAND_PARAMETERS_V1[id], `${id} in the live table`).toBe(
        WHOLE_LAYER_FILTER_PARAMS[method].params,
      );
    }
  });

  it('leaves the pre-existing Color Range entry intact', () => {
    // Spreading the photo actions in must not shadow the entry that was already there.
    expect(EDITOR_COMMAND_PARAMETERS_V1['editor.select.color-range']).toBeDefined();
    expect(EDITOR_COMMAND_PARAMETERS_V1['editor.select.color-range'].length).toBe(6);
  });

  it('gives equalize no headless entry, because it has nothing to pass', () => {
    expect(EDITOR_COMMAND_PARAMETERS_V1['editor.image.equalize']).toBeUndefined();
  });
});

describe('photo action labels', () => {
  it('gives every parameter of every filter a plain label, never its camelCase name', () => {
    let checked = 0;
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      for (const spec of table.params) {
        expect(photoActionParamLabel(method, spec.name), `${method}.${spec.name}`).not.toBe(spec.name);
        checked += 1;
      }
    }
    // Every declared parameter of the 21 parameterised filters was walked.
    expect(checked).toBe(53);
  });

  it('capitalises enum options for the dialog and the History row', () => {
    expect(photoActionOptionLabel('horizontal')).toBe('Horizontal');
    expect(photoActionOptionLabel('vertical')).toBe('Vertical');
    expect(photoActionHistoryLabel('pixelSortImage', 'Pixel sort', { ascending: true, direction: 'vertical', low: 10 }))
      .toBe('Pixel sort (Vertical, Dark limit 10)');
  });
});
