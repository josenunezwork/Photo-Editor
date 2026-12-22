import { expect, it, vi } from 'vitest';

import { drawPixelGridLines } from './pixelGridPainter';

function record() {
  const strokes: { ink: string; width: number; xs: number[] }[] = [];
  let xs: number[] = [];
  const context = {
    lineWidth: 0,
    strokeStyle: '',
    setLineDash: vi.fn(),
    beginPath: () => { xs = []; },
    moveTo: (x: number) => { xs.push(x); },
    lineTo: vi.fn(),
    stroke() { strokes.push({ ink: this.strokeStyle, width: this.lineWidth, xs }); },
  };
  return { context: context as unknown as CanvasRenderingContext2D, strokes };
}
const PHOTO = { width: 4, height: 1 };
const CANVAS = { width: 200, height: 100, dpr: 2 };

it('draws a light and a dark hairline side by side, so the grid shows on white and on black', () => {
  const { context, strokes } = record();
  drawPixelGridLines(context, PHOTO, { zoom: 10, panX: 20.2, panY: 10 }, CANVAS);
  expect(strokes.map(({ ink }) => ink)).toEqual(['rgba(255,255,255,0.18)', 'rgba(0,0,0,0.18)']);
  expect(strokes.map(({ width }) => width)).toEqual([0.5, 0.5]);
  // Edges at 20, 30, 40, 50 and 60: each line covers exactly one retina pixel on its side of the edge.
  expect(strokes[0]!.xs.slice(0, 5)).toEqual([19.75, 29.75, 39.75, 49.75, 59.75]);
  expect(strokes[1]!.xs.slice(0, 5)).toEqual([20.25, 30.25, 40.25, 50.25, 60.25]);
});

it('draws nothing below 800% or off screen', () => {
  const { context, strokes } = record();
  drawPixelGridLines(context, PHOTO, { zoom: 7.9, panX: 0, panY: 0 }, CANVAS);
  drawPixelGridLines(context, PHOTO, { zoom: 10, panX: 300, panY: 0 }, CANVAS);
  expect(strokes).toEqual([]);
});
