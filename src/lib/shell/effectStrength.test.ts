import { describe, expect, it } from 'vitest';

import { createAdjustmentNode, getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';

import { EFFECT_STRENGTH_CONTROLS, effectStrengthControl, effectStrengthText, steppedEffectParams } from './effectStrength';

describe('filter strength choices', () => {
  it.each(Object.keys(EFFECT_STRENGTH_CONTROLS) as AdjustmentOpType[])('%s uses real numeric parameters within the Inspector range', (type) => {
    const node = createAdjustmentNode(type);
    const control = effectStrengthControl(node)!;
    expect(control).not.toBeNull();
    for (const name of control.params) {
      const param = getOpDefinition(type).params.find((candidate) => candidate.name === name)!;
      expect(param.kind).toBe('slider');
      if (param.kind !== 'slider') throw new Error('Expected a strength slider');
      expect(control.min).toBeGreaterThanOrEqual(param.min);
      expect(control.max).toBeLessThanOrEqual(param.max);
      expect(control.step).toBeGreaterThan(0);
    }
    for (const direction of ['less', 'more'] as const) {
      const values = steppedEffectParams(node, control, direction);
      for (const value of Object.values(values)) {
        expect(control.preserveSign ? Math.abs(value) : value).toBeGreaterThanOrEqual(control.min);
        expect(control.preserveSign ? Math.abs(value) : value).toBeLessThanOrEqual(control.max);
      }
    }
  });

  it('preserves the chosen negative direction, including its neutral endpoint', () => {
    const node = createAdjustmentNode('vignette');
    const control = effectStrengthControl(node)!;
    expect(steppedEffectParams(node, control, 'less')).toEqual({ amount: -0.4 });
    expect(steppedEffectParams(node, control, 'more')).toEqual({ amount: -0.6 });
  });

  it('steps exposure across zero and clamps both ends of its signed range', () => {
    const node = createAdjustmentNode('exposure');
    const control = effectStrengthControl(node)!;
    const withExposure = (exposure: number) => ({ ...node, params: { ...node.params, exposure } });

    expect(steppedEffectParams(node, control, 'less')).toEqual({ exposure: -0.25 });
    expect(steppedEffectParams(node, control, 'more')).toEqual({ exposure: 0.25 });
    expect(steppedEffectParams(withExposure(-0.25), control, 'more')).toEqual({ exposure: 0 });
    expect(steppedEffectParams(withExposure(-7.9), control, 'less')).toEqual({ exposure: -8 });
    expect(steppedEffectParams(withExposure(7.9), control, 'more')).toEqual({ exposure: 8 });
  });

  it('fewer posterize levels means a stronger effect', () => {
    const node = createAdjustmentNode('posterize');
    expect(steppedEffectParams(node, effectStrengthControl(node)!, 'more')).toEqual({ levels: 7 });
  });

  it.each([
    ['film-grain', 'Intensity 15%'],
    ['noise-rgb', 'Amount 20%'],
    ['clouds', 'Amount 100%'],
    ['comic', 'Edge 2'],
    ['twirl', 'Angle 180°'],
    ['gaussian-blur', 'Radius 1.5 px'],
  ] as const)('%s reads as its panel row does: %s', (type, text) => {
    const node = createAdjustmentNode(type);
    expect(effectStrengthText(node, effectStrengthControl(node)!)).toBe(text);
  });

  it('uses opacity for operations without a meaningful strength', () => {
    expect(effectStrengthControl(createAdjustmentNode('invert-perceptual'))).toBeNull();
    expect(effectStrengthControl(createAdjustmentNode('levels'))).toBeNull();
  });
});
