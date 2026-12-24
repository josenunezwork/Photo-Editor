import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { filtersWasmCallCount, setFiltersWasmEnabled } from '@/lib/pixelOps/filtersWasm';
import {
  createGeminiFrameMapping,
  GEMINI_FOCUS_WINDOW_LIMITS,
  GEMINI_REGISTRATION_LIMITS,
  geminiFrameMappingMeasurements,
  geminiPasteWeights,
  mapGeminiFullFrame,
  pasteGeminiFullFrame,
  planGeminiFocusWindow,
  prepareGeminiFullFrame,
  prepareGeminiFullFrameMask,
  registerGeminiCarrierFrame,
  restoreGeminiFullFrame,
  cropGeminiFocusWindow,
  focusWindowFrameCutSides,
  geminiFocusWindowMeasurements,
  pasteGeminiFocusWindow,
  type GeminiFocusWindow,
  type GeminiFrameMapping,
} from './geminiFrameMapping';
import {
  alignCandidateToSourceOutsideMask,
  createCanonicalApprovedRegion,
  GeneralImagePixelLockViolationError,
  inwardFeatherWeights,
  verifyCandidatePixelLock,
  verifyDocumentStripsAgainstCanonicalRegion,
} from '@/lib/automation/generalImage/pixelLock';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { planOpenAIFocusWindow } from './openAIImageService';
import { selectGeminiFullFramePlan } from './geminiImageService';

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

  it('leaves an aligned reply byte-identical', () => {
    const candidate = render(0, 0, 1, 1, 0, true);
    const fit = register(candidate);
    expect(fit.reRegistered).toBe(false);
    expect(Buffer.compare(Buffer.from(fit.pixels), Buffer.from(candidate))).toBe(0);
  });

  it('composes a registered edit with exact protected bytes and catches an outside pixel mutation', async () => {
    const fit = register(render(18, -18, 0.96, 1.03, 0, true));
    expect(fit.reRegistered).toBe(true);
    const result = compose(fit.pixels, fit);
    expect(result.measurements.outsideFeatherMaxDelta).toBe(0);
    expect(result.pixels.some((byte, i) => byte !== source[i] && mask[(i & ~3) + 3] !== 0)).toBe(true);
    expect(result.pixels.some((byte, i) => byte !== source[i] && (i % 4 === 3 || mask[(i & ~3) + 3] === 0))).toBe(false);

    const canonicalRegion = await createCanonicalApprovedRegion(mask, width, height);
    const verifyKeep = () => verifyDocumentStripsAgainstCanonicalRegion({
      canonicalRegion, rect: { x: 0, y: 0, width, height }, committedLayerRgba: result.pixels, form: 'replacement',
      readBeforeStrip: async strip => source.subarray(strip.y * width * 4, (strip.y + strip.height) * width * 4),
      stripRows: 32,
    });
    await expect(verifyKeep()).resolves.toMatchObject({ ok: true, outsideChangedPixels: 0, outsideMaxDelta: 0 });

    const outside = (88 * width + 222) * 4;
    result.pixels[outside] = result.pixels[outside]! ^ 1;
    const weights = inwardFeatherWeights(mask, width, height);
    expect(() => verifyCandidatePixelLock(source, result.pixels, weights)).toThrow(GeneralImagePixelLockViolationError);
    await expect(verifyKeep()).resolves.toMatchObject({ ok: false, outsideChangedPixels: 1, outsideMaxDelta: 1 });
    console.info('registered edit pixel lock', { reached: 4, triggered: 2, adversarialRejected: 2 });
  });

  it('refuses a plausible translation supported by texture on just one side', () => {
    const reference = new Uint8Array(source.length).fill(255);
    const candidate = reference.slice();
    for (let y = 99; y < 151; y++) for (let x = 273; x < 291; x++) {
      const value = Math.round(105 + 35 * Math.sin(y / 4) + 15 * Math.cos((x + y) / 3));
      reference.set([value, value + 10, value + 20], (y * width + x) * 4);
      candidate.set([value, value + 10, value + 20], ((y - 4) * width + x + 6) * 4);
    }
    const unconstrained = registerGeminiCarrierFrame({
      candidate, reference, mask, mapping: null,
      candidateWidth: width, candidateHeight: height, targetWidth: width, targetHeight: height,
    });
    expect(unconstrained).toMatchObject({ reRegistered: true, shiftX: 6, shiftY: -4 });
    const regional = register(candidate, reference);
    expect(regional.anchorCount).toBeGreaterThan(16);
    expect(regional.reRegistered).toBe(false);
    expect(regional.pixels).toEqual(candidate);
    console.info('one-sided registration evidence', { reached: 1, adversarialRejected: 1 });
  });
});

