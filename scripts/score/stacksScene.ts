/**
 * Builds multi-shot input stacks and exact ground truth for `stacks.ts`, in linear light.
 * Uses only `~/.gimpshop-tools/film-photos` and `scripts/score/pickOutlines.json`.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Homography } from '@/lib/homography';
import { gaussianBlurPlane } from '@/lib/pixelOps/imagePyramid';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { assertAllowedPath, loadHandImage } from '../hand/io';
import type { ExposureSpec, FocusSpec, NightSpec, StackCase } from './stacksCases';

const PHOTOS_DIR = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const LARGE_PIXELS = 24_000_000;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const STEPS = 16384;
const ENCODED = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, i) => {
  const v = i / STEPS;
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});
const toByte = (lin: number): number => ENCODED[Math.round(Math.min(1, Math.max(0, lin)) * STEPS)]!;

export interface BuiltStack {
  readonly truth: RgbaImage;
  readonly frames: readonly RgbaImage[];
  /** Index of the reference frame whose coordinate system `truth` matches (0 for focus/night, 0 EV for exposure). */
  readonly refIndex: number;
  /** Exact forward camera poses `(truth -> frame k)` for every frame, so choosing another sharp reference can be aligned fairly. */
  readonly poses: readonly Homography[];
  /** Inset margin (px) around the border where warped shots may have transparent edges. */
  readonly margin: number;
  /** Optional mask (`1` where a moving object sat in non-reference shots and must not ghost). */
  readonly moveMask: Uint8Array | null;
  /** Optional mask (`1` within 2..14 px of depth occlusion boundaries in focus stacks). */
  readonly depthEdgeMask: Uint8Array | null;
}

function makeRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNormals(seed: number): () => number {
  const u = makeRng(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    const r = Math.sqrt(-2 * Math.log(Math.max(1e-7, 1 - u())));
    const a = 2 * Math.PI * u();
    spare = r * Math.sin(a);
    return r * Math.cos(a);
  };
}

/** Precomputed 4096-entry unit Gaussian table so 24 MP sensor-noise synthesis needs zero per-pixel transcendentals. */
const NORMAL_LUT_MASK = 4095;
const NORMAL_LUT = (() => {
  const next = makeNormals(20261227);
  const lut = new Float32Array(NORMAL_LUT_MASK + 1);
  let mean = 0;
  for (let i = 0; i < lut.length; i += 1) { const v = next(); lut[i] = v; mean += v; }
  mean /= lut.length;
  let varSum = 0;
  for (let i = 0; i < lut.length; i += 1) { lut[i] = lut[i]! - mean; varSum += lut[i]! * lut[i]!; }
  const invStd = 1 / Math.sqrt(varSum / lut.length);
  for (let i = 0; i < lut.length; i += 1) lut[i] = lut[i]! * invStd;
  return lut;
})();

/** Fast JPEG header dimensions so preflight checks can run before synthesizing 24 MP stacks. */
export function stackDimensions(one: StackCase): { readonly width: number; readonly height: number; readonly shots: number } {
  const fullPath = join(PHOTOS_DIR, `${one.photo}.jpg`);
  assertAllowedPath(fullPath);
  const buf = readFileSync(fullPath);
  let width = 0, height = 0;
  for (let at = 2; at < buf.length;) {
    const mark = buf[at + 1]!;
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      height = buf.readUInt16BE(at + 5);
      width = buf.readUInt16BE(at + 7);
      break;
    }
    at += 2 + buf.readUInt16BE(at + 2);
  }
  if (one.large) {
    const by = Math.sqrt(LARGE_PIXELS / Math.max(1, width * height));
    width = Math.round(width * by);
    height = Math.round(height * by);
  }
  const shots = one.night?.shots ?? (one.focus ? one.focus.objects.length + 1 : 3);
  return { width, height, shots };
}

