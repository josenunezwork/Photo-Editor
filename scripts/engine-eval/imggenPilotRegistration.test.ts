import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  decodePilotCandidateImage,
  estimatePhotoNoiseFloor,
  registerGeneratedCandidateToCrop,
} from './imggenPilotRegistration';

function makeRichTestScene(width: number, height: number, noiseAmp = 0): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      // Non-periodic structural landmarks: rails, panel gradient, circles, diagonal bevels.
      const baseR = 115 + Math.round(0.14 * x + 0.09 * y);
      const baseG = 122 + Math.round(0.08 * x + 0.13 * y);
      const baseB = 134 + Math.round(0.11 * x - 0.05 * y);
      const vRail = Math.abs(x - Math.round(width * 0.22)) <= 2 || Math.abs(x - Math.round(width * 0.78)) <= 2 ? -55 : 0;
      const hRail = Math.abs(y - Math.round(height * 0.24)) <= 2 || Math.abs(y - Math.round(height * 0.81)) <= 2 ? -48 : 0;
      const rivet1 = (x - Math.round(width * 0.18)) ** 2 + (y - Math.round(height * 0.65)) ** 2 <= 100 ? 60 : 0;
      const rivet2 = (x - Math.round(width * 0.82)) ** 2 + (y - Math.round(height * 0.3)) ** 2 <= 144 ? -65 : 0;
      const plaque = x >= Math.round(width * 0.62) && x < Math.round(width * 0.86)
        && y >= Math.round(height * 0.66) && y < Math.round(height * 0.76) ? 45 : 0;
      // Deterministic pseudo-Gaussian noise when requested.
      let noise = 0;
      if (noiseAmp > 0) {
        const h1 = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const h2 = Math.sin(x * 39.346 + y * 11.135) * 24634.6345;
        const u1 = h1 - Math.floor(h1);
        const u2 = h2 - Math.floor(h2);
        noise = Math.round(((u1 + u2 - 1) * 1.732) * noiseAmp);
      }
      data[p] = Math.max(0, Math.min(255, baseR + vRail + hRail + rivet1 + rivet2 + plaque + noise));
      data[p + 1] = Math.max(0, Math.min(255, baseG + vRail + hRail + rivet1 + rivet2 - Math.round(plaque * 0.5) + noise));
      data[p + 2] = Math.max(0, Math.min(255, baseB + vRail + hRail - Math.round(rivet1 * 0.4) + rivet2 + noise));
      data[p + 3] = 255;
    }
  }
  return data;
}

function makeCenterMask(width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height * 4);
  const x0 = Math.round(width * 0.36);
  const x1 = Math.round(width * 0.6);
  const y0 = Math.round(height * 0.38);
  const y1 = Math.round(height * 0.6);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const p = (y * width + x) * 4;
      mask[p] = 255;
      mask[p + 1] = 255;
      mask[p + 2] = 255;
      mask[p + 3] = 255;
    }
  }
  return mask;
}

function paintInsideMask(rgba: Uint8Array, mask: Uint8Array, r: number, g: number, b: number): Uint8Array {
  const out = rgba.slice();
  for (let i = 0; i < out.length; i += 4) {
    if (mask[i + 3]! > 0) {
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
    }
  }
  return out;
}

/**
 * Generates a synthetic provider return of size `(outW, outH)` produced by taking a sub-window
 * or shifted/scaled view of `edited` (`srcW x srcH`) so `cand(kx, ky)` corresponds to source
 * `tx = cx + (mx - cx - dx) / scaleX` where `mx = (kx + 0.5) * srcW / outW - 0.5`.
 */
