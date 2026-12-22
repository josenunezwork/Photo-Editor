import { describe, expect, it } from 'vitest';

import { guideSnapLines, heldSnapGaps, heldSnapLines, layerSnapLines, nearestPull, nearestSnapShift } from './layerSnapLines';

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

  it('holds a ruler guide along the side that landed on it', () => {
    const lines = guideSnapLines([{ id: 'g', orientation: 'vertical', position: 64 }]);

    expect(nearestSnapShift({ x: 60, y: 10, w: 40, h: 20 }, lines, 'x', 6)).toBe(4);
    expect(heldSnapLines({ x: 64, y: 10, w: 40, h: 20 }, lines)).toEqual([{ axis: 'x', position: 64, from: 10, to: 30 }]);
  });
});

describe('equal spaces', () => {
  const at = (x: number, w = 20, y = 10) => ({ x, y, w, h: 20 });
  const pull = (x: number, others: ReturnType<typeof at>[]) => nearestPull(at(x), [], others, 'x', 6);

  it('settles halfway between two neighbours', () => {
    const others = [at(0), at(100)];
    expect(pull(47, others)).toBe(3);
    expect(heldSnapGaps(at(50), others)).toEqual([{ axis: 'x', from: 20, to: 50, at: 15 }, { axis: 'x', from: 70, to: 100, at: 15 }]);
  });

  it('repeats the space between the two layers before it, or after it', () => {
    expect(pull(72, [at(0), at(35)])).toBe(-2);
    expect(pull(2, [at(35), at(70)])).toBe(-2);
  });

  it('ignores a layer that is not beside it, and spaces out of reach', () => {
    expect(pull(47, [at(0), at(100, 20, 200)])).toBeNull();
    expect(pull(35, [at(0), at(100)])).toBeNull();
  });
});
