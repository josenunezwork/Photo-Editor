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

it('draws nothing below 800% or off screen', () => {
  const { context, strokes } = record();
  drawPixelGridLines(context, PHOTO, { zoom: 7.9, panX: 0, panY: 0 }, CANVAS);
  drawPixelGridLines(context, PHOTO, { zoom: 10, panX: 300, panY: 0 }, CANVAS);
  expect(strokes).toEqual([]);
});
