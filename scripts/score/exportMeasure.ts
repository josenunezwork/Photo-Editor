/**
 * How far a saved picture is from the one it was made of, as a person sees it. The two are taken apart into fine, middle and
 * broad detail; at each a difference counts by how much of it the eye still sees there, and less where the picture is busy
 * itself (grain hides a block, an even sky does not). Light and color apart. 1 is about where a person begins to see it at 100 %.
 */
export interface Apart { readonly light: number; readonly color: number; readonly all: number; /** The same in the worst hundredth of the picture. */ readonly worst: number }

const LEVELS = 5;
/** What is just seen in each band, in OKLab, finest first: the eye is weak for the finest, and for color weaker still. */
const SEEN_LIGHT = [0.022, 0.009, 0.006, 0.005, 0.006], SEEN_COLOR = [0.05, 0.02, 0.011, 0.007, 0.006];
/** How much of what the picture has there itself has to be passed before a difference shows. */
const HIDES = 0.3;
const TILE = 32;

interface Plane { readonly w: number; readonly h: number; readonly v: Float32Array }
export interface Prepared { readonly width: number; readonly height: number; readonly bands: readonly (readonly Plane[])[]; readonly busy: readonly (readonly Plane[])[] }

/** The room's light on the screen: without it a step from black to almost black would count as if everybody saw it. */
const GLARE = 0.004;
const LINEAR = Float32Array.from({ length: 256 }, (_, code) => { const v = code / 255; return (GLARE + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) / (1 + GLARE); });
const ROOT = Float32Array.from({ length: 4097 }, (_, at) => Math.cbrt(at / 4096));
const root = (v: number): number => { const at = Math.min(4095.999, Math.max(0, v * 4096)), low = at | 0; return low < 32 ? Math.cbrt(Math.max(0, v)) : ROOT[low]! + (ROOT[low + 1]! - ROOT[low]!) * (at - low); };

function planes(data: Uint8Array | Uint8ClampedArray, w: number, h: number): Plane[] {
  const L = new Float32Array(w * h), a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0, at = 0; i < L.length; i += 1, at += 4) {
    const r = LINEAR[data[at]!]!, g = LINEAR[data[at + 1]!]!, bl = LINEAR[data[at + 2]!]!;
    const l = root(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl), m = root(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl), s = root(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    L[i] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    a[i] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    b[i] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  }
  return [L, a, b].map((v) => ({ w, h, v }));
}

/** 1 4 6 4 1 both ways. */
function blur({ w, h, v }: Plane): Plane {
  const across = new Float32Array(v.length), out = new Float32Array(v.length);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const l2 = x > 1 ? x - 2 : 0, l1 = x > 0 ? x - 1 : 0, r1 = x < w - 1 ? x + 1 : w - 1, r2 = x < w - 2 ? x + 2 : w - 1;
      across[row + x] = (v[row + l2]! + v[row + r2]! + 4 * (v[row + l1]! + v[row + r1]!) + 6 * v[row + x]!) / 16;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w, u2 = Math.max(0, y - 2) * w, u1 = Math.max(0, y - 1) * w, d1 = Math.min(h - 1, y + 1) * w, d2 = Math.min(h - 1, y + 2) * w;
    for (let x = 0; x < w; x += 1) out[row + x] = (across[u2 + x]! + across[d2 + x]! + 4 * (across[u1 + x]! + across[d1 + x]!) + 6 * across[row + x]!) / 16;
  }
  return { w, h, v: out };
}

/** Every second pixel of an already blurred plane. */
function halve({ w, h, v }: Plane): Plane {
  const hw = (w + 1) >> 1, hh = (h + 1) >> 1, out = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y += 1) for (let x = 0; x < hw; x += 1) out[y * hw + x] = v[y * 2 * w + x * 2]!;
  return { w: hw, h: hh, v: out };
}

/** What each size of detail holds, finest first; the last holds the rest. */
function split(plane: Plane): Plane[] {
  const bands: Plane[] = [];
  let now = plane;
  for (let level = 0; level < LEVELS - 1; level += 1) {
    const soft = blur(now), band = new Float32Array(now.v.length);
    for (let i = 0; i < band.length; i += 1) band[i] = now.v[i]! - soft.v[i]!;
    bands.push({ w: now.w, h: now.h, v: band });
    now = halve(soft);
  }
  return [...bands, now];
}

export function prepare(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Prepared {
  const bands = planes(data, width, height).map(split);
  const busy = bands.map((of) => of.slice(0, -1).map((band) => blur(blur({ ...band, v: band.v.map(Math.abs) }))));
  return { width, height, bands, busy };
}

/** `data` has the size of the prepared original. */
export function apart(known: Prepared, data: Uint8Array | Uint8ClampedArray): Apart {
  const now = planes(data, known.width, known.height).map(split);
  const across = Math.ceil(known.width / TILE), tiles = [0, 1].map(() => new Float64Array(across * Math.ceil(known.height / TILE)));
  for (let channel = 0; channel < 3; channel += 1) {
    const seen = channel ? SEEN_COLOR : SEEN_LIGHT, sum = tiles[channel ? 1 : 0]!;
    for (let level = 0; level < LEVELS; level += 1) {
      const { w, h, v } = known.bands[channel]![level]!, other = now[channel]![level]!.v, step = TILE >> level, floor = seen[level]!;
      // Where the picture is lively in light, a difference in color hides too.
      const busy = known.busy[channel]![level]?.v, light = channel ? known.busy[0]![level]?.v : undefined;
      for (let y = 0; y < h; y += 1) {
        const row = ((y / step) | 0) * across;
        for (let x = 0; x < w; x += 1) {
          const i = y * w + x, d = Math.abs(v[i]! - other[i]!) / (floor + HIDES * ((busy?.[i] ?? 0) + (light?.[i] ?? 0) * 0.5));
          sum[row + ((x / step) | 0)]! += d * d * d / (step * step);
        }
      }
    }
  }
  const pool = (of: Float64Array) => Math.cbrt(of.reduce((all, one) => all + one, 0) / of.length);
  const both = tiles[0]!.map((one, i) => one + tiles[1]![i]!), worst = both.slice().sort().slice(-Math.max(1, Math.ceil(both.length / 100)));
  return { light: pool(tiles[0]!), color: pool(tiles[1]!), all: pool(both), worst: pool(worst) };
}
