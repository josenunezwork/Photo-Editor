// Multi-scale edges, border-contrast lookups, and closed-contour / thin-part recovery for one-click object selection.
// Shares the 320 px grid, flood/fill, and SOR solver with `thingUnderClick.ts` and box smoothing with `subjectEdge.ts`.

import { srgbToLinear } from '@/lib/color/color';

import { outlinePaleOnPaper, type PaleOutline } from './paleOnPaper';
import { findSubjectAcrossSurfaces, squareMost, type SubjectAcrossSurfaces } from './subjectAcrossSurfaces';
import { findSubjectByHue, type SubjectByHue } from './subjectByHue';
import { findSubjectByOutline, type SubjectByOutline } from './subjectByOutline';
import { evenOut } from './subjectEdge';
import {
  filled,
  joinedTo,
  preparedClickGridOf,
  relaxGrid,
  type ClickGridPhoto,
  type PreparedClickGrid,
} from './thingUnderClick';

export interface ClickCandidate {
  readonly width: number;
  readonly height: number;
  readonly onEdge: number;
  /** 255 inside the thing, 0 outside. */
  readonly seed: Uint8Array;
  /** A second, wider plausible reading (e.g. cup + saucer) for a second click on the same place. */
  readonly larger: Uint8Array | null;
  /** Reopened enclosed holes (1 inside hole, 0 elsewhere), or null. */
  readonly holes: Uint8Array | null;
  /** Seed already comes from a tight least-cut / hue / outline solver; skip `lookCloser` so its boundary is preserved. */
  readonly keepSeed?: boolean;
  /** Use faint-edge fitting when refining to full size (pale-on-pale / low-contrast boundaries). */
  readonly faintEdge?: boolean;
}

const RIM = 3;
/** The least share of a side that a thing touches rather than grazes. */
const TOUCHES = 0.03;
/** The least share of an outline on edges of the photo for a thing that no other look confirms: less is a patch of sand or wall. */
const SOUND = 0.85;

const SRGB_LIN = /* @__PURE__ */ Float32Array.from({ length: 256 }, (_, v) => srgbToLinear(v / 255));

interface CachedPhotoMaps {
  readonly key: string;
  readonly w: number;
  readonly h: number;
  readonly labL: Float32Array;
  readonly labA: Float32Array;
  readonly labB: Float32Array;
  /** Multi-scale oriented edge strength (CIELAB step combining fine, medium, and coarse scales). */
  readonly edge: Float32Array;
  /** Coarse-scale oriented edge strength (for low-contrast / textured backgrounds like frosted glass on marble). */
  readonly coarseEdge: Float32Array;
  /** Binary NMS sharp boundary map derived from `edge`. */
  readonly sharp: Uint8Array;
  /** Adaptive strong-edge threshold for this photo. */
  readonly strongEdge: number;
  /** Mean Lab chroma along the photo's rim (used to skip `findSubjectByHue` on neutral backdrops). */
  readonly rimChroma: number;
  /** Lazily computed whole-photo border-contrast candidates. */
  pale?: PaleOutline | null;
  hue?: SubjectByHue | null;
  outl?: SubjectByOutline | null;
  across?: SubjectAcrossSurfaces | null;
}

/** Keeps the latest photo's multi-scale maps keyed by the exact shared grid key. */
let cachedMaps: CachedPhotoMaps | null = null;

function labDist(L: Float32Array, A: Float32Array, B: Float32Array, i: number, j: number): number {
  const dl = L[i]! - L[j]!, da = A[i]! - A[j]!, db = B[i]! - B[j]!;
  return Math.sqrt(dl * dl + da * da + db * db);
}

function quantile(values: number[], share: number): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * share))]!;
}

/**
 * Multi-scale oriented edge map derived directly from `thingUnderClick`'s already-downsampled 320 px RGB grid:
 * - Fine scale (1-cell step) catches thin handles, spoon stems, lamp arms, and cords.
 * - Medium scale (2-cell across, 3x3 smoothed via `evenOut`) suppresses grain/knit texture while keeping crisp object edges.
 * - Coarse scale (3-cell across, 5x5 smoothed via `evenOut`) suppresses heavy weave/ribs and catches soft boundaries.
 */
