import { describe, expect, it } from 'vitest';

import { createSelectionFromNormalizedMask } from '@/model/Selection';

import { beginBrushStroke, extendBrushStroke, type BrushOptions } from './brush';
import { CutoutMend, cutoutDoubt } from './cutoutMend';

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
    expect([at(mend, 20), at(mend, 36), at(mend, 52), at(mend, 80)]).toEqual([0, 0, 0, 1]);
  });
});

it('counts the separate things in a cut-out: two legs that meet further down are one, and so is a slanting line', () => {
  const rows = ['............', '.#..#..#....', '.#..#...#...', '.####....#..', '............'];
  const mask = Float32Array.from(rows.join(''), (mark) => Number(mark === '#'));
  expect(cutoutDoubt(createSelectionFromNormalizedMask(12, 5, mask), false)).toEqual({ kind: 'parts', count: 2 });
});

const area = (x0: number, x1: number, y0: number, y1: number) => Uint8Array.from({ length: SIDE * SIDE }, (_, i) => (i % SIDE >= x0 && i % SIDE < x1 && i >= y0 * SIDE && i < y1 * SIDE ? 255 : 0));

describe('a click on a thing that was found well', () => {
  const jar = area(20, 60, 20, 80), lid = area(70, 80, 20, 80);
  const mendJar = () => new CutoutMend(SIDE, SIDE, createSelectionFromNormalizedMask(SIDE, SIDE, Float32Array.from(jar, (value, i) => Number(value + lid[i]! > 0))));

  it('leaves it its inside and its edge where the look at the click missed them', () => {
    const wax = area(28, 52, 26, 40), seen = area(22, 60, 20, 80).map((value, i) => (wax[i] ? 0 : value)), mend = mendJar();
    mend.clickThing(40, 60, { thing: seen, larger: null });
    expect([at(mend, 40, 30), at(mend, 21), at(mend, 75), mend.nextClick]).toEqual([1, 1, 0, 'drop']);
  });

  it('opens a filled handle without re-filling it on the next click, and drops an already-open object with a 1-px hole edge mismatch', () => {
    const hole = area(32, 48, 34, 52), seen = jar.map((value, i) => (hole[i] ? 0 : value)), mend = mendJar();
    const holes = { width: SIDE, height: SIDE, data: hole.map((v) => Number(v > 0)) };
    mend.clickThing(25, 60, { thing: seen, larger: null, holes });
    expect([at(mend, 40, 42), at(mend, 25, 60), at(mend, 75), mend.nextClick]).toEqual([0, 1, 0, 'drop']);
    expect(mend.clickAgain(25, 60)).toBe(true);
    expect([at(mend, 40, 42), at(mend, 25, 60), mend.nextClick]).toEqual([0, 0, null]);

    // Coarse 48x48 hole grid on a 96x96 mask where the already-open mask overlaps 1 px into the hole rim.
    const coarse = new Uint8Array(48 * 48);
    for (let y = 17; y < 26; y += 1) for (let x = 16; x < 24; x += 1) coarse[y * 48 + x] = 1;
    const openFound = Float32Array.from(seen, (v, i) => Number(v > 0 || (i % SIDE === 32 && Math.floor(i / SIDE) >= 34 && Math.floor(i / SIDE) < 52)));
    const mendOpen = new CutoutMend(SIDE, SIDE, createSelectionFromNormalizedMask(SIDE, SIDE, openFound));
    mendOpen.clickThing(25, 60, { thing: seen, larger: null, holes: { width: 48, height: 48, data: coarse } });
    expect([at(mendOpen, 25, 60), at(mendOpen, 40, 42), mendOpen.nextClick]).toEqual([0, 0, null]);
  });

  it('adds nothing of a neighbor to it before the next click', () => {
    const bits = area(60, 70, 40, 80), mend = mendJar();
    mend.clickThing(40, 60, { thing: jar.map((value, i) => Math.max(value, bits[i]!)), larger: null });
    expect([at(mend, 40), at(mend, 65), mend.nextClick]).toEqual([1, 0, 'more']);
    mend.clickAgain(40, 60);
    expect([at(mend, 40), at(mend, 65), mend.nextClick]).toEqual([1, 1, 'drop']);
  });
});

describe('clicks on a thing found together with what it stands on', () => {
  it('take the thing alone, then with the rest, then neither, and a neighbor beside it', () => {
    const mug = area(20, 40, 20, 60), spoon = area(60, 70, 20, 60), board = area(10, 80, 60, 80);
    const found = Float32Array.from(mug, (value, i) => Number(value + spoon[i]! + board[i]! > 0));
    const mend = new CutoutMend(SIDE, SIDE, createSelectionFromNormalizedMask(SIDE, SIDE, found));
    // The board joins the two.
    const kept = () => [at(mend, 30, 40), at(mend, 65, 40), at(mend, 50, 70)];

    expect(mend.clickAgain(30, 40)).toBe(false);
    mend.clickThing(30, 40, { thing: mug, larger: null });
    expect([kept(), mend.nextClick]).toEqual([[1, 0, 0], 'more']);
    expect(mend.clickAgain(30, 40)).toBe(true);
    expect([kept(), mend.nextClick]).toEqual([[1, 1, 1], 'drop']);
    mend.clickAgain(30, 40);
    expect([kept(), mend.nextClick]).toEqual([[0, 0, 0], null]);

    mend.undo();
    mend.undo();
    mend.clickThing(65, 40, { thing: spoon, larger: null });
    expect(kept()).toEqual([1, 1, 0]);

    // When the clicked thing also opens a hole inside a larger found area, click 3 still drops everything cleanly.
    const hole = area(25, 35, 30, 50), mugOpen = mug.map((v, i) => (hole[i] ? 0 : v));
    const coarseHole = new Uint8Array(48 * 48);
    for (let y = 15; y < 25; y += 1) for (let x = 12; x < 18; x += 1) coarseHole[y * 48 + x] = 1;
    const mendHole = new CutoutMend(SIDE, SIDE, createSelectionFromNormalizedMask(SIDE, SIDE, found));
    mendHole.clickThing(22, 40, { thing: mugOpen, larger: null, holes: { width: 48, height: 48, data: coarseHole } });
    expect([at(mendHole, 22, 40), at(mendHole, 30, 40), at(mendHole, 50, 70), mendHole.nextClick]).toEqual([1, 0, 0, 'more']);
    expect(mendHole.clickAgain(22, 40)).toBe(true);
    expect([at(mendHole, 22, 40), at(mendHole, 50, 70), mendHole.nextClick]).toEqual([1, 1, 'drop']);
    expect(mendHole.clickAgain(22, 40)).toBe(true);
    expect([mendHole.keepsSomething, mendHole.nextClick]).toEqual([false, null]);
  });
});
