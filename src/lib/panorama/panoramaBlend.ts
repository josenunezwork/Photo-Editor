/**
 * Exposure/white-balance compensation, exact 2D min-cut seam finding (with moving-object & ghost avoidance),
 * fast Catmull-Rom bicubic warping, and linear-light normalized Burt-Adelson multiband (Laplacian pyramid) blending.
 * Designed for streaming tiled execution so 6 x 12 MP panoramas stay fast and within tight memory bounds.
 */
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Global Linear-Light Exposure & White-Balance Gain Compensation — Robust trimmed-median log-ratios + global WLS per-channel gains.
//   2. Exact 2D Min-Cut Seam Finding (Dinic Max-Flow on Overlap Grid) — Iterative Dinic max-flow with adaptive moving-object and anti-ghost corridors.
//   3. Normalized Linear-Light Burt-Adelson Multiband Pyramid Blender — Zero-allocation warping and 4–6 level normalized Laplacian pyramid blending.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { solveLinearSystem } from '@/lib/linearSystem';

import {
  panoramaPointToSource,
  sourcePointToPanorama,
  type CameraModel,
  type PanoramaCanvasBounds,
  type SolvedPanoramaGeometry,
} from './panoramaGeometry';
import {
  CYLINDRICAL_PARAMS,
  paniniColumnFromX,
  paniniSyFactor,
  projectWorldRayToPanorama,
  unprojectPanoramaToWorldRay,
  type PanoramaProjectionParams,
} from './panoramaProjection';

export interface RgbGain {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** Shared radial vignetting exponent (`exp(vignette * r^2)` compensation, `r = 1` at corner); 0 when absent. */
  readonly vignette?: number;
}

export interface RgbaSourceImage {
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  /** Offset of this buffer inside the shot's full-res pixel grid (0,0 when whole image or scaled preview). */
  readonly originX: number;
  readonly originY: number;
  /** Scale from full-res coordinates to this buffer's coordinates (`1` for full-res tiles, `< 1` for previews). */
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface SeamLabelGrid {
  readonly width: number;
  readonly height: number;
  /** Untilted full-res panorama origin and extent covered by this label grid. */
  readonly minX: number;
  readonly minY: number;
  readonly spanX: number;
  readonly spanY: number;
  /** Camera index in `geom.cameras` (`0..M-1`), or `255` for uncovered pixels. */
  readonly labels: Uint8Array;
}

export interface PanoramaBlendScratch {
  camBits: Uint8Array;
  tileOwner: Uint8Array;
  unionValid: Float32Array;
  camRgb: Float32Array;
  camValid: Float32Array;
  rawMask: Float32Array;
  accRgb: Float32Array[];
  accW: Float32Array[];
}

/** Allocates a reusable scratch container so streaming full-res tile renders avoid repeated TypedArray churn. */
export function createPanoramaBlendScratch(): PanoramaBlendScratch {
  return {
    camBits: new Uint8Array(0),
    tileOwner: new Uint8Array(0),
    unionValid: new Float32Array(0),
    camRgb: new Float32Array(0),
    camValid: new Float32Array(0),
    rawMask: new Float32Array(0),
    accRgb: [],
    accW: [],
  };
}

export interface RenderRegionSpec {
  /** Output image width and height in pixels. */
  readonly outWidth: number;
  readonly outHeight: number;
  /** Output sub-rectangle to render (for full-res tiling; equal to `(0, 0, outWidth, outHeight)` for previews). */
  readonly tileX: number;
  readonly tileY: number;
  readonly tileW: number;
  readonly tileH: number;
  /** Centered full-res panorama coordinate of output pixel `(0, 0)`. */
  readonly panOriginX: number;
  readonly panOriginY: number;
  /** Full-res panorama units per output pixel (`1` at native full res, `> 1` when downscaled/preview). */
  readonly fullUnitsPerOutPx: number;
  /** User horizon tilt in degrees. */
  readonly horizonTiltDeg: number;
  /** Number of Laplacian pyramid levels (4 for fast drag preview, 5 for sharp preview and full-res). */
  readonly pyramidLevels: number;
  /** Use Catmull-Rom bicubic sampling when true, bilinear when false (fast drag). */
  readonly bicubic: boolean;
  /** When true, `dstRgba` is sized `tileW * tileH * 4` (local to the tile instead of the full panorama). */
  readonly dstIsTileLocal?: boolean;
  /** Optional reusable scratch buffers shared across tiles to keep worker peak RAM flat. */
  readonly scratch?: PanoramaBlendScratch;
}

// ── sRGB <-> Linear LUTs + Precomputed Catmull-Rom Cubic LUT ─────────────────

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  SRGB_TO_LINEAR[i] = srgbToLinear(i / 255);
}

const LINEAR_LUT_SIZE = 4096;
const LINEAR_TO_SRGB8 = new Uint8Array(LINEAR_LUT_SIZE + 1);
for (let i = 0; i <= LINEAR_LUT_SIZE; i += 1) {
  LINEAR_TO_SRGB8[i] = Math.max(0, Math.min(255, Math.round(linearToSrgb(i / LINEAR_LUT_SIZE) * 255)));
}

function linearToSrgbByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(v * LINEAR_LUT_SIZE)]!;
}

const CUBIC_STEPS = 256;
const CUBIC_LUT = new Float32Array((CUBIC_STEPS + 1) * 4);
for (let i = 0; i <= CUBIC_STEPS; i += 1) {
  const f = i / CUBIC_STEPS;
  const f2 = f * f;
  const f3 = f2 * f;
  // Exact Catmull-Rom basis weights for samples at [-1, 0, +1, +2].
  CUBIC_LUT[i * 4] = -0.5 * f + f2 - 0.5 * f3;
  CUBIC_LUT[i * 4 + 1] = 1 - 2.5 * f2 + 1.5 * f3;
  CUBIC_LUT[i * 4 + 2] = 0.5 * f + 2 * f2 - 1.5 * f3;
  CUBIC_LUT[i * 4 + 3] = -0.5 * f2 + 0.5 * f3;
}

// ── 1. Global Linear-Light Exposure & White-Balance Gain Compensation ────────

function sampleLinearBilinear(
  src: RgbaSourceImage,
  fullU: number,
  fullV: number,
  outRgb: Float32Array,
): boolean {
  const bx = fullU * src.scaleX - src.originX;
  const by = fullV * src.scaleY - src.originY;
  if (bx < 0 || by < 0 || bx > src.width - 1 || by > src.height - 1) return false;
  const x0 = Math.floor(bx);
  const y0 = Math.floor(by);
  const x1 = x0 + 1 < src.width ? x0 + 1 : src.width - 1;
  const y1 = y0 + 1 < src.height ? y0 + 1 : src.height - 1;
  const fx = bx - x0;
  const fy = by - y0;
  const d = src.data;
  const i00 = (y0 * src.width + x0) * 4;
  const i10 = (y0 * src.width + x1) * 4;
  const i01 = (y1 * src.width + x0) * 4;
  const i11 = (y1 * src.width + x1) * 4;
  if (d[i00 + 3]! < 245 || d[i10 + 3]! < 245 || d[i01 + 3]! < 245 || d[i11 + 3]! < 245) return false;
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  for (let ch = 0; ch < 3; ch += 1) {
    outRgb[ch] = SRGB_TO_LINEAR[d[i00 + ch]!]! * w00 + SRGB_TO_LINEAR[d[i10 + ch]!]! * w10 + SRGB_TO_LINEAR[d[i01 + ch]!]! * w01 + SRGB_TO_LINEAR[d[i11 + ch]!]! * w11;
  }
  return true;
}

/**
 * Solves per-camera linear-light R, G, B gain multipliers AND a shared radial vignetting exponent `v`
 * (`I_corr = I_obs * g_c * exp(v * r^2)`) across all overlapping pairs via robust Huber IRLS + WLS,
 * evening out exposure, white balance, and corner darkening with zero overall brightness drift.
 */
