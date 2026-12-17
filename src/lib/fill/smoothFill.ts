/**
 * Full-size smooth fill: the pixels behind Smooth Fill.
 *
 * Colour flows in from the hole's outline (a harmonic surface), then takes the surround's grain. Without the grain a
 * perfectly smooth patch shows on any photo, however well its colours match.
 */
import { mulberry32 } from '@/lib/patchMatch';
import { healMembraneLinearWasm } from '@/lib/pixelOps/healWasm';
import { solveMirroredHarmonicWasm } from '@/lib/poisson';
import { solveByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';
import { FILL_HOLE, FILL_KNOWN, type FillProgress, type TextureFillImage } from './textureFill';

const GRAIN_TILE = 16;
const GRAIN_STEP = GRAIN_TILE / 2;
/** Residuals past this are texture or an edge, not grain. */
const GRAIN_LIMIT = 12;
/** An outline pixel is averaged only with neighbours this close in colour, so an edge reaching the hole stays sharp. */
const OUTLINE_ALIKE = 24;
/** Minimum hole pixels before routing the smooth-fill membrane solve through `heal.wasm`. */
export const SMOOTH_FILL_WASM_MIN_HOLE_PIXELS = 4096;
/** Live solver counts for `fillSmooth`; tests read these to prove which path executed. */
export const smoothFillSolverCalls = { wasm: 0, jsMultigrid: 0 };

const SMOOTH_FILL_WASM_RUNTIME = { healMembraneLinearWasm };

function trySolveSmoothSurfaceWasm(
  state: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  surface: Float64Array,
  count: Uint16Array,
  touchesLeft: boolean,
  touchesTop: boolean,
  touchesRight: boolean,
  touchesBottom: boolean,
): boolean {
  if ((touchesLeft && touchesRight) || (touchesTop && touchesBottom)) return false;
  const dst = new Uint8ClampedArray(w * h * 4);
  const wasmMask = new Uint8Array(w * h);
  for (let ly = 0; ly < h; ly += 1) {
    const gy = y0 + ly;
    const gRow = gy * width;
    const lRow = ly * w;
    for (let lx = 0; lx < w; lx += 1) {
      const gx = x0 + lx;
      const p = gRow + gx;
      const k = lRow + lx;
      if (state[p] === FILL_HOLE) {
        // Holes bordering `FILL_IGNORED` (e.g. transparent layer pixels) need a free-floating Neumann
        // segment along those pixels, which the JS byte-membrane solver handles directly.
        if (
          (gx > 0 && state[p - 1] !== FILL_HOLE && state[p - 1] !== FILL_KNOWN)
          || (gx < width - 1 && state[p + 1] !== FILL_HOLE && state[p + 1] !== FILL_KNOWN)
          || (gy > 0 && state[p - width] !== FILL_HOLE && state[p - width] !== FILL_KNOWN)
          || (gy < height - 1 && state[p + width] !== FILL_HOLE && state[p + width] !== FILL_KNOWN)
        ) {
          return false;
        }
        wasmMask[k] = 1;
      } else if (count[k]! > 0) {
        const ko = k * 4;
        dst[ko] = Math.round(surface[k * 3]!);
        dst[ko + 1] = Math.round(surface[k * 3 + 1]!);
        dst[ko + 2] = Math.round(surface[k * 3 + 2]!);
        dst[ko + 3] = 255;
      }
    }
  }
  const solved = solveMirroredHarmonicWasm(
    dst,
    wasmMask,
    w,
    h,
    touchesLeft,
    touchesTop,
    touchesRight,
    touchesBottom,
    SMOOTH_FILL_WASM_RUNTIME,
  );
  if (!solved) return false;
  for (let ly = 0; ly < h; ly += 1) {
    const lRow = ly * w;
    const hRow = (solved.oy + ly) * solved.width + solved.ox;
    for (let lx = 0; lx < w; lx += 1) {
      const k = lRow + lx;
      if (!wasmMask[k]) continue;
      const ho = (hRow + lx) * 4;
      surface[k * 3] = solved.data[ho]!;
      surface[k * 3 + 1] = solved.data[ho + 1]!;
      surface[k * 3 + 2] = solved.data[ho + 2]!;
    }
  }
  return true;
}

function grainTiles(image: TextureFillImage, state: Uint8Array): Float32Array[] {
  const { width, height, data } = image;
  const found: { spread: number; x: number; y: number }[] = [];
  const stride = Math.max(GRAIN_STEP, Math.ceil(Math.sqrt((width * height) / 4000)));
  for (let y = 2; y + GRAIN_TILE + 2 <= height; y += stride) for (let x = 2; x + GRAIN_TILE + 2 <= width; x += stride) {
    let clean = true, sum = 0, squares = 0;
    for (let j = -2; j < GRAIN_TILE + 2 && clean; j += 1) for (let i = -2; i < GRAIN_TILE + 2; i += 1) {
      const p = (y + j) * width + x + i;
      if (state[p] !== FILL_KNOWN) { clean = false; break; }
      const luma = (data[p * 4]! + 2 * data[p * 4 + 1]! + data[p * 4 + 2]!) / 4;
      sum += luma; squares += luma * luma;
    }
    if (!clean) continue;
    const n = (GRAIN_TILE + 4) ** 2;
    found.push({ spread: squares / n - (sum / n) ** 2, x, y });
  }
  found.sort((a, b) => a.spread - b.spread || a.y - b.y || a.x - b.x);
  // Neither the calmest spots, which a photo's highlights smooth away, nor the busy half, which holds edges.
  const low = Math.floor(found.length * 0.15);
  const picked = found.slice(low, Math.max(low + 1, Math.ceil(found.length * 0.5)));
  const skip = Math.max(1, Math.floor(picked.length / 64));
  return picked.filter((_, n) => n % skip === 0).map(({ x, y }) => {
    const tile = new Float32Array(GRAIN_TILE * GRAIN_TILE * 3);
    for (let j = 0; j < GRAIN_TILE; j += 1) for (let i = 0; i < GRAIN_TILE; i += 1) for (let c = 0; c < 3; c += 1) {
      let near = 0;
      for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) near += data[((y + j + v) * width + x + i + u) * 4 + c]!;
      const rest = data[((y + j) * width + x + i) * 4 + c]! - near / 25;
      tile[(j * GRAIN_TILE + i) * 3 + c] = Math.max(-GRAIN_LIMIT, Math.min(GRAIN_LIMIT, rest));
    }
    return tile;
  });
}

