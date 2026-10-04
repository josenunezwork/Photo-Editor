import { describe, expect, it, vi } from 'vitest';

import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

import { captureReuseValues } from './effectSettingsReuseModel';

function node(type: AdjustmentOpType): AdjustmentNode {
  const params: AdjustmentNode['params'] = {};
  for (const spec of getOpDefinition(type).params) params[spec.name] = spec.defaultValue;
  return { id: 'effect', type, enabled: true, opacity: 0.35, params };
}

describe('compatible stored settings admission', () => {
  it.each(['curves', 'levels', 'gradient-map', '3d-lut', 'invert-linear'] as const)('refuses unsupported %s settings without acquiring defaults', type => {
    expect(captureReuseValues(node(type))).toBeNull();
  });

  it('preserves finite imported values beyond the generic controls and signed zero', () => {
    const effect = node('channel-mixer');
    effect.params.rr = 2.5;
    effect.params.rg = -0;
    const result = captureReuseValues(effect);
    expect(result?.rr).toBe(2.5);
    expect(Object.is(result?.rg, -0)).toBe(true);
    expect(effect.opacity).toBe(0.35);
  });

  it.each([NaN, Infinity, -Infinity])('refuses nonfinite stored scalars %s', value => {
    const effect = node('exposure');
    effect.params.exposure = value;
    expect(captureReuseValues(effect)).toBeNull();
  });

  it('refuses missing fields instead of installing registry defaults', () => {
    const effect = node('exposure');
    delete effect.params.exposure;
    expect(captureReuseValues(effect)).toBeNull();
  });

  it('refuses accessors without invoking them', () => {
    const effect = node('exposure');
    const getter = vi.fn(() => 2);
    Object.defineProperty(effect.params, 'exposure', { get: getter, enumerable: true });
    expect(captureReuseValues(effect)).toBeNull();
    expect(getter).not.toHaveBeenCalled();
  });

  it.each([[0, 0], [0, Infinity, 0], [0, 0, 0, 0]])('refuses malformed flat arrays %j', (...values) => {
    const effect = node('color-balance');
    effect.params.cyanRed = values;
    expect(captureReuseValues(effect)).toBeNull();
  });

  it('captures flat arrays independently while leaving source values intact', () => {
    const effect = node('color-balance');
    const values = [0.2, -0.3, 0.4];
    effect.params.cyanRed = values;
    expect(captureReuseValues(effect)?.cyanRed).toEqual(values);
    expect(captureReuseValues(effect)?.cyanRed).not.toBe(values);
    expect(effect.params.cyanRed).toBe(values);
  });

  it('refuses hidden array fields and sparse entries', () => {
    const effect = node('color-balance');
    const values = [0, 0, 0];
    Object.defineProperty(values, 'extra', { value: 'retained' });
    effect.params.cyanRed = values;
    expect(captureReuseValues(effect)).toBeNull();
    effect.params.cyanRed = new Array<number>(3);
    expect(captureReuseValues(effect)).toBeNull();
  });

  it('refuses unsupported imported color representations', () => {
    const effect = node('color-fill');
    effect.params.color = '#abc';
    expect(captureReuseValues(effect)).toBeNull();
    expect(effect.params.color).toBe('#abc');
  });
});
