import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import {
  effectOpacityPercent,
  effectPresetSaveDescription,
  effectPresetSaveMeta,
  effectPresetSearchEmptyState,
  effectRowMetaText,
  effectStackToggleMeta,
  emptyEffectQuickStartOptions,
  filterEffectPresets,
  type EffectPresetSearchPreset,
} from './effectMeta';

function node(overrides: Partial<AdjustmentNode> = {}): AdjustmentNode {
  return {
    enabled: true,
    id: 'node-1',
    params: {},
    type: 'brightness-contrast',
    ...overrides,
  };
}

describe('effectOpacityPercent', () => {
  it('uses full opacity when the node has no explicit opacity', () => {
    expect(effectOpacityPercent(node())).toBe(100);
  });

  it('rounds explicit opacity for UI display', () => {
    expect(effectOpacityPercent(node({ opacity: 0.756 }))).toBe(76);
  });
});

describe('effectRowMetaText', () => {
  it('summarizes the node category and opacity', () => {
    expect(effectRowMetaText(node({ opacity: 0.65 }))).toBe('Tone · 65%');
  });

  it('makes disabled nodes explicit in the row metadata', () => {
    expect(effectRowMetaText(node({ enabled: false }))).toBe('Tone · 100% · Disabled');
  });
});

describe('effectStackToggleMeta', () => {
  it('explains the disabled no-effects state', () => {
    expect(effectStackToggleMeta('Base', 0, 0)).toEqual({
      active: false,
      ariaLabel: 'No effect nodes to bypass on Base',
      nextEnabled: true,
      tooltip: 'No effect nodes to bypass on Base',
    });
  });

  it('describes bypassing all enabled effect nodes', () => {
    expect(effectStackToggleMeta('Base', 2, 2)).toEqual({
      active: false,
      ariaLabel: 'Bypass 2 effect nodes on Base',
      nextEnabled: false,
      tooltip: 'Bypass all 2 effect nodes on Base',
    });
  });

  it('describes enabling a fully bypassed stack', () => {
    expect(effectStackToggleMeta('Base', 1, 0)).toEqual({
      active: true,
      ariaLabel: 'Enable 1 effect node on Base',
      nextEnabled: true,
      tooltip: 'Enable all 1 effect node on Base',
    });
  });

  it('describes enabling only the disabled nodes in a mixed stack', () => {
    expect(effectStackToggleMeta('Base', 5, 3)).toEqual({
      active: true,
      ariaLabel: 'Enable 2 effect nodes on Base',
      nextEnabled: true,
      tooltip: 'Enable 2 effect nodes on Base',
    });
  });
});

describe('effectPresetSaveMeta', () => {
  it('refuses stacks with no portable effect and groups with effects', () => {
    expect(effectPresetSaveMeta(1, 0)).toMatchObject({
      ariaLabel: 'No effects on this layer can be saved as a look preset',
      disabled: true,
    });
    expect(effectPresetSaveMeta(2, 2, true)).toMatchObject({
      ariaLabel: 'Group effects cannot be saved as a look preset',
      disabled: true,
    });
  });

  it('names only portable effects and explains excluded effects in the dialog', () => {
    expect(effectPresetSaveMeta(3, 2)).toEqual({
      ariaLabel: 'Save 2 effect nodes as a look preset',
      disabled: false,
      tooltip: 'Save 2 effect nodes from this layer as a reusable look preset; 1 effect node excluded',
    });
    expect(effectPresetSaveDescription(2, 1)).toContain('1 effect node is excluded');
  });

  it('explains why empty stacks cannot be saved as presets', () => {
    expect(effectPresetSaveMeta(0)).toEqual({
      ariaLabel: 'Add an effect before saving a look preset',
      disabled: true,
      tooltip: 'Add an effect before saving a reusable look preset',
    });
  });

  it('describes saving a populated effect stack', () => {
    expect(effectPresetSaveMeta(3)).toEqual({
      ariaLabel: 'Save 3 effect nodes as a look preset',
      disabled: false,
      tooltip: 'Save 3 effect nodes from this layer as a reusable look preset',
    });
  });
});

describe('filterEffectPresets', () => {
  const presets: EffectPresetSearchPreset[] = [
    {
      label: 'Portra Soft',
      nodes: [{ type: 'exposure' }, { type: 'film-grain' }, { type: 'vignette' }],
    },
    {
      label: 'Comic Book',
      nodes: [{ type: 'vibrance' }, { type: 'comic' }],
    },
    {
      label: 'Clarity Pop',
      nodes: [{ type: 'clarity' }, { type: 'vibrance' }],
    },
  ];

  it('returns a defensive list for blank searches', () => {
    const filtered = filterEffectPresets(presets, '   ');

    expect(filtered).toEqual(presets);
    expect(filtered).not.toBe(presets);
  });

  it('matches look preset labels and editable node counts', () => {
    expect(filterEffectPresets(presets, 'portra').map((preset) => preset.label)).toEqual(['Portra Soft']);
    expect(filterEffectPresets(presets, '3 nodes').map((preset) => preset.label)).toEqual(['Portra Soft']);
  });

  it('matches nested adjustment labels, categories, and ids', () => {
    expect(filterEffectPresets(presets, 'grain').map((preset) => preset.label)).toEqual(['Portra Soft']);
    expect(filterEffectPresets(presets, 'stylize').map((preset) => preset.label)).toEqual(['Portra Soft', 'Comic Book']);
    expect(filterEffectPresets(presets, 'comic').map((preset) => preset.label)).toEqual(['Comic Book']);
    expect(filterEffectPresets(presets, 'exposure').map((preset) => preset.label)).toEqual(['Portra Soft']);
    expect(filterEffectPresets([{
      label: 'Legacy Look',
      nodes: [null, { type: 'removed-op' }] as unknown as EffectPresetSearchPreset['nodes'],
    }], 'grain')).toEqual([]);
  });

  it('builds an actionable empty state for active searches', () => {
    expect(effectPresetSearchEmptyState('   ')).toBeNull();
    expect(effectPresetSearchEmptyState('  infrared  ')).toEqual({
      actionLabel: 'Clear search',
      body: 'No look presets match “infrared”. Clear search to show every look preset.',
      title: 'No matching looks',
    });
  });
});

describe('emptyEffectQuickStartOptions', () => {
  it('offers common live tone adjustments for empty stacks', () => {
    expect(emptyEffectQuickStartOptions()).toEqual([
      { category: 'Tone', label: 'Brightness-Contrast', type: 'brightness-contrast' },
      { category: 'Tone', label: 'Levels', type: 'levels' },
      { category: 'Tone', label: 'Curves', type: 'curves' },
    ]);
  });
});