export function computeGlobalColorGains(
  geom: SolvedPanoramaGeometry,
  bounds: PanoramaCanvasBounds,
  previewsByCamera: readonly RgbaSourceImage[],
): readonly RgbGain[] {
  const M = geom.cameras.length;
  if (M <= 1) return Array.from({ length: M }, () => ({ r: 1, g: 1, b: 1, vignette: 0 }));

  // Sample overlapping pixels on a fast ~360 px panorama grid.
  const gridLong = 360;
  const scale = Math.min(1, gridLong / Math.max(bounds.uncroppedFullW, bounds.uncroppedFullH));
  const gw = Math.max(24, Math.round(bounds.uncroppedFullW * scale));
  const gh = Math.max(16, Math.round(bounds.uncroppedFullH * scale));
  const stepX = bounds.uncroppedFullW / gw;
  const stepY = bounds.uncroppedFullH / gh;

  // Store interleaved (lr, r2a, r2b) samples per channel for each pair (a < b), plus luminance samples for exact polynomial vignetting IRLS.
  const pairMap = new Map<number, [number[], number[], number[]]>();
  const vigSamples: { readonly ca: number; readonly cb: number; readonly lr: number; readonly r2a: number; readonly r2b: number }[] = [];
  const rgbA = new Float32Array(3);
  const validCams: number[] = [];
  const validRgb: [number, number, number][] = [];
  const validR2: number[] = [];
  const camInvHalfDiagSq = geom.cameras.map((cam) => 4 / (cam.fullWidth * cam.fullWidth + cam.fullHeight * cam.fullHeight));

  for (let gy = 0; gy < gh; gy += 1) {
    const Y = bounds.minY + (gy + 0.5) * stepY;
    for (let gx = 0; gx < gw; gx += 1) {
      const X = bounds.minX + (gx + 0.5) * stepX;
      validCams.length = 0;
      validRgb.length = 0;
      validR2.length = 0;
      for (let c = 0; c < M; c += 1) {
        const cam = geom.cameras[c]!;
        const pt = panoramaPointToSource(cam, geom.projection, geom.outputFocalFullPx, X, Y, 1, 0, geom.projectionParams);
        if (!pt) continue;
        if (!sampleLinearBilinear(previewsByCamera[c]!, pt.u, pt.v, rgbA)) continue;
        const dx = pt.u - cam.fullWidth * 0.5;
        const dy = pt.v - cam.fullHeight * 0.5;
        validCams.push(c);
        validRgb.push([rgbA[0]!, rgbA[1]!, rgbA[2]!]);
        validR2.push(Math.min(1.15, (dx * dx + dy * dy) * camInvHalfDiagSq[c]!));
      }
      if (validCams.length < 2) continue;
      for (let i = 0; i < validCams.length; i += 1) {
        for (let j = i + 1; j < validCams.length; j += 1) {
          const ca = validCams[i]!;
          const cb = validCams[j]!;
          const key = ca * M + cb;
          let bucket = pairMap.get(key);
          if (!bucket) { bucket = [[], [], []]; pairMap.set(key, bucket); }
          const va = validRgb[i]!;
          const vb = validRgb[j]!;
          const r2a = validR2[i]!;
          const r2b = validR2[j]!;
          // Exclude dark shadows & near-clipped highlights (> 0.84 linear ~= 236 sRGB) where exposure roll-off biases gains.
          let allOk = true;
          for (let ch = 0; ch < 3; ch += 1) {
            const a = va[ch]!;
            const b = vb[ch]!;
            if (a >= 0.015 && a <= 0.84 && b >= 0.015 && b <= 0.84) {
              const lr = Math.log(b / a);
              if (Math.abs(lr) < 2.2) {
                bucket[ch]!.push(lr, r2a, r2b);
              } else allOk = false;
            } else {
              allOk = false;
            }
          }
          if (allOk) {
            const lumA = 0.2126 * va[0] + 0.7152 * va[1] + 0.0722 * va[2];
            const lumB = 0.2126 * vb[0] + 0.7152 * vb[1] + 0.0722 * vb[2];
            if (lumA >= 0.02 && lumA <= 0.82 && lumB >= 0.02 && lumB <= 0.82) {
              const lr = Math.log(lumB / lumA);
              if (Math.abs(lr) < 1.8) vigSamples.push({ ca, cb, lr, r2a, r2b });
            }
          }
        }
      }
    }
  }

  // Jointly solve shared polynomial radial vignetting `I_corr = I_obs * g_c / (1 - v * r^2)` via 5-round Gauss-Newton
  // Huber IRLS: k_a - k_b + ln((1 - v*r2_b) / (1 - v*r2_a)) = ln(lum_b / lum_a).
  let vignette = 0;
  if (vigSamples.length >= 60) {
    const stride = Math.max(1, Math.floor(vigSamples.length / 4000));
    const dim = M + 1;
    const Av = new Float64Array(dim * dim);
    const bv = new Float64Array(dim);
    const sol = new Float64Array(dim);
    const huberDelta = 0.07;
    for (let iter = 0; iter < 5; iter += 1) {
      Av.fill(0);
      bv.fill(0);
      const vCur = Math.max(0, Math.min(0.45, sol[M]!));
      let used = 0;
      for (let s = 0; s < vigSamples.length; s += stride) {
        const smp = vigSamples[s]!;
        const fa = Math.max(0.45, 1 - vCur * smp.r2a);
        const fb = Math.max(0.45, 1 - vCur * smp.r2b);
        const fVig = Math.log(fb / fa);
        const res = sol[smp.ca]! - sol[smp.cb]! + fVig - smp.lr;
        const absRes = Math.abs(res);
        const w = iter === 0 ? 1 : (absRes <= huberDelta ? 1 : huberDelta / absRes);
        const a = smp.ca, b = smp.cb;
        const jv = -smp.r2b / fb + smp.r2a / fa;
        const target = smp.lr - fVig + jv * vCur;
        const wjv = w * jv;
        Av[a * dim + a]! += w; Av[b * dim + b]! += w; Av[a * dim + b]! -= w; Av[b * dim + a]! -= w;
        Av[a * dim + M]! += wjv; Av[M * dim + a]! += wjv; Av[b * dim + M]! -= wjv; Av[M * dim + b]! -= wjv;
        Av[M * dim + M]! += wjv * jv;
        bv[a]! += w * target; bv[b]! -= w * target; bv[M]! += wjv * target;
        used += 1;
      }
      if (used < 40) break;
      for (let i = 0; i < M; i += 1) Av[i * dim + i] = Av[i * dim + i]! + 0.05;
      Av[M * dim + M] = Av[M * dim + M]! + 0.30;
      const next = solveLinearSystem(Av, bv, dim);
      if (!next) break;
      for (let i = 0; i < M; i += 1) sol[i] = next[i]!;
      sol[M] = Math.max(0, Math.min(0.45, next[M]!));
    }
    const vRaw = sol[M]!;
    if (Number.isFinite(vRaw) && vRaw >= 0.025) {
      vignette = Math.min(0.45, vRaw);
    }
  }

  const channelGains: [Float64Array, Float64Array, Float64Array] = [
    new Float64Array(M).fill(1),
    new Float64Array(M).fill(1),
    new Float64Array(M).fill(1),
  ];

  // Shift stored (lr, r2a, r2b) samples in memory by exact polynomial vignetting ratio without re-projecting the grid.
  const A = new Float64Array(M * M);
  const rhs = new Float64Array(M);
  // Keep global brightness anchored around mean frame radius (r^2 ~= 0.35) so lifting dark corners does not clip highlights.
  const vigBrightNorm = vignette > 0 ? Math.max(0.55, 1 - vignette * 0.35) : 1;
  for (let ch = 0; ch < 3; ch += 1) {
    A.fill(0);
    rhs.fill(0);
    let edgesUsed = 0;
    for (const [key, buckets] of pairMap) {
      const raw = buckets[ch]!;
      const vals: number[] = [];
      for (let k = 0; k < raw.length; k += 3) {
        const vigShift = vignette > 0
          ? Math.log(Math.max(0.45, 1 - vignette * raw[k + 1]!) / Math.max(0.45, 1 - vignette * raw[k + 2]!))
          : 0;
        const lr = raw[k]! + vigShift;
        if (Math.abs(lr) < 1.8) vals.push(lr);
      }
      if (vals.length < 20) continue;
      vals.sort((x, y) => x - y);
      // Trimmed mean around the median (middle 40%) rejects moving objects and suppresses quantization noise.
      const lo = Math.floor(vals.length * 0.3);
      const hi = Math.max(lo + 1, Math.ceil(vals.length * 0.7));
      let sum = 0;
      for (let t = lo; t < hi; t += 1) sum += vals[t]!;
      const dAB = sum / (hi - lo); // target k_a - k_b = ln(I_b / I_a) + v*(r2_b - r2_a)
      const ca = Math.floor(key / M);
      const cb = key % M;
      const w = Math.min(200, vals.length);
      A[ca * M + ca] = A[ca * M + ca]! + w;
      A[cb * M + cb] = A[cb * M + cb]! + w;
      A[ca * M + cb] = A[ca * M + cb]! - w;
      A[cb * M + ca] = A[cb * M + ca]! - w;
      rhs[ca] = rhs[ca]! + w * dAB;
      rhs[cb] = rhs[cb]! - w * dAB;
      edgesUsed += 1;
    }
    if (edgesUsed === 0) continue;
    // Small regularization anchors average log-gain near 0 without distorting pairwise matching.
    const reg = 0.08;
    for (let i = 0; i < M; i += 1) A[i * M + i] = A[i * M + i]! + reg;
    const k = solveLinearSystem(A, rhs, M);
    if (!k) continue;
    let meanK = 0;
    for (let i = 0; i < M; i += 1) meanK += k[i]!;
    meanK /= M;
    for (let i = 0; i < M; i += 1) {
      const gain = Math.exp(Math.max(-0.85, Math.min(0.85, k[i]! - meanK))) * vigBrightNorm;
      channelGains[ch]![i] = Math.max(0.42, Math.min(2.35, gain));
    }
  }

  return Array.from({ length: M }, (_, i) => ({
    r: channelGains[0]![i]!,
    g: channelGains[1]![i]!,
    b: channelGains[2]![i]!,
    vignette,
  }));
}

// ── 2. Exact 2D Min-Cut Seam Finding (Dinic Max-Flow on Overlap Grid) ────────

/**
 * Exact 2D grid Dinic max-flow for separating source pixels (`srcMask`) from sink pixels (`snkMask`)
 * across a 4-connected region `activeMask` with positive integer edge costs.
 * Zero heap object allocations inside the flow loop; runs in ~10-25 ms on a 16k-node overlap.
 */
function solveGridMinCut(
  w: number,
  h: number,
  activeMask: Uint8Array,
  srcMask: Uint8Array,
  snkMask: Uint8Array,
  nodeCost: Float32Array,
): Uint8Array {
  const N = w * h;
  const S = N;
  const T = N + 1;
  const INF = 1_000_000_000;

  // Count upper bound of directed edges (each active pixel has up to 4 grid neighbors + 1 terminal edge -> <= 10 half-edges).
  let activeCount = 0;
  for (let i = 0; i < N; i += 1) if (activeMask[i]) activeCount += 1;
  const maxEdges = Math.max(16, activeCount * 10 + 16);

  const head = new Int32Array(N + 2).fill(-1);
  const to = new Int32Array(maxEdges);
  const cap = new Int32Array(maxEdges);
  const next = new Int32Array(maxEdges);
  let edgeCount = 0;

  const addEdge = (u: number, v: number, cFwd: number, cRev: number) => {
    to[edgeCount] = v; cap[edgeCount] = cFwd; next[edgeCount] = head[u]!; head[u] = edgeCount++;
    to[edgeCount] = u; cap[edgeCount] = cRev; next[edgeCount] = head[v]!; head[v] = edgeCount++;
  };

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (!activeMask[i]) continue;
      if (srcMask[i]) addEdge(S, i, INF, 0);
      if (snkMask[i]) addEdge(i, T, INF, 0);
      const ci = nodeCost[i]!;
      if (x + 1 < w && activeMask[i + 1]) {
        const wEdge = Math.max(1, Math.min(200_000, Math.round((ci + nodeCost[i + 1]!) * 200)));
        addEdge(i, i + 1, wEdge, wEdge);
      }
      if (y + 1 < h && activeMask[i + w]) {
        const wEdge = Math.max(1, Math.min(200_000, Math.round((ci + nodeCost[i + w]!) * 200)));
        addEdge(i, i + w, wEdge, wEdge);
      }
    }
  }

  const level = new Int32Array(N + 2);
  const queue = new Int32Array(N + 2);
  const curArc = new Int32Array(N + 2);

  const bfs = (): boolean => {
    level.fill(-1);
    level[S] = 0;
    let qh = 0;
    let qt = 0;
    queue[qt++] = S;
    while (qh < qt) {
      const u = queue[qh++]!;
      const lu = level[u]! + 1;
      for (let e = head[u]!; e !== -1; e = next[e]!) {
        if (cap[e]! <= 0) continue;
        const v = to[e]!;
        if (level[v] === -1) {
          level[v] = lu;
          if (v === T) return true;
          queue[qt++] = v;
        }
      }
    }
    return level[T] !== -1;
  };

  // Iterative DFS stack to avoid JS recursion stack overflow on tall overlaps.
  const stackNode = new Int32Array(N + 2);
  const stackEdge = new Int32Array(N + 2);
  const stackFlow = new Int32Array(N + 2);

  const sendFlow = (): number => {
    let pushedTotal = 0;
    while (true) {
      let sp = 0;
      stackNode[0] = S;
      stackEdge[0] = -1;
      stackFlow[0] = INF;
      let reachedT = false;

      while (sp >= 0) {
        const u = stackNode[sp]!;
        if (u === T) {
          reachedT = true;
          break;
        }
        let e = curArc[u]!;
        const targetLvl = level[u]! + 1;
        while (e !== -1) {
          const v = to[e]!;
          if (cap[e]! > 0 && level[v] === targetLvl) break;
          e = next[e]!;
        }
        curArc[u] = e;
        if (e === -1) {
          level[u] = -1;
          sp -= 1;
        } else {
          const v = to[e]!;
          const avail = Math.min(stackFlow[sp]!, cap[e]!);
          sp += 1;
          stackNode[sp] = v;
          stackEdge[sp] = e;
          stackFlow[sp] = avail;
        }
      }

      if (!reachedT) break;
      const bottleneck = stackFlow[sp]!;
      pushedTotal += bottleneck;
      for (let k = sp; k >= 1; k -= 1) {
        const e = stackEdge[k]!;
        cap[e] = cap[e]! - bottleneck;
        cap[e ^ 1] = cap[e ^ 1]! + bottleneck;
      }
    }
    return pushedTotal;
  };

  let guard = 0;
  while (bfs() && guard < 2500) {
    curArc.set(head);
    if (sendFlow() === 0) break;
    guard += 1;
  }

  // Final reachability BFS from S along residual edges gives exact min-cut partition (1 = source side, 0 = sink side).
  const onSource = new Uint8Array(N);
  let qh = 0;
  let qt = 0;
  queue[qt++] = S;
  while (qh < qt) {
    const u = queue[qh++]!;
    for (let e = head[u]!; e !== -1; e = next[e]!) {
      if (cap[e]! <= 0) continue;
      const v = to[e]!;
      if (v < N && !onSource[v]) {
        onSource[v] = 1;
        queue[qt++] = v;
      }
    }
  }
  return onSource;
}

