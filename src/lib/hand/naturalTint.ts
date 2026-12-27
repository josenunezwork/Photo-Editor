import type { HandNatural } from './contract';
import { LINEAR, toByte, type HandPatch } from './patch';
import { fadeOver, type HandCover, type HandRect } from './shape';
import type { HandPhoto } from './snapPath';

type Rgb = readonly [number, number, number];
type Lab = readonly [number, number, number];

const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const smooth = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lumaOf = (r: number, g: number, b: number): number => r * 0.2126 + g * 0.7152 + b * 0.0722;

/** Linear sRGB (0..1) to Oklab (L, a, b). */
export function rgbToOklab(r: number, g: number, b: number): Lab {
  const l = Math.cbrt(Math.max(0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/**
 * Gives a pixel of linear luminance `Y` the Oklab chromaticity `(a, b)` without changing its light:
 * the linear Rec.709 luminance of the output equals `Y`, and chroma pulls smoothly toward gray only where sRGB runs out.
 */
export function colorAtLight(Y: number, a: number, b: number): Rgb {
  const into = new Float64Array(3);
  setColorAtLight(into, Y, Math.cbrt(Y), a, b);
  return [into[0]!, into[1]!, into[2]!];
}

/** `colorAtLight` into `into`, for the loops over all pixels; `root` is the cube root of `Y`. */
function setColorAtLight(into: Float64Array, Y: number, root: number, a: number, b: number): void {
  if (Y <= 1e-5 || Y >= 0.9999) { into.fill(Y >= 0.9999 ? 1 : 0); return; }
  const fade = Math.min(1, Y / 0.005), fa = a * fade, fb = b * fade;
  const l = Math.max(0, root + 0.3963377774 * fa + 0.2158037573 * fb) ** 3;
  const m = Math.max(0, root - 0.1055613458 * fa - 0.0638541728 * fb) ** 3;
  const n = Math.max(0, root - 0.0894841775 * fa - 1.291485548 * fb) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * n;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * n;
  const u = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * n;
  const now = lumaOf(r, g, u);
  if (!(now > 1e-6)) { into.fill(Y); return; }
  const k = Y / now, dr = r * k - Y, dg = g * k - Y, du = u * k - Y;
  const low = Math.min(dr, dg, du), high = Math.max(dr, dg, du);
  let s = 1;
  if (low < -Y) s = -Y / low;
  if (high > 1 - Y) s = Math.min(s, (1 - Y) / high);
  into[0] = Y + dr * s; into[1] = Y + dg * s; into[2] = Y + du * s;
}

// Both tables are marked pure: the page reads only `rgbToOklab` from here and need not build them.
/** `toByte` from a table; the steps are finer than one byte even in the shadows. */
const BYTE = /* @__PURE__ */ Uint8Array.from({ length: 16_385 }, (_, i) => toByte(i / 16_384));
const quickByte = (v: number): number => BYTE[v <= 0 ? 0 : v >= 1 ? 16_384 : Math.round(v * 16_384)]!;
/** The cube root of the light of a gray pixel. Old photos are gray once the paper tone is off. */
const GRAY_ROOT = /* @__PURE__ */ Float64Array.from(LINEAR, (v) => Math.cbrt(v));

/** Material response: how shadows deepen/cool, highlights warm/pale, chroma cap, hue turn, and bounce strength. */
interface MaterialPhysics {
  /** Max natural Oklab chroma (soft knee). */
  readonly cap: number;
  /** Extra chroma depth in mid-shadows (0..0.6). */
  readonly depth: number;
  /** Chroma fade in highlights (0..0.7). */
  readonly pale: number;
  /** Oklab (da, db) added in shadows (negative db = cooler blue). */
  readonly coolA: number;
  readonly coolB: number;
  /** Oklab (da, db) added in highlights (positive db = warmer sunlight). */
  readonly warmA: number;
  readonly warmB: number;
  /** Hue rotation in radians: shadow turns by -turn, highlight by +turn. */
  readonly turn: number;
  /** Bounce light strength onto adjacent surfaces (0..0.11). */
  readonly bounce: number;
}

const DEFAULT_PHYSICS: MaterialPhysics = { cap: 0.145, depth: 0.24, pale: 0.34, coolA: -0.003, coolB: -0.015, warmA: 0.003, warmB: 0.013, turn: 0.09, bounce: 0.065 };

const PHYSICS: Readonly<Record<HandNatural, MaterialPhysics>> = {
  // Skin shadows lean slightly cooler rose-umber (never green/cyan); lights turn paler golden.
  skin: { cap: 0.150, depth: 0.05, pale: 0.16, coolA: 0.001, coolB: -0.005, warmA: -0.001, warmB: 0.005, turn: 0.03, bounce: 0.055 },
  hair: { cap: 0.140, depth: 0.16, pale: 0.32, coolA: 0.000, coolB: -0.004, warmA: 0.003, warmB: 0.011, turn: 0.05, bounce: 0.035 },
  wood: { cap: 0.125, depth: 0.26, pale: 0.30, coolA: -0.002, coolB: -0.015, warmA: 0.003, warmB: 0.015, turn: 0.09, bounce: 0.075 },
  leaves: { cap: 0.120, depth: 0.10, pale: 0.24, coolA: -0.002, coolB: -0.008, warmA: 0.002, warmB: 0.020, turn: 0.14, bounce: 0.085 },
  grass: { cap: 0.120, depth: 0.10, pale: 0.26, coolA: -0.002, coolB: -0.008, warmA: 0.003, warmB: 0.021, turn: 0.14, bounce: 0.080 },
  sky: { cap: 0.135, depth: 0.22, pale: 0.42, coolA: -0.002, coolB: -0.014, warmA: 0.000, warmB: 0.002, turn: 0.04, bounce: 0.045 },
  brick: { cap: 0.130, depth: 0.26, pale: 0.34, coolA: 0.001, coolB: -0.015, warmA: 0.004, warmB: 0.014, turn: 0.08, bounce: 0.080 },
  denim: { cap: 0.125, depth: 0.32, pale: 0.54, coolA: -0.002, coolB: -0.016, warmA: 0.002, warmB: 0.010, turn: 0.06, bounce: 0.060 },
  wool: { cap: 0.150, depth: 0.12, pale: 0.32, coolA: -0.002, coolB: -0.014, warmA: 0.003, warmB: 0.013, turn: 0.08, bounce: 0.070 },
  paper: { cap: 0.055, depth: 0.12, pale: 0.38, coolA: -0.001, coolB: -0.011, warmA: 0.001, warmB: 0.010, turn: 0.05, bounce: 0.035 },
  // A painted wall is even: any drift of its color reads as stains.
  wall: { cap: 0.125, depth: 0.16, pale: 0.20, coolA: 0.000, coolB: -0.006, warmA: 0.001, warmB: 0.006, turn: 0.03, bounce: 0.075 },
  water: { cap: 0.080, depth: 0.04, pale: 0.55, coolA: -0.001, coolB: -0.003, warmA: 0.001, warmB: 0.008, turn: 0.06, bounce: 0.040 },
  stone: { cap: 0.080, depth: 0.20, pale: 0.30, coolA: -0.001, coolB: -0.012, warmA: 0.002, warmB: 0.011, turn: 0.06, bounce: 0.050 },
  metal: { cap: 0.075, depth: 0.18, pale: 0.68, coolA: -0.002, coolB: -0.015, warmA: 0.002, warmB: 0.011, turn: 0.06, bounce: 0.045 },
};

/** Fast separable sliding box mean (radius `r`), O(w * h) independent of `r`. */
function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const rad = Math.max(1, Math.round(r)), tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    for (let x = -rad; x <= rad; x += 1) sum += src[row + clamp(x, 0, w - 1)]!;
    const span = 2 * rad + 1;
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum / span;
      sum += src[row + Math.min(w - 1, x + rad + 1)]! - src[row + Math.max(0, x - rad)]!;
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = -rad; y <= rad; y += 1) sum += tmp[clamp(y, 0, h - 1) * w + x]!;
    const span = 2 * rad + 1;
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / span;
      sum += tmp[Math.min(h - 1, y + rad + 1) * w + x]! - tmp[Math.max(0, y - rad) * w + x]!;
    }
  }
  return out;
}

