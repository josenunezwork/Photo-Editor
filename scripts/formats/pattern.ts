/**
 * The synthetic pattern every file in `tests/fixtures/formats/` encodes, and the
 * expectations the scorer checks it against. Generated pixels only; no photographs.
 *
 * A 64×48 image (landscape, so a dropped orientation or a transposed decode is
 * visible in the size alone) split into four quadrants of distinct colours, so a
 * flip or a rotation moves a known colour to a known corner.
 */
export const PATTERN_WIDTH = 64;
export const PATTERN_HEIGHT = 48;

export type Rgb = readonly [number, number, number];

/** Top-left, top-right, bottom-left, bottom-right. */
export const QUADRANT_COLOURS: readonly [Rgb, Rgb, Rgb, Rgb] = [
  [220, 40, 40],
  [40, 180, 60],
  [40, 70, 220],
  [240, 220, 60],
];

export function quadrantColour(x: number, y: number, width = PATTERN_WIDTH, height = PATTERN_HEIGHT): Rgb {
  const right = x >= width / 2 ? 1 : 0;
  const bottom = y >= height / 2 ? 1 : 0;
  return QUADRANT_COLOURS[bottom * 2 + right];
}

/** Straight RGBA8 pattern pixels. */
export function patternRgba(width = PATTERN_WIDTH, height = PATTERN_HEIGHT): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = quadrantColour(x, y, width, height);
      const i = (y * width + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  return data;
}

/** Points sampled by the scorer: the centre of each quadrant. */
export function samplePoints(width = PATTERN_WIDTH, height = PATTERN_HEIGHT): readonly { x: number; y: number; expected: Rgb }[] {
  const xs = [Math.floor(width / 4), Math.floor((width * 3) / 4)];
  const ys = [Math.floor(height / 4), Math.floor((height * 3) / 4)];
  return ys.flatMap(y => xs.map(x => ({ x, y, expected: quadrantColour(x, y, width, height) })));
}

export interface CorpusEntry {
  readonly file: string;
  readonly kind: string;
  /** Mean absolute per-channel error allowed at the sample points (lossy codecs, CMYK and wide-gamut round trips). */
  readonly tolerance: number;
  /** Layer count a layered format must open with; omitted for flat files. */
  readonly layers?: number;
}

export const CORPUS: readonly CorpusEntry[] = [
  { file: 'png-8bit.png', kind: 'PNG 8-bit sRGB', tolerance: 2 },
  { file: 'png-16bit.png', kind: 'PNG 16-bit', tolerance: 3 },
  { file: 'png-display-p3.png', kind: 'PNG with Display P3 profile', tolerance: 8 },
  { file: 'jpeg-srgb.jpg', kind: 'JPEG sRGB', tolerance: 12 },
  { file: 'jpeg-exif-rotate90.jpg', kind: 'JPEG stored portrait, EXIF orientation 6', tolerance: 12 },
  { file: 'jpeg-adobergb.jpg', kind: 'JPEG with Adobe RGB profile', tolerance: 14 },
  { file: 'jpeg-cmyk.jpg', kind: 'JPEG CMYK', tolerance: 40 },
  { file: 'webp-lossless.webp', kind: 'WebP lossless', tolerance: 2 },
  { file: 'avif.avif', kind: 'AVIF', tolerance: 14 },
  { file: 'heic.heic', kind: 'HEIC (iPhone format)', tolerance: 14 },
  { file: 'tiff-rgb.tif', kind: 'TIFF uncompressed RGB', tolerance: 2 },
  { file: 'tiff-lzw.tif', kind: 'TIFF LZW', tolerance: 2 },
  { file: 'tiff-cmyk.tif', kind: 'TIFF CMYK', tolerance: 40 },
  { file: 'psd-layered.psd', kind: 'PSD with two layers', tolerance: 2, layers: 2 },
];
