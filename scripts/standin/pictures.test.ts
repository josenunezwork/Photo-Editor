import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import {
  STANDIN_PICTURE_EDGE, STANDIN_PICTURE_LIMIT, decodeStandInIndex, drawStandInPicture, standInBackdrop, standInPictureName,
} from './pictures';

/** JPEG encode and decode, as a picture travels through a drop and a decoder. */
function throughJpeg(rgba: Uint8ClampedArray, width: number, height: number, quality: number) {
  const decoded = jpeg.decode(jpeg.encode({ data: rgba, width, height }, quality).data, { useTArray: true, formatAsRGBA: true });
  return { rgba: decoded.data, width: decoded.width, height: decoded.height };
}

/** Bilinear resample to any size, as a preview or an upload downscale does. */
function resample(rgba: ArrayLike<number>, width: number, height: number, toWidth: number, toHeight: number) {
  const out = new Uint8ClampedArray(toWidth * toHeight * 4);
  for (let y = 0; y < toHeight; y++) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * height / toHeight - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < toWidth; x++) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * width / toWidth - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(width - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < 4; c++) {
        const at = (row: number, column: number) => rgba[(row * width + column) * 4 + c]!;
        out[(y * toWidth + x) * 4 + c] = (at(y0, x0) * (1 - fx) + at(y0, x1) * fx) * (1 - fy) + (at(y1, x0) * (1 - fx) + at(y1, x1) * fx) * fy;
      }
    }
  }
  return out;
}

describe('stand-in pictures', () => {
  it('every index decodes from the drawn pixels, after a JPEG round trip, and after downscales to odd sizes', () => {
    for (let index = 0; index < STANDIN_PICTURE_LIMIT; index++) {
      for (const kind of ['fits', 'too-small'] as const) {
        const picture = drawStandInPicture(index, kind);
        expect(decodeStandInIndex(picture.rgba, picture.width, picture.height)).toBe(index);
        const jpegged = throughJpeg(picture.rgba, picture.width, picture.height, 75);
        expect(decodeStandInIndex(jpegged.rgba, jpegged.width, jpegged.height)).toBe(index);
        for (const [w, h] of [[160, 160], [97, 61], [32, 32]] as const) {
          const small = resample(jpegged.rgba, jpegged.width, jpegged.height, w, h);
          expect(decodeStandInIndex(small, w, h)).toBe(index);
          const again = throughJpeg(small, w, h, 60);
          expect(decodeStandInIndex(again.rgba, w, h)).toBe(index);
        }
      }
    }
  });

  it('a picture that is not a stand-in decodes as no index', () => {
    const edge = 64;
    let seed = 7;
    const noise = new Uint8ClampedArray(edge * edge * 4).map((_, i) => (i % 4 === 3 ? 255 : (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 256));
    expect(decodeStandInIndex(noise, edge, edge)).toBeNull();
    // Two flat corners that name different entries, as a two-tone backdrop or a gradient would.
    const split = drawStandInPicture(3, 'fits', edge);
    const [r, g, b] = standInBackdrop(5);
    for (let i = (edge * edge / 2) * 4; i < split.rgba.length; i += 4) split.rgba.set([r, g, b], i);
    expect(decodeStandInIndex(split.rgba, edge, edge)).toBeNull();
    // A backdrop between palette levels.
    const between = drawStandInPicture(0, 'fits', edge).rgba.map((value, i) => (i % 4 === 3 ? value : value === 176 ? 192 : value));
    expect(decodeStandInIndex(between, edge, edge)).toBeNull();
    expect(decodeStandInIndex(split.rgba, 8, 8)).toBeNull();
    expect(decodeStandInIndex(new Uint8ClampedArray(4), edge, edge)).toBeNull();
  });

  it('backdrops are distinct, products differ by kind, and names are plain one-based stand-in names', () => {
    expect(new Set(Array.from({ length: STANDIN_PICTURE_LIMIT }, (_, i) => standInBackdrop(i).join())).size).toBe(STANDIN_PICTURE_LIMIT);
    const dark = (rgba: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < rgba.length; i += 4) if (rgba[i]! < 100) n++; return n; };
    const fits = drawStandInPicture(0, 'fits'), small = drawStandInPicture(0, 'too-small');
    expect(fits.width).toBe(STANDIN_PICTURE_EDGE);
    expect(dark(fits.rgba) / (fits.width * fits.height)).toBeGreaterThan(0.25);
    expect(dark(small.rgba) / (small.width * small.height)).toBeLessThan(0.02);
    expect(standInPictureName(0)).toBe('standin-01.jpg');
    expect(standInPictureName(26)).toBe('standin-27.jpg');
    for (let i = 0; i < STANDIN_PICTURE_LIMIT; i++) expect(standInPictureName(i)).not.toMatch(/holdout|heldout|[/\\]/i);
    expect(() => drawStandInPicture(STANDIN_PICTURE_LIMIT, 'fits')).toThrow(RangeError);
    expect(() => drawStandInPicture(-1, 'fits')).toThrow(RangeError);
    expect(() => drawStandInPicture(0, 'fits', 32)).toThrow(RangeError);
  });
});
