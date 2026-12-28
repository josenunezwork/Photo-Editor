import { expect, it } from 'vitest';

import { createAdjustmentNode, OP_DEFINITIONS } from '@/engine/ops/registry';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

import { filterDialogPresets, filterDialogPresetValues } from './filterDialogPresets';
import { filterStartValues } from './filterPatternSize';

it('starts every filter inside its sliders at any photo size, and larger on a larger photo', () => {
  for (const edge of [300, 1000, 4000, 12000]) {
    for (const { params, type } of OP_DEFINITIONS) {
      const node = newNodeForPhoto(type, { height: edge / 2, width: edge });
      for (const spec of params) {
        if (spec.kind !== 'slider' || typeof node.params[spec.name] !== 'number') continue;
        expect(node.params[spec.name], `${type} ${spec.name} at ${edge}`).toBeGreaterThanOrEqual(spec.min);
        expect(node.params[spec.name], `${type} ${spec.name} at ${edge}`).toBeLessThanOrEqual(spec.max);
      }
    }
    for (const [method, { params }] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      for (const values of [filterStartValues(method, edge / 1000), ...filterDialogPresets(method).map((preset) => filterDialogPresetValues(method, preset, {}, edge / 1000))]) {
        for (const spec of params) {
          if (spec.kind !== 'number') continue;
          expect(values[spec.name], `${method} ${spec.name} at ${edge}`).toBeGreaterThanOrEqual(spec.min);
          expect(values[spec.name], `${method} ${spec.name} at ${edge}`).toBeLessThanOrEqual(spec.max);
        }
      }
    }
  }
  const blur = (width: number) => newNodeForPhoto('gaussian-blur', { height: 10, width }).params.stdDevX;
  expect(blur(4000)).toBeGreaterThan(blur(1000) as number);
});

it('leaves a stored step that names no size with the size it was saved under', () => {
  expect(createAdjustmentNode('gaussian-blur').params.stdDevX).toBe(1.5);
  expect(WHOLE_LAYER_FILTER_PARAMS.adaptiveEqualize.defaults).toEqual({ tiles: 8, clipLimit: 2.5 });
  expect(WHOLE_LAYER_FILTER_PARAMS.tvDenoise.defaults).toEqual({ lambda: 14, iterations: 40 });
  expect(filterStartValues('adaptiveEqualize', 1)).toEqual({ tiles: 8, clipLimit: 0.8 });
  expect(filterStartValues('tvDenoise', 1)).toEqual({ lambda: 4, iterations: 20 });
});