describe('geminiFocusWindow', () => {
  function boxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number, alpha = 255): Uint8Array {
    const mask = new Uint8Array(width * height * 4);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[(y * width + x) * 4 + 3] = alpha;
    return mask;
  }
  const contains = (window: GeminiFocusWindow, x0: number, y0: number, x1: number, y1: number) => window.x <= x0 && window.y <= y0 && window.x + window.width >= x1 && window.y + window.height >= y1;

  describe('Gemini focus window planning', () => {
    it('keeps the full frame for no mask, an empty mask, an oversized box or a window under 1.25x gain', () => {
      expect(planGeminiFocusWindow(null, 1000, 800, 1024, 1024)).toBeNull();
      expect(planGeminiFocusWindow(new Uint8Array(1000 * 800 * 4), 1000, 800, 1024, 1024)).toBeNull();
      // 850 x 640 is exactly 68% of the 1000 x 800 frame (at maxBoxAreaFraction).
      expect(planGeminiFocusWindow(boxMask(1000, 800, 50, 50, 900, 690), 1000, 800, 1024, 1024)).toBeNull();
      // 500 x 400 (25% of frame) is under 68% and gains 1000 / 720 = 1.39x linear over full frame.
      expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 600, 500), 1000, 800, 1024, 1024)).not.toBeNull();
      // Long thin box whose 24%-padded span (820 px) falls under the 1.25x linear scale gain gate.
      expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 680, 104), 1000, 800, 1024, 1024)).toBeNull();
      // Narrower thin box whose 24%-padded span (770 px) clears 1.25x linear scale gain.
      expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 640, 104), 1000, 800, 1024, 1024)).not.toBeNull();
    });
    it('adds the minimum 64-pixel margin and snaps a square carrier about the box centre', () => {
      const window = planGeminiFocusWindow(boxMask(1000, 800, 400, 300, 420, 310), 1000, 800, 1024, 1024)!;
      expect({ x: window.x, y: window.y, width: window.width, height: window.height }).toEqual({ x: 336, y: 231, width: 148, height: 148 });
      expect(window.mapping).toEqual(createGeminiFrameMapping(148, 148, 1024, 1024));
    });
    it('adds 24% per-axis context margin (minimum 64 px) and clamps at the frame edge', () => {
      const small = planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 300, 200), 1000, 800, 1024, 1024)!;
      expect({ x: small.x, y: small.y, width: small.width, height: small.height }).toEqual({ x: 36, y: 0, width: 328, height: 328 });
      // 300 px wide -> ceil(0.24 * 300) = 72 px margin (> 64 px floor), clamped at x = 0 and y = 0.
      const wider = planGeminiFocusWindow(boxMask(1000, 800, 50, 50, 350, 150), 1000, 800, 1024, 1024)!;
      expect({ x: wider.x, y: wider.y, width: wider.width, height: wider.height }).toEqual({ x: 0, y: 0, width: 422, height: 422 });
      const corner = planGeminiFocusWindow(boxMask(1000, 800, 960, 770, 990, 790), 1000, 800, 1024, 1024)!;
      expect(corner.x + corner.width).toBe(1000);
      expect(corner.y + corner.height).toBe(800);
      expect(contains(corner, 960 - 64, 770 - 64, 1000, 800)).toBe(true);
    });
    it('matches a non-square carrier aspect ratio', () => {
      const window = planGeminiFocusWindow(boxMask(1920, 1080, 900, 500, 960, 540), 1920, 1080, 1376, 768)!;
      expect(Math.abs(window.width / window.height - 1376 / 768)).toBeLessThan(0.01);
      expect(contains(window, 900 - 64, 500 - 64, 960 + 64, 540 + 64)).toBe(true);
    });
    it('always contains the mask box inside the frame and enforces area, margin and 1.25x gain limits', () => {
      let seed = 11;
      let admitted = 0;
      const random = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
      for (let trial = 0; trial < 200; trial++) {
        const width = 300 + random(1400), height = Math.round(width * (0.85 + random(30) / 100));
        const boxWidth = 1 + random(Math.floor(width / 2)), boxHeight = 1 + random(Math.floor(height / 2));
        const x0 = random(width - boxWidth + 1), y0 = random(height - boxHeight + 1);
        const window = planGeminiFocusWindow(boxMask(width, height, x0, y0, x0 + boxWidth, y0 + boxHeight), width, height, 1024, 1024);
        if (!window) continue;
        admitted += 1;
        expect(boxWidth * boxHeight < GEMINI_FOCUS_WINDOW_LIMITS.maxBoxAreaFraction * width * height).toBe(true);
        expect(window.x >= 0 && window.y >= 0 && window.x + window.width <= width && window.y + window.height <= height).toBe(true);
        expect(contains(window, x0, y0, x0 + boxWidth, y0 + boxHeight)).toBe(true);
        if (window.width < width && window.height < height) {
          const marginX = Math.max(GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels, Math.ceil(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide * boxWidth));
          const marginY = Math.max(GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels, Math.ceil(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide * boxHeight));
          expect(contains(window, Math.max(0, x0 - marginX), Math.max(0, y0 - marginY), Math.min(width, x0 + boxWidth + marginX), Math.min(height, y0 + boxHeight + marginY))).toBe(true);
        }
        const fullFrameLinearScale = Math.min(1024 / width, 1024 / height);
        const carrierLinearScale = Math.min(window.mapping.scaleX, window.mapping.scaleY);
        expect(carrierLinearScale / fullFrameLinearScale).toBeGreaterThanOrEqual(GEMINI_FOCUS_WINDOW_LIMITS.minLinearScaleGain);
        expect(window.width < width || window.height < height).toBe(true);
      }
      expect(admitted).toBeGreaterThan(50);
    });

    it('rejects focus windows that introduce severe anamorphic stretch or strip minimum context margin (T2 repair 2-rect regression)', () => {
      // Exact T2-composite repair IE1 finding-scoped mask: two padded rects inside 1376x695 spanning x=147..776, y=173..646 (629x473).
      const width = 1376, height = 695;
      const mask = new Uint8Array(width * height * 4);
      const fillRect = (x: number, y: number, w: number, h: number) => {
        for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) mask[(py * width + px) * 4 + 3] = 255;
      };
      fillRect(625, 580, 151, 66);
      fillRect(147, 173, 76, 74);

      // Portrait 3:4 (896x1200) and 4:5 (928x1152) carriers would stretch this landscape repair box by ~24% and crush left/right margins to 7 px.
      expect(planGeminiFocusWindow(mask, width, height, 896, 1200, { width: 1376, height: 768 })).toBeNull();
      expect(planGeminiFocusWindow(mask, width, height, 928, 1152, { width: 1376, height: 768 })).toBeNull();

      // Landscape 3:2 (1264x848) fits with near-1:1 aspect ratio and full context margins on both axes.
      const landscape = planGeminiFocusWindow(mask, width, height, 1264, 848, { width: 1376, height: 768 })!;
      expect(landscape).not.toBeNull();
      const distortion = Math.max(landscape.mapping.scaleX / landscape.mapping.scaleY, landscape.mapping.scaleY / landscape.mapping.scaleX);
      expect(distortion).toBeLessThanOrEqual(GEMINI_FOCUS_WINDOW_LIMITS.maxAspectDistortion);
      expect(landscape.x).toBeLessThanOrEqual(147 - GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels);
      expect(landscape.x + landscape.width).toBeGreaterThanOrEqual(776 + GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels);
    });
  });

  describe('Gemini focus window transport', () => {
    const width = 400, height = 300;
    const source = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) source.set([40 + Math.round(x / 3), 60 + Math.round(y / 2), 90 + Math.round((x + y) / 6), x % 13 === 0 ? 0 : 128 + (y % 7)], (y * width + x) * 4);
    const mask = boxMask(width, height, 180, 140, 220, 143, 200);
    const window = planGeminiFocusWindow(mask, width, height, 1024, 1024)!;

    it('round-trips the window through its carrier within one JPEG-free resampling step', () => {
      const crop = cropGeminiFocusWindow(source, window);
      for (let row = 0; row < window.height; row++) expect(Buffer.from(crop.subarray(row * window.width * 4, (row + 1) * window.width * 4)).equals(Buffer.from(source.subarray(((row + window.y) * width + window.x) * 4, ((row + window.y) * width + window.x + window.width) * 4)))).toBe(true);
      const opaque = crop.map((value, index) => index % 4 === 3 ? 255 : value);
      const back = mapGeminiFullFrame(prepareGeminiFullFrame(opaque, window.mapping), window.mapping);
      let worst = 0;
      for (let index = 0; index < back.length; index++) worst = Math.max(worst, Math.abs(back[index]! - opaque[index]!));
      expect(worst).toBeLessThanOrEqual(2);
    });
    it('pastes only under (mask ∩ window) and visible alpha, never moving alpha or bytes outside the window', () => {
      const edited = new Uint8Array(window.width * window.height * 4).fill(7);
      const result = pasteGeminiFocusWindow(edited, source, mask, window);
      const weights = geminiPasteWeights(mask, width, height);
      let pasted = 0, ramped = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4, inside = x >= window.x && x < window.x + window.width && y >= window.y && y < window.y + window.height;
        expect(result[offset + 3]).toBe(source[offset + 3]);
        if (!inside || mask[offset + 3] === 0 || source[offset + 3] === 0) expect(Buffer.from(result.subarray(offset, offset + 4)).equals(Buffer.from(source.subarray(offset, offset + 4)))).toBe(true);
        else {
          const weight = weights[y * width + x]!;
          expect(Array.from(result.subarray(offset, offset + 3))).toEqual([0, 1, 2].map(channel => weight >= 1 ? 7 : Math.round(source[offset + channel]! + weight * (7 - source[offset + channel]!))));
          pasted++; if (weight < 1) ramped++;
        }
      }
      expect(pasted).toBeGreaterThan(100);
      expect(ramped).toBeGreaterThan(0);
    });
    it('feathers the window paste over 2 px inside the native mask edge, like the full-frame paste', () => {
      const block = boxMask(width, height, 180, 140, 220, 200), blockWindow = planGeminiFocusWindow(block, width, height, 1024, 1024)!;
      const edited = new Uint8Array(blockWindow.width * blockWindow.height * 4).fill(7);
      const result = pasteGeminiFocusWindow(edited, source, block, blockWindow);
      // Row 170 crosses the mask's left edge at x 180: x 180 and 181 ramp, x 182 is fully pasted, x 179 is the source's.
      const at = (x: number) => Array.from(result.subarray((170 * width + x) * 4, (170 * width + x) * 4 + 4));
      const src = (x: number) => Array.from(source.subarray((170 * width + x) * 4, (170 * width + x) * 4 + 4));
      const toward = (x: number, weight: number) => src(x).map((value, channel) => channel === 3 ? value : Math.round(value + weight * (7 - value)));
      expect(at(179)).toEqual(src(179));
      expect(at(180)).toEqual(toward(180, 1 / 3));
      expect(at(181)).toEqual(toward(181, 2 / 3));
      expect(at(183)).toEqual([7, 7, 7, src(183)[3]]);
    });
    it('refuses windows outside the frame or with a mapping that is not the window geometry', () => {
      expect(() => cropGeminiFocusWindow(source, { ...window, x: width - window.width + 1 })).toThrow('not admitted');
      expect(() => cropGeminiFocusWindow(source, { ...window, mapping: createGeminiFrameMapping(window.width + 1, window.height, 1024, 1024)! })).toThrow('not admitted');
      expect(() => pasteGeminiFocusWindow(new Uint8Array(4), source, mask, window)).toThrow('dimensions');
    });
    it('reports the window through the existing mapping keys', () => {
      expect(geminiFocusWindowMeasurements(window)).toEqual({ frameMappingVersion: 2, sourceToCarrierScaleX: 1024 / window.width, sourceToCarrierScaleY: 1024 / window.height,
        carrierSourceX: window.x, carrierSourceY: window.y, carrierSourceAreaFraction: window.width * window.height / (width * height), transportResampled: 1 });
    });
    it('widens small regional focus windows to ~2x context when the source frame has room', () => {
      const smallMask = boxMask(1024, 1024, 500, 500, 524, 508, 255);
      const regional = planGeminiFocusWindow(smallMask, 1024, 1024, 1024, 1024, { width: 1024, height: 1024 }, true)!;
      expect(regional).not.toBeNull();
      expect(regional.width).toBe(512);
      expect(regional.height).toBe(512);
      expect(regional.mapping.scaleX).toBeLessThanOrEqual(2);
      expect(regional.mapping.scaleY).toBeLessThanOrEqual(2);
    });
  });

  describe('paid crop sides cut by the photo frame', () => {
    const window = (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h });
    it('names the frame-clamped sides the edit zone runs into, where no crop shift can keep a cut neighbour whole', () => {
      // The cable case: a 986 px crop clamped to the top and right of a 1536 x 1024 photo, the zone touching the top
      // row and ending 16-31 px from the right edge.
      const mask = boxMask(1536, 1024, 630, 0, 1505, 696);
      expect(focusWindowFrameCutSides(mask, 1536, 1024, window(550, 0, 986, 986))).toEqual(['top', 'right']);
    });
    it('names nothing when the zone keeps the planned margin from a clamped side, or the side is inside the photo', () => {
      // The sneaker case: a 512 px crop clamped to the right edge, the zone 93 px from it.
      expect(focusWindowFrameCutSides(boxMask(1536, 1024, 1176, 178, 1443, 435), 1536, 1024, window(1024, 51, 512, 512))).toEqual([]);
      // A zone touching the crop's bottom edge where the crop ends inside the photo: the crop can still move.
      expect(focusWindowFrameCutSides(boxMask(1536, 1024, 700, 300, 900, 600), 1536, 1024, window(500, 100, 500, 500))).toEqual([]);
      expect(focusWindowFrameCutSides(new Uint8Array(1536 * 1024 * 4), 1536, 1024, window(0, 0, 500, 500))).toEqual([]);
    });
  });
});