/** Catmull-Rom resize to 24 MP with gentle natural micro-grain so detail stays realistic. */
function enlargeTo24Mp(src: RgbaImage, seed: number): RgbaImage {
  const by = Math.sqrt(LARGE_PIXELS / (src.width * src.height));
  const width = Math.round(src.width * by);
  const height = Math.round(src.height * by);
  const weights = (n: number, from: number) => {
    const at = new Int32Array(n * 4);
    const share = new Float32Array(n * 4);
    for (let i = 0; i < n; i += 1) {
      const p = ((i + 0.5) * from) / n - 0.5;
      const k = Math.floor(p);
      const t = p - k;
      const w0 = -0.5 * t * t * t + t * t - 0.5 * t;
      const w1 = 1.5 * t * t * t - 2.5 * t * t + 1;
      const w2 = -1.5 * t * t * t + 2 * t * t + 0.5 * t;
      const w3 = 0.5 * t * t * t - 0.5 * t * t;
      const ws = [w0, w1, w2, w3];
      for (let j = 0; j < 4; j += 1) {
        share[i * 4 + j] = ws[j]!;
        at[i * 4 + j] = Math.min(from - 1, Math.max(0, k + j - 1));
      }
    }
    return { at, share };
  };
  const across = weights(width, src.width);
  const down = weights(height, src.height);
  const rows = new Float32Array(width * src.height * 3);
  for (let y = 0; y < src.height; y += 1) {
    const sRow = y * src.width;
    for (let x = 0, to = y * width * 3; x < width; x += 1) {
      const x4 = x * 4;
      const a0 = (sRow + across.at[x4]!) * 4;
      const a1 = (sRow + across.at[x4 + 1]!) * 4;
      const a2 = (sRow + across.at[x4 + 2]!) * 4;
      const a3 = (sRow + across.at[x4 + 3]!) * 4;
      const w0 = across.share[x4]!, w1 = across.share[x4 + 1]!, w2 = across.share[x4 + 2]!, w3 = across.share[x4 + 3]!;
      for (let c = 0; c < 3; c += 1, to += 1) {
        rows[to] = w0 * src.data[a0 + c]! + w1 * src.data[a1 + c]! + w2 * src.data[a2 + c]! + w3 * src.data[a3 + c]!;
      }
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const rng = makeRng(seed + 31);
  for (let y = 0; y < height; y += 1) {
    const y4 = y * 4;
    const r0 = down.at[y4]! * width * 3;
    const r1 = down.at[y4 + 1]! * width * 3;
    const r2 = down.at[y4 + 2]! * width * 3;
    const r3 = down.at[y4 + 3]! * width * 3;
    const w0 = down.share[y4]!, w1 = down.share[y4 + 1]!, w2 = down.share[y4 + 2]!, w3 = down.share[y4 + 3]!;
    for (let x = 0; x < width; x += 1) {
      const x3 = x * 3;
      const dst = (y * width + x) * 4;
      const micro = (rng() + rng() - 1) * 1.6;
      for (let c = 0; c < 3; c += 1) {
        data[dst + c] = w0 * rows[r0 + x3 + c]! + w1 * rows[r1 + x3 + c]! + w2 * rows[r2 + x3 + c]! + w3 * rows[r3 + x3 + c]! + micro;
      }
      data[dst + 3] = 255;
    }
  }
  return { width, height, data };
}

function loadPhoto(name: string, large: boolean, seed: number): RgbaImage {
  const fullPath = join(PHOTOS_DIR, `${name}.jpg`);
  assertAllowedPath(fullPath);
  const raw = loadHandImage(fullPath).photo;
  const img: RgbaImage = { width: raw.width, height: raw.height, data: new Uint8ClampedArray(raw.data) };
  return large ? enlargeTo24Mp(img, seed) : img;
}

interface OutlineEntry { readonly photo: string; readonly size: readonly [number, number]; readonly loops: readonly string[] }
interface Cutout { readonly width: number; readonly height: number; /** Premultiplied linear RGB + straight alpha. */ readonly data: Float32Array; readonly solid: number }

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
let outlinesCache: Record<string, OutlineEntry> | null = null;
const cutoutCache = new Map<string, Cutout>();

function getOutlines(): Record<string, OutlineEntry> {
  if (!outlinesCache) {
    outlinesCache = JSON.parse(readFileSync(new URL('./pickOutlines.json', import.meta.url), 'utf8')) as Record<string, OutlineEntry>;
  }
  return outlinesCache;
}

function loadCutout(thing: string): Cutout {
  const cached = cutoutCache.get(thing);
  if (cached) return cached;
  const entry = getOutlines()[thing];
  if (!entry) throw new Error(`Unknown pickOutlines cutout: ${thing}`);
  const [ow, oh] = entry.size;
  const loops = entry.loops.map((text) => {
    let x = 0;
    let y = 0;
    const step = (letters: string) => LETTERS.indexOf(letters[0]!) * 64 + LETTERS.indexOf(letters[1]!) - 2048;
    return [...text.matchAll(/(..)(..)(~?)/gu)].map(([, across, down]) => {
      x += step(across!);
      y += step(down!);
      return [x, y] as const;
    });
  });
  const mask = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y += 1) {
    const cuts: number[] = [];
    const at = y + 0.5;
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i += 1) {
        const [x0, y0] = loop[i]!;
        const [x1, y1] = loop[(i + 1) % loop.length]!;
        if ((y0 <= at) !== (y1 <= at)) cuts.push(x0 + ((x1 - x0) * (at - y0)) / (y1 - y0));
      }
    }
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const a = Math.max(0, Math.ceil(cuts[i]! - 0.5));
      const b = Math.min(ow, Math.ceil(cuts[i + 1]! - 0.5));
      mask.fill(1, y * ow + a, y * ow + b);
    }
  }
  // Soft 1px feather + half-pixel inset removes background rim cleanly.
  const softMask = gaussianBlurPlane({ width: ow, height: oh, data: mask }, 0.9).data;
  const fullPath = join(PHOTOS_DIR, `${entry.photo}.jpg`);
  assertAllowedPath(fullPath);
  const src = loadHandImage(fullPath).photo;
  let x0 = ow, y0 = oh, x1 = 0, y1 = 0;
  for (let p = 0; p < softMask.length; p += 1) {
    if (softMask[p]! > 0.35) {
      const x = p % ow, y = (p / ow) | 0;
      if (x < x0) x0 = x;
      if (x + 1 > x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y + 1 > y1) y1 = y + 1;
    }
  }
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const data = new Float32Array(w * h * 4);
  const sx = src.width / ow, sy = src.height / oh;
  let solid = 0;
  for (let y = 0; y < h; y += 1) {
    const syi = Math.min(src.height - 1, Math.floor((y + y0 + 0.5) * sy));
    for (let x = 0; x < w; x += 1) {
      const m = softMask[(y + y0) * ow + x + x0]!;
      const a = Math.max(0, Math.min(1, (m - 0.3) * 1.55));
      if (a <= 0) continue;
      const sxi = Math.min(src.width - 1, Math.floor((x + x0 + 0.5) * sx));
      const sp = (syi * src.width + sxi) * 4;
      const dp = (y * w + x) * 4;
      data[dp] = LINEAR[src.data[sp]!]! * a;
      data[dp + 1] = LINEAR[src.data[sp + 1]!]! * a;
      data[dp + 2] = LINEAR[src.data[sp + 2]!]! * a;
      data[dp + 3] = a;
      solid += a;
    }
  }
  const made: Cutout = { width: w, height: h, data, solid: solid / (w * h) };
  cutoutCache.set(thing, made);
  return made;
}

