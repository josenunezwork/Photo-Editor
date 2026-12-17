import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PartAtlas, PixelRect, Raster, Source } from './layerProgramTypes';
import { baseContour, renderStudioShadowPatch } from './studioShadowRaster';

const WIDTH = 200;
const HEIGHT = 170;
const SWEEP = 240;

/** A dark product, given as a per-pixel inside test, on a flat light sweep. */
function scene(inside: (x: number, y: number) => boolean) {
  const product = new Uint8Array(WIDTH * HEIGHT);
  const raster: Raster = { width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4) };
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      product[i] = inside(x, y) ? 255 : 0;
      raster.data.fill(product[i] ? 90 : SWEEP, i * 4, i * 4 + 3);
      raster.data[i * 4 + 3] = 255;
    }
  }
  return { raster, product };
}

function crop(mask: Uint8Array, roi: PixelRect) {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    out.set(mask.subarray((roi.y + y) * WIDTH + roi.x, (roi.y + y) * WIDTH + roi.x + roi.width), y * roi.width);
  }
  return out;
}

function atlasFor(product: Uint8Array): PartAtlas {
  const size = { width: WIDTH, height: HEIGHT };
  return {
    workingSize: size, nativeSize: size,
    isReliable: ref => 'part' in ref && ref.part === 'product',
    listParts: () => ['product'], listPicks: () => [],
    getMask: (ref, _grid, roi) => !('part' in ref) || ref.part !== 'product' ? null : roi ? crop(product, roi) : product,
  };
}

const FRAME = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
const source = { op: 'studio-shadow', params: { light: 'top-front', strength: 1 } } as Extract<Source, { op: string }>;

/** Contact columns (frame x) and their base rows, as the shadow's support selection keeps them. */
function contact(product: Uint8Array) {
  const base = baseContour(product, FRAME, HEIGHT);
  expect(base).not.toBeNull();
  const columns = new Map<number, number>();
  base!.raw.forEach((row, x) => { if (row >= 0) columns.set(base!.x + x, row); });
  return columns;
}

function shade(raster: Raster, product: Uint8Array) {
  const allowed = product.map(a => 255 - a);
  return renderStudioShadowPatch(source, { ...raster, roi: FRAME, data: raster.data.slice() }, allowed, raster,
    atlasFor(product), 'working');
}

/** Last product row of column x, or -1. */
function bottomOf(product: Uint8Array, x: number) {
  for (let y = HEIGHT - 1; y >= 0; y--) if (product[y * WIDTH + x]) return y;
  return -1;
}

describe('studio shadow ground supports', () => {
  it('keeps all four legs as contact when their feet differ by a few pixels on a level floor', () => {
    const legs = [{ left: 34, bottom: 140 }, { left: 74, bottom: 137 }, { left: 114, bottom: 141 }, { left: 154, bottom: 138 }];
    const { raster, product } = scene((x, y) => (x >= 30 && x < 170 && y >= 30 && y < 100)
      || legs.some(leg => x >= leg.left && x < leg.left + 12 && y >= 30 && y <= leg.bottom));
    const columns = contact(product);
    for (const leg of legs) {
      for (let x = leg.left; x < leg.left + 12; x++) expect(columns.get(x), `leg at ${leg.left}, column ${x}`).toBe(leg.bottom);
    }
    // The body's underside between the legs is 37+ px above the floor: never contact.
    for (const x of columns.keys()) expect(legs.some(leg => x >= leg.left && x < leg.left + 12)).toBe(true);
    const { patch, alpha } = shade(raster, product);
    for (const leg of legs) {
      const i = (leg.bottom + 1) * WIDTH + leg.left + 6;
      expect(alpha[i], `leg at ${leg.left}`).toBeGreaterThan(0);
      expect(patch.data[i * 4]!, `leg at ${leg.left}`).toBeLessThan(SWEEP - 20);
    }
  });

  it('keeps only the lowest corner of a tilted box as contact, not its rising lower edge', () => {
    // A 110 x 60 box turned 25 degrees: its lower edges climb from the lowest corner at about 0.47 and 2.1 px/px.
    const angle = 25 * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const { raster, product } = scene((x, y) => {
      const dx = x + 0.5 - 100, dy = y + 0.5 - 85;
      return Math.abs(dx * cos + dy * sin) <= 55 && Math.abs(-dx * sin + dy * cos) <= 30;
    });
    let corner = 0;
    for (let x = 0; x < WIDTH; x++) if (bottomOf(product, x) > bottomOf(product, corner)) corner = x;
    const columns = contact(product);
    const lowest = bottomOf(product, corner);
    expect(columns.has(corner)).toBe(true);
    let rising = 0;
    for (let x = 0; x < WIDTH; x++) {
      const bottom = bottomOf(product, x);
      if (bottom < 0) continue;
      // More than 10 px above the corner is the tilted edge in the air (tolerance: 5% of the 118 px product height).
      if (lowest - bottom > 10) {
        rising++;
        expect(columns.has(x), `rising edge column ${x}`).toBe(false);
      }
    }
    expect(rising).toBeGreaterThanOrEqual(90);
    const { alpha } = shade(raster, product);
    // The floor just under the rising edge far from the corner is not a contact line.
    for (const x of [corner + 40, corner + 70]) {
      const i = (bottomOf(product, x) + 1) * WIDTH + x;
      expect(alpha[i], `under rising edge at ${x}`).toBe(0);
    }
  });

  it('renders a flat-bottomed product byte-identical to main', () => {
    const { raster, product } = scene((x, y) => x >= 50 && x < 150 && y >= 40 && y < 130);
    const columns = contact(product);
    expect(columns.size).toBe(100);
    const { patch, alpha } = shade(raster, product);
    const hash = createHash('sha256').update(patch.data).update(alpha).digest('hex');
    // Recorded from main (cx/q7-darkedge bf5f2f3996) before this change.
    expect(hash).toBe(MAIN_FLAT);
  });
});

const MAIN_FLAT = 'd7719afbab05fd95ae21832e2bf6b3c47a21ce679c5d15df0235c42630fe0f6d';