/** Fast guided filter linear coefficients (A, B) for mask `p` guided by grayscale `I`. */
function guidedCoeffs(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): { readonly A: Float32Array; readonly B: Float32Array } {
  const meanI = boxMean(I, w, h, r), meanP = boxMean(p, w, h, r);
  const II = new Float32Array(w * h), Ip = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) { II[i] = I[i]! * I[i]!; Ip[i] = I[i]! * p[i]!; }
  const meanII = boxMean(II, w, h, r), meanIp = boxMean(Ip, w, h, r);
  const a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const v = Math.max(0, meanII[i]! - meanI[i]! * meanI[i]!), cov = meanIp[i]! - meanI[i]! * meanP[i]!;
    const ai = cov / (v + eps);
    a[i] = ai; b[i] = meanP[i]! - ai * meanI[i]!;
  }
  return { A: boxMean(a, w, h, r), B: boxMean(b, w, h, r) };
}

/** Bilinear sample from grid `g` (gw x gh) at normalized `(u, v)` in `0..gw`, `0..gh`. */
function sampleGrid(g: Float32Array, gw: number, gh: number, u: number, v: number): number {
  const x = clamp(u - 0.5, 0, gw - 1), y = clamp(v - 0.5, 0, gh - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
  const fx = x - x0, fy = y - y0, r0 = y0 * gw, r1 = y1 * gw;
  return (g[r0 + x0]! * (1 - fx) + g[r0 + x1]! * fx) * (1 - fy) + (g[r1 + x0]! * (1 - fx) + g[r1 + x1]! * fx) * fy;
}

/** Where each of `size` pixels lies between the `cells` of a grid: `sampleGrid` for whole rows. */
function gridSteps(size: number, cells: number): { readonly at: Int32Array; readonly next: Int32Array; readonly share: Float32Array } {
  const at = new Int32Array(size), next = new Int32Array(size), share = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    const v = clamp((i + 0.5) * cells / size - 0.5, 0, cells - 1);
    at[i] = Math.floor(v); next[i] = Math.min(cells - 1, at[i]! + 1); share[i] = v - at[i]!;
  }
  return { at, next, share };
}

/**
 * Refines `cover` along its boundary so edges stay sharp where the photo is sharp and turn soft where the photo is soft.
 * The solid interior is kept intact so dark eyes or fabric patterns inside a thing never turn translucent.
 */
