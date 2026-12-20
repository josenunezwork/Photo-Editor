import { describe, expect, it } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { cleanSam31ResponseMasks, cleanSamMask, growTextOverlayMask, refineRecolorProductMask, TEXT_OVERLAY_MIN_DILATE_AT_1000, TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX } from './samMaskCleanup';

function mask(width: number, height: number, fill: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (fill(x, y)) alpha[y * width + x] = 255;
  return alpha;
}
const rect = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const count = (alpha: Uint8Array) => alpha.reduce((sum, value) => sum + (value ? 1 : 0), 0);

describe('cleanSamMask', () => {
  it('removes specks under the size floor and keeps the subject', () => {
    const blob = rect(10, 10, 90, 90);
    const alpha = mask(100, 100, (x, y) => blob(x, y) || (x === 2 && y === 2) || rect(94, 2, 98, 7)(x, y));
    const result = cleanSamMask(alpha, 100, 100);
    expect(result.removedPixels).toBe(1 + 20);
    expect(result.guarded).toBe(false);
    expect(result.alpha).toEqual(mask(100, 100, blob));
  });

  it('keeps a part exactly at the floor and removes one pixel smaller', () => {
    // Largest part 6400 px: the floor is max(24, ceil(12.8)) = 24.
    const blob = rect(10, 10, 90, 90);
    const at = cleanSamMask(mask(100, 100, (x, y) => blob(x, y) || rect(92, 0, 98, 4)(x, y)), 100, 100);
    expect(at.removedPixels).toBe(0);
    const below = cleanSamMask(mask(100, 100, (x, y) => blob(x, y) || (rect(92, 0, 98, 4)(x, y) && !(x === 97 && y === 3))), 100, 100);
    expect(below.removedPixels).toBe(23);
  });

  it('scales the floor with the largest part', () => {
    // Largest part 40000 px: the floor is ceil(0.002 x 40000) = 80, so a 70 px part goes and a 90 px part stays.
    const blob = rect(0, 0, 200, 200);
    const alpha = mask(300, 300, (x, y) => blob(x, y) || rect(250, 10, 260, 17)(x, y) || rect(250, 100, 260, 109)(x, y));
    const result = cleanSamMask(alpha, 300, 300);
    expect(result.removedPixels).toBe(70);
    expect(count(result.alpha)).toBe(40_000 + 90);
  });

  it('fills an enclosed hole and leaves a hole open to the border', () => {
    const alpha = mask(100, 100, (x, y) => rect(0, 10, 90, 90)(x, y) && !rect(40, 40, 44, 44)(x, y) && !rect(0, 50, 3, 53)(x, y));
    const result = cleanSamMask(alpha, 100, 100);
    expect(result.filledPixels).toBe(16);
    expect(result.alpha[42 * 100 + 42]).toBe(255);
    expect(result.alpha[51 * 100 + 1]).toBe(0);
  });

  it('leaves a 3-pixel bar attached to a blob untouched', () => {
    const alpha = mask(120, 100, (x, y) => rect(10, 10, 60, 90)(x, y) || rect(60, 48, 118, 51)(x, y));
    const result = cleanSamMask(alpha, 120, 100);
    expect(result.alpha).toBe(alpha);
    expect(result.removedPixels + result.filledPixels).toBe(0);
  });

  it('keeps two large separate objects', () => {
    const alpha = mask(200, 100, (x, y) => rect(5, 5, 90, 95)(x, y) || rect(110, 20, 160, 70)(x, y));
    expect(cleanSamMask(alpha, 200, 100).alpha).toBe(alpha);
  });

  it('returns the original when cleanup would change more than 5% of the foreground', () => {
    // 1600 px subject and 100 one-pixel specks: 101 of 1700 is about 5.9%.
    const alpha = mask(100, 100, (x, y) => rect(10, 10, 50, 50)(x, y) || (x >= 60 && x % 4 === 0 && y % 4 === 0 && y < 40));
    const specks = count(alpha) - 1600;
    expect(specks).toBe(100);
    const result = cleanSamMask(alpha, 100, 100);
    expect(result.guarded).toBe(true);
    expect(result.alpha).toBe(alpha);
    // 80 specks (80 of 1680, 4.8%) are under the guard and are cleaned.
    let kept = 0;
    const fewer = mask(100, 100, (x, y) => rect(10, 10, 50, 50)(x, y) || (x >= 60 && x % 4 === 0 && y % 4 === 0 && y < 64 && x < 100 && kept++ < 80));
    const cleaned = cleanSamMask(fewer, 100, 100);
    expect(cleaned.guarded).toBe(false);
    expect(cleaned.removedPixels).toBe(80);
    expect(count(cleaned.alpha)).toBe(1600);
  });

  it('is idempotent', () => {
    let seed = 7; const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
    const blob = rect(20, 20, 180, 180);
    const alpha = mask(200, 200, (x, y) => (blob(x, y) ? random() > 0.01 : random() < 0.004));
    const once = cleanSamMask(alpha, 200, 200);
    expect(once.guarded).toBe(false);
    expect(once.removedPixels).toBeGreaterThan(0);
    expect(once.filledPixels).toBeGreaterThan(0);
    const twice = cleanSamMask(once.alpha, 200, 200);
    expect(twice.alpha).toBe(once.alpha);
  });

  it('returns empty, full and non-binary-free masks as they are, and binarises a cleaned one', () => {
    const empty = new Uint8Array(64); const full = new Uint8Array(64).fill(255);
    expect(cleanSamMask(empty, 8, 8).alpha).toBe(empty);
    expect(cleanSamMask(full, 8, 8).alpha).toBe(full);
    const soft = mask(100, 100, rect(10, 10, 90, 90)); soft[0] = 200; soft[55 * 100 + 55] = 100;
    const result = cleanSamMask(soft, 100, 100);
    expect(result.alpha[0]).toBe(0);
    expect(result.alpha[55 * 100 + 55]).toBe(255);
    expect(new Set(result.alpha)).toEqual(new Set([0, 255]));
    expect(() => cleanSamMask(empty, 9, 8)).toThrow(RangeError);
  });

  it('cleans a 4-megapixel mask well under a second', () => {
    const size = 2048;
    const alpha = mask(size, size, (x, y) => ((x - 1024) ** 2 + (y - 1024) ** 2 < 700 ** 2) !== (x % 97 === 0 && y % 89 === 0));
    let result = null as ReturnType<typeof cleanSamMask> | null;
    const elapsed = measureBestCpuMs(() => {
      result = cleanSamMask(alpha, size, size);
    });
    expect(result!.guarded).toBe(false);
    expect(result!.removedPixels + result!.filledPixels).toBeGreaterThan(100);
    expect(elapsed).toBeLessThan(cpuBudgetMs(1000));
  });
});

