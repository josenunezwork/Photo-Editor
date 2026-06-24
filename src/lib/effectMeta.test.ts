import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { effectOpacityPercent, effectRowMetaText, emptyEffectQuickStartOptions } from './effectMeta';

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

describe('emptyEffectQuickStartOptions', () => {
  it('offers common live tone adjustments for empty stacks', () => {
    expect(emptyEffectQuickStartOptions()).toEqual([
      { category: 'Tone', label: 'Brightness-Contrast', type: 'brightness-contrast' },
      { category: 'Tone', label: 'Levels', type: 'levels' },
      { category: 'Tone', label: 'Curves', type: 'curves' },
    ]);
  });
});