export function adaptCoverSoftness(photo: HandPhoto, cover: HandCover, scale: number): HandCover {
  const { rect, data } = cover;
  const pad = Math.min(24, Math.max(6, Math.ceil(10 * Math.max(1, scale))));
  const x0 = Math.max(0, rect.x - pad), y0 = Math.max(0, rect.y - pad);
  const x1 = Math.min(photo.width, rect.x + rect.w + pad), y1 = Math.min(photo.height, rect.y + rect.h + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w < 8 || h < 8) return cover;

  // Work on a bounded grid (<= 512px) for O(1) cost even at 24 MP, then apply (A, B) to full-res photo luminance.
  const gridMax = 512, k = Math.max(1, Math.max(w, h) / gridMax);
  const gw = Math.max(8, Math.round(w / k)), gh = Math.max(8, Math.round(h / k));
  const I = new Float32Array(gw * gh), P = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(h - 1, Math.floor((gy + 0.5) * h / gh)), fy = y0 + py, cy = fy - rect.y;
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(w - 1, Math.floor((gx + 0.5) * w / gw)), fx = x0 + px, cx = fx - rect.x;
      const p = (fy * photo.width + fx) * 4;
      I[gy * gw + gx] = Math.cbrt(lumaOf(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!));
      P[gy * gw + gx] = cx >= 0 && cy >= 0 && cx < rect.w && cy < rect.h ? data[cy * rect.w + cx]! : 0;
    }
  }
  const rSharp = Math.max(1, Math.round(2 * Math.max(1, scale) / k));
  const rSoft = Math.max(rSharp + 2, Math.round(9 * Math.max(1, scale) / k));
  const sharp = guidedCoeffs(I, P, gw, gh, rSharp, 0.0007);
  const soft = guidedCoeffs(I, P, gw, gh, rSoft, 0.009);
  const blurP = boxMean(P, gw, gh, Math.max(2, Math.round(6 * Math.max(1, scale) / k)));

  // Local optical sharpness: high 1-step gradient vs wide local contrast means in-focus; low means out-of-focus/soft.
  const grad = new Float32Array(gw * gh);
  for (let gy = 1; gy < gh - 1; gy += 1) for (let gx = 1; gx < gw - 1; gx += 1) {
    const i = gy * gw + gx;
    grad[i] = Math.hypot(I[i + 1]! - I[i - 1]!, I[i + gw]! - I[i - gw]!) * 0.5;
  }
  const meanG = boxMean(grad, gw, gh, Math.max(2, rSharp + 1));
  const meanIWide = boxMean(I, gw, gh, rSoft);
  const diffWide = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i += 1) diffWide[i] = Math.abs(I[i]! - meanIWide[i]!);
  const contrastWide = boxMean(diffWide, gw, gh, rSoft);

  const mixA = new Float32Array(gw * gh), mixB = new Float32Array(gw * gh), band = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i += 1) {
    const bp = blurP[i]!;
    // Band is 1 right along the outline and falls to 0 deep inside or far outside.
    band[i] = clamp(Math.min(bp, 1 - bp) * 3.4);
    const focus = smooth(0.18, 0.72, meanG[i]! / (contrastWide[i]! + 0.015));
    mixA[i] = soft.A[i]! + (sharp.A[i]! - soft.A[i]!) * focus;
    mixB[i] = soft.B[i]! + (sharp.B[i]! - soft.B[i]!) * focus;
  }

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const fy = y0 + y, cy = fy - rect.y, v = (y + 0.5) * gh / h;
    for (let x = 0; x < w; x += 1) {
      const fx = x0 + x, cx = fx - rect.x;
      const orig = cx >= 0 && cy >= 0 && cx < rect.w && cy < rect.h ? data[cy * rect.w + cx]! : 0;
      const u = (x + 0.5) * gw / w, b = sampleGrid(band, gw, gh, u, v);
      if (b < 0.005) { out[y * w + x] = orig; continue; }
      const p = (fy * photo.width + fx) * 4;
      const L = Math.cbrt(lumaOf(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!));
      const guided = clamp(sampleGrid(mixA, gw, gh, u, v) * L + sampleGrid(mixB, gw, gh, u, v));
      out[y * w + x] = orig + (guided - orig) * b;
    }
  }
  return { rect: { x: x0, y: y0, w, h }, data: out };
}

/** Deterministic value noise in -1..1 for organic living variation, scale-invariant in normalized photo coordinates. */
function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374_761_393) ^ Math.imul(iy, 668_265_263) ^ Math.imul(seed, 1_442_695_041);
  n = Math.imul(n ^ (n >>> 13), 1_274_126_177);
  return ((n ^ (n >>> 16)) >>> 0) / 2_147_483_647.5 - 1;
}

function smoothNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

/**
 * Low-resolution organic variation fields computed over `cover.rect`, bilinearly sampled at full resolution.
 * Gives skin soft forehead/cheek/ear/lip circulation, leaves leaf-to-leaf edge-coherent hue drift,
 * brick dusty pale mortar, wood grain warmth, and subtle living micro-variation everywhere.
 */
interface MaterialField {
  readonly gw: number;
  readonly gh: number;
  /** Additive Oklab da, db, and multiplicative chroma scale per grid cell. */
  readonly da: Float32Array;
  readonly db: Float32Array;
  readonly cMul: Float32Array;
  /** Optional lip-zone weight (modulated per full-res pixel by local darkness so lips hug their true edge). */
  readonly lipZone?: Float32Array;
  /** Optional eye-white (sclera) guard weight (attenuates chroma on bright eye whites). */
  readonly eyeZone?: Float32Array;
  readonly cheekL?: number;
  /** Local low-pass lightness for micro-contrast (sunlit leaf face vs shaded underside, wood grain, mortar). */
  readonly localL: Float32Array;
}

