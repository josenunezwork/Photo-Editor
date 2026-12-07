import { describe, expect, it } from 'vitest';

import { allStrokeDabs, beginBrushStroke, extendBrushStroke, strokeCoverageAt, type BrushOptions } from './brush';

function options(overrides: Partial<BrushOptions> = {}): BrushOptions {
  return { size: 40, hardness: 100, opacity: 100, flow: 100, spacing: 25, kind: 'brush', ...overrides };
}

/** Columns on the stroke's centre row, between the endpoints, that no dab covered. */
function gapsAlongRow(pressureStart: number, pressureEnd: number, brush: BrushOptions): number[] {
  const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: pressureStart }, brush, null);
  extendBrushStroke(stroke, { x: 60, y: 20, pressure: (pressureStart + pressureEnd) / 2 }, brush, null);
  extendBrushStroke(stroke, { x: 110, y: 20, pressure: pressureEnd }, brush, null);
  const gaps: number[] = [];
  for (let x = 10; x < 108; x += 1) {
    if (strokeCoverageAt(stroke, x, 20) <= 0) gaps.push(x);
  }
  return gaps;
}

describe('dab spacing under pen pressure', () => {
  it('draws a continuous thin line at light pressure when pressure scales the size', () => {
    // Size 40 at pressure 0.1 is a 4 px dab. A 10 px pitch (25% of the nominal size) left dots.
    expect(gapsAlongRow(0.1, 0.1, options({ pressureMode: 'size' }))).toEqual([]);
    expect(gapsAlongRow(0.1, 0.1, options({ pressureMode: 'size-and-flow' }))).toEqual([]);
    expect(gapsAlongRow(0.1, 0.1, options({ kind: 'pencil' }))).toEqual([]);
  });

  it('stays continuous while pressure falls or rises along the stroke', () => {
    expect(gapsAlongRow(1, 0.05, options({ pressureMode: 'size' }))).toEqual([]);
    expect(gapsAlongRow(0.05, 1, options({ pressureMode: 'size' }))).toEqual([]);
  });

  it('keeps the nominal pitch when pressure does not change the size', () => {
    for (const pressureMode of ['flow', 'off'] as const) {
      const brush = options({ pressureMode, deferCpuRaster: true });
      const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: 0.1 }, brush, null);
      extendBrushStroke(stroke, { x: 110, y: 20, pressure: 0.1 }, brush, null);
      // 100 px at a 10 px pitch: the opening dab plus ten.
      expect(allStrokeDabs([stroke])).toHaveLength(11);
    }
  });

  it('keeps full-pressure dabs exactly where they were', () => {
    const brush = options({ pressureMode: 'size', deferCpuRaster: true });
    const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: 1 }, brush, null);
    extendBrushStroke(stroke, { x: 47, y: 20, pressure: 1 }, brush, null);
    extendBrushStroke(stroke, { x: 110, y: 20, pressure: 1 }, brush, null);
    expect(allStrokeDabs([stroke]).map((dab) => dab.x)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
    expect(stroke.distanceSinceLastDab).toBe(0);
  });

  it('never stamps behind the segment when the brush shrinks mid-stroke', () => {
    const large = options({ size: 40, spacing: 100, deferCpuRaster: true });
    const stroke = beginBrushStroke(128, 40, { x: 0, y: 0 }, { x: 10, y: 20, pressure: 1 }, large, null);
    extendBrushStroke(stroke, { x: 45, y: 20, pressure: 1 }, large, null);
    extendBrushStroke(stroke, { x: 60, y: 20, pressure: 1 }, { ...large, size: 10 }, null);
    const xs = allStrokeDabs([stroke]).map((dab) => dab.x);
    expect(xs.slice(1).every((x) => x >= 45)).toBe(true);
    expect(xs).toEqual([10, 45, 55]);
  });
});
