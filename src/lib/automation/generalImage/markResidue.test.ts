import { describe, expect, it } from 'vitest';

import { measureMarkResidue, settleMarkResidue, type MarkResidueCounters } from './markResidue';

const W = 120, H = 80;

function image(fill: (x: number, y: number) => readonly number[]) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...fill(x, y), 255], (y * W + x) * 4);
  return { width: W, height: H, data };
}

const inRect = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
// Black cabinet on the left, white backdrop on the right; a red stroke crosses onto the backdrop.
const ground = (x: number) => x < 60 ? [20, 20, 22] : [246, 246, 244];
const stroke = (x: number, y: number) => inRect(x, y, 20, 30, 90, 40) || inRect(x, y, 30, 20, 38, 60);
const digit = (x: number, y: number) => inRect(x, y, 100, 50, 106, 70);

function scene(leftover: (x: number, y: number) => boolean) {
  const source = image((x, y) => digit(x, y) ? [40, 40, 40] : stroke(x, y) ? [214, 32, 36] : ground(x));
  // The fill cleaned the cabinet part; `leftover` stroke pixels still show ink.
  const result = image((x, y) => digit(x, y) ? [40, 40, 40] : stroke(x, y) && leftover(x, y) ? [214, 32, 36] : ground(x));
  const core = new Uint8Array(W * H), allowed = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (stroke(x, y)) core[y * W + x] = 255;
    if (!digit(x, y)) allowed[y * W + x] = 255;
  }
  return { source, result, core, allowed };
}

const counters = (): MarkResidueCounters => ({ reached: 0, chromatic: 0, fired: 0, filled: 0, persisted: 0 });

describe('mark residue', () => {
  it('measures ink left on the backdrop, fills just those pixels, and leaves the door number byte-identical', () => {
    const s = scene(x => x >= 62);
    const measured = measureMarkResidue(s.source, s.result, s.core, s.allowed)!;
    expect(measured.pixels).toBe(28 * 10);
    const c = counters();
    const settled = settleMarkResidue(s.source, s.result, s.core, s.allowed, c)!;
    expect(c).toEqual({ reached: 1, chromatic: 1, fired: 1, filled: 1, persisted: 0 });
    expect(settled.before).toBe(280);
    expect(settled.after).toBe(0);
    expect(settled.remaining).toBeNull();
    for (let p = 0; p < W * H; p++) {
      const same = [0, 1, 2, 3].every(k => settled.raster.data[p * 4 + k] === s.result.data[p * 4 + k]);
      if (!settled.written[p]) expect(same).toBe(true);
      if (settled.written[p]) expect(s.allowed[p]).toBe(255);
    }
    // The filled fragment matches the white backdrop around it.
    const o = (35 * W + 75) * 4;
    expect(settled.raster.data[o]).toBeGreaterThan(235);
    expect(settled.raster.data[o + 1]).toBeGreaterThan(235);
  });

  it('reports residue the one fill cannot clear so a clean verdict cannot stand', () => {
    const s = scene(x => x >= 62);
    // Only the fragment's interior is writable and its unwritable rim is still ink.
    const allowed = s.allowed.map((_v, p) => inRect(p % W, Math.floor(p / W), 64, 32, 88, 38) ? 255 : 0);
    const c = counters();
    const settled = settleMarkResidue(s.source, s.result, s.core, allowed, c)!;
    expect(c).toEqual({ reached: 1, chromatic: 1, fired: 1, filled: 0, persisted: 1 });
    expect(settled.before).toBe(24 * 6);
    expect(settled.after).toBeGreaterThanOrEqual(24);
    expect(settled.remaining!.some(Boolean)).toBe(true);
    for (let p = 0; p < W * H; p++) if (settled.written[p]) expect(allowed[p]).toBe(255);
  });

  it('stays silent on clean drafts, small anti-aliased leftovers and neutral marks', () => {
    const clean = scene(() => false);
    const c = counters();
    expect(settleMarkResidue(clean.source, clean.result, clean.core, clean.allowed, c)).toBeNull();
    const speck = scene((x, y) => x >= 86 && y >= 34 && y < 38);
    expect(settleMarkResidue(speck.source, speck.result, speck.core, speck.allowed, c)).toBeNull();
    expect(c).toEqual({ reached: 2, chromatic: 2, fired: 0, filled: 0, persisted: 0 });
    const neutral = { ...clean, source: image((x, y) => stroke(x, y) ? [30, 30, 30] : ground(x)) };
    expect(settleMarkResidue(neutral.source, neutral.result, neutral.core, neutral.allowed, c)).toBeNull();
    expect(c.chromatic).toBe(2);
  });
});