describe('paidFocusWindow', () => {
  const dimensions = { width: 1200, height: 1200 };
  function mark(width: number, height: number, x0 = 300, y0 = 300) {
    const mask = new Uint8Array(dimensions.width * dimensions.height * 4);
    for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) {
      mask[(y * dimensions.width + x) * 4 + 3] = 255;
    }
    return mask;
  }

  it.each([[120, 50], [400, 400]])('plans a bounded native-sized crop for a %d × %d mark', (width, height) => {
    const mask = mark(width, height);
    const openAI = planOpenAIFocusWindow(mask, 1200, 1200, { width: 1200, height: 1200 }, true);
    const gemini = selectGeminiFullFramePlan(1200, 1200, mask, 'Continue the surrounding surface.', 'auto', 'off', false, null, true);
    expect(openAI?.mapping).toMatchObject({ carrierWidth: 1024, carrierHeight: 1024 });
    for (const focus of [openAI, gemini?.focus]) {
      expect(focus).toBeTruthy();
      expect(Math.min(focus!.width, focus!.height)).toBeGreaterThanOrEqual(256);
      expect(Math.max(focus!.mapping.scaleX, focus!.mapping.scaleY)).toBeLessThanOrEqual(4);
      expect(Math.min(focus!.mapping.scaleX, focus!.mapping.scaleY)).toBeGreaterThanOrEqual(1);
    }
  });

  it('has no whole-frame fallback for a crop-only request', () => {
    const mask = mark(1190, 1190, 5, 5);
    expect(planOpenAIFocusWindow(mask, 1200, 1200, { width: 1200, height: 1200 }, true)).toBeNull();
    expect(selectGeminiFullFramePlan(1200, 1200, mask, 'Continue the surrounding surface.', 'auto', 'off', false, null, true)).toBeNull();
  });

  it('can crop a corner footprint occupying 72% of a frame with room for native context', () => {
    const side = 1100;
    const mask = new Uint8Array(side * side * 4);
    for (let y = 0; y < 934; y++) for (let x = 0; x < 934; x++) mask[(y * side + x) * 4 + 3] = 255;
    const focus = planOpenAIFocusWindow(mask, side, side, { width: 1024, height: 1024 }, true);
    expect(focus).toMatchObject({ x: 0, y: 0, width: 1014, height: 1014 });
  });
});

