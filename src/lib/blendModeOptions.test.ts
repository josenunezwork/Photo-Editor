import { describe, expect, it } from 'vitest';

import { blendModeOptionGroupsForLayerType } from './blendModeOptions';

function optionIds(layerType: Parameters<typeof blendModeOptionGroupsForLayerType>[0]): string[] {
  return blendModeOptionGroupsForLayerType(layerType).flatMap((group) => group.options.map((option) => option.value));
}

function groupLabels(layerType: Parameters<typeof blendModeOptionGroupsForLayerType>[0]): string[] {
  return blendModeOptionGroupsForLayerType(layerType).map((group) => group.label);
}

describe('blendModeOptionGroupsForLayerType', () => {
  it('shows Pass-through for group layers', () => {
    expect(optionIds('group')).toContain('pass-through');
    expect(groupLabels('group')).toContain('Group');
  });

  it('hides Pass-through for non-group layers and empty states', () => {
    expect(optionIds('raster')).not.toContain('pass-through');
    expect(optionIds('adjustment')).not.toContain('pass-through');
    expect(optionIds(null)).not.toContain('pass-through');
    expect(groupLabels('raster')).not.toContain('Group');
  });

  it('keeps normal and legacy modes available for raster layers', () => {
    const ids = optionIds('raster');

    expect(ids).toContain('normal');
    expect(ids).toContain('multiply');
    expect(ids).toContain('legacy-normal');
  });

  it('exposes only the compositor-supported Normal mode for adjustment layers', () => {
    expect(optionIds('adjustment')).toEqual(['normal']);
    expect(groupLabels('adjustment')).toEqual(['Normal']);
  });
});