/** Finds soft anatomical zones on a grayscale face/head mask: forehead, cheeks, ears, lips, eye whites. */
function fillSkinField(L: Float32Array, M: Float32Array, gw: number, gh: number, da: Float32Array, db: Float32Array, cMul: Float32Array, baseL: number): { lipZone: Float32Array; eyeZone: Float32Array; cheekL: number } {
  const lipZone = new Float32Array(gw * gh), eyeZone = new Float32Array(gw * gh);
  // 1. Find bounding box of covered skin, and horizontal width per row to isolate the head oval from neck/chest.
  let top = gh, bottom = -1, left = gw, right = -1;
  const rowLeft = new Int32Array(gh).fill(gw), rowRight = new Int32Array(gh).fill(-1), rowWidth = new Float32Array(gh), rowCx = new Float32Array(gh);
  for (let y = 0; y < gh; y += 1) {
    let wSum = 0, xSum = 0;
    for (let x = 0; x < gw; x += 1) if (M[y * gw + x]! > 0.5) {
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
      if (x < rowLeft[y]!) rowLeft[y] = x;
      if (x > rowRight[y]!) rowRight[y] = x;
      wSum += 1; xSum += x;
    }
    rowWidth[y] = wSum;
    rowCx[y] = wSum > 0 ? xSum / wSum : (left + right) / 2;
  }
  const spanW = right - left + 1, spanH = bottom - top + 1;
  if (spanW < 8 || spanH < 8) return { lipZone, eyeZone, cheekL: baseL };

  // Find widest row in upper half (head temples/cheeks) and trim neck below the chin narrowing if the blob is tall.
  let headW = 0, widestY = top + Math.floor(spanH * 0.3);
  for (let y = top; y <= Math.min(bottom, top + Math.floor(spanH * 0.65)); y += 1) {
    if (rowWidth[y]! > headW) { headW = rowWidth[y]!; widestY = y; }
  }
  let headBottom = bottom;
  if (spanH > headW * 1.42) {
    // Look for chin/neck narrowing between 0.95*headW and 1.45*headW from top.
    let minW = Infinity, neckY = Math.min(bottom, top + Math.round(headW * 1.25));
    const yStart = Math.max(widestY + 2, top + Math.round(headW * 0.85)), yEnd = Math.min(bottom, top + Math.round(headW * 1.55));
    for (let y = yStart; y <= yEnd; y += 1) if (rowWidth[y]! > 0 && rowWidth[y]! < minW) { minW = rowWidth[y]!; neckY = y; }
    headBottom = neckY;
  }
  const fh = Math.max(8, headBottom - top + 1), fw = Math.max(8, headW);

  // Smooth horizontal face centerline cx(y) so tilted portraits stay aligned.
  let cxSum = 0, cxN = 0;
  for (let y = top; y <= headBottom; y += 1) if (rowWidth[y]! > fw * 0.35) { cxSum += rowCx[y]!; cxN += 1; }
  const faceCx = cxN ? cxSum / cxN : (left + right) / 2;

  // 2. Locate eye-line in upper-middle head (0.24..0.54 of fh): strongest dark bimodal dip flanking faceCx.
  const cheekSamples: number[] = [];
  for (let y = top + Math.floor(fh * 0.45); y <= top + Math.floor(fh * 0.72); y += 1) {
    for (let x = Math.max(0, Math.floor(faceCx - fw * 0.34)); x <= Math.min(gw - 1, Math.ceil(faceCx + fw * 0.34)); x += 1) {
      if (M[y * gw + x]! > 0.6) cheekSamples.push(L[y * gw + x]!);
    }
  }
  cheekSamples.sort((a, b) => a - b);
  const cheekL = cheekSamples[Math.floor(cheekSamples.length * 0.6)] ?? baseL;

  let bestEyeY = top + fh * 0.39, bestEyeScore = -Infinity;
  for (let y = top + Math.floor(fh * 0.24); y <= top + Math.floor(fh * 0.54); y += 1) {
    let lDark = 0, rDark = 0, lN = 0, rN = 0, cBright = 0, cN = 0;
    for (let dx = Math.round(fw * 0.12); dx <= Math.round(fw * 0.34); dx += 1) {
      const xl = Math.round(faceCx - dx), xr = Math.round(faceCx + dx);
      if (xl >= 0 && xl < gw && M[y * gw + xl]! > 0.3) { lDark += cheekL - L[y * gw + xl]!; lN += 1; }
      if (xr >= 0 && xr < gw && M[y * gw + xr]! > 0.3) { rDark += cheekL - L[y * gw + xr]!; rN += 1; }
    }
    for (let dx = -Math.round(fw * 0.06); dx <= Math.round(fw * 0.06); dx += 1) {
      const xc = Math.round(faceCx + dx);
      if (xc >= 0 && xc < gw && M[y * gw + xc]! > 0.3) { cBright += L[y * gw + xc]!; cN += 1; }
    }
    if (!lN || !rN) continue;
    const score = Math.min(lDark / lN, rDark / rN) * 0.7 + (lDark / lN + rDark / rN) * 0.3 + (cN ? (cBright / cN - cheekL) * 0.25 : 0);
    if (score > bestEyeScore) { bestEyeScore = score; bestEyeY = y; }
  }
  const faceConf = smooth(0.012, 0.075, bestEyeScore) * smooth(0.45, 0.9, Math.min(fh / fw, fw / fh * 1.45));

  // 3. Locate lip band in lower face (eyeY + 0.30..0.48 * fh) around faceCx.
  let bestLipY = bestEyeY + fh * 0.37, bestLipScore = -Infinity;
  for (let y = Math.round(bestEyeY + fh * 0.28); y <= Math.min(headBottom - 2, Math.round(bestEyeY + fh * 0.48)); y += 1) {
    let dSum = 0, dN = 0;
    for (let dx = -Math.round(fw * 0.13); dx <= Math.round(fw * 0.13); dx += 1) {
      const x = Math.round(faceCx + dx);
      if (x >= 0 && x < gw && M[y * gw + x]! > 0.5) { dSum += cheekL - L[y * gw + x]!; dN += 1; }
    }
    if (dN && dSum / dN > bestLipScore) { bestLipScore = dSum / dN; bestLipY = y; }
  }

  // Scale shifts gently for darker skin (warm rich mahogany blush, never chalky pink).
  const toneScale = 0.65 + 0.35 * smooth(0.28, 0.72, baseL);
  const strength = 0.35 + 0.65 * faceConf;

  for (let y = 0; y < gh; y += 1) {
    const cy = rowWidth[y]! > fw * 0.4 ? faceCx * 0.65 + rowCx[y]! * 0.35 : faceCx;
    for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      const nx = (x - cy) / fw, ny = (y - bestEyeY) / fh;
      // Subtle living-skin organic warmth across all skin (including neck & hands).
      const mottleA = smoothNoise(x / (fw * 0.18), y / (fh * 0.18), 11) * 0.0028;
      const mottleB = smoothNoise(x / (fw * 0.22), y / (fh * 0.22), 29) * 0.0032;

      // Forehead (softly yellower/golden above eyes).
      const sq = (v: number) => v * v;
      const forehead = Math.exp(-sq((ny + 0.24) / 0.16) - sq(nx / 0.38)) * smooth(0.02, -0.10, ny);
      // Cheeks (wide, soft rosy circulation below eyes) + gentle warmth on nose bridge/tip.
      const lCheek = Math.exp(-sq((nx + 0.23) / 0.18) - sq((ny - 0.19) / 0.15));
      const rCheek = Math.exp(-sq((nx - 0.23) / 0.18) - sq((ny - 0.19) / 0.15));
      const nose = Math.exp(-sq(nx / 0.09) - sq((ny - 0.17) / 0.11)) * 0.55;
      const cheeks = Math.min(1, lCheek + rCheek + nose);
      // Ears (outer sides around eye-to-nose height).
      const ears = smooth(0.36, 0.50, Math.abs(nx)) * Math.exp(-sq((ny - 0.06) / 0.14));
      // Lower jaw / chin shadow (very slight cool balance so lower face isn't overly rosy).
      const jaw = smooth(0.36, 0.55, ny) * Math.exp(-sq(nx / 0.42)) * smooth(0.8, 0.45, ny);

      // Soft lip Gaussian (further gated per-pixel by local darkness in render loop).
      const lip = Math.exp(-sq((x - cy) / (fw * 0.125)) - sq((y - bestLipY) / (fh * 0.048))) * strength;
      lipZone[i] = lip;

      // Eye sclera guard: tight ovals on the eye-line so 3/4-turned nose bridges stay warm.
      const lEye = Math.exp(-sq((nx + 0.21) / 0.045) - sq(ny / 0.028));
      const rEye = Math.exp(-sq((nx - 0.21) / 0.045) - sq(ny / 0.028));
      eyeZone[i] = Math.min(1, lEye + rEye) * faceConf;

      da[i] = mottleA + strength * toneScale * (-0.0038 * forehead + 0.0140 * cheeks + 0.0105 * ears - 0.002 * jaw);
      db[i] = mottleB + strength * toneScale * (0.0110 * forehead - 0.0020 * cheeks - 0.0012 * ears - 0.0035 * jaw);
      cMul[i] = 1 + strength * (0.04 * cheeks + 0.02 * forehead);
    }
  }
  return { lipZone, eyeZone, cheekL };
}

