import { describe, expect, it } from 'vitest';

import { beginBrushStroke, strokeCoverageAt } from '@/tools/paint/brush';

import { brushFalloff, drawBrushRing, drawBrushTrail } from './brushRingShapes';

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

  it('follows the turned oval of a non-square tip', () => {
    const { context, strokes } = recorder();
    const ovals: number[][] = [];
    Object.assign(context, { ellipse: (...oval: number[]) => { ovals.push(oval); } });
    drawBrushRing(context, { x: 50, y: 60 }, { outerRadius: 20, innerRadius: null, ellipse: { radiusX: 20, radiusY: 5, angle: 1 } }, light);
    expect(ovals).toEqual([[50, 60, 21, 6, 1, 0, Math.PI * 2], [50, 60, 20, 5, 1, 0, Math.PI * 2]]);
    expect(strokes).toHaveLength(2);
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
