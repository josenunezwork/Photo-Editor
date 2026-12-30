/**
 * Full-size smooth fill: the pixels behind Smooth Fill.
 *
 * Colour flows in from the hole's outline (a harmonic surface), then takes the surround's grain. Without the grain a
 * perfectly smooth patch shows on any photo, however well its colours match.
 */
import { FILL_HOLE, FILL_KNOWN, spanSurface, type FillProgress, type TextureFillImage } from './textureFill';
import type { TextureFillNative } from './textureFillWasm';

/** The generator of `patchMatch.ts`, repeated here so that the healing brush does not load that file with this one. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A piece of `long` pixels is taken against the mean of everything up to `reach` away: only what is finer than that counts as grain. */
interface GrainSize { readonly long: number; readonly reach: number }
const FINE: GrainSize = { long: 16, reach: 2 };
/** For grain of a few pixels, as high ISO, a noise filter or enlarging leave it. The first that finds enough ground is taken. */
const COARSE: readonly GrainSize[] = [{ long: 40, reach: 12 }, { long: 32, reach: 8 }];
/** Two neighbours in fine grain have nothing to do with each other (about 0); past this the grain is wider than a pixel. */
const JOINED = 0.3;
/** Coarse grain ends within the reach and is as wide as it is high. Past these it is weave, wood or slow light, and only its finest part is taken. */
const ENDED = 0.2, LOPSIDED = 0.2;
/** Where more of it than this runs into the limit below, it is a pattern or a rough cloth: laid out in pieces that shows as blocks. */
const PAST_LIMIT = 0.1;
/** With fewer coarse pieces than this the same spot would be seen again and again. */
const LEAST_COARSE = 12;
/** Grain changes over a photo, stronger in the shade: of so many pieces drawn for a place, the nearest one is laid there. */
const DRAWN = 3;
/** Residuals past this are texture or an edge, not grain. */
const GRAIN_LIMIT = 12;
/** An outline pixel is averaged only with neighbours this close in colour, so an edge reaching the hole stays sharp. */
const OUTLINE_ALIKE = 24;

interface Piece { readonly x: number; readonly y: number; readonly tile: Float32Array }

function piecesOf(image: TextureFillImage, state: Uint8Array, { long, reach }: GrainSize): Piece[] {
  const { width, height, data } = image, size = long + 2 * reach;
  const found: { spread: number; x: number; y: number }[] = [];
  const stride = Math.max(FINE.long / 2, Math.ceil(Math.sqrt((width * height) / 4000)));
  for (let y = reach; y + long + reach <= height; y += stride) for (let x = reach; x + long + reach <= width; x += stride) {
    let clean = true, sum = 0, squares = 0;
    for (let j = -reach; j < long + reach && clean; j += 1) for (let i = -reach; i < long + reach; i += 1) {
      const p = (y + j) * width + x + i;
      if (state[p] !== FILL_KNOWN) { clean = false; break; }
      const luma = (data[p * 4]! + 2 * data[p * 4 + 1]! + data[p * 4 + 2]!) / 4;
      sum += luma; squares += luma * luma;
    }
    if (!clean) continue;
    const n = size ** 2;
    found.push({ spread: squares / n - (sum / n) ** 2, x, y });
  }
  found.sort((a, b) => a.spread - b.spread || a.y - b.y || a.x - b.x);
  // Neither the calmest spots, which a photo's highlights smooth away, nor the busy half, which holds edges.
  const low = Math.floor(found.length * 0.15);
  const picked = found.slice(low, Math.max(low + 1, Math.ceil(found.length * 0.5)));
  const skip = Math.max(1, Math.floor(picked.length / 64)), across = 2 * reach + 1;
  const sums = new Float64Array((size + 1) ** 2);
  return picked.filter((_, n) => n % skip === 0).map(({ x, y }) => {
    const tile = new Float32Array(long * long * 3);
    for (let c = 0; c < 3; c += 1) {
      for (let j = 0; j < size; j += 1) for (let i = 0, row = 0; i < size; i += 1) {
        row += data[((y - reach + j) * width + x - reach + i) * 4 + c]!;
        sums[(j + 1) * (size + 1) + i + 1] = sums[j * (size + 1) + i + 1]! + row;
      }
      for (let j = 0; j < long; j += 1) for (let i = 0; i < long; i += 1) {
        const top = j * (size + 1) + i, foot = top + across * (size + 1);
        const near = sums[foot + across]! - sums[foot]! - sums[top + across]! + sums[top]!;
        const rest = data[((y + j) * width + x + i) * 4 + c]! - near / across ** 2;
        tile[(j * long + i) * 3 + c] = Math.max(-GRAIN_LIMIT, Math.min(GRAIN_LIMIT, rest));
      }
    }
    return { x, y, tile };
  });
}