function buildPhotoMaps(grid: PreparedClickGrid): CachedPhotoMaps {
  const { key, w, h, rgb } = grid;
  const n = w * h;
  const labL = new Float32Array(n), labA = new Float32Array(n), labB = new Float32Array(n);
  const root = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  let rimChromaSum = 0, rimChromaCnt = 0;
  for (let i = 0; i < n; i += 1) {
    const lr = SRGB_LIN[Math.max(0, Math.min(255, Math.round(rgb[i * 3]!)))]!;
    const lg = SRGB_LIN[Math.max(0, Math.min(255, Math.round(rgb[i * 3 + 1]!)))]!;
    const lb = SRGB_LIN[Math.max(0, Math.min(255, Math.round(rgb[i * 3 + 2]!)))]!;
    const x = root((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047);
    const y = root(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
    const z = root((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883);
    const a = 500 * (x - y), b = 200 * (y - z);
    labL[i] = 116 * y - 16; labA[i] = a; labB[i] = b;
    const gx = i % w, gy = (i - gx) / w;
    if (gx < 6 || gy < 6 || gx >= w - 6 || gy >= h - 6) {
      rimChromaSum += Math.hypot(a, b);
      rimChromaCnt += 1;
    }
  }
  const medL = evenOut(labL, w, h, 1), medA = evenOut(labA, w, h, 1), medB = evenOut(labB, w, h, 1);
  const corL = evenOut(labL, w, h, 2), corA = evenOut(labA, w, h, 2), corB = evenOut(labB, w, h, 2);

  const edge = new Float32Array(n);
  const coarseEdge = new Float32Array(n);
  const dir = new Uint8Array(n);
  const rimSamples: number[] = [];
  const band = Math.max(4, Math.round(Math.max(w, h) * 0.05));
  const offs = [[1, 0], [1, 1], [0, 1], [-1, 1]] as const;
  for (let y = 3; y < h - 3; y += 1) {
    const row = y * w;
    for (let x = 3; x < w - 3; x += 1) {
      const i = row + x;
      let best = 0, bestCoarse = 0, bestD = 0;
      for (let d = 0; d < 4; d += 1) {
        const [dx, dy] = offs[d]!;
        const s1 = dy * w + dx, s2 = s1 * 2, s3 = s1 * 3;
        const fine = labDist(labL, labA, labB, i - s1, i + s1) * 0.5;
        const med = labDist(medL, medA, medB, i - s2, i + s2) * 0.65;
        const coarse = labDist(corL, corA, corB, i - s3, i + s3) * 0.75;
        const val = Math.max(med * 0.6 + coarse * 0.4, Math.min(fine, Math.max(med, coarse) * 1.45));
        if (val > best) { best = val; bestD = d; }
        if (coarse > bestCoarse) bestCoarse = coarse;
      }
      edge[i] = best;
      coarseEdge[i] = bestCoarse;
      dir[i] = bestD;
      if ((x < band || y < band || x >= w - band || y >= h - band) && ((x + y) & 1) === 0) rimSamples.push(best);
    }
  }
  const noise = quantile(rimSamples, 0.7);
  const strongEdge = Math.max(5.5, Math.min(15, noise * 3.0));
  const sharp = new Uint8Array(n);
  for (let y = 3; y < h - 3; y += 1) {
    const row = y * w;
    for (let x = 3; x < w - 3; x += 1) {
      const i = row + x, v = edge[i]!;
      if (v < strongEdge) continue;
      const [dx, dy] = offs[dir[i]!]!;
      const step = dy * w + dx;
      if (v >= edge[i - step]! * 0.96 && v >= edge[i + step]! * 0.96) sharp[i] = 1;
    }
  }
  return { key, w, h, labL, labA, labB, edge, coarseEdge, sharp, strongEdge, rimChroma: rimChromaSum / Math.max(1, rimChromaCnt) };
}

function getPhotoMaps(grid: PreparedClickGrid): CachedPhotoMaps {
  if (cachedMaps && cachedMaps.key === grid.key && cachedMaps.w === grid.w && cachedMaps.h === grid.h) return cachedMaps;
  cachedMaps = buildPhotoMaps(grid);
  return cachedMaps;
}

function maskContainsClick(seed: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  const cx = Math.max(0, Math.min(w - 1, Math.floor(x * w)));
  const cy = Math.max(0, Math.min(h - 1, Math.floor(y * h)));
  return seed[cy * w + cx]! >= 128;
}

function resampleMask(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / dh)) * sw;
    for (let x = 0; x < dw; x += 1) out[y * dw + x] = src[sy + Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw))]!;
  }
  return out;
}

function multiScaleOnEdge(mask: Uint8Array, maps: CachedPhotoMaps, thresholdScale = 0.9): number {
  const { w, h, edge, sharp, strongEdge } = maps;
  const thresh = strongEdge * thresholdScale;
  let outline = 0, held = 0;
  for (let y = RIM + 1; y < h - RIM - 1; y += 1) {
    const row = y * w;
    for (let x = RIM + 1; x < w - RIM - 1; x += 1) {
      const i = row + x;
      if (!mask[i] || (mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w])) continue;
      outline += 1;
      let hit = 0;
      for (let dy = -2; dy <= 2 && !hit; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const j = i + dy * w + dx;
          if (sharp[j] || edge[j]! >= thresh) { hit = 1; break; }
        }
      }
      held += hit;
    }
  }
  return outline ? held / outline : 0;
}

/** A desk or a wall runs on to three sides of the photo; a thing that the photo cuts off mostly to one or two. */
function runsOn(mask: Uint8Array, w: number, h: number): boolean {
  let top = 0, bottom = 0, left = 0, right = 0;
  for (let x = 0; x < w; x += 1) { top += Number(mask[RIM * w + x]! > 0); bottom += Number(mask[(h - 1 - RIM) * w + x]! > 0); }
  for (let y = 0; y < h; y += 1) { left += Number(mask[y * w + RIM]! > 0); right += Number(mask[y * w + w - 1 - RIM]! > 0); }
  return [top / w, bottom / w, left / h, right / h].filter(share => share >= TOUCHES).length >= 3;
}

/** The share of the whole rim that a mask touches, and the largest share of any one side. */
function rimContact(mask: Uint8Array, w: number, h: number): { total: number; maxSide: number } {
  let top = 0, bot = 0, left = 0, right = 0;
  for (let x = 0; x < w; x += 1) {
    if (mask[RIM * w + x]) top += 1;
    if (mask[(h - 1 - RIM) * w + x]) bot += 1;
  }
  for (let y = 0; y < h; y += 1) {
    if (mask[y * w + RIM]) left += 1;
    if (mask[y * w + w - 1 - RIM]) right += 1;
  }
  return {
    total: (top + bot + left + right) / Math.max(1, 2 * (w + h)),
    maxSide: Math.max(top / w, bot / w, left / h, right / h),
  };
}