/** Places a cutout into premultiplied linear RGBA planes `(r, g, b, a)` matching ambient brightness. */
function rasterizeCutout(
  cutout: Cutout,
  width: number,
  height: number,
  at: readonly [number, number],
  share: number,
  bgLinear: readonly [Float32Array, Float32Array, Float32Array],
): { readonly r: Float32Array; readonly g: Float32Array; readonly b: Float32Array; readonly a: Float32Array } {
  const r = new Float32Array(width * height);
  const g = new Float32Array(width * height);
  const b = new Float32Array(width * height);
  const a = new Float32Array(width * height);
  const scale = Math.sqrt((share * width * height) / Math.max(1, cutout.width * cutout.height * cutout.solid));
  const dw = cutout.width * scale, dh = cutout.height * scale;
  const left = at[0] * width - dw * 0.5, top = at[1] * height - dh * 0.5;
  const x0 = Math.max(0, Math.floor(left)), y0 = Math.max(0, Math.floor(top));
  const x1 = Math.min(width, Math.ceil(left + dw)), y1 = Math.min(height, Math.ceil(top + dh));
  let bgSum = 0, bgN = 0;
  for (let y = y0; y < y1; y += 6) for (let x = x0; x < x1; x += 6) {
    bgSum += bgLinear[1][y * width + x]!;
    bgN += 1;
  }
  const gain = Math.min(1.18, Math.max(0.45, Math.sqrt((bgSum / Math.max(1, bgN)) / 0.25)));
  const invScale = 1 / scale;
  const cw = cutout.width, ch = cutout.height, cd = cutout.data;
  for (let y = y0; y < y1; y += 1) {
    const sy = (y - top + 0.5) * invScale - 0.5;
    if (sy < -0.5 || sy > ch - 0.5) continue;
    const iy0 = Math.max(0, Math.min(ch - 1, Math.floor(sy)));
    const iy1 = Math.min(ch - 1, iy0 + 1);
    const fy = Math.max(0, Math.min(1, sy - iy0));
    const row0 = iy0 * cw, row1 = iy1 * cw;
    for (let x = x0; x < x1; x += 1) {
      const sx = (x - left + 0.5) * invScale - 0.5;
      if (sx < -0.5 || sx > cw - 0.5) continue;
      const ix0 = Math.max(0, Math.min(cw - 1, Math.floor(sx)));
      const ix1 = Math.min(cw - 1, ix0 + 1);
      const fx = Math.max(0, Math.min(1, sx - ix0));
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const p00 = (row0 + ix0) * 4, p10 = (row0 + ix1) * 4, p01 = (row1 + ix0) * 4, p11 = (row1 + ix1) * 4;
      const alpha = cd[p00 + 3]! * w00 + cd[p10 + 3]! * w10 + cd[p01 + 3]! * w01 + cd[p11 + 3]! * w11;
      if (alpha <= 1e-4) continue;
      const p = y * width + x;
      r[p] = (cd[p00]! * w00 + cd[p10]! * w10 + cd[p01]! * w01 + cd[p11]! * w11) * gain;
      g[p] = (cd[p00 + 1]! * w00 + cd[p10 + 1]! * w10 + cd[p01 + 1]! * w01 + cd[p11 + 1]! * w11) * gain;
      b[p] = (cd[p00 + 2]! * w00 + cd[p10 + 2]! * w10 + cd[p01 + 2]! * w01 + cd[p11 + 2]! * w11) * gain;
      a[p] = alpha;
    }
  }
  return { r, g, b, a };
}

