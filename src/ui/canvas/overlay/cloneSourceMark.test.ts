import { describe, expect, it } from 'vitest';

import { DEFAULT_CANVAS_INK } from './canvasInk';
import { drawSourceMark, drawSourceRing, sourceMarkPlacement } from './cloneSourceMark';

const surface = { width: 400, height: 300 };

/** Records each stroke with its color, width and dash. */
function recorder() {
  const strokes: { style: string; width: number; dash: number[]; radius: number | null }[] = [];
  let dash: number[] = [];
  let radius: number | null = null;
  const context = {
    strokeStyle: '', lineWidth: 1, lineDashOffset: 0,
    setLineDash: (next: number[]) => { dash = next; },
    beginPath: () => { radius = null; },
    moveTo: () => {}, lineTo: () => {},
    arc: (_x: number, _y: number, r: number) => { radius = r; },
    stroke() { strokes.push({ style: this.strokeStyle, width: this.lineWidth, dash, radius }); },
  };
  return { context: context as unknown as CanvasRenderingContext2D, strokes };
}

describe('sourceMarkPlacement', () => {
  it('sits on a source in view', () => {
    expect(sourceMarkPlacement({ x: 120, y: 80 }, surface)).toEqual({ at: { x: 120, y: 80 }, towards: null });
  });

  it('waits at the nearest edge and points the way once the source is out of view', () => {
    expect(sourceMarkPlacement({ x: 900, y: 150 }, surface)).toEqual({ at: { x: 368, y: 150 }, towards: 0 });
    const above = sourceMarkPlacement({ x: 200, y: -500 }, surface);
    expect(above.at).toEqual({ x: 200, y: 32 });
    expect(above.towards).toBeCloseTo(-Math.PI / 2);
  });
});

describe('the source mark and ring', () => {
  it('strokes a wider contrasting casing under the ink, in view and at the edge', () => {
    for (const source of [{ x: 120, y: 80 }, { x: 900, y: 150 }]) {
      const { context, strokes } = recorder();
      drawSourceMark(context, source, surface, DEFAULT_CANVAS_INK);
      expect(strokes.map(({ width }) => width)).toEqual([3, 1]);
      expect(strokes[0]!.style).toMatch(/^rgba\(14,14,16/u);
      expect(strokes[1]!.style).toBe(DEFAULT_CANVAS_INK.ink + 'ff');
    }
  });

  it('draws the brush ring at its true radius, and no leader when it is under the pointer', () => {
    const metrics = { outerRadius: 20, innerRadius: null };
    const apart = recorder();
    drawSourceRing(apart.context, { x: 100, y: 100 }, { x: 200, y: 100 }, metrics, DEFAULT_CANVAS_INK);
    expect(apart.strokes.map(({ dash }) => dash.length)).toEqual([2, 2, 0, 0]);
    expect(apart.strokes.at(-1)!.radius).toBe(20);
    const together = recorder();
    drawSourceRing(together.context, { x: 100, y: 100 }, { x: 101, y: 100 }, metrics, DEFAULT_CANVAS_INK);
    expect(together.strokes).toHaveLength(2);
  });
});
