import { describe, expect, it } from 'vitest';
import { createGeminiFrameMapping, GEMINI_FOCUS_WINDOW_LIMITS, geminiFrameMappingMeasurements, geminiPasteWeights, mapGeminiFullFrame, pasteGeminiFullFrame, planGeminiFocusWindow, restoreGeminiFullFrame } from './geminiFrameMapping';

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
});
