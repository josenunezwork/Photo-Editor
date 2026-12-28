import { describe, expect, it } from 'vitest';
import { FILL_HOLE } from './textureFill';
import { isRectangle, takeShadow, widerCoverage } from './widerHole';

const W = 320, H = 260, foot = { x: 172, y: 166 };
/** A wall that gets darker to the right, with grain, and on it what `share` leaves of the light, and a green thing before it. */
function photo(share: (x: number, y: number) => number): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) for (let c = 0; c < 3; c += 1) data[(y * W + x) * 4 + c] = 255 * (isThing(x, y) ? [0.1, 0.4, 0.2][c]! : ([0.62, 0.55, 0.48][c]! - x * 0.0006) * share(x, y)) ** (1 / 2.2) + ((x * 7 + y * 13) % 5) - 2;
  return { width: W, height: H, data };
}
const isThing = (x: number, y: number): boolean => Math.hypot((x - 150) / 40, (y - 120) / 60) < 1;
const mark = (): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => Number(Math.hypot(((p % W) - 150) / 45, (Math.floor(p / W) - 120) / 65) < 1));
/** Light missing around the foot of the thing: most there, none 60 pixels on. */
const shadow = (x: number, y: number): number => 1 - 0.45 * Math.max(0, 1 - Math.hypot((x - foot.x) / 60, (y - foot.y) / 26));
const added = (share: (x: number, y: number) => number): number => { const state = mark(), before = state.slice(); takeShadow(photo(share), state); return state.reduce((sum, v, p) => sum + Number(v !== before[p]), 0); };

describe('takeShadow', () => {
  it('takes the shadow a mark left out into the hole', () => {
    const state = mark();
    expect(takeShadow(photo(shadow), state)).toBe(true);
    for (const x of [195, 205, 215]) expect(state[172 * W + x]).toBe(FILL_HOLE);
    expect(state[60 * W + 230]).not.toBe(FILL_HOLE);
    // No thin line of the photo stays between the mark and what was added.
    const row = [...state.slice(172 * W + 150, 172 * W + 216)];
    expect(row.every((v) => v === FILL_HOLE)).toBe(true);
  });
  it('leaves a clean wall, a dark board and the shade that goes on past the thing', () => {
    expect(added(() => 1)).toBe(0);
    expect(added((x, y) => (y > 172 && y < 200 ? 0.5 : 1))).toBe(0);
    expect(added((_, y) => 1 - 0.5 * Math.min(1, Math.max(0, (y - 130) / 120)))).toBe(0);
  });
});

it('lays a wider hole back at full strength, and the soft edge of the mark beside it too', () => {
  const region = { x: 10, y: 10, w: 20, h: 6 }, changed = { x: 12, y: 12, w: 6, h: 1 }, hole = new Uint8Array(120);
  hole.fill(FILL_HOLE, 44, 52);
  const wide = widerCoverage({ region, changed, coverage: Float32Array.of(0.4, 1, 1, 1, 1, 0.4) }, hole);
  expect(wide.changed).toEqual({ x: 12, y: 12, w: 10, h: 1 });
  expect([...wide.coverage].map((v) => Number(v.toFixed(1)))).toEqual([0.4, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
});

it('knows a rectangle, which is meant as it is', () => {
  expect(isRectangle(Uint8Array.from({ length: 100 }, (_, p) => Number(p % 10 > 2 && p > 30 && p < 80)), 10)).toBe(true);
  expect(isRectangle(mark(), W)).toBe(false);
});
