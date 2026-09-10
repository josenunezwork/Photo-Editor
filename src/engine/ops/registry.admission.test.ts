import { describe, expect, it } from 'vitest';
import {
  CURVE_CHANNELS, LEVELS_CHANNELS, OP_DEFINITIONS, createAdjustmentNode,
  defaultCurveMap, defaultGradientRamp, defaultLevelsMap, getOpDefinition,
  isAdjustmentParamValue, isCurveMap, isGradientRamp, isLevelsMap, isOpParamValue,
} from './registry';

const invalidNumbers: unknown[] = [null, undefined, '0', true, NaN, Infinity, -Infinity];

describe('untrusted adjustment parameter guards', () => {
  it('accepts every registered default and hidden procedural seed', () => {
    for (const definition of OP_DEFINITIONS) {
      const node = createAdjustmentNode(definition.type);
      for (const [key, value] of Object.entries(node.params)) {
        expect(isOpParamValue(value, definition.params.find((spec) => spec.name === key))).toBe(true);
      }
    }
  });

  it('requires non-null channel records for levels', () => {
    expect(isLevelsMap(defaultLevelsMap())).toBe(true);
    for (const channel of LEVELS_CHANNELS) {
      for (const value of [null, [], {}, 0, 'channel', false]) {
        expect(isLevelsMap({ ...defaultLevelsMap(), [channel]: value })).toBe(false);
      }
    }
  });

  it.each(['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput'] as const)(
    'requires finite numeric levels field %s in every channel', (field) => {
      for (const channel of LEVELS_CHANNELS) {
        for (const value of invalidNumbers) {
          const levels = defaultLevelsMap();
          expect(isLevelsMap({ ...levels, [channel]: { ...levels[channel], [field]: value } })).toBe(false);
        }
      }
    },
  );

  it.each(['clampInput', 'clampOutput'] as const)('requires boolean levels field %s', (field) => {
    for (const channel of LEVELS_CHANNELS) {
      for (const value of [null, undefined, 0, 1, 'false', {}]) {
        const levels = defaultLevelsMap();
        expect(isLevelsMap({ ...levels, [channel]: { ...levels[channel], [field]: value } })).toBe(false);
      }
      const levels = defaultLevelsMap();
      expect(isLevelsMap({ ...levels, [channel]: { ...levels[channel], [field]: false } })).toBe(true);
    }
  });

  it('requires curve point records with finite coordinates', () => {
    expect(isCurveMap(defaultCurveMap())).toBe(true);
    for (const channel of CURVE_CHANNELS) {
      for (const point of [null, Object.assign([], { x: 0, y: 0 }), { x: '0', y: 0 }, { x: 0, y: Infinity }]) {
        expect(isCurveMap({ ...defaultCurveMap(), [channel]: [point, { x: 1, y: 1 }] })).toBe(false);
      }
    }
  });

  it('requires gradient stop records, string colors and finite coordinates', () => {
    const ramp = defaultGradientRamp();
    expect(isGradientRamp(ramp)).toBe(true);
    for (const stop of [null, Object.assign([], ramp.stops[0]), { ...ramp.stops[0], color: ['#112233'] },
      { ...ramp.stops[0], offset: Infinity }, { ...ramp.stops[0], opacity: '1' }]) {
      expect(isGradientRamp({ stops: [stop, ramp.stops[1]] })).toBe(false);
    }
  });

  it('rejects arbitrary records, non-finite values and mixed arrays in legacy fields', () => {
    for (const value of [null, undefined, NaN, Infinity, {}, { unexpected: true }, [0, '1'], [0, Infinity]]) {
      expect(isAdjustmentParamValue(value)).toBe(false);
      expect(isOpParamValue(value)).toBe(false);
    }
    for (const value of [1, false, 'legacy', [1, 2], defaultLevelsMap(), defaultCurveMap(), defaultGradientRamp()]) {
      expect(isAdjustmentParamValue(value)).toBe(true);
    }
  });

  it('enforces the registered parameter shape rather than just the generic union', () => {
    const cases: Array<[string, unknown]> = [
      ['brightness-contrast', false], ['hue-saturation', 0], ['color-balance', [0, 0]],
      ['levels', 1], ['curves', defaultLevelsMap()], ['gradient-map', defaultCurveMap()],
    ];
    for (const [type, value] of cases) {
      const definition = OP_DEFINITIONS.find((op) => op.type === type)!;
      expect(isOpParamValue(value, definition.params[0])).toBe(false);
    }
    for (const definition of OP_DEFINITIONS) {
      for (const spec of definition.params) {
        if (spec.kind === 'checkbox') expect(isOpParamValue(1, spec)).toBe(false);
        if (spec.kind === 'choice' || spec.kind === 'color') expect(isOpParamValue(false, spec)).toBe(false);
      }
    }
    expect(isOpParamValue('lut-local-identity', getOpDefinition('3d-lut').params[0])).toBe(true);
  });
});
