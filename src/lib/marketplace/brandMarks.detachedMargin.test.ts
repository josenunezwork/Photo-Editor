import { describe, expect, it, vi } from 'vitest';

import {
  DETACHED_MARGIN_TEXT_RULES,
  cleanApprovedDetachedMarginMarks,
  detectOverlayText,
  proposeDetachedMarginMarks,
  type BrandMarkRaster,
} from './brandMarks';
import { canvas, paintRect } from '@/test/brandMarksFixture';

vi.setConfig({ testTimeout: 120_000 });

/** Paints thin-stroke block letters (E/H/L/I-like 2 px stems) in a horizontal line on a plain margin. */
function paintThinGlyphLine(
  image: BrandMarkRaster,
  x0: number,
  y0: number,
  count: number,
  glyphW: number,
  glyphH: number,
  stepX: number,
  rgb: readonly [number, number, number] = [95, 95, 95],
  stroke = 2,
) {
  for (let i = 0; i < count; i++) {
    const gx = x0 + i * stepX;
    // Left vertical stem
    paintRect(image, gx, y0, stroke, glyphH, rgb);
    if (i % 3 === 0) {
      // E-shape thin bars
      paintRect(image, gx, y0, glyphW, stroke, rgb);
      paintRect(image, gx, y0 + Math.floor(glyphH / 2), Math.max(2, glyphW - 2), stroke, rgb);
      paintRect(image, gx, y0 + glyphH - stroke, glyphW, stroke, rgb);
    } else if (i % 3 === 1) {
      // H-shape thin bars
      paintRect(image, gx + glyphW - stroke, y0, stroke, glyphH, rgb);
      paintRect(image, gx, y0 + Math.floor(glyphH / 2), glyphW, stroke, rgb);
    } else {
      // L-shape + i-dot above
      paintRect(image, gx, y0 + glyphH - stroke, glyphW, stroke, rgb);
      paintRect(image, gx + Math.floor(glyphW / 2), y0 - 4, stroke, stroke, rgb);
    }
  }
}