/** Local 6-bin Lab ground palette sampled in a ring outside `on`. */
function buildLocalGroundModel(maps: CachedPhotoMaps, on: Uint8Array, minX: number, maxX: number, minY: number, maxY: number) {
  const { w, h, labL, labA, labB } = maps;
  const gPad = 26;
  const gx0 = Math.max(RIM, minX - gPad), gx1 = Math.min(w - 1 - RIM, maxX + gPad);
  const gy0 = Math.max(RIM, minY - gPad), gy1 = Math.min(h - 1 - RIM, maxY + gPad);
  const dilated = squareMost(on, w, h, 5, 1);
  const gSamples: number[] = [];
  for (let gy = gy0; gy <= gy1; gy += 2) {
    for (let gx = gx0; gx <= gx1; gx += 2) {
      const i = gy * w + gx;
      if (!dilated[i]) gSamples.push(i);
    }
  }
  const K = 6;
  const gMeans = new Float32Array(K * 3), gCounts = new Int32Array(K);
  if (gSamples.length >= K * 2) {
    gSamples.sort((a, b) => labL[a]! - labL[b]!);
    for (let k = 0; k < K; k += 1) {
      const from = Math.floor((k * gSamples.length) / K), to = Math.floor(((k + 1) * gSamples.length) / K);
      let sL = 0, sA = 0, sB = 0;
      for (let m = from; m < to; m += 1) {
        const p = gSamples[m]!;
        sL += labL[p]!; sA += labA[p]!; sB += labB[p]!;
      }
      const cnt = Math.max(1, to - from);
      gMeans[k * 3] = sL / cnt; gMeans[k * 3 + 1] = sA / cnt; gMeans[k * 3 + 2] = sB / cnt;
      gCounts[k] = cnt;
    }
  }
  return {
    count: gSamples.length,
    dist(L: number, A: number, B: number): { dist: number; shadeDist: number; hueDist: number } {
      let dist = Infinity, shadeDist = Infinity, hueDist = Infinity;
      for (let k = 0; k < K; k += 1) {
        if (!gCounts[k]) continue;
        const gL = gMeans[k * 3]!, gA = gMeans[k * 3 + 1]!, gB = gMeans[k * 3 + 2]!;
        const d = Math.hypot(L - gL, A - gA, B - gB);
        if (d < dist) dist = d;
        const ratio = (L + 6) / Math.max(6, gL + 6);
        if (ratio >= 0.18 && ratio <= 1.04) {
          const sc = Math.max(0.55, Math.min(1.05, ratio));
          const hd = Math.hypot(A - gA * sc, B - gB * sc);
          if (hd < hueDist) hueDist = hd;
          const sd = hd + Math.max(0, L - gL) * 1.5;
          if (sd < shadeDist) shadeDist = sd;
        }
      }
      return { dist, shadeDist, hueDist };
    },
  };
}

/**
 * Ray-bounded local closed-contour solver around `(x, y)`.
 * Casts 36 rays outward from the click to find both the tight enclosing contour and a wider enclosing contour
 * (e.g. latte heart -> white cup rim, cup -> cup + saucer, dark mug on wood desk).
 */
