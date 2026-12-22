/**
 * The reply's own colour drift: how far its levels sit from the photo's on ground it was never asked to change. An image
 * model returns the whole picture a few levels warmer, cooler or darker, and not evenly. Every rule that asks "did the
 * reply change this?" must judge the difference that is left after this one. A limit on the raw difference passes one
 * reply and refuses the next by a hair, for a colour shift nobody sees.
 */

/** Box radius the levels are averaged over, so grain and carrier noise do not count as colour. */
const MEAN_RADIUS = 3;
/** Side of one measured tile, per 1024 of the long side. Each tile answers with the median of its ground. */
const TILE_PER_1024 = 32;
/** A tile answers only when at least this share of it is ground. */
const TILE_GROUND = 0.25;
/** Tiles to each side whose median is taken, so a shadow the reply lifted beside the zone is outvoted. */
const TILE_REACH = 3;
/** The drift at one place may differ from the whole picture's by this many levels; more is a change, not drift. */
const LOCAL_LIMIT = 3;

export interface ReplyDrift {
  /** Reply minus photo, in levels, per channel and pixel. */
  readonly planes: readonly [Float32Array, Float32Array, Float32Array];
  /** The middle of the drift over the whole ground, per channel. */
  readonly overall: readonly [number, number, number];
}

/** Box mean of `value(i)` over radius `r`, through an integral image. */
export function boxMean(value: (i: number) => number, width: number, height: number, r: number): Float32Array {
  const w1 = width + 1, integral = new Float64Array(w1 * (height + 1)), out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += value(y * width + x);
      integral[(y + 1) * w1 + x + 1] = integral[y * w1 + x + 1]! + row;
    }
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(width, x + r + 1), y1 = Math.min(height, y + r + 1);
    out[y * width + x] = (integral[y1 * w1 + x1]! - integral[y0 * w1 + x1]! - integral[y1 * w1 + x0]! + integral[y0 * w1 + x0]!) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

const median = (values: number[]) => values.length ? values.sort((a, b) => a - b)[values.length >> 1]! : 0;

/** Read outside `zone` only, on opaque ground: inside it the reply was asked to change the picture. */
export function measureReplyDrift(input: Readonly<{ source: Uint8Array; generated: Uint8Array; zone: Uint8Array; width: number; height: number }>): ReplyDrift {
  const { source, generated, zone, width, height } = input;
  const ground = (i: number) => !zone[i] && source[i * 4 + 3] === 255;
  const tile = Math.max(8, Math.round(TILE_PER_1024 * Math.max(width, height) / 1024));
  const columns = Math.max(1, Math.round(width / tile)), rows = Math.max(1, Math.round(height / tile));
  const samples: number[][] = Array.from({ length: columns * rows }, () => []);
  const every = Math.max(1, Math.floor(tile / 12));
  for (let y = 0; y < height; y += every) for (let x = 0; x < width; x += every) {
    const i = y * width + x;
    if (ground(i)) samples[Math.min(rows - 1, Math.floor(y * rows / height)) * columns + Math.min(columns - 1, Math.floor(x * columns / width))]!.push(i);
  }
  const enough = TILE_GROUND * (width / columns / every) * (height / rows / every);
  const one = (c: number): [Float32Array, number] => {
    const plane = boxMean(i => generated[i * 4 + c]! - source[i * 4 + c]!, width, height, MEAN_RADIUS);
    const overall = median(samples.flatMap(at => at.map(i => plane[i]!)));
    // A pixel further off than drift can be was changed: counted in, a wide faint shadow would be taken for drift.
    const tiles = samples.map(at => {
      const drifted = at.map(i => plane[i]!).filter(value => Math.abs(value - overall) <= LOCAL_LIMIT);
      return drifted.length >= enough ? median(drifted) : NaN;
    });
    const level = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r++) for (let k = 0; k < columns; k++) {
      const near: number[] = [];
      for (let v = Math.max(0, r - TILE_REACH); v <= Math.min(rows - 1, r + TILE_REACH); v++) {
        for (let u = Math.max(0, k - TILE_REACH); u <= Math.min(columns - 1, k + TILE_REACH); u++) if (!Number.isNaN(tiles[v * columns + u]!)) near.push(tiles[v * columns + u]!);
      }
      level[r * columns + k] = near.length ? Math.max(overall - LOCAL_LIMIT, Math.min(overall + LOCAL_LIMIT, median(near))) : overall;
    }
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const v = Math.max(0, Math.min(rows - 1, (y + 0.5) * rows / height - 0.5)), r0 = Math.floor(v), r1 = Math.min(rows - 1, r0 + 1), fy = v - r0;
      for (let x = 0; x < width; x++) {
        const u = Math.max(0, Math.min(columns - 1, (x + 0.5) * columns / width - 0.5)), c0 = Math.floor(u), c1 = Math.min(columns - 1, c0 + 1), fx = u - c0;
        out[y * width + x] = (level[r0 * columns + c0]! * (1 - fx) + level[r0 * columns + c1]! * fx) * (1 - fy)
          + (level[r1 * columns + c0]! * (1 - fx) + level[r1 * columns + c1]! * fx) * fy;
      }
    }
    return [out, overall];
  };
  const r = one(0), g = one(1), b = one(2);
  return { planes: [r[0], g[0], b[0]], overall: [r[1], g[1], b[1]] };
}