/** How much two pixels so far apart have in common, side by side and one above the other: 1 for the same, 0 for nothing. */
function likeness(pieces: readonly Piece[], long: number, apart: number): readonly [number, number] {
  let own = 0, across = 0, down = 0;
  for (const { tile } of pieces) for (let j = 0; j < long - apart; j += 1) for (let i = 0; i < long - apart; i += 1) {
    const at = (j * long + i) * 3 + 1, here = tile[at]!;
    own += here * here; across += here * tile[at + apart * 3]!; down += here * tile[at + apart * long * 3]!;
  }
  return own > 0 ? [across / own, down / own] : [0, 0];
}

/** Pieces of the surround's grain, as large as that grain asks for. */
function grainTiles(image: TextureFillImage, state: Uint8Array): { readonly long: number; readonly drawn: number; readonly tiles: readonly Piece[] } {
  const fine = piecesOf(image, state, FINE);
  if (Math.min(...likeness(fine, FINE.long, 1)) > JOINED) for (const size of COARSE) {
    const tiles = piecesOf(image, state, size);
    if (tiles.length < LEAST_COARSE) continue;
    const near = [1, 2, 3, 4].map((apart) => likeness(tiles, size.long, apart));
    const far = [Math.round(size.reach * 2 / 3), size.reach].flatMap((apart) => likeness(tiles, size.long, apart));
    const past = tiles.reduce((sum, { tile }) => sum + tile.reduce((n, rest) => n + Number(Math.abs(rest) === GRAIN_LIMIT), 0) / tile.length, 0) / tiles.length;
    if (past < PAST_LIMIT && far.every((one) => Math.abs(one) < ENDED) && near.every(([across, down]) => Math.abs(across - down) < LOPSIDED)) return { long: size.long, drawn: DRAWN, tiles };
  }
  return { long: FINE.long, drawn: 1, tiles: fine };
}

