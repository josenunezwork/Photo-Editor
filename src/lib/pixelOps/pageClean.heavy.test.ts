import { describe, expect, it } from 'vitest';

import { cleanWarpedPage, estimatePageIllumination } from './pageClean';
import { warpPagePerspective, type PageCorners } from './pageGeometry';
import type { RgbaImage } from './rgbaImage';

describe('Clean Up a Page 12-megapixel budget', () => {
  it('flattens and cleans a 12-megapixel page in under 2 seconds', () => {
    const w = 4000;
    const h = 3000;
    const src: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 0; y < h; y += 1) {
      const shade = 160 + Math.round((y / h) * 60);
      const isInk = (y % 40) < 3;
      const r = isInk ? 30 : Math.min(255, shade + 20);
      const g = isInk ? 30 : shade;
      const b = isInk ? 32 : Math.max(0, shade - 30);
      let off = y * w * 4;
      for (let x = 0; x < w; x += 1, off += 4) {
        src.data[off] = r;
        src.data[off + 1] = g;
        src.data[off + 2] = b;
        src.data[off + 3] = 255;
      }
    }

    const corners: PageCorners = [
      { x: 0.08, y: 0.06 },
      { x: 0.91, y: 0.09 },
      { x: 0.95, y: 0.94 },
      { x: 0.04, y: 0.91 },
    ];
    const t0 = performance.now();
    const warped = warpPagePerspective(src, corners, 3400, 3530);
    const illum = estimatePageIllumination(warped);
    const cleaned = cleanWarpedPage(warped, 'color', illum);
    const elapsedMs = performance.now() - t0;

    expect(cleaned.width * cleaned.height).toBeGreaterThanOrEqual(12_000_000);
    expect(elapsedMs).toBeLessThan(2000);
  });
});
