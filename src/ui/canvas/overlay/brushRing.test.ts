import { describe, expect, it } from 'vitest';

import { beginBrushStroke, strokeCoverageAt } from '@/tools/paint/brush';

import { brushFalloff, drawBrushRing, drawBrushTrail } from './brushRing';

/** Records each circle or line with the state it was stroked in. */
function recorder() {
  const strokes: { radius: number | null; stroke: string; dash: number[]; offset: number }[] = [];
  const state = { radius: null as number | null, dash: [] as number[] };
  const context = {
    strokeStyle: '', lineWidth: 1, lineDashOffset: 0,
    setLineDash: (dash: number[]) => { state.dash = dash; },
    beginPath: () => { state.radius = null; },
    arc: (_x: number, _y: number, radius: number) => { state.radius = radius; },
    moveTo: () => {}, lineTo: () => {},
    stroke() { strokes.push({ radius: state.radius, stroke: this.strokeStyle, dash: state.dash, offset: this.lineDashOffset }); },
  };
  return { context: context as unknown as CanvasRenderingContext2D, strokes };
}

const light = (alpha: number) => `light ${alpha.toString()}`;

describe('drawBrushRing', () => {
  it('pairs every light line with a dark one, at the true radius', () => {
    const { context, strokes } = recorder();
    drawBrushRing(context, { x: 50, y: 50 }, { outerRadius: 20, innerRadius: 16 }, light);
    expect(strokes).toEqual([
      { radius: 21, stroke: 'rgba(0,0,0,0.7)', dash: [], offset: 0 },
      { radius: 20, stroke: 'light 0.95', dash: [], offset: 0 },
      { radius: 16, stroke: 'rgba(0,0,0,0.5)', dash: [3, 3], offset: 3 },
      { radius: 16, stroke: 'light 0.7', dash: [3, 3], offset: 0 },
    ]);
  });

  it('follows the turned oval of a non-square tip', () => {
    const { context, strokes } = recorder();
    const ovals: number[][] = [];
    Object.assign(context, { ellipse: (...oval: number[]) => { ovals.push(oval); } });
    drawBrushRing(context, { x: 50, y: 60 }, { outerRadius: 20, innerRadius: null, ellipse: { radiusX: 20, radiusY: 5, angle: 1 } }, light);
    expect(ovals).toEqual([[50, 60, 21, 6, 1, 0, Math.PI * 2], [50, 60, 20, 5, 1, 0, Math.PI * 2]]);
    expect(strokes).toHaveLength(2);
  });

  it('leaves a brush smaller than the ring itself to the crosshair', () => {
    const { context, strokes } = recorder();
    drawBrushRing(context, { x: 50, y: 50 }, { outerRadius: 1.5, innerRadius: 1 }, light);
    expect(strokes).toEqual([]);
  });
});

it('draws the trail only once the stroke lags visibly', () => {
  const { context, strokes } = recorder();
  drawBrushTrail(context, { x: 10, y: 10 }, { x: 11, y: 10 }, light);
  expect(strokes).toHaveLength(0);
  drawBrushTrail(context, { x: 10, y: 10 }, { x: 40, y: 10 }, light);
  expect(strokes).toHaveLength(2);
});

describe('brushFalloff', () => {
  it.each([0, 50, 80])('previews the softness a dab at hardness %i really stamps', (hardness) => {
    const size = 200;
    const stroke = beginBrushStroke(256, 256, { x: 0, y: 0 }, { x: 128, y: 128, pressure: 1 }, {
      size, hardness, opacity: 100, flow: 100, spacing: 10, kind: 'brush',
    }, null, 0);
    for (const offset of [10, 40, 70, 90]) {
      const distance = Math.hypot(offset + 0.5, 0.5) / (size / 2);
      expect(brushFalloff(distance, hardness)).toBeCloseTo(strokeCoverageAt(stroke, 128 + offset, 128), 2);
    }
  });

  it('ramps linearly for healing', () => {
    expect(brushFalloff(0.8, 80, true)).toBe(1);
    expect(brushFalloff(0.9, 80, true)).toBeCloseTo(0.5);
    expect(brushFalloff(1, 80, true)).toBe(0);
  });
});
