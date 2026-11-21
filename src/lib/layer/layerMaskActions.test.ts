import { describe, expect, it } from 'vitest';

import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { canCreateLayerMask, hasVisibleLayerBelowMask, layerMaskCreateOptions } from './layerMaskActions';

describe('layerMaskCreateOptions', () => {
  it('enables white and black masks for unmasked layers', () => {
    expect(layerMaskCreateOptions({ hasMask: false }, false)).toEqual([
      { fill: 'white', label: 'Reveal All', disabled: false },
      { fill: 'black', label: 'Hide All', disabled: false },
      { fill: 'selection', label: 'Reveal Selection', disabled: true, disabledReason: 'Make a selection first' },
      { fill: 'selection-inverted', label: 'Hide Selection', disabled: true, disabledReason: 'Make a selection first' },
    ]);
  });

  it('enables selection masks only when a selection exists', () => {
    expect(layerMaskCreateOptions({ hasMask: false }, true)[2]).toEqual({
      fill: 'selection',
      label: 'Reveal Selection',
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
      'Select a layer first',
    ]);
    expect(layerMaskCreateOptions({ hasMask: true }, true).map((option) => option.disabledReason)).toEqual([
      'Active layer already has a mask',
      'Active layer already has a mask',
      'Active layer already has a mask',
      'Active layer already has a mask',
    ]);
  });
});

describe('hasVisibleLayerBelowMask', () => {
  const base = createRasterLayer({ id: 'base', name: 'Original', width: 32, height: 32 });
  const masked = { ...base, id: 'masked', hasMask: true };

  it('checks visibility and stack order under an enabled mask', () => {
    expect(hasVisibleLayerBelowMask([base, masked], masked)).toBe(true);
    expect(hasVisibleLayerBelowMask([masked, base], masked)).toBe(false);
    expect(hasVisibleLayerBelowMask([{ ...base, visible: false }, masked], masked)).toBe(false);
    expect(hasVisibleLayerBelowMask([{ ...base, opacity: 0 }, masked], masked)).toBe(false);
    expect(hasVisibleLayerBelowMask([{ ...base, clipToBelow: true }, masked], masked)).toBe(false);
    const disabled = { ...masked, maskEnabled: false };
    expect(hasVisibleLayerBelowMask([base, disabled], disabled)).toBe(false);
  });

  it('includes collapsed underlays and excludes hidden groups and the mask owner’s own children', () => {
    const group = createGroupLayer({ id: 'group', name: 'Underlay', width: 32, height: 32, collapsed: true });
    const child = { ...base, parentId: group.id };
    expect(hasVisibleLayerBelowMask([child, group, masked], masked)).toBe(true);
    expect(hasVisibleLayerBelowMask([child, { ...group, visible: false }, masked], masked)).toBe(false);
    const maskedGroup = { ...group, hasMask: true };
    expect(hasVisibleLayerBelowMask([child, maskedGroup], maskedGroup)).toBe(false);
  });
});
