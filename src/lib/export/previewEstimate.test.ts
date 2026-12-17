import { describe, expect, it } from 'vitest';
import { encodePixelsToBlob } from './encoding';
import { encodeExportSample, exportSampleAtlas, exportSampleRects } from './previewEstimate';

describe('export tile estimate', () => {
  it('samples the centre of equal-area strata at native resolution', () => {
    const rects = exportSampleRects(6000, 4000);
    expect(rects).toHaveLength(36);
    expect(new Set(rects.map(rect => rect.y)).size).toBeGreaterThan(30);
    for (const rect of rects) {
      expect(rect.w).toBe(256); expect(rect.h).toBe(256);
      expect(rect.x).toBeGreaterThanOrEqual(0); expect(rect.x + rect.w).toBeLessThanOrEqual(6000);
      expect(rect.y).toBeGreaterThanOrEqual(0); expect(rect.y + rect.h).toBeLessThanOrEqual(4000);
    }
  });
  it('keeps the first PNG sample inside one bounded readback', () => {
    const rects = exportSampleRects(8000, 6000, 'png');
    expect(rects.reduce((area, rect) => area + rect.w * rect.h, 0)).toBeLessThanOrEqual(262_144);
  });
  it('packs native pixels in grid order and extrapolates only the sample encode', async () => {
    const tiles = Array.from({ length: 25 }, (_, index) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(index) }));
    const atlas = exportSampleAtlas(tiles);
    expect(atlas.width).toBe(10);
    expect(atlas.data[8]).toBe(1);
    expect(atlas.data[80]).toBe(5);
    const result = await encodeExportSample({ tiles, visible: tiles[0]!, width: 6000, height: 4000 }, { format: 'jpeg' },
      async pixels => new Blob([new Uint8Array(pixels.width * pixels.height)]));
    expect(result.blob.size).toBe(4);
    expect(result.estimate).toBe(24_000_000);
    const webp = await encodeExportSample({ atlas, visible: tiles[0]!, width: 6000, height: 4000 }, { format: 'webp' },
      async pixels => new Blob([new Uint8Array(pixels.width * pixels.height)]));
    expect(webp.estimate).toBe(23_040_000);
  });
  it('does not scale fixed per-file bytes (headers, ICC, metadata) by the area ratio', async () => {
    const tiles = Array.from({ length: 36 }, (_, index) => ({ width: 256, height: 256, data: new Uint8Array(256 * 256 * 4).fill(index) }));
    let encodes = 0;
    const encode = async (pixels: { width: number; height: number }) => { encodes += 1; return new Blob([new Uint8Array(1000 + pixels.width * pixels.height)]); };
    const result = await encodeExportSample({ tiles, visible: tiles[0]!, width: 6000, height: 4000 }, { format: 'jpeg', quality: 0.82 }, encode);
    expect(Math.abs(result.estimate - (1000 + 6000 * 4000)) / (1000 + 6000 * 4000)).toBeLessThan(0.01);
    // A compressing codec at a small export: 20 kB of ICC/tables/metadata against a ~1.5 MB payload.
    const compressed = async (pixels: { width: number; height: number }) => new Blob([new Uint8Array(20_000 + Math.floor(pixels.width * pixels.height / 16))]);
    const truth = 20_000 + 6000 * 4000 / 16;
    const small = await encodeExportSample({ tiles, visible: tiles[0]!, width: 6000, height: 4000 }, { format: 'jpeg', quality: 0.82 }, compressed);
    expect(Math.abs(small.estimate - truth) / truth).toBeLessThan(0.01);
    expect(encodes).toBe(3);
  });
  it('falls back to the area ratio for an atlas no larger than the probe', async () => {
    const tiles = Array.from({ length: 4 }, () => ({ width: 2, height: 2, data: new Uint8Array(16) }));
    const result = await encodeExportSample({ tiles, visible: tiles[0]!, width: 40, height: 40 }, { format: 'png' },
      async pixels => new Blob([new Uint8Array(100 + pixels.width * pixels.height)]));
    expect(result.estimate).toBe(Math.round(116 * 1600 / 16));
  });
  it('estimates a square export by its photo and its fill bars, never by padding the samples', async () => {
    const width = 1536, height = 512;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      data.set([128 + 60 * Math.sin(x / 9), 128 + 60 * Math.sin(y / 7), 128 + 60 * Math.sin((x + y) / 11), 255], (y * width + x) * 4);
    }
    const tiles = exportSampleRects(width, height).map(({ x, y, w, h }) => {
      const tile = new Uint8Array(w * h * 4);
      for (let row = 0; row < h; row += 1) tile.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
      return { width: w, height: h, data: tile };
    });
    const options = { format: 'jpeg' as const, quality: 0.92, scale: 1024 / width, squareSize: 1024, flattenAlpha: true, matte: [255, 255, 255] as const };
    const sizes: number[] = [];
    const result = await encodeExportSample({ tiles, visible: tiles[0]!, width, height }, options, (pixels, used) => {
      expect(used.squareSize).toBeUndefined();
      sizes.push(pixels.width);
      return encodePixelsToBlob(pixels, used);
    });
    const file = await encodePixelsToBlob({ width, height, data }, options);
    expect(sizes).toContain(1536);
    expect(Math.abs(result.estimate - file.size) / file.size).toBeLessThan(0.15);
  });
});
