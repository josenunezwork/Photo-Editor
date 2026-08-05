import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { makeAdjustmentLayer, makeGroupLayer, makeRasterLayer } from '@/test/factories';

import {
  MULTI_LAYER_MERGE_MAX_INPUTS,
  MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES,
  MULTI_LAYER_MERGE_MIN_INPUTS,
  estimateMultiLayerMergeBytes,
  multiLayerMergeActionMeta,
  multiLayerMergeInputs,
  multiLayerMergeLabel,
  multiLayerMergeSummary,
} from './multiLayerMerge';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

function documentOf(layers: Layer[]): Document {
  return createDocument({
    name: 'Bracket',
    width: 10,
    height: 10,
    layers,
    activeLayerId: layers[layers.length - 1]?.id ?? null,
  });
}

const KINDS = ['exposure-fusion', 'focus-stack'] as const;

describe('multiLayerMergeLabel', () => {
  it('names both commands', () => {
    expect(multiLayerMergeLabel('exposure-fusion')).toBe('Merge Selected as HDR (Exposure Fusion)');
    expect(multiLayerMergeLabel('focus-stack')).toBe('Focus Stack Selected Layers');
  });
});

describe('multiLayerMergeInputs', () => {
  it('keeps only visible raster layers, in bottom-to-top stack order', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const middle = makeRasterLayer({ id: 'middle', name: 'Middle' });
    const hidden = makeRasterLayer({ id: 'hidden', name: 'Hidden', visible: false });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const adjustment = makeAdjustmentLayer({ id: 'adjust', name: 'Adjust' });
    const document = documentOf([base, middle, hidden, group, adjustment]);

    expect(multiLayerMergeInputs(document, ['adjust', 'group', 'hidden', 'middle', 'base', 'ghost'])
      .map((layer) => layer.id)).toEqual(['base', 'middle']);
    expect(multiLayerMergeInputs(null, ['base'])).toEqual([]);
  });
});

describe('multiLayerMergeActionMeta', () => {
  it('names the 2..8 bound and the current count when the selection is wrong', () => {
    expect(MULTI_LAYER_MERGE_MIN_INPUTS).toBe(2);
    expect(MULTI_LAYER_MERGE_MAX_INPUTS).toBe(8);

    for (const kind of KINDS) {
      expect(multiLayerMergeActionMeta(null, [], kind)).toEqual({
        disabled: true,
        disabledReason: 'Open or create a document before merging layers',
        label: multiLayerMergeLabel(kind),
      });

      const one = makeRasterLayer({ id: 'one', name: 'One' });
      expect(multiLayerMergeActionMeta(documentOf([one]), ['one'], kind)).toEqual({
        disabled: true,
        disabledReason: 'Select 2 to 8 visible raster layers to merge (1 selected)',
        label: multiLayerMergeLabel(kind),
      });

      const nine = Array.from({ length: 9 }, (_, index) => makeRasterLayer({
        id: 'layer-' + index.toString(),
        name: 'Layer ' + index.toString(),
      }));
      expect(multiLayerMergeActionMeta(documentOf(nine), nine.map((layer) => layer.id), kind)).toEqual({
        disabled: true,
        disabledReason: 'Select 2 to 8 visible raster layers to merge (9 selected)',
        label: multiLayerMergeLabel(kind),
      });
    }
  });

  it('counts only eligible layers, so a group or hidden layer in the selection does not pad the total', () => {
    const first = makeRasterLayer({ id: 'first', name: 'First' });
    const hidden = makeRasterLayer({ id: 'hidden', name: 'Hidden', visible: false });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const document = documentOf([first, hidden, group]);

    expect(multiLayerMergeActionMeta(document, ['first', 'hidden', 'group'], 'exposure-fusion')).toEqual({
      disabled: true,
      disabledReason: 'Select 2 to 8 visible raster layers to merge (1 selected)',
      label: 'Merge Selected as HDR (Exposure Fusion)',
    });
  });

  it('enables at both ends of the bound', () => {
    for (const count of [MULTI_LAYER_MERGE_MIN_INPUTS, MULTI_LAYER_MERGE_MAX_INPUTS]) {
      const layers = Array.from({ length: count }, (_, index) => makeRasterLayer({
        id: 'layer-' + index.toString(),
        name: 'Layer ' + index.toString(),
      }));

      expect(multiLayerMergeActionMeta(documentOf(layers), layers.map((layer) => layer.id), 'focus-stack')).toEqual({
        disabled: false,
        label: 'Focus Stack Selected Layers',
      });
    }
  });
});

