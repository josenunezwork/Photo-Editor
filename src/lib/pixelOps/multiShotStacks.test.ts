import { describe, expect, it } from 'vitest';

import { alignPhotoStack, pickSharpestFrameIndex, warpRgbaHomography } from '@/lib/align/photoAlign';

import { exposureFusionWeights } from './exposureFusion';
import { focusStack, focusStackWeights } from './focusStack';
import { blendImagesByWeightMaps } from './imagePyramid';
import { buildExposureEqualizationLuts, removeMovingObjects, stackDenoise } from './multiShotStacks';
import type { RgbaImage } from './rgbaImage';

function makeStaticBase(w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      data[p] = 80 + ((x * 90) / w) | 0;
      data[p + 1] = 100 + ((y * 70) / h) | 0;
      data[p + 2] = 130 - ((x * 40) / w) | 0;
      data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function paintBox(img: RgbaImage, x0: number, y0: number, bw: number, bh: number, rgb: [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(img.data);
  for (let y = y0; y < Math.min(img.height, y0 + bh); y += 1) {
    for (let x = x0; x < Math.min(img.width, x0 + bw); x += 1) {
      const p = (y * img.width + x) * 4;
      data[p] = rgb[0];
      data[p + 1] = rgb[1];
      data[p + 2] = rgb[2];
    }
  }
  return { width: img.width, height: img.height, data };
}

describe('Take People Away and Less Noise kernels', () => {
  it('removes moving objects cleanly across 3+ shots and reports areas where every shot differs', () => {
    const base = makeStaticBase(120, 90);
    const s0 = paintBox(base, 10, 20, 20, 30, [230, 30, 30]);
    const s1 = paintBox(base, 50, 20, 20, 30, [30, 220, 40]);
    const s2 = paintBox(base, 90, 20, 20, 30, [30, 50, 230]);

    const clean = removeMovingObjects([s0, s1, s2]);
    expect(clean.notice).toBeNull();
    // Every pixel where a walker stood in one shot must match the clean background (no ghost!).
    for (const bx of [15, 55, 95]) {
      const p = (35 * base.width + bx) * 4;
      expect(Math.abs(clean.image.data[p]! - base.data[p]!)).toBeLessThanOrEqual(2);
      expect(Math.abs(clean.image.data[p + 1]! - base.data[p + 1]!)).toBeLessThanOrEqual(2);
    }

    // Where all 3 shots differ in the center, choose a valid shot and report the location.
    const c0 = paintBox(base, 45, 32, 30, 26, [230, 30, 30]);
    const c1 = paintBox(base, 45, 32, 30, 26, [30, 220, 40]);
    const c2 = paintBox(base, 45, 32, 30, 26, [30, 50, 230]);
    const contested = removeMovingObjects([c0, c1, c2]);
    expect(contested.contestedRegions.length).toBeGreaterThanOrEqual(1);
    expect(contested.notice).toContain('center');
  });

  it('reduces sensor noise across 4+ shots while rejecting moving ghosts', () => {
    const base = makeStaticBase(120, 90);
    let seed = 42;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-7, rand()))) * Math.cos(2 * Math.PI * rand());

    const noisy: RgbaImage[] = Array.from({ length: 5 }, (_, k) => {
      const data = new Uint8ClampedArray(base.data);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.max(0, Math.min(255, Math.round(data[i]! + gauss() * 20)));
        data[i + 1] = Math.max(0, Math.min(255, Math.round(data[i + 1]! + gauss() * 20)));
        data[i + 2] = Math.max(0, Math.min(255, Math.round(data[i + 2]! + gauss() * 20)));
      }
      const img = { width: base.width, height: base.height, data };
      // Add a red moving object in shot 2 only: must not leave a red ghost!
      return k === 2 ? paintBox(img, 48, 34, 24, 24, [240, 30, 30]) : img;
    });

    const out = stackDenoise(noisy);
    let errBefore = 0;
    let errAfter = 0;
    let ghostRedDiff = 0;
    let ghostN = 0;
    for (let y = 8; y < base.height - 8; y += 1) {
      for (let x = 8; x < base.width - 8; x += 1) {
        const p = (y * base.width + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          const db = noisy[0]!.data[p + c]! - base.data[p + c]!;
          const da = out.data[p + c]! - base.data[p + c]!;
          errBefore += db * db;
          errAfter += da * da;
        }
        if (x >= 52 && x < 68 && y >= 38 && y < 54) {
          ghostRedDiff += Math.abs(out.data[p]! - base.data[p]!);
          ghostN += 1;
        }
      }
    }
    expect(Math.sqrt(errAfter)).toBeLessThan(Math.sqrt(errBefore) * 0.62);
    expect(ghostRedDiff / ghostN).toBeLessThan(14);
  });

  it('does not falsely warn on 3-shot handheld high-contrast edges when nothing overlaps across all shots', () => {
    const w = 240;
    const h = 180;
    const data = new Uint8ClampedArray(w * h * 4);
    let seed = 17;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = (y * w + x) * 4;
        data[p] = 75 + ((x * 80) / w) | 0;
        data[p + 1] = 95 + ((y * 70) / h) | 0;
        data[p + 2] = 120;
        data[p + 3] = 255;
      }
    }
    for (let i = 0; i < 65; i += 1) {
      const bx = Math.floor(rand() * (w - 28)) + 8;
      const by = Math.floor(rand() * (h - 28)) + 8;
      const bw = Math.floor(rand() * 24) + 10;
      const bh = Math.floor(rand() * 24) + 10;
      const tone = (i & 1) === 0 ? 235 : 25;
      for (let y = by; y < Math.min(h, by + bh); y += 1) {
        for (let x = bx; x < Math.min(w, bx + bw); x += 1) {
          const p = (y * w + x) * 4;
          data[p] = tone;
          data[p + 1] = tone;
          data[p + 2] = tone;
        }
      }
    }
    const base: RgbaImage = { width: w, height: h, data };
    const mkShift = (deg: number, dx: number, dy: number): RgbaImage => {
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const cx = w * 0.5;
      const cy = h * 0.5;
      return warpRgbaHomography(base, w, h, [c, -s, dx - c * cx + s * cy + cx, s, c, dy - s * cx - c * cy + cy, 0, 0, 1]);
    };
    const aligned = alignPhotoStack([base, mkShift(1.6, 8, -5), mkShift(-1.4, -7, 6)], { referenceIndex: 0 });
    expect(aligned.alignedCount).toBe(2);
    const res = removeMovingObjects(aligned.images);
    expect(res.contestedRegions).toEqual([]);
    expect(res.notice).toBeNull();
  });

  it('matches streaming pyramid output to multi-weight blend for 4+ shots', () => {
    const base = makeStaticBase(64, 48);
    const frames: RgbaImage[] = [0.65, 0.9, 1.15, 1.35].map((gain, idx) => {
      const d = new Uint8ClampedArray(base.data.length);
      for (let y = 0; y < base.height; y += 1) {
        for (let x = 0; x < base.width; x += 1) {
          const p = (y * base.width + x) * 4;
          const crisp = (idx === Math.floor(x / 16)) && (((x + y) & 1) === 0) ? 35 : 0;
          d[p] = Math.min(255, Math.round(base.data[p]! * gain + crisp));
          d[p + 1] = Math.min(255, Math.round(base.data[p + 1]! * gain + crisp));
          d[p + 2] = Math.min(255, Math.round(base.data[p + 2]! * gain));
          d[p + 3] = 255;
        }
      }
      return { width: base.width, height: base.height, data: d };
    });

    const hdrStream = blendImagesByWeightMaps(frames, (i) => exposureFusionWeights(frames[i]!));
    const hdrDirect = blendImagesByWeightMaps(frames, frames.map((f) => exposureFusionWeights(f)));
    for (let i = 0; i < hdrStream.data.length; i += 1) {
      expect(Math.abs(hdrStream.data[i]! - hdrDirect.data[i]!)).toBeLessThanOrEqual(1);
    }

    const focusWeights = focusStackWeights(frames);
    const focusStream = blendImagesByWeightMaps(frames, (i) => focusWeights[i]!);
    const focusDirect = blendImagesByWeightMaps(frames, focusWeights);
    for (let i = 0; i < focusStream.data.length; i += 1) {
      expect(Math.abs(focusStream.data[i]! - focusDirect.data[i]!)).toBeLessThanOrEqual(1);
    }

    // 4-band focus stack (4x4 checker resolved in band `idx`, flat elsewhere) recovers sharp detail in every band.
    const focusFrames: RgbaImage[] = [0, 1, 2, 3].map((idx) => {
      const d = new Uint8ClampedArray(base.data.length);
      for (let y = 0; y < base.height; y += 1) {
        for (let x = 0; x < base.width; x += 1) {
          const p = (y * base.width + x) * 4;
          const v = Math.floor(x / 16) === idx
            ? (((Math.floor(x / 4) + Math.floor(y / 4)) & 1) === 0 ? 45 : 210)
            : 128;
          d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
        }
      }
      return { width: base.width, height: base.height, data: d };
    });
    const stacked = focusStack(focusFrames);
    for (let idx = 0; idx < 4; idx += 1) {
      const pDark = (20 * base.width + idx * 16 + 4) * 4;
      const pBright = (20 * base.width + idx * 16 + 8) * 4;
      expect(Math.abs(stacked.data[pBright]! - stacked.data[pDark]!)).toBeGreaterThan(100);
    }
  });

  it('admits 10-12 dark noisy shots, skips a shaken shot 0, and strongly reduces noise', () => {
    const w = 160;
    const h = 120;
    const baseData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = (y * w + x) * 4;
        const stripe = ((x >> 4) + (y >> 4)) & 1 ? 68 : 26;
        baseData[p] = stripe;
        baseData[p + 1] = Math.round(stripe * 0.9);
        baseData[p + 2] = Math.round(stripe * 0.8);
        baseData[p + 3] = 255;
      }
    }
    const base: RgbaImage = { width: w, height: h, data: baseData };
    // Motion-smear shot 0 horizontally by 9 px.
    const shakenData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let r = 0, g = 0, b = 0;
        for (let dx = -4; dx <= 4; dx += 1) {
          const sx = Math.max(0, Math.min(w - 1, x + dx));
          const sp = (y * w + sx) * 4;
          r += baseData[sp]!; g += baseData[sp + 1]!; b += baseData[sp + 2]!;
        }
        const dp = (y * w + x) * 4;
        shakenData[dp] = Math.round(r / 9);
        shakenData[dp + 1] = Math.round(g / 9);
        shakenData[dp + 2] = Math.round(b / 9);
        shakenData[dp + 3] = 255;
      }
    }

    let seed = 109;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-7, rand()))) * Math.cos(2 * Math.PI * rand());

    const frames: RgbaImage[] = Array.from({ length: 10 }, (_, k) => {
      const src = k === 0 ? shakenData : baseData;
      const d = new Uint8ClampedArray(src.length);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.max(0, Math.min(255, Math.round(src[i]! + gauss() * 18)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round(src[i + 1]! + gauss() * 18)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round(src[i + 2]! + gauss() * 18)));
        d[i + 3] = 255;
      }
      return { width: w, height: h, data: d };
    });

    const refIdx = pickSharpestFrameIndex(frames);
    expect(refIdx).not.toBe(0);
    const out = stackDenoise(frames);

    let errSingle = 0;
    let errOut = 0;
    for (let y = 10; y < h - 10; y += 1) {
      for (let x = 10; x < w - 10; x += 1) {
        const p = (y * w + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          errSingle += (frames[refIdx]!.data[p + c]! - base.data[p + c]!) ** 2;
          errOut += (out.data[p + c]! - base.data[p + c]!) ** 2;
        }
      }
    }
    expect(Math.sqrt(errOut)).toBeLessThan(Math.sqrt(errSingle) * 0.45);
  });

  it('picks the reference frame rather than blending a ghost when all active frames disagree locally', () => {
    const w = 24;
    const h = 24;
    const base = makeStaticBase(w, h);
    // Four frames (< 32 px so pixel-level consensus runs directly) with [10, 10, 245, 245] hitting sW <= 0.
    const frames = [
      paintBox(base, 6, 6, 12, 12, [10, 10, 10]),
      paintBox(base, 6, 6, 12, 12, [10, 10, 10]),
      paintBox(base, 6, 6, 12, 12, [245, 245, 245]),
      paintBox(base, 6, 6, 12, 12, [245, 245, 245]),
    ];
    const out = stackDenoise(frames, { referenceIndex: 0 });
    const p = (12 * w + 12) * 4;
    // Must pick the reference frame (10), never a blended gray ghost (~180).
    expect(out.data[p]!).toBeLessThanOrEqual(15);
    expect(out.data[p + 1]!).toBeLessThanOrEqual(15);
    expect(out.data[p + 2]!).toBeLessThanOrEqual(15);
  });

  it('excludes masked shaken frames from noiseSigma estimation', () => {
    const w = 128;
    const h = 96;
    const sharpData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = (y * w + x) * 4;
        const v = ((x >> 2) + (y >> 2)) & 1 ? 180 : 40;
        sharpData[p] = v; sharpData[p + 1] = v; sharpData[p + 2] = v; sharpData[p + 3] = 255;
      }
    }
    // Heavily blurred shot 1 sits between sharp shots 0 and 2, polluting pairs (0,1) and (1,2) unless masked out.
    const blurredData = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < blurredData.length; i += 4) {
      blurredData[i] = 110; blurredData[i + 1] = 110; blurredData[i + 2] = 110; blurredData[i + 3] = 255;
    }
    const sharpImg: RgbaImage = { width: w, height: h, data: sharpData };
    const frames: RgbaImage[] = [sharpImg, { width: w, height: h, data: blurredData }, sharpImg, sharpImg];
    const unmasked = buildExposureEqualizationLuts(frames, 0);
    const masked = buildExposureEqualizationLuts(frames, 0, new Uint8Array([1, 0, 1, 1]));
    expect(unmasked.noiseSigma).toBeGreaterThan(10);
    expect(masked.noiseSigma).toBeLessThanOrEqual(3);
  });
});
