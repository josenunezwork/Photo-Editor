import { describe, expect, it } from 'vitest';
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
});