describe('findAndCleanDetachedMarginText and wrong-result guards', () => {
  it('cleans multi-line detached thin-stroke captions on plain margins (including short sibling lines and i-dots)', () => {
    const img = canvas(600, 600, [255, 255, 255]);
    // Main product on the right half
    paintRect(img, 320, 70, 220, 460, [68, 76, 88]);
    // Grounded soft floor shadow beneath product
    paintRect(img, 310, 530, 240, 12, [232, 232, 232]);
    // 3 stacked thin-stroke lines on the left plain margin (gap >= 100 px)
    paintThinGlyphLine(img, 36, 160, 8, 10, 18, 15);
    paintThinGlyphLine(img, 42, 192, 6, 10, 18, 15);
    // Short sibling line (3 glyphs, like "order")
    paintThinGlyphLine(img, 54, 224, 3, 10, 18, 15);

    const res = proposeDetachedMarginMarks(img);
    expect(res.found).toBe(true);
    expect(res.lineCount).toBe(3);
    expect(res.glyphCount).toBeGreaterThanOrEqual(17);
    expect(res.openedFraction).toBeLessThanOrEqual(DETACHED_MARGIN_TEXT_RULES.maxOpenedFraction);
    expect(res.surroundPlainShare).toBeGreaterThanOrEqual(DETACHED_MARGIN_TEXT_RULES.minSurroundPlainShare);
    expect(res.marks.length).toBeGreaterThanOrEqual(1);
    // Without approval, nothing is cleaned; with explicit approval of the proposed crop, detectOverlayText finds nothing and product pixels stay untouched.
    expect(cleanApprovedDetachedMarginMarks(img, []).cleaned).toBe(false);
    const cleaned = cleanApprovedDetachedMarginMarks(img, res.marks.map(m => m.crop));
    expect(cleaned.cleaned).toBe(true);
    expect(cleaned.cleanedRgba).toBeInstanceOf(Uint8Array);
    expect(detectOverlayText({ width: img.width, height: img.height, rgba: cleaned.cleanedRgba! }, null)).toBeNull();
    const productPixel = (300 * 600 + 420) * 4;
    expect([cleaned.cleanedRgba![productPixel], cleaned.cleanedRgba![productPixel + 1], cleaned.cleanedRgba![productPixel + 2]]).toEqual([68, 76, 88]);
  });

  it('never removes a real accessory beside the product (bench, lock, key, or a row of solid hardware)', () => {
    // 1. Bench + lock + key beside a locker
    const withAccessories = canvas(600, 600, [255, 255, 255]);
    paintRect(withAccessories, 330, 60, 220, 470, [60, 72, 90]);
    // Bench
    paintRect(withAccessories, 40, 390, 210, 32, [155, 118, 82]);
    paintRect(withAccessories, 55, 422, 16, 70, [70, 74, 80]);
    paintRect(withAccessories, 215, 422, 16, 70, [70, 74, 80]);
    // Solid padlock + key
    paintRect(withAccessories, 80, 220, 36, 42, [55, 62, 70]);
    paintRect(withAccessories, 140, 232, 20, 20, [145, 140, 128]);
    paintRect(withAccessories, 160, 239, 26, 6, [145, 140, 128]);
    expect(proposeDetachedMarginMarks(withAccessories).found).toBe(false);

    // 2. Row of 6 small solid hardware locks/bolts aligned horizontally (tests morphological opening guard)
    const solidRow = canvas(600, 600, [255, 255, 255]);
    paintRect(solidRow, 340, 60, 210, 470, [65, 74, 88]);
    for (let i = 0; i < 6; i++) {
      paintRect(solidRow, 36 + i * 32, 240, 22, 24, [72, 76, 84]);
    }
    const solidRes = proposeDetachedMarginMarks(solidRow);
    expect(solidRes.found).toBe(false);
  });

  it('never treats a thin-stroke product (wire shelf / wire rack) as margin text', () => {
    const wireRack = canvas(600, 600, [255, 255, 255]);
    // Outer frame and horizontal/vertical 2 px wire grid
    paintRect(wireRack, 150, 80, 300, 3, [80, 84, 90]);
    paintRect(wireRack, 150, 520, 300, 3, [80, 84, 90]);
    paintRect(wireRack, 150, 80, 3, 443, [80, 84, 90]);
    paintRect(wireRack, 447, 80, 3, 443, [80, 84, 90]);
    for (let y = 140; y < 520; y += 60) paintRect(wireRack, 150, y, 300, 2, [88, 92, 98]);
    for (let x = 180; x < 450; x += 24) paintRect(wireRack, x, 80, 2, 440, [96, 100, 106]);
    expect(proposeDetachedMarginMarks(wireRack).found).toBe(false);
  });

  it('leaves the product’s own label on the product completely untouched', () => {
    const labeled = canvas(600, 600, [255, 255, 255]);
    paintRect(labeled, 140, 80, 320, 440, [225, 228, 232]);
    // Label painted directly on the front face of the product
    paintThinGlyphLine(labeled, 200, 220, 8, 10, 18, 15, [40, 44, 52]);
    expect(proposeDetachedMarginMarks(labeled).found).toBe(false);
  });

  it('holds a caption that touches the product’s shadow or sits closer than 1.5% of the photo', () => {
    const touchesShadow = canvas(600, 600, [255, 255, 255]);
    paintRect(touchesShadow, 320, 70, 220, 450, [68, 76, 88]);
    // Continuous soft studio floor shadow extending left under the caption
    paintRect(touchesShadow, 120, 505, 420, 28, [238, 238, 238]);
    // Caption touching the soft shadow
    paintThinGlyphLine(touchesShadow, 125, 494, 8, 10, 18, 15);
    expect(proposeDetachedMarginMarks(touchesShadow).found).toBe(false);

    // Caption separated by only 4 px (< 1.5% of 600 = 9 px)
    const tooClose = canvas(600, 600, [255, 255, 255]);
    paintRect(tooClose, 320, 70, 220, 450, [68, 76, 88]);
    paintThinGlyphLine(tooClose, 198, 220, 8, 10, 18, 15); // ends at 198 + 7*15 + 10 = 313 -> 7 px gap (< 9 px)
    expect(proposeDetachedMarginMarks(tooClose).found).toBe(false);
  });

  it('rejects text over a non-plain background', () => {
    const busy = canvas(600, 600, [215, 210, 200]);
    for (let y = 0; y < 600; y++) {
      for (let x = 0; x < 600; x++) {
        const v = ((x * 13 + y * 29) % 55) - 27;
        const p = (y * 600 + x) * 4;
        busy.rgba[p] = Math.max(0, Math.min(255, 195 + v));
        busy.rgba[p + 1] = Math.max(0, Math.min(255, 190 + v));
        busy.rgba[p + 2] = Math.max(0, Math.min(255, 180 + v));
      }
    }
    paintRect(busy, 320, 70, 220, 460, [48, 56, 68]);
    paintThinGlyphLine(busy, 36, 180, 8, 10, 18, 15, [30, 30, 30]);
    expect(proposeDetachedMarginMarks(busy).found).toBe(false);
  });

  it('rejects repeated hardware shapes (five wire hooks, row of identical pegs) that lack text shape diversity', () => {
    // 1. Five detached wire hooks (thin J-strokes, 208 px from product — exact review Finding #1 construction).
    const hooks = canvas(600, 600, [255, 255, 255]);
    paintRect(hooks, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 5; i++) {
      const hx = 36 + i * 24;
      paintRect(hooks, hx + 6, 220, 2, 22, [70, 74, 82]);
      paintRect(hooks, hx, 240, 8, 2, [70, 74, 82]);
      paintRect(hooks, hx, 234, 2, 8, [70, 74, 82]);
    }
    expect(proposeDetachedMarginMarks(hooks).found).toBe(false);

    // 2. Row of 8 identical thin-stroke pegs / vents (>= 6 glyphs, thin stroke, plain surround, only 1 shape).
    const pegs = canvas(600, 600, [255, 255, 255]);
    paintRect(pegs, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 8; i++) {
      const px = 30 + i * 20;
      paintRect(pegs, px, 220, 2, 20, [75, 78, 84]);
      paintRect(pegs, px, 220, 10, 2, [75, 78, 84]);
      paintRect(pegs, px + 8, 220, 2, 20, [75, 78, 84]);
    }
    expect(proposeDetachedMarginMarks(pegs).found).toBe(false);
  });

  it('rejects a handle next to a real caption without erasing the handle or caption', () => {
    const withHandle = canvas(600, 600, [255, 255, 255]);
    paintRect(withHandle, 340, 70, 200, 460, [68, 76, 88]);
    paintThinGlyphLine(withHandle, 36, 220, 8, 10, 18, 15, [85, 85, 85]);
    // 66-pixel solid handle (6x11) immediately beside the genuine caption inside its padded box.
    paintRect(withHandle, 168, 224, 6, 11, [70, 74, 82]);
    expect(proposeDetachedMarginMarks(withHandle).found).toBe(false);

    // Also test a thicker-stroke solid pull-tab handle (11x6 = 66 px) sitting right below/beside a caption.
    const withWideHandle = canvas(600, 600, [255, 255, 255]);
    paintRect(withWideHandle, 340, 70, 200, 460, [68, 76, 88]);
    paintThinGlyphLine(withWideHandle, 36, 220, 8, 10, 18, 15, [85, 85, 85]);
    paintRect(withWideHandle, 172, 226, 11, 6, [70, 74, 82]);
    expect(proposeDetachedMarginMarks(withWideHandle).found).toBe(false);
  });

  it('never erases lettering sitting on a pale detached lid, shelf, or panel', () => {
    const paleLid = canvas(600, 600, [255, 255, 255]);
    paintRect(paleLid, 340, 70, 200, 460, [68, 76, 88]);
    // Pale detached lid (RGB 240,240,240 — below inkThreshold=22 on white backdrop) with genuine thin lettering on top.
    paintRect(paleLid, 24, 190, 210, 84, [240, 240, 240]);
    paintThinGlyphLine(paleLid, 44, 220, 8, 10, 18, 15, [70, 70, 70]);
    expect(proposeDetachedMarginMarks(paleLid).found).toBe(false);

    // Even paler detached panel (RGB 245,245,245 — delta 10 from white) with lettering on top.
    const palerPanel = canvas(600, 600, [255, 255, 255]);
    paintRect(palerPanel, 340, 70, 200, 460, [68, 76, 88]);
    paintRect(palerPanel, 24, 190, 210, 84, [245, 245, 245]);
    paintThinGlyphLine(palerPanel, 44, 220, 8, 10, 18, 15, [70, 70, 70]);
    expect(proposeDetachedMarginMarks(palerPanel).found).toBe(false);
  });

  it('rejects a dotted leader line and a dimension line with arrowheads and numbers', () => {
    // 1. Standalone dotted leader line
    const dots = canvas(600, 600, [255, 255, 255]);
    paintRect(dots, 360, 70, 200, 460, [68, 76, 88]);
    for (let i = 0; i < 12; i++) {
      paintRect(dots, 36 + i * 16, 228, 4, 4, [90, 90, 90]);
    }
    expect(proposeDetachedMarginMarks(dots).found).toBe(false);

    // 2. Dimension line with arrowheads and numbers:  <----- 36" x 18" ----->
    const dimLine = canvas(600, 600, [255, 255, 255]);
    paintRect(dimLine, 360, 70, 200, 460, [68, 76, 88]);
    // Left arrowhead + left shaft
    for (let k = 0; k < 6; k++) paintRect(dimLine, 24 + k, 229 - k, 2, 1 + 2 * k, [70, 70, 70]);
    paintRect(dimLine, 30, 228, 34, 2, [70, 70, 70]);
    // 6-glyph varied label in the middle
    paintThinGlyphLine(dimLine, 70, 220, 6, 10, 18, 15, [70, 70, 70]);
    // Right shaft + right arrowhead
    paintRect(dimLine, 166, 228, 34, 2, [70, 70, 70]);
    for (let k = 0; k < 6; k++) paintRect(dimLine, 200 - k, 229 - k, 2, 1 + 2 * k, [70, 70, 70]);
    expect(proposeDetachedMarginMarks(dimLine).found).toBe(false);
  });

  it('rejects detached captions exceeding total removed area or component-count caps', () => {
    // Dense block of many genuine thin-stroke varied lines exceeding the count/area cap.
    const hugeCaption = canvas(600, 600, [255, 255, 255]);
    paintRect(hugeCaption, 420, 50, 150, 500, [68, 76, 88]);
    for (let row = 0; row < 14; row++) {
      paintThinGlyphLine(hugeCaption, 24, 40 + row * 34, 16, 10, 18, 18, [85, 85, 85]);
    }
    const res = proposeDetachedMarginMarks(hugeCaption);
    expect(res.found).toBe(false);
  });
});
