import { describe, expect, it } from 'vitest';
import { MARGINS, judge, keepGap, measure, resultKey, unknownInputs, type PhotoSide } from './photoMeasure.mjs';

const W = 80, H = 80, at = (x: number, y: number) => y * W + x;
const inBox = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
/** A dark product on a pale backdrop, with a pale label on it. */
function photo() {
  const src = new Uint8Array(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const tone = inBox(x, y, 20, 20, 60, 60) && !inBox(x, y, 30, 30, 45, 45) ? 60 : 230;
    src.fill(tone, at(x, y) * 4, at(x, y) * 4 + 3);
  }
  return src;
}
/** The product on black, less what `cut` takes from it and with the old backdrop where `old` says so. */
function side(src: Uint8Array, cut: (x: number, y: number) => boolean = () => false, old: (x: number, y: number) => boolean = () => false) {
  const out = new Uint8Array(W * H * 3), mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const keep = inBox(x, y, 20, 20, 60, 60) && !cut(x, y), i = at(x, y);
    mask[i] = keep ? 255 : 0;
    if (keep || old(x, y)) out.fill(src[i * 4]!, i * 3, i * 3 + 3);
  }
  return { out, mask };
}
const compare = (branch: ReturnType<typeof side>) => { const src = photo(); return measure({ src, w: W, h: H, background: [0, 0, 0], base: side(src), branch }); };
const done: PhotoSide = { state: 'done', why: '', centre: 0 };

describe('photo check verdicts', () => {
  it('calls the same result the same', () => {
    expect(judge(done, done, compare(side(photo()))).verdict).toBe('SAME');
  });

  it('finds a lost part of the product, and says where', () => {
    const verdict = judge(done, done, compare(side(photo(), (x, y) => inBox(x, y, 20, 50, 60, 60))));
    expect(verdict.verdict).toBe('WORSE');
    expect(verdict.why).toContain('loses a part of the product');
    expect(verdict.at![1]).toBeGreaterThanOrEqual(50);
  });

  it('asks a person about a backdrop-coloured patch inside the product', () => {
    expect(judge(done, done, compare(side(photo(), (x, y) => inBox(x, y, 30, 30, 45, 45)))).verdict).toBe('LOOK');
  });

  it('ignores an outline that moved by a pixel', () => {
    expect(judge(done, done, compare(side(photo(), x => x === 20))).verdict).toBe('SAME');
  });

  it('finds old backdrop left beside the product, and its removal is better', () => {
    const left = compare(side(photo(), undefined, (x, y) => inBox(x, y, 60, 40, 66, 60)));
    expect(judge(done, done, left)).toMatchObject({ verdict: 'WORSE', why: expect.stringContaining('old background left') as string });
    expect(judge(done, done, { ...left, left: [left.left[1], left.left[0]], streak: [0, 0] }).verdict).toBe('BETTER');
  });

  it('judges a generated scene by what is true, not by the base', () => {
    const src = photo(), cover = new Float32Array(W * H), light = new Float32Array(W * H).fill(1), fg = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inBox(x, y, 20, 20, 60, 60)) cover[at(x, y)] = 1;
    const label = side(src, (x, y) => inBox(x, y, 30, 30, 45, 45));
    expect(judge(done, done, measure({ src, w: W, h: H, truth: { cover, light, fg }, background: [0, 0, 0], base: side(src), branch: label })).verdict).toBe('WORSE');
  });

  it('separates a hold from a refusal that first appears at Keep', () => {
    const held: PhotoSide = { state: 'held', why: 'old-backdrop' };
    expect(judge(done, held, null).verdict).toBe('HELD');
    expect(judge(done, { ...held, refusedAtKeep: 'old-backdrop' }, null).verdict).toBe('WORSE');
    expect(judge({ ...held, refusedAtKeep: 'x' }, { ...held, refusedAtKeep: 'x' }, null).verdict).toBe('SAME');
    expect(judge(held, done, null).verdict).toBe('BETTER');
    expect(judge(done, { state: 'failed', why: 'boom' }, null).verdict).toBe('WORSE');
  });

  it('reports off centre, and Keep that differs from the preview, only where the branch adds it', () => {
    const off = { ...done, centre: MARGINS.centre * 2 }, gap = { ...done, keepGap: MARGINS.keepPct * 3 };
    expect(judge(done, off, null).verdict).toBe('WORSE');
    expect(judge(off, off, null).verdict).toBe('SAME');
    expect(judge({ state: 'held', why: 'x' }, off, null).verdict).toBe('WORSE');
    expect(judge(off, done, null).verdict).toBe('BETTER');
    expect(judge(done, gap, null).verdict).toBe('WORSE');
    expect(judge(gap, gap, null).verdict).toBe('SAME');
    expect(judge(gap, done, null).verdict).toBe('BETTER');
  });

  it('allows a margin plus a tenth of what was there, and calls anything past it worse', () => {
    const m = compare(side(photo()));
    expect(judge(done, done, { ...m, edge: [2, 2.19 + MARGINS.edge] }).verdict).toBe('SAME');
    expect(judge(done, done, { ...m, edge: [2, 2.21 + MARGINS.edge] }).verdict).toBe('WORSE');
  });

  it('measures Keep against the preview in solid parts', () => {
    const a = new Uint8Array(W * H * 3), b = a.slice();
    for (let y = 10; y < 20; y++) b.fill(200, at(10, y) * 3, at(20, y) * 3);
    expect(keepGap(a, a, W, H, 1000)).toBe(0);
    expect(keepGap(a, b, W, H, 1000)).toBeGreaterThan(1);
  });

  it('names every outline result, setting and uniform of a fill it does not know', () => {
    expect(unknownInputs({ outline: ['floorShadow'], settings: ['color', 'floorShadow'], uniforms: ['uMask', 'uFloorShadow'] })).toBeNull();
    expect(unknownInputs({ outline: ['rim'], settings: ['color', 'rimWidth'], uniforms: ['uMask', 'uRim'] })).toContain('outline result "rim", setting "rimWidth", uniform "uRim"');
  });

  it('names a stored result by checker, code, photo and case', () => {
    const key = resultKey('c', 'k', 'p', 'i');
    expect(resultKey('c', 'k', 'p', 'i')).toBe(key);
    expect(new Set([key, resultKey('d', 'k', 'p', 'i'), resultKey('c', 'l', 'p', 'i'), resultKey('c', 'k', 'q', 'i'), resultKey('c', 'k', 'p', 'j'), resultKey('ck', '', 'p', 'i')]).size).toBe(6);
  });
});
