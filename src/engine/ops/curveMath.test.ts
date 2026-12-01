import { describe, expect, it } from 'vitest';

import type { AdjustmentNode, CurveControlPoint } from '@/model/AdjustmentNode';

import {
  bakeCurve,
  booleanParam,
  buildCurveLut,
  colorParam,
  cubic,
  desaturateMode,
  floatArrayParam,
  gaussianHalf,
  levelsParam,
  numberParam,
  normalizedPoints,
  orientationCode,
  stringParam,
  tuple3Param,
} from './curveMath';
import { defaultCurveMap, defaultLevelsMap } from './registry';

function makeNode(params: AdjustmentNode['params']): AdjustmentNode {
  return { id: 'n', type: 'curves', params, enabled: true };
}

const identityLine: CurveControlPoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];

describe('bakeCurve', () => {
  it('preserves supplied point identities while sorting a curve', () => {
    expect(normalizedPoints([
      { id: 'high', x: 1, y: 1 },
      { id: 'mid', x: 0.5, y: 0.4 },
      { id: 'low', x: 0, y: 0 },
    ]).map((point) => point.id)).toEqual(['low', 'mid', 'high']);
  });

  it('allocates collision-free stable ids for legacy and duplicate point ids', () => {
    const ids = normalizedPoints([
      { id: 'curve-point-0', x: 0, y: 0 },
      { x: 0.2, y: 0.2 },
      { id: 'curve-point-0', x: 0.4, y: 0.4 },
      { id: 'curve-endpoint-high', x: 0.8, y: 0.8 },
    ]).map((point) => point.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('curve-point-0');
    expect(ids).toContain('curve-point-0-1');
  });

  it('preserves every id at equal x with deterministic strict separation and safe endpoints', () => {
    const normalized = normalizedPoints([
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0.5, y: 0.4 },
      { id: 'neighbour', x: 0.5, y: 0.6 },
      { id: 'high', x: 1, y: 1 },
    ]);
    expect(normalized.map((point) => point.id)).toEqual(['low', 'selected', 'neighbour', 'high']);
    expect(new Set(normalized.map((point) => point.id)).size).toBe(4);
    expect(normalized.every((point, index) => index === 0 || point.x > normalized[index - 1]!.x)).toBe(true);
    expect(normalized[0]!.x).toBe(0);
    expect(normalized[normalized.length - 1]!.x).toBe(1);
  });

  it.each([
    ['low boundary', 0],
    ['high boundary', 1],
  ])('keeps every id strictly ordered when points collide at the %s', (_label, boundary) => {
    const normalized = normalizedPoints([
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: boundary, y: 0.4 },
      { id: 'neighbour', x: boundary, y: 0.6 },
      { id: 'high', x: 1, y: 1 },
    ]);
    expect(normalized.map((point) => point.id)).toEqual(['low', 'selected', 'neighbour', 'high']);
    expect(normalized.every((point, index) => index === 0 || point.x > normalized[index - 1]!.x)).toBe(true);
    expect(normalized[0]!.x).toBe(0);
    expect(normalized[normalized.length - 1]!.x).toBe(1);
  });

  it('maps an identity control line to an identity LUT', () => {
    const lut = bakeCurve(identityLine);

    expect(lut).toHaveLength(256);
    for (let index = 0; index < 256; index += 1) {
      expect(lut[index]).toBeCloseTo(index / 255, 5);
    }
  });

  it('lifts the midtones when a midpoint control point is bumped up', () => {
    const lut = bakeCurve([
      { x: 0, y: 0 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 1 },
    ]);

    // Endpoints are pinned; the interior sample sits above the identity value.
    expect(lut[0]).toBeCloseTo(0, 5);
    expect(lut[255]).toBeCloseTo(1, 5);
    expect(lut[128]!).toBeGreaterThan(128 / 255);
    // Every sample stays clamped to the unit range.
    for (const sample of lut) {
      expect(sample).toBeGreaterThanOrEqual(0);
      expect(sample).toBeLessThanOrEqual(1);
    }
  });

  it.each([
    { name: 'Lighten', middle: [{ x: 0.5, y: 0.65 }], samples: [[24, 35], [198, 222]] },
    { name: 'Darken', middle: [{ x: 0.5, y: 0.35 }], samples: [[24, 13], [195, 169]] },
    { name: 'Contrast', middle: [{ x: 0.25, y: 0.18 }, { x: 0.75, y: 0.82 }], samples: [[10, 5], [245, 250]] },
  ] as const)('matches GIMP’s 8-bit $name end segments within one code value', ({ middle, samples }) => {
    // Reference samples from GIMP's gimp_curve_calculate and gimp_curve_plot.
    const lut = bakeCurve([{ x: 0, y: 0 }, ...middle, { x: 1, y: 1 }]);

    for (const [input, expected] of samples) {
      expect(Math.abs(Math.round(lut[input]! * 255) - expected), `input ${input}`).toBeLessThanOrEqual(1);
    }
  });

  it('clamps and reorders unsorted / out-of-range control points', () => {
    const lut = bakeCurve([
      { x: 1, y: 1 },
      { x: 0, y: 0 },
      { x: 2, y: 5 },
      { x: -1, y: -1 },
    ]);

    expect(lut[0]).toBeCloseTo(0, 5);
    expect(lut[255]).toBeCloseTo(1, 5);
  });

  it('falls back to a flat zero curve when given no finite points', () => {
    // Filtering drops the non-finite point, then the domain endpoints are
    // synthesized at y=0, yielding a flat 0 -> 0 line.
    const lut = bakeCurve([{ x: Number.NaN, y: Number.NaN }]);

    for (let index = 0; index < 256; index += 1) {
      expect(lut[index]).toBeCloseTo(0, 5);
    }
  });
});

