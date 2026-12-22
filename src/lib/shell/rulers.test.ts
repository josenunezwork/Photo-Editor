import { describe, expect, it } from 'vitest';

import { buildRulerTicks, formatRulerValue, niceRulerStep } from './rulers';

describe('niceRulerStep', () => {
  it('chooses 1/2/5 style major intervals', () => {
    expect(niceRulerStep(0.7)).toBe(1);
    expect(niceRulerStep(1.1)).toBe(2);
    expect(niceRulerStep(2.1)).toBe(5);
    expect(niceRulerStep(60)).toBe(100);
  });
});

describe('formatRulerValue', () => {
  it('keeps integer pixel labels compact and rounds tiny decimal noise', () => {
    expect(formatRulerValue(256)).toBe('256');
    expect(formatRulerValue(10.00000001)).toBe('10');
    expect(formatRulerValue(0.25)).toBe('0.25');
  });
});

describe('buildRulerTicks', () => {
  it('builds visible major and minor ticks from pan and zoom', () => {
    const ticks = buildRulerTicks({
      documentLength: 1000,
      viewportLength: 300,
      viewportStart: -50,
      zoom: 1,
      minMajorSpacing: 100,
      subdivisions: 4,
    });

    expect(ticks.map((tick) => tick.value)).toEqual([50, 75, 100, 125, 150, 175, 200, 225, 250, 275, 300, 325, 350]);
    expect(ticks.filter((tick) => tick.major).map((tick) => tick.label)).toEqual(['100', '200', '300']);
    expect(ticks[0]).toMatchObject({ position: 0, major: false });
  });

  it.each([
    [1, [0, 20, 40, 60, 80, 100]],
    [4, [0, 5, 10, 15, 20]],
    [2, [0, 10, 20, 30, 40, 50]],
    [16, [0, 1, 2, 3, 4, 5]],
    [64, [0, 1, 2]],
  ] as const)('puts the small ticks on round, whole pixels at %i×', (zoom, first) => {
    const values = buildRulerTicks({ documentLength: 4000, viewportLength: 900, viewportStart: 0, zoom }).map((tick) => tick.value);
    expect(values.slice(0, first.length)).toEqual(first);
    expect(values.every(Number.isInteger)).toBe(true);
  });

  it('clamps ticks to the document bounds', () => {
    const ticks = buildRulerTicks({
      documentLength: 128,
      viewportLength: 400,
      viewportStart: 40,
      zoom: 2,
      minMajorSpacing: 80,
      subdivisions: 4,
    });

    expect(ticks[0]?.value).toBe(0);
    expect(ticks[ticks.length - 1]?.value).toBe(125);
    expect(ticks.every((tick) => tick.value >= 0 && tick.value <= 128)).toBe(true);
  });

  it('returns no ticks for invalid or offscreen rulers', () => {
    expect(buildRulerTicks({ documentLength: 0, viewportLength: 400, viewportStart: 0, zoom: 1 })).toEqual([]);
    expect(buildRulerTicks({ documentLength: 100, viewportLength: 300, viewportStart: -400, zoom: 1 })).toEqual([]);
  });
});
