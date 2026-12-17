import { afterAll, describe, expect, it } from 'vitest';

import {
  measureInkChroma, measureMarkResidue, measureUnmaskedMarkResidue, settleMarkResidue,
  type MarkResidueCounters, type ResidueBox,
} from './markResidue';

const W = 120, H = 80;
const RED = [214, 32, 36], WHITE = [246, 246, 244], GREY = [150, 150, 150];

function image(fill: (x: number, y: number) => readonly number[]) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...fill(x, y), 255], (y * W + x) * 4);
  return { width: W, height: H, data };
}
const inRect = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const maskOf = (inside: (x: number, y: number) => boolean) => {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) m[y * W + x] = 255;
  return m;
};

// Red lettering x 20..59, y 30..39 on a white backdrop; the matte is that lettering (the core).
const word = (x: number, y: number) => inRect(x, y, 20, 60, 30, 40) || inRect(x, y, 20, 30, 60, 40);
const source = image((x, y) => word(x, y) ? RED : WHITE);
const core = maskOf(word);
// Leftover in the draft: a stroke 2 px right of the matte (x 61), one 8 px right (x 67), ink still
// inside the matte (x 30..34), a grey ghost (x 70..75), and ink outside the box (x 100).
const draft = image((x, y) => {
  if (!inRect(x, y, 0, 30, W, 40)) return WHITE;
  if (x === 61 || x === 67 || (x >= 30 && x < 35) || x === 100) return RED;
  if (x >= 70 && x < 76) return GREY;
  return WHITE;
});
const BOX: ResidueBox = { x: 10, y: 20, width: 80, height: 30 };

let calls = 0;
const unmasked: typeof measureUnmaskedMarkResidue = (...args) => { calls++; return measureUnmaskedMarkResidue(...args); };
const CALLS = 6; // every cell calls it at least once
afterAll(() => expect(calls).toBe(CALLS));

const fnv = (bytes: Uint8Array) => {
  let h = 0x811c9dc5;
  for (const v of bytes) h = Math.imul(h ^ v, 0x01000193) >>> 0;
  return h;
};

describe('unmasked mark residue', () => {
  it('counts ink 2 px outside the matte as near and 8 px outside as far', () => {
    const measured = unmasked(source, draft, core, BOX)!;
    expect(measured.near).toBe(10);
    expect(measured.far).toBe(10);
    expect(measured.pixels).toBe(20);
    expect(measured.mask[35 * W + 61]).toBe(1);
    expect(measured.mask[35 * W + 67]).toBe(2);
  });

  it('does not count ink inside the matte, a grey ghost, or ink outside the box', () => {
    const measured = unmasked(source, draft, core, BOX)!;
    for (let y = 30; y < 40; y++) {
      for (let x = 30; x < 35; x++) expect(measured.mask[y * W + x]).toBe(0);
      for (let x = 70; x < 76; x++) expect(measured.mask[y * W + x]).toBe(0);
      expect(measured.mask[y * W + 100]).toBe(0);
    }
    expect([...measured.mask].filter(Boolean)).toHaveLength(20);
  });

  it('measures the near band from matte outside the box', () => {
    // The box starts right of the matte; the stroke at x 61 is still 2 px from it.
    const measured = unmasked(source, draft, core, { x: 61, y: 0, width: 20, height: H })!;
    expect([measured.near, measured.far]).toEqual([10, 10]);
  });

  it('returns null for an empty core or a core without ink chroma', () => {
    expect(unmasked(source, draft, new Uint8Array(W * H), BOX)).toBeNull();
    const grey = image((x, y) => word(x, y) ? GREY : WHITE);
    expect(unmasked(grey, draft, core, BOX)).toBeNull();
  });

  it('leaves the existing exports byte-identical', () => {
    // Values recorded on main at 1f7e8fd9e5 before the new export existed.
    expect(measureInkChroma(source, core)).toEqual(INK_ON_MAIN);
    const allowed = maskOf(() => true);
    const residue = measureMarkResidue(source, draft, core, allowed)!;
    expect([residue.pixels, fnv(residue.mask), fnv(residue.ink)]).toEqual(RESIDUE_ON_MAIN);
    const counters: MarkResidueCounters = { reached: 0, chromatic: 0, fired: 0, filled: 0, persisted: 0 };
    const settled = settleMarkResidue(source, draft, core, allowed, counters)!;
    expect([settled.before, settled.after, fnv(settled.raster.data), fnv(settled.written)]).toEqual(SETTLED_ON_MAIN);
    expect(counters).toEqual({ reached: 1, chromatic: 1, fired: 1, filled: 1, persisted: 0 });
    // The new measure ran in this cell too and did not move them.
    unmasked(source, draft, core, BOX);
    expect(measureMarkResidue(source, draft, core, allowed)!.pixels).toBe(RESIDUE_ON_MAIN[0]);
  });
});

const INK_ON_MAIN: [number, number] = [143.018, -34.982];
const RESIDUE_ON_MAIN = [50, 205318053, 205318053];
const SETTLED_ON_MAIN = [50, 0, 654171213, 937278725];