function synthesizeProviderOutput(input: Readonly<{
  edited: Uint8Array;
  srcW: number;
  srcH: number;
  outW: number;
  outH: number;
  shiftX?: number;
  shiftY?: number;
  scaleX?: number;
  scaleY?: number;
  rotateDeg?: number;
  toneBias?: readonly [number, number, number];
  noiseAmp?: number;
}>): Uint8Array {
  const { edited, srcW, srcH, outW, outH } = input;
  const shiftX = input.shiftX ?? 0;
  const shiftY = input.shiftY ?? 0;
  const scaleX = input.scaleX ?? 1;
  const scaleY = input.scaleY ?? 1;
  const rad = ((input.rotateDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const bias = input.toneBias ?? [0, 0, 0];
  const noiseAmp = input.noiseAmp ?? 0;

  const out = new Uint8Array(outW * outH * 4);
  const cx = (srcW - 1) / 2;
  const cy = (srcH - 1) / 2;
  for (let ky = 0; ky < outH; ky += 1) {
    const my = ((ky + 0.5) * srcH) / outH - 0.5;
    for (let kx = 0; kx < outW; kx += 1) {
      const mx = ((kx + 0.5) * srcW) / outW - 0.5;
      const ux = (mx - cx - shiftX) / scaleX;
      const uy = (my - cy - shiftY) / scaleY;
      const tx = cx + ux * cos - uy * sin;
      const ty = cy + ux * sin + uy * cos;
      const sx = Math.max(0, Math.min(srcW - 1, tx));
      const sy = Math.max(0, Math.min(srcH - 1, ty));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y0 = Math.floor(sy);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const a = (y0 * srcW + x0) * 4;
      const b = (y0 * srcW + x1) * 4;
      const c = (y1 * srcW + x0) * 4;
      const d = (y1 * srcW + x1) * 4;
      const dst = (ky * outW + kx) * 4;
      let noise = 0;
      if (noiseAmp > 0) {
        const h1 = Math.sin(kx * 17.13 + ky * 91.77 + 3.1) * 19371.13;
        const h2 = Math.sin(kx * 53.71 + ky * 29.43 + 7.7) * 31987.41;
        noise = Math.round(((h1 - Math.floor(h1)) + (h2 - Math.floor(h2)) - 1) * 1.732 * noiseAmp);
      }
      for (let ch = 0; ch < 3; ch += 1) {
        const v = (1 - fx) * (1 - fy) * edited[a + ch]!
          + fx * (1 - fy) * edited[b + ch]!
          + (1 - fx) * fy * edited[c + ch]!
          + fx * fy * edited[d + ch]!
          + bias[ch]! + noise;
        out[dst + ch] = Math.max(0, Math.min(255, Math.round(v)));
      }
      out[dst + 3] = 255;
    }
  }
  return out;
}

describe('imggenPilotRegistration', () => {
  it('decodes JPEG and PNG candidates at arbitrary returned sizes and rejects corrupt geometry', async () => {
    const raw = makeRichTestScene(320, 240);
    const jpegBytes = jpeg.encode({ width: 320, height: 240, data: Buffer.from(raw) }, 90).data;
    const decodedJpeg = await decodePilotCandidateImage(new Uint8Array(jpegBytes), 'image/jpeg');
    expect(decodedJpeg.width).toBe(320);
    expect(decodedJpeg.height).toBe(240);
    expect(decodedJpeg.data.length).toBe(320 * 240 * 4);

    const pngBytes = encodeRgba8Png({ width: 320, height: 240, data: raw });
    const decodedPng = await decodePilotCandidateImage(pngBytes, 'image/png');
    expect(decodedPng.width).toBe(320);
    expect(decodedPng.height).toBe(240);

    await expect(decodePilotCandidateImage(new Uint8Array([0, 1, 2, 3]), 'image/jpeg')).rejects.toThrow(/JPEG/u);
  });

  it('passes already-aligned carrier outputs through without re-registering', () => {
    const w = 256;
    const h = 256;
    const ref = makeRichTestScene(w, h);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(ref, mask, 145, 150, 156);
    const carrier = synthesizeProviderOutput({ edited, srcW: w, srcH: h, outW: 512, outH: 512 });

    const reg = registerGeneratedCandidateToCrop({
      candidate: carrier,
      candidateWidth: 512,
      candidateHeight: 512,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
      expectedCarrierWidth: 512,
      expectedCarrierHeight: 512,
    });

    expect(reg.ok).toBe(true);
    expect(reg.metrics.reRegistered).toBe(false);
    expect(reg.metrics.shiftX).toBe(0);
    expect(reg.metrics.shiftY).toBe(0);
    expect(reg.metrics.scaleX).toBe(1);
    expect(reg.metrics.scaleY).toBe(1);
  });

  it('recovers a large translation shift beyond legacy 16 px limits with tone drift', () => {
    const w = 256;
    const h = 256;
    const ref = makeRichTestScene(w, h);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(ref, mask, 152, 156, 160);
    const shifted = synthesizeProviderOutput({
      edited,
      srcW: w,
      srcH: h,
      outW: 512,
      outH: 512,
      shiftX: 20,
      shiftY: -16,
      toneBias: [4, -3, 2],
    });

    const reg = registerGeneratedCandidateToCrop({
      candidate: shifted,
      candidateWidth: 512,
      candidateHeight: 512,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
      expectedCarrierWidth: 512,
      expectedCarrierHeight: 512,
    });

    expect(reg.ok).toBe(true);
    expect(reg.metrics.reRegistered).toBe(true);
    expect(Math.abs(reg.metrics.shiftX - 20)).toBeLessThanOrEqual(0.75);
    expect(Math.abs(reg.metrics.shiftY - (-16))).toBeLessThanOrEqual(0.75);
    expect(reg.metrics.contextResidual).toBeLessThan(3);
    expect(reg.metrics.ncc).toBeGreaterThan(0.97);
    expect(reg.pixels).not.toBeNull();
  });

  it('registers a rescaled candidate returned at a different resolution and aspect ratio', () => {
    const w = 320;
    const h = 240;
    const ref = makeRichTestScene(w, h);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(ref, mask, 150, 154, 158);
    // Provider returned 512x512 (1:1) by center-cropping the 4:3 crop horizontally and shifting slightly.
    const aspectCropped = synthesizeProviderOutput({
      edited,
      srcW: w,
      srcH: h,
      outW: 512,
      outH: 512,
      scaleX: w / h,
      scaleY: 1,
      shiftX: -6,
      shiftY: 4,
    });

    const reg = registerGeneratedCandidateToCrop({
      candidate: aspectCropped,
      candidateWidth: 512,
      candidateHeight: 512,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
      expectedCarrierWidth: 1200,
      expectedCarrierHeight: 896,
    });

    expect(reg.ok).toBe(true);
    expect(reg.metrics.reRegistered).toBe(true);
    expect(Math.abs(reg.metrics.scaleX - w / h)).toBeLessThan(0.03);
    expect(Math.abs(reg.metrics.scaleY - 1)).toBeLessThan(0.03);
    expect(Math.abs(reg.metrics.shiftX - (-6))).toBeLessThan(1.5);
    expect(Math.abs(reg.metrics.shiftY - 4)).toBeLessThan(1.5);
    expect(reg.metrics.contextResidual).toBeLessThan(4);
  });

  it('registers a slightly cropped and zoomed-in off-center response (14% zoom + shift)', () => {
    const w = 256;
    const h = 256;
    const ref = makeRichTestScene(w, h);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(ref, mask, 148, 152, 160);
    // Sub-crop [18, 242) x [10, 234) (224x224) resized to 384x384 => scale = 256/224 = 1.1429.
    const cropScale = 256 / 224;
    const cropShiftX = (128 - 18) * cropScale - 128;
    const cropShiftY = (128 - 10) * cropScale - 128;
    const cropped = synthesizeProviderOutput({
      edited,
      srcW: w,
      srcH: h,
      outW: 384,
      outH: 384,
      scaleX: cropScale,
      scaleY: cropScale,
      shiftX: cropShiftX,
      shiftY: cropShiftY,
    });

    const reg = registerGeneratedCandidateToCrop({
      candidate: cropped,
      candidateWidth: 384,
      candidateHeight: 384,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
      expectedCarrierWidth: 1024,
      expectedCarrierHeight: 1024,
    });

    expect(reg.ok).toBe(true);
    expect(reg.metrics.reRegistered).toBe(true);
    expect(Math.abs(reg.metrics.scaleX - cropScale)).toBeLessThan(0.02);
    expect(Math.abs(reg.metrics.scaleY - cropScale)).toBeLessThan(0.02);
    expect(Math.abs(reg.metrics.shiftX - cropShiftX)).toBeLessThan(1.5);
    expect(Math.abs(reg.metrics.shiftY - cropShiftY)).toBeLessThan(1.5);
    expect(reg.metrics.contextResidual).toBeLessThan(4);
  });

  it('scales rejection ceiling with the photo noise floor so noisy photos survive realistic JPEG noise', () => {
    const w = 256;
    const h = 256;
    const noisyRef = makeRichTestScene(w, h, 8);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(noisyRef, mask, 140, 144, 150);
    const noisyCandidate = synthesizeProviderOutput({
      edited,
      srcW: w,
      srcH: h,
      outW: 512,
      outH: 512,
      shiftX: 8,
      shiftY: -6,
      noiseAmp: 7,
    });

    const dist = new Uint8Array(w * h).fill(4);
    const estSigma = estimatePhotoNoiseFloor(noisyRef, dist, w, h, 3);
    expect(estSigma).toBeGreaterThan(4);

    const reg = registerGeneratedCandidateToCrop({
      candidate: noisyCandidate,
      candidateWidth: 512,
      candidateHeight: 512,
      reference: noisyRef,
      mask,
      targetWidth: w,
      targetHeight: h,
    });

    expect(reg.ok).toBe(true);
    expect(reg.metrics.noiseFloorSigma).toBeGreaterThan(4);
    expect(reg.metrics.noiseFloorContextCeiling).toBeGreaterThan(18);
  });

  it('rejects genuinely misaligned candidates (rotated, unrelated scene, or mask cropped out of bounds)', () => {
    const w = 256;
    const h = 256;
    const ref = makeRichTestScene(w, h);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(ref, mask, 145, 148, 152);

    // 1. Rotated 14 degrees.
    const rotated = synthesizeProviderOutput({
      edited,
      srcW: w,
      srcH: h,
      outW: 256,
      outH: 256,
      rotateDeg: 14,
    });
    const rotReg = registerGeneratedCandidateToCrop({
      candidate: rotated,
      candidateWidth: 256,
      candidateHeight: 256,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
    });
    expect(rotReg.ok).toBe(false);
    expect(rotReg.reason).toBe('misaligned-candidate');

    // 2. Completely unrelated image (inverted / checkerboard).
    const wrong = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = (y * w + x) * 4;
        const c = ((x >> 3) + (y >> 3)) % 2 === 0 ? 30 : 220;
        wrong[p] = c;
        wrong[p + 1] = 255 - c;
        wrong[p + 2] = c;
        wrong[p + 3] = 255;
      }
    }
    const wrongReg = registerGeneratedCandidateToCrop({
      candidate: wrong,
      candidateWidth: w,
      candidateHeight: h,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
    });
    expect(wrongReg.ok).toBe(false);
    expect(wrongReg.reason).toBe('misaligned-candidate');

    // 3. Cropped so that an edge-adjacent editable mask is cut out of bounds.
    const edgeMask = new Uint8Array(w * h * 4);
    for (let y = 10; y < 70; y += 1) {
      for (let x = 10; x < 70; x += 1) {
        const p = (y * w + x) * 4;
        edgeMask[p] = 255;
        edgeMask[p + 1] = 255;
        edgeMask[p + 2] = 255;
        edgeMask[p + 3] = 255;
      }
    }
    const edgeCropScale = 256 / 210;
    const edgeCropShiftX = (128 - 30) * edgeCropScale - 128;
    const edgeCropShiftY = (128 - 30) * edgeCropScale - 128;
    const clippedMaskCand = synthesizeProviderOutput({
      edited: ref,
      srcW: w,
      srcH: h,
      outW: 256,
      outH: 256,
      scaleX: edgeCropScale,
      scaleY: edgeCropScale,
      shiftX: edgeCropShiftX,
      shiftY: edgeCropShiftY,
    });
    const clippedReg = registerGeneratedCandidateToCrop({
      candidate: clippedMaskCand,
      candidateWidth: 256,
      candidateHeight: 256,
      reference: ref,
      mask: edgeMask,
      targetWidth: w,
      targetHeight: h,
    });
    expect(clippedReg.ok).toBe(false);
    expect(clippedReg.reason).toBe('misaligned-candidate');
    expect(clippedReg.metrics.maskInBounds).toBe(false);
  });

  it('survives a real JPEG-compressed, stretched-aspect, slightly shifted response', async () => {
    const w = 320;
    const h = 240;
    const ref = makeRichTestScene(w, h);
    const mask = makeCenterMask(w, h);
    const edited = paintInsideMask(ref, mask, 155, 160, 166);
    const stretched = synthesizeProviderOutput({
      edited,
      srcW: w,
      srcH: h,
      outW: 512,
      outH: 512,
      scaleX: 1,
      scaleY: 1,
      shiftX: 11,
      shiftY: -9,
      toneBias: [3, 2, -2],
    });
    const jpegBytes = new Uint8Array(jpeg.encode({ width: 512, height: 512, data: Buffer.from(stretched) }, 85).data);
    const decoded = await decodePilotCandidateImage(jpegBytes, 'image/jpeg');

    const reg = registerGeneratedCandidateToCrop({
      candidate: decoded.data,
      candidateWidth: decoded.width,
      candidateHeight: decoded.height,
      reference: ref,
      mask,
      targetWidth: w,
      targetHeight: h,
      expectedCarrierWidth: 1200,
      expectedCarrierHeight: 896,
    });

    expect(reg.ok).toBe(true);
    expect(reg.metrics.reRegistered).toBe(true);
    expect(Math.abs(reg.metrics.shiftX - 11)).toBeLessThan(1.5);
    expect(Math.abs(reg.metrics.shiftY - (-9))).toBeLessThan(1.5);
    expect(reg.metrics.contextResidual).toBeLessThan(6);
  });
});