function solveRayClosedContour(maps: CachedPhotoMaps, x: number, y: number): { seed: Uint8Array; larger: Uint8Array | null; onEdge: number } | null {
  const { w, h, labL, labA, labB, edge, coarseEdge, sharp, strongEdge } = maps;
  const n = w * h;
  const cx = Math.max(RIM + 2, Math.min(w - RIM - 3, Math.floor(x * w)));
  const cy = Math.max(RIM + 2, Math.min(h - RIM - 3, Math.floor(y * h)));
  const click = cy * w + cx;

  const RAYS = 36;
  const maxR = Math.hypot(w, h) * 0.55;

  const castRays = (edgePlane: Float32Array, thresh: number): { first: Float32Array; outer: Float32Array; hits: number } => {
    const first = new Float32Array(RAYS);
    const outer = new Float32Array(RAYS);
    let hits = 0;
    for (let k = 0; k < RAYS; k += 1) {
      const ang = (k / RAYS) * Math.PI * 2;
      const dx = Math.cos(ang), dy = Math.sin(ang);
      let r1 = 0, r2 = 0, cool = 0;
      for (let r = 4; r < maxR; r += 1) {
        const gx = Math.round(cx + dx * r), gy = Math.round(cy + dy * r);
        if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) break;
        const i = gy * w + gx;
        const v = edgePlane[i]!;
        const isBound = (sharp[i] === 1 && v >= thresh * 0.85) || v >= thresh;
        if (isBound && r >= cool) {
          if (!r1) {
            r1 = r;
            cool = r + 5;
          } else if (!r2 && r <= Math.max(r1 * 2.8 + 18, Math.min(w, h) * 0.28)) {
            r2 = r;
            break;
          } else {
            break;
          }
        }
      }
      first[k] = r1;
      outer[k] = r2 || r1;
      if (r1 > 0) hits += 1;
    }
    return { first, outer, hits };
  };

  let rayPass = castRays(edge, strongEdge * 1.15);
  let relaxed = false;
  if (rayPass.hits < RAYS * 0.78) {
    rayPass = castRays(coarseEdge, Math.max(2.6, strongEdge * 0.48));
    relaxed = true;
    if (rayPass.hits < RAYS * 0.72) return null;
  }

  const smoothRays = (raw: Float32Array): Float32Array => {
    const out = new Float32Array(RAYS);
    for (let k = 0; k < RAYS; k += 1) {
      const win: number[] = [];
      for (let d = -2; d <= 2; d += 1) {
        const v = raw[(k + d + RAYS) % RAYS]!;
        if (v > 0) win.push(v);
      }
      out[k] = win.length ? quantile(win, 0.5) : 0;
    }
    return out;
  };
  const rInner = smoothRays(rayPass.first);
  const rOuter = smoothRays(rayPass.outer);

  const edgeSrc = relaxed ? coarseEdge : edge;
  const quiet = Math.max(3.2, strongEdge * (relaxed ? 0.55 : 0.72));
  const bond = (i: number, j: number): number => {
    const e = Math.max(edgeSrc[i]!, edgeSrc[j]!);
    const d = labDist(labL, labA, labB, i, j);
    const s = Math.max(e, d * 0.75);
    return sharp[i] || sharp[j] ? Math.exp(-((s / (quiet * 0.6)) ** 2)) * 0.1 + 0.0015 : Math.exp(-((s / quiet) ** 2)) + 0.004;
  };

  const solveHull = (radii: Float32Array, minOnEdge: number, baseMaxR = 0): Uint8Array | null => {
    let hullMax = baseMaxR;
    for (let k = 0; k < RAYS; k += 1) hullMax = Math.max(hullMax, radii[k]!);
    if (hullMax < 6) return null;
    const pad = Math.round(Math.max(18, hullMax * 1.38));
    const x0 = Math.max(1, cx - pad), x1 = Math.min(w - 2, cx + pad);
    const y0 = Math.max(1, cy - pad), y1 = Math.min(h - 2, cy + pad);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, bn = bw * bh;
    const across = new Float32Array(bn), down = new Float32Array(bn);
    for (let ly = 0; ly < bh; ly += 1) {
      for (let lx = 0; lx < bw; lx += 1) {
        const li = ly * bw + lx, gi = (y0 + ly) * w + x0 + lx;
        if (lx < bw - 1) across[li] = bond(gi, gi + 1);
        if (ly < bh - 1) down[li] = bond(gi, gi + w);
      }
    }
    const word = new Float32Array(bn), share = new Float32Array(bn);
    for (let ly = 0; ly < bh; ly += 1) {
      const gy = y0 + ly;
      for (let lx = 0; lx < bw; lx += 1) {
        const gx = x0 + lx, li = ly * bw + lx;
        if (lx === 0 || ly === 0 || lx === bw - 1 || ly === bh - 1 || gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) {
          word[li] = -5; share[li] = 0; continue;
        }
        const dist = Math.hypot(gx - cx, gy - cy);
        const ang = Math.atan2(gy - cy, gx - cx);
        const fRay = ((ang < 0 ? ang + Math.PI * 2 : ang) / (Math.PI * 2)) * RAYS;
        const r0 = Math.floor(fRay) % RAYS, r1 = (r0 + 1) % RAYS, frac = fRay - Math.floor(fRay);
        const hullR = radii[r0]! * (1 - frac) + radii[r1]! * frac;
        if (dist <= Math.max(3, hullR * 0.55)) { word[li] = 0.09; share[li] = 0.85; }
        else if (dist >= hullR * 1.15 + 4) { word[li] = -1.4; share[li] = 0; }
        else { share[li] = dist <= hullR ? 0.65 : 0.2; }
      }
    }
    const lcx = cx - x0, lcy = cy - y0;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const li = (lcy + dy) * bw + (lcx + dx);
      if (li >= 0 && li < bn) { word[li] = 6; share[li] = 1; }
    }
    relaxGrid(across, down, word, share, bw, bh, 90, 1.75);
    const full = new Uint8Array(n);
    for (let ly = 0; ly < bh; ly += 1) {
      for (let lx = 0; lx < bw; lx += 1) if (share[ly * bw + lx]! >= 0.5) full[(y0 + ly) * w + x0 + lx] = 1;
    }
    const comp = filled(joinedTo(click, full, w, h), w, h);
    let area = 0;
    for (let i = 0; i < n; i += 1) area += comp[i]!;
    if (area < n * 0.001 || area > n * 0.45) return null;
    const rc = rimContact(comp, w, h);
    if (rc.total > 0.2 || rc.maxSide > 0.5) return null;
    const oe = multiScaleOnEdge(comp, maps, relaxed ? 0.65 : 0.85);
    return oe >= minOnEdge ? comp : null;
  };

  let maxOuter = 0;
  for (let k = 0; k < RAYS; k += 1) maxOuter = Math.max(maxOuter, rOuter[k]!);
  if (maxOuter < 6) return null;
  const minOE = relaxed ? 0.62 : 0.78;
  const inner = solveHull(rInner, minOE, maxOuter);
  let outer = solveHull(rOuter, minOE, maxOuter);
  // If `inner` is a tiny interior detail (e.g. latte art inside a cup) and `outer` also stayed inside the interior swirls,
  // probe one stronger enclosing shell further out (within 24% of the shorter side) and promote or offer it.
  if (inner) {
    let aIn0 = 0, aOut0 = 0;
    for (let i = 0; i < n; i += 1) { aIn0 += inner[i]!; if (outer) aOut0 += outer[i]!; }
    if (aIn0 < n * 0.006 && aOut0 <= aIn0 * 2.5) {
      const cap = Math.min(maxR, Math.min(w, h) * 0.24);
      const rawWide = new Float32Array(RAYS);
      const thresh = relaxed ? Math.max(2.6, strongEdge * 0.48) : strongEdge * 1.15;
      for (let k = 0; k < RAYS; k += 1) {
        const ang = (k / RAYS) * Math.PI * 2, dx = Math.cos(ang), dy = Math.sin(ang);
        let bestR = rOuter[k]!, bestV = 0;
        for (let r = Math.max(6, Math.round(rOuter[k]!) + 4); r < cap; r += 1) {
          const gx = Math.round(cx + dx * r), gy = Math.round(cy + dy * r);
          if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) break;
          const i = gy * w + gx, v = edgeSrc[i]!;
          if (((sharp[i] === 1 && v >= thresh * 0.85) || v >= thresh) && v >= bestV * 0.92) {
            bestR = r; bestV = Math.max(bestV, v);
          }
        }
        rawWide[k] = bestR;
      }
      const rWide = smoothRays(rawWide);
      const wider = solveHull(rWide, minOE);
      if (wider) outer = wider;
    }
  }
  const primary = inner ?? outer;
  if (!primary) return null;

  let chosen = primary;
  let larger: Uint8Array | null = null;
  if (inner && outer) {
    let aIn = 0, aOut = 0, both = 0;
    for (let i = 0; i < n; i += 1) {
      aIn += inner[i]!; aOut += outer[i]!;
      if (inner[i] && outer[i]) both += 1;
    }
    if (aOut > aIn * 1.15 && both >= aIn * 0.85) {
      let innerPerim = 0, wrapped = 0;
      for (let gy = 1; gy < h - 1; gy += 1) for (let gx = 1; gx < w - 1; gx += 1) {
        const i = gy * w + gx;
        if (!inner[i]) continue;
        for (const j of [i - 1, i + 1, i - w, i + w]) {
          if (!inner[j]) { innerPerim += 1; if (outer[j]) wrapped += 1; }
        }
      }
      const wrapShare = wrapped / Math.max(1, innerPerim);
      // Promote `outer` when `inner` is a tiny interior detail (latte art, highlight) wrapped by a crisp outer shell,
      // otherwise keep `inner` for click 1 and offer `outer` for click 2.
      if ((aIn < n * 0.015 && wrapShare >= 0.55 && aOut <= n * 0.35) || (wrapShare >= 0.62 && aOut <= aIn * 3.5)) {
        chosen = outer;
      } else {
        larger = outer.map(v => v * 255);
      }
    }
  }
  return { seed: chosen.map(v => v * 255), larger, onEdge: multiScaleOnEdge(chosen, maps, relaxed ? 0.65 : 0.85) };
}