/** 2D separable box blur of a Float32 grid within an active mask (radius `rad`). */
function boxBlurMasked(src: Float32Array, mask: Uint8Array, w: number, h: number, rad: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (!mask[row + x]) continue;
      let sum = 0;
      let n = 0;
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(w - 1, x + rad);
      for (let k = x0; k <= x1; k += 1) {
        if (mask[row + k]) { sum += src[row + k]!; n += 1; }
      }
      tmp[row + x] = n > 0 ? sum / n : src[row + x]!;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (!mask[row + x]) continue;
      let sum = 0;
      let n = 0;
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(h - 1, y + rad);
      for (let k = y0; k <= y1; k += 1) {
        const idx = k * w + x;
        if (mask[idx]) { sum += tmp[idx]!; n += 1; }
      }
      dst[row + x] = n > 0 ? sum / n : tmp[row + x]!;
    }
  }
  return dst;
}

/**
 * Computes optimal 2D seam labels on an untilted panorama grid (~200 px tall):
 * 1. Voronoi initialization from distance to each photo's valid edge.
 * 2. Pairwise exact 2D min-cut (Dinic) minimizing color + gradient difference while heavily protecting moving objects
 *    (dilated high-diff regions + anti-ghost corridor penalty between paired moving blobs).
 */
export function computePanoramaSeamMap(
  geom: SolvedPanoramaGeometry,
  bounds: PanoramaCanvasBounds,
  previewsByCamera: readonly RgbaSourceImage[],
  gains: readonly RgbGain[],
): SeamLabelGrid {
  const M = geom.cameras.length;
  // Choose seam grid height ~180..220 px (capped at 720 px wide) so every pairwise overlap is ~6k-18k nodes (< 25 ms).
  const aspect = bounds.uncroppedFullW / Math.max(1, bounds.uncroppedFullH);
  let sh = Math.min(210, bounds.uncroppedFullH);
  let sw = Math.max(16, Math.round(sh * aspect));
  if (sw > 720) {
    sw = 720;
    sh = Math.max(16, Math.round(sw / Math.max(0.1, aspect)));
  }

  const N = sw * sh;
  const stepX = bounds.uncroppedFullW / sw;
  const stepY = bounds.uncroppedFullH / sh;

  // Warp each camera's gain-compensated sRGB preview onto the seam grid + compute distance-to-valid-border.
  const validMasks: Uint8Array[] = [];
  const warpedSrgb: Float32Array[] = [];
  const distMaps: Int16Array[] = [];
  const rgbTmp = new Float32Array(3);

  for (let c = 0; c < M; c += 1) {
    const cam = geom.cameras[c]!;
    const prev = previewsByCamera[c]!;
    const gain = gains[c]!;
    const vig = gain.vignette ?? 0;
    const invHalfDiagSq = 4 / (cam.fullWidth * cam.fullWidth + cam.fullHeight * cam.fullHeight);
    const halfW = cam.fullWidth * 0.5;
    const halfH = cam.fullHeight * 0.5;
    const valid = new Uint8Array(N);
    const srgb = new Float32Array(N * 3);
    for (let y = 0; y < sh; y += 1) {
      const Y = bounds.minY + (y + 0.5) * stepY;
      const row = y * sw;
      for (let x = 0; x < sw; x += 1) {
        const X = bounds.minX + (x + 0.5) * stepX;
        const pt = panoramaPointToSource(cam, geom.projection, geom.outputFocalFullPx, X, Y, 1, 0, geom.projectionParams);
        if (!pt) continue;
        if (!sampleLinearBilinear(prev, pt.u, pt.v, rgbTmp)) continue;
        const idx = row + x;
        valid[idx] = 1;
        let vg = 1;
        if (vig > 1e-5) {
          const du = pt.u - halfW;
          const dv = pt.v - halfH;
          vg = 1 / Math.max(0.45, 1 - vig * Math.min(1.15, (du * du + dv * dv) * invHalfDiagSq));
        }
        // Perceptual sRGB [0..1] after gain and vignetting compensation.
        const o = idx * 3;
        srgb[o] = linearToSrgbByte(rgbTmp[0]! * gain.r * vg) * (1 / 255);
        srgb[o + 1] = linearToSrgbByte(rgbTmp[1]! * gain.g * vg) * (1 / 255);
        srgb[o + 2] = linearToSrgbByte(rgbTmp[2]! * gain.b * vg) * (1 / 255);
      }
    }

    // Two-pass L1 distance transform to invalid pixels (or image boundary).
    const dist = new Int16Array(N);
    const maxD = 10000;
    for (let y = 0; y < sh; y += 1) {
      const row = y * sw;
      for (let x = 0; x < sw; x += 1) {
        const i = row + x;
        if (!valid[i]) { dist[i] = 0; continue; }
        let d = (x === 0 || y === 0) ? 1 : maxD;
        if (x > 0 && dist[i - 1]! + 1 < d) d = dist[i - 1]! + 1;
        if (y > 0 && dist[i - sw]! + 1 < d) d = dist[i - sw]! + 1;
        dist[i] = d;
      }
    }
    for (let y = sh - 1; y >= 0; y -= 1) {
      const row = y * sw;
      for (let x = sw - 1; x >= 0; x -= 1) {
        const i = row + x;
        if (!valid[i]) continue;
        let d = dist[i]!;
        if (x === sw - 1 || y === sh - 1) d = Math.min(d, 1);
        if (x + 1 < sw && dist[i + 1]! + 1 < d) d = dist[i + 1]! + 1;
        if (y + 1 < sh && dist[i + sw]! + 1 < d) d = dist[i + sw]! + 1;
        dist[i] = d;
      }
    }
    validMasks.push(valid);
    warpedSrgb.push(srgb);
    distMaps.push(dist);
  }

  // Initial Voronoi assignment: at every pixel choose camera farthest from its own frame border.
  const labels = new Uint8Array(N).fill(255);
  for (let i = 0; i < N; i += 1) {
    let bestC = 255;
    let bestD = 0;
    for (let c = 0; c < M; c += 1) {
      const d = distMaps[c]![i]!;
      if (d > bestD) { bestD = d; bestC = c; }
    }
    labels[i] = bestC;
  }

  if (M <= 1) {
    return { width: sw, height: sh, minX: bounds.minX, minY: bounds.minY, spanX: bounds.uncroppedFullW, spanY: bounds.uncroppedFullH, labels };
  }

  // Refine every overlapping adjacent pair with exact 2D Dinic min-cut.
  const passes = M >= 3 ? 2 : 1;
  for (let pass = 0; pass < passes; pass += 1) {
    for (let a = 0; a < M; a += 1) {
      for (let b = a + 1; b < M; b += 1) {
        const valA = validMasks[a]!;
        const valB = validMasks[b]!;
        // Find tight bounding box of overlap pixels currently assigned to a or b.
        let bx0 = sw;
        let by0 = sh;
        let bx1 = -1;
        let by1 = -1;
        let ovCount = 0;
        for (let y = 0; y < sh; y += 1) {
          const row = y * sw;
          for (let x = 0; x < sw; x += 1) {
            const i = row + x;
            if (!valA[i] || !valB[i]) continue;
            const l = labels[i]!;
            if (l !== a && l !== b) continue;
            ovCount += 1;
            if (x < bx0) bx0 = x;
            if (x > bx1) bx1 = x;
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
          }
        }
        if (ovCount < 32 || bx1 - bx0 < 2 || by1 - by0 < 2) continue;

        const bw = bx1 - bx0 + 1;
        const bh = by1 - by0 + 1;
        const bN = bw * bh;
        const active = new Uint8Array(bN);
        const srcMask = new Uint8Array(bN);
        const snkMask = new Uint8Array(bN);
        const rawDiff = new Float32Array(bN);
        const gradDiff = new Float32Array(bN);
        const srgbA = warpedSrgb[a]!;
        const srgbB = warpedSrgb[b]!;
        let srcCount = 0;
        let snkCount = 0;

        for (let ly = 0; ly < bh; ly += 1) {
          const gy = by0 + ly;
          const gRow = gy * sw;
          const lRow = ly * bw;
          for (let lx = 0; lx < bw; lx += 1) {
            const gx = bx0 + lx;
            const gi = gRow + gx;
            if (!valA[gi] || !valB[gi]) continue;
            const l = labels[gi]!;
            if (l !== a && l !== b) continue;
            const li = lRow + lx;
            active[li] = 1;

            // Terminal attachment: pixels bordering outside-overlap regions owned by `a` or `b`.
            const touchA = (gx > 0 && labels[gi - 1] === a && !valB[gi - 1])
              || (gx + 1 < sw && labels[gi + 1] === a && !valB[gi + 1])
              || (gy > 0 && labels[gi - sw] === a && !valB[gi - sw])
              || (gy + 1 < sh && labels[gi + sw] === a && !valB[gi + sw]);
            const touchB = (gx > 0 && labels[gi - 1] === b && !valA[gi - 1])
              || (gx + 1 < sw && labels[gi + 1] === b && !valA[gi + 1])
              || (gy > 0 && labels[gi - sw] === b && !valA[gi - sw])
              || (gy + 1 < sh && labels[gi + sw] === b && !valA[gi + sw]);
            if (touchA && !touchB) { srcMask[li] = 1; srcCount += 1; }
            else if (touchB && !touchA) { snkMask[li] = 1; snkCount += 1; }

            const o = gi * 3;
            const dr = srgbA[o]! - srgbB[o]!;
            const dg = srgbA[o + 1]! - srgbB[o + 1]!;
            const db = srgbA[o + 2]! - srgbB[o + 2]!;
            rawDiff[li] = Math.sqrt(dr * dr + dg * dg + db * db);

            // Gradient mismatch penalty: cutting across a displaced edge or person outline is very costly.
            if (gx > 0 && gx + 1 < sw && gy > 0 && gy + 1 < sh && valA[gi - 1] && valA[gi + 1] && valB[gi - 1] && valB[gi + 1] && valA[gi - sw] && valA[gi + sw] && valB[gi - sw] && valB[gi + sw]) {
              const lumA_R = srgbA[(gi + 1) * 3 + 1]!;
              const lumA_L = srgbA[(gi - 1) * 3 + 1]!;
              const lumA_D = srgbA[(gi + sw) * 3 + 1]!;
              const lumA_U = srgbA[(gi - sw) * 3 + 1]!;
              const lumB_R = srgbB[(gi + 1) * 3 + 1]!;
              const lumB_L = srgbB[(gi - 1) * 3 + 1]!;
              const lumB_D = srgbB[(gi + sw) * 3 + 1]!;
              const lumB_U = srgbB[(gi - sw) * 3 + 1]!;
              gradDiff[li] = Math.hypot((lumA_R - lumA_L) - (lumB_R - lumB_L), (lumA_D - lumA_U) - (lumB_D - lumB_U));
            }
          }
        }
        if (srcCount === 0 || snkCount === 0) continue;

        // Blur difference map (radius 3) to fill interiors of moving people/dogs so seams cannot slice through solid clothes.
        const blurredDiff = boxBlurMasked(rawDiff, active, bw, bh, 3);

        // Adaptive moving-object threshold: stays sensitive to dark-clothed walkers on clean static scenes while
        // resisting false triggers on noisy or slightly parallaxed foliage.
        const diffSamples: number[] = [];
        const sampleStride = Math.max(1, Math.floor(bN / 400));
        for (let i = 0; i < bN; i += sampleStride) {
          if (active[i]) diffSamples.push(blurredDiff[i]!);
        }
        diffSamples.sort((x, y) => x - y);
        const medianDiff = diffSamples.length > 0 ? diffSamples[Math.floor(diffSamples.length * 0.5)]! : 0.02;
        const movingThreshold = Math.min(0.16, Math.max(0.085, medianDiff * 3.2 + 0.04));

        // Detect moving-object blobs (high blurred diff) and dilate by 2 cells for a clean safety margin around people.
        const moving = new Uint8Array(bN);
        for (let i = 0; i < bN; i += 1) {
          if (active[i] && blurredDiff[i]! > movingThreshold) moving[i] = 1;
        }
        const dilatedMoving = new Uint8Array(bN);
        for (let ly = 0; ly < bh; ly += 1) {
          for (let lx = 0; lx < bw; lx += 1) {
            if (!moving[ly * bw + lx]) continue;
            for (let dy = -2; dy <= 2; dy += 1) {
              const ny = ly + dy;
              if (ny < 0 || ny >= bh) continue;
              for (let dx = -2; dx <= 2; dx += 1) {
                const nx = lx + dx;
                if (nx >= 0 && nx < bw && active[ny * bw + nx]) dilatedMoving[ny * bw + nx] = 1;
              }
            }
          }
        }

        // Anti-ghost corridor: if 2+ moving blobs exist across a row (e.g. a walking person appearing at two x positions
        // inside the overlap), add a bridge penalty between the leftmost and rightmost moving pixel on that row whenever
        // clean background space exists outside them, so the seam routes cleanly around BOTH blobs (zero ghosts!).
        const ghostBridge = new Uint8Array(bN);
        const minMargin = Math.max(4, Math.round(bw * 0.08));
        let globalMovMinX = bw;
        let globalMovMaxX = -1;
        let movPixCount = 0;
        for (let ly = 0; ly < bh; ly += 1) {
          const row = ly * bw;
          for (let lx = 0; lx < bw; lx += 1) {
            if (dilatedMoving[row + lx]) {
              movPixCount += 1;
              if (lx < globalMovMinX) globalMovMinX = lx;
              if (lx > globalMovMaxX) globalMovMaxX = lx;
            }
          }
        }
        const hasCleanSide = movPixCount > 24 && (globalMovMinX >= minMargin || (bw - 1 - globalMovMaxX) >= minMargin);
        if (hasCleanSide) {
          for (let ly = 0; ly < bh; ly += 1) {
            const row = ly * bw;
            let rMin = bw;
            let rMax = -1;
            for (let lx = 0; lx < bw; lx += 1) {
              if (dilatedMoving[row + lx]) {
                if (lx < rMin) rMin = lx;
                if (lx > rMax) rMax = lx;
              }
            }
            if (rMax > rMin + 4) {
              for (let lx = rMin; lx <= rMax; lx += 1) {
                if (active[row + lx]) ghostBridge[row + lx] = 1;
              }
            }
          }
        }

        // Build final per-pixel seam cost: color diff + gradient diff + moving-object shield + gentle edge margin bias.
        const nodeCost = new Float32Array(bN);
        for (let ly = 0; ly < bh; ly += 1) {
          const gy = by0 + ly;
          const gRow = gy * sw;
          const lRow = ly * bw;
          for (let lx = 0; lx < bw; lx += 1) {
            const li = lRow + lx;
            if (!active[li]) continue;
            const gi = gRow + bx0 + lx;
            const dMinBorder = Math.min(distMaps[a]![gi]!, distMaps[b]![gi]!);
            // Tiny nudge away from the outermost 2 pixels of either photo so multiband pyramid has breathing room.
            const borderBias = dMinBorder <= 2 ? 0.12 : 0.015;
            const base = rawDiff[li]! + 1.5 * gradDiff[li]! + 0.8 * blurredDiff[li]! + borderBias;
            let pen = base * base * 4 + base;
            if (dilatedMoving[li]) pen += 18.0 + 35.0 * blurredDiff[li]!;
            else if (ghostBridge[li]) pen += 9.5;
            nodeCost[li] = Math.max(0.01, pen);
          }
        }

        const onSource = solveGridMinCut(bw, bh, active, srcMask, snkMask, nodeCost);
        for (let ly = 0; ly < bh; ly += 1) {
          const gRow = (by0 + ly) * sw;
          const lRow = ly * bw;
          for (let lx = 0; lx < bw; lx += 1) {
            const li = lRow + lx;
            if (!active[li]) continue;
            labels[gRow + bx0 + lx] = onSource[li] ? a : b;
          }
        }
      }
    }
  }

  return {
    width: sw,
    height: sh,
    minX: bounds.minX,
    minY: bounds.minY,
    spanX: bounds.uncroppedFullW,
    spanY: bounds.uncroppedFullH,
    labels,
  };
}

