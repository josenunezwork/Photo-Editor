/**
 * Stippling fine enough for a face: up to some 300,000 dots, where `stipple.ts` stops at 6,000.
 *
 * The photo is laid out in cells that hold one dot or none. Error diffusion decides which, so the dots add up to the
 * tone everywhere, and a few passes in which neighbors push each other apart take the grid out of them. Relaxing whole
 * Voronoi cells, as the older kernel does, would take seconds for this many. Pure, seeded, alpha kept.
 */

import { boxBlurSeparable } from './scalarFieldFilter';
import { mulberry32 } from './lowPoly';
import { REC709, type RgbaImage } from './rgbaImage';

export interface StippleDotsOptions {
  /** Cells per long edge, squared, in units of 1565 squared: 0.1 gives 495 cells along the long edge. */
  readonly density: number;
  /** Passes that spread the dots. */
  readonly iterations: number;
  /** In pixels of the picture. */
  readonly dotRadius: number;
  readonly seed: number;
}

const FULL_DENSITY_CELLS = 1565;
/** Neighboring dots of a full black lie in a hexagon, so its rows are this much closer than its columns. */
const ROW = Math.sqrt(3) / 2;
/** How far a cell's darkness is taken from that of its surroundings: outlines stay readable in a middle gray. */
const LOCAL_CONTRAST = 0.45;
/** Paper at least this white stays empty. */
const PAPER = 0.03;

/** How dark each cell is, from 0 to 1; -1 where nothing is seen. */
function readTones({ width, height, data }: RgbaImage, w: number, h: number): Float32Array {
  const sums = new Float32Array(w * h), seen = new Uint16Array(w * h);
  // Three samples along each side of a cell are enough for its tone.
  const stride = Math.max(1, Math.floor(width / w / 3));
  for (let y = stride >> 1; y < height; y += stride) {
    const row = Math.min(h - 1, Math.floor((y * h) / height)) * w;
    for (let x = stride >> 1; x < width; x += stride) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const c = row + Math.min(w - 1, Math.floor((x * w) / width));
      sums[c]! += 1 - (data[i]! * REC709[0] + data[i + 1]! * REC709[1] + data[i + 2]! * REC709[2]) / 255;
      seen[c]! += 1;
    }
  }
  return sums.map((sum, c) => (seen[c]! > 0 ? sum / seen[c]! : -1));
}

