import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

import { effectOpacityHistoryLabel, effectParameterHistoryLabel } from './effectHistoryCopy';

describe('effect parameter history labels', () => {
  it('names the selected effect and its actual parameter rather than another effect or parameter', () => {
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['stdDevX'])).toBe('Gaussian Blur: Horizontal radius');
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['stdDevY'])).toBe('Gaussian Blur: Vertical radius');
    expect(effectParameterHistoryLabel(createAdjustmentNode('vibrance'), ['vibrance'])).toBe('Change Vibrance');
  });

  it('says the name once for a setting named after its adjustment', () => {
    expect(effectParameterHistoryLabel(createAdjustmentNode('curves'), ['curves'])).toBe('Change Curves');
    expect(effectParameterHistoryLabel(createAdjustmentNode('levels'), ['levels'])).toBe('Change Levels');
    expect(effectParameterHistoryLabel(createAdjustmentNode('exposure'), ['exposure'])).toBe('Change Exposure');
  });

  it('retains every changed parameter and tolerates absent or unregistered parameter names', () => {
    expect(effectParameterHistoryLabel(createAdjustmentNode('gaussian-blur'), ['stdDevX', 'stdDevY'])).toBe('Gaussian Blur: Radius');
    expect(effectParameterHistoryLabel(createAdjustmentNode('box-blur'), ['radiusY', 'radiusX'])).toBe('Box Blur: Radius');
    expect(effectParameterHistoryLabel(createAdjustmentNode('pixelize'), ['sizeX', 'sizeY'])).toBe('Pixelize: Size X, Size Y');
    expect(effectParameterHistoryLabel(createAdjustmentNode('vignette'), ['radiusX', 'amount'])).toBe('Vignette: Horizontal radius, Amount');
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

  it('does not throw for an effect whose op type is no longer registered', () => {
    const retired = { ...createAdjustmentNode('vibrance'), type: 'retiredOp' } as unknown as AdjustmentNode;
    expect(effectOpacityHistoryLabel([retired])).toBe('Change effect opacity');
    expect(effectOpacityHistoryLabel([retired, createAdjustmentNode('vibrance')])).toBe('Change opacity of 2 effects');
    expect(effectParameterHistoryLabel(retired, ['x'])).toBe('Change effect parameter');
  });
});
