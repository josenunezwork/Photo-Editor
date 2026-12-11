import { describe, expect, it } from 'vitest';
import { downscaleForBrandMarkLearning, proposeDetachedMarginMarks, type BrandMarkRaster } from './brandMarks';

// Speed rewrite guard for the margin-mark scan: the downscale must stay byte-identical to the pre-change
// per-output-pixel loop (kept below as the reference), and the proposer must return the same proposals it
// returned before the rewrite (goldens recorded from the pre-change code, crops reduced to a byte hash).

/** Pre-change `downscaleForBrandMarkLearning`, verbatim. */
function referenceDownscale(image: BrandMarkRaster, maxEdge = 768): BrandMarkRaster {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxEdge || image.width < 1 || image.height < 1 || image.rgba.length !== image.width * image.height * 4) {
    return image;
  }
  const scale = maxEdge / longest;
  const dw = Math.max(1, Math.round(image.width * scale));
  const dh = Math.max(1, Math.round(image.height * scale));
  const rgba = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * image.height / dh);
    const y1 = Math.max(y0 + 1, Math.ceil((y + 1) * image.height / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * image.width / dw);
      const x1 = Math.max(x0 + 1, Math.ceil((x + 1) * image.width / dw));
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const p = (sy * image.width + sx) * 4;
          r += image.rgba[p]!;
          g += image.rgba[p + 1]!;
          b += image.rgba[p + 2]!;
          a += image.rgba[p + 3]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      const o = (y * dw + x) * 4;
      rgba[o] = Math.round(r / count);
      rgba[o + 1] = Math.round(g / count);
      rgba[o + 2] = Math.round(b / count);
      rgba[o + 3] = Math.round(a / count);
    }
  }
  return { width: dw, height: dh, rgba };
}

/** Deterministic noise raster with every byte value present, including alpha. */
function noise(width: number, height: number, seed: number): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  let s = seed >>> 0;
  for (let i = 0; i < rgba.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    rgba[i] = s >>> 24;
  }
  return { width, height, rgba };
}

function canvas(width: number, height: number, rgb: readonly [number, number, number]): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = rgb[0]; rgba[i + 1] = rgb[1]; rgba[i + 2] = rgb[2]; rgba[i + 3] = 255; }
  return { width, height, rgba };
}

function rect(img: BrandMarkRaster, x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number], alpha = 255) {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      const p = (y * img.width + x) * 4;
      img.rgba[p] = rgb[0]; img.rgba[p + 1] = rgb[1]; img.rgba[p + 2] = rgb[2]; img.rgba[p + 3] = alpha;
    }
  }
}

/** Thin-stroke E/H/L-like glyphs in a row, scaled by `u` from a 600 px design. */
function glyphLine(img: BrandMarkRaster, u: number, x0: number, y0: number, count: number, rgb: readonly [number, number, number] = [95, 95, 95]) {
  const gw = Math.round(10 * u), gh = Math.round(18 * u), step = Math.round(15 * u), s = Math.max(1, Math.round(2 * u));
  for (let i = 0; i < count; i++) {
    const gx = Math.round(x0 * u) + i * step, gy = Math.round(y0 * u);
    rect(img, gx, gy, s, gh, rgb);
    if (i % 3 === 0) {
      rect(img, gx, gy, gw, s, rgb); rect(img, gx, gy + (gh >> 1), gw - s, s, rgb); rect(img, gx, gy + gh - s, gw, s, rgb);
    } else if (i % 3 === 1) {
      rect(img, gx + gw - s, gy, s, gh, rgb); rect(img, gx, gy + (gh >> 1), gw, s, rgb);
    } else {
      rect(img, gx, gy + gh - s, gw, s, rgb); rect(img, gx + (gw >> 1), gy - 2 * s, s, s, rgb);
    }
  }
}

