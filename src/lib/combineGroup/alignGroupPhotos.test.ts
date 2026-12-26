import { describe, expect, it } from 'vitest';

import {
  alignGrayImages,
  applySimilarity,
  refineOnFullResPatches,
  scoreShotQuality,
  type FullResPatchPair,
  type GrayImage,
  type SimilarityTransform,
} from './alignGroupPhotos';

/** Deterministic rich textured scene (multi-scale waves + crisp geometric shapes) for sub-pixel alignment checks. */
function makeTexturedScene(width: number, height: number, seed: number): GrayImage {
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const ny = y / height;
    for (let x = 0; x < width; x += 1) {
      const nx = x / width;
      let v = 0.46
        + 0.14 * Math.sin(nx * 23 + seed) * Math.cos(ny * 19 + seed * 0.7)
        + 0.1 * Math.sin((nx * 47 + ny * 31) + seed * 1.3)
        + 0.08 * Math.cos((nx * 79 - ny * 67) + seed * 2.1);
      // Distinct crisp landmarks across quadrants
      if (Math.hypot(x - width * 0.25, y - height * 0.3) < width * 0.08) v += 0.22;
      if (Math.hypot(x - width * 0.75, y - height * 0.7) < width * 0.07) v -= 0.24;
      if (x > width * 0.62 && x < width * 0.8 && y > height * 0.18 && y < height * 0.34) v += 0.18;
      if (x > width * 0.16 && x < width * 0.34 && y > height * 0.65 && y < height * 0.82) v -= 0.19;
      data[y * width + x] = Math.max(0.03, Math.min(0.97, v));
    }
  }
  return { data, width, height };
}

