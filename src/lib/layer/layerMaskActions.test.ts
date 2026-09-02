import { describe, expect, it } from 'vitest';

import { canCreateLayerMask, layerMaskCreateOptions } from './layerMaskActions';

describe('layerMaskCreateOptions', () => {
  it('enables white and black masks for unmasked layers', () => {
    expect(layerMaskCreateOptions({ hasMask: false }, false)).toEqual([
      { fill: 'white', label: 'Add white mask', disabled: false },
      { fill: 'black', label: 'Add black mask', disabled: false },
      { fill: 'selection', label: 'Mask from selection', disabled: true, disabledReason: 'Make a selection first' },
    ]);
  });

  it('enables selection masks only when a selection exists', () => {
    expect(layerMaskCreateOptions({ hasMask: false }, true)[2]).toEqual({
      fill: 'selection',
      label: 'Mask from selection',
      disabled: false,
    });
  });

  it('disables every mask creation path without an eligible layer', () => {
    expect(canCreateLayerMask(null)).toBe(false);
    expect(canCreateLayerMask({ hasMask: true })).toBe(false);
    expect(layerMaskCreateOptions(null, true).every((option) => option.disabled)).toBe(true);
    expect(layerMaskCreateOptions({ hasMask: true }, true).every((option) => option.disabled)).toBe(true);
  });

  it('explains missing layer and existing-mask disabled states', () => {
    expect(layerMaskCreateOptions(null, true).map((option) => option.disabledReason)).toEqual([
      'Select a layer first',
      'Select a layer first',
      'Select a layer first',
    ]);
    expect(layerMaskCreateOptions({ hasMask: true }, true).map((option) => option.disabledReason)).toEqual([
      'Active layer already has a mask',
      'Active layer already has a mask',
      'Active layer already has a mask',
    ]);
  });
});
