/**
 * Floyd–Steinberg dithering — error-diffusion quantization.
 *
 * Floyd & Steinberg (1976). After mapping each pixel to the nearest palette
 * colour, the quantization error (old − chosen) is pushed to not-yet-processed
 * neighbours with the classic 7/3/5/1 (÷16) kernel:
 *
 *        X   7
 *    3   5   1     (÷16)
 *
 * so a small palette still reproduces smooth gradients as a fine stipple instead
 * of hard bands. The palette is built adaptively from the image with median-cut
 * (so this is true indexed-colour dithering, like a good GIF encoder). Pure,
 * deterministic, no GPU.
 */

import { medianCut } from '@/lib/medianCut';

export interface DitherImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface DitherOptions {
  /** Palette size (clamped 2..256). Default 16. */
  colors?: number;
}

const CELL_BITS = 4;
const CELL_SIZE = 1 << CELL_BITS; // 16
const GRID_DIM = 256 >> CELL_BITS; // 16
const GRID_CELLS = GRID_DIM * GRID_DIM * GRID_DIM; // 4096

interface PaletteLookup {
  readonly count: number;
  readonly r: Float64Array;
  readonly g: Float64Array;
  readonly b: Float64Array;
  readonly cellStart: Int32Array | null;
  readonly cellCount: Int32Array | null;
  readonly candidates: Uint16Array | null;
}

/**
 * Builds an exact 16x16x16 Voronoi bounding-box candidate table when the
 * palette is large enough to amortize the 4,096-cell setup. An entry `j` is
 * pruned from a cell only when its minimum squared distance to the entire cell
 * strictly exceeds the maximum squared distance from the cell to the cell
 * centre's nearest entry, preserving exact tie-breaking in ascending index order.
 */
function buildPaletteLookup(palette: Array<[number, number, number]>): PaletteLookup {
  const count = palette.length;
  const r = new Float64Array(count);
  const g = new Float64Array(count);
  const b = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    r[i] = palette[i][0];
    g[i] = palette[i][1];
    b[i] = palette[i][2];
  }

  if (count <= 12) {
    return { count, r, g, b, cellStart: null, cellCount: null, candidates: null };
  }

  const cellStart = new Int32Array(GRID_CELLS);
  const cellCount = new Int32Array(GRID_CELLS);
  const minDistSq = new Float64Array(count);
  let cap = GRID_CELLS * 8;
  let candidates = new Uint16Array(cap);
  let cursor = 0;

  for (let cr = 0; cr < GRID_DIM; cr += 1) {
    const r0 = cr * CELL_SIZE;
    const r1 = r0 + CELL_SIZE;
    const rc = r0 + CELL_SIZE * 0.5;
    for (let cg = 0; cg < GRID_DIM; cg += 1) {
      const g0 = cg * CELL_SIZE;
      const g1 = g0 + CELL_SIZE;
      const gc = g0 + CELL_SIZE * 0.5;
      for (let cb = 0; cb < GRID_DIM; cb += 1) {
        const b0 = cb * CELL_SIZE;
        const b1 = b0 + CELL_SIZE;
        const bc = b0 + CELL_SIZE * 0.5;

        let rep = 0;
        let repDist = Infinity;
        for (let i = 0; i < count; i += 1) {
          const dr = r[i] - rc;
          const dg = g[i] - gc;
          const db = b[i] - bc;
          const d = dr * dr + dg * dg + db * db;
          if (d < repDist) {
            repDist = d;
            rep = i;
          }
        }

        const maxDr = Math.max(Math.abs(r[rep] - r0), Math.abs(r[rep] - r1));
        const maxDg = Math.max(Math.abs(g[rep] - g0), Math.abs(g[rep] - g1));
        const maxDb = Math.max(Math.abs(b[rep] - b0), Math.abs(b[rep] - b1));
        const upperBound = maxDr * maxDr + maxDg * maxDg + maxDb * maxDb;

        let kept = 0;
        for (let i = 0; i < count; i += 1) {
          const piR = r[i];
          const piG = g[i];
          const piB = b[i];
          const minDr = piR < r0 ? r0 - piR : piR > r1 ? piR - r1 : 0;
          const minDg = piG < g0 ? g0 - piG : piG > g1 ? piG - g1 : 0;
          const minDb = piB < b0 ? b0 - piB : piB > b1 ? piB - b1 : 0;
          const lowerBound = minDr * minDr + minDg * minDg + minDb * minDb;
          minDistSq[i] = lowerBound;
          if (lowerBound <= upperBound) {
            kept += 1;
          }
        }

        if (cursor + kept > cap) {
          while (cursor + kept > cap) cap *= 2;
          const grown = new Uint16Array(cap);
          grown.set(candidates.subarray(0, cursor));
          candidates = grown;
        }

        const cellIdx = (((cr << CELL_BITS) | cg) << CELL_BITS) | cb;
        cellStart[cellIdx] = cursor;
        cellCount[cellIdx] = kept;
        for (let i = 0; i < count; i += 1) {
          if (minDistSq[i] <= upperBound) {
            candidates[cursor] = i;
            cursor += 1;
          }
        }
      }
    }
  }

  return {
    count,
    r,
    g,
    b,
    cellStart,
    cellCount,
    candidates: candidates.subarray(0, cursor),
  };
}