function toLinearPlanes(img: RgbaImage): [Float32Array, Float32Array, Float32Array] {
  const n = img.width * img.height;
  const r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    r[i] = LINEAR[d[p]!]!;
    g[i] = LINEAR[d[p + 1]!]!;
    b[i] = LINEAR[d[p + 2]!]!;
  }
  return [r, g, b];
}

function encodeLinearPlanes(planes: readonly [Float32Array, Float32Array, Float32Array], width: number, height: number): RgbaImage {
  const n = width * height;
  const data = new Uint8ClampedArray(n * 4);
  const [r, g, b] = planes;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    data[p] = toByte(r[i]!);
    data[p + 1] = toByte(g[i]!);
    data[p + 2] = toByte(b[i]!);
    data[p + 3] = 255;
  }
  return { width, height, data };
}

/** Rigid similarity homography around the frame center `(truth -> frame)`. */
function makePose(width: number, height: number, dx: number, dy: number, deg: number, scale = 1): Homography {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad) * scale, s = Math.sin(rad) * scale;
  const cx = width * 0.5, cy = height * 0.5;
  return [c, -s, dx + cx - c * cx + s * cy, s, c, dy + cy - s * cx - c * cy, 0, 0, 1];
}

function invertRigid(H: Homography): Homography {
  const det = H[0] * H[4] - H[1] * H[3];
  const a = H[4] / det, b = -H[1] / det, d = -H[3] / det, e = H[0] / det;
  return [a, b, -(a * H[2] + b * H[5]), d, e, -(d * H[2] + e * H[5]), 0, 0, 1];
}

/** Warps 3 linear planes with bilinear sampling and clamped edges (simulating a camera panning slightly over a larger world). */
function warpLinearPlanes(
  planes: readonly [Float32Array, Float32Array, Float32Array],
  width: number,
  height: number,
  forwardPose: Homography,
): [Float32Array, Float32Array, Float32Array] {
  const back = invertRigid(forwardPose);
  const [h0, h1, h2, h3, h4, h5] = back;
  const n = width * height, maxX = width - 1, maxY = height - 1;
  const out: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const [sr, sg, sb] = planes, [dr, dg, db] = out;
  for (let y = 0; y < height; y += 1) {
    const uy = h1 * y + h2, vy = h4 * y + h5, row = y * width;
    for (let x = 0; x < width; x += 1) {
      let u = h0 * x + uy, v = h3 * x + vy;
      if (u < 0) u = 0; else if (u > maxX) u = maxX;
      if (v < 0) v = 0; else if (v > maxY) v = maxY;
      const x0 = u | 0, y0 = v | 0, x1 = x0 < maxX ? x0 + 1 : maxX, y1 = y0 < maxY ? y0 + 1 : maxY;
      const fx = u - x0, fy = v - y0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const p00 = y0 * width + x0, p10 = y0 * width + x1, p01 = y1 * width + x0, p11 = y1 * width + x1;
      const dst = row + x;
      dr[dst] = sr[p00]! * w00 + sr[p10]! * w10 + sr[p01]! * w01 + sr[p11]! * w11;
      dg[dst] = sg[p00]! * w00 + sg[p10]! * w10 + sg[p01]! * w01 + sg[p11]! * w11;
      db[dst] = sb[p00]! * w00 + sb[p10]! * w10 + sb[p01]! * w01 + sb[p11]! * w11;
    }
  }
  return out;
}