/** Fills the `FILL_HOLE` pixels and returns the new bytes, or null when no known pixel touches the hole. */
export function fillSmooth(
  image: TextureFillImage, state: Uint8Array, options: { seed?: number; onProgress?: FillProgress } = {},
): Uint8ClampedArray | null {
  const { width, height, data } = image;
  let x0 = width, y0 = height, x1 = -1, y1 = -1, holeCount = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (state[y * width + x] === FILL_HOLE) {
    holeCount += 1;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < x0) return null;
  const touchesLeft = x0 === 0, touchesTop = y0 === 0, touchesRight = x1 === width - 1, touchesBottom = y1 === height - 1;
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
  // Large full-res holes route through `heal.wasm` multigrid; small holes, downscaled holes,
  // transparent-adjacent holes, and WASM load failures fall back to `solveByteHealMembrane`.
  const solvedWasm = shrink === 1 && holeCount >= SMOOTH_FILL_WASM_MIN_HOLE_PIXELS && trySolveSmoothSurfaceWasm(
    state, width, height, x0, y0, w, h, surface, count, touchesLeft, touchesTop, touchesRight, touchesBottom,
  );
  if (solvedWasm) {
    smoothFillSolverCalls.wasm += 1;
  } else {
    solveByteHealMembrane(surface, free, w, h);
    smoothFillSolverCalls.jsMultigrid += 1;
  }
  options.onProgress?.(0.7);

  const out = new Uint8ClampedArray(data);
  const tiles = grainTiles(image, state);
  const rand = mulberry32(options.seed ?? 1);
  const across = Math.ceil((x1 - x0 + 1) / GRAIN_STEP) + 1;
  // Half-overlapping tiles under windows whose squares sum to one keep the grain's strength.
  const window = Float32Array.from({ length: GRAIN_TILE }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / GRAIN_TILE));
  let above = new Int32Array(across), below = Int32Array.from(above, () => (rand() * tiles.length) | 0);
  for (let y = y0; y <= y1; y += 1) {
    const j = (y - y0) % GRAIN_STEP;
    if (j === 0) { above = below; below = Int32Array.from(above, () => (rand() * tiles.length) | 0); }
    const gy = Math.max(0, Math.min(h - 1, (y - y0 + 0.5) / shrink - 0.5));
    const iy = gy | 0, jy = Math.min(iy + 1, h - 1), fy = gy - iy;
    for (let x = x0; x <= x1; x += 1) {
      const p = y * width + x;
      if (state[p] !== FILL_HOLE) continue;
      const gx = Math.max(0, Math.min(w - 1, (x - x0 + 0.5) / shrink - 0.5));
      const ix = gx | 0, jx = Math.min(ix + 1, w - 1), fx = gx - ix;
      const i = (x - x0) % GRAIN_STEP, column = ((x - x0) / GRAIN_STEP) | 0;
      for (let c = 0; c < 3; c += 1) {
        const top = surface[(iy * w + ix) * 3 + c]! * (1 - fx) + surface[(iy * w + jx) * 3 + c]! * fx;
        const low = surface[(jy * w + ix) * 3 + c]! * (1 - fx) + surface[(jy * w + jx) * 3 + c]! * fx;
        let grain = 0;
        if (tiles.length > 0) for (let v = 0; v < 2; v += 1) for (let u = 0; u < 2; u += 1) {
          const tile = tiles[(v === 0 ? above : below)[column + u]!]!;
          const ty = v === 0 ? j + GRAIN_STEP : j, tx = u === 0 ? i + GRAIN_STEP : i;
          grain += tile[(ty * GRAIN_TILE + tx) * 3 + c]! * window[ty]! * window[tx]!;
        }
        out[p * 4 + c] = Math.round(top * (1 - fy) + low * fy + grain);
      }
    }
  }
  options.onProgress?.(1);
  return out;
}