/**
 * Pixel-grid narrow-ridge & thin-extension follower:
 * Recovers genuinely elongated thin handles (spoon, green-spoon), watch straps, and lamp arms without perturbing
 * already-sound large objects when no elongated extension is attached.
 */
function recoverThinExtensions(
  maps: CachedPhotoMaps,
  on: Uint8Array,
  ground: ReturnType<typeof buildLocalGroundModel>,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  area0: number,
  holes: Uint8Array | null,
): Uint8Array {
  const { w, h, labL, labA, labB, edge, sharp, strongEdge } = maps;
  const n = w * h;
  if (ground.count < 20 || area0 > n * 0.07) return on;

  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const expand = Math.min(Math.round(Math.max(w, h) * 0.5), Math.max(60, Math.round(Math.max(bw, bh) * 1.8)));
  const wx0 = Math.max(RIM + 2, minX - expand), wx1 = Math.min(w - RIM - 3, maxX + expand);
  const wy0 = Math.max(RIM + 2, minY - expand), wy1 = Math.min(h - RIM - 3, maxY + expand);

  const nonGround = new Uint8Array(n);
  for (let gy = wy0; gy <= wy1; gy += 1) {
    const row = gy * w;
    for (let gx = wx0; gx <= wx1; gx += 1) {
      const i = row + gx;
      if (on[i] || holes?.[i]) continue;
      const { dist, shadeDist } = ground.dist(labL[i]!, labA[i]!, labB[i]!);
      if (dist >= 13 && shadeDist >= 7.5) nonGround[i] = 1;
    }
  }

  const MAX_HALF = 13;
  const narrow = new Uint8Array(n);
  const axes = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const;
  for (let gy = wy0; gy <= wy1; gy += 1) {
    const row = gy * w;
    for (let gx = wx0; gx <= wx1; gx += 1) {
      const i = row + gx;
      if (!nonGround[i]) continue;
      for (const [dx, dy] of axes) {
        let pos = 0, neg = 0, posEdge = 0, negEdge = 0;
        for (let k = 1; k <= MAX_HALF; k += 1) {
          const nx = gx + dx * k, ny = gy + dy * k;
          if (nx < RIM || ny < RIM || nx >= w - RIM || ny >= h - RIM) break;
          const j = ny * w + nx;
          if (edge[j]! > posEdge) posEdge = edge[j]!;
          if (!nonGround[j] && !on[j]) { pos = k; break; }
        }
        if (!pos) continue;
        for (let k = 1; k <= MAX_HALF; k += 1) {
          const nx = gx - dx * k, ny = gy - dy * k;
          if (nx < RIM || ny < RIM || nx >= w - RIM || ny >= h - RIM) break;
          const j = ny * w + nx;
          if (edge[j]! > negEdge) negEdge = edge[j]!;
          if (!nonGround[j] && !on[j]) { neg = k; break; }
        }
        if (neg && pos + neg <= MAX_HALF + 7 && (posEdge >= strongEdge * 0.9 || negEdge >= strongEdge * 0.9)) {
          narrow[i] = 1; break;
        }
      }
    }
  }

  const nearSeed = squareMost(on, w, h, 2, 1);
  const seen = new Uint8Array(n);
  const out = on.slice();
  const maxAddTotal = Math.min(n * 0.14, Math.max(area0 * 3.2, 2200));
  const minCompCells = Math.max(25, Math.round(area0 * 0.04));
  const minSpan = Math.max(16, Math.round(Math.min(bw, bh) * 0.35));
  let addedTotal = 0;

  for (let gy = wy0; gy <= wy1; gy += 1) {
    const row = gy * w;
    for (let gx = wx0; gx <= wx1; gx += 1) {
      const start = row + gx;
      if (!narrow[start] || !nearSeed[start] || seen[start]) continue;
      const comp = [start];
      seen[start] = 1;
      let touchesRim = false, cMinX = gx, cMaxX = gx, cMinY = gy, cMaxY = gy;
      let bridgeCells = 0;
      for (let k = 0; k < comp.length && comp.length <= maxAddTotal; k += 1) {
        const i = comp[k]!, ix = i % w, iy = (i - ix) / w;
        if (ix <= RIM + 2 || iy <= RIM + 2 || ix >= w - RIM - 3 || iy >= h - RIM - 3) touchesRim = true;
        if (ix < cMinX) cMinX = ix; if (ix > cMaxX) cMaxX = ix;
        if (iy < cMinY) cMinY = iy; if (iy > cMaxY) cMaxY = iy;
        if (nearSeed[i]) bridgeCells += 1;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = ix + dx, ny = iy + dy;
          if (nx < wx0 || nx > wx1 || ny < wy0 || ny > wy1) continue;
          const j = ny * w + nx;
          if (narrow[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
        }
      }
      if (touchesRim || comp.length < minCompCells || comp.length > maxAddTotal || addedTotal + comp.length > maxAddTotal || bridgeCells < 2) continue;
      const inC = new Uint8Array(n);
      for (const i of comp) inC[i] = 1;
      let outTot = 0, outSharp = 0;
      for (const i of comp) {
        const ix = i % w, iy = (i - ix) / w;
        for (const [nb, ok] of [[i - 1, ix > 0], [i + 1, ix < w - 1], [i - w, iy > 0], [i + w, iy < h - 1]] as const) {
          if (!ok || inC[nb] || on[nb]) continue;
          outTot += 1;
          if (sharp[i] || sharp[nb] || edge[i]! >= strongEdge * 0.9 || edge[nb]! >= strongEdge * 0.9) outSharp += 1;
        }
      }
      const sharpShare = outSharp / Math.max(1, outTot);
      const span = Math.hypot(cMaxX - cMinX + 1, cMaxY - cMinY + 1);
      const thickness = comp.length / Math.max(1, span);
      // Require genuine elongation (aspect >= 2.2) so stray boundary bumps never perturb sound objects.
      if (sharpShare >= 0.7 && thickness <= 15 && span >= minSpan && span / Math.max(1, thickness) >= 2.2) {
        for (const i of comp) { out[i] = 1; addedTotal += 1; }
        const bridged = squareMost(out, w, h, 2, 1);
        for (const i of comp) if (nearSeed[i]) {
          const ix = i % w, iy = (i - ix) / w;
          for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
            const nx = ix + dx, ny = iy + dy;
            if (nx > 0 && ny > 0 && nx < w - 1 && ny < h - 1) {
              const j = ny * w + nx;
              if (bridged[j] && !out[j] && (nearSeed[j] || edge[j]! >= strongEdge * 0.8)) out[j] = 1;
            }
          }
        }
      }
    }
  }
  return addedTotal > 0 ? out : on;
}

