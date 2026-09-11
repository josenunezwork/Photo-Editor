import { describe, expect, it } from 'vitest';

import { WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from './wholeLayerFilterRegistry';

// The registry is declared with `satisfies` so its keys stay narrow for the action
// map; widening to the spec type here is what makes the optional bound readable.
const SPECS: Record<string, WholeLayerFilterSpec> = WHOLE_LAYER_FILTERS;

/**
 * The O(N·window) set: every whole-layer filter whose cost grows with the pixel
 * count *times* a per-pixel window or iteration count, so an uncapped run on a
 * large layer freezes the tab for minutes. Each one must declare a `workingEdge`.
 *
 * These values are pinned rather than merely range-checked because they are a
 * work budget: each cap is chosen so the filter's inner loop lands near ~2e8
 * iterations on a 3:2 layer at the cap. Raising one is a deliberate decision about
 * how long a synchronous filter may block the main thread, not a tuning detail.
 */
const REQUIRED_WORKING_EDGES = {
  anisotropicSmooth: 2048,
  denoiseImage: 1024,
  oilPaintImage: 1200,
  superpixelMosaic: 2048,
  surfaceBlur: 1600,
  tvDenoise: 1024,
} as const;

describe('WHOLE_LAYER_FILTERS working bounds', () => {
  it('caps every O(N·window) filter at its budgeted working edge', () => {
    for (const [method, expected] of Object.entries(REQUIRED_WORKING_EDGES)) {
      const spec = SPECS[method];
      expect(spec, `${method} is missing from the registry`).toBeDefined();
      expect(spec.workingEdge, `${method} must declare its working-edge cap`).toBe(expected);
    }
  });

  it('keeps the bounded set complete — a new heavy filter cannot land uncapped by accident', () => {
    const capped = Object.entries(SPECS)
      .filter(([, spec]) => spec.workingEdge !== undefined)
      .map(([method]) => method)
      .sort();

    expect(capped).toEqual(Object.keys(REQUIRED_WORKING_EDGES).sort());
  });

  it('declares only usable caps', () => {
    for (const [method, spec] of Object.entries(SPECS)) {
      if (spec.workingEdge === undefined) continue;
      expect(Number.isInteger(spec.workingEdge), `${method} cap must be an integer`).toBe(true);
      // Below ~256 the bounded result is visibly mush; above ~4096 the cap stops
      // bounding anything the app can realistically open.
      expect(spec.workingEdge).toBeGreaterThanOrEqual(256);
      expect(spec.workingEdge).toBeLessThanOrEqual(4096);
    }
  });

  it('supplies a pure processor for every filter', () => {
    // The three user-facing strings moved to `wholeLayerFilterCatalog.ts` when GR1 Lane H put this
    // module inside the Worker bundle; `wholeLayerFilterCatalog.test.ts` now pins them, including
    // the CMYK-halftone disclaimer. What the registry still owes is a callable kernel per method.
    for (const [method, spec] of Object.entries(SPECS)) {
      expect(typeof spec.process, `${method} process`).toBe('function');
    }
  });
});
