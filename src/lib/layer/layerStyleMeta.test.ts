import { describe, expect, it } from 'vitest';

import { createLayerStyle } from '@/model/Layer';
import { getLayerStylePreset, layerStylePresetButtonMeta } from '@/engine/layerStylePresets';
import { LAYER_STYLE_LABELS, type LayerStylePresetSearchPreset } from './layerStyleMeta';
import {
  adjacentLayerStyleOption,
  emptyLayerStyleQuickStartOptions,
  filterLayerStyleOptions,
  filterLayerStylePresets,
  firstLayerStyleOption,
  layerStyleAddOptions,
  layerStyleMetaText,
  layerStyleOpacityPercent,
  layerStyleParamCoalesceKey,
  layerStylePresetSaveMeta,
  layerStylePresetSearchEmptyState,
  layerStyleSearchEmptyState,
  layerStyleStackToggleMeta,
} from './layerStylePicker';

describe('layerStyleParamCoalesceKey', () => {
  it('is stable within one gesture and distinct across styles, params and gestures', () => {
    expect(layerStyleParamCoalesceKey('s1', 'distance', 1)).toBe(layerStyleParamCoalesceKey('s1', 'distance', 1));
    expect(layerStyleParamCoalesceKey('s1', 'distance', 1)).not.toBe(layerStyleParamCoalesceKey('s1', 'distance', 2));
    expect(layerStyleParamCoalesceKey('s1', 'distance', 1)).not.toBe(layerStyleParamCoalesceKey('s1', 'angle', 1));
    expect(layerStyleParamCoalesceKey('s1', 'distance', 1)).not.toBe(layerStyleParamCoalesceKey('s2', 'distance', 1));
  });

  it('cannot collide with the Blend If keys that share the history stack', () => {
    expect(layerStyleParamCoalesceKey('s1', 'distance', 1).startsWith('layer-style-param:')).toBe(true);
  });
});

describe('LAYER_STYLE_LABELS', () => {
  it('exposes human labels for layer style types', () => {
    expect(LAYER_STYLE_LABELS['bevel-emboss']).toBe('Bevel & Emboss');
  });
});

describe('layerStylePresetButtonMeta', () => {
  it('describes single-style presets', () => {
    const preset = getLayerStylePreset('soft-shadow');
    if (!preset) {
      throw new Error('Expected Soft Shadow preset');
    }

    expect(layerStylePresetButtonMeta(preset)).toEqual({
      ariaLabel: 'Apply Soft Shadow style preset, 1 layer style',
      tooltip: 'Add 1 layer style to this layer',
    });
  });

  it('describes multi-style presets', () => {
    const preset = getLayerStylePreset('frosted-glass');
    if (!preset) {
      throw new Error('Expected Frosted Glass preset');
    }

    expect(layerStylePresetButtonMeta(preset)).toEqual({
      ariaLabel: 'Apply Frosted Glass style preset, 3 layer styles',
      tooltip: 'Add 3 layer styles to this layer',
    });
  });

  it('includes the Gold Foil metallic title preset', () => {
    const preset = getLayerStylePreset('gold-foil');
    expect(preset?.label).toBe('Gold Foil');
    expect(preset?.styles.map((style) => style.type)).toEqual([
      'gradient-overlay',
      'bevel-emboss',
      'inner-shadow',
      'drop-shadow',
    ]);
  });
});

describe('emptyLayerStyleQuickStartOptions', () => {
  it('returns common layer effects for an empty style stack', () => {
    expect(emptyLayerStyleQuickStartOptions()).toEqual([
      { label: 'Drop Shadow', type: 'drop-shadow' },
      { label: 'Stroke', type: 'stroke' },
      { label: 'Outer Glow', type: 'outer-glow' },
    ]);
  });
});

