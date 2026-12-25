import { describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';

import { createBrandMarkLearner, findBrandMark, learnBrandMarks, type BrandMarkRaster } from './brandMarks';
import { canvas, paintPillBadge, paintRect, paintWordmark } from '@/test/brandMarksFixture';

vi.setConfig({ testTimeout: 120_000 });

describe('brandMarks set-level detector and fail-closed safety rules', () => {

  it('produces identical templates and per-photo findings across five shuffles and counts transitive near-duplicates once', () => {
    const baseSet: BrandMarkRaster[] = [];
    for (let i = 0; i < 3; i++) {
      const m = canvas(480, 480);
      paintRect(m, 110 + i * 24, 60 + i * 16, 230 - i * 18, 320 - i * 24, [155 - i * 30, 162, 170]);
      paintWordmark(m, 362, 444, 108, 26);
      baseSet.push(m);
    }
    for (const [w, px, py, rgb] of [
      [320, 90, 28, [128, 134, 140]],
      [420, 112, 36, [72, 108, 148]],
      [320, 80, 32, [152, 122, 92]],
      [320, 106, 30, [92, 104, 118]],
    ] as const) {
      const img = canvas(w, w);
      paintRect(img, px, py, Math.round(w * 0.42), Math.round(w * 0.72), rgb);
      if (w === 420) paintPillBadge(img, 312, 383, 105, 35);
      else if (px === 80) paintPillBadge(img, 250, 295, 68, 23);
      else paintPillBadge(img, 238, 292, 80, 27);
      baseSet.push(img);
    }
    // Three-step lighting drift on one product: A~B and B~C (< 3.5 diff), while A..C exceeds 3.5.
    // Transitive duplicate grouping must collapse all three into a single witness regardless of order.
    for (const delta of [0, 4, 8]) {
      const dup = canvas(320, 320);
      paintRect(dup, 64, 48, 192, 210, [100 + delta, 110 + delta, 120 + delta]);
      paintWordmark(dup, 12, 292, 74, 20); // bottom-left mark carried ONLY by this 3-shot chain -> must NOT reach 3 witnesses!
      baseSet.push(dup);
    }

    function shuffle(items: readonly BrandMarkRaster[], seed: number): BrandMarkRaster[] {
      const copy = [...items];
      let state = seed >>> 0;
      for (let i = copy.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const j = state % (i + 1);
        [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      }
      return copy;
    }

    const reference = learnBrandMarks(baseSet);
    expect(reference.templates).toHaveLength(2);
    expect(reference.templates.every(t => t.corner === 'bottom-right')).toBe(true);
    const referenceFindings = baseSet.map(img => findBrandMark(img, reference));

    const seeds = [1, 42, 1337, 987654321];
    const permutations = [[...baseSet].reverse(), ...seeds.map(seed => shuffle(baseSet, seed))];
    expect(permutations).toHaveLength(5);
    for (const perm of permutations) {
      const candidate = learnBrandMarks(perm);
      expect(candidate).toEqual(reference);
      expect(baseSet.map(img => findBrandMark(img, candidate))).toEqual(referenceFindings);
    }
  // Measured ~7.8 s CPU (six learn passes plus 60 detections): needs headroom under machine load.
  }, 180_000);

  it('keeps high-resolution template quality when blurry 320px thumbnails outnumber crisp 1000px photos at the same fractional size', async () => {
    const paintCrispBadge = (img: BrandMarkRaster, x: number, y: number, w: number, h: number) => {
      const pillH = Math.round(h * 0.74);
      const border = Math.max(2, Math.round(h * 0.08));
      paintRect(img, x + border, y, w - border * 2, pillH, [24, 24, 24]);
      paintRect(img, x, y + border, w, pillH - border * 2, [24, 24, 24]);
      paintRect(img, x + border, y + border, w - border * 2, pillH - border * 2, [146, 174, 206]);
      // Crisp 2-line fine lettering inside the pill + tagline below.
      for (let k = 0; k < 11; k++) {
        const lx = x + Math.round(w * (0.09 + k * 0.075));
        paintRect(img, lx, y + Math.round(pillH * 0.22), Math.max(2, Math.round(w * 0.032)), Math.max(2, Math.round(pillH * 0.28)), [20, 22, 26]);
        paintRect(img, lx + 2, y + Math.round(pillH * 0.58), Math.max(1, Math.round(w * 0.026)), Math.max(1, Math.round(pillH * 0.16)), [24, 24, 28]);
      }
      for (let k = 0; k < 16; k++) {
        const lx = x + Math.round(w * (0.08 + k * 0.052));
        paintRect(img, lx, y + Math.round(h * 0.85), Math.max(1, Math.round(w * 0.022)), Math.max(1, Math.round(h * 0.09)), [40, 40, 44]);
      }
    };
    const downscaleAndBlurJpeg = (src: BrandMarkRaster, target: number): BrandMarkRaster => {
      const out = new Uint8Array(target * target * 4);
      for (let y = 0; y < target; y++) {
        const y0 = Math.floor(y * src.height / target), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * src.height / target));
        for (let x = 0; x < target; x++) {
          const x0 = Math.floor(x * src.width / target), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * src.width / target));
          let r = 0, g = 0, b = 0, c = 0;
          for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
            const p = (sy * src.width + sx) * 4;
            r += src.rgba[p]!; g += src.rgba[p + 1]!; b += src.rgba[p + 2]!; c++;
          }
          out.set([Math.round(r / c), Math.round(g / c), Math.round(b / c), 255], (y * target + x) * 4);
        }
      }
      const enc = jpeg.encode({ width: target, height: target, data: Buffer.from(out) }, 75);
      const dec = jpeg.decode(enc.data, { useTArray: true, formatAsRGBA: true });
      return { width: target, height: target, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
    };

    const crispPhotos: BrandMarkRaster[] = [];
    for (let i = 0; i < 4; i++) {
      const img = canvas(1000, 1000);
      paintRect(img, 140 + i * 35, 60 + i * 25, 420, 760 - i * 30, [70 + i * 32, 110 + (i % 2) * 25, 145 - i * 18]);
      paintCrispBadge(img, 740, 908, 250, 84);
      crispPhotos.push(img);
    }
    const blurryThumbs: BrandMarkRaster[] = [];
    for (let i = 0; i < 16; i++) {
      const hi = canvas(1000, 1000);
      paintRect(hi, 120 + (i % 5) * 40, 50 + Math.floor(i / 5) * 35, 400 + (i % 3) * 30, 700, [50 + i * 11, 130 - i * 4, 80 + (i % 4) * 35]);
      paintCrispBadge(hi, 740, 908, 250, 84);
      blurryThumbs.push(downscaleAndBlurJpeg(hi, 320));
    }

    const crispOnlyLearner = createBrandMarkLearner();
    for (const img of crispPhotos) crispOnlyLearner.add(img);
    const crispOnlySet = crispOnlyLearner.finish();

    const mixedLearner = createBrandMarkLearner();
    for (const img of [...blurryThumbs, ...crispPhotos]) mixedLearner.add(img);
    const mixedSet = mixedLearner.finish();

    for (const img of crispPhotos) {
      const solo = findBrandMark(img, crispOnlySet);
      const mixed = findBrandMark(img, mixedSet);
      expect(solo).not.toBeNull();
      expect(mixed).not.toBeNull();
      expect(mixed!.onPlainBackground).toBe(true);
      expect(mixed!.hasUnexplainedInk).toBe(false);
      expect(mixed!.confidence).toBeGreaterThanOrEqual(solo!.confidence - 0.02);
    }
    for (const img of blurryThumbs) {
      const hit = findBrandMark(img, mixedSet);
      expect(hit).not.toBeNull();
      expect(hit!.onPlainBackground).toBe(true);
    }
  // Measured ~4.2 s CPU on a quiet machine.
  }, 180_000);
});