// ── 3. Normalized Linear-Light Burt-Adelson Multiband Pyramid Blender ────────

function downsampleNormalized(
  data: Float32Array,
  valid: Float32Array,
  w: number,
  h: number,
  channels: 1 | 3,
): { readonly data: Float32Array; readonly valid: Float32Array; readonly w: number; readonly h: number } {
  const ow = Math.max(1, (w + 1) >> 1);
  const oh = Math.max(1, (h + 1) >> 1);
  const tmpD = new Float32Array(ow * h * channels);
  const tmpV = new Float32Array(ow * h);
  const outD = new Float32Array(ow * oh * channels);
  const outV = new Float32Array(ow * oh);

  const clampIdx = (v: number, lim: number) => (v < 0 ? 0 : v >= lim ? lim - 1 : v);

  // Horizontal 5-tap [1, 4, 6, 4, 1] normalized by valid weight, decimated by 2.
  for (let y = 0; y < h; y += 1) {
    const sRow = y * w;
    const dRow = y * ow;
    for (let ox = 0; ox < ow; ox += 1) {
      const cx = ox * 2;
      const i0 = sRow + clampIdx(cx - 2, w);
      const i1 = sRow + clampIdx(cx - 1, w);
      const i2 = sRow + clampIdx(cx, w);
      const i3 = sRow + clampIdx(cx + 1, w);
      const i4 = sRow + clampIdx(cx + 2, w);
      const w0 = valid[i0]!, w1 = 4 * valid[i1]!, w2 = 6 * valid[i2]!, w3 = 4 * valid[i3]!, w4 = valid[i4]!;
      const sv = w0 + w1 + w2 + w3 + w4;
      if (sv > 1e-5) {
        const inv = 1 / sv;
        const di = dRow + ox;
        if (channels === 1) {
          tmpD[di] = (data[i0]! * w0 + data[i1]! * w1 + data[i2]! * w2 + data[i3]! * w3 + data[i4]! * w4) * inv;
        } else {
          const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3, p3 = i3 * 3, p4 = i4 * 3, dp = di * 3;
          tmpD[dp] = (data[p0]! * w0 + data[p1]! * w1 + data[p2]! * w2 + data[p3]! * w3 + data[p4]! * w4) * inv;
          tmpD[dp + 1] = (data[p0 + 1]! * w0 + data[p1 + 1]! * w1 + data[p2 + 1]! * w2 + data[p3 + 1]! * w3 + data[p4 + 1]! * w4) * inv;
          tmpD[dp + 2] = (data[p0 + 2]! * w0 + data[p1 + 2]! * w1 + data[p2 + 2]! * w2 + data[p3 + 2]! * w3 + data[p4 + 2]! * w4) * inv;
        }
        tmpV[di] = Math.min(1, sv * 0.0625);
      }
    }
  }

  // Vertical 5-tap normalized, decimated by 2.
  for (let oy = 0; oy < oh; oy += 1) {
    const cy = oy * 2;
    const dRow = oy * ow;
    const r0 = clampIdx(cy - 2, h) * ow;
    const r1 = clampIdx(cy - 1, h) * ow;
    const r2 = clampIdx(cy, h) * ow;
    const r3 = clampIdx(cy + 1, h) * ow;
    const r4 = clampIdx(cy + 2, h) * ow;
    for (let ox = 0; ox < ow; ox += 1) {
      const i0 = r0 + ox, i1 = r1 + ox, i2 = r2 + ox, i3 = r3 + ox, i4 = r4 + ox;
      const w0 = tmpV[i0]!, w1 = 4 * tmpV[i1]!, w2 = 6 * tmpV[i2]!, w3 = 4 * tmpV[i3]!, w4 = tmpV[i4]!;
      const sv = w0 + w1 + w2 + w3 + w4;
      if (sv > 1e-5) {
        const inv = 1 / sv;
        const di = dRow + ox;
        if (channels === 1) {
          outD[di] = (tmpD[i0]! * w0 + tmpD[i1]! * w1 + tmpD[i2]! * w2 + tmpD[i3]! * w3 + tmpD[i4]! * w4) * inv;
        } else {
          const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3, p3 = i3 * 3, p4 = i4 * 3, dp = di * 3;
          outD[dp] = (tmpD[p0]! * w0 + tmpD[p1]! * w1 + tmpD[p2]! * w2 + tmpD[p3]! * w3 + tmpD[p4]! * w4) * inv;
          outD[dp + 1] = (tmpD[p0 + 1]! * w0 + tmpD[p1 + 1]! * w1 + tmpD[p2 + 1]! * w2 + tmpD[p3 + 1]! * w3 + tmpD[p4 + 1]! * w4) * inv;
          outD[dp + 2] = (tmpD[p0 + 2]! * w0 + tmpD[p1 + 2]! * w1 + tmpD[p2 + 2]! * w2 + tmpD[p3 + 2]! * w3 + tmpD[p4 + 2]! * w4) * inv;
        }
        outV[di] = Math.min(1, sv * 0.0625);
      }
    }
  }
  return { data: outD, valid: outV, w: ow, h: oh };
}

