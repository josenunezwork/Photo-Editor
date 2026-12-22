import { describe, expect, it } from 'vitest';
import { measureLocalRemovalShadow } from './localRemovalShadow';

// A mirror image on a glossy surface and a picture printed upside down under the object look alike. Neither is a
// shadow, so neither is ever taken here; what `getAttachedShadow` holds of a mirror image is not this measure's to add to.
type Rgb = readonly number[];
/** Colour of the object `u` pixels across and `v` pixels up from the line it stands on. */
type Paint = (u: number, v: number) => Rgb;
const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const CARD: Rgb = [232, 228, 220];
const mix = (a: Rgb, b: Rgb, k: number) => a.map((v, i) => v + k * (b[i]! - v));

/** Pixels taken beside a `side` pixel wide and tall object on a table when `below` paints each row under it. */
function taken(side: number, object: Paint, below: (row: number, u: number, surface: Rgb) => Rgb): number {
  const X = Math.round(side * 0.8), Y = 30, W = X * 2 + side, H = Y + side * 2 + 30, foot = Y + side;
  const data = new Uint8Array(W * H * 4), core = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const n = (hash(x, y) - 0.5) * 6 + y * 0.03, u = x - X, row = y - foot;
    let colour: Rgb = [190 + n, 172 + n, 150 + n];
    if (u >= 0 && u < side && y >= Y && row < 0) { colour = object(u, -row - 1); core[y * W + x] = 255; }
    else if (u >= 0 && u < side && row >= 0 && row < side) colour = below(row, u, colour);
    data.set([...colour.map(c => Math.max(0, Math.min(255, Math.round(c)))), 255], (y * W + x) * 4);
  }
  return measureLocalRemovalShadow({ source: { width: W, height: H, data }, core, bound: null, protectedMask: null })
    ?.filter(Boolean).length ?? 0;
}

const round = (u: number, side: number) => 0.8 + 0.35 * Math.sin(Math.PI * u / side);
const can: Paint = (u, v) => (v > 37 && v < 59 ? (u % 14 < 7 ? [245, 240, 225] : [30, 60, 140])
  : (89 - v) % 26 < 6 ? [240, 200, 60] : [200, 30, 40]).map(c => c * round(u, 90));
const striped: Paint = u => (u % 16 < 8 ? [245, 240, 225] : [30, 60, 140]).map(c => c * round(u, 90));
const labelled: Paint = (u, v) => (v > 40 && v < 110 ? [235, 230, 210] : [40, 90, 50]).map(c => c * round(u, 180));
const plainFoot = (rows: number): Paint => (u, v) => v < rows ? [240, 238, 232]
  : (Math.floor(u / 12) + Math.floor((v - rows) / 10)) % 2 ? [30, 60, 140] : [240, 200, 60];

describe('a mirror image under the object is not taken as its shadow', () => {
  it.each([40, 50, 70, 90])('fading over %i px, sharp or softened', depth => {
    for (const blur of [0, 1, 2, 3]) {
      expect(taken(90, can, (row, u, surface) => {
        if (row >= depth) return surface;
        let sum: Rgb = [0, 0, 0], count = 0;
        for (let d = -blur; d <= blur; d++) for (let e = -blur; e <= blur; e++) {
          const colour = can(Math.max(0, Math.min(89, u + e)), Math.max(0, row + d));
          sum = sum.map((v, i) => v + colour[i]!);
          count++;
        }
        return mix(surface, sum.map(v => v / count), 0.45 * (1 - row / depth));
      }), `blur ${blur}`).toBe(0);
    }
  });

  it.each([0, 20, 24, 40, 60])('of a box with %i plain rows at its foot', rows => {
    const box = plainFoot(rows);
    expect(taken(180, box, (row, u, surface) => mix(surface, box(u, row), 0.45 * (1 - row / 180)))).toBe(0);
  });
});

describe('a picture printed upside down under the object is not taken as its shadow', () => {
  it.each([24, 30, 36, 40, 44, 50, 53, 58, 64, 70, 80])('%i px tall on a card', height => {
    for (const margin of [0, 6, 35]) {
      expect(taken(90, can, (row, u, surface) => row < height ? mix(CARD, can(u, row), 0.4) : row < height + margin ? CARD : surface),
        `margin ${margin}`).toBe(0);
    }
  });

  it.each([16, 20, 40])('%i px tall straight on the table, under upright stripes', height => {
    for (const gain of [0.25, 0.4, 0.5]) {
      expect(taken(90, striped, (row, u, surface) => row < height ? mix(surface, striped(u, row), gain) : surface), `gain ${gain}`).toBe(0);
    }
  });

  it.each([1, 0.7])('with tone curve %f', gamma => {
    expect(taken(180, labelled, (row, u, surface) => row >= 140 ? surface : row >= 120 ? CARD
      : mix(CARD, labelled(u, row).map(v => 255 * (Math.min(255, v) / 255) ** gamma), 0.7))).toBe(0);
  });
});

describe('a cast shadow', () => {
  it('is taken where it darkens the surface under the object', () => {
    const count = taken(90, can, (row, _u, surface) => surface.map(c => c * (row < 24 ? 0.55 + 0.45 * row / 24 : 1)));
    // The last third of the rows is under 15% darker.
    expect(count).toBeGreaterThan(0.8 * 90 * 16 * 0.9);
    expect(count).toBeLessThan(1.3 * 90 * 24);
  });
});