/**
 * Local targeted refinements on a click seed:
 * 1. Protect non-ground interior regions (e.g. candle wax on pink fur) from false hole opening.
 * 2. Recover narrow elongated extensions (lamp arms, thin handles, straps).
 */
function refineSeedLocally(
  maps: CachedPhotoMaps,
  seedIn: Uint8Array,
  holesIn: Uint8Array | null,
  x: number,
  y: number,
): { seed: Uint8Array; holes: Uint8Array | null; onEdge: number } {
  const { w, h, labL, labA, labB } = maps;
  const n = w * h;
  const cx = Math.max(0, Math.min(w - 1, Math.floor(x * w)));
  const cy = Math.max(0, Math.min(h - 1, Math.floor(y * h)));
  const click = cy * w + cx;

  const on = new Uint8Array(n);
  let minX = w, maxX = -1, minY = h, maxY = -1, area0 = 0;
  for (let i = 0; i < n; i += 1) {
    if (seedIn[i]! >= 128) {
      on[i] = 1; area0 += 1;
      const gx = i % w, gy = (i - gx) / w;
      if (gx < minX) minX = gx; if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy; if (gy > maxY) maxY = gy;
    }
  }
  if (area0 < 20 || maxX < 0) return { seed: seedIn, holes: holesIn, onEdge: multiScaleOnEdge(on, maps) };

  const ground = buildLocalGroundModel(maps, on, minX, maxX, minY, maxY);

  // 1) False-hole guard: reject holes whose color/hue does not match the actual outside ground.
  let holes = holesIn;
  let holesChanged = false;
  if (holesIn && ground.count >= 20) {
    const seen = new Uint8Array(n);
    let nextHoles: Uint8Array | null = null;
    let keptAny = false;
    for (let start = 0; start < n; start += 1) {
      if (!holesIn[start] || seen[start]) continue;
      const cells = [start]; seen[start] = 1;
      let sL = 0, sA = 0, sB = 0;
      for (let k = 0; k < cells.length; k += 1) {
        const i = cells[k]!, gx = i % w;
        sL += labL[i]!; sA += labA[i]!; sB += labB[i]!;
        for (const j of [gx > 0 ? i - 1 : -1, gx < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j >= 0 && j < n && holesIn[j] && !seen[j]) { seen[j] = 1; cells.push(j); }
        }
      }
      const inv = 1 / cells.length;
      const { dist, hueDist } = ground.dist(sL * inv, sA * inv, sB * inv);
      if (dist > 18 && hueDist > 11) {
        nextHoles ??= holesIn.slice();
        holesChanged = true;
        for (const i of cells) { nextHoles[i] = 0; on[i] = 1; }
      } else keptAny = true;
    }
    if (holesChanged) holes = keptAny ? nextHoles : null;
  }

  // 2) Thin-extension follower (skips large already-sound objects).
  const grown = recoverThinExtensions(maps, on, ground, minX, maxX, minY, maxY, area0, holes);
  if (grown === on && !holesChanged) return { seed: seedIn, holes: holesIn, onEdge: multiScaleOnEdge(on, maps) };

  const finalOn = joinedTo(click, grown, w, h);
  let finalArea = 0;
  for (let i = 0; i < n; i += 1) finalArea += finalOn[i]!;
  if (finalArea < area0 * 0.85 || finalArea > n * 0.55) {
    return { seed: seedIn, holes, onEdge: multiScaleOnEdge(on, maps) };
  }
  const finalOE = multiScaleOnEdge(finalOn, maps);
  if (finalOE < 0.74 && finalArea > area0 * 1.05) {
    return { seed: seedIn, holes, onEdge: multiScaleOnEdge(on, maps) };
  }
  return { seed: finalOn.map(v => v * 255), holes, onEdge: finalOE };
}

