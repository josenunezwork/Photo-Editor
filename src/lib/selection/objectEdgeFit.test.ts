import { describe, expect, it } from 'vitest';
import { fitHardCutoutEdge } from './hardCutoutEdge';
import { fitObjectEdgeToPhoto } from './objectEdgeFit';

const SIZE = 200, CENTRE = 100, RADIUS = 60, FEATHER = 10;

type Paint = (x: number, y: number, inside: boolean) => readonly [number, number, number];

function photo(paint: Paint) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b] = paint(x, y, Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE) <= RADIUS);
      data.set([r, g, b, 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

/** A coarse outline `offset` pixels off the true contour, with the ±2-radius ramp the Ask feather gives. */
function coarseMask(offset = 0): Float32Array {
  const mask = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const distance = Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE);
      mask[y * SIZE + x] = Math.max(0, Math.min(1, 0.5 + (RADIUS + offset - distance) / (4 * FEATHER)));
    }
  }
  return mask;
}

function ring(mask: Float32Array, from: number, to: number): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const distance = Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE);
      if (distance < from || distance > to) continue;
      min = Math.min(min, mask[y * SIZE + x]!);
      max = Math.max(max, mask[y * SIZE + x]!);
    }
  }
  return { min, max };
}

const WHITE_ON_BEIGE: Paint = (_x, _y, inside) => (inside ? [246, 246, 244] : [196, 176, 150]);

describe('fitting a coarse object outline to the photo', () => {
  it('puts the whole object in the mark and the backdrop out of it, without a rim of either', () => {
    const mask = coarseMask();
    expect(ring(mask, RADIUS - 12, RADIUS - 2).min).toBeLessThan(0.6);
    const fitted = fitObjectEdgeToPhoto(mask, photo(WHITE_ON_BEIGE), FEATHER);
    expect(ring(fitted, RADIUS - 12, RADIUS - 2).min).toBeGreaterThan(0.97);
    expect(ring(fitted, RADIUS + 2, RADIUS + 14).max).toBeLessThan(0.03);
  });

  it('follows the photo when the outline sits several pixels off the object', () => {
    for (const offset of [-6, 6]) {
      const fitted = fitObjectEdgeToPhoto(coarseMask(offset), photo(WHITE_ON_BEIGE), FEATHER);
      expect(ring(fitted, RADIUS - 12, RADIUS - 2).min).toBeGreaterThan(0.95);
      expect(ring(fitted, RADIUS + 2, RADIUS + 12).max).toBeLessThan(0.05);
    }
  });

  it('fits an object of two colours along each of them (a white upper on a pale blue sole)', () => {
    const paint: Paint = (_x, y, inside) => (!inside ? [196, 176, 150] : y < CENTRE + 20 ? [246, 246, 244] : [168, 200, 222]);
    const fitted = fitObjectEdgeToPhoto(coarseMask(), photo(paint), FEATHER);
    expect(ring(fitted, RADIUS - 12, RADIUS - 2).min).toBeGreaterThan(0.95);
    expect(ring(fitted, RADIUS + 2, RADIUS + 14).max).toBeLessThan(0.05);
  });

  it('keeps the feather where the photo shows no edge between the two sides', () => {
    const mask = coarseMask();
    expect(fitObjectEdgeToPhoto(mask, photo(() => [180, 170, 160]), FEATHER)).toBe(mask);
  });

  it('takes a rim thinner than the feather, whose colour the solid part never shows (a pale sole at the toe)', () => {
    const paint: Paint = (x, y, inside) => {
      if (!inside) return [196, 183, 167];
      return Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE) > RADIUS - 8 ? [204, 222, 234] : [246, 246, 244];
    };
    const fitted = fitObjectEdgeToPhoto(coarseMask(), photo(paint), FEATHER);
    expect(ring(fitted, RADIUS - 7, RADIUS - 2).min).toBeGreaterThan(0.95);
    expect(ring(fitted, RADIUS + 2, RADIUS + 14).max).toBeLessThan(0.05);
  });

  it('keeps the feather of a pale object on a backdrop of nearly its colour (white on white)', () => {
    const mask = coarseMask();
    // With the sensor noise a real photo has, the two whites overlap.
    const grain = (x: number, y: number) => ((Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 0) % 13) - 6;
    const fitted = fitObjectEdgeToPhoto(mask, photo((x, y, inside) => {
      const n = grain(x, y), level = inside ? 246 : 240;
      return [level + n, level + n, level - 2 + n];
    }), FEATHER);
    let worst = 0;
    for (let i = 0; i < mask.length; i++) worst = Math.max(worst, Math.abs(fitted[i]! - mask[i]!));
    expect(worst).toBeLessThan(0.02);
  });

  it('reaches the object edge when the outline sits more than its band inside it (the rim of a dish)', () => {
    const offset = -22;
    const mask = coarseMask(offset);
    expect(ring(mask, RADIUS - 2, RADIUS - 0.5).max).toBeLessThan(0.03);
    const fitted = fitObjectEdgeToPhoto(mask, photo(WHITE_ON_BEIGE), FEATHER);
    expect(ring(fitted, RADIUS - 6, RADIUS - 2).min).toBeGreaterThan(0.9);
    expect(ring(fitted, RADIUS + 2, RADIUS + 14).max).toBeLessThan(0.05);
  });

  it('never touches the mark more than a radius from its band, nor the backdrop beside a well-placed outline', () => {
    const mask = coarseMask();
    const fitted = fitObjectEdgeToPhoto(mask, photo(WHITE_ON_BEIGE), FEATHER);
    for (let i = 0; i < mask.length; i++) {
      const distance = Math.hypot(i % SIZE + 0.5 - CENTRE, Math.floor(i / SIZE) + 0.5 - CENTRE);
      if (Math.abs(distance - RADIUS) > 2 * 2 * FEATHER + FEATHER + 1) expect(fitted[i]).toBe(mask[i]);
      if (distance > RADIUS + 2) expect(fitted[i]).toBeLessThanOrEqual(mask[i]!);
    }
  });

  it('never takes the shadow an object casts on its backdrop, however far from the lit backdrop it is', () => {
    // A light grey floor, and under the object's lower half a band of the same grey in shade.
    const paint: Paint = (x, y, inside) => {
      if (inside) return [246, 246, 244];
      const distance = Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE);
      return y > CENTRE + 20 && distance < RADIUS + 10 ? [120, 121, 124] : [214, 214, 216];
    };
    const mask = coarseMask();
    const fitted = fitObjectEdgeToPhoto(mask, photo(paint), FEATHER);
    for (let i = 0; i < mask.length; i++) {
      const x = i % SIZE, y = Math.floor(i / SIZE);
      if (Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE) > RADIUS + 1.5) expect(fitted[i]).toBeLessThanOrEqual(mask[i]!);
    }
  });

  it('keeps the part of an object that matches the backdrop beside parts that do not (white treads on a white floor)', () => {
    // A white object with a grey band and a white rim, on a floor of the object's white: the rim is as likely object as floor.
    const paint: Paint = (x, y, inside) => {
      if (!inside) return [244, 244, 242];
      return Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE) > RADIUS - 10 || y < CENTRE ? [244, 244, 242] : [90, 92, 96];
    };
    const mask = coarseMask();
    const fitted = fitObjectEdgeToPhoto(mask, photo(paint), FEATHER);
    expect(ring(fitted, RADIUS - 9, RADIUS - 1).min).toBeGreaterThanOrEqual(ring(mask, RADIUS - 9, RADIUS - 1).min - 0.02);
  });

  it('lets nothing leave while the object holds a colour close to the backdrop (white laces on a white wall)', () => {
    // A grey object whose upper third is a white knit (222 ± 14, as a photo's measured) with lace highlights of the
    // wall's own white along its rim: the highlights match the wall, yet the knit's spread holds them.
    const grain = (x: number, y: number) => ((Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 0) % 5) - 2;
    const paint: Paint = (x, y, inside) => {
      const n = grain(x, y);
      if (!inside) return [242 + n, 242 + n, 242 + n];
      if (y >= CENTRE - 20) return [120, 122, 126];
      if (Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE) > RADIUS - 12 && (x + 2 * y) % 4 === 0) return [243, 243, 243];
      return (x + y) % 3 ? [232, 232, 230] : [203, 203, 201];
    };
    const mask = coarseMask();
    const fitted = fitObjectEdgeToPhoto(mask, photo(paint), FEATHER);
    for (let i = 0; i < mask.length; i++) {
      const distance = Math.hypot(i % SIZE + 0.5 - CENTRE, Math.floor(i / SIZE) + 0.5 - CENTRE);
      if (Math.floor(i / SIZE) < CENTRE - 30 && distance < RADIUS - 2) expect(fitted[i]).toBeGreaterThanOrEqual(mask[i]! - 0.02);
    }
  });

  it('returns the mask itself for input it cannot read', () => {
    const mask = coarseMask();
    expect(fitObjectEdgeToPhoto(mask, { width: SIZE, height: SIZE, data: new Uint8Array(8) }, FEATHER)).toBe(mask);
    expect(fitObjectEdgeToPhoto(mask, photo(WHITE_ON_BEIGE), 0)).toBe(mask);
  });
});

