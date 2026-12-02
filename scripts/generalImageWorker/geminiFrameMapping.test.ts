import { describe, expect, it } from 'vitest';
import { createGeminiFrameMapping, GEMINI_FOCUS_WINDOW_LIMITS, GEMINI_REGISTRATION_LIMITS, geminiFrameMappingMeasurements, geminiPasteWeights, mapGeminiFullFrame, pasteGeminiFullFrame, planGeminiFocusWindow, prepareGeminiFullFrame, registerGeminiCarrierFrame, restoreGeminiFullFrame } from './geminiFrameMapping';
import { alignCandidateToSourceOutsideMask } from '@/lib/automation/generalImage/pixelLock';

const width = 37, height = 29, mapping = createGeminiFrameMapping(width, height, 64, 48)!;
let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256;
const source = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 && index % 20 === 3 ? 0 : random());
const mask = Uint8Array.from({ length: source.length }, (_, index) => index % 4 === 3 ? (index >> 2) % 3 === 0 ? 0 : random() : 0);
const carrier = Uint8Array.from({ length: 64 * 48 * 4 }, (_, index) => index % 4 === 3 ? 255 : random());

describe('Gemini full-frame mapping', () => {
  it('restores exactly as the mapped frame pasted under native permission', () => {
    const mapped = mapGeminiFullFrame(carrier, mapping);
    expect(mapped.length).toBe(source.length);
    for (const permission of [mask, null]) expect(Buffer.from(restoreGeminiFullFrame(carrier, source, permission, mapping)).equals(Buffer.from(pasteGeminiFullFrame(mapped, source, permission, width, height)))).toBe(true);
  });
  it('never writes outside permission or under source alpha zero, and never replaces alpha', () => {
    const restored = pasteGeminiFullFrame(mapGeminiFullFrame(carrier, mapping), source, mask, width, height);
    for (let offset = 0; offset < source.length; offset += 4) {
      if (source[offset + 3] === 0 || mask[offset + 3] === 0) expect(Array.from(restored.subarray(offset, offset + 4))).toEqual(Array.from(source.subarray(offset, offset + 4)));
      expect(restored[offset + 3]).toBe(source[offset + 3]);
    }
  });
  it('rejects mismatched frames and unadmitted mappings', () => {
    expect(() => pasteGeminiFullFrame(new Uint8Array(4), source, mask, width, height)).toThrow('dimensions');
    expect(() => mapGeminiFullFrame(carrier, { ...mapping, offsetX: 0 })).toThrow('not admitted');
  });
  it('reports only independent mapping measurements', () => {
    expect(geminiFrameMappingMeasurements(mapping)).toEqual({ frameMappingVersion: 1, sourceToCarrierScaleX: 64 / 37, sourceToCarrierScaleY: 48 / 29, carrierSourceX: 0, carrierSourceY: 0, carrierSourceAreaFraction: 1, transportResampled: 1 });
  });
  describe('feathered paste', () => {
    // A 20x12 frame with an opaque 0/255 source, an edit of 255 everywhere and a mask covering x 0..13 (touching the left,
    // top and bottom frame edges), so the only mask edge is the vertical one between x 13 and x 14.
    const w = 20, h = 12;
    const base = Uint8Array.from({ length: w * h * 4 }, (_, index) => index % 4 === 3 ? (index >> 2) % w === 3 && (index >> 2) < w ? 0 : 200 : 30);
    const edit = new Uint8Array(w * h * 4).fill(255);
    const permission = Uint8Array.from({ length: w * h * 4 }, (_, index) => index % 4 === 3 && (index >> 2) % w <= 13 ? 255 : 0);
    const at = (bytes: Uint8Array, x: number, y: number) => Array.from(bytes.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
    it('ramps over 2 px inside the mask edge and copies fully beyond it', () => {
      const out = pasteGeminiFullFrame(edit, base, permission, w, h);
      const ramp = (weight: number) => Math.round(30 + weight * (255 - 30));
      expect(at(out, 13, 6)).toEqual([ramp(1 / 3), ramp(1 / 3), ramp(1 / 3), 200]);
      expect(at(out, 12, 6)).toEqual([ramp(2 / 3), ramp(2 / 3), ramp(2 / 3), 200]);
      expect(at(out, 11, 6)).toEqual([255, 255, 255, 200]);
      expect(at(out, 14, 6)).toEqual([30, 30, 30, 200]);
    });
    it('does not feather at frame borders and keeps every byte outside the mask, under source alpha zero, and all alpha', () => {
      const out = pasteGeminiFullFrame(edit, base, permission, w, h);
      for (const [x, y] of [[0, 0], [0, 11], [5, 0], [5, 11], [11, 0]] as const) expect(at(out, x, y).slice(0, 3)).toEqual([255, 255, 255]);
      expect(at(out, 3, 0)).toEqual([30, 30, 30, 0]);
      for (let pixel = 0; pixel < w * h; pixel++) {
        expect(out[pixel * 4 + 3]).toBe(base[pixel * 4 + 3]);
        if (permission[pixel * 4 + 3] === 0) expect(Array.from(out.subarray(pixel * 4, pixel * 4 + 4))).toEqual(Array.from(base.subarray(pixel * 4, pixel * 4 + 4)));
      }
    });
    it('measures Euclidean distance to the nearest mask-zero pixel, so a one-pixel hole ramps its neighbours', () => {
      const holed = new Uint8Array(permission); holed[(6 * w + 5) * 4 + 3] = 0;
      const weights = geminiPasteWeights(holed, w, h);
      expect(weights[6 * w + 5]).toBe(0);
      expect(weights[6 * w + 6]).toBeCloseTo(1 / 3, 6);
      expect(weights[7 * w + 6]).toBeCloseTo(Math.SQRT2 / 3, 6);
      expect(weights[6 * w + 7]).toBeCloseTo(2 / 3, 6);
      expect(weights[6 * w + 8]).toBe(1);
      expect(Array.from(geminiPasteWeights(holed, w, h, 0)).every((weight, pixel) => weight === (holed[pixel * 4 + 3]! > 0 ? 1 : 0))).toBe(true);
    });
  });

  describe('adaptive focus window', () => {
    function boxMask(w: number, h: number, x0: number, y0: number, bw: number, bh: number): Uint8Array {
      const m = new Uint8Array(w * h * 4);
      for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) m[(y * w + x) * 4 + 3] = 255;
      return m;
    }

    it('admits a 55% warehouse-bank mask up to 0.68 area fraction with 24% context padding when linear gain >= 1.25x', () => {
      expect(GEMINI_FOCUS_WINDOW_LIMITS.maxBoxAreaFraction).toBe(0.68);
      expect(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide).toBe(0.24);
      expect(GEMINI_FOCUS_WINDOW_LIMITS.minLinearScaleGain).toBe(1.25);
      // 840x634 locker bank inside 1380x698 warehouse composite (55.3% area), comparing 2K 3:2 crop vs 1K 16:9 full-frame.
      const bank = boxMask(1380, 698, 500, 32, 840, 634);
      const win = planGeminiFocusWindow(bank, 1380, 698, 2528, 1696, { width: 1376, height: 768 });
      expect(win).not.toBeNull();
      expect(win!.x).toBeLessThanOrEqual(500);
      expect(win!.x + win!.width).toBeGreaterThanOrEqual(500 + 840);
      expect(win!.y).toBeLessThanOrEqual(32);
      expect(win!.y + win!.height).toBeGreaterThanOrEqual(32 + 634);
      const fullLinear = Math.min(1376 / 1380, 768 / 698);
      const cropLinear = Math.min(win!.mapping.scaleX, win!.mapping.scaleY);
      expect(cropLinear / fullLinear).toBeGreaterThanOrEqual(2.0);
    });

    it('returns null when mask area exceeds 0.68 or linear scale gain is below 1.25x', () => {
      // > 68% area fraction (85% of 1000x1000).
      const huge = boxMask(1000, 1000, 40, 40, 920, 920);
      expect(planGeminiFocusWindow(huge, 1000, 1000, 1024, 1024)).toBeNull();
      // 44.4% area (400x400 in 600x600), padded to 592x592 -> gain 600/592 = 1.0135 < 1.25x -> returns null.
      const medium = boxMask(600, 600, 100, 100, 400, 400);
      expect(planGeminiFocusWindow(medium, 600, 600, 1024, 1024)).toBeNull();
    });

    it('magnifies small mailbox text lines and locker badges with 24% context padding', () => {
      const textLine = boxMask(1000, 1000, 280, 720, 360, 28);
      const textWin = planGeminiFocusWindow(textLine, 1000, 1000, 1264, 848, { width: 1024, height: 1024 });
      expect(textWin).not.toBeNull();
      expect(textWin!.x).toBeLessThanOrEqual(280 - 64);
      expect(textWin!.x + textWin!.width).toBeGreaterThanOrEqual(280 + 360 + 64);
      expect(Math.min(textWin!.mapping.scaleX, textWin!.mapping.scaleY) / (1024 / 1000)).toBeGreaterThan(2.0);

      const badge = boxMask(1000, 1000, 620, 120, 110, 110);
      const badgeWin = planGeminiFocusWindow(badge, 1000, 1000, 1024, 1024);
      expect(badgeWin).not.toBeNull();
      expect(badgeWin!.width).toBeLessThan(300);
      expect(Math.min(badgeWin!.mapping.scaleX, badgeWin!.mapping.scaleY) / (1024 / 1000)).toBeGreaterThan(3.5);
    });
  });

  describe('global translation and scale registration', () => {
    const rw = 200, rh = 160, cw = 256, ch = 192;
    const regMapping = createGeminiFrameMapping(rw, rh, cw, ch)!;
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
    const roundTrippedRef = mapGeminiFullFrame(prepareGeminiFullFrame(regSource, regMapping), regMapping);

    /** Simulates a model returning `edited` shifted by (dx, dy) and scaled by `scale` about frame center in carrier space. */
    function transformToCarrier(img: Uint8Array, dx: number, dy: number, scale: number, exposureOffset = 0, angleDeg = 0): Uint8Array {
      const carrierBase = prepareGeminiFullFrame(img, regMapping);
      const out = new Uint8Array(cw * ch * 4);
      const cx = (rw - 1) / 2, cy = (rh - 1) / 2;
      const rad = (angleDeg * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      for (let ky = 0; ky < ch; ky++) {
        const my = (ky + 0.5) / regMapping.scaleY - 0.5;
        for (let kx = 0; kx < cw; kx++) {
          const mx = (kx + 0.5) / regMapping.scaleX - 0.5;
          // Inverse of mx = cx + ((tx - cx)*cos - (ty - cy)*sin)*scale + dx
          const ux = (mx - cx - dx) / scale;
          const uy = (my - cy - dy) / scale;
          const tx = cx + ux * cos + uy * sin;
          const ty = cy - ux * sin + uy * cos;
          const skx = Math.max(0, Math.min(cw - 1, (tx + 0.5) * regMapping.scaleX - 0.5));
          const sky = Math.max(0, Math.min(ch - 1, (ty + 0.5) * regMapping.scaleY - 0.5));
          const x0 = Math.floor(skx), x1 = Math.min(cw - 1, x0 + 1), fx = skx - x0;
          const y0 = Math.floor(sky), y1 = Math.min(ch - 1, y0 + 1), fy = sky - y0;
          const a = (y0 * cw + x0) * 4, b = (y0 * cw + x1) * 4, c = (y1 * cw + x0) * 4, d = (y1 * cw + x1) * 4;
          const dst = (ky * cw + kx) * 4;
          for (let chIdx = 0; chIdx < 3; chIdx++) {
            const v = (1 - fx) * (1 - fy) * carrierBase[a + chIdx]! + fx * (1 - fy) * carrierBase[b + chIdx]!
              + (1 - fx) * fy * carrierBase[c + chIdx]! + fx * fy * carrierBase[d + chIdx]!;
            out[dst + chIdx] = Math.max(0, Math.min(255, Math.round(v + exposureOffset)));
          }
          out[dst + 3] = 255;
        }
      }
      return out;
    }

    it('recovers multi-pixel translation and sub-pixel shifts so the registered frame passes alignment', () => {
      const shiftedCarrier = transformToCarrier(regEdited, 4.5, -3.25, 1.0);
      // Without global registration, the direct map fails the alignment check.
      const unaligned = alignCandidateToSourceOutsideMask(roundTrippedRef, mapGeminiFullFrame(shiftedCarrier, regMapping), regMask, rw, rh);
      expect(unaligned.ok).toBe(false);

      const reg = registerGeminiCarrierFrame({
        candidate: shiftedCarrier, candidateWidth: cw, candidateHeight: ch,
        reference: roundTrippedRef, mask: regMask, targetWidth: rw, targetHeight: rh, mapping: regMapping, requireFarAgreement: true,
      });
      expect(reg.reRegistered).toBe(true);
      expect(Math.abs(reg.shiftX - 4.5)).toBeLessThanOrEqual(0.35);
      expect(Math.abs(reg.shiftY - (-3.25))).toBeLessThanOrEqual(0.35);
      expect(Math.abs(reg.scale - 1.0)).toBeLessThanOrEqual(0.005);
      expect(reg.lossAfter).toBeLessThan(reg.lossBefore * 0.5);

      const postCheck = alignCandidateToSourceOutsideMask(roundTrippedRef, reg.pixels, regMask, rw, rh);
      expect(postCheck.ok).toBe(true);
    });

    it('recovers combined global scale drift (+2.5%) and translation with mild exposure drift', () => {
      const transformed = transformToCarrier(regEdited, -3, 2, 1.025, 8);
      const reg = registerGeminiCarrierFrame({
        candidate: transformed, candidateWidth: cw, candidateHeight: ch,
        reference: roundTrippedRef, mask: regMask, targetWidth: rw, targetHeight: rh, mapping: regMapping, requireFarAgreement: true,
      });
      expect(reg.reRegistered).toBe(true);
      expect(Math.abs(reg.shiftX - (-3))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(reg.shiftY - 2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(reg.scale - 1.025)).toBeLessThanOrEqual(0.006);

      const postCheck = alignCandidateToSourceOutsideMask(roundTrippedRef, reg.pixels, regMask, rw, rh);
      expect(postCheck.ok).toBe(true);
    });

    it('leaves already-aligned frames and flat exteriors untouched (no gratuitous resampling or guessing)', () => {
      const alignedCarrier = prepareGeminiFullFrame(regEdited, regMapping);
      const regAligned = registerGeminiCarrierFrame({
        candidate: alignedCarrier, candidateWidth: cw, candidateHeight: ch,
        reference: roundTrippedRef, mask: regMask, targetWidth: rw, targetHeight: rh, mapping: regMapping,
      });
      expect(regAligned.reRegistered).toBe(false);
      expect(regAligned.shiftX).toBe(0);
      expect(regAligned.shiftY).toBe(0);
      expect(regAligned.scale).toBe(1);
      expect(Buffer.from(regAligned.pixels).equals(Buffer.from(mapGeminiFullFrame(alignedCarrier, regMapping)))).toBe(true);

      const flatSource = new Uint8Array(rw * rh * 4);
      for (let i = 0; i < rw * rh; i++) flatSource.set([240, 240, 240, 255], i * 4);
      const flatCarrier = prepareGeminiFullFrame(flatSource, regMapping);
      const regFlat = registerGeminiCarrierFrame({
        candidate: flatCarrier, candidateWidth: cw, candidateHeight: ch,
        reference: flatSource, mask: regMask, targetWidth: rw, targetHeight: rh, mapping: regMapping,
      });
      expect(regFlat.reRegistered).toBe(false);
      expect(regFlat.anchorCount).toBe(0);
    });

    it('refuses to warp large scale drift (+8%) or rotation (5 deg) so the alignment check still rejects them', () => {
      expect(GEMINI_REGISTRATION_LIMITS.maxScale).toBe(1.04);
      const zoomedCarrier = transformToCarrier(regEdited, 0, 0, 1.08);
      const regZoom = registerGeminiCarrierFrame({
        candidate: zoomedCarrier, candidateWidth: cw, candidateHeight: ch,
        reference: roundTrippedRef, mask: regMask, targetWidth: rw, targetHeight: rh, mapping: regMapping,
      });
      expect(regZoom.scale).toBeLessThanOrEqual(GEMINI_REGISTRATION_LIMITS.maxScale);
      expect(alignCandidateToSourceOutsideMask(roundTrippedRef, regZoom.pixels, regMask, rw, rh).ok).toBe(false);

      const rotatedCarrier = transformToCarrier(regEdited, 0, 0, 1.0, 0, 5);
      const regRot = registerGeminiCarrierFrame({
        candidate: rotatedCarrier, candidateWidth: cw, candidateHeight: ch,
        reference: roundTrippedRef, mask: regMask, targetWidth: rw, targetHeight: rh, mapping: regMapping,
      });
      expect(alignCandidateToSourceOutsideMask(roundTrippedRef, regRot.pixels, regMask, rw, rh).ok).toBe(false);
    });

    it('recovers a sub-coarse-step regional shift and scale on a patterned 256x256 crop', () => {
      const size = 256;
      const patterned = new Uint8Array(size * size * 4);
      const smallMask = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const stripe = ((x + Math.floor(y / 2)) % 6) < 3 ? 210 : 75;
        const landmark = (Math.abs(x - 44) <= 6 && Math.abs(y - 48) <= 6)
          || (Math.abs(x - 210) <= 6 && Math.abs(y - 208) <= 6) ? 20 : 0;
        const v = Math.max(0, stripe - landmark);
        patterned.set([v, v, Math.min(255, v + 12), 255], (y * size + x) * 4);
        if (x >= 116 && x < 140 && y >= 122 && y < 134) smallMask[(y * size + x) * 4 + 3] = 255;
      }
      const mapping = createGeminiFrameMapping(size, size, 1024, 1024)!;
      const ref = mapGeminiFullFrame(prepareGeminiFullFrame(patterned, mapping), mapping);
      // Shift by (-1.0, +0.75) target px and scale 0.985 (below coarseStep=3 on a periodic 6-px striped crop).
      const carrier = new Uint8Array(1024 * 1024 * 4);
      const prep = prepareGeminiFullFrame(patterned, mapping);
      const cx = 511.5, cy = 511.5;
      for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
        const sx = Math.max(0, Math.min(1023, cx + (x - cx) / 0.985 + 4));
        const sy = Math.max(0, Math.min(1023, cy + (y - cy) / 0.985 - 3));
        const x0 = Math.floor(sx), x1 = Math.min(1023, x0 + 1), fx = sx - x0;
        const y0 = Math.floor(sy), y1 = Math.min(1023, y0 + 1), fy = sy - y0;
        const a = (y0 * 1024 + x0) * 4, b = (y0 * 1024 + x1) * 4, c = (y1 * 1024 + x0) * 4, d = (y1 * 1024 + x1) * 4;
        const dst = (y * 1024 + x) * 4;
        for (let chn = 0; chn < 3; chn++) {
          carrier[dst + chn] = Math.round(
            prep[a + chn]! * (1 - fx) * (1 - fy) + prep[b + chn]! * fx * (1 - fy)
            + prep[c + chn]! * (1 - fx) * fy + prep[d + chn]! * fx * fy,
          );
        }
        carrier[dst + 3] = 255;
      }
      const reg = registerGeminiCarrierFrame({
        candidate: carrier, candidateWidth: 1024, candidateHeight: 1024,
        reference: ref, mask: smallMask, targetWidth: size, targetHeight: size, mapping, requireFarAgreement: true,
      });
      expect(reg.reRegistered).toBe(true);
      expect(reg.lossAfter).toBeLessThan(4);
      expect(Math.abs(reg.shiftX - (-1))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(reg.shiftY - 0.75)).toBeLessThanOrEqual(0.5);
      expect(alignCandidateToSourceOutsideMask(ref, reg.pixels, smallMask, size, size, 0).ok).toBe(true);
    });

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
