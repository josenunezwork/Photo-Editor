import { beforeEach, expect, it } from 'vitest';

import type { SnapLine } from '@/lib/layer/layerSnapLines';

import { DEFAULT_CANVAS_INK } from './canvasInk';
import { drawSnapLines } from './moveMarkPainters';
import { beginOverlayFrame, overlayMotionStep } from './overlayMotion';

const LEFT: SnapLine = { axis: 'x', position: 100, from: 0, to: 50 };
const TOP: SnapLine = { axis: 'y', position: 100, from: 0, to: 50 };

/** Paints one frame and returns the widest stroke in it: 3 is a line in its casing, more is a lit one. */
function paint(now: number, lines: readonly SnapLine[], still = false): number {
  const widths: number[] = [];
  const context = {
    lineWidth: 1,
    arc: () => undefined, beginPath: () => undefined, fill: () => undefined, lineTo: () => undefined,
    moveTo: () => undefined, setLineDash: () => undefined,
    stroke() { widths.push(this.lineWidth); },
  };
  beginOverlayFrame(now, still);
  drawSnapLines(context as unknown as CanvasRenderingContext2D, (point) => point, lines, DEFAULT_CANVAS_INK);
  return Math.max(0, ...widths);
}

beforeEach(() => {
  paint(0, [], true);
  paint(0, []);
});

it('lights a line as it catches, lets the light go out while it is held, and lights it again after it was left', () => {
  expect(paint(1000, [LEFT])).toBeGreaterThan(3);
  expect(paint(1016, [LEFT])).toBeGreaterThan(3);
  expect(paint(1400, [LEFT])).toBe(3);
  expect(overlayMotionStep()).toBe(0);

  // The box slides along its line: a longer line is the same line.
  expect(paint(1416, [{ ...LEFT, to: 90 }])).toBe(3);
  expect(paint(1432, [LEFT, TOP])).toBeGreaterThan(3);

  paint(2000, []);
  expect(paint(2016, [LEFT])).toBeGreaterThan(3);
});

it('draws the line without a light when motion is reduced', () => {
  expect(paint(1000, [LEFT], true)).toBe(3);
});

it('dashes snap lines so they read apart from a solid layer edge', () => {
  const dashes: number[][] = [];
  const context = {
    lineWidth: 1,
    arc: () => undefined, beginPath: () => undefined, fill: () => undefined, lineTo: () => undefined,
    moveTo: () => undefined,
    setLineDash(pattern: number[]) { dashes.push([...pattern]); },
    stroke: () => undefined,
  };
  beginOverlayFrame(1000, true);
  drawSnapLines(context as unknown as CanvasRenderingContext2D, (point) => point, [LEFT], DEFAULT_CANVAS_INK);
  expect(dashes.some((pattern) => pattern.length >= 2 && pattern[0]! > 0)).toBe(true);
});
