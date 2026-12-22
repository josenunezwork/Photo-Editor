import { describe, expect, it } from 'vitest';
import { measureLocalRemovalShadow } from './localRemovalShadow';

// A striped can on a table. What lies under it repeats it upside down: a mirror image fades, a printed picture does not.
const W = 240, H = 220;
const CAN = { x: 75, y: 20, w: 90, h: 90 }, CONTACT = CAN.y + CAN.h;
type Rgb = readonly number[];
const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const table = (x: number, y: number): Rgb => { const n = (hash(x, y) - 0.5) * 6 + y * 0.05; return [190 + n, 172 + n, 150 + n]; };
const can = (x: number, y: number): Rgb => {
  const v = y - CAN.y, shade = 0.8 + 0.35 * Math.sin(Math.PI * (x - CAN.x) / CAN.w);
  const colour = v > 30 && v < 52 ? ((x - CAN.x) % 14 < 7 ? [245, 240, 225] : [30, 60, 140]) : v % 26 < 6 ? [240, 200, 60] : [200, 30, 40];
  return colour.map(c => c * shade);
};
const CARD: Rgb = [232, 228, 220];

/** Pixels taken under the can when `below` gives the surface and the strength of the upside-down can on it, per row. */
function taken(below: (row: number) => readonly [surface: Rgb | null, strength: number]): number {
  const data = new Uint8Array(W * H * 4), core = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const across = x >= CAN.x && x < CAN.x + CAN.w, row = y - CONTACT;
    let colour = table(x, y);
    if (across && y >= CAN.y && row < 0) { colour = can(x, y); core[y * W + x] = 255; }
    else if (across && row >= 0 && row < CAN.h) {
      const [surface, strength] = below(row);
      colour = (surface ?? colour).map((c, i) => c + strength * (can(x, CONTACT - 1 - row)[i]! - c));
    }
    data.set([...colour.map(c => Math.max(0, Math.min(255, Math.round(c)))), 255], (y * W + x) * 4);
  }
  return measureLocalRemovalShadow({ source: { width: W, height: H, data }, core, beforeRim: core, bound: null, protectedMask: null })
    ?.filter(Boolean).length ?? 0;
}

describe('a picture under the object that repeats it upside down', () => {
  it.each([24, 30, 36, 40, 44, 50, 53, 58, 64, 70, 80])('stays when it is printed %i px tall on a card with a plain margin', height => {
    for (const margin of [0, 6, 35]) {
      expect(taken(row => row < height ? [CARD, 0.4] : row < height + margin ? [CARD, 0] : [null, 0]), `margin ${margin}`).toBe(0);
    }
  });

  it.each([40, 50, 70, 90])('goes when it is a mirror image that fades over %i px', depth => {
    const count = taken(row => [null, row < depth ? 0.45 * (1 - row / depth) : 0]);
    expect(count).toBeGreaterThan(0.6 * CAN.w * depth);
    expect(count).toBeLessThanOrEqual((CAN.w + 4) * (depth + 10));
  });
});