/** Forward-samples a transformed, brightened copy with an optional changed local patch (like a swapped face). */
function warpGrayForward(
  ref: GrayImage,
  trueBackward: SimilarityTransform,
  brightnessGain: number,
  brightnessBias: number,
  changedBox?: { x: number; y: number; w: number; h: number },
): GrayImage {
  const { data: rd, width: w, height: h } = ref;
  const out = new Float32Array(w * h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const det = trueBackward.a * trueBackward.a + trueBackward.b * trueBackward.b;
  const ia = trueBackward.a / det;
  const ib = -trueBackward.b / det;
  for (let v = 0; v < h; v += 1) {
    const dv = v - cy - trueBackward.ty;
    for (let u = 0; u < w; u += 1) {
      const du = u - cx - trueBackward.tx;
      const x = ia * du - ib * dv + cx;
      const y = ib * du + ia * dv + cy;
      let val = 0.5;
      if (x >= 0 && y >= 0 && x < w - 1 && y < h - 1) {
        const x0 = Math.floor(x);
        const y0 = Math.floor(y);
        const fx = x - x0;
        const fy = y - y0;
        const i00 = y0 * w + x0;
        const top = rd[i00]! * (1 - fx) + rd[i00 + 1]! * fx;
        const bot = rd[i00 + w]! * (1 - fx) + rd[i00 + w + 1]! * fx;
        val = top * (1 - fy) + bot * fy;
      }
      val = Math.max(0, Math.min(1, val * brightnessGain + brightnessBias));
      if (
        changedBox
        && u >= changedBox.x && u < changedBox.x + changedBox.w
        && v >= changedBox.y && v < changedBox.y + changedBox.h
      ) {
        val = 0.15 + 0.7 * (((u + v) & 15) / 15);
      }
      out[v * w + u] = val;
    }
  }
  return { data: out, width: w, height: h };
}

describe('alignGroupPhotos', () => {
  it('aligns shifted, rotated, scaled, brighter shots with a changed spot to under 0.5 px', () => {
    const w = 480;
    const h = 320;
    const ref = makeTexturedScene(w, h, 0.4);
    const angle = (1.2 * Math.PI) / 180;
    const scale = 1.02;
    const trueTransform: SimilarityTransform = {
      a: scale * Math.cos(angle),
      b: scale * Math.sin(angle),
      tx: 14,
      ty: -9,
    };
    const src = warpGrayForward(ref, trueTransform, 1.12, 0.05, { x: 210, y: 120, w: 68, h: 68 });
    const result = alignGrayImages(ref, src);

    expect(result.verification.sameScene).toBe(true);
    // Measure worst-case displacement across the four inner corners (10% inset from image edge).
    const testPoints = [
      [w * 0.1, h * 0.1],
      [w * 0.9, h * 0.1],
      [w * 0.1, h * 0.9],
      [w * 0.9, h * 0.9],
    ] as const;
    for (const [px, py] of testPoints) {
      const expected = applySimilarity(trueTransform, px, py, w, h, w, h);
      const actual = applySimilarity(result.transform, px, py, w, h, w, h);
      expect(Math.hypot(actual.u - expected.u, actual.v - expected.v)).toBeLessThan(0.5);
    }
  });

  it('refines full-resolution patches to sub-pixel precision on a 24 MP coordinate frame', () => {
    const fullW = 6000;
    const fullH = 4000;
    const angle = (1.2 * Math.PI) / 180;
    const scale = 1.02;
    const trueT: SimilarityTransform = {
      a: scale * Math.cos(angle),
      b: scale * Math.sin(angle),
      tx: 30,
      ty: -12,
    };
    const sceneVal = (x: number, y: number) => (
      0.5 + 0.2 * Math.sin(x * 0.045) * Math.cos(y * 0.038) + 0.15 * Math.cos((x - y) * 0.07)
    );
    const det = trueT.a * trueT.a + trueT.b * trueT.b;
    const ia = trueT.a / det;
    const ib = -trueT.b / det;
    const centers = [
      [1200, 900], [4800, 900], [1200, 3100], [4800, 3100], [3000, 1400], [3000, 2600],
    ] as const;
    const patchSize = 64;
    const srcPad = 14;
    const patches: FullResPatchPair[] = centers.map(([cx, cy]) => {
      const refOriginX = cx - patchSize / 2;
      const refOriginY = cy - patchSize / 2;
      const refPatch = new Float32Array(patchSize * patchSize);
      for (let py = 0; py < patchSize; py += 1) {
        for (let px = 0; px < patchSize; px += 1) {
          refPatch[py * patchSize + px] = sceneVal(refOriginX + px, refOriginY + py);
        }
      }
      const mapped = applySimilarity(trueT, cx, cy, fullW, fullH, fullW, fullH);
      const srcSize = patchSize + srcPad * 2;
      const srcOriginX = Math.round(mapped.u - srcSize / 2);
      const srcOriginY = Math.round(mapped.v - srcSize / 2);
      const srcPatch = new Float32Array(srcSize * srcSize);
      for (let py = 0; py < srcSize; py += 1) {
        const v = srcOriginY + py - fullH * 0.5 - trueT.ty;
        for (let px = 0; px < srcSize; px += 1) {
          const u = srcOriginX + px - fullW * 0.5 - trueT.tx;
          const rx = ia * u - ib * v + fullW * 0.5;
          const ry = ib * u + ia * v + fullH * 0.5;
          srcPatch[py * srcSize + px] = Math.min(1, sceneVal(rx, ry) * 1.1 + 0.04);
        }
      }
      return {
        refPatch, refPatchW: patchSize, refPatchH: patchSize, refOriginX, refOriginY,
        srcPatch, srcPatchW: srcSize, srcPatchH: srcSize, srcOriginX, srcOriginY,
      };
    });

    // Start from a perturbed estimate (off by ~2.5 px and 0.1 deg) and verify full-res refinement snaps under 0.25 px.
    const perturbed: SimilarityTransform = {
      a: trueT.a + 0.0005,
      b: trueT.b - 0.0008,
      tx: trueT.tx - 2.3,
      ty: trueT.ty + 1.9,
    };
    const refined = refineOnFullResPatches(patches, perturbed, 0.9, -0.02, fullW, fullH, fullW, fullH, 10);
    for (const [px, py] of [[600, 400], [5400, 400], [600, 3600], [5400, 3600]] as const) {
      const exp = applySimilarity(trueT, px, py, fullW, fullH, fullW, fullH);
      const got = applySimilarity(refined.transform, px, py, fullW, fullH, fullW, fullH);
      expect(Math.hypot(got.u - exp.u, got.v - exp.v)).toBeLessThan(0.25);
    }
  });

  it('aligns mixed-resolution shots with wider tilt to sub-pixel precision', () => {
    const refW = 600;
    const refH = 400;
    const srcW = 300;
    const srcH = 200;
    const ref = makeTexturedScene(refW, refH, 0.9);
    const angle = (-7.5 * Math.PI) / 180;
    const baseRatio = srcW / refW; // 0.5x pixel size
    const trueTransform: SimilarityTransform = {
      a: baseRatio * 1.03 * Math.cos(angle),
      b: baseRatio * 1.03 * Math.sin(angle),
      tx: 6,
      ty: -4,
    };
    // Forward-sample into the smaller srcW x srcH frame.
    const det = trueTransform.a * trueTransform.a + trueTransform.b * trueTransform.b;
    const ia = trueTransform.a / det;
    const ib = -trueTransform.b / det;
    const srcData = new Float32Array(srcW * srcH);
    for (let v = 0; v < srcH; v += 1) {
      const dv = v - srcH * 0.5 - trueTransform.ty;
      for (let u = 0; u < srcW; u += 1) {
        const du = u - srcW * 0.5 - trueTransform.tx;
        const x = ia * du - ib * dv + refW * 0.5;
        const y = ib * du + ia * dv + refH * 0.5;
        let val = 0.5;
        if (x >= 0 && y >= 0 && x < refW - 1 && y < refH - 1) {
          const x0 = Math.floor(x);
          const y0 = Math.floor(y);
          const fx = x - x0;
          const fy = y - y0;
          const i00 = y0 * refW + x0;
          val = (ref.data[i00]! * (1 - fx) + ref.data[i00 + 1]! * fx) * (1 - fy)
            + (ref.data[i00 + refW]! * (1 - fx) + ref.data[i00 + refW + 1]! * fx) * fy;
        }
        srcData[v * srcW + u] = val;
      }
    }
    const result = alignGrayImages(ref, { data: srcData, width: srcW, height: srcH });
    expect(result.verification.sameScene).toBe(true);
    for (const [px, py] of [[refW * 0.2, refH * 0.2], [refW * 0.8, refH * 0.8]] as const) {
      const expected = applySimilarity(trueTransform, px, py, refW, refH, srcW, srcH);
      const actual = applySimilarity(result.transform, px, py, refW, refH, srcW, srcH);
      expect(Math.hypot(actual.u - expected.u, actual.v - expected.v)).toBeLessThan(0.5);
    }
  });

  it('honestly flags two unrelated scenes as not the same scene', () => {
    const makeRandomBlocks = (w: number, h: number, seed: number): GrayImage => {
      let s = seed >>> 0;
      const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0xffffffff; };
      const data = new Float32Array(w * h).fill(0.5);
      for (let i = 0; i < 45; i += 1) {
        const x0 = Math.floor(next() * (w - 20));
        const y0 = Math.floor(next() * (h - 20));
        const bw = 14 + Math.floor(next() * 55);
        const bh = 14 + Math.floor(next() * 55);
        const val = 0.08 + next() * 0.84;
        for (let y = y0; y < Math.min(h, y0 + bh); y += 1) {
          for (let x = x0; x < Math.min(w, x0 + bw); x += 1) data[y * w + x] = val;
        }
      }
      return { data, width: w, height: h };
    };
    const sceneA = makeRandomBlocks(320, 240, 12345);
    const sceneB = makeRandomBlocks(320, 240, 987654);
    const result = alignGrayImages(sceneA, sceneB);
    expect(result.verification.sameScene).toBe(false);
  });

  it('scores a sharp well-exposed photo above a blurred one', () => {
    const sharp = makeTexturedScene(200, 150, 1.1);
    const blurredData = new Float32Array(sharp.data.length);
    for (let y = 1; y < 149; y += 1) {
      for (let x = 1; x < 199; x += 1) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) s += sharp.data[(y + dy) * 200 + (x + dx)]!;
        }
        blurredData[y * 200 + x] = s / 9;
      }
    }
    expect(scoreShotQuality(sharp)).toBeGreaterThan(scoreShotQuality({ data: blurredData, width: 200, height: 150 }));
  });
});