/** Edge-stopping cross-bilateral smoothing: turns random leaf/brick seeds into coherent per-leaf/per-brick hues. */
function edgeCoherentField(L: Float32Array, seedA: Float32Array, gw: number, gh: number, passes: number, sigmaL: number): Float32Array {
  let cur = seedA.slice(), nxt = new Float32Array(gw * gh);
  const inv = 1 / (2 * sigmaL * sigmaL);
  for (let pass = 0; pass < passes; pass += 1) {
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x, li = L[i]!;
      let sum = cur[i]!, wSum = 1;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= gw) continue;
          const j = ny * gw + nx, d = L[j]! - li, w = Math.exp(-(d * d) * inv);
          sum += cur[j]! * w; wSum += w;
        }
      }
      nxt[i] = sum / wSum;
    }
    const tmp = cur; cur = nxt; nxt = tmp;
  }
  return cur;
}

function buildMaterialField(photo: HandPhoto, cover: HandCover, natural: HandNatural | null, baseL: number, baseA: number, baseB: number): MaterialField {
  const { rect, data } = cover;
  const gridMax = 160, k = Math.max(1, Math.max(rect.w, rect.h) / gridMax);
  const gw = Math.max(12, Math.round(rect.w / k)), gh = Math.max(12, Math.round(rect.h / k));
  const L = new Float32Array(gw * gh), M = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(rect.h - 1, Math.floor((gy + 0.5) * rect.h / gh));
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(rect.w - 1, Math.floor((gx + 0.5) * rect.w / gw));
      const p = ((rect.y + py) * photo.width + rect.x + px) * 4;
      L[gy * gw + gx] = Math.cbrt(lumaOf(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!));
      M[gy * gw + gx] = data[py * rect.w + px]!;
    }
  }
  const localL = boxMean(L, gw, gh, Math.max(2, Math.round(Math.min(gw, gh) * 0.045)));
  const da = new Float32Array(gw * gh), db = new Float32Array(gw * gh), cMul = new Float32Array(gw * gh).fill(1);
  const baseC = Math.hypot(baseA, baseB);

  if (natural === 'skin') {
    const face = fillSkinField(L, M, gw, gh, da, db, cMul, baseL);
    return { gw, gh, da, db, cMul, localL, ...face };
  }

  if (natural === 'leaves' || natural === 'grass') {
    // Coherent leaf-to-leaf / blade-cluster hue and chroma variation guided by grayscale leaf edges.
    const rawHue = new Float32Array(gw * gh), rawSat = new Float32Array(gw * gh);
    const fine = natural === 'leaves' ? Math.max(3.5, Math.min(gw, gh) / 26) : Math.max(2.5, Math.min(gw, gh) / 34);
    const coarse = fine * 2.8;
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      // Scale-invariant coordinates tied to photo dimensions so 1K and 6K photos get matching leaf variation.
      const u = (rect.x + (x + 0.5) * rect.w / gw) / Math.max(1, photo.width) * 160;
      const v = (rect.y + (y + 0.5) * rect.h / gh) / Math.max(1, photo.height) * 160;
      rawHue[i] = smoothNoise(u / (fine * 0.55), v / (fine * 0.55), 37) * 0.65 + smoothNoise(u / (coarse * 0.55), v / (coarse * 0.55), 73) * 0.35;
      rawSat[i] = smoothNoise(u / (fine * 0.65), v / (fine * 0.65), 101) * 0.6 + smoothNoise(u / (coarse * 0.65), v / (coarse * 0.65), 137) * 0.4;
    }
    const hueShift = edgeCoherentField(L, rawHue, gw, gh, 4, 0.055);
    const satShift = edgeCoherentField(L, rawSat, gw, gh, 3, 0.06);
    const spread = natural === 'leaves' ? 0.24 : 0.19; // ~11–14 deg leaf-to-leaf hue spread
    for (let i = 0; i < gw * gh; i += 1) {
      const sun = clamp((L[i]! - localL[i]!) * 4.5, -1, 1);
      const angle = hueShift[i]! * spread + sun * 0.10;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const na = baseA * cos - baseB * sin, nb = baseA * sin + baseB * cos;
      da[i] = (na - baseA) + (natural === 'grass' ? Math.max(0, sun) * 0.004 : 0);
      db[i] = (nb - baseB) + sun * 0.011;
      cMul[i] = 1 + satShift[i]! * 0.22 - Math.max(0, sun) * 0.06;
    }
    return { gw, gh, da, db, cMul, localL };
  }

  if (natural === 'brick') {
    const raw = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
      const u = (rect.x + (x + 0.5) * rect.w / gw) / Math.max(1, photo.width) * 140;
      const v = (rect.y + (y + 0.5) * rect.h / gh) / Math.max(1, photo.height) * 140;
      raw[y * gw + x] = smoothNoise(u / 4.5, v / 2.6, 53);
    }
    const drift = edgeCoherentField(L, raw, gw, gh, 3, 0.05);
    for (let i = 0; i < gw * gh; i += 1) {
      // Narrow pale mortar lines between bricks lose brick saturation and stay dusty warm gray.
      const mortar = smooth(0.085, 0.19, L[i]! - localL[i]!);
      const angle = drift[i]! * 0.14;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      da[i] = (baseA * cos - baseB * sin - baseA) * (1 - mortar);
      db[i] = (baseA * sin + baseB * cos - baseB) * (1 - mortar);
      cMul[i] = (1 + drift[i]! * 0.16) * (1 - 0.68 * mortar);
    }
    return { gw, gh, da, db, cMul, localL };
  }

  if (natural === 'sky') {
    for (let y = 0; y < gh; y += 1) {
      // Top of sky is deeper/cooler blue; near horizon/bottom turns paler and slightly warmer.
      const elev = 1 - y / Math.max(1, gh - 1);
      for (let x = 0; x < gw; x += 1) {
        const i = y * gw + x;
        const cloud = smooth(0.82, 0.96, L[i]!);
        da[i] = -0.001 * elev;
        db[i] = -0.012 * elev + 0.003 * (1 - elev);
        cMul[i] = (0.82 + 0.28 * elev) * (1 - 0.55 * cloud);
      }
    }
    return { gw, gh, da, db, cMul, localL };
  }

  if (natural === 'wood') {
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x, grain = clamp((L[i]! - localL[i]!) * 5, -1, 1);
      const u = (rect.x + (x + 0.5) * rect.w / gw) / Math.max(1, photo.width) * 90;
      const v = (rect.y + (y + 0.5) * rect.h / gh) / Math.max(1, photo.height) * 90;
      const board = smoothNoise(u / 6, v / 6, 89);
      da[i] = board * 0.0015 - grain * 0.002;
      db[i] = board * 0.0025 + grain * 0.008;
      cMul[i] = 1 - grain * 0.10 + board * 0.03;
    }
    return { gw, gh, da, db, cMul, localL };
  }

  // Hair, denim, wool, paper, metal, or custom color: gentle organic variation + material micro-texture.
  const amp = natural === 'wall' ? 0 : natural === 'paper' || natural === 'metal' ? 0.002 : 0.0045;
  for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
    const i = y * gw + x, detail = clamp((L[i]! - localL[i]!) * 4, -1, 1);
    const u = (rect.x + (x + 0.5) * rect.w / gw) / Math.max(1, photo.width) * 110;
    const v = (rect.y + (y + 0.5) * rect.h / gh) / Math.max(1, photo.height) * 110;
    const n1 = smoothNoise(u / 7, v / 7, 43), n2 = smoothNoise(u / 7, v / 7, 97);
    da[i] = n1 * amp * (0.4 + baseC * 3);
    db[i] = n2 * amp * (0.4 + baseC * 3) + detail * (natural === 'hair' || natural === 'wool' ? 0.005 : 0.002);
    cMul[i] = 1 + n1 * (natural === 'wall' ? 0 : 0.06) - (natural === 'denim' ? Math.max(0, detail) * 0.18 : 0);
  }
  return { gw, gh, da, db, cMul, localL };
}

