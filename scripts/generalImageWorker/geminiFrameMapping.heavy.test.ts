import { describe, expect, it } from 'vitest';
import { createGeminiFrameMapping, mapGeminiFullFrame, prepareGeminiFullFrame, registerGeminiCarrierFrame } from './geminiFrameMapping';
import { alignCandidateToSourceOutsideMask } from '@/lib/automation/generalImage/pixelLock';
import { composePaidCarrierResult } from './composePaidCarrierResult';


describe('Gemini full-frame mapping', () => {

  describe('global translation and scale registration', () => {
    const rw = 200, rh = 160;
    // Rich non-periodic exterior pattern + masked interior rectangle [60..140, 48..112].
    const regSource = new Uint8Array(rw * rh * 4);
    const regMask = new Uint8Array(rw * rh * 4);
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const off = (y * rw + x) * 4;
        const inMask = x >= 60 && x < 140 && y >= 48 && y < 112;
        if (inMask) {
          regSource.set([50, 55, 65, 255], off);
          regMask.set([255, 255, 255, 255], off);
        } else {
          const grid = ((x % 17 < 4) ? 190 : 55) + ((y % 13 < 3) ? 45 : 0);
          const diag = ((x * 3 + y * 5) % 29 < 6) ? 180 : 70;
          const b = Math.min(255, Math.round(0.5 * grid + 0.5 * diag));
          regSource.set([Math.min(255, grid), Math.min(255, diag), b, 255], off);
        }
      }
    }
    const regEdited = new Uint8Array(regSource);
    for (let y = 48; y < 112; y++) {
      for (let x = 60; x < 140; x++) {
        regEdited.set([20, 90, 195, 255], (y * rw + x) * 4);
      }
    }

    it('recovers regional shifts and scales on sparse-sector studio-white and periodic crops while rejecting rotated or overscaled replies', () => {
      const size = 512;
      const mapping = createGeminiFrameMapping(size, size, 1024, 1024)!;
      const transformCarrier = (prep: Uint8Array, dx: number, dy: number, sx: number, sy: number, angleDeg = 0): Uint8Array => {
        const out = new Uint8Array(1024 * 1024 * 4);
        const cx = 511.5, cy = 511.5;
        const rad = (angleDeg * Math.PI) / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
          const rx = (x - cx) / sx, ry = (y - cy) / sy;
          const gx = cx + rx * cos - ry * sin - dx * 2;
          const gy = cy + rx * sin + ry * cos - dy * 2;
          const kx = Math.max(0, Math.min(1023, gx)), ky = Math.max(0, Math.min(1023, gy));
          const x0 = Math.floor(kx), x1 = Math.min(1023, x0 + 1), fx = kx - x0;
          const y0 = Math.floor(ky), y1 = Math.min(1023, y0 + 1), fy = ky - y0;
          const a = (y0 * 1024 + x0) * 4, b = (y0 * 1024 + x1) * 4, c = (y1 * 1024 + x0) * 4, d = (y1 * 1024 + x1) * 4;
          const dst = (y * 1024 + x) * 4;
          for (let ch = 0; ch < 3; ch++) {
            out[dst + ch] = Math.round(
              prep[a + ch]! * (1 - fx) * (1 - fy) + prep[b + ch]! * fx * (1 - fy)
              + prep[c + ch]! * (1 - fx) * fy + prep[d + ch]! * fx * fy,
            );
          }
          out[dst + 3] = 255;
        }
        return out;
      };

      // Scene 1: studio-white crop with crisp left cabinet column, top bar, and thin crossing rail in sparse right sector.
      const studio = new Uint8Array(size * size * 4).fill(255);
      const studioMask = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const at = (y * size + x) * 4;
        if (x < 118) {
          const seam = x === 115 || x === 116 || y % 128 < 2 ? 120 : 196;
          const louver = x >= 36 && x < 92 && (y % 128) >= 34 && (y % 128) < 92 && (y % 12) < 3 ? 148 : seam;
          studio.set([louver, louver - 14, louver - 32, 255], at);
        } else if (y < 52 && y >= 42) {
          const bar = 90 + Math.abs(y - 47) * 18;
          studio.set([bar, bar, bar, 255], at);
        } else if (y >= 253 && y <= 258 && x >= 118 && x < 378) {
          const seam = (x % 32) < 2 ? 108 : 72;
          studio.set([seam, seam + 2, seam + 6, 255], at);
        } else if (x >= 374 && x <= 378 && y >= 210 && y <= 300) {
          studio.set([76, 78, 82, 255], at);
        }
        if (x >= 220 && x < 286 && y >= 252 && y < 261) studioMask[at + 3] = 255;
      }
      const studioPrep = prepareGeminiFullFrame(studio, mapping);
      const studioRef = mapGeminiFullFrame(studioPrep, mapping);

      let reached = 0, recovered = 0, adversarialRejected = 0;
      for (const [dx, dy, sx, sy] of [
        [1.5, 1.0, 1.0, 1.0],
        [3.5, 2.5, 1.0, 1.0],
        [0, 0, 1.015, 1.015],
        [2.0, 1.0, 1.02, 1.02],
        [-1.5, 2.5, 1.025, 0.985],
      ] as const) {
        reached++;
        const cand = transformCarrier(studioPrep, dx, dy, sx, sy);
        const reg = registerGeminiCarrierFrame({
          candidate: cand, candidateWidth: 1024, candidateHeight: 1024,
          reference: studioRef, mask: studioMask, targetWidth: size, targetHeight: size, mapping, requireFarAgreement: true,
        });
        expect(reg.reRegistered).toBe(true);
        expect(reg.lossAfter).toBeLessThan(3);
        expect(Math.abs(reg.shiftX - dx)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(reg.shiftY - dy)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(reg.scaleX - sx)).toBeLessThanOrEqual(0.005);
        expect(Math.abs(reg.scaleY - sy)).toBeLessThanOrEqual(0.005);
        expect(alignCandidateToSourceOutsideMask(studioRef, reg.pixels, studioMask, size, size, 0).ok).toBe(true);
        recovered++;
      }

      // Truly misaligned adversaries (rotation and out-of-range zoom) must still fail closed.
      for (const cand of [
        transformCarrier(studioPrep, 0, 0, 1, 1, 2.5),
        transformCarrier(studioPrep, 0, 0, 1.08, 1.08, 0),
        transformCarrier(studioPrep, 30, -28, 1, 1, 0),
      ]) {
        const reg = registerGeminiCarrierFrame({
          candidate: cand, candidateWidth: 1024, candidateHeight: 1024,
          reference: studioRef, mask: studioMask, targetWidth: size, targetHeight: size, mapping, requireFarAgreement: true,
        });
        expect(reg.reRegistered).toBe(false);
        expect(reg.lossAfter).toBeGreaterThan(10);
        adversarialRejected++;
      }

      // Scene 2: periodic vertical grid (mailbox columns) must not alias onto +24 px periodic columns.
      const periodic = new Uint8Array(size * size * 4);
      const periodicMask = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const at = (y * size + x) * 4;
        const colEdge = x % 24 < 3;
        const rowEdge = y % 72 < 3;
        const badge = (Math.abs(x - 140) < 12 && Math.abs(y - 120) < 8) || (Math.abs(x - 360) < 12 && Math.abs(y - 380) < 8);
        const v = badge ? 42 : colEdge || rowEdge ? 58 : 184 + ((x + y) % 7) - 3;
        periodic.set([v, v, v, 255], at);
        if (x >= 210 && x < 305 && y >= 248 && y < 264) periodicMask[at + 3] = 255;
      }
      const periodicPrep = prepareGeminiFullFrame(periodic, mapping);
      const periodicRef = mapGeminiFullFrame(periodicPrep, mapping);
      const periodicReg = registerGeminiCarrierFrame({
        candidate: transformCarrier(periodicPrep, 2, 1, 1.02, 1.02),
        candidateWidth: 1024, candidateHeight: 1024,
        reference: periodicRef, mask: periodicMask, targetWidth: size, targetHeight: size, mapping, requireFarAgreement: true,
      });
      reached++;
      expect(periodicReg.reRegistered).toBe(true);
      expect(periodicReg.lossAfter).toBeLessThan(3);
      expect(Math.abs(periodicReg.shiftX - 2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(periodicReg.shiftY - 1)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(periodicReg.scaleX - 1.02)).toBeLessThanOrEqual(0.005);
      expect(Math.abs(periodicReg.scaleY - 1.02)).toBeLessThanOrEqual(0.005);
      recovered++;

      // Aligned reply remains byte-identical.
      const aligned = registerGeminiCarrierFrame({
        candidate: studioPrep, candidateWidth: 1024, candidateHeight: 1024,
        reference: studioRef, mask: studioMask, targetWidth: size, targetHeight: size, mapping, requireFarAgreement: true,
      });
      expect(aligned.reRegistered).toBe(false);
      console.info('regional multi-scale registration', { reached, recovered, adversarialRejected });
      expect(recovered).toBe(reached);
      expect(adversarialRejected).toBe(3);
    });
  });
});