describe('layer style add option helpers', () => {
  it('describes every layer style type for the add picker', () => {
    expect(layerStyleAddOptions().map((option) => option.type)).toEqual([
      'drop-shadow',
      'inner-shadow',
      'outer-glow',
      'inner-glow',
      'bevel-emboss',
      'stroke',
      'color-overlay',
      'gradient-overlay',
    ]);

    expect(layerStyleAddOptions()[0]).toMatchObject({
      category: 'Shadow',
      label: 'Drop Shadow',
      type: 'drop-shadow',
    });
  });

  it('returns defensive keyword copies', () => {
    const first = layerStyleAddOptions()[0];
    const second = layerStyleAddOptions()[0];

    expect(first?.keywords).toEqual(second?.keywords);
    expect(first?.keywords).not.toBe(second?.keywords);
  });

  it('filters add options by label, category, description, and keywords', () => {
    const options = layerStyleAddOptions();

    expect(filterLayerStyleOptions(options, 'stroke').map((option) => option.type)).toEqual(['stroke']);
    expect(filterLayerStyleOptions(options, 'overlay').map((option) => option.type)).toEqual(['color-overlay', 'gradient-overlay']);
    expect(filterLayerStyleOptions(options, '  neon  ').map((option) => option.type)).toEqual(['outer-glow']);
    expect(filterLayerStyleOptions(options, 'pressed').map((option) => option.type)).toEqual(['inner-shadow']);
  });

  it('returns a defensive full list for blank searches', () => {
    const options = layerStyleAddOptions();
    const filtered = filterLayerStyleOptions(options, '   ');

    expect(filtered).toEqual(options);
    expect(filtered[0]?.keywords).not.toBe(options[0]?.keywords);
  });

  it('builds an actionable empty state for active searches', () => {
    expect(layerStyleSearchEmptyState('   ')).toBeNull();
    expect(layerStyleSearchEmptyState('  chrome  ')).toEqual({
      actionLabel: 'Clear Search',
      body: 'No layer styles match “chrome”. Clear Search to show them all.',
      title: 'No matching layer styles',
    });
  });

  it('moves adjacent picker selection through the visible style list', () => {
    const filtered = filterLayerStyleOptions(layerStyleAddOptions(), 'glow');

    expect(firstLayerStyleOption(filtered)?.type).toBe('outer-glow');
    expect(adjacentLayerStyleOption(filtered, 'outer-glow', 1)?.type).toBe('inner-glow');
    expect(adjacentLayerStyleOption(filtered, 'outer-glow', -1)?.type).toBe('inner-glow');
    expect(adjacentLayerStyleOption(filtered, null, 1)?.type).toBe('outer-glow');
    expect(adjacentLayerStyleOption([], 'outer-glow', 1)).toBeNull();
  });
});

describe('layerStyleOpacityPercent', () => {
  it('rounds opacity params for display', () => {
    const style = createLayerStyle('drop-shadow');
    style.params.opacity = 0.456;

    expect(layerStyleOpacityPercent(style)).toBe(46);
  });
});

describe('layerStyleMetaText', () => {
  it('summarizes shadow opacity, distance, and blur size', () => {
    const style = createLayerStyle('drop-shadow');
    style.params.opacity = 0.55;
    style.params.distance = 8;
    style.params.size = 12;

    expect(layerStyleMetaText(style)).toBe('55% · 8 px distance · 12 px blur');
  });

  it('summarizes stroke width and placement', () => {
    const style = createLayerStyle('stroke');
    style.params.opacity = 1;
    style.params.width = 4;
    style.params.placement = 'inside';

    expect(layerStyleMetaText(style)).toBe('100% · 4 px · Inside');
  });

  it('summarizes color and gradient overlays', () => {
    const colorOverlay = createLayerStyle('color-overlay');
    colorOverlay.params.opacity = 0.5;
    colorOverlay.params.color = '#3b82f6';

    const gradientOverlay = createLayerStyle('gradient-overlay');
    gradientOverlay.params.angle = -35;

    expect(layerStyleMetaText(colorOverlay)).toBe('50% · #3B82F6');
    expect(layerStyleMetaText(gradientOverlay)).toBe('85% · -35°');
  });

  it('calls a hidden style Hidden, as the Adjust rows do', () => {
    const style = createLayerStyle('outer-glow');
    style.enabled = false;
    style.params.size = 18;

    expect(layerStyleMetaText(style)).toBe('60% · 18 px size · Hidden');
  });
});

