import { describe, expect, it } from 'vitest';

import { heldSnapLines, layerSnapLines, nearestSnapShift } from './layerSnapLines';

const canvas = { width: 200, height: 100 };

describe('layer snap lines', () => {
  it('offers the canvas and each layer by edge and centre, leaving out lines off the canvas', () => {
    const lines = layerSnapLines(canvas, [{ x: -20, y: 10, w: 60, h: 20 }]);

    expect(lines.filter(({ axis }) => axis === 'x').map(({ position }) => position)).toEqual([0, 100, 200, 10, 40]);
    expect(lines.filter(({ canvasCenter }) => canvasCenter).map(({ axis, position }) => [axis, position])).toEqual([['x', 100], ['y', 50]]);
  });

  it('pulls by the nearest edge or centre inside the reach only', () => {
    const lines = layerSnapLines(canvas, []);

    expect(nearestSnapShift({ x: 77, y: 0, w: 40, h: 20 }, lines, 'x', 6)).toBe(3);
    expect(nearestSnapShift({ x: 70, y: 0, w: 40, h: 20 }, lines, 'x', 6)).toBeNull();
  });

  it('draws one line per position, joining every layer that shares it', () => {
    const lines = layerSnapLines(canvas, [{ x: 30, y: 10, w: 20, h: 10 }, { x: 30, y: 70, w: 50, h: 10 }]);

    expect(heldSnapLines({ x: 30, y: 40, w: 11, h: 5 }, lines)).toEqual([{ axis: 'x', position: 30, from: 10, to: 80 }]);
  });
});
