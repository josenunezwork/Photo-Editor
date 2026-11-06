import type { Orientation } from './contract';
import { refuse } from './contract';

export interface Pixels { width: number; height: number; data: Uint8Array }

/** EXIF maps storage coordinates to display coordinates; each straight RGBA tuple is copied once. */
export function orient(source: Pixels, orientation: Orientation): Pixels {
  const { width: w, height: h, data } = source;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w > 8192 || h > 8192
    || w * h > 16_000_000 || data.length !== w * h * 4 || !Number.isInteger(orientation)
    || orientation < 1 || orientation > 8) refuse('invalid-orientation-raster');
  const width = orientation >= 5 ? h : w, height = orientation >= 5 ? w : h;
  const output = new Uint8Array(data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let dx: number, dy: number;
    switch (orientation) {
      case 1: dx = x; dy = y; break;
      case 2: dx = w - 1 - x; dy = y; break;
      case 3: dx = w - 1 - x; dy = h - 1 - y; break;
      case 4: dx = x; dy = h - 1 - y; break;
      case 5: dx = y; dy = x; break;
      case 6: dx = h - 1 - y; dy = x; break;
      case 7: dx = h - 1 - y; dy = w - 1 - x; break;
      case 8: dx = y; dy = w - 1 - x; break;
    }
    const from = (y * w + x) * 4, to = (dy * width + dx) * 4;
    output[to] = data[from]!; output[to + 1] = data[from + 1]!;
    output[to + 2] = data[from + 2]!; output[to + 3] = data[from + 3]!;
  }
  return { width, height, data: output };
}