/** Product on the right with a floor shadow; options add a caption, a sweep gradient, a tint or transparency. */
function scene(width: number, height: number, opts: {
  caption?: boolean;
  shadow?: boolean;
  touching?: boolean;
  gradient?: boolean;
  backdrop?: readonly [number, number, number];
  transparentPatch?: boolean;
} = {}): BrandMarkRaster {
  const bd = opts.backdrop ?? [255, 255, 255];
  const img = canvas(width, height, bd);
  if (opts.gradient) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const fall = Math.round(22 * (y / height) + 8 * (x / width));
      img.rgba[p] = bd[0] - fall; img.rgba[p + 1] = bd[1] - fall; img.rgba[p + 2] = bd[2] - fall;
    }
  }
  const u = Math.min(width, height) / 600;
  rect(img, Math.round(width * 0.53), Math.round(height * 0.12), Math.round(width * 0.37), Math.round(height * 0.76), [68, 76, 88]);
  if (opts.shadow !== false) {
    rect(img, Math.round(width * 0.52), Math.round(height * 0.88), Math.round(width * 0.4), Math.round(12 * u), [232, 232, 232]);
  }
  if (opts.caption) {
    glyphLine(img, u, 36, 160, 8);
    glyphLine(img, u, 42, 192, 6);
    glyphLine(img, u, 54, 224, 3);
  }
  if (opts.touching) glyphLine(img, u, width * 0.53 / u - 70, 300, 6);
  if (opts.transparentPatch) rect(img, Math.round(width * 0.05), Math.round(height * 0.62), Math.round(width * 0.1), Math.round(height * 0.1), [0, 0, 0], 0);
  return img;
}

/** White 1500x1100 frame, product on the right, one caption line, optionally on a flat patch of grey `patch`. */
function thresholdScene(patch: number | null, captionRgb: readonly [number, number, number]): BrandMarkRaster {
  const img = canvas(1500, 1100, [255, 255, 255]);
  rect(img, 800, 130, 560, 840, [68, 76, 88]);
  if (patch !== null) rect(img, 60, 250, 420, 220, [patch, patch, patch]);
  glyphLine(img, 1100 / 600, 50, 160, 8, captionRgb);
  glyphLine(img, 1100 / 600, 56, 190, 6, captionRgb);
  return img;
}

