import { describe, expect, it } from 'vitest';

import { createLayerStyle } from '@/model/Layer';
import { getLayerStylePreset, layerStylePresetButtonMeta } from '@/engine/layerStylePresets';
import {
  LAYER_STYLE_LABELS,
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
  type LayerStylePresetSearchPreset,
} from './layerStyleMeta';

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
      ariaLabel: 'Apply Soft Shadow layer effects preset, 1 editable layer effect',
      tooltip: 'Apply Soft Shadow - appends 1 editable layer effect to the active layer',
    });
  });

  it('describes multi-style presets', () => {
    const preset = getLayerStylePreset('frosted-glass');
    if (!preset) {
      throw new Error('Expected Frosted Glass preset');
    }

    expect(layerStylePresetButtonMeta(preset)).toEqual({
      ariaLabel: 'Apply Frosted Glass layer effects preset, 3 editable layer effects',
      tooltip: 'Apply Frosted Glass - appends 3 editable layer effects to the active layer',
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
      actionLabel: 'Clear search',
      body: 'No layer effects match “chrome”. Clear search to show every style effect.',
      title: 'No matching effects',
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
    expect(layerStyleMetaText(gradientOverlay)).toBe('85% · -35 deg');
  });

  it('makes disabled styles explicit', () => {
    const style = createLayerStyle('outer-glow');
    style.enabled = false;
    style.params.size = 18;

    expect(layerStyleMetaText(style)).toBe('60% · 18 px size · Disabled');
  });
});

describe('layerStylePresetSaveMeta', () => {
  it('explains why empty layer-effect stacks cannot be saved', () => {
    expect(layerStylePresetSaveMeta(0)).toEqual({
      ariaLabel: 'Add a layer effect before saving an FX preset',
      disabled: true,
      tooltip: 'Add a layer effect before saving a reusable FX preset',
    });
  });

  it('describes saving a populated layer-effect stack', () => {
    expect(layerStylePresetSaveMeta(2)).toEqual({
      ariaLabel: 'Save 2 layer effects as an FX preset',
      disabled: false,
      tooltip: 'Save 2 layer effects from this layer as a reusable FX preset',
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
      actionLabel: 'Clear search',
      body: 'No layer effects presets match “pearl”. Clear search to show every FX preset.',
      title: 'No matching FX presets',
    });
  });
});

describe('layerStyleStackToggleMeta', () => {
  it('explains the disabled no-layer-effects state', () => {
    expect(layerStyleStackToggleMeta('Card', 0, 0)).toEqual({
      active: false,
      ariaLabel: 'No layer effects to bypass on Card',
      nextEnabled: true,
      tooltip: 'No layer effects to bypass on Card',
    });
  });

  it('describes bypassing all enabled layer effects', () => {
    expect(layerStyleStackToggleMeta('Card', 3, 3)).toEqual({
      active: false,
      ariaLabel: 'Bypass 3 layer effects on Card',
      nextEnabled: false,
      tooltip: 'Bypass all 3 layer effects on Card',
    });
  });

  it('describes enabling a fully bypassed layer-effect stack', () => {
    expect(layerStyleStackToggleMeta('Card', 1, 0)).toEqual({
      active: true,
      ariaLabel: 'Enable 1 layer effect on Card',
      nextEnabled: true,
      tooltip: 'Enable all 1 layer effect on Card',
    });
  });

  it('describes enabling only disabled layer effects in a mixed stack', () => {
    expect(layerStyleStackToggleMeta('Card', 5, 2)).toEqual({
      active: true,
      ariaLabel: 'Enable 3 layer effects on Card',
      nextEnabled: true,
      tooltip: 'Enable 3 layer effects on Card',
    });
  });
});