describe('cleanSam31ResponseMasks', () => {
  it('cleans each candidate on its own and keeps scores and unchanged masks byte-identical', () => {
    const clean = mask(40, 40, rect(5, 5, 35, 35));
    const specked = new Uint8Array(clean); specked[0] = 255;
    const b64 = (alpha: Uint8Array) => Buffer.from(alpha).toString('base64');
    const response: Sam31Response = { version: SAM31_VERSION, requestId: 'r', sourceSha256: 'a'.repeat(64), width: 40, height: 40, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'interactive', masks: [{ alpha8Base64: b64(specked), score: 0.9, scoreKind: 'predicted-iou' }, { alpha8Base64: b64(clean), score: 0.4, scoreKind: 'predicted-iou' }], detectedCount: 2, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
    const cleaned = cleanSam31ResponseMasks(response);
    expect(cleaned.masks).toEqual([{ alpha8Base64: b64(clean), score: 0.9, scoreKind: 'predicted-iou' }, response.masks[1]]);
    expect(cleaned.masks[1]).toBe(response.masks[1]);
    expect({ ...cleaned, masks: [] }).toEqual({ ...response, masks: [] });
  });
});

function makeRgba(width: number, height: number, fill: readonly [number, number, number, number]): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = fill[0]; rgba[i + 1] = fill[1]; rgba[i + 2] = fill[2]; rgba[i + 3] = fill[3];
  }
  return rgba;
}
function paintRect(rgba: Uint8Array, width: number, x0: number, y0: number, bw: number, bh: number, color: readonly [number, number, number, number]): void {
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      const off = (y * width + x) * 4;
      rgba[off] = color[0]; rgba[off + 1] = color[1]; rgba[off + 2] = color[2]; rgba[off + 3] = color[3];
    }
  }
}

