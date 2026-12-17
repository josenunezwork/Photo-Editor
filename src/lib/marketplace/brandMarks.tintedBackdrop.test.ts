import { describe, expect, it, vi } from 'vitest';

import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { checkSourceCornerZonesEmpty, findBrandMark, learnBrandMarks, type BrandMarkRaster } from './brandMarks';

vi.setConfig({ testTimeout: 120_000 });

type Rgb = readonly [number, number, number];

function canvas(width: number, height: number): BrandMarkRaster {
  return { width, height, rgba: new Uint8Array(width * height * 4).fill(255) };
}

function paintRect(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number, rgb: Rgb) {
  for (let y = Math.max(0, y0); y < Math.min(image.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(image.width, x0 + w); x++) {
      const p = (y * image.width + x) * 4;
      image.rgba[p] = rgb[0]; image.rgba[p + 1] = rgb[1]; image.rgba[p + 2] = rgb[2]; image.rgba[p + 3] = 255;
    }
  }
}

/** A dark two-row wordmark with a red rule, the shape of the catalogue's corner logo. */
function paintWordmark(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
  const topH = Math.max(4, Math.round(h * 0.56));
  for (let k = 0; k < 8; k++) {
    const gx = x0 + Math.round((k * w) / 8.2), gw = Math.max(2, Math.round(w * 0.085));
    paintRect(image, gx, y0, gw, topH, [25, 32, 48]);
  }
  paintRect(image, x0, y0 + Math.round(h * 0.66), w, Math.max(1, Math.round(h * 0.06)), [175, 45, 45]);
  const subY = y0 + Math.round(h * 0.78), subH = Math.max(2, h - (subY - y0));
  for (let k = 0; k < 10; k++) paintRect(image, x0 + Math.round((k * w) / 10.2), subY, Math.max(1, Math.round(w * 0.065)), subH, [45, 52, 68]);
}

const PRODUCTS: readonly { rect: readonly [number, number, number, number]; rgb: Rgb }[] = [
  { rect: [80, 40, 150, 220], rgb: [145, 148, 154] },
  { rect: [95, 50, 120, 200], rgb: [42, 98, 158] },
  { rect: [70, 60, 170, 190], rgb: [120, 84, 60] },
  { rect: [100, 35, 110, 235], rgb: [60, 62, 66] },
];

/** White studio scenes: one product each and the same wordmark in the bottom-right corner. */
function whiteScenes(): BrandMarkRaster[] {
  return PRODUCTS.map(({ rect, rgb }) => {
    const image = canvas(320, 320);
    paintRect(image, rect[0], rect[1], rect[2], rect[3], rgb);
    paintWordmark(image, 236, 294, 78, 20);
    return image;
  });
}

/**
 * Re-lights a white-backdrop photo onto a tinted backdrop the way a camera would see it: every pixel is multiplied in
 * linear light by the backdrop's colour, with an optional smooth radial falloff toward the frame edges.
 */
function relight(image: BrandMarkRaster, backdrop: Rgb, falloff: number): BrandMarkRaster {
  const out = new Uint8Array(image.rgba.length);
  const gain = backdrop.map(v => srgbToLinearChannel(v / 255));
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const r2 = ((x - image.width / 2) / image.width) ** 2 + ((y - image.height * 0.45) / image.height) ** 2;
    const light = 1 - falloff * r2 * 2;
    const p = (y * image.width + x) * 4;
    for (let c = 0; c < 3; c++) {
      out[p + c] = Math.round(255 * linearToSrgbChannel(srgbToLinearChannel(image.rgba[p + c]! / 255) * gain[c]! * light));
    }
    out[p + 3] = 255;
  }
  return { width: image.width, height: image.height, rgba: out };
}

function productMask(image: BrandMarkRaster, index: number): Uint8Array {
  const [x0, y0, w, h] = PRODUCTS[index]!.rect;
  const alpha = new Uint8Array(image.width * image.height);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) alpha[y * image.width + x] = 255;
  return alpha;
}

const BEIGE: Rgb = [232, 218, 192];
const LIGHT_GREY: Rgb = [214, 214, 212];

describe('corner logo on a measured tinted backdrop', () => {
  const cases: readonly { name: string; backdrop: Rgb; falloff: number }[] = [
    { name: 'flat beige', backdrop: BEIGE, falloff: 0 },
    { name: 'beige with lighting falloff', backdrop: BEIGE, falloff: 0.15 },
    { name: 'light grey with lighting falloff', backdrop: LIGHT_GREY, falloff: 0.3 },
  ];

  for (const { name, backdrop, falloff } of cases) {
    it(`learns, matches and verifies the logo on ${name} as on white`, () => {
      const scenes = whiteScenes().map(image => relight(image, backdrop, falloff));
      const set = learnBrandMarks(scenes);
      expect(set.templates.map(t => t.corner)).toEqual(['bottom-right']);
      scenes.forEach((scene, i) => {
        const hit = findBrandMark(scene, set);
        expect(hit, `scene ${i}`).not.toBeNull();
        expect(hit!.onPlainBackground).toBe(true);
        expect(hit!.touchesProduct).toBe(false);
        expect(hit!.hasUnexplainedInk).toBe(false);
        // The fill colour is the measured backdrop beside the logo, never white.
        const p = ((hit!.box.y - 4) * scene.width + hit!.box.x) * 4;
        for (let c = 0; c < 3; c++) expect(Math.abs(hit!.backgroundRgb[c]! - scene.rgba[p + c]!)).toBeLessThanOrEqual(3);
        // Every ink pixel the logo explains is cleared with that fill; the frame's corners then read as empty.
        const cleaned = { ...scene, rgba: scene.rgba.slice() };
        for (let y = 0; y < hit!.box.height; y++) for (let x = 0; x < hit!.box.width; x++) {
          if (!hit!.ink[y * hit!.box.width + x]) continue;
          const q = ((hit!.box.y + y) * scene.width + hit!.box.x + x) * 4;
          for (let c = 0; c < 3; c++) cleaned.rgba[q + c] = hit!.backgroundRgb[c]!;
        }
        expect(checkSourceCornerZonesEmpty(cleaned, productMask(scene, i))).toEqual({ empty: true });
        expect(checkSourceCornerZonesEmpty(scene, productMask(scene, i))).toMatchObject({ empty: false, corner: 'bottom-right' });
      });
    });
  }

  it('still refuses a tinted card in the corner that the frame border does not share', () => {
    // White frame with a beige card pasted under the logo: the corner is uniform but not the frame's backdrop.
    const scenes = whiteScenes().map(image => {
      const out = { ...image, rgba: image.rgba.slice() };
      for (let y = 250; y < 320; y++) for (let x = 200; x < 320; x++) {
        const p = (y * 320 + x) * 4;
        if (out.rgba[p] === 255 && out.rgba[p + 1] === 255 && out.rgba[p + 2] === 255) { out.rgba[p] = 232; out.rgba[p + 1] = 218; out.rgba[p + 2] = 192; }
      }
      return out;
    });
    // Learning from the tinted scenes themselves yields no template, so learn the mark from the white frames.
    const set = learnBrandMarks(whiteScenes());
    expect(set.templates.length).toBeGreaterThan(0);
    for (const scene of scenes) {
      const hit = findBrandMark(scene, set);
      expect(hit).not.toBeNull();
      expect(hit!.onPlainBackground).toBe(false);
    }
  });
});