function nearestIndex(lookup: PaletteLookup, or: number, og: number, ob: number): number {
  const { count, r, g, b, cellStart, cellCount, candidates } = lookup;
  if (cellStart && cellCount && candidates
    && or >= 0 && or < 256 && og >= 0 && og < 256 && ob >= 0 && ob < 256) {
    const cr = or >>> CELL_BITS;
    const cg = og >>> CELL_BITS;
    const cb = ob >>> CELL_BITS;
    const cellIdx = (((cr << CELL_BITS) | cg) << CELL_BITS) | cb;
    const len = cellCount[cellIdx];
    const start = cellStart[cellIdx];
    if (len === 1) {
      return candidates[start];
    }
    let best = candidates[start];
    let bestD = Infinity;
    const end = start + len;
    for (let k = start; k < end; k += 1) {
      const idx = candidates[k];
      const dr = r[idx] - or;
      const dg = g[idx] - og;
      const db = b[idx] - ob;
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) {
        bestD = d;
        best = idx;
      }
    }
    return best;
  }

  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < count; i += 1) {
    const dr = r[i] - or;
    const dg = g[i] - og;
    const db = b[i] - ob;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * Dither an image to an adaptive palette via Floyd–Steinberg error diffusion.
 * Returns a new image; the input is not mutated. Alpha is preserved.
 */
export function floydSteinbergDither(img: DitherImage, options: DitherOptions = {}): DitherImage {
  const { width, height, data } = img;
  const outData = new Uint8ClampedArray(data);
  const out: DitherImage = { width, height, data: outData };
  if (width < 1 || height < 1) return out;

  const palette = medianCut(img, { colors: options.colors ?? 16 }).palette;
  if (palette.length === 0) return out;

  const lookup = buildPaletteLookup(palette);
  const palR = lookup.r;
  const palG = lookup.g;
  const palB = lookup.b;

  // Two-row Float32 ring buffers preserve exact Float32 error accumulation while
  // keeping transient scratch at O(width) (~72 KB at 6048 px vs ~292 MB at 24 MP).
  let curR = new Float32Array(width);
  let curG = new Float32Array(width);
  let curB = new Float32Array(width);
  let nextR = new Float32Array(width);
  let nextG = new Float32Array(width);
  let nextB = new Float32Array(width);

  for (let x = 0; x < width; x += 1) {
    const o = x * 4;
    curR[x] = data[o];
    curG[x] = data[o + 1];
    curB[x] = data[o + 2];
  }

  for (let y = 0; y < height; y += 1) {
    const hasNextRow = y + 1 < height;
    if (hasNextRow) {
      const nextRowBase = (y + 1) * width * 4;
      for (let x = 0; x < width; x += 1) {
        const o = nextRowBase + x * 4;
        nextR[x] = data[o];
        nextG[x] = data[o + 1];
        nextB[x] = data[o + 2];
      }
    }

    const rowBase = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const o = rowBase + x * 4;
      // Skip fully-transparent pixels: don't recolour them (keeps their original
      // RGB, matching medianCut) and don't diffuse their error into opaque
      // neighbours (which would corrupt cut-outs on a transparent background).
      if (data[o + 3] === 0) continue;
      const or = curR[x];
      const og = curG[x];
      const ob = curB[x];
      const pi = nearestIndex(lookup, or, og, ob);
      const pr = palR[pi];
      const pg = palG[pi];
      const pb = palB[pi];
      outData[o] = pr;
      outData[o + 1] = pg;
      outData[o + 2] = pb;

      const er = or - pr;
      const eg = og - pg;
      const eb = ob - pb;
      if (x + 1 < width) {
        curR[x + 1] += (er * 7) / 16;
        curG[x + 1] += (eg * 7) / 16;
        curB[x + 1] += (eb * 7) / 16;
      }
      if (hasNextRow) {
        if (x > 0) {
          nextR[x - 1] += (er * 3) / 16;
          nextG[x - 1] += (eg * 3) / 16;
          nextB[x - 1] += (eb * 3) / 16;
        }
        nextR[x] += (er * 5) / 16;
        nextG[x] += (eg * 5) / 16;
        nextB[x] += (eb * 5) / 16;
        if (x + 1 < width) {
          nextR[x + 1] += er / 16;
          nextG[x + 1] += eg / 16;
          nextB[x + 1] += eb / 16;
        }
      }
    }

    const tmpR = curR; curR = nextR; nextR = tmpR;
    const tmpG = curG; curG = nextG; nextG = tmpG;
    const tmpB = curB; curB = nextB; nextB = tmpB;
  }

  return out;
}