/** Measures the 10th, 50th and 90th percentiles of Oklab lightness under `cover`. */
function toneRange(photo: HandPhoto, { rect, data }: HandCover): { readonly lo: number; readonly mid: number; readonly hi: number } {
  const seen: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 16_000)));
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    if (data[y * rect.w + x]! < 0.5) continue;
    const p = ((rect.y + y) * photo.width + rect.x + x) * 4;
    if (!photo.data[p + 3]) continue;
    seen.push(Math.cbrt(lumaOf(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!)));
  }
  if (!seen.length) return { lo: 0.25, mid: 0.55, hi: 0.85 };
  seen.sort((a, b) => a - b);
  return { lo: seen[Math.floor(seen.length * 0.1)]!, mid: seen[seen.length >> 1]!, hi: seen[Math.floor(seen.length * 0.9)]! };
}

/** Computes a subtle bounce-light field extending softly beyond `cover` onto nearby surfaces. */
function buildBounceField(photo: HandPhoto, cover: HandCover, scale: number, radiusPx: number): { readonly rect: HandRect; readonly gw: number; readonly gh: number; readonly spill: Float32Array } | null {
  const { rect, data } = cover;
  const pad = Math.min(64, Math.max(6, Math.round(radiusPx)));
  const x0 = Math.max(0, rect.x - pad), y0 = Math.max(0, rect.y - pad);
  const x1 = Math.min(photo.width, rect.x + rect.w + pad), y1 = Math.min(photo.height, rect.y + rect.h + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w < 8 || h < 8) return null;
  const gridMax = 220, k = Math.max(1, Math.max(w, h) / gridMax);
  const gw = Math.max(8, Math.round(w / k)), gh = Math.max(8, Math.round(h / k));
  const emit = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(h - 1, Math.floor((gy + 0.5) * h / gh)), cy = y0 + py - rect.y;
    if (cy < 0 || cy >= rect.h) continue;
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(w - 1, Math.floor((gx + 0.5) * w / gw)), cx = x0 + px - rect.x;
      if (cx < 0 || cx >= rect.w) continue;
      const m = data[cy * rect.w + cx]!;
      if (m < 0.05) continue;
      const p = ((y0 + py) * photo.width + x0 + px) * 4;
      const L = Math.cbrt(lumaOf(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!));
      // Lit parts of the colored thing throw more bounce light than dark parts.
      emit[gy * gw + gx] = m * smooth(0.10, 0.72, L);
    }
  }
  // `fadeOver` spreads over ~soft/2 on each side, so multiply radiusPx by 2.4 to reach `radiusPx` outside the rim.
  const rGrid = Math.max(4, radiusPx / k * 2.4);
  const spill = fadeOver(emit, gw, gh, rGrid);
  return { rect: { x: x0, y: y0, w, h }, gw, gh, spill };
}

export interface NaturalTintOptions {
  /** Base target color as linear sRGB (0..1). */
  readonly color: Rgb;
  /** Material behavior, or null for general natural color (shadow-cool/deep, light-warm/pale, light preserved). */
  readonly natural: HandNatural | null;
  /** Strength 0..1. */
  readonly amount: number;
  /** Photo pixels per working pixel (for scale-invariant edge softness and bounce distance). */
  readonly scale: number;
  /** Refine cover edge softly where the photo is soft (true for areas/things, false for thin brush strokes). */
  readonly softEdges?: boolean;
  /** Throw subtle bounce light onto neighboring surfaces (true for areas/things). */
  readonly bounceLight?: boolean;
  /** Fade chroma cleanly in bright specular glints relative to the thing's own body tone (used by Color an Old Photo). */
  readonly specularRollOff?: boolean;
}

/**
 * Renders one naturally colored layer patch over `photo` inside `cover` (plus subtle bounce light around it).
 * The photo's linear luminance is never changed; shadows turn cooler and deeper, lights turn warmer and paler,
 * and each material adds its own living detail.
 */