/**
 * Enhances or rescues `thingUnderClick`'s result using zero-cost signals already in the app:
 * 1. Multi-object aware whole-photo border-contrast outlines (pale-on-paper, hue-vs-rim, sharp closed outline, wall+table surfaces):
 *    when the click sits inside a crisp smaller closed object within a larger cluster, keep the smaller object for click 1
 *    and offer the enclosing whole as `larger` for click 2.
 * 2. Ray-bounded multi-scale closed-contour click segmentation when `base` returned null or leaked into a border/table.
 * 3. Local thin-part recovery and false-hole protection.
 */
export function enhanceClickThing(
  photo: ClickGridPhoto,
  x: number,
  y: number,
  base: ClickCandidate | null,
): ClickCandidate | null {
  const grid = preparedClickGridOf(photo);
  if (!grid) return base;
  const maps = getPhotoMaps(grid);
  const { w, h } = maps;
  const n = w * h;

  const baseAtGrid = base ? resampleMask(base.seed, base.width, base.height, w, h) : null;
  const baseLeaked = baseAtGrid !== null && runsOn(baseAtGrid, w, h);

  const getPale = () => (maps.pale !== undefined ? maps.pale : (maps.pale = outlinePaleOnPaper(photo, null, photo.width, photo.height)));
  const getHue = () => (maps.hue !== undefined ? maps.hue : (maps.hue = maps.rimChroma >= 8 ? findSubjectByHue(photo) : null));
  const getOutl = () => (maps.outl !== undefined ? maps.outl : (maps.outl = findSubjectByOutline(photo)));
  const getAcross = () => (maps.across !== undefined ? maps.across : (maps.across = findSubjectAcrossSurfaces(photo)));

  let rayCache: ReturnType<typeof solveRayClosedContour> | undefined;
  const getRay = () => (rayCache !== undefined ? rayCache : (rayCache = solveRayClosedContour(maps, x, y)));

  /**
   * When a whole-photo border-contrast outline encloses a crisp smaller closed object around the click (e.g. vase beside
   * sofa, cup on saucer, single item in a cluster), return the smaller clicked object for click 1 and offer the whole as `larger`.
   */
  const pickWholeOrPart = (
    wholeSeed: Uint8Array,
    wholeW: number,
    wholeH: number,
    wholeOnEdge: number,
    faintEdge: boolean,
  ): ClickCandidate => {
    const ray = getRay();
    if (ray && ray.onEdge >= SOUND) {
      const wholeAtGrid = resampleMask(wholeSeed, wholeW, wholeH, w, h);
      let cArea = 0, wArea = 0, cInW = 0, cPerim = 0, cOutWhole = 0;
      for (let i = 0; i < n; i += 1) {
        const onW = wholeAtGrid[i]! >= 128, onC = ray.seed[i]! >= 128;
        if (onW) wArea += 1;
        if (onC) {
          cArea += 1;
          if (onW) cInW += 1;
          const gx = i % w, gy = (i - gx) / w;
          if (gx > 0 && gx < w - 1 && gy > 0 && gy < h - 1) {
            for (const nb of [i - 1, i + 1, i - w, i + w]) {
              if (ray.seed[nb]! < 128) {
                cPerim += 1;
                if (wholeAtGrid[nb]! < 128) cOutWhole += 1;
              }
            }
          }
        }
      }
      // Distinct small clicked object bordering the outside of a much larger cluster (a vase beside a sofa, a single berry):
      // require `bordersOutside` so an interior rib/stripe completely inside one product is never split off,
      // and cap at 30% of `whole` so a product of two parts, such as a lamp, stays whole.
      const bordersOutside = cOutWhole >= cPerim * 0.15;
      if (bordersOutside && cArea >= n * 0.004 && cArea <= wArea * 0.3 && cInW >= cArea * 0.85) {
        const refined = refineSeedLocally(maps, ray.seed, null, x, y);
        return {
          width: w,
          height: h,
          seed: refined.seed,
          onEdge: refined.onEdge,
          larger: wholeAtGrid,
          holes: refined.holes,
        };
      }
    }
    return {
      width: wholeW,
      height: wholeH,
      seed: wholeSeed,
      onEdge: wholeOnEdge,
      larger: null,
      holes: null,
      keepSeed: true,
      ...(faintEdge ? { faintEdge: true } : {}),
    };
  };

  // 1) Hue-distinct foreground on colored backdrop: never swallow an already-sound smaller clicked object or erase its open holes.
  let hueLarger: Uint8Array | null = null;
  const hue = getHue();
  if (hue && maskContainsClick(hue.seed, hue.width, hue.height, x, y)) {
    if (!base || baseLeaked) {
      return pickWholeOrPart(hue.seed, hue.width, hue.height, 0.97, true);
    }
    const hueAtGrid = resampleMask(hue.seed, hue.width, hue.height, w, h);
    const holesAtGrid = base.holes ? resampleMask(base.holes, base.width, base.height, w, h) : null;
    let hArea = 0, bInH = 0, bArea = 0, holeArea = 0;
    for (let i = 0; i < n; i += 1) {
      const onH = hueAtGrid[i]! >= 128, onB = baseAtGrid![i]! >= 128;
      if (onH) hArea += 1;
      if (onB) { bArea += 1; if (onH) bInH += 1; }
      if (holesAtGrid?.[i]) holeArea += 1;
    }
    if (bInH >= bArea * 0.9 && hArea >= (bArea + holeArea) * 1.2) {
      if (base.onEdge >= SOUND) {
        // Sound smaller clicked object: keep `base` and its holes for click 1, offer the enclosing hue foreground for click 2.
        hueLarger = hueAtGrid;
      } else {
        return { width: hue.width, height: hue.height, seed: hue.seed, onEdge: 0.97, larger: null, holes: null, keepSeed: true, faintEdge: true };
      }
    }
  }

  // 2) When `base` returned null or leaked into a border/table, check whole-photo border-contrast outlines (gated against multi-object clusters).
  if (!base || baseLeaked) {
    const pale = getPale();
    if (pale && maskContainsClick(pale.seed, pale.width, pale.height, x, y)) {
      return pickWholeOrPart(pale.seed, pale.width, pale.height, pale.onEdge, true);
    }
    const outl = getOutl();
    if (outl && maskContainsClick(outl.seed, outl.width, outl.height, x, y)) {
      return pickWholeOrPart(outl.seed, outl.width, outl.height, outl.onEdge, true);
    }
    const across = getAcross();
    if (across && maskContainsClick(across.seed, across.width, across.height, x, y)) {
      return pickWholeOrPart(across.seed, across.width, across.height, across.onEdge, false);
    }
    // 3) Multi-object / complex room scene: ray-bounded closed-contour look + local refinement.
    const closedCand = getRay();
    if (closedCand) {
      const refined = refineSeedLocally(maps, closedCand.seed, null, x, y);
      if (refined.onEdge >= SOUND) return {
        width: w, height: h, seed: refined.seed, onEdge: refined.onEdge,
        larger: closedCand.larger, holes: refined.holes,
      };
    }
    return base;
  }

  // 4) `base` exists and did not leak: apply local refinements (false-hole guard, elongated handles and straps).
  const holesAtGrid = base.holes ? resampleMask(base.holes, base.width, base.height, w, h) : null;
  const refined = refineSeedLocally(maps, baseAtGrid!, holesAtGrid, x, y);
  const existingLarger = base.larger ? resampleMask(base.larger, base.width, base.height, w, h) : null;
  const larger = existingLarger ?? hueLarger;
  if (refined.seed === baseAtGrid && refined.holes === holesAtGrid) {
    return larger && !base.larger ? { ...base, width: w, height: h, seed: baseAtGrid!, larger, holes: holesAtGrid } : base;
  }

  return {
    width: w,
    height: h,
    seed: refined.seed,
    onEdge: Math.max(base.onEdge, refined.onEdge),
    larger,
    holes: refined.holes,
  };
}