/** Black dots of one size on white, darker where they lie closer. */
export function stippleDots(img: RgbaImage, { density, iterations, dotRadius, seed }: StippleDotsOptions): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;
  const paper = new Uint32Array(out.data.buffer);
  for (let i = 0; i < paper.length; i += 1) if (paper[i]! >>> 24 !== 0) paper[i] = paper[i]! | 0x00ffffff;

  const cell = Math.max(1, Math.max(width, height) / FULL_DENSITY_CELLS / Math.sqrt(density));
  const w = Math.max(2, Math.round((width / cell) * Math.sqrt(ROW))), h = Math.max(2, Math.round(height / cell / Math.sqrt(ROW)));
  const tones = readTones(img, w, h);
  const near = Math.max(1, Math.round(Math.max(w, h) / 80));
  const around = boxBlurSeparable(boxBlurSeparable(tones.map((t) => Math.max(0, t)), w, h, near), w, h, near);
  for (let c = 0; c < tones.length; c += 1) {
    if (tones[c]! < 0) continue;
    const t = tones[c]! + (tones[c]! - around[c]!) * LOCAL_CONTRAST;
    tones[c] = t < PAPER ? 0 : Math.min(1, t);
  }

  // Which cells hold a dot (Floyd-Steinberg, every other row backwards), and where in the cell it starts.
  const rand = mulberry32(seed);
  const x = new Float32Array(tones.length).fill(-1), y = new Float32Array(tones.length);
  let line = new Float32Array(w + 2), below = new Float32Array(w + 2);
  for (let row = 0; row < h; row += 1) {
    const by = row % 2 === 0 ? 1 : -1;
    for (let column = by > 0 ? 0 : w - 1; column >= 0 && column < w; column += by) {
      const c = row * w + column;
      if (tones[c]! < 0) continue;
      const wanted = tones[c]! + line[column + 1]!, holds = wanted > 0.35 + rand() * 0.3;
      if (holds) {
        x[c] = column + 0.5 + by * 0.25 + (rand() - 0.5) * 0.7;
        y[c] = row + 0.5 + (rand() - 0.5) * 0.7;
      }
      const rest = wanted - (holds ? 1 : 0);
      line[column + 1 + by]! += (rest * 7) / 16;
      below[column + 1 - by]! += (rest * 3) / 16;
      below[column + 1]! += (rest * 5) / 16;
      below[column + 1 + by]! += rest / 16;
    }
    [line, below] = [below, line];
    below.fill(0);
  }

  // Each dot gives way to those nearer than the spacing its tone asks for, and stays about its cell.
  for (let pass = 0; pass < iterations; pass += 1) {
    for (let row = 0; row < h; row += 1) {
      for (let column = 0; column < w; column += 1) {
        const c = row * w + column;
        if (x[c]! < 0) continue;
        const room = Math.min(2.2, 1.1 / Math.sqrt(Math.max(0.05, tones[c]!)));
        let dx = 0, dy = 0;
        for (let v = Math.max(0, row - 2); v <= Math.min(h - 1, row + 2); v += 1) {
          for (let o = v * w + Math.max(0, column - 2), end = v * w + Math.min(w - 1, column + 2); o <= end; o += 1) {
            if (x[o]! < 0 || o === c) continue;
            const ax = x[c]! - x[o]!, ay = (y[c]! - y[o]!) * ROW, far = ax * ax + ay * ay;
            if (far >= room * room || far === 0) continue;
            const push = (room / Math.sqrt(far) - 1) * 0.25;
            dx += ax * push;
            dy += (ay * push) / ROW;
          }
        }
        x[c] = Math.max(0, Math.min(column + 1.2, Math.max(column - 0.2, x[c]! + dx)));
        y[c] = Math.min(row + 1.2, Math.max(row - 0.2, y[c]! + dy));
      }
    }
  }

  // The dot is drawn once for each of 8 x 8 places its center can have within a pixel.
  const half = Math.ceil(dotRadius + 0.5), side = 2 * half + 1;
  const stamps = new Uint8Array(64 * side * side);
  for (let at = 0; at < stamps.length; at += 1) {
    const place = Math.floor(at / (side * side)), ax = (at % side) - half + 0.5 - ((place % 8) + 0.5) / 8;
    const ay = (Math.floor(at / side) % side) - half + 0.5 - (Math.floor(place / 8) + 0.5) / 8;
    stamps[at] = Math.round(255 * (1 - Math.min(1, Math.max(0, dotRadius + 0.5 - Math.sqrt(ax * ax + ay * ay)))));
  }
  const toX = width / w, toY = height / h;
  for (let c = 0; c < x.length; c += 1) {
    if (x[c]! < 0) continue;
    const cx = x[c]! * toX, cy = y[c]! * toY, left = Math.floor(cx) - half, top = Math.floor(cy) - half;
    const stamp = (Math.floor((cy - Math.floor(cy)) * 8) * 8 + Math.floor((cx - Math.floor(cx)) * 8)) * side * side;
    const from = Math.max(0, -left), to = Math.min(side, width - left);
    for (let v = Math.max(0, -top); v < Math.min(side, height - top); v += 1) {
      for (let u = from, i = ((top + v) * width + left + from) * 4; u < to; u += 1, i += 4) {
        const ink = stamps[stamp + v * side + u]!;
        if (ink < out.data[i]! && out.data[i + 3] !== 0) out.data[i] = out.data[i + 1] = out.data[i + 2] = ink;
      }
    }
  }
  return out;
}