describe('sharper transport resize', () => {
  type Shade = (x: number, y: number) => number;
  /** A drawn photo: `shade` averaged over 4x4 points per pixel, as a camera pixel does. */
  function draw(w: number, h: number, shade: Shade): Uint8Array {
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += shade(x + (i + 0.5) / 4, y + (j + 0.5) / 4);
      out.set([Math.round(sum / 16), Math.round(sum / 16), Math.round(sum / 17), 255], (y * w + x) * 4);
    }
    return out;
  }
  const GLYPHS = ['111100111001111', '101101101101111', '111010010010111', '111010010010010', '111100111100111', '111001111100111', '010110010010111', '101101111001001'];
  /** Bands of fine slanted lines, thin rules and 13 px lettering ("SUIT E214") on a softly shaded surface. */
  const print: Shade = (x, y) => {
    const band = y % 72, paper = 214 + 12 * Math.sin(x / 40);
    if (band < 20) return (x + y * 0.3) % 7 < 2 ? 60 : paper;
    if (band < 34) return band % 6 < 1.5 ? 70 : paper;
    const row = Math.floor((band - 38) / 2.6), column = Math.floor(x / 2.6), glyph = GLYPHS[Math.floor(column / 4) % 8]!;
    return band >= 38 && row < 5 && column % 4 < 3 && glyph[row * 3 + column % 4] === '1' ? 40 : paper;
  };
  /** The share of the original's finest texture that survives in place, and the mean error in levels. */
  function kept(original: Uint8Array, result: Uint8Array, w: number, h: number): { detail: number; error: number } {
    let own = 0, shared = 0, error = 0;
    const fine = (bytes: Uint8Array, at: number) => bytes[at]! - (bytes[at - 4]! + bytes[at + 4]! + bytes[at - w * 4]! + bytes[at + w * 4]!) / 4;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const at = (y * w + x) * 4, a = fine(original, at);
      own += a * a; shared += a * fine(result, at); error += Math.abs(original[at]! - result[at]!);
    }
    return { detail: shared / own, error: error / ((w - 2) * (h - 2)) };
  }
  const roundTrip = (pixels: Uint8Array, frame: GeminiFrameMapping) => mapGeminiFullFrame(prepareGeminiFullFrame(pixels, frame), frame);
  const plain = <T>(run: () => T): T => {
    const before = filtersWasmCallCount();
    setFiltersWasmEnabled(false);
    try { return run(); } finally { setFiltersWasmEnabled(true); expect(filtersWasmCallCount(), 'the plain path ran').toBe(before); }
  };
  const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

  it.each([
    // Two taps kept 59%, 58% and 52%, with mean errors of 8.8, 8.9 and 10.4 levels.
    [312, 208, 624, 416, 0.69, 4.5], [400, 400, 512, 512, 0.68, 5.5], [600, 400, 632, 424, 0.62, 7],
  ] as const)('keeps fine lines and small print through a send and a return: %i x %i at %i x %i', (w, h, cw, ch, detail, error) => {
    const photo = draw(w, h, print), result = kept(photo, roundTrip(photo, createGeminiFrameMapping(w, h, cw, ch)!), w, h);
    expect(result.detail).toBeGreaterThan(detail);
    expect(result.error).toBeLessThan(error);
  });

  it('puts no halo beside a hard edge or lettering: every value stays between the two it was drawn with', () => {
    for (const [cw, ch] of [[128, 96], [150, 110], [240, 180], [80, 60]] as const) for (const [low, high] of [[0, 255], [40, 210], [250, 255]] as const) {
      const frame = createGeminiFrameMapping(120, 90, cw, ch)!;
      const shapes: Shade[] = [x => x < 53 ? low : high, (x, y) => x + y < 97 ? high : low, (x, y) => print(x, y) < 80 ? low : high];
      for (const shape of shapes) {
        const photo = new Uint8Array(120 * 90 * 4);
        for (let y = 0; y < 90; y++) for (let x = 0; x < 120; x++) photo.set([shape(x, y), shape(x, y), shape(x, y), 255], (y * 120 + x) * 4);
        for (const pixels of [prepareGeminiFullFrame(photo, frame), roundTrip(photo, frame)]) {
          let least = 255, most = 0;
          for (let at = 0; at < pixels.length; at += 4) { least = Math.min(least, pixels[at]!); most = Math.max(most, pixels[at]!); }
          expect([least, most], `${cw}x${ch} ${low}-${high}`).toEqual([low, high]);
        }
      }
      // Across the straight edge the sent values only rise: no dark or light line on either side.
      const edge = new Uint8Array(120 * 90 * 4);
      for (let pixel = 0; pixel < 120 * 90; pixel++) edge.set([pixel % 120 < 53 ? low : high, 0, 0, 255], pixel * 4);
      const sent = prepareGeminiFullFrame(edge, frame);
      for (let x = 1; x < cw; x++) expect(sent[(5 * cw + x) * 4]!).toBeGreaterThanOrEqual(sent[(5 * cw + x - 1) * 4]!);
    }
  });

  it('never lets the hidden colour of a transparent pixel into the picture, and keeps a cut-out its own colour to the edge', () => {
    const cutOut = (hidden: number) => Uint8Array.from({ length: width * height * 4 }, (_, index) => {
      const x = (index >> 2) % width, y = Math.floor((index >> 2) / width), alpha = Math.hypot(x - 18, y - 14) < 9 ? 255 : Math.hypot(x - 18, y - 14) < 10.5 ? 120 : 0;
      return index % 4 === 3 ? alpha : alpha ? [180, 90, 30][index % 4]! : hidden;
    });
    for (const send of [(pixels: Uint8Array) => prepareGeminiFullFrame(pixels, mapping), (pixels: Uint8Array) => roundTrip(pixels, mapping)]) {
      const sent = send(cutOut(255));
      expect(same(sent, send(cutOut(0)))).toBe(true);
      expect(same(sent, plain(() => send(cutOut(77))))).toBe(true);
      let partial = 0;
      for (let at = 0; at < sent.length; at += 4) {
        if (sent[at + 3]! > 0 && sent[at + 3]! < 255) partial++;
        if (sent[at + 3]! >= 16) for (const [channel, value] of [180, 90, 30].entries()) expect(Math.abs(sent[at + channel]! - value)).toBeLessThanOrEqual(1);
        if (sent[at + 3] === 0) expect([sent[at], sent[at + 1], sent[at + 2]]).toEqual([0, 0, 0]);
      }
      expect(partial).toBeGreaterThan(20);
    }
  });

  it('gives the same bytes with and without WASM, enlarging, reducing and with transparency', () => {
    for (const [w, h, cw, ch] of [[37, 29, 64, 48], [200, 160, 256, 192], [240, 160, 253, 170], [256, 256, 163, 170], [300, 200, 100, 70]] as const) {
      for (const opaque of [true, false]) {
        const frame = createGeminiFrameMapping(w, h, cw, ch)!;
        const photo = Uint8Array.from({ length: w * h * 4 }, (_, index) => index % 4 === 3 && (opaque || index % 5 === 0) ? 255 : random());
        const before = filtersWasmCallCount(), sent = prepareGeminiFullFrame(photo, frame), back = mapGeminiFullFrame(sent, frame);
        expect(filtersWasmCallCount(), 'both resizes ran in WASM').toBe(before + 2);
        expect(same(sent, plain(() => prepareGeminiFullFrame(photo, frame))), `${w}x${h} sent, opaque ${opaque}`).toBe(true);
        expect(same(back, plain(() => mapGeminiFullFrame(sent, frame))), `${w}x${h} returned, opaque ${opaque}`).toBe(true);
      }
    }
  });

  it('keeps the guide mask nearest-neighbour: only values the mask holds, each from the nearest pixel', () => {
    const guide = prepareGeminiFullFrameMask(mask, mapping);
    for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
      const from = mask[(Math.floor((y + 0.5) * height / 48) * width + Math.floor((x + 0.5) * width / 64)) * 4 + 3]!;
      expect(Array.from(guide.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4))).toEqual([from, from, from, 255]);
    }
  });

  describe('a moved reply', () => {
    const w = 240, h = 180;
    const scene: Shade = (x, y) => 120 + 40 * Math.sin(x / 11 + y / 23) + 25 * Math.sin(y / 8) + ((Math.floor(x / 23) * 3 + Math.floor(y / 17) * 2) % 7 < 2 ? -50 : 0);
    const photo = draw(w, h, scene);
    const permission = Uint8Array.from({ length: photo.length }, (_, index) => {
      const x = (index >> 2) % w, y = Math.floor((index >> 2) / w);
      return x >= 100 && x < 140 && y >= 75 && y < 105 ? 255 : 0;
    });
    const register = (cw: number, ch: number, regional: boolean) => {
      const frame = createGeminiFrameMapping(w, h, cw, ch)!;
      // Drawn afresh at the reply's size, so no resize of ours made it.
      const moved = draw(cw, ch, (x, y) => scene(x * w / cw - 1.5, y * h / ch + 1));
      return registerGeminiCarrierFrame({ candidate: moved, candidateWidth: cw, candidateHeight: ch, reference: roundTrip(photo, frame), mask: permission,
        targetWidth: w, targetHeight: h, mapping: frame, requireFarAgreement: regional });
    };
    it('is put back in one sharp pass, the same with and without WASM', () => {
      const result = register(384, 288, false), again = plain(() => register(384, 288, false));
      expect(result.reRegistered).toBe(true);
      expect([result.shiftX, result.shiftY]).toEqual([1.5, -1]);
      const inner = (pixels: Uint8Array) => Uint8Array.from({ length: 200 * 140 * 4 }, (_, index) => {
        const pixel = index >> 2;
        return pixels[((Math.floor(pixel / 200) + 20) * w + pixel % 200 + 20) * 4 + index % 4]!;
      });
      expect(kept(inner(photo), inner(result.pixels), 200, 140).detail).toBeGreaterThan(0.85);
      expect(same(result.pixels, again.pixels)).toBe(true);
    });
    it('leaves a removal on the tagged mask, sent and returned at its own size, byte for byte as it was', () => {
      const native = createGeminiFrameMapping(w, h, w, h)!, before = filtersWasmCallCount();
      expect(same(prepareGeminiFullFrame(photo, native), photo)).toBe(true);
      expect(same(mapGeminiFullFrame(photo, native), photo)).toBe(true);
      // The moved reply too: this hash is from before the sharper resize.
      const result = register(w, h, true);
      expect(result.reRegistered).toBe(true);
      expect(createHash('sha256').update(result.pixels).digest('hex')).toBe('1cd7cf63f60865a245b1b35d69ccb85c9aa26f36f7e2dda48f317adf1d6ca7d9');
      expect(filtersWasmCallCount()).toBe(before);
    });
  });
});