describe('layerStylePresetSaveMeta', () => {
  it('explains why empty layer-effect stacks cannot be saved', () => {
    expect(layerStylePresetSaveMeta(0)).toEqual({
      ariaLabel: 'Add a layer style before saving a style preset',
      disabled: true,
      tooltip: 'Add a layer style before saving a style preset',
    });
  });

  it('describes saving a populated layer-effect stack', () => {
    expect(layerStylePresetSaveMeta(2)).toEqual({
      ariaLabel: 'Save 2 layer styles as a style preset',
      disabled: false,
      tooltip: 'Save 2 layer styles as a style preset',
    });
  });
});

describe('filterLayerStylePresets', () => {
  const presets: LayerStylePresetSearchPreset[] = [
    {
      label: 'Soft Shadow',
      styles: [{ type: 'drop-shadow' }],
    },
    {
      label: 'Gold Foil',
      styles: [{ type: 'gradient-overlay' }, { type: 'bevel-emboss' }, { type: 'inner-shadow' }, { type: 'drop-shadow' }],
    },
    {
      label: 'Neon Glow',
      styles: [{ type: 'outer-glow' }, { type: 'stroke' }],
    },
  ];

  it('returns a defensive list for blank searches', () => {
    const filtered = filterLayerStylePresets(presets, '   ');

    expect(filtered).toEqual(presets);
    expect(filtered).not.toBe(presets);
  });

  it('matches preset labels and editable effect counts', () => {
    expect(filterLayerStylePresets(presets, 'gold').map((preset) => preset.label)).toEqual(['Gold Foil']);
    expect(filterLayerStylePresets(presets, '4 effects').map((preset) => preset.label)).toEqual(['Gold Foil']);
  });

  it('matches nested layer-style labels and ids', () => {
    expect(filterLayerStylePresets(presets, 'bevel').map((preset) => preset.label)).toEqual(['Gold Foil']);
    expect(filterLayerStylePresets(presets, 'shadow').map((preset) => preset.label)).toEqual(['Soft Shadow', 'Gold Foil']);
    expect(filterLayerStylePresets(presets, 'outer-glow').map((preset) => preset.label)).toEqual(['Neon Glow']);
  });

  it('builds an actionable empty state for active searches', () => {
    expect(layerStylePresetSearchEmptyState('   ')).toBeNull();
    expect(layerStylePresetSearchEmptyState('  pearl  ')).toEqual({
      actionLabel: 'Clear Search',
      body: 'No style presets match “pearl”. Clear Search to show them all.',
      title: 'No matching style presets',
    });
  });
});

describe('layerStyleStackToggleMeta', () => {
  it('explains the disabled no-layer-effects state', () => {
    expect(layerStyleStackToggleMeta('Card', 0, 0)).toEqual({
      active: false,
      ariaLabel: 'No layer styles to hide on Card',
      nextEnabled: true,
      tooltip: 'No layer styles to hide on Card',
    });
  });

  it('offers to hide a fully shown stack', () => {
    expect(layerStyleStackToggleMeta('Card', 3, 3)).toEqual({
      active: false,
      ariaLabel: 'Hide 3 layer styles on Card',
      nextEnabled: false,
      tooltip: 'Hide all 3 layer styles on Card',
    });
  });

  it('offers to show a fully hidden stack', () => {
    expect(layerStyleStackToggleMeta('Card', 1, 0)).toEqual({
      active: true,
      ariaLabel: 'Show 1 layer style on Card',
      nextEnabled: true,
      tooltip: 'Show 1 layer style on Card',
    });
  });

  it('offers to show only the hidden styles in a mixed stack', () => {
    expect(layerStyleStackToggleMeta('Card', 5, 2)).toEqual({
      active: true,
      ariaLabel: 'Show 3 layer styles on Card',
      nextEnabled: true,
      tooltip: 'Show 3 layer styles on Card',
    });
  });
});
