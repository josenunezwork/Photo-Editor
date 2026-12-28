import { PHOTO_MEND_METHOD } from '@/lib/photoBlurShape';
import { describe, expect, it } from 'vitest';

import { PHOTO_LAYER_FILTERS, PHOTO_LAYER_NEWER_FILTERS } from './photoLayerFilterRegistry';
import { PHOTO_NOISE_FILTERS } from './photoNoiseFilterRegistry';
import { WHOLE_LAYER_FILTER_CATALOG } from './wholeLayerFilterCatalog';
import { CORE_NEWER_FILTERS, CORE_WHOLE_LAYER_FILTERS } from './wholeLayerFilterCoreRegistry';
import { WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';
import { NEWER_KERNELS, PHOTO_LAYER_FILTER_METHODS, PHOTO_NOISE_FILTER_METHODS } from './wholeLayerFilterWorkerProtocol';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { historyIconForCommand } from '@/state/history';

/**
 * The whole-layer filter catalogue split in two when GR1 Lane H moved the kernels into the Worker
 * bundle: the main thread's strings (`wholeLayerFilterCatalog`) and the worker's kernels
 * (`wholeLayerFilterRegistry`). Two tables can disagree; these assertions are what stop them.
 */
describe('the whole-layer filter tables agree', () => {
  it('carries exactly the registry key set, in the same order', () => {
    // Two empty tables are equal, and `it.each(Object.keys(...))` over an empty
    // table produces zero cases: without a floor this file and the `it.each`
    // suites in wholeLayerFilterResolvedParams.test.ts and
    // src/lib/wholeLayerFilterParams.test.ts all go green having proven nothing.
    // Greater-or-equal, so adding a filter does not redden the build.
    expect(Object.keys(WHOLE_LAYER_FILTER_CATALOG).length).toBeGreaterThanOrEqual(22);
    expect(Object.keys(WHOLE_LAYER_FILTER_CATALOG)).toEqual(Object.keys(WHOLE_LAYER_FILTERS));
  });

  it('carries exactly the descriptor table key set', () => {
    expect(Object.keys(WHOLE_LAYER_FILTER_CATALOG).sort())
      .toEqual(Object.keys(WHOLE_LAYER_FILTER_PARAMS).sort());
  });

  it('supplies all three user-facing strings for every filter', () => {
    for (const [method, entry] of Object.entries(WHOLE_LAYER_FILTER_CATALOG)) {
      expect(entry.label, `${method} label`).toBeTruthy();
      expect(entry.successMsg, `${method} successMsg`).toBeTruthy();
      expect(entry.noLayerMsg, `${method} noLayerMsg`).toBeTruthy();
    }
  });

  it('says the plain words the menu row shows, never the algorithm name behind them', () => {
    // Standard photo-editor names like Median stay; raw algorithm names never appear in History or toasts.
    const algorithm = /adaptive|CLAHE|quanti[sz]|superpixel|XDoG|non-local|retinex|MSRCR|anisotropic|voronoi|kuwahara|variation/iu;
    for (const [method, entry] of Object.entries(WHOLE_LAYER_FILTER_CATALOG)) {
      expect([entry.label, entry.successMsg, entry.noLayerMsg].join(' '), method).not.toMatch(algorithm);
      expect(historyIconForCommand({ label: entry.label, do: () => {}, undo: () => {} }), `${method} icon`).toBe('adjustment');
    }
  });

  it('keeps the CMYK halftone toast from implying a color separation', () => {
    // The word "CMYK" in the label is the hazard: this filter renders a print LOOK and leaves the
    // layer RGB. The app has no CMYK output path at all, so a user who infers a separation would
    // send an RGB file to a press. The disclaimer is the only place that correction reaches someone
    // who has already run the filter, so it is pinned rather than left to a copy pass.
    expect(WHOLE_LAYER_FILTER_CATALOG.halftoneImage.successMsg).toContain('not a color separation');
  });

  it('does not claim a fixed palette size for a parameterized quantization', () => {
    expect(WHOLE_LAYER_FILTER_CATALOG.quantizeColors.successMsg).not.toMatch(/\d/);
  });

  it('partitions every worker method cleanly across the filter workers', () => {
    const noiseKeys = Object.keys(PHOTO_NOISE_FILTERS).sort();
    const photoKeys = [...Object.keys(PHOTO_LAYER_FILTERS), ...Object.keys(PHOTO_LAYER_NEWER_FILTERS)].sort();
    const coreKeys = [...Object.keys(CORE_WHOLE_LAYER_FILTERS), ...Object.keys(CORE_NEWER_FILTERS)].sort();
    expect([...PHOTO_NOISE_FILTER_METHODS].sort()).toEqual(noiseKeys);
    expect([...PHOTO_LAYER_FILTER_METHODS].sort()).toEqual(photoKeys);
    for (const key of coreKeys) {
      expect(PHOTO_LAYER_FILTER_METHODS.has(key), `${key} in photo set`).toBe(false);
      expect(PHOTO_NOISE_FILTER_METHODS.has(key), `${key} in noise set`).toBe(false);
    }
    for (const key of noiseKeys) expect(PHOTO_LAYER_FILTER_METHODS.has(key), `${key} in photo set`).toBe(false);
    const allMain = [...Object.keys(PHOTO_LAYER_FILTERS), ...Object.keys(CORE_WHOLE_LAYER_FILTERS)].sort();
    expect(allMain).toEqual(Object.keys(WHOLE_LAYER_FILTERS).sort());
    const allNewer = [...noiseKeys, ...Object.keys(PHOTO_LAYER_NEWER_FILTERS), ...Object.keys(CORE_NEWER_FILTERS)].sort();
    // Undoing a photo's own blur replaces no older kernel: Ask alone starts it, with the blur it measured.
    expect(allNewer).toEqual([...Object.values(NEWER_KERNELS), PHOTO_MEND_METHOD].sort());
  });
});