/** Realistic Bayer-demosaiced Poisson shot + read noise in linear light (same camera model as `detailDamage.ts`). */
function addCameraNoise(
  planes: readonly [Float32Array, Float32Array, Float32Array],
  width: number,
  height: number,
  strength: number,
  seed: number,
): void {
  if (strength <= 0) return;
  let state = (seed >>> 0) || 1;
  const shot = 0.0065 * strength * strength;
  const read = 0.00018 * strength * strength;
  const gain0 = 1.55, gain1 = 1.0, gain2 = 1.75;
  const read0 = read * gain0 * gain0, read1 = read * gain1 * gain1, read2 = read * gain2 * gain2;
  const shot0 = shot * gain0, shot1 = shot * gain1, shot2 = shot * gain2;
  const n = width * height;
  const own0 = new Float32Array(n), own1 = new Float32Array(n), own2 = new Float32Array(n);
  const p0 = planes[0], p1 = planes[1], p2 = planes[2];
  for (let y = 0; y < height; y += 1) {
    const row = y * width, yOdd = y & 1;
    for (let x = 0; x < width; x += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const g = NORMAL_LUT[state & NORMAL_LUT_MASK]!;
      const i = row + x;
      if (yOdd === (x & 1)) {
        const s = p1[i]!;
        own1[i] = g * Math.sqrt(shot1 * (s > 0 ? s : 0) + read1);
      } else if (yOdd) {
        const s = p2[i]!;
        own2[i] = g * Math.sqrt(shot2 * (s > 0 ? s : 0) + read2);
      } else {
        const s = p0[i]!;
        own0[i] = g * Math.sqrt(shot0 * (s > 0 ? s : 0) + read0);
      }
    }
  }
  const owns = [own0, own1, own2] as const;
  for (let c = 0; c < 3; c += 1) {
    const from = owns[c]!, to = planes[c]!;
    const corner = c === 1 ? 0 : 0.25, side = c === 1 ? 0.25 : 0.5;
    for (let y = 0; y < height; y += 1) {
      const up = (y > 0 ? y - 1 : 0) * width, here = y * width, down = (y + 1 < height ? y + 1 : height - 1) * width;
      for (let x = 0; x < width; x += 1) {
        const l = x > 0 ? x - 1 : 0, r = x + 1 < width ? x + 1 : width - 1;
        to[here + x] = to[here + x]! + from[here + x]!
          + side * (from[up + x]! + from[down + x]! + from[here + l]! + from[here + r]!)
          + (corner > 0 ? corner * (from[up + l]! + from[up + r]! + from[down + l]! + from[down + r]!) : 0);
      }
    }
  }
}