describe('multiLayerMergeSummary', () => {
  it('inserts directly above the topmost input and inherits its parent', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const low = makeRasterLayer({ id: 'low', name: 'Low', parentId: 'group' });
    const high = makeRasterLayer({ id: 'high', name: 'High', parentId: 'group' });
    const top = makeRasterLayer({ id: 'top', name: 'Top' });
    const document = documentOf([base, group, low, high, top]);

    expect(multiLayerMergeSummary(document, ['high', 'low'], 'exposure-fusion')).toEqual({
      layerIds: ['low', 'high'],
      insertIndex: document.layers.findIndex((layer) => layer.id === high.id) + 1,
      layerName: 'HDR Merge',
      parentId: 'group',
      historyLabel: 'Exposure fusion merge',
      busyLabel: 'Exposure fusion',
    });
  });

  it('names the focus-stack result and its History entry', () => {
    const layers = [makeRasterLayer({ id: 'a', name: 'A' }), makeRasterLayer({ id: 'b', name: 'B' })];

    expect(multiLayerMergeSummary(documentOf(layers), ['a', 'b'], 'focus-stack')).toMatchObject({
      layerName: 'Focus Stack',
      historyLabel: 'Focus stack merge',
      busyLabel: 'Focus stack',
      parentId: null,
    });
  });

  it('numbers the result when the name is taken', () => {
    const layers = [
      makeRasterLayer({ id: 'a', name: 'A' }),
      makeRasterLayer({ id: 'b', name: 'B' }),
      makeRasterLayer({ id: 'existing', name: 'HDR Merge' }),
      makeRasterLayer({ id: 'existing2', name: 'HDR Merge 2' }),
    ];

    expect(multiLayerMergeSummary(documentOf(layers), ['a', 'b'], 'exposure-fusion')?.layerName)
      .toBe('HDR Merge 3');
  });

  it('returns null whenever the action is disabled', () => {
    const one = makeRasterLayer({ id: 'one', name: 'One' });

    expect(multiLayerMergeSummary(null, [], 'exposure-fusion')).toBeNull();
    expect(multiLayerMergeSummary(documentOf([one]), ['one'], 'exposure-fusion')).toBeNull();
  });
});

describe('estimateMultiLayerMergeBytes', () => {
  it('admits the calibrated three-input 12-megapixel merge and the eight-input cap', () => {
    const twelveMegapixels = 4000 * 3000;

    // The measured calibration point: model 660 MB, observed 870 MB peak RSS.
    expect(estimateMultiLayerMergeBytes(3, 4000, 3000)).toBe(twelveMegapixels * 55);
    expect(estimateMultiLayerMergeBytes(3, 4000, 3000)).toBeLessThan(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
    expect(estimateMultiLayerMergeBytes(MULTI_LAYER_MERGE_MAX_INPUTS, 4000, 3000))
      .toBeLessThan(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
  });

  it('refuses a merge that would need gigabytes', () => {
    expect(estimateMultiLayerMergeBytes(MULTI_LAYER_MERGE_MAX_INPUTS, 16384, 16384))
      .toBeGreaterThan(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
    expect(estimateMultiLayerMergeBytes(MULTI_LAYER_MERGE_MIN_INPUTS, 8000, 8000))
      .toBeGreaterThan(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
  });

  it('grows linearly in both the input count and the pixel count', () => {
    expect(estimateMultiLayerMergeBytes(2, 100, 100)).toBe(10000 * 47);
    expect(estimateMultiLayerMergeBytes(2, 200, 100)).toBe(2 * estimateMultiLayerMergeBytes(2, 100, 100));
  });
});