export function renderNaturalTintPatch(photo: HandPhoto, rawCover: HandCover, options: NaturalTintOptions): HandPatch | null {
  const { color, natural, amount, scale, softEdges = true, bounceLight = true, specularRollOff = false } = options;
  if (!(amount > 0.002)) return null;
  const cover = softEdges ? adaptCoverSoftness(photo, rawCover, scale) : rawCover;
  const phys = natural ? PHYSICS[natural] : DEFAULT_PHYSICS;
  const [targetL, rawA, rawB] = rgbToOklab(color[0], color[1], color[2]);
  const rawC = Math.hypot(rawA, rawB);
  const cappedC = rawC > 1e-6 ? phys.cap * Math.tanh(rawC / phys.cap) : 0;
  const { lo, mid, hi } = toneRange(photo, cover);
  // The same color in less light is as much weaker. In more light it is stronger, which holds for skin and hair (dark skin
  // in good light came out gray); a floor or a wall that is lighter than its color was painted lighter.
  const cScale = rawC > 1e-6 ? cappedC / rawC * clamp(mid / Math.max(0.05, targetL), 0.6, natural === 'skin' ? 1.4 : natural === 'hair' ? 1.2 : 1) : 0;
  const baseA = rawA * cScale, baseB = rawB * cScale;

  const halfSpan = Math.max(0.16, (hi - lo) * 0.55);
  const field = buildMaterialField(photo, cover, natural, mid, baseA, baseB);

  // Subtle bounce light radius proportional to thing size (2.5% of diameter, capped cleanly).
  let coveredPixels = 0;
  for (let i = 0; i < cover.data.length; i += 4) if (cover.data[i]! > 0.5) coveredPixels += 4;
  const approxDia = Math.sqrt(Math.max(16, coveredPixels));
  const bounceStrength = bounceLight && cappedC > 0.015 ? phys.bounce * clamp(cappedC / 0.075, 0.35, 1.25) * amount : 0;
  const bounce = bounceStrength > 0.004 ? buildBounceField(photo, cover, scale, clamp(approxDia * 0.055, 7 * Math.max(1, scale), 44 * Math.max(1, scale))) : null;

  const outRect = bounce ? bounce.rect : cover.rect;
  const out = new Uint8ClampedArray(outRect.w * outRect.h * 4);
  const { rect: cRect, data: cData } = cover;
  const { gw, gh, da: fDa, db: fDb, cMul: fC, lipZone, eyeZone, cheekL = mid } = field;
  let any = false;

  // What depends on the pixel's light alone, for 1024 steps of lightness.
  const STEPS = 1023, toneC = new Float32Array(STEPS + 1), turnCos = new Float32Array(STEPS + 1), turnSin = new Float32Array(STEPS + 1), addA = new Float32Array(STEPS + 1), addB = new Float32Array(STEPS + 1), blush = new Float32Array(STEPS + 1);
  // On a muted color the full shift would be stronger than the color: oatmeal cloth and walnut turned blue and mauve.
  const shift = clamp(cappedC / 0.09);
  const hiStart = Math.max(0.78, mid + 0.08), hiEnd = Math.max(hiStart + 0.12, 0.96);
  const useBodyRollOff = specularRollOff && natural !== 'sky';
  const hiStrength = natural === 'skin' ? 0.28 : 0.42 + 0.28 * phys.pale;
  for (let i = 0; i <= STEPS; i += 1) {
    const L = i / STEPS, t = clamp((L - mid) / halfSpan, -1, 1), sh = Math.max(0, -t), lt = Math.max(0, t), angle = (lt - sh) * phys.turn;
    // Shadows turn deeper (before fading in deep black); true specular highlights turn paler.
    const lightCurve = useBodyRollOff
      ? Math.max(0.12, 1 - phys.pale * lt * lt) * (1 - hiStrength * smooth(hiStart, hiEnd, L))
      : (1 - phys.pale * lt * lt - 0.28 * smooth(0.80, 0.97, L));
    toneC[i] = (1 + phys.depth * sh * smooth(0.06, 0.28, L)) * Math.min(1, L / Math.max(0.05, mid)) ** 0.7 * lightCurve;
    // A cheek's or a lip's own red needs light to show: at full strength it stood as a dark red spot under the chin.
    blush[i] = smooth(0.35, 0.85, L / Math.max(0.05, mid));
    // Hue rotation: cooler in shadows, warmer in lights.
    turnCos[i] = Math.cos(angle); turnSin[i] = Math.sin(angle);
    addA[i] = (sh * phys.coolA + lt * phys.warmA) * shift; addB[i] = (sh * phys.coolB * smooth(0.12, 0.4, L) + lt * phys.warmB) * shift;
  }
  const cols = gridSteps(cRect.w, gw), rows = gridSteps(cRect.h, gh), rgb = new Float64Array(3), pixels = photo.data;

  for (let y = 0; y < outRect.h; y += 1) {
    const py = outRect.y + y, cy = py - cRect.y, inY = cy >= 0 && cy < cRect.h;
    const row0 = inY ? rows.at[cy]! * gw : 0, row1 = inY ? rows.next[cy]! * gw : 0, fy = inY ? rows.share[cy]! : 0;
    const vBounce = bounce ? (y + 0.5) * bounce.gh / outRect.h : 0;
    for (let x = 0; x < outRect.w; x += 1) {
      const px = outRect.x + x, cx = px - cRect.x;
      const m = inY && cx >= 0 && cx < cRect.w ? cData[cy * cRect.w + cx]! : 0;
      if (m <= 0.004 && !bounce) continue;
      const p = (py * photo.width + px) * 4, srcA = pixels[p + 3]!;
      if (!srcA) continue;
      const red = pixels[p]!, green = pixels[p + 1]!, blue = pixels[p + 2]!, isGray = red === green && green === blue;
      const Y = isGray ? LINEAR[red]! : lumaOf(LINEAR[red]!, LINEAR[green]!, LINEAR[blue]!), L = isGray ? GRAY_ROOT[red]! : Math.cbrt(Y);
      let alpha = 0;

      if (m > 0.004) {
        const c0 = cols.at[cx]!, c1 = cols.next[cx]!, fx = cols.share[cx]!;
        const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy, i00 = row0 + c0, i01 = row0 + c1, i10 = row1 + c0, i11 = row1 + c1;
        const tone = Math.min(STEPS, Math.round(L * STEPS)), cos = turnCos[tone]!, sin = turnSin[tone]!;
        const cFactor = (fC[i00]! * w00 + fC[i01]! * w01 + fC[i10]! * w10 + fC[i11]! * w11) * toneC[tone]!;
        let a = (baseA * cos - baseB * sin) * cFactor + (fDa[i00]! * w00 + fDa[i01]! * w01 + fDa[i10]! * w10 + fDa[i11]! * w11) * blush[tone]! + addA[tone]!;
        let b = (baseA * sin + baseB * cos) * cFactor + (fDb[i00]! * w00 + fDb[i01]! * w01 + fDb[i10]! * w10 + fDb[i11]! * w11) * blush[tone]! + addB[tone]!;

        if (lipZone) {
          const lipW = lipZone[i00]! * w00 + lipZone[i01]! * w01 + lipZone[i10]! * w10 + lipZone[i11]! * w11;
          if (lipW > 0.01) {
            // Only the darker tissue is lip: teeth in a smile stay white, and no flat lipstick lies over the skin.
            const lip = lipW * smooth(0.01, 0.13, cheekL - L) * blush[tone]!;
            a += 0.050 * lip;
            b -= 0.003 * lip;
          }
        }
        if (eyeZone && L > cheekL + 0.10) {
          const eyeW = eyeZone[i00]! * w00 + eyeZone[i01]! * w01 + eyeZone[i10]! * w10 + eyeZone[i11]! * w11;
          if (eyeW > 0.08) {
            const keep = 1 - 0.28 * eyeW * smooth(0.10, 0.22, L - cheekL);
            a *= keep; b *= keep;
          }
        }
        alpha = Math.round(clamp(m * amount * (srcA / 255)) * 255);
        if (alpha > 0) setColorAtLight(rgb, Y, L, a, b);
      } else if (bounce) {
        const sp = sampleGrid(bounce.spill, bounce.gw, bounce.gh, (x + 0.5) * bounce.gw / outRect.w, vBounce);
        // Diffuse reflectance of neighbor: midtones and pale walls catch bounce light; pure black/white stay clean.
        if (sp > 0.015) alpha = Math.round(clamp(sp * bounceStrength * 4 * L * (1 - L) * (srcA / 255), 0, 0.10) * 255);
        if (alpha > 0) setColorAtLight(rgb, Y, L, baseA * 0.85, baseB * 0.85);
      }
      if (!(alpha > 0)) continue;
      const i = (y * outRect.w + x) * 4;
      out[i] = quickByte(rgb[0]!); out[i + 1] = quickByte(rgb[1]!); out[i + 2] = quickByte(rgb[2]!); out[i + 3] = alpha;
      any = true;
    }
  }
  return any ? { rect: outRect, data: out } : null;
}

