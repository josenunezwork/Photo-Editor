import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';

import { effectOpacityHistoryLabel, effectParameterHistoryLabel } from './effectHistoryCopy';

describe('effect parameter history labels', () => {
  it('names the selected effect and its actual parameter rather than another effect or parameter', () => {
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['stdDevX'])).toBe('Gaussian Blur: Size X');
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['stdDevY'])).toBe('Gaussian Blur: Size Y');
    expect(effectParameterHistoryLabel(createAdjustmentNode('vibrance'), ['vibrance'])).toBe('Vibrance: Vibrance');
  });

  it('retains every changed parameter and tolerates absent or unregistered parameter names', () => {
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['stdDevX', 'stdDevY'])).toBe('Gaussian Blur: Size X, Size Y');
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['other'])).toBe('Gaussian Blur: other');
    expect(effectParameterHistoryLabel(null, [])).toBe('Change effect parameter');
  });
});

describe('effect opacity history labels', () => {
  it('names one effect, counts mixed effects, and falls back when the effect is gone', () => {
    expect(effectOpacityHistoryLabel([createAdjustmentNode('gaussian-blur')])).toBe('Change Gaussian Blur opacity');
    expect(effectOpacityHistoryLabel([createAdjustmentNode('vibrance'), createAdjustmentNode('vibrance')])).toBe('Change Vibrance opacity');
    expect(effectOpacityHistoryLabel([createAdjustmentNode('vibrance'), createAdjustmentNode('exposure')])).toBe('Change opacity of 2 effects');
    expect(effectOpacityHistoryLabel([createAdjustmentNode('exposure'), null])).toBe('Change Exposure opacity');
    expect(effectOpacityHistoryLabel([null])).toBe('Change effect opacity');
    expect(effectOpacityHistoryLabel([])).toBe('Change effect opacity');
  });
});