describe('buildCurveLut', () => {
  it('produces an identity value/RGB LUT for the default curve map', () => {
    const data = buildCurveLut(defaultCurveMap());

    expect(data).toHaveLength(256 * 2 * 4);
    for (let index = 0; index < 256; index += 1) {
      const row0 = index * 4;
      const expected = index / 255;
      expect(data[row0]).toBeCloseTo(expected, 5); // value
      expect(data[row0 + 1]).toBeCloseTo(expected, 5); // red
      expect(data[row0 + 2]).toBeCloseTo(expected, 5); // green
      expect(data[row0 + 3]).toBeCloseTo(expected, 5); // blue

      const row1 = 256 * 4 + index * 4;
      expect(data[row1]).toBeCloseTo(expected, 5); // alpha
      expect(data[row1 + 1]).toBe(0);
      expect(data[row1 + 2]).toBe(0);
      expect(data[row1 + 3]).toBe(1);
    }
  });
});

describe('cubic', () => {
  it('matches the standard cubic Bezier basis at the endpoints and thirds', () => {
    // y = y0(1-t)^3 + 3 y1 (1-t)^2 t + 3 y2 (1-t) t^2 + y3 t^3 (GIMP_ALGORITHMS.md 2.1)
    expect(cubic(0.1, 0.4, 0.6, 0.9, 0)).toBeCloseTo(0.1, 10);
    expect(cubic(0.1, 0.4, 0.6, 0.9, 1)).toBeCloseTo(0.9, 10);
    // A collinear control set reproduces the straight line at any t.
    expect(cubic(0, 0.25, 0.5, 0.75, 1 / 3)).toBeCloseTo(0.25, 10);
    expect(cubic(0, 0.25, 0.5, 0.75, 2 / 3)).toBeCloseTo(0.5, 10);
  });
});

describe('colorParam', () => {
  it('parses a 6-digit hex string with or without a leading hash', () => {
    expect(colorParam(makeNode({ c: '#ff8000' }), 'c', '#000000')).toEqual([1, 128 / 255, 0]);
    expect(colorParam(makeNode({ c: '00ff00' }), 'c', '#000000')).toEqual([0, 1, 0]);
  });

  it('parses the fallback when the param is missing or not a string', () => {
    expect(colorParam(makeNode({}), 'c', '#0000ff')).toEqual([0, 0, 1]);
    expect(colorParam(makeNode({ c: 42 }), 'c', '#ffffff')).toEqual([1, 1, 1]);
  });

  it('returns black for an invalid hex value', () => {
    expect(colorParam(makeNode({ c: 'nothex' }), 'c', 'alsobad')).toEqual([0, 0, 0]);
    expect(colorParam(makeNode({ c: '#fff' }), 'c', '#fff')).toEqual([0, 0, 0]);
  });
});

describe('numberParam', () => {
  it('returns finite numeric params and falls back otherwise', () => {
    expect(numberParam(makeNode({ v: 3.5 }), 'v', 1)).toBe(3.5);
    expect(numberParam(makeNode({}), 'v', 1)).toBe(1);
    expect(numberParam(makeNode({ v: 'x' }), 'v', 1)).toBe(1);
    expect(numberParam(makeNode({ v: Number.POSITIVE_INFINITY }), 'v', 1)).toBe(1);
  });
});

