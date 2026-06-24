import { describe, expect, it } from 'vitest';

import { createLayerStyle } from '@/model/Layer';
import {
  LAYER_STYLE_LABELS,
  adjacentLayerStyleOption,
  emptyLayerStyleQuickStartOptions,
  filterLayerStyleOptions,
  firstLayerStyleOption,
  layerStyleAddOptions,
  layerStyleMetaText,
  layerStyleOpacityPercent,
  layerStyleSearchEmptyState,
} from './layerStyleMeta';

describe('LAYER_STYLE_LABELS', () => {
  it('exposes human labels for layer style types', () => {
    expect(LAYER_STYLE_LABELS['bevel-emboss']).toBe('Bevel & Emboss');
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
      body: 'No layer effects match "chrome". Clear search to show every style effect.',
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
