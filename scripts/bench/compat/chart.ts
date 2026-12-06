/**
 * The procedural test chart every corpus file is made from. Never a photograph: an 8x4 grid of
 * 30x40 cells holding saturated patches, a grey ramp, a horizontal gradient, text-like edges,
 * mid-tone colours and an alpha ramp. Values are sRGB-encoded floats in 0..1.
 */

export const CHART_WIDTH = 240;
export const CHART_HEIGHT = 160;
const CELL_W = 30;
const CELL_H = 40;

/** Float RGBA image, sRGB-encoded, straight alpha, 0..1. */
export interface FloatImage {
  readonly width: number;
  readonly height: number;
  readonly data: Float64Array;
}

export interface SamplePoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** Half-width of the averaging window around each sample point (a 5x5 window). */
export const SAMPLE_RADIUS = 2;

const PATCHES_ROW0: readonly [string, number, number, number][] = [
  ['red', 255, 0, 0], ['green', 0, 255, 0], ['blue', 0, 0, 255], ['cyan', 0, 255, 255],
  ['magenta', 255, 0, 255], ['yellow', 255, 255, 0], ['white', 255, 255, 255], ['black', 0, 0, 0],
];
const GREYS = [16, 48, 80, 112, 144, 176, 208, 240];
const MIDS: readonly [string, number, number, number][] = [
  ['orange', 230, 120, 40], ['teal', 40, 150, 160], ['purple', 120, 60, 170], ['skin', 210, 160, 130],
];
const ALPHA_COLOUR = [40, 160, 80] as const;
const ALPHAS = [0, 64, 128, 255];

/** The chart at its natural orientation, with its alpha region. */
export function makeChart(): FloatImage {
  const width = CHART_WIDTH;
  const height = CHART_HEIGHT;
  const data = new Float64Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const col = Math.floor(x / CELL_W);
      const row = Math.floor(y / CELL_H);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (row === 0) [, r, g, b] = PATCHES_ROW0[col]!;
      else if (row === 1) r = g = b = GREYS[col]!;
      else if (row === 2 && col < 4) {
        const t = (x + 0.5) / (CELL_W * 4);
        r = 255 * (1 - t);
        g = 64;
        b = 255 * t;
      } else if (row === 2) {
        // Text-like edges: 1px and 2px bars, then blocky glyph strokes.
        const lx = x - CELL_W * 4;
        const ly = y - CELL_H * 2;
        const on = col === 4 ? lx % 2 === 0
          : col === 5 ? Math.floor(lx / 2) % 2 === 0
            : ((Math.floor(lx / 3) + Math.floor(ly / 5)) % 3 === 0) || (ly % 10 < 2);
        r = g = b = on ? 0 : 255;
      } else if (col < 4) [, r, g, b] = MIDS[col]!;
      else {
        [r, g, b] = ALPHA_COLOUR;
        a = ALPHAS[col - 4]!;
      }
      const o = (y * width + x) * 4;
      data[o] = r / 255;
      data[o + 1] = g / 255;
      data[o + 2] = b / 255;
      data[o + 3] = a / 255;
    }
  }
  return { width, height, data };
}

/** Sample points: every cell centre except the text-like edge cells. */
export function samplePoints(): SamplePoint[] {
  const points: SamplePoint[] = [];
  const centre = (col: number, row: number) => ({ x: col * CELL_W + CELL_W / 2, y: row * CELL_H + CELL_H / 2 });
  PATCHES_ROW0.forEach(([name], col) => points.push({ id: name, ...centre(col, 0) }));
  GREYS.forEach((value, col) => points.push({ id: 'grey' + value.toString(), ...centre(col, 1) }));
  for (let col = 0; col < 4; col += 1) points.push({ id: 'gradient' + col.toString(), ...centre(col, 2) });
  MIDS.forEach(([name], col) => points.push({ id: name, ...centre(col, 3) }));
  ALPHAS.forEach((alpha, i) => points.push({ id: 'alpha' + alpha.toString(), ...centre(4 + i, 3) }));
  return points;
}

export function mapPixels(image: FloatImage, fn: (r: number, g: number, b: number, a: number) => readonly [number, number, number, number]): FloatImage {
  const data = new Float64Array(image.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const out = fn(image.data[i]!, image.data[i + 1]!, image.data[i + 2]!, image.data[i + 3]!);
    data[i] = out[0];
    data[i + 1] = out[1];
    data[i + 2] = out[2];
    data[i + 3] = out[3];
  }
  return { width: image.width, height: image.height, data };
}

/** Composites over white in sRGB-encoded space, as an editor flattening for an opaque format does. */
export function flattenOverWhite(image: FloatImage): FloatImage {
  return mapPixels(image, (r, g, b, a) => [r * a + (1 - a), g * a + (1 - a), b * a + (1 - a), 1]);
}

/** Rec. 709 luma on encoded values: the corpus's definition of the greyscale variant. */
export function toGrey(image: FloatImage): FloatImage {
  return mapPixels(image, (r, g, b, a) => {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [y, y, y, a];
  });
}

/** Rounds every channel to `bits` of precision, as the file stores it. */
export function quantize(image: FloatImage, bits: 8 | 16): FloatImage {
  const max = bits === 8 ? 255 : 65535;
  return mapPixels(image, (r, g, b, a) => [Math.round(r * max) / max, Math.round(g * max) / max, Math.round(b * max) / max, Math.round(a * max) / max]);
}

/**
 * Rotates a stored image so that applying EXIF orientation `orientation` restores `image`.
 * Orientation 6 displays rotated 90 degrees clockwise, so the stored image is rotated counter-clockwise.
 */
export function storeForOrientation(image: FloatImage, orientation: 6 | 8): FloatImage {
  const width = image.height;
  const height = image.width;
  const data = new Float64Array(image.data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Display (dx, dy) of stored (x, y).
      const dx = orientation === 6 ? image.width - 1 - y : y;
      const dy = orientation === 6 ? x : image.height - 1 - x;
      const s = (dy * image.width + dx) * 4;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c += 1) data[o + c] = image.data[s + c]!;
    }
  }
  return { width, height, data };
}

/** Mean sRGB 8-bit RGBA over the sample window. */
export function sampleFloat(image: FloatImage, point: SamplePoint): [number, number, number, number] {
  const sum = [0, 0, 0, 0];
  let n = 0;
  for (let dy = -SAMPLE_RADIUS; dy <= SAMPLE_RADIUS; dy += 1) {
    for (let dx = -SAMPLE_RADIUS; dx <= SAMPLE_RADIUS; dx += 1) {
      const o = ((point.y + dy) * image.width + point.x + dx) * 4;
      for (let c = 0; c < 4; c += 1) sum[c]! += image.data[o + c]!;
      n += 1;
    }
  }
  return [sum[0]! / n * 255, sum[1]! / n * 255, sum[2]! / n * 255, sum[3]! / n * 255];
}

export function toRgba8(image: FloatImage): Uint8Array {
  const out = new Uint8Array(image.data.length);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(Math.min(1, Math.max(0, image.data[i]!)) * 255);
  return out;
}

export function toRgba16(image: FloatImage): Uint16Array {
  const out = new Uint16Array(image.data.length);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(Math.min(1, Math.max(0, image.data[i]!)) * 65535);
  return out;
}