function hashBytes(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** The whole proposal, with each crop's pixels reduced to a hash so goldens stay small. */
function digest(image: BrandMarkRaster) {
  const res = proposeDetachedMarginMarks(image);
  return {
    ...res,
    marks: res.marks.map(m => ({
      ...m,
      crop: { width: m.crop.width, height: m.crop.height, rgba: hashBytes(m.crop.rgba) },
      ink: hashBytes(m.ink),
    })),
  };
}

describe('downscaleForBrandMarkLearning stays byte-identical', () => {
  it.each([
    ['12 MP', 4000, 3000],
    ['24 MP', 6000, 4000],
    ['odd', 1001, 777],
    ['portrait odd', 701, 1999],
    ['exact edge 768', 768, 500],
    ['edge 769', 769, 400],
    ['edge 769 portrait', 300, 769],
    ['thin strip', 5000, 3],
  ])('%s (%ix%i)', (_name, width, height) => {
    const src = noise(width, height, width * 7919 + height);
    const want = referenceDownscale(src);
    const got = downscaleForBrandMarkLearning(src);
    expect([got.width, got.height]).toEqual([want.width, want.height]);
    expect(Buffer.from(got.rgba).equals(Buffer.from(want.rgba))).toBe(true);
    if (want === src) expect(got).toBe(src);
  });

  it('keeps a custom max edge and a mismatched buffer as before', () => {
    const src = noise(900, 650, 3);
    expect(Buffer.from(downscaleForBrandMarkLearning(src, 200).rgba).equals(Buffer.from(referenceDownscale(src, 200).rgba))).toBe(true);
    // Spans wider than 256 pixels and a buffer not on a 4-byte boundary take the byte-wise path.
    const wide = noise(5000, 40, 5);
    expect(Buffer.from(downscaleForBrandMarkLearning(wide, 16).rgba).equals(Buffer.from(referenceDownscale(wide, 16).rgba))).toBe(true);
    const backing = new Uint8Array(1200 * 900 * 4 + 1);
    backing.set(noise(1200, 900, 9).rgba, 1);
    const unaligned = { width: 1200, height: 900, rgba: backing.subarray(1) };
    expect(Buffer.from(downscaleForBrandMarkLearning(unaligned).rgba).equals(Buffer.from(referenceDownscale(unaligned).rgba))).toBe(true);
    const bad = { width: 1000, height: 1000, rgba: new Uint8Array(16) };
    expect(downscaleForBrandMarkLearning(bad)).toBe(bad);
  });
});

const PROPOSAL_CASES: ReadonlyArray<readonly [string, () => BrandMarkRaster]> = [
  ['caption 600 native', () => scene(600, 600, { caption: true })],
  ['caption 2000x1500 scaled', () => scene(2000, 1500, { caption: true })],
  ['caption on gradient sweep 1600x1200', () => scene(1600, 1200, { caption: true, gradient: true })],
  ['caption on beige backdrop 1401x1001', () => scene(1401, 1001, { caption: true, backdrop: [236, 226, 208] })],
  ['floor shadow, no mark 1800x1350', () => scene(1800, 1350)],
  ['no mark, no shadow 900x700', () => scene(900, 700, { shadow: false })],
  ['mark touching product 1500x1500', () => scene(1500, 1500, { caption: true, touching: true })],
  ['transparent margin patch 1500x1000', () => scene(1500, 1000, { caption: true, transparentPatch: true })],
  ['noise backdrop 1500x1000', () => noise(1500, 1000, 11)],
  ['blank backdrop 800x600', () => canvas(800, 600, [250, 250, 250])],
  // Exactly at, and one level past, the soft-object and ink thresholds: a one-level drift in a plane flips the verdict.
  ['patch at the soft-object threshold', () => thresholdScene(255 - 8, [95, 95, 95])],
  ['patch one past the soft-object threshold', () => thresholdScene(255 - 9, [95, 95, 95])],
  ['caption at the ink threshold', () => thresholdScene(null, [255 - 22, 255 - 22, 255 - 22])],
  ['caption one past the ink threshold', () => thresholdScene(null, [255 - 23, 255 - 23, 255 - 23])],
  // Glyph-shaped ink only inside the product's clearance: passes the early count, rejected by the anchor-line check.
  ['glyphs only beside the product 1500x1100', () => {
    const img = canvas(1500, 1100, [255, 255, 255]);
    rect(img, 800, 130, 560, 840, [68, 76, 88]);
    glyphLine(img, 1100 / 600, 380, 200, 6);
    return img;
  }],
  ['caption on a pale card 1500x1100', () => {
    const img = canvas(1500, 1100, [255, 255, 255]);
    rect(img, 800, 130, 560, 840, [68, 76, 88]);
    rect(img, 60, 250, 420, 220, [238, 238, 238]);
    glyphLine(img, 1100 / 600, 50, 160, 8);
    return img;
  }],
];

describe('proposeDetachedMarginMarks returns the pre-change proposals', () => {
  it.each(PROPOSAL_CASES.map(([name, make]) => [name, make] as const))('%s', (name, make) => {
    expect(digest(make())).toEqual(GOLDEN[name]);
  });
});

// Recorded from the pre-change code (cx/w-markscan base 1df173062dd4).
const GOLDEN: Record<string, unknown> = {
  "caption 600 native": {"found": true, "marks": [{"box": {"x": 36, "y": 156, "width": 115, "height": 86}, "paddedBox": {"x": 23, "y": 147, "width": 141, "height": 108}, "backgroundRgb": [255, 255, 255], "crop": {"width": 115, "height": 86, "rgba": "28389b65"}, "ink": "21c37cdd"}], "blockBoxes": [{"x": 23, "y": 147, "width": 141, "height": 108}], "lineCount": 3, "glyphCount": 22, "inkPixelsNative": 1264, "maxStrokeRadiusPx": 1.4142135623730951, "openedFraction": 0, "minGapToProductPx": 168, "surroundPlainShare": 1},
  "caption 2000x1500 scaled": {"found": true, "marks": [{"box": {"x": 90, "y": 390, "width": 291, "height": 215}, "paddedBox": {"x": 62, "y": 372, "width": 348, "height": 261}, "backgroundRgb": [255, 255, 255], "crop": {"width": 291, "height": 215, "rgba": "a83a8525"}, "ink": "a8da4a05"}], "blockBoxes": [{"x": 62, "y": 372, "width": 348, "height": 261}], "lineCount": 3, "glyphCount": 22, "inkPixelsNative": 7900, "maxStrokeRadiusPx": 3.605551275463989, "openedFraction": 0, "minGapToProductPx": 680, "surroundPlainShare": 1},
  "caption on gradient sweep 1600x1200": {"found": true, "marks": [{"box": {"x": 72, "y": 312, "width": 230, "height": 172}, "paddedBox": {"x": 48, "y": 296, "width": 277, "height": 211}, "backgroundRgb": [247, 247, 247], "crop": {"width": 230, "height": 172, "rgba": "48a5d345"}, "ink": "a72f2125"}], "blockBoxes": [{"x": 48, "y": 296, "width": 277, "height": 211}], "lineCount": 3, "glyphCount": 22, "inkPixelsNative": 5056, "maxStrokeRadiusPx": 2.8284271247461903, "openedFraction": 0, "minGapToProductPx": 547.4285714285714, "surroundPlainShare": 1},
  "caption on beige backdrop 1401x1001": {"found": true, "marks": [{"box": {"x": 60, "y": 261, "width": 192, "height": 143}, "paddedBox": {"x": 40, "y": 247, "width": 233, "height": 178}, "backgroundRgb": [236, 226, 208], "crop": {"width": 192, "height": 143, "rgba": "3093f761"}, "ink": "c532817e"}], "blockBoxes": [{"x": 40, "y": 247, "width": 233, "height": 178}], "lineCount": 3, "glyphCount": 22, "inkPixelsNative": 3225, "maxStrokeRadiusPx": 2.23606797749979, "openedFraction": 0, "minGapToProductPx": 491.35071428571433, "surroundPlainShare": 1},
  "floor shadow, no mark 1800x1350": {"found": false, "reasonIfRejected": "no-anchor-text-line", "marks": [], "blockBoxes": [], "lineCount": 0, "glyphCount": 0, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "no mark, no shadow 900x700": {"found": false, "reasonIfRejected": "no-anchor-text-line", "marks": [], "blockBoxes": [], "lineCount": 0, "glyphCount": 0, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "mark touching product 1500x1500": {"found": true, "marks": [{"box": {"x": 90, "y": 390, "width": 291, "height": 215}, "paddedBox": {"x": 62, "y": 372, "width": 347, "height": 261}, "backgroundRgb": [255, 255, 255], "crop": {"width": 291, "height": 215, "rgba": "a83a8525"}, "ink": "a8da4a05"}], "blockBoxes": [{"x": 62, "y": 372, "width": 347, "height": 261}], "lineCount": 3, "glyphCount": 22, "inkPixelsNative": 7900, "maxStrokeRadiusPx": 3.605551275463989, "openedFraction": 0, "minGapToProductPx": 414.6428571428571, "surroundPlainShare": 1},
  "transparent margin patch 1500x1000": {"found": true, "marks": [{"box": {"x": 60, "y": 261, "width": 192, "height": 142}, "paddedBox": {"x": 40, "y": 246, "width": 232, "height": 177}, "backgroundRgb": [255, 255, 255], "crop": {"width": 192, "height": 142, "rgba": "7485db61"}, "ink": "167d107e"}], "blockBoxes": [{"x": 40, "y": 246, "width": 232, "height": 177}], "lineCount": 3, "glyphCount": 22, "inkPixelsNative": 3225, "maxStrokeRadiusPx": 2.23606797749979, "openedFraction": 0, "minGapToProductPx": 544.2857142857142, "surroundPlainShare": 1},
  "noise backdrop 1500x1000": {"found": false, "reasonIfRejected": "non-plain-backdrop", "marks": [], "blockBoxes": [], "lineCount": 0, "glyphCount": 0, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "blank backdrop 800x600": {"found": false, "reasonIfRejected": "no-main-product", "marks": [], "blockBoxes": [], "lineCount": 0, "glyphCount": 0, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "patch at the soft-object threshold": {"found": false, "reasonIfRejected": "non-plain-surround", "marks": [], "blockBoxes": [{"x": 70, "y": 270, "width": 259, "height": 134}], "lineCount": 2, "glyphCount": 18, "inkPixelsNative": 3756, "maxStrokeRadiusPx": 2.8284271247461903, "openedFraction": 0, "minGapToProductPx": 495, "surroundPlainShare": 1},
  "patch one past the soft-object threshold": {"found": false, "reasonIfRejected": "on-other-object", "marks": [], "blockBoxes": [], "lineCount": 2, "glyphCount": 18, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "caption at the ink threshold": {"found": false, "reasonIfRejected": "no-anchor-text-line", "marks": [], "blockBoxes": [], "lineCount": 0, "glyphCount": 0, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "caption one past the ink threshold": {"found": true, "marks": [{"box": {"x": 92, "y": 285, "width": 214, "height": 96}, "paddedBox": {"x": 70, "y": 270, "width": 259, "height": 134}, "backgroundRgb": [255, 255, 255], "crop": {"width": 214, "height": 96, "rgba": "32153685"}, "ink": "59929579"}], "blockBoxes": [{"x": 70, "y": 270, "width": 259, "height": 134}], "lineCount": 2, "glyphCount": 18, "inkPixelsNative": 3756, "maxStrokeRadiusPx": 2.8284271247461903, "openedFraction": 0, "minGapToProductPx": 495, "surroundPlainShare": 1},
  "glyphs only beside the product 1500x1100": {"found": false, "reasonIfRejected": "no-anchor-text-line", "marks": [], "blockBoxes": [], "lineCount": 0, "glyphCount": 0, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
  "caption on a pale card 1500x1100": {"found": false, "reasonIfRejected": "on-other-object", "marks": [], "blockBoxes": [], "lineCount": 1, "glyphCount": 10, "inkPixelsNative": 0, "maxStrokeRadiusPx": 0, "openedFraction": 0, "minGapToProductPx": 0, "surroundPlainShare": 0},
};
