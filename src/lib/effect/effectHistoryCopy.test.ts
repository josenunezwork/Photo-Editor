import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';

import { effectParameterHistoryLabel } from './effectHistoryCopy';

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
