import { describe, expect, it } from 'vitest';

import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createRasterLayer } from '@/model/Layer';

import { HealStrokePixels } from './healStrokePixels';
import { imagePixelsRegion, type PixelRegionRect } from './regionTileHistory';

/** A fake layer: every byte differs from its neighbours, so a misplaced row cannot pass. */
function layer(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 31 + (i >> 9) * 7) & 255;
  const reads: PixelRegionRect[] = [];
  const read = (rect: PixelRegionRect) => {
    reads.push(rect);
    return { width: rect.w, height: rect.h, data: imagePixelsRegion(data, width, rect) };
  };
  const upload = (rect: PixelRegionRect, pixels: Uint8Array) => {
    for (let row = 0; row < rect.h; row++) data.set(pixels.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * width + rect.x) * 4);
  };
  return { data, reads, read, upload, direct: (rect: PixelRegionRect) => imagePixelsRegion(data, width, rect) };
}

describe('healing stroke pixels', () => {
  it('returns the same bytes as a direct regional read, across tile edges and a clipped last tile', () => {
    const fake = layer(300, 200);
    const pixels = new HealStrokePixels(300, 200, fake.read);
    for (const rect of [{ x: 0, y: 0, w: 1, h: 1 }, { x: 100, y: 90, w: 121, h: 97 }, { x: 255, y: 127, w: 45, h: 73 }, { x: 0, y: 0, w: 300, h: 200 }]) {
      expect(pixels.read(rect)).toEqual({ width: rect.w, height: rect.h, data: fake.direct(rect) });
    }
  });

  it('reads only the strip a moving dab newly reaches', () => {
    const fake = layer(2000, 600);
    const pixels = new HealStrokePixels(2000, 600, fake.read);
    for (let x = 10; x <= 400; x += 19) pixels.read({ x, y: 40, w: 505, h: 505 });
    // 21 overlapping search reads: one for the first, then one per new tile column.
    expect(fake.reads.length).toBeLessThanOrEqual(5);
    expect(fake.reads.slice(1).every((rect) => rect.w === 128)).toBe(true);
  });

  it('shows a written dab to later reads without touching the layer again', () => {
    const fake = layer(400, 300);
    const pixels = new HealStrokePixels(400, 300, fake.read);
    const rect = { x: 120, y: 100, w: 61, h: 61 };
    pixels.read({ x: 60, y: 60, w: 200, h: 200 });
    const before = fake.reads.length;
    const dab = new Uint8Array(rect.w * rect.h * 4).map((_, i) => (i * 13) & 255);
    fake.upload(rect, dab);
    pixels.write(rect, dab);
    const wide = { x: 70, y: 70, w: 180, h: 180 };
    expect(pixels.read(wide)!.data).toEqual(fake.direct(wide));
    expect(pixels.read(rect)!.data).toEqual(dab);
    expect(fake.reads.length).toBe(before);
  });

  it('shows nothing of what a crop cut away, and gives it back unchanged for the upload', () => {
    const fake = layer(400, 300);
    const straightened = createRasterLayer({ name: 'Photo', width: 400, height: 300, offset: { x: -60, y: -40 }, rotation: 0.05 });
    const canvas = { width: 200, height: 180 };
    const pixels = new HealStrokePixels(400, 300, fake.read, { layer: straightened, canvas });
    const toDocument = prepareSourceToDocumentPoint(straightened);
    const rect = { x: 40, y: 20, w: 90, h: 70 };
    const seen = pixels.read(rect)!.data;
    const kept = pixels.keepHidden(rect, seen.map((_, i) => (i * 13) & 255));
    const stored = fake.direct(rect);
    let hidden = 0;
    for (let i = 0; i < rect.w * rect.h; i += 1) {
      const at = { x: 0, y: 0 };
      toDocument(rect.x + (i % rect.w) + 0.5, rect.y + Math.floor(i / rect.w) + 0.5, at);
      const shown = at.x >= 0 && at.y >= 0 && at.x < canvas.width && at.y < canvas.height;
      hidden += shown ? 0 : 1;
      if (seen[i * 4 + 3] !== (shown ? stored[i * 4 + 3] : 0)) throw new Error(`pixel ${i} is read wrongly`);
      for (let c = 0; c < 4; c += 1) if (kept[i * 4 + c] !== (shown ? ((i * 4 + c) * 13) & 255 : stored[i * 4 + c])) throw new Error(`pixel ${i} would be written wrongly`);
    }
    expect(hidden).toBeGreaterThan(0);
    expect(hidden).toBeLessThan(rect.w * rect.h);
  });

  it('reads a tile it does not hold from the layer, so a write there cannot be lost', () => {
    const fake = layer(400, 300);
    const pixels = new HealStrokePixels(400, 300, fake.read);
    pixels.read({ x: 0, y: 0, w: 10, h: 10 });
    const rect = { x: 100, y: 100, w: 90, h: 90 };
    const dab = new Uint8Array(rect.w * rect.h * 4).fill(9);
    fake.upload(rect, dab);
    pixels.write(rect, dab);
    const wide = { x: 0, y: 0, w: 400, h: 300 };
    expect(pixels.read(wide)!.data).toEqual(fake.direct(wide));
  });

  it('stays exact after dropping old tiles on a long stroke', () => {
    const fake = layer(128 * 300, 128);
    const pixels = new HealStrokePixels(128 * 300, 128, fake.read);
    for (let tile = 0; tile < 300; tile++) pixels.read({ x: tile * 128, y: 0, w: 128, h: 128 });
    const start = { x: 5, y: 5, w: 100, h: 100 };
    const reads = fake.reads.length;
    expect(pixels.read(start)!.data).toEqual(fake.direct(start));
    expect(fake.reads.length).toBe(reads + 1);
  });

  it('refuses a rectangle outside the layer and keeps nothing from a failed read', () => {
    const fake = layer(64, 64);
    let fail = true;
    const pixels = new HealStrokePixels(64, 64, (rect) => (fail ? null : fake.read(rect)));
    expect(pixels.read({ x: 60, y: 0, w: 8, h: 8 })).toBeNull();
    expect(pixels.read({ x: 0.5, y: 0, w: 8, h: 8 })).toBeNull();
    expect(pixels.read({ x: 0, y: 0, w: 8, h: 8 })).toBeNull();
    fail = false;
    expect(pixels.read({ x: 0, y: 0, w: 8, h: 8 })!.data).toEqual(fake.direct({ x: 0, y: 0, w: 8, h: 8 }));
  });

  it('forgets everything when a write cannot be placed', () => {
    const fake = layer(64, 64);
    const pixels = new HealStrokePixels(64, 64, fake.read);
    pixels.read({ x: 0, y: 0, w: 64, h: 64 });
    pixels.write({ x: 0, y: 0, w: 4, h: 4 }, new Uint8Array(3));
    pixels.read({ x: 0, y: 0, w: 4, h: 4 });
    expect(fake.reads).toHaveLength(2);
  });
});