describe('geminiFrameMapping.studioWhite', () => {
  const width = 320, height = 256;
  const mask = new Uint8Array(width * height * 4);
  for (let y = 40; y < 216; y++) for (let x = 50; x < 270; x++) {
    // A protected hardware island inside the edit and a one-pixel strip on its border.
    if (!(x >= 222 && x < 229 && y >= 88 && y < 96) && x !== 83) mask[(y * width + x) * 4 + 3] = 255;
  }
  const clamp = (value: number) => Math.max(0, Math.min(1, value));

  function render(dx = 0, dy = 0, scaleX = 1, scaleY = 1, angle = 0, edited = false, otherScene = false): Uint8Array {
    const result = new Uint8Array(width * height * 4);
    const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const u = (x - 159.5 - dx) / scaleX, v = (y - 127.5 - dy) / scaleY;
      const sx = u * cos + v * sin + 159.5, sy = v * cos - u * sin + 127.5;
      const edge = Math.min(sx - 42, 277 - sx, sy - 32, 223 - sy) - (otherScene ? 13 : 0);
      const steel = 120 + 18 * Math.sin(sx / 7 + sy / 13) + 11 * Math.cos(sx / 11 - sy / 4);
      const rim = steel + 34 * clamp((8 - edge) / 3);
      const plate = rim + 10 * clamp((edge - 6) / 3);
      const edit = edited && sx > 118 && sx < 208 && sy > 108 && sy < 158 ? 12 : 0;
      const index = (y * width + x) * 4;
      const coverage = clamp((edge + 1.5) / 3);
      result.set([0, 5, 10].map(channel => Math.round(255 + coverage * (plate + edit + channel - 255))).concat(255), index);
    }
    return result;
  }

  const source = render();
  function register(candidate: Uint8Array, reference = source) {
    return registerGeminiCarrierFrame({
      candidate, reference, mask, mapping: null, requireFarAgreement: true,
      candidateWidth: width, candidateHeight: height, targetWidth: width, targetHeight: height,
    });
  }

  function compose(frame: Uint8Array, carrierRegistration?: ReturnType<typeof register>) {
    return composePaidCarrierResult({ frame, source, mask, width, height, regionalPatch: true, fullFrame: true,
      target: { source, mask, width, height }, focus: null, targetRects: null, gateMode: 'off',
      prompt: 'Change the surface tone inside the marked area.', carrierRegistration });
  }

  it('recovers narrow studio-white rims with independent axis scaling and large translations', () => {
    const cases = [
      [-18, -18], [-18, -5], [-18, 6], [-18, 18], [-12, -16],
      [-12, 14], [-6, -18], [-6, 18], [-3, 2], [0, -12],
      [0, 0], [0, 12], [4, -8], [6, -18], [6, 18],
      [12, -14], [12, 16], [18, -18], [18, 5], [18, 18],
    ] as const;
    let reached = 0, recovered = 0, worstTexturedMeanResidual = 0;
    for (const [dx, dy] of cases) {
      const fit = register(render(dx, dy, 0.96, 1.03));
      if (fit.anchorCount > 0) reached++;
      if (!fit.reRegistered || Math.abs(fit.shiftX - dx) > 0.5 || Math.abs(fit.shiftY - dy) > 0.5
        || Math.abs(fit.scaleX - 0.96) > 0.004 || Math.abs(fit.scaleY - 1.03) > 0.004) continue;
      const aligned = alignCandidateToSourceOutsideMask(source, fit.pixels, mask, width, height, 0);
      if (!aligned.ok) continue;
      worstTexturedMeanResidual = Math.max(worstTexturedMeanResidual, aligned.texturedMeanResidual);
      recovered++;
    }
    console.info('registerGeminiCarrierFrame studio-white', { reached, triggered: recovered, worstTexturedMeanResidual });
    expect(reached).toBe(cases.length);
    expect(recovered / cases.length).toBeGreaterThanOrEqual(0.95);
    expect(worstTexturedMeanResidual).toBeLessThanOrEqual(6);
  });

  it('refuses rotated and mismatched scenes through composition', () => {
    const replies = [render(11, -17, 0.96, 1.03, 2), render(-10, 12, 1, 1, -2), render(0, 0, 1, 1, 5),
      render(0, 0, 1, 1, 0, false, true)];
    let reached = 0, adversarialRejected = 0;
    for (const reply of replies) {
      const fit = register(reply);
      if (fit.anchorCount > 0) reached++;
      expect(fit.reRegistered).toBe(false);
      expect(() => compose(fit.pixels, fit)).toThrow(expect.objectContaining({ reason: 'misaligned-candidate' }));
      adversarialRejected++;
    }
    console.info('composePaidCarrierResult studio-white adversaries', { reached, adversarialRejected });
    expect(adversarialRejected).toBe(replies.length);
  });
});