/** Fills the `FILL_HOLE` pixels and returns the new bytes, or null when no known pixel touches the hole. */
export function fillSmooth(
  image: TextureFillImage, state: Uint8Array, options: { seed?: number; onProgress?: FillProgress; native?: TextureFillNative | null } = {},
): Uint8ClampedArray | null {
  const { width, height, data } = image;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (state[y * width + x] === FILL_HOLE) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < x0) return null;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(width - 1, x1 + 1); y1 = Math.min(height - 1, y1 + 1);
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  const shrink = area > 8_000_000 ? 4 : area > 2_000_000 ? 2 : 1;
  const w = Math.ceil((x1 - x0 + 1) / shrink);
  const h = Math.ceil((y1 - y0 + 1) / shrink);
  const surface = new Float64Array(w * h * 3);
  const count = new Uint16Array(w * h);
  const free = new Uint8Array(w * h).fill(1);
  const mean = [0, 0, 0];
  let outline = 0;
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const p = y * width + x;
    if (state[p] !== FILL_KNOWN) continue;
    if (!((x > 0 && state[p - 1] === FILL_HOLE) || (x < width - 1 && state[p + 1] === FILL_HOLE)
      || (y > 0 && state[p - width] === FILL_HOLE) || (y < height - 1 && state[p + width] === FILL_HOLE))) continue;
    const at = (((y - y0) / shrink) | 0) * w + (((x - x0) / shrink) | 0);
    let n = 0, r = 0, g = 0, b = 0;
    for (let j = -3; j <= 3; j += 1) for (let i = -3; i <= 3; i += 1) {
      const u = x + i, v = y + j;
      if (u < 0 || v < 0 || u >= width || v >= height || state[v * width + u] !== FILL_KNOWN) continue;
      const q = (v * width + u) * 4;
      if (Math.abs(data[q]! - data[p * 4]!) + Math.abs(data[q + 1]! - data[p * 4 + 1]!) + Math.abs(data[q + 2]! - data[p * 4 + 2]!) > 3 * OUTLINE_ALIKE) continue;
      r += data[q]!; g += data[q + 1]!; b += data[q + 2]!; n += 1;
    }
    surface[at * 3] = surface[at * 3]! + r / n;
    surface[at * 3 + 1] = surface[at * 3 + 1]! + g / n;
    surface[at * 3 + 2] = surface[at * 3 + 2]! + b / n;
    mean[0] = mean[0]! + r / n; mean[1] = mean[1]! + g / n; mean[2] = mean[2]! + b / n;
    count[at] = count[at]! + 1;
    outline += 1;
  }
  if (outline === 0) return null;
  for (let k = 0; k < count.length; k += 1) {
    if (count[k]! > 0) free[k] = 0;
    for (let c = 0; c < 3; c += 1) surface[k * 3 + c] = count[k]! > 0 ? surface[k * 3 + c]! / count[k]! : mean[c]! / outline;
  }
  options.onProgress?.(0.2);
  spanSurface(surface, free, w, h, options.native);
  options.onProgress?.(0.7);

  const out = new Uint8ClampedArray(data);
  const { long, drawn, tiles } = grainTiles(image, state), step = long / 2;
  const rand = mulberry32(options.seed ?? 1);
  const across = Math.ceil((x1 - x0 + 1) / step) + 1;
  // Half-overlapping tiles under windows whose squares sum to one keep the grain's strength.
  const window = Float32Array.from({ length: long }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / long));
  const drawRow = (row: number): Int32Array<ArrayBuffer> => Int32Array.from({ length: across }, (_, column) => {
    let best = (rand() * tiles.length) | 0;
    const x = x0 + (column - 1) * step, y = y0 + (row - 1) * step;
    const far = (n: number): number => (tiles[n]!.x - x) ** 2 + (tiles[n]!.y - y) ** 2;
    for (let n = 1; n < drawn; n += 1) { const other = (rand() * tiles.length) | 0; if (far(other) < far(best)) best = other; }
    return best;
  });
  let above = new Int32Array(across), below = drawRow(0);
  for (let y = y0; y <= y1; y += 1) {
    const j = (y - y0) % step;
    if (j === 0) { above = below; below = drawRow((y - y0) / step + 1); }
    const gy = Math.max(0, Math.min(h - 1, (y - y0 + 0.5) / shrink - 0.5));
    const iy = gy | 0, jy = Math.min(iy + 1, h - 1), fy = gy - iy;
    for (let x = x0; x <= x1; x += 1) {
      const p = y * width + x;
      if (state[p] !== FILL_HOLE) continue;
      const gx = Math.max(0, Math.min(w - 1, (x - x0 + 0.5) / shrink - 0.5));
      const ix = gx | 0, jx = Math.min(ix + 1, w - 1), fx = gx - ix;
      const i = (x - x0) % step, column = ((x - x0) / step) | 0;
      for (let c = 0; c < 3; c += 1) {
        const top = surface[(iy * w + ix) * 3 + c]! * (1 - fx) + surface[(iy * w + jx) * 3 + c]! * fx;
        const low = surface[(jy * w + ix) * 3 + c]! * (1 - fx) + surface[(jy * w + jx) * 3 + c]! * fx;
        let grain = 0;
        if (tiles.length > 0) for (let v = 0; v < 2; v += 1) for (let u = 0; u < 2; u += 1) {
          const tile = tiles[(v === 0 ? above : below)[column + u]!]!.tile;
          const ty = v === 0 ? j + step : j, tx = u === 0 ? i + step : i;
          grain += tile[(ty * long + tx) * 3 + c]! * window[ty]! * window[tx]!;
        }
        out[p * 4 + c] = Math.round(top * (1 - fy) + low * fy + grain);
      }
    }
  }
  options.onProgress?.(1);
  return out;
}
