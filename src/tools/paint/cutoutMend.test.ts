import { describe, expect, it } from 'vitest';

import { createSelectionFromNormalizedMask } from '@/model/Selection';

import { beginBrushStroke, extendBrushStroke, type BrushOptions } from './brush';
import { CutoutMend } from './cutoutMend';

const SIDE = 96;
const OPTIONS: BrushOptions = { size: 40, hardness: 80, opacity: 100, flow: 100, spacing: 12, kind: 'brush' };

/** Everything kept; one loose Take Away stroke down the left, 12 px from where the photo changes color at x = 48. */
function mendWith(colorAt: (x: number, y: number) => readonly [number, number, number]) {
  const data = new Uint8Array(SIDE * SIDE * 4);
  for (let at = 0; at < SIDE * SIDE; at += 1) data.set([...colorAt(at % SIDE, Math.floor(at / SIDE)), 255], at * 4);
  const mend = new CutoutMend(SIDE, SIDE, createSelectionFromNormalizedMask(SIDE, SIDE, new Float32Array(SIDE * SIDE).fill(1)));
  const path = [{ x: 36, y: 10 }];
  const guide = { photo: { width: SIDE, height: SIDE, data }, path, radius: OPTIONS.size / 2 };
  const stroke = beginBrushStroke(SIDE, SIDE, { x: 0, y: 0 }, { ...path[0]!, pressure: 1 }, OPTIONS, null, 0);
  mend.paint(stroke, false, guide);
  for (let y = 16; y <= 86; y += 7) {
    extendBrushStroke(stroke, { x: 36, y, pressure: 1 }, OPTIONS, null);
    path.push({ x: 36, y });
    mend.paint(stroke, false, guide);
  }
  mend.commit();
  return mend;
}

const at = (mend: CutoutMend, x: number, y = 48) => mend.data[y * SIDE + x]!;

describe('a mending stroke that follows edges', () => {
  it('takes the thing it lies on up to its edge, as one step that Undo takes back whole', () => {
    const mend = mendWith((x) => (x < 48 ? [120, 125, 130] : [30, 60, 140]));
    expect([at(mend, 30), at(mend, 45), at(mend, 50), at(mend, 54)]).toEqual([0, 0, 1, 1]);
    mend.undo();
    expect(mend.canUndo).toBe(false);
    expect(mend.data.every((value) => value === 1)).toBe(true);
  });

  it('leaves whole what the hand only crosses on its way over the thing it began on', () => {
    // A blue beam reaches in from the right, halfway down.
    const mend = mendWith((x, y) => (x >= 24 && y >= 40 && y < 62 ? [30, 60, 140] : [120, 125, 130]));
    expect([at(mend, 36, 24), at(mend, 36, 51), at(mend, 48, 51), at(mend, 36, 78)]).toEqual([0, 1, 1, 0]);
  });

  it('ends, and takes the whole ring, where the photo has no edge', () => {
    // A slow ramp gives every way nearly the same cost, which once kept the search going for ever.
    const mend = mendWith((x) => [100 + x / 4, 100 + x / 5, 100 + x / 6]);
    expect([at(mend, 26), at(mend, 36), at(mend, 46), at(mend, 80)]).toEqual([0, 0, 0, 1]);
  });
});