/** Upsamples coarse RGB (`cw x ch`) to fine `(fw x fh)` using smooth bilinear + 5-tap reconstruction. */
function upsampleRgb(src: Float32Array, cw: number, ch: number, fw: number, fh: number): Float32Array {
  const out = new Float32Array(fw * fh * 3);
  for (let y = 0; y < fh; y += 1) {
    const sy = (y + 0.5) * 0.5 - 0.5;
    const y0 = Math.max(0, Math.min(ch - 1, Math.floor(sy)));
    const y1 = Math.min(ch - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    const r0 = y0 * cw;
    const r1 = y1 * cw;
    const dRow = y * fw;
    for (let x = 0; x < fw; x += 1) {
      const sx = (x + 0.5) * 0.5 - 0.5;
      const x0 = Math.max(0, Math.min(cw - 1, Math.floor(sx)));
      const x1 = Math.min(cw - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const i00 = (r0 + x0) * 3;
      const i10 = (r0 + x1) * 3;
      const i01 = (r1 + x0) * 3;
      const i11 = (r1 + x1) * 3;
      const di = (dRow + x) * 3;
      out[di] = src[i00]! * w00 + src[i10]! * w10 + src[i01]! * w01 + src[i11]! * w11;
      out[di + 1] = src[i00 + 1]! * w00 + src[i10 + 1]! * w10 + src[i01 + 1]! * w01 + src[i11 + 1]! * w11;
      out[di + 2] = src[i00 + 2]! * w00 + src[i10 + 2]! * w10 + src[i01 + 2]! * w01 + src[i11 + 2]! * w11;
    }
  }
  return out;
}

/** 1-pass gentle `[1, 2, 1]/4` micro-feather of level-0 binary mask (switches fine detail over ~3 pixels). */
function microFeatherMask(mask: Float32Array, unionValid: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const r = y * w;
    for (let x = 0; x < w; x += 1) {
      if (unionValid[r + x]! <= 0) continue;
      const xl = x > 0 ? x - 1 : 0;
      const xr = x + 1 < w ? x + 1 : w - 1;
      const wl = unionValid[r + xl]!;
      const wc = 2 * unionValid[r + x]!;
      const wr = unionValid[r + xr]!;
      const s = wl + wc + wr;
      tmp[r + x] = s > 0 ? (mask[r + xl]! * wl + mask[r + x]! * wc + mask[r + xr]! * wr) / s : mask[r + x]!;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const r = y * w;
    const ru = (y > 0 ? y - 1 : 0) * w;
    const rd = (y + 1 < h ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x += 1) {
      if (unionValid[r + x]! <= 0) continue;
      const wu = unionValid[ru + x]!;
      const wc = 2 * unionValid[r + x]!;
      const wd = unionValid[rd + x]!;
      const s = wu + wc + wd;
      out[r + x] = s > 0 ? (tmp[ru + x]! * wu + tmp[r + x]! * wc + tmp[rd + x]! * wd) / s : tmp[r + x]!;
    }
  }
  return out;
}

function buildCurvedColumnTable(
  pw: number,
  px0: number,
  panOriginX: number,
  unitsPerPx: number,
  outF: number,
  params: PanoramaProjectionParams,
) {
  const sin = new Float64Array(pw);
  const cos = new Float64Array(pw);
  const invSy = new Float64Array(pw);
  const valid = new Uint8Array(pw);
  for (let x = 0; x < pw; x += 1) {
    const col = paniniColumnFromX(panOriginX + (px0 + x + 0.5) * unitsPerPx, outF, params);
    if (col) {
      sin[x] = col.sinT;
      cos[x] = col.cosT;
      invSy[x] = col.invSy;
      valid[x] = 1;
    }
  }
  return { sin, cos, invSy, valid };
}

/**
 * Projects camera `cam` across tile `(px0, py0, pw, ph)`.
 * When `coverageBits` is provided (and `reuseRgb` is omitted for coverage-only mode), only sets `coverageBitMask`
 * wherever `cam` has a valid opaque source pixel (0 RGB allocations). Otherwise warps linear-light gain-compensated
 * RGB into `rgb`/`valid` using Catmull-Rom bicubic or bilinear sampling.
 */
function warpCameraIntoLinearTile(
  cam: CameraModel,
  src: RgbaSourceImage,
  gain: RgbGain,
  geom: SolvedPanoramaGeometry,
  px0: number,
  py0: number,
  pw: number,
  ph: number,
  panOriginX: number,
  panOriginY: number,
  unitsPerPx: number,
  cosT: number,
  sinT: number,
  bicubic: boolean,
  reuseRgb?: Float32Array,
  reuseValid?: Float32Array,
  coverageBits?: Uint8Array,
  coverageBitMask = 0,
): { readonly rgb: Float32Array; readonly valid: Float32Array; readonly validCount: number } {
  const n = pw * ph;
  const coverageOnly = coverageBits !== undefined;
  const rgb = coverageOnly
    ? new Float32Array(0)
    : (reuseRgb && reuseRgb.length >= n * 3 ? reuseRgb : new Float32Array(n * 3));
  const valid = coverageOnly
    ? new Float32Array(0)
    : (reuseValid && reuseValid.length >= n ? reuseValid : new Float32Array(n));
  if (!coverageOnly && reuseValid) valid.fill(0, 0, n);
  const d = src.data;
  const sw = src.width;
  const sh = src.height;
  const ox = src.originX;
  const oy = src.originY;
  const sx = src.scaleX;
  const sy = src.scaleY;
  const gr = gain.r;
  const gg = gain.g;
  const gb = gain.b;
  const vig = gain.vignette ?? 0;
  const hasVig = vig > 1e-5;
  let validCount = 0;

  const swM1 = sw - 1;
  const shM1 = sh - 1;
  const swM2 = sw - 2;
  const shM2 = sh - 2;
  const fullWM1 = cam.fullWidth - 1;
  const fullHM1 = cam.fullHeight - 1;
  const halfFullW = cam.fullWidth * 0.5;
  const halfFullH = cam.fullHeight * 0.5;
  const invOutF = 1 / geom.outputFocalFullPx;
  const fCam = cam.focalFullPx;
  const k1 = cam.k1;
  const hasK1 = Math.abs(k1) > 1e-7;
  const invHalfDiagSq = (hasK1 || hasVig) ? 4 / (cam.fullWidth * cam.fullWidth + cam.fullHeight * cam.fullHeight) : 0;
  const isCurved = geom.projection === 'cylindrical' || geom.projection === 'panini';
  const projParams = geom.projectionParams ?? CYLINDRICAL_PARAMS;
  const dv = isCurved ? projParams.dv : 0;
  const hasDv = dv > 1e-6;
  const backH = cam.planarBackH;
  const Rt = cam.Rt;
  const cylTilt = isCurved && !backH && Math.abs(sinT) >= 1e-9;
  const r0 = cylTilt ? Rt[0] * cosT - Rt[1] * sinT : Rt[0];
  const r1 = cylTilt ? Rt[0] * sinT + Rt[1] * cosT : Rt[1];
  const r2 = Rt[2];
  const r3 = cylTilt ? Rt[3] * cosT - Rt[4] * sinT : Rt[3];
  const r4 = cylTilt ? Rt[3] * sinT + Rt[4] * cosT : Rt[4];
  const r5 = Rt[5];
  const r6 = cylTilt ? Rt[6] * cosT - Rt[7] * sinT : Rt[6];
  const r7 = cylTilt ? Rt[6] * sinT + Rt[7] * cosT : Rt[7];
  const r8 = Rt[8];

  // For cylindrical and Panini projections (untilted or 3D-rolled via R_z(-tilt) folded into Rt), precompute per-column factors once.
  const colTbl = isCurved && !backH ? buildCurvedColumnTable(pw, px0, panOriginX, unitsPerPx, geom.outputFocalFullPx, projParams) : null;
  const colSin = colTbl?.sin ?? null;
  const colCos = colTbl?.cos ?? null;
  const colInvSy = colTbl?.invSy ?? null;
  const colValid = colTbl?.valid ?? null;

  const dvInv = hasDv ? 1 / (dv + 1) : 0;
  const dvDiscK = hasDv ? 1 - dv * dv : 0;

  for (let y = 0; y < ph; y += 1) {
    const Y = panOriginY + (py0 + y + 0.5) * unitsPerPx;
    const wyConst = Y * invOutF;
    const row = y * pw;
    for (let x = 0; x < pw; x += 1) {
      let uu: number;
      let vu: number;
      if (backH) {
        const X = panOriginX + (px0 + x + 0.5) * unitsPerPx;
        const rx = cosT * X + sinT * Y;
        const ry = -sinT * X + cosT * Y;
        const wH = backH[6] * rx + backH[7] * ry + backH[8];
        if (wH <= 1e-4) continue;
        uu = (backH[0] * rx + backH[1] * ry + backH[2]) / wH - halfFullW;
        vu = (backH[3] * rx + backH[4] * ry + backH[5]) / wH - halfFullH;
      } else {
        let wx: number;
        let wy: number;
        let wz: number;
        if (colSin !== null && colCos !== null && colInvSy !== null && colValid !== null) {
          if (!colValid[x]) continue;
          const tv = wyConst * colInvSy[x]!;
          if (hasDv) {
            const kv = tv * dvInv;
            const kv2 = kv * kv;
            const discV = 1 + kv2 * dvDiscK;
            if (discV < 0) continue;
            const cosP = (-dv * kv2 + Math.sqrt(discV)) / (1 + kv2);
            if (cosP <= 1e-4) continue;
            wx = cosP * colSin[x]!;
            wy = kv * (dv + cosP);
            wz = cosP * colCos[x]!;
          } else {
            wx = colSin[x]!;
            wy = tv;
            wz = colCos[x]!;
          }
        } else {
          const X = panOriginX + (px0 + x + 0.5) * unitsPerPx;
          wx = (cosT * X + sinT * Y) * invOutF;
          wy = (-sinT * X + cosT * Y) * invOutF;
          wz = 1;
        }
        const qz = r6 * wx + r7 * wy + r8 * wz;
        if (qz <= 0.05) continue;
        const invQzF = fCam / qz;
        uu = (r0 * wx + r1 * wy + r2 * wz) * invQzF;
        vu = (r3 * wx + r4 * wy + r5 * wz) * invQzF;
      }
      if (hasK1) {
        const rn2 = (uu * uu + vu * vu) * invHalfDiagSq;
        // Keep radial distortion strictly inside its monotonic region so k1 < 0 never folds far off-axis rays back in.
        if (rn2 > 1.65 || (k1 < 0 && 1 + 3 * k1 * rn2 <= 0.05)) continue;
        const s = 1 + k1 * rn2;
        uu *= s;
        vu *= s;
      }
      const u = uu + halfFullW;
      const v = vu + halfFullH;

      if (u < 0 || v < 0 || u > fullWM1 || v > fullHM1) continue;
      const bx = u * sx - ox;
      const by = v * sy - oy;
      if (bx < 0 || by < 0 || bx > swM1 || by > shM1) continue;
      const ix = Math.floor(bx);
      const iy = Math.floor(by);
      const di = row + x;

      if (coverageOnly) {
        if (d[(iy * sw + ix) * 4 + 3]! < 245) continue;
        coverageBits[di] = coverageBits[di]! | coverageBitMask;
        validCount += 1;
        continue;
      }

      const fx = bx - ix;
      const fy = by - iy;
      const o = di * 3;
      let vg = 1;
      if (hasVig) {
        const du = u - halfFullW;
        const dv = v - halfFullH;
        vg = 1 / Math.max(0.45, 1 - vig * Math.min(1.15, (du * du + dv * dv) * invHalfDiagSq));
      }
      const pGr = gr * vg;
      const pGg = gg * vg;
      const pGb = gb * vg;

      if (bicubic && ix >= 1 && iy >= 1 && ix < swM2 && iy < shM2) {
        if (d[(iy * sw + ix) * 4 + 3]! < 245) continue;
        const idxX = ((fx * CUBIC_STEPS + 0.5) | 0) << 2;
        const idxY = ((fy * CUBIC_STEPS + 0.5) | 0) << 2;
        const wx0 = CUBIC_LUT[idxX]!;
        const wx1 = CUBIC_LUT[idxX + 1]!;
        const wx2 = CUBIC_LUT[idxX + 2]!;
        const wx3 = CUBIC_LUT[idxX + 3]!;
        const wy0 = CUBIC_LUT[idxY]!;
        const wy1 = CUBIC_LUT[idxY + 1]!;
        const wy2 = CUBIC_LUT[idxY + 2]!;
        const wy3 = CUBIC_LUT[idxY + 3]!;

        const rowStride = sw << 2;
        const p0 = ((iy - 1) * sw + ix - 1) << 2;
        const p1 = p0 + rowStride;
        const p2 = p1 + rowStride;
        const p3 = p2 + rowStride;
        for (let ch = 0; ch < 3; ch += 1) {
          const v = (SRGB_TO_LINEAR[d[p0 + ch]!]! * wx0 + SRGB_TO_LINEAR[d[p0 + 4 + ch]!]! * wx1 + SRGB_TO_LINEAR[d[p0 + 8 + ch]!]! * wx2 + SRGB_TO_LINEAR[d[p0 + 12 + ch]!]! * wx3) * wy0
            + (SRGB_TO_LINEAR[d[p1 + ch]!]! * wx0 + SRGB_TO_LINEAR[d[p1 + 4 + ch]!]! * wx1 + SRGB_TO_LINEAR[d[p1 + 8 + ch]!]! * wx2 + SRGB_TO_LINEAR[d[p1 + 12 + ch]!]! * wx3) * wy1
            + (SRGB_TO_LINEAR[d[p2 + ch]!]! * wx0 + SRGB_TO_LINEAR[d[p2 + 4 + ch]!]! * wx1 + SRGB_TO_LINEAR[d[p2 + 8 + ch]!]! * wx2 + SRGB_TO_LINEAR[d[p2 + 12 + ch]!]! * wx3) * wy2
            + (SRGB_TO_LINEAR[d[p3 + ch]!]! * wx0 + SRGB_TO_LINEAR[d[p3 + 4 + ch]!]! * wx1 + SRGB_TO_LINEAR[d[p3 + 8 + ch]!]! * wx2 + SRGB_TO_LINEAR[d[p3 + 12 + ch]!]! * wx3) * wy3;
          rgb[o + ch] = v > 0 ? v * (ch === 0 ? pGr : ch === 1 ? pGg : pGb) : 0;
        }
        valid[di] = 1;
        validCount += 1;
      } else {
        const x1 = ix + 1 < sw ? ix + 1 : swM1;
        const y1 = iy + 1 < sh ? iy + 1 : shM1;
        const i00 = (iy * sw + ix) * 4;
        const i10 = (iy * sw + x1) * 4;
        const i01 = (y1 * sw + ix) * 4;
        const i11 = (y1 * sw + x1) * 4;
        if (d[i00 + 3]! < 245 && d[i10 + 3]! < 245 && d[i01 + 3]! < 245 && d[i11 + 3]! < 245) continue;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        for (let ch = 0; ch < 3; ch += 1) {
          rgb[o + ch] = (SRGB_TO_LINEAR[d[i00 + ch]!]! * w00 + SRGB_TO_LINEAR[d[i10 + ch]!]! * w10 + SRGB_TO_LINEAR[d[i01 + ch]!]! * w01 + SRGB_TO_LINEAR[d[i11 + ch]!]! * w11) * (ch === 0 ? pGr : ch === 1 ? pGg : pGb);
        }
        valid[di] = 1;
        validCount += 1;
      }
    }
  }
  return { rgb, valid, validCount };
}

/** Liang-Barsky 2D segment-vs-AABB clip returning `[t0, t1]` inside `[0, 1]` when the segment intersects the box. */
function clipSegmentToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): readonly [number, number] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!clip(-dx, x0 - minX)) return null;
  if (!clip(dx, maxX - x0)) return null;
  if (!clip(-dy, y0 - minY)) return null;
  if (!clip(dy, maxY - y0)) return null;
  return [t0, t1];
}

