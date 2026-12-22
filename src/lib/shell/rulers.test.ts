import { describe, expect, it } from 'vitest';

import { buildRulerTicks, formatRulerValue, niceRulerStep, snapToRulerTick } from './rulers';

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

describe('snapToRulerTick', () => {
  it('lands on a tick the ruler draws at that zoom, in whole pixels', () => {
    expect(snapToRulerTick(412.3, 6000, 1)).toBe(400);
    expect(snapToRulerTick(1240, 6000, 0.1)).toBe(1250);
    expect(snapToRulerTick(41.4, 6000, 64)).toBe(41);
    const ticks = buildRulerTicks({ documentLength: 6000, viewportLength: 800, viewportStart: 0, zoom: 0.1 });
    expect(ticks.map(({ value }) => value)).toContain(1250);
  });

  it('never rounds a guide off the photo, or one past the edge back onto it', () => {
    expect(snapToRulerTick(388, 390, 1)).toBe(390);
    expect(snapToRulerTick(-3, 390, 1)).toBe(-3);
    expect(snapToRulerTick(391, 390, 1)).toBe(391);
  });
});
