import { expect, it } from 'vitest';
import { measureCataloguePhoto } from './catalogueMeasurement';

const W = 320, H = 240;
type Box = readonly [x: number, y: number, w: number, h: number];

function scene(boxes: readonly Box[]) {
  const data = new Uint8Array(W * H * 4).fill(255);
  for (const [bx, by, bw, bh] of boxes) {
    for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) {
      const p = (y * W + x) * 4;
      // Mild texture keeps the product from reading as a flat swatch.
      const v = 40 + ((x * 7 + y * 3) % 24);
      data[p] = v; data[p + 1] = v + 8; data[p + 2] = v + 16;
    }
  }
  return { width: W, height: H, data };
}

const product: Box = [90, 50, 140, 140];

it('treats a small badge in a frame corner as a corner logo and frames the main product', () => {
  const m = measureCataloguePhoto(scene([product, [10, 10, 40, 28]]), 1600, 1200);
  expect(m.cornerLogo).toBe(true);
  expect(m.busy).toBe(false);
  expect(m.framing).not.toBeNull();
  expect(m.framing!.fill).toBeCloseTo(140 / H, 1);
  expect(m.framing!.x).toBeCloseTo((90 + 70) / W, 1);
  expect(m.framing!.y).toBeCloseTo((50 + 70) / H, 1);
});

it('still calls two real products a busy scene', () => {
  const m = measureCataloguePhoto(scene([[30, 60, 110, 110], [180, 60, 110, 110]]), 1600, 1200);
  expect(m.busy).toBe(true);
  expect(m.cornerLogo).toBe(false);
});

it('does not excuse a small second object that sits away from the corners', () => {
  const m = measureCataloguePhoto(scene([product, [250, 100, 40, 28]]), 1600, 1200);
  expect(m.busy).toBe(true);
  expect(m.cornerLogo).toBe(false);
});

it('does not excuse a corner object that is too large to be a mark', () => {
  const m = measureCataloguePhoto(scene([[120, 80, 190, 150], [4, 4, 70, 40]]), 1600, 1200);
  expect(m.cornerLogo).toBe(false);
});

it('leaves a single product with no corner mark unchanged', () => {
  const m = measureCataloguePhoto(scene([product]), 1600, 1200);
  expect(m.cornerLogo).toBe(false);
  expect(m.busy).toBe(false);
  expect(m.framing).not.toBeNull();
});