describe('growTextOverlayMask shadow and halo dilation', () => {

  it('defaults to at least 8 px at 1000 px scale without falsely inflating on a dark bronze surface', () => {
    expect(TEXT_OVERLAY_MIN_DILATE_AT_1000).toBe(8);
    expect(TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX).toBe(16);
    const w = 1000;
    const h = 1000;
    const bronze = makeRgba(w, h, [58, 45, 36, 255]);
    paintRect(bronze, w, 300, 450, 320, 40, [220, 50, 45, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, bronze, w, h);
    expect(grown.radiusPx).toBe(8);
    expect(grown.alpha[(450 - 8) * w + 400]).toBe(255);
    expect(grown.alpha[(450 - 9) * w + 400]).toBe(0);
  });

  it('measures a dark drop shadow within 16 px and dilates to cover it completely', () => {
    const w = 1000;
    const h = 1000;
    const rgba = makeRgba(w, h, [235, 235, 235, 255]);
    // Dark drop shadow extending 10 px down and right from the red lettering bar
    paintRect(rgba, w, 304, 454, 326, 46, [55, 55, 55, 255]);
    paintRect(rgba, w, 300, 450, 320, 40, [225, 55, 48, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, rgba, w, h);
    expect(grown.radiusPx).toBeGreaterThanOrEqual(10);
    expect(grown.radiusPx).toBeLessThanOrEqual(16);
    // The full drop shadow bottom-right corner at (x=629, y=499) is covered.
    expect(grown.alpha[499 * w + 629]).toBe(255);
  });

  it('measures a light halo companion within 16 px on a dark background and dilates to cover it', () => {
    const w = 1000;
    const h = 1000;
    const rgba = makeRgba(w, h, [45, 45, 50, 255]);
    // Light halo extending 11 px outward around dark text
    paintRect(rgba, w, 289, 439, 342, 62, [235, 235, 240, 255]);
    paintRect(rgba, w, 300, 450, 320, 40, [20, 20, 25, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, rgba, w, h);
    expect(grown.radiusPx).toBeGreaterThanOrEqual(11);
    expect(grown.radiusPx).toBeLessThanOrEqual(16);
    expect(grown.alpha[(450 - 11) * w + 400]).toBe(255);
  });

  it('measures a soft Gaussian drop-shadow tail on a flat grey panel and includes it in the one-step mask', () => {
    const w = 1000;
    const h = 1000;
    const rgba = makeRgba(w, h, [166, 166, 164, 255]);
    // Soft Gaussian drop shadow extending down-left from the red lettering bar:
    // strong core (~0.24 luma drop) out to 10 px, fading smoothly through 0.03-0.07 out to 19 px.
    for (let y = 450; y < 520; y += 1) {
      for (let x = 270; x < 640; x += 1) {
        const dx = x < 300 ? 300 - x : x >= 620 ? x - 619 : 0;
        const dy = y < 450 ? 450 - y : y >= 490 ? y - 489 : 0;
        // Cast down-left: shift shadow center (-6, +6)
        const sdx = x < 294 ? 294 - x : x >= 614 ? x - 613 : 0;
        const sdy = y < 456 ? 456 - y : y >= 496 ? y - 495 : 0;
        const dist = Math.hypot(sdx, sdy);
        if (dx === 0 && dy === 0) continue;
        if (dist <= 16) {
          const drop = Math.round(62 * Math.exp(-(dist * dist) / (2 * 6.0 * 6.0)));
          const off = (y * w + x) * 4;
          rgba[off] = Math.max(0, 166 - drop);
          rgba[off + 1] = Math.max(0, 166 - drop);
          rgba[off + 2] = Math.max(0, 164 - drop);
        }
      }
    }
    paintRect(rgba, w, 300, 450, 320, 40, [225, 55, 48, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, rgba, w, h);
    expect(grown.radiusPx).toBeGreaterThanOrEqual(19);
    expect(grown.radiusPx).toBeLessThanOrEqual(24);
    // The soft drop-shadow tail 19 px left and 19 px below the red bar is covered in one step.
    expect(grown.alpha[(489 + 19) * w + (300 - 19)]).toBe(255);
  });
});

describe('refineRecolorProductMask', () => {
  it('excludes studio-white perforation holes and dilates 4 px into missed neutral steel without painting background or nearby badge', () => {
    const w = 160;
    const h = 120;
    const rgba = makeRgba(w, h, [255, 255, 255, 255]);
    // Grey steel locker panel [30..120) x [20..100)
    paintRect(rgba, w, 30, 20, 90, 80, [176, 174, 171, 255]);
    // Studio-white diamond/square vent holes inside the panel
    paintRect(rgba, w, 85, 35, 6, 6, [255, 255, 255, 255]);
    paintRect(rgba, w, 100, 55, 6, 6, [255, 255, 255, 255]);
    // Dark corner badge separated by a 2 px white gap at x=122..145
    paintRect(rgba, w, 122, 85, 23, 18, [30, 50, 80, 255]);
    // SAM mask stops 4 px short on top and right, and erroneously covers the white vent holes
    const sam = mask(w, h, rect(30, 24, 116, 100));

    const refined = refineRecolorProductMask(sam, rgba, w, h);
    expect(refined.studioWhiteBackground).toBe(true);
    expect(refined.excludedWhiteHolePixels).toBe(72);
    expect(refined.dilatedPixels).toBeGreaterThan(500);
    // White vent holes are excluded
    expect(refined.alpha[37 * w + 87]).toBe(0);
    expect(refined.alpha[57 * w + 102]).toBe(0);
    // Missed 4 px steel edge is included
    expect(refined.alpha[20 * w + 70]).toBe(255);
    expect(refined.alpha[60 * w + 119]).toBe(255);
    // Exterior white background and badge across the 2 px gap remain 0
    expect(refined.alpha[19 * w + 70]).toBe(0);
    expect(refined.alpha[60 * w + 120]).toBe(0);
    expect(refined.alpha[92 * w + 130]).toBe(0);
  });

  it('dilates a chromatic tan surface by 4 px guarded against white background and skips white products', () => {
    const w = 160;
    const h = 120;
    const rgba = makeRgba(w, h, [255, 255, 255, 255]);
    paintRect(rgba, w, 30, 20, 90, 80, [218, 186, 150, 255]);
    const sam = mask(w, h, rect(34, 24, 116, 96));
    const refined = refineRecolorProductMask(sam, rgba, w, h, { dilateRadiusPx: 4 });
    expect(refined.alpha[20 * w + 70]).toBe(255);
    expect(refined.alpha[60 * w + 30]).toBe(255);
    expect(refined.alpha[60 * w + 119]).toBe(255);
    expect(refined.alpha[19 * w + 70]).toBe(0);
    expect(refined.alpha[60 * w + 120]).toBe(0);

    // White product on white background must not be erased
    const whiteRgba = makeRgba(w, h, [255, 255, 255, 255]);
    paintRect(whiteRgba, w, 30, 20, 90, 80, [245, 245, 245, 255]);
    const whiteMask = mask(w, h, rect(30, 20, 120, 100));
    const whiteRes = refineRecolorProductMask(whiteMask, whiteRgba, w, h);
    expect(whiteRes.excludedWhiteHolePixels).toBe(0);
    expect(whiteRes.alpha[50 * w + 60]).toBe(255);
  });
});
