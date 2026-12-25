/** Generated scenes and selections for the Content-Aware Fill benchmark. No photo is read here. */
import { mulberry32 } from '@/lib/patchMatch';

export interface FillCase {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Whether a photo pixel is selected. */
  readonly selected: (x: number, y: number) => boolean;
}

const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number): boolean => x >= x0 && x < x1 && y >= y0 && y < y1;

export const FILL_CASES: readonly FillCase[] = [
  { name: 'small', width: 4000, height: 3000, selected: (x, y) => ((x - 1900) / 170) ** 2 + ((y - 1500) / 140) ** 2 < 1 },
  { name: 'medium', width: 4000, height: 3000, selected: (x, y) => ((x - 1900) / 520) ** 2 + ((y - 1500) / 430) ** 2 < 1 },
  { name: 'half12', width: 4000, height: 3000, selected: box(500, 400, 3500, 2600) },
  { name: 'person24', width: 6000, height: 4000, selected: (x, y) => ((x - 3000) / 420) ** 2 + ((y - 2300) / 950) ** 2 < 1 },
  { name: 'half24', width: 6000, height: 4000, selected: box(880, 590, 5120, 3410) },
  { name: 'half48', width: 8000, height: 6000, selected: box(1170, 880, 6830, 5120) },
  { name: 'thin', width: 4000, height: 3000, selected: (x, y) => x > 150 && x < 3850 && Math.abs(y - 1500 - 900 * Math.sin(x / 900)) < 8 },
  { name: 'stripes', width: 4000, height: 3000, selected: (x, y) => x >= 200 && x < 3800 && y >= 200 && y < 2800 && (y - 200) % 110 < 20 },
  /** Small enough for the search that tries every source, which takes over half an hour on `stripes`. */
  { name: 'stripes2', width: 1500, height: 1100, selected: (x, y) => x >= 80 && x < 1420 && y >= 80 && y < 1020 && (y - 80) % 110 < 20 },
  { name: 'wires', width: 2400, height: 1800, selected: (x, y) => x > 100 && x < 2300 && (Math.abs(y - 500 - 0.35 * x) < 6 || Math.abs(y - 1500 + 0.45 * x) < 9) },
  { name: 'bands', width: 4000, height: 3000, selected: (x, y) => x >= 100 && x < 3900 && y >= 60 && y < 2940 && (y - 60) % 240 < 150 },
];

/** Product-style picture: a graded backdrop, a woven cloth, boards with straight joins, and two boxed goods. */
export function drawScene(width: number, height: number): Uint8ClampedArray {
  const random = mulberry32(11);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x / width, v = y / height, noise = (random() - 0.5) * 14;
    let r = 205 - 50 * v + 20 * u + noise, g = 200 - 45 * v + 14 * u + noise, b = 192 - 30 * v + noise;
    if (v > 0.62 && u < 0.55) {
      const weave = 16 * Math.sin(x * 0.55) * Math.sin(y * 0.5) + noise * 1.4;
      r = 92 + weave; g = 108 + weave; b = 142 + weave;
    } else if (v > 0.62) {
      const board = Math.floor(x / 190), join = x % 190 < 5 ? -60 : 0;
      const wood = 18 * Math.sin(y * 0.006 + board * 2.1 + 5 * Math.sin(x * 0.04 + board)) + (board % 3) * 9 + join + noise;
      r = 158 + wood; g = 118 + wood; b = 78 + wood * 0.8;
    }
    if (u > 0.07 && u < 0.11 && v > 0.2 && v < 0.75) { r = 190 + noise; g = 44 + noise; b = 40 + noise; }
    if (u > 0.9 && u < 0.955 && v > 0.3 && v < 0.8) { const label = (y >> 5) % 4 === 0 ? 150 : 0; r = 40 + label + noise; g = 88 + label + noise; b = 60 + label + noise; }
    const k = (y * width + x) * 4;
    data[k] = r; data[k + 1] = g; data[k + 2] = b; data[k + 3] = 255;
  }
  return data;
}