/**
 * Computes the exact full-res source bounding rectangle in camera `cam` needed to render an output region `(px0, py0, pw, ph)`.
 * Combines a 24x24 backward grid with Liang-Barsky clipping of all 4 camera borders against the tile rectangle so thin
 * camera-edge strips between grid lines are never clipped off.
 */
export function sourceBoundsForPanoramaTile(
  cam: CameraModel,
  geom: SolvedPanoramaGeometry,
  px0: number,
  py0: number,
  pw: number,
  ph: number,
  panOriginX: number,
  panOriginY: number,
  unitsPerPx: number,
  horizonTiltDeg: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null {
  const tiltRad = (horizonTiltDeg * Math.PI) / 180;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  let hits = 0;

  const include = (u: number, v: number) => {
    hits += 1;
    if (u < minU) minU = u;
    if (v < minV) minV = v;
    if (u > maxU) maxU = u;
    if (v > maxV) maxV = v;
  };

  // 1. Backward 24x24 grid across the tile captures interior extrema and tile corners.
  const steps = 24;
  for (let sy = 0; sy <= steps; sy += 1) {
    const Y = panOriginY + (py0 + (sy * ph) / steps) * unitsPerPx;
    for (let sx = 0; sx <= steps; sx += 1) {
      const X = panOriginX + (px0 + (sx * pw) / steps) * unitsPerPx;
      const pt = panoramaPointToSource(cam, geom.projection, geom.outputFocalFullPx, X, Y, cosT, sinT, geom.projectionParams);
      if (pt) include(pt.u, pt.v);
    }
  }

  // 2. Forward-project the camera's 4 borders and clip each segment against the tile's panorama box so camera edges
  //    falling between backward grid points are captured with sub-pixel accuracy (zero dropped edge strips).
  const panX0 = panOriginX + px0 * unitsPerPx;
  const panY0 = panOriginY + py0 * unitsPerPx;
  const panX1 = panOriginX + (px0 + pw) * unitsPerPx;
  const panY1 = panOriginY + (py0 + ph) * unitsPerPx;
  const maxStepX = geom.outputFocalFullPx * Math.PI;
  const edgeSegs = 64;
  const maxUIdx = cam.fullWidth - 1;
  const maxVIdx = cam.fullHeight - 1;
  const edges: readonly (readonly [number, number, number, number])[] = [
    [0, 0, maxUIdx, 0],
    [maxUIdx, 0, maxUIdx, maxVIdx],
    [maxUIdx, maxVIdx, 0, maxVIdx],
    [0, maxVIdx, 0, 0],
  ];
  for (const [uA, vA, uB, vB] of edges) {
    let prevPt = sourcePointToPanorama(cam, geom.projection, geom.outputFocalFullPx, uA, vA, cosT, sinT, geom.projectionParams);
    let prevU = uA;
    let prevV = vA;
    for (let s = 1; s <= edgeSegs; s += 1) {
      const t = s / edgeSegs;
      const curU = uA + (uB - uA) * t;
      const curV = vA + (vB - vA) * t;
      const curPt = sourcePointToPanorama(cam, geom.projection, geom.outputFocalFullPx, curU, curV, cosT, sinT, geom.projectionParams);
      if (prevPt && curPt && Math.abs(curPt.X - prevPt.X) < maxStepX) {
        const clipped = clipSegmentToRect(prevPt.X, prevPt.Y, curPt.X, curPt.Y, panX0, panY0, panX1, panY1);
        if (clipped) {
          include(prevU + (curU - prevU) * clipped[0], prevV + (curV - prevV) * clipped[0]);
          include(prevU + (curU - prevU) * clipped[1], prevV + (curV - prevV) * clipped[1]);
        }
      }
      prevPt = curPt;
      prevU = curU;
      prevV = curV;
    }
  }

  if (hits === 0) return null;
  const pad = Math.max(12, Math.ceil(unitsPerPx * 6));
  const x0 = Math.max(0, Math.floor(minU) - pad);
  const y0 = Math.max(0, Math.floor(minV) - pad);
  const x1 = Math.min(cam.fullWidth, Math.ceil(maxU) + pad);
  const y1 = Math.min(cam.fullHeight, Math.ceil(maxV) + pad);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Renders one tile (or the whole preview) into `dstRgba` using exact seam labels and linear-light Burt-Adelson
 * multiband blending. Warps and accumulates one camera at a time into optional reusable scratch buffers so peak RAM
 * stays flat regardless of how many cameras touch the tile, and single-camera tiles bypass the pyramid completely.
 */
export function renderPanoramaRegion(
  dstRgba: Uint8Array,
  geom: SolvedPanoramaGeometry,
  seamGrid: SeamLabelGrid,
  gains: readonly RgbGain[],
  sourcesByCamera: readonly (RgbaSourceImage | null)[],
  spec: RenderRegionSpec,
): void {
  const {
    outWidth,
    outHeight,
    tileX,
    tileY,
    tileW,
    tileH,
    panOriginX,
    panOriginY,
    fullUnitsPerOutPx,
    horizonTiltDeg,
    pyramidLevels,
    bicubic,
    dstIsTileLocal = false,
    scratch,
  } = spec;
  const tiltRad = (horizonTiltDeg * Math.PI) / 180;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);

  const activeCamIndices: number[] = [];
  for (let c = 0; c < geom.cameras.length; c += 1) {
    if (sourcesByCamera[c]) activeCamIndices.push(c);
  }
  if (activeCamIndices.length === 0) return;

  const writeSolo = (camIdx: number) => {
    const tN = tileW * tileH;
    const reuseRgb = scratch ? (scratch.camRgb.length < tN * 3 ? (scratch.camRgb = new Float32Array(tN * 3)) : scratch.camRgb) : undefined;
    const reuseValid = scratch ? (scratch.camValid.length < tN ? (scratch.camValid = new Float32Array(tN)) : scratch.camValid) : undefined;
    const warped = warpCameraIntoLinearTile(
      geom.cameras[camIdx]!,
      sourcesByCamera[camIdx]!,
      gains[camIdx]!,
      geom,
      tileX,
      tileY,
      tileW,
      tileH,
      panOriginX,
      panOriginY,
      fullUnitsPerOutPx,
      cosT,
      sinT,
      bicubic,
      reuseRgb,
      reuseValid,
    );
    for (let y = 0; y < tileH; y += 1) {
      const dstRow = (dstIsTileLocal ? y * tileW : (tileY + y) * outWidth + tileX) * 4;
      const srcRow = y * tileW;
      for (let x = 0; x < tileW; x += 1) {
        const si = srcRow + x;
        if (warped.valid[si]! <= 0) continue;
        const p = dstRow + x * 4;
        const o = si * 3;
        dstRgba[p] = linearToSrgbByte(warped.rgb[o]!);
        dstRgba[p + 1] = linearToSrgbByte(warped.rgb[o + 1]!);
        dstRgba[p + 2] = linearToSrgbByte(warped.rgb[o + 2]!);
        dstRgba[p + 3] = 255;
      }
    }
  };

  // Fast path: only one camera provided for this tile.
  if (activeCamIndices.length === 1) {
    writeSolo(activeCamIndices[0]!);
    return;
  }

  // Exact pyramid support padding: for 5 levels reach is 62 px -> pad = 64; for 6 levels -> pad = 128.
  const pad = Math.min(128, Math.max(24, (1 << pyramidLevels) * 2));
  const px0 = Math.max(0, tileX - pad);
  const py0 = Math.max(0, tileY - pad);
  const px1 = Math.min(outWidth, tileX + tileW + pad);
  const py1 = Math.min(outHeight, tileY + tileH + pad);
  const pw = px1 - px0;
  const ph = py1 - py0;
  if (pw <= 0 || ph <= 0) return;

  const pN = pw * ph;
  const invSpanX = seamGrid.width / Math.max(1e-6, seamGrid.spanX);
  const invSpanY = seamGrid.height / Math.max(1e-6, seamGrid.spanY);
  const sLabels = seamGrid.labels;
  const sw = seamGrid.width;
  const sh = seamGrid.height;
  const curvedSeamTilt = (geom.projection === 'cylindrical' || geom.projection === 'panini') && Math.abs(sinT) >= 1e-9;
  const outF = geom.outputFocalFullPx;
  const seamParams = geom.projectionParams ?? CYLINDRICAL_PARAMS;
  const mapTiltedSeamCorner = (X: number, Y: number): readonly [number, number] => {
    if (!curvedSeamTilt) return [cosT * X + sinT * Y, -sinT * X + cosT * Y];
    const ray = unprojectPanoramaToWorldRay(X, Y, geom.projection, outF, seamParams);
    if (!ray) return [X, Y];
    const wx = cosT * ray[0] + sinT * ray[1];
    const wy = -sinT * ray[0] + cosT * ray[1];
    const pt = projectWorldRayToPanorama(wx, wy, ray[2], geom.projection, outF, seamParams);
    return pt ? [pt.X, pt.Y] : [X, Y];
  };
  // Exact solo-owner bypass: scan every seamGrid cell covering the padded tile's projected bounding box (including
  // edge midpoints on tilted curved projections where `wy` can extremize inside an edge) and check perimeter source coverage.
  {
    let gxMin = sw - 1, gxMax = 0, gyMin = sh - 1, gyMax = 0;
    const xs = curvedSeamTilt ? [px0, (px0 + px1) * 0.5, px1] : [px0, px1];
    const ys = curvedSeamTilt ? [py0, (py0 + py1) * 0.5, py1] : [py0, py1];
    for (const cy of ys) {
      const Y = panOriginY + cy * fullUnitsPerOutPx;
      for (const cx of xs) {
        const X = panOriginX + cx * fullUnitsPerOutPx;
        const [rx, ry] = mapTiltedSeamCorner(X, Y);
        const gx = Math.floor((rx - seamGrid.minX) * invSpanX), gy = Math.floor((ry - seamGrid.minY) * invSpanY);
        if (gx < gxMin) gxMin = gx;
        if (gx > gxMax) gxMax = gx;
        if (gy < gyMin) gyMin = gy;
        if (gy > gyMax) gyMax = gy;
      }
    }
    gxMin = Math.max(0, gxMin - 1);
    gxMax = Math.min(sw - 1, gxMax + 1);
    gyMin = Math.max(0, gyMin - 1);
    gyMax = Math.min(sh - 1, gyMax + 1);
    let solo = -2;
    for (let gy = gyMin; gy <= gyMax && solo !== -1; gy += 1) {
      const row = gy * sw;
      for (let gx = gxMin; gx <= gxMax; gx += 1) {
        const lbl = sLabels[row + gx]!;
        if (lbl === 255 || (solo !== -2 && lbl !== solo)) { solo = -1; break; }
        solo = lbl;
      }
    }
    if (solo >= 0 && sourcesByCamera[solo]) {
      const cam = geom.cameras[solo]!;
      const src = sourcesByCamera[solo]!;
      const hasCover = (cx: number, cy: number): boolean => {
        const pt = panoramaPointToSource(
          cam, geom.projection, geom.outputFocalFullPx,
          panOriginX + cx * fullUnitsPerOutPx, panOriginY + cy * fullUnitsPerOutPx, cosT, sinT, geom.projectionParams,
        );
        if (!pt) return false;
        const bx = pt.u * src.scaleX - src.originX;
        const by = pt.v * src.scaleY - src.originY;
        return bx >= 1 && by >= 1 && bx <= src.width - 2 && by <= src.height - 2
          && src.data[(Math.floor(by) * src.width + Math.floor(bx)) * 4 + 3]! >= 245;
      };
      const stepX = Math.max(1, Math.min(16, Math.floor(pw / 8)));
      const stepY = Math.max(1, Math.min(16, Math.floor(ph / 8)));
      let ok = hasCover(px0 + pw * 0.5, py0 + ph * 0.5);
      for (let ox = 0; ok && ox <= pw; ox = ox < pw ? Math.min(pw, ox + stepX) : pw + 1) {
        ok = hasCover(px0 + ox, py0) && hasCover(px0 + ox, py1 - 1);
      }
      for (let oy = stepY; ok && oy < ph; oy += stepY) {
        ok = hasCover(px0, py0 + oy) && hasCover(px1 - 1, py0 + oy);
      }
      if (ok) { writeSolo(solo); return; }
    }
  }

  const camBits = scratch
    ? (scratch.camBits.length < pN ? (scratch.camBits = new Uint8Array(pN)) : scratch.camBits)
    : new Uint8Array(pN);
  camBits.fill(0, 0, pN);

  // Lightweight coverage pass (1 byte/pixel for up to 8 cameras) determines which cameras actually touch this tile
  // without holding multiple Float32 RGB tiles in memory simultaneously.
  const hitCams: number[] = [];
  for (const c of activeCamIndices) {
    const slot = hitCams.length;
    if (slot >= 8) break;
    const hits = warpCameraIntoLinearTile(
      geom.cameras[c]!,
      sourcesByCamera[c]!,
      gains[c]!,
      geom,
      px0,
      py0,
      pw,
      ph,
      panOriginX,
      panOriginY,
      fullUnitsPerOutPx,
      cosT,
      sinT,
      false,
      undefined,
      undefined,
      camBits,
      1 << slot,
    ).validCount;
    if (hits > 0) hitCams.push(c);
  }
  if (hitCams.length === 0) return;
  if (hitCams.length === 1) {
    writeSolo(hitCams[0]!);
    return;
  }

  // Build unionValid and per-pixel seam owner from the compact bitmask.
  const unionValid = scratch
    ? (scratch.unionValid.length < pN ? (scratch.unionValid = new Float32Array(pN)) : scratch.unionValid)
    : new Float32Array(pN);
  const tileOwner = scratch
    ? (scratch.tileOwner.length < pN ? (scratch.tileOwner = new Uint8Array(pN)) : scratch.tileOwner)
    : new Uint8Array(pN);

  const camToSlot = new Int16Array(geom.cameras.length).fill(-1);
  hitCams.forEach((camIdx, slot) => { camToSlot[camIdx] = slot; });

  const hasTilt = Math.abs(sinT) >= 1e-9;
  const seamMinX = seamGrid.minX;
  const seamMinY = seamGrid.minY;
  const swM1 = sw - 1;
  const shM1 = sh - 1;
  const seamTbl = curvedSeamTilt ? buildCurvedColumnTable(pw, px0, panOriginX, fullUnitsPerOutPx, outF, seamParams) : null;
  const seamColSin = seamTbl?.sin ?? null;
  const seamColCos = seamTbl?.cos ?? null;
  const seamColInvSy = seamTbl?.invSy ?? null;
  const seamColValid = seamTbl?.valid ?? null;
  const seamD = seamParams.d;
  const seamFiniteD = Number.isFinite(seamD);
  const seamSy = seamParams.sy;
  const seamDv = seamParams.dv;
  const seamHasDv = seamDv > 1e-6;
  const seamDvInv = seamHasDv ? 1 / (seamDv + 1) : 0;
  const seamDvDiscK = seamHasDv ? 1 - seamDv * seamDv : 0;
  const invOutF = 1 / outF;

  for (let y = 0; y < ph; y += 1) {
    const Y = panOriginY + (py0 + y + 0.5) * fullUnitsPerOutPx;
    const wyConst = Y * invOutF;
    const untiltedSy = hasTilt ? 0 : Math.max(0, Math.min(shM1, Math.floor((Y - seamMinY) * invSpanY)));
    const row = y * pw;
    for (let x = 0; x < pw; x += 1) {
      const di = row + x;
      const bits = camBits[di]!;
      if (bits === 0) {
        unionValid[di] = 0;
        tileOwner[di] = 255;
        continue;
      }
      unionValid[di] = 1;
      let sx: number;
      let sy: number;
      if (!hasTilt) {
        const X = panOriginX + (px0 + x + 0.5) * fullUnitsPerOutPx;
        sx = Math.max(0, Math.min(swM1, Math.floor((X - seamMinX) * invSpanX)));
        sy = untiltedSy;
      } else if (!curvedSeamTilt) {
        const X = panOriginX + (px0 + x + 0.5) * fullUnitsPerOutPx;
        const rx = cosT * X + sinT * Y;
        const ry = -sinT * X + cosT * Y;
        sx = Math.max(0, Math.min(swM1, Math.floor((rx - seamMinX) * invSpanX)));
        sy = Math.max(0, Math.min(shM1, Math.floor((ry - seamMinY) * invSpanY)));
      } else {
        let rx = panOriginX + (px0 + x + 0.5) * fullUnitsPerOutPx;
        let ry = Y;
        if (seamColValid![x]) {
          const tv = wyConst * seamColInvSy![x]!;
          let wx0 = seamColSin![x]!;
          let wy0 = tv;
          let wz0 = seamColCos![x]!;
          let ok = true;
          if (seamHasDv) {
            const kv = tv * seamDvInv;
            const kv2 = kv * kv;
            const discV = 1 + kv2 * seamDvDiscK;
            if (discV < 0) {
              ok = false;
            } else {
              const cosP = (-seamDv * kv2 + Math.sqrt(discV)) / (1 + kv2);
              if (cosP <= 1e-4) ok = false;
              else { wx0 *= cosP; wy0 = kv * (seamDv + cosP); wz0 *= cosP; }
            }
          }
          if (ok) {
            const wx = cosT * wx0 + sinT * wy0;
            const wy = -sinT * wx0 + cosT * wy0;
            const h = Math.hypot(wx, wz0);
            if (h >= 1e-6) {
              const cT = wz0 / h;
              const sT = wx / h;
              if (!seamFiniteD) {
                rx = Math.atan2(wx, wz0) * outF;
                const v = seamHasDv ? ((seamDv + 1) * wy) / (seamDv * Math.hypot(h, wy) + h) : wy / h;
                ry = v * outF;
              } else if (seamD + cT > 0.05) {
                rx = (((seamD + 1) * sT) / (seamD + cT)) * outF;
                const v = seamHasDv ? ((seamDv + 1) * wy) / (seamDv * Math.hypot(h, wy) + h) : wy / h;
                ry = paniniSyFactor(cT, seamD, seamSy) * v * outF;
              }
            }
          }
        }
        sx = Math.max(0, Math.min(swM1, Math.floor((rx - seamMinX) * invSpanX)));
        sy = Math.max(0, Math.min(shM1, Math.floor((ry - seamMinY) * invSpanY)));
      }
      const lbl = sLabels[sy * sw + sx]!;
      const slot = lbl < camToSlot.length ? camToSlot[lbl]! : -1;
      if (slot >= 0 && (bits & (1 << slot)) !== 0) {
        tileOwner[di] = slot;
      } else {
        let picked = 255;
        for (let s = 0; s < hitCams.length; s += 1) {
          if ((bits & (1 << s)) !== 0) { picked = s; break; }
        }
        tileOwner[di] = picked;
      }
    }
  }

  // Determine actual pyramid depth supported by this tile size.
  let levels = 1;
  let tw = pw;
  let th = ph;
  while (levels < pyramidLevels && tw >= 8 && th >= 8) {
    tw = (tw + 1) >> 1;
    th = (th + 1) >> 1;
    levels += 1;
  }

  // Allocate or reuse accumulated output Laplacian pyramid + weight pyramid.
  const lvlW: number[] = [];
  const lvlH: number[] = [];
  const accRgb: Float32Array[] = [];
  const accW: Float32Array[] = [];
  let cw = pw;
  let ch = ph;
  for (let l = 0; l < levels; l += 1) {
    lvlW.push(cw);
    lvlH.push(ch);
    const nL = cw * ch;
    let aR = scratch?.accRgb[l];
    if (!aR || aR.length < nL * 3) {
      aR = new Float32Array(nL * 3);
      if (scratch) scratch.accRgb[l] = aR;
    } else {
      aR.fill(0, 0, nL * 3);
    }
    let aW = scratch?.accW[l];
    if (!aW || aW.length < nL) {
      aW = new Float32Array(nL);
      if (scratch) scratch.accW[l] = aW;
    } else {
      aW.fill(0, 0, nL);
    }
    accRgb.push(aR);
    accW.push(aW);
    cw = Math.max(1, (cw + 1) >> 1);
    ch = Math.max(1, (ch + 1) >> 1);
  }

  const camRgbBuf = scratch
    ? (scratch.camRgb.length < pN * 3 ? (scratch.camRgb = new Float32Array(pN * 3)) : scratch.camRgb)
    : new Float32Array(pN * 3);
  const camValidBuf = scratch
    ? (scratch.camValid.length < pN ? (scratch.camValid = new Float32Array(pN)) : scratch.camValid)
    : new Float32Array(pN);
  const rawMask = scratch
    ? (scratch.rawMask.length < pN ? (scratch.rawMask = new Float32Array(pN)) : scratch.rawMask)
    : new Float32Array(pN);

  // Warp and accumulate ONE camera at a time into the shared pyramid buffers so memory stays O(1) in camera count.
  for (let slot = 0; slot < hitCams.length; slot += 1) {
    const camIdx = hitCams[slot]!;
    const warped = warpCameraIntoLinearTile(
      geom.cameras[camIdx]!,
      sourcesByCamera[camIdx]!,
      gains[camIdx]!,
      geom,
      px0,
      py0,
      pw,
      ph,
      panOriginX,
      panOriginY,
      fullUnitsPerOutPx,
      cosT,
      sinT,
      bicubic,
      camRgbBuf,
      camValidBuf,
    );
    if (warped.validCount === 0) continue;

    for (let i = 0; i < pN; i += 1) {
      rawMask[i] = tileOwner[i] === slot ? 1 : 0;
    }

    // Build image Gaussian pyramid (normalized over this camera's valid mask -> zero border halos).
    const imgG: Float32Array[] = [warped.rgb];
    const imgV: Float32Array[] = [warped.valid];
    for (let l = 1; l < levels; l += 1) {
      const down = downsampleNormalized(imgG[l - 1]!, imgV[l - 1]!, lvlW[l - 1]!, lvlH[l - 1]!, 3);
      imgG.push(down.data);
      imgV.push(down.valid);
    }

    // Build seam-weight Gaussian pyramid (micro-feathered at level 0 for ~3 px fine-detail switch, wide at coarse levels).
    const mask0 = microFeatherMask(rawMask, unionValid, pw, ph);
    const maskG: Float32Array[] = [mask0];
    let curU: Float32Array = unionValid;
    for (let l = 1; l < levels; l += 1) {
      const downM = downsampleNormalized(maskG[l - 1]!, curU, lvlW[l - 1]!, lvlH[l - 1]!, 1);
      maskG.push(downM.data);
      curU = downM.valid;
    }

    // Accumulate Laplacian bands (levels 0..levels-2) and base low-frequency band (level levels-1).
    for (let l = 0; l < levels; l += 1) {
      const wL = lvlW[l]!;
      const hL = lvlH[l]!;
      const nL = wL * hL;
      const gCur = imgG[l]!;
      const vCur = imgV[l]!;
      const mCur = maskG[l]!;
      const aR = accRgb[l]!;
      const aW = accW[l]!;

      if (l === levels - 1) {
        for (let i = 0; i < nL; i += 1) {
          const wt = mCur[i]!;
          if (wt <= 1e-6 || vCur[i]! <= 1e-5) continue;
          const o = i * 3;
          aR[o] = aR[o]! + gCur[o]! * wt;
          aR[o + 1] = aR[o + 1]! + gCur[o + 1]! * wt;
          aR[o + 2] = aR[o + 2]! + gCur[o + 2]! * wt;
          aW[i] = aW[i]! + wt;
        }
      } else {
        const up = upsampleRgb(imgG[l + 1]!, lvlW[l + 1]!, lvlH[l + 1]!, wL, hL);
        for (let i = 0; i < nL; i += 1) {
          const wt = mCur[i]!;
          if (wt <= 1e-6 || vCur[i]! <= 1e-5) continue;
          const o = i * 3;
          aR[o] = aR[o]! + (gCur[o]! - up[o]!) * wt;
          aR[o + 1] = aR[o + 1]! + (gCur[o + 1]! - up[o + 1]!) * wt;
          aR[o + 2] = aR[o + 2]! + (gCur[o + 2]! - up[o + 2]!) * wt;
          aW[i] = aW[i]! + wt;
        }
      }
    }
  }

  // Collapse blended Laplacian pyramid from coarsest band down to level 0.
  let curOut = accRgb[levels - 1]!;
  {
    const aW = accW[levels - 1]!;
    const nTop = lvlW[levels - 1]! * lvlH[levels - 1]!;
    for (let i = 0; i < nTop; i += 1) {
      const wv = aW[i]!;
      if (wv > 1e-6) {
        const inv = 1 / wv;
        const o = i * 3;
        curOut[o] = curOut[o]! * inv;
        curOut[o + 1] = curOut[o + 1]! * inv;
        curOut[o + 2] = curOut[o + 2]! * inv;
      }
    }
  }
  for (let l = levels - 2; l >= 0; l -= 1) {
    const wL = lvlW[l]!;
    const hL = lvlH[l]!;
    const up = upsampleRgb(curOut, lvlW[l + 1]!, lvlH[l + 1]!, wL, hL);
    const lap = accRgb[l]!;
    const aW = accW[l]!;
    const nL = wL * hL;
    for (let i = 0; i < nL; i += 1) {
      const wv = aW[i]!;
      const o = i * 3;
      if (wv > 1e-6) {
        const inv = 1 / wv;
        up[o] = up[o]! + lap[o]! * inv;
        up[o + 1] = up[o + 1]! + lap[o + 1]! * inv;
        up[o + 2] = up[o + 2]! + lap[o + 2]! * inv;
      }
    }
    curOut = up;
  }

  // Write the inner unpadded tile into dstRgba (converting linear light -> sRGB8).
  const offX = tileX - px0;
  const offY = tileY - py0;
  for (let y = 0; y < tileH; y += 1) {
    const dstRow = (dstIsTileLocal ? y * tileW : (tileY + y) * outWidth + tileX) * 4;
    const srcRow = (offY + y) * pw + offX;
    for (let x = 0; x < tileW; x += 1) {
      const si = srcRow + x;
      if (unionValid[si]! <= 0) continue;
      const p = dstRow + x * 4;
      const o = si * 3;
      dstRgba[p] = linearToSrgbByte(curOut[o]!);
      dstRgba[p + 1] = linearToSrgbByte(curOut[o + 1]!);
      dstRgba[p + 2] = linearToSrgbByte(curOut[o + 2]!);
      dstRgba[p + 3] = 255;
    }
  }
}