it('takes the pale rim and the noise beside a black product out of an all-or-nothing cut-out, and closes a glint', () => {
  // A disc whose rim pixels are half white, as every photographed edge is, with compression noise just off it.
  const cover = (x: number, y: number) => Math.max(0, Math.min(1, RADIUS + 1 - Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE)));
  const noisy = (x: number, y: number) => x % 7 < 2 && y === 36;
  const picture = photo((x, y) => { const v = Math.round(255 - 230 * cover(x, y) - (noisy(x, y) ? 14 : 0)); return [v, v, v]; });
  const glint = CENTRE * SIZE + CENTRE;
  picture.data.fill(255, glint * 4, glint * 4 + 4);
  const hard = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < hard.length; i++) hard[i] = picture.data[i * 4]! < 249 ? 255 : 0;
  const fitted = fitHardCutoutEdge(hard, picture);
  let pale = 0, solid = 255, outside = 0;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x, share = cover(x, y);
    if (share > 0 && share < 0.3) pale = Math.max(pale, fitted[i]!);
    else if (Math.hypot(x + 0.5 - CENTRE, y + 0.5 - CENTRE) < RADIUS - 3) solid = Math.min(solid, fitted[i]!);
    if (noisy(x, y) && share === 0) outside = Math.max(outside, fitted[i]!);
  }
  expect(pale).toBeLessThan(150);
  expect(solid).toBe(255);
  expect(outside).toBeLessThan(100);
});
