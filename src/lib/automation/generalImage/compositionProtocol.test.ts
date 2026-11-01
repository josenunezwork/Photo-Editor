import { describe, expect, it, vi } from 'vitest';
import { parseGeneralImageCompositionPlan } from './compositionProtocol';

const plan = () => ({ kind: 'masked-adjustment', regionId: 'region-1', adjustment: 'color-balance', name: 'Tint', values: { cyanRed: [-1, 0, 1], magentaGreen: [0.25, -0.5, 0.75], yellowBlue: [0, 0, 0], preserveLuminosity: true } });

describe('closed native color-balance composition', () => {
  it('retains ordered bounded tonal values and detaches every axis from its caller', () => {
    const input = plan(); const parsed = parseGeneralImageCompositionPlan(input);
    expect(parsed).toEqual(input);
    if (parsed?.kind !== 'masked-adjustment' || parsed.adjustment !== 'color-balance') throw new Error('Expected color balance.');
    expect(parsed.values).not.toBe(input.values);
    for (const axis of ['cyanRed', 'magentaGreen', 'yellowBlue'] as const) {
      expect(parsed.values[axis]).not.toBe(input.values[axis]);
      input.values[axis][0] = 0.9;
    }
    expect(parsed.values.cyanRed).toEqual([-1, 0, 1]);
    expect(parsed.values.magentaGreen).toEqual([0.25, -0.5, 0.75]);
    expect(parsed.values.yellowBlue).toEqual([0, 0, 0]);
  });
  it('rejects missing, extra or nonpreserving value fields and unknown plan fields', () => {
    const input = plan();
    for (const field of Object.keys(input.values)) {
      const values: Record<string, unknown> = { ...input.values }; delete values[field];
      expect(parseGeneralImageCompositionPlan({ ...input, values })).toBeNull();
    }
    for (const preserveLuminosity of [false, 1, 'true', null]) expect(parseGeneralImageCompositionPlan({ ...input, values: { ...input.values, preserveLuminosity } })).toBeNull();
    expect(parseGeneralImageCompositionPlan({ ...input, values: { ...input.values, overlap: 0 } })).toBeNull();
    expect(parseGeneralImageCompositionPlan({ ...input, extra: true })).toBeNull();
    expect(parseGeneralImageCompositionPlan({ ...input, adjustment: 'generic-effect' })).toBeNull();
  });
  it('rejects malformed, sparse, property-bearing, accessor and nonfinite axes without reading getters', () => {
    const sparse = [0, 0, 0]; delete sparse[1];
    const getter = vi.fn(() => 0); const accessor = [0, 0, 0]; Object.defineProperty(accessor, '1', { get: getter, enumerable: true });
    const extra = Object.assign([0, 0, 0], { extra: true });
    const symbol = [0, 0, 0]; Object.defineProperty(symbol, Symbol('extra'), { value: true });
    const hidden = [0, 0, 0]; Object.defineProperty(hidden, 'extra', { value: true });
    const invalid = [[], [0, 0], [0, 0, 0, 0], sparse, accessor, extra, symbol, hidden, new Float32Array(3), [NaN, 0, 0], [0, Infinity, 0], [0, 0, -Infinity], [1.01, 0, 0], [0, -1.01, 0], ['0', 0, 0], [null, 0, 0]];
    for (const axis of ['cyanRed', 'magentaGreen', 'yellowBlue'] as const) {
      for (const value of invalid) {
        const input = plan();
        expect(parseGeneralImageCompositionPlan({ ...input, values: { ...input.values, [axis]: value } })).toBeNull();
      }
    }
    const input = plan(); Object.defineProperty(input.values, 'cyanRed', { get: getter, enumerable: true });
    expect(parseGeneralImageCompositionPlan(input)).toBeNull();
    expect(getter).not.toHaveBeenCalled();
  });
  it('accepts detached dense arrays and copies aliased caller axes into independent tuples', () => {
    const input = plan(); const shared = [0, 0.5, -0.5]; Object.setPrototypeOf(shared, null);
    const parsed = parseGeneralImageCompositionPlan({ ...input, values: { ...input.values, cyanRed: shared, magentaGreen: shared, yellowBlue: shared } });
    if (parsed?.kind !== 'masked-adjustment' || parsed.adjustment !== 'color-balance') throw new Error('Expected color balance.');
    expect(parsed.values.cyanRed).toEqual([0, 0.5, -0.5]);
    expect(parsed.values.cyanRed).not.toBe(parsed.values.magentaGreen);
    expect(parsed.values.magentaGreen).not.toBe(parsed.values.yellowBlue);
  });
});