describe('stringParam', () => {
  it('returns string params and falls back otherwise', () => {
    expect(stringParam(makeNode({ s: 'zoom' }), 's', 'spin')).toBe('zoom');
    expect(stringParam(makeNode({}), 's', 'spin')).toBe('spin');
    expect(stringParam(makeNode({ s: 7 }), 's', 'spin')).toBe('spin');
  });
});

describe('booleanParam', () => {
  it('returns boolean params and falls back otherwise', () => {
    expect(booleanParam(makeNode({ b: false }), 'b', true)).toBe(false);
    expect(booleanParam(makeNode({}), 'b', true)).toBe(true);
    expect(booleanParam(makeNode({ b: 'true' }), 'b', true)).toBe(true);
  });
});

describe('floatArrayParam', () => {
  it('copies a numeric array into a fixed-length Float32Array', () => {
    const result = floatArrayParam(makeNode({ a: [1, 2, 3] }), 'a', 3);
    expect(Array.from(result)).toEqual([1, 2, 3]);
  });

  it('zero-fills missing, non-finite, and non-array params', () => {
    expect(Array.from(floatArrayParam(makeNode({}), 'a', 2))).toEqual([0, 0]);
    expect(Array.from(floatArrayParam(makeNode({ a: [1, Number.NaN, 3] }), 'a', 3))).toEqual([1, 0, 3]);
    // A non-numeric slot is zeroed at runtime (cast past the number[] param type).
    expect(Array.from(floatArrayParam(makeNode({ a: [1, 'x', 3] as unknown as number[] }), 'a', 3))).toEqual([1, 0, 3]);
    // Length truncates a longer source and pads a shorter one.
    expect(Array.from(floatArrayParam(makeNode({ a: [1, 2, 3, 4] }), 'a', 2))).toEqual([1, 2]);
    expect(Array.from(floatArrayParam(makeNode({ a: [5] }), 'a', 3))).toEqual([5, 0, 0]);
  });
});

describe('tuple3Param', () => {
  it('returns the first three numbers, zeroing non-numeric slots', () => {
    expect(tuple3Param(makeNode({ t: [1, 2, 3] }), 't')).toEqual([1, 2, 3]);
    expect(tuple3Param(makeNode({ t: [1, 'x', 3] as unknown as number[] }), 't')).toEqual([1, 0, 3]);
  });

  it('returns the zero tuple when the param is missing or not an array', () => {
    expect(tuple3Param(makeNode({}), 't')).toEqual([0, 0, 0]);
    expect(tuple3Param(makeNode({ t: 5 }), 't')).toEqual([0, 0, 0]);
  });
});

describe('orientationCode', () => {
  it('maps orientation strings to their numeric codes', () => {
    expect(orientationCode('vertical')).toBe(1);
    expect(orientationCode('both')).toBe(2);
    expect(orientationCode('horizontal')).toBe(0);
    expect(orientationCode('anything-else')).toBe(0);
  });
});

describe('desaturateMode', () => {
  it('maps desaturate mode names to their numeric codes', () => {
    expect(desaturateMode('luma')).toBe(1);
    expect(desaturateMode('lightness')).toBe(2);
    expect(desaturateMode('average')).toBe(3);
    expect(desaturateMode('value')).toBe(4);
    expect(desaturateMode(undefined)).toBe(0);
    expect(desaturateMode('other')).toBe(0);
  });
});

describe('levelsParam', () => {
  it('returns a valid levels map unchanged and defaults otherwise', () => {
    const map = defaultLevelsMap();
    expect(levelsParam(map)).toBe(map);
    expect(levelsParam(undefined)).toEqual(defaultLevelsMap());
    expect(levelsParam(5)).toEqual(defaultLevelsMap());
  });
});

describe('gaussianHalf', () => {
  it('returns 0 for negligible sigma', () => {
    expect(gaussianHalf(0)).toBe(0);
    expect(gaussianHalf(1e-7)).toBe(0);
  });

  it('grows the half-width with sigma and caps at 160', () => {
    // half = floor((clen - 1) / 2) where clen = ceil(sigma*6.5) rounded up to odd.
    expect(gaussianHalf(1)).toBe(3);
    expect(gaussianHalf(1.5)).toBe(5);
    expect(gaussianHalf(1000)).toBe(160);
    // Monotonic non-decreasing over a sweep.
    let prev = -1;
    for (let sigma = 0.1; sigma <= 60; sigma += 0.1) {
      const half = gaussianHalf(sigma);
      expect(half).toBeGreaterThanOrEqual(prev);
      prev = half;
    }
  });
});