/**
 * Quiet fitting tone for what is left over (ground, walls, uncolored areas): harmonizes with the colored things'
 * warmth, keeps low natural chroma, turns shadows gently cooler and lights gently warmer, and preserves light exactly.
 */
export function quietRestTone(colored: readonly { readonly color: Rgb; readonly weight: number }[], mood: 'fit' | 'warm' | 'cool' = 'fit'): readonly [number, number] {
  if (mood === 'warm') return [0.004, 0.017];
  if (mood === 'cool') return [-0.003, -0.013];
  let sumA = 0, sumB = 0, total = 0;
  for (const { color, weight } of colored) {
    const [, a, b] = rgbToOklab(color[0], color[1], color[2]);
    sumA += a * weight; sumB += b * weight; total += weight;
  }
  if (!(total > 0)) return [0.002, 0.009];
  // Gentle harmony: follow the scene's overall warmth/coolness at quiet, low ambient saturation.
  const avgA = sumA / total, avgB = sumB / total;
  // Little red: a gray wall beside skin and a red shirt otherwise turns mauve.
  const rawA = avgA * 0.03 - 0.001, rawB = Math.max(0.003, avgB * 0.18 + 0.006);
  const c = Math.hypot(rawA, rawB), maxC = 0.020;
  const k = c > maxC ? maxC / c : 1;
  return [rawA * k, rawB * k];
}

/** Renders the quiet tone layer for all pixels not covered by colored things (`covered` in 0..1). */
export function renderRestOfPhotoPatch(
  photo: HandPhoto,
  covered: Float32Array,
  tone: readonly [number, number],
  amount: number,
): HandPatch | null {
  if (!(amount > 0.002)) return null;
  const { width, height, data } = photo;
  const out = new Uint8ClampedArray(width * height * 4);
  const [ta, tb] = tone, rgb = new Float64Array(3);
  const setTone = (Y: number, L: number): void => {
    const t = clamp((L - 0.5) / 0.38, -1, 1), sh = Math.max(0, -t), lt = Math.max(0, t);
    setColorAtLight(rgb, Y, L, ta * (1 - 0.55 * lt) - 0.001 * sh + 0.001 * lt, tb * (1 - 0.55 * lt) - 0.003 * sh + 0.003 * lt);
  };
  const grays = new Uint8Array(256 * 3);
  for (let v = 0; v < 256; v += 1) { setTone(LINEAR[v]!, GRAY_ROOT[v]!); for (let c = 0; c < 3; c += 1) grays[v * 3 + c] = quickByte(rgb[c]!); }
  let any = false;
  for (let i = 0; i < width * height; i += 1) {
    const rest = 1 - covered[i]!, p = i * 4, srcA = data[p + 3]!;
    if (!(rest > 0.004) || !srcA) continue;
    const alpha = Math.round(clamp(rest * amount * (srcA / 255)) * 255);
    if (!(alpha > 0)) continue;
    const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    if (r === g && g === b) {
      out[p] = grays[r * 3]!; out[p + 1] = grays[r * 3 + 1]!; out[p + 2] = grays[r * 3 + 2]!;
    } else {
      const Y = lumaOf(LINEAR[r]!, LINEAR[g]!, LINEAR[b]!);
      setTone(Y, Math.cbrt(Y));
      out[p] = quickByte(rgb[0]!); out[p + 1] = quickByte(rgb[1]!); out[p + 2] = quickByte(rgb[2]!);
    }
    out[p + 3] = alpha;
    any = true;
  }
  return any ? { rect: { x: 0, y: 0, w: width, h: height }, data: out } : null;
}