/** Linear-light motion smear for a shaken handheld shot. */
function applyMotionSmear(
  planes: readonly [Float32Array, Float32Array, Float32Array],
  width: number,
  height: number,
  lengthPx: number,
  deg: number,
): [Float32Array, Float32Array, Float32Array] {
  const rad = (deg * Math.PI) / 180;
  const steps = Math.max(7, Math.round(lengthPx * 1.5) | 1);
  const offsets: { dx: number; dy: number; share: number }[] = [];
  const map = new Map<string, number>();
  for (let i = 0; i < steps; i += 1) {
    const t = (i / (steps - 1) - 0.5) * lengthPx;
    const dx = Math.round(t * Math.cos(rad));
    const dy = Math.round(t * Math.sin(rad));
    const k = `${dx},${dy}`;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  for (const [k, count] of map) {
    const [dx, dy] = k.split(',').map(Number) as [number, number];
    offsets.push({ dx, dy, share: count / steps });
  }
  return planes.map((plane) => {
    const out = new Float32Array(plane.length);
    for (const { dx, dy, share } of offsets) {
      for (let y = 0; y < height; y += 1) {
        const row = Math.min(height - 1, Math.max(0, y + dy)) * width;
        const to = y * width;
        const first = Math.max(0, -dx), end = Math.min(width, width - dx);
        for (let x = 0; x < first; x += 1) out[to + x] = out[to + x]! + share * plane[row]!;
        for (let x = first; x < end; x += 1) out[to + x] = out[to + x]! + share * plane[row + x + dx]!;
        for (let x = end; x < width; x += 1) out[to + x] = out[to + x]! + share * plane[row + width - 1]!;
      }
    }
    return out;
  }) as [Float32Array, Float32Array, Float32Array];
}

function compositeOver(
  base: [Float32Array, Float32Array, Float32Array],
  layer: { readonly r: Float32Array; readonly g: Float32Array; readonly b: Float32Array; readonly a: Float32Array },
): void {
  const [br, bg, bb] = base;
  const { r, g, b, a } = layer;
  for (let i = 0; i < a.length; i += 1) {
    const alpha = a[i]!;
    if (alpha <= 0) continue;
    const inv = 1 - alpha;
    br[i] = br[i]! * inv + r[i]!;
    bg[i] = bg[i]! * inv + g[i]!;
    bb[i] = bb[i]! * inv + b[i]!;
  }
}

/** Builds a 3-exposure bracket (-2, 0, +2 EV) with realistic highlight clipping, shadow noise, camera motion, and optional mover. */
function buildExposureStack(baseImg: RgbaImage, spec: ExposureSpec, seed: number): BuiltStack {
  const { width, height } = baseImg;
  const baseLin = toLinearPlanes(baseImg);
  let moveMask: Uint8Array | null = null;

  // Build scene truth (with moving object at its reference 0 EV position if present).
  const truthLin: [Float32Array, Float32Array, Float32Array] = [baseLin[0].slice(), baseLin[1].slice(), baseLin[2].slice()];
  const moverCutout = spec.moving ? loadCutout(spec.moving.thing) : null;
  if (spec.moving && moverCutout) {
    const refObj = rasterizeCutout(moverCutout, width, height, spec.moving.at, spec.moving.share, baseLin);
    compositeOver(truthLin, refObj);
    moveMask = new Uint8Array(width * height);
  }
  const truth = encodeLinearPlanes(truthLin, width, height);

  // Expand linear dynamic range at the ends only: midtones stay near 1.0x (matching truth),
  // bright highlights (> 0.42 linear) expand above 1.0 so 0 EV clips cleanly while -2 EV holds them,
  // and deep shadows (< 0.12 linear) drop ~1 stop so 0 EV shadows are noisy while +2 EV holds them.
  const expandHdr = (planes: readonly [Float32Array, Float32Array, Float32Array]): [Float32Array, Float32Array, Float32Array] => {
    const n = width * height;
    const out: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const [sr, sg, sb] = planes, [dr, dg, db] = out;
    for (let i = 0; i < n; i += 1) {
      const y = Math.max(1e-4, 0.2126 * sr[i]! + 0.7152 * sg[i]! + 0.0722 * sb[i]!);
      const hiT = y > 0.42 ? Math.min(1, (y - 0.42) / 0.58) : 0;
      const hiGain = 1 + 2.3 * hiT * hiT;
      const loT = y < 0.12 ? (0.12 - y) / 0.12 : 0;
      const loGain = 1 - 0.55 * loT * loT;
      const gain = hiGain * loGain;
      dr[i] = sr[i]! * gain;
      dg[i] = sg[i]! * gain;
      db[i] = sb[i]! * gain;
    }
    return out;
  };

  const evMultipliers = [0.25, 1.0, 4.0] as const; // -2 EV, 0 EV, +2 EV
  const rawPoses: readonly Homography[] = [
    makePose(width, height, spec.moves[0][0], spec.moves[0][1], spec.moves[0][2]),
    makePose(width, height, 0, 0, 0),
    makePose(width, height, spec.moves[1][0], spec.moves[1][1], spec.moves[1][2]),
  ];

  const evFrames: RgbaImage[] = [];
  for (let evIdx = 0; evIdx < 3; evIdx += 1) {
    let scenePlanes: [Float32Array, Float32Array, Float32Array];
    if (spec.moving && moverCutout && evIdx !== 1) {
      const shift = evIdx === 0 ? spec.moving.shiftLow : spec.moving.shiftHigh;
      scenePlanes = [baseLin[0].slice(), baseLin[1].slice(), baseLin[2].slice()];
      const pos: readonly [number, number] = shift
        ? [spec.moving.at[0] + shift[0], spec.moving.at[1] + shift[1]]
        : spec.moving.at;
      const obj = rasterizeCutout(moverCutout, width, height, pos, spec.moving.share, baseLin);
      compositeOver(scenePlanes, obj);
      if (shift && moveMask) {
        const refObj = rasterizeCutout(moverCutout, width, height, spec.moving.at, spec.moving.share, baseLin);
        for (let i = 0; i < moveMask.length; i += 1) {
          if (obj.a[i]! > 0.25 && refObj.a[i]! < 0.05) moveMask[i] = 1;
        }
      }
    } else {
      scenePlanes = truthLin;
    }

    const hdr = expandHdr(scenePlanes);
    const mult = evMultipliers[evIdx]!;
    for (let c = 0; c < 3; c += 1) {
      const p = hdr[c]!;
      for (let i = 0; i < p.length; i += 1) p[i] = p[i]! * mult;
    }
    const warped = evIdx === 1 ? hdr : warpLinearPlanes(hdr, width, height, rawPoses[evIdx]!);
    addCameraNoise(warped, width, height, spec.noise, seed * 31 + evIdx * 997 + 7);
    evFrames.push(encodeLinearPlanes(warped, width, height));
  }

  const frames = spec.order.map((evIdx) => evFrames[evIdx]!);
  const poses = spec.order.map((evIdx) => rawPoses[evIdx]!);
  const refIndex = spec.order.indexOf(1);
  // Margin covers the maximum shift (20 px) + 1 deg corner rotation (~0.0175 * half-diag).
  const maxTurnPx = Math.ceil(Math.hypot(width, height) * 0.5 * ((1.1 * Math.PI) / 180));
  const margin = Math.min(Math.floor(Math.min(width, height) * 0.12), 28 + maxTurnPx);
  return { truth, frames, refIndex, poses, margin, moveMask, depthEdgeMask: null };
}

/** Builds a 3..5 step layered focus stack from real cut-out objects on a ground photo. */
function buildFocusStack(baseImg: RgbaImage, spec: FocusSpec, seed: number): BuiltStack {
  const { width, height } = baseImg;
  const bgLin = toLinearPlanes(baseImg);
  const layers = spec.objects.map((obj) => rasterizeCutout(loadCutout(obj.thing), width, height, obj.at, obj.share, bgLin));
  const steps = layers.length + 1;

  // All-in-focus ground truth.
  const truthLin: [Float32Array, Float32Array, Float32Array] = [bgLin[0].slice(), bgLin[1].slice(), bgLin[2].slice()];
  for (const layer of layers) compositeOver(truthLin, layer);
  const truth = encodeLinearPlanes(truthLin, width, height);

  // Build depth-boundary mask: pixels within 2..14 px (scaled) of any cutout silhouette edge.
  const boundary = new Float32Array(width * height);
  for (const layer of layers) {
    const a = layer.a;
    for (let y = 1; y < height - 1; y += 1) {
      const row = y * width;
      for (let x = 1; x < width - 1; x += 1) {
        const i = row + x;
        const c = a[i]! > 0.5;
        if (c !== (a[i - 1]! > 0.5) || c !== (a[i + 1]! > 0.5) || c !== (a[i - width]! > 0.5) || c !== (a[i + width]! > 0.5)) {
          boundary[i] = 1;
        }
      }
    }
  }
  const bandSigma = Math.max(3, Math.round(Math.max(width, height) * 0.004));
  const blurredBand = gaussianBlurPlane({ width, height, data: boundary }, bandSigma).data;
  const depthEdgeMask = new Uint8Array(width * height);
  for (let i = 0; i < depthEdgeMask.length; i += 1) {
    if (blurredBand[i]! > 0.025) depthEdgeMask[i] = 1;
  }

  const rng = makeRng(seed * 41 + 19);
  const stepSigma = Math.max(2.5, Math.max(width, height) * spec.stepBlur);
  const focusDepths = Array.from({ length: steps }, (_, i) => (spec.nearFirst ? steps - 1 - i : i));
  const frames: RgbaImage[] = [];
  const poses: Homography[] = [];

  for (let fi = 0; fi < steps; fi += 1) {
    const fDepth = focusDepths[fi]!;
    const bgSigma = Math.abs(0 - fDepth) * stepSigma;
    const cur: [Float32Array, Float32Array, Float32Array] = bgSigma > 0.2
      ? [
        gaussianBlurPlane({ width, height, data: bgLin[0] }, bgSigma).data,
        gaussianBlurPlane({ width, height, data: bgLin[1] }, bgSigma).data,
        gaussianBlurPlane({ width, height, data: bgLin[2] }, bgSigma).data,
      ]
      : [bgLin[0].slice(), bgLin[1].slice(), bgLin[2].slice()];

    for (let li = 0; li < layers.length; li += 1) {
      const layer = layers[li]!;
      const lDepth = li + 1;
      const sigma = Math.abs(lDepth - fDepth) * stepSigma;
      if (sigma > 0.2) {
        // Real optics: blur premultiplied RGB and alpha together so out-of-focus foreground bleeds naturally over background.
        compositeOver(cur, {
          r: gaussianBlurPlane({ width, height, data: layer.r }, sigma).data,
          g: gaussianBlurPlane({ width, height, data: layer.g }, sigma).data,
          b: gaussianBlurPlane({ width, height, data: layer.b }, sigma).data,
          a: gaussianBlurPlane({ width, height, data: layer.a }, sigma).data,
        });
      } else {
        compositeOver(cur, layer);
      }
    }

    const pose = fi === 0 || !spec.handheld
      ? makePose(width, height, 0, 0, 0, 1)
      : makePose(width, height, (rng() - 0.5) * 10, (rng() - 0.5) * 10, (rng() - 0.5) * 0.5, 1 + (rng() - 0.5) * 0.004);
    const warped = fi === 0 || !spec.handheld ? cur : warpLinearPlanes(cur, width, height, pose);
    addCameraNoise(warped, width, height, 0.08, seed * 67 + fi * 313 + 3);
    frames.push(encodeLinearPlanes(warped, width, height));
    poses.push(pose);
  }

  const margin = spec.handheld ? Math.min(Math.floor(Math.min(width, height) * 0.08), 24 + Math.ceil(Math.hypot(width, height) * 0.004)) : 16;
  return { truth, frames, refIndex: 0, poses, margin, moveMask: null, depthEdgeMask };
}

/** Builds a 6..12 shot dark night burst with strong low-light noise, small moves, and one shaken frame. */
function buildNightStack(baseImg: RgbaImage, spec: NightSpec, seed: number): BuiltStack {
  const { width, height } = baseImg;
  const lin = toLinearPlanes(baseImg);
  const n = width * height;
  let sumY = 0;
  for (let i = 0; i < n; i += 7) sumY += 0.2126 * lin[0][i]! + 0.7152 * lin[1][i]! + 0.0722 * lin[2][i]!;
  const meanY = Math.max(0.02, sumY / Math.ceil(n / 7));
  const darkGain = Math.min(0.65, Math.max(0.14, spec.targetLuma / meanY));
  for (let c = 0; c < 3; c += 1) {
    const p = lin[c]!;
    for (let i = 0; i < n; i += 1) p[i] = p[i]! * darkGain;
  }
  const truth = encodeLinearPlanes(lin, width, height);

  const rng = makeRng(seed * 89 + 11);
  const scaleLen = Math.max(width, height) / 2000;
  const frames: RgbaImage[] = [];
  const poses: Homography[] = [];

  for (let k = 0; k < spec.shots; k += 1) {
    const pose = k === 0
      ? makePose(width, height, 0, 0, 0)
      : makePose(width, height, (rng() - 0.5) * 20, (rng() - 0.5) * 20, (rng() - 0.5) * 1.0);
    let shot = k === 0 ? ([lin[0].slice(), lin[1].slice(), lin[2].slice()] as [Float32Array, Float32Array, Float32Array]) : warpLinearPlanes(lin, width, height, pose);
    if (k === spec.shakenIndex) {
      shot = applyMotionSmear(shot, width, height, spec.shakePx * scaleLen, spec.shakeDeg);
    }
    addCameraNoise(shot, width, height, spec.grain, seed * 131 + k * 7919 + 5);
    frames.push(encodeLinearPlanes(shot, width, height));
    poses.push(pose);
  }

  const maxTurnPx = Math.ceil(Math.hypot(width, height) * 0.5 * ((0.65 * Math.PI) / 180));
  const margin = Math.min(Math.floor(Math.min(width, height) * 0.1), 20 + maxTurnPx);
  return { truth, frames, refIndex: 0, poses, margin, moveMask: null, depthEdgeMask: null };
}

export function buildStack(one: StackCase): BuiltStack {
  const seed = one.index * 1009 + 17;
  const baseImg = loadPhoto(one.photo, one.large, seed);
  if (one.kind === 'exposure' && one.exposure) return buildExposureStack(baseImg, one.exposure, seed);
  if (one.kind === 'focus' && one.focus) return buildFocusStack(baseImg, one.focus, seed);
  if (one.kind === 'night' && one.night) return buildNightStack(baseImg, one.night, seed);
  throw new Error(`Incomplete spec for case ${one.key}`);
}

export { warpLinearPlanes, toLinearPlanes, encodeLinearPlanes };
