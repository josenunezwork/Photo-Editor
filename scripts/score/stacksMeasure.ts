/**
 * Measures every visible failure mode of multi-shot merges against exact ground truth:
 * light rims/halos along strong edges, flat/gray look, doubled edges & moving ghosts,
 * soft patches where one shot was sharp, remaining grain/color blotches, and color drift.
 */
import type { Homography } from '@/lib/homography';
import { warpRgbaHomography } from '@/lib/align/photoAlign';
import { gaussianBlurPlane } from '@/lib/pixelOps/imagePyramid';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

export interface StackReading {
  /** 98th-percentile overshoot past local truth `[min, max]` near strong edges (steps of 255). */
  readonly halo: number;
  /** 98th-percentile wide halo (`4..16 px` beside strong/depth edges) after removing smooth global drift (steps of 255). */
  readonly rimWide: number;
  /** Contrast ratio `(p95 - p5)_now / (p95 - p5)_truth` (1.0 = identical; < 0.75 = gray, flat look). */
  readonly contrast: number;
  /** False edge energy in calm pixels right beside strong edges (catches doubled edges / misalignment). */
  readonly doubleEdge: number;
  /** 95th-percentile residual where a moving object stood in non-reference shots (0 when no mover). */
  readonly ghostMove: number;
  /** Share of true strong-edge sharpness kept (1.0 = exact). */
  readonly edges: number;
  /** Worst 5th-percentile sharpness share across detailed tiles (catches any soft patch). */
  readonly worstPatch: number;
  /** Grain left in flat areas beyond truth's own (steps of 255). */
  readonly grain: number;
  /** Chroma blotches left in flat areas (steps of 255). */
  readonly blotches: number;
  /** Chroma (opponent color) drift over larger areas (steps of 255). */
  readonly chroma: number;
  /** Saturation ratio `meanChroma(now) / meanChroma(truth)` (1.0 = exact). */
  readonly satRatio: number;
  /** Wide luminance drift (steps of 255). */
  readonly light: number;
  /** Overall gradient-magnitude dissimilarity (`detailMeasure.ts` Xue et al. 2014): 0 is identical. */
  readonly apart: number;
  /** Which shot's pose matched best (0-based), so reference-frame selection never looks like misalignment. */
  readonly matchedPose: number;
}

const FLAT = 1, TEXTURE = 2, EDGE = 3, BESIDE = 4;

/** Box-averages the full interior (inside `margin`) down to `maxLong` so whole-frame halos, flat skies, depth edges, and movers are measured at a consistent visual scale even at 24 MP. */
function viewInteriorScaled(img: RgbaImage, margin: number, maxLong = 1400): {
  readonly view: RgbaImage; readonly x0: number; readonly y0: number; readonly srcW: number; readonly srcH: number;
} {
  const x0 = Math.min(margin, Math.max(0, (img.width >> 1) - 16));
  const y0 = Math.min(margin, Math.max(0, (img.height >> 1) - 16));
  const srcW = Math.max(32, img.width - 2 * x0);
  const srcH = Math.max(32, img.height - 2 * y0);
  const long = Math.max(srcW, srcH);
  const scale = long > maxLong ? maxLong / long : 1;
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));
  const data = new Uint8ClampedArray(w * h * 4);
  if (scale === 1) {
    for (let y = 0; y < h; y += 1) {
      const srcStart = ((y0 + y) * img.width + x0) * 4;
      data.set(img.data.subarray(srcStart, srcStart + w * 4), y * w * 4);
    }
    return { view: { width: w, height: h, data }, x0, y0, srcW, srcH };
  }
  const stepX = srcW / w, stepY = srcH / h;
  const strideX = Math.max(1, Math.floor(stepX / 2)), strideY = Math.max(1, Math.floor(stepY / 2));
  for (let y = 0; y < h; y += 1) {
    const sy0 = y0 + Math.floor(y * stepY), sy1 = Math.min(y0 + srcH, Math.max(sy0 + 1, y0 + Math.ceil((y + 1) * stepY)));
    for (let x = 0; x < w; x += 1) {
      const sx0 = x0 + Math.floor(x * stepX), sx1 = Math.min(x0 + srcW, Math.max(sx0 + 1, x0 + Math.ceil((x + 1) * stepX)));
      let sr = 0, sg = 0, sb = 0, sa = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy += strideY) for (let sx = sx0; sx < sx1; sx += strideX) {
        const p = (sy * img.width + sx) * 4;
        sr += img.data[p]!; sg += img.data[p + 1]!; sb += img.data[p + 2]!; sa += img.data[p + 3]!;
        n += 1;
      }
      const dst = (y * w + x) * 4;
      data[dst] = (sr / n + 0.5) | 0; data[dst + 1] = (sg / n + 0.5) | 0; data[dst + 2] = (sb / n + 0.5) | 0; data[dst + 3] = (sa / n + 0.5) | 0;
    }
  }
  return { view: { width: w, height: h, data }, x0, y0, srcW, srcH };
}

function scaleMask(mask: Uint8Array | null, fullW: number, x0: number, y0: number, srcW: number, srcH: number, w: number, h: number): Uint8Array | null {
  if (!mask) return null;
  const out = new Uint8Array(w * h);
  if (w === srcW && h === srcH) {
    for (let y = 0; y < h; y += 1) out.set(mask.subarray((y0 + y) * fullW + x0, (y0 + y) * fullW + x0 + w), y * w);
    return out;
  }
  const stepX = srcW / w, stepY = srcH / h;
  for (let y = 0; y < h; y += 1) {
    const sy = y0 + Math.min(srcH - 1, Math.floor((y + 0.5) * stepY));
    for (let x = 0; x < w; x += 1) {
      const sx = x0 + Math.min(srcW - 1, Math.floor((x + 0.5) * stepX));
      out[y * w + x] = mask[sy * fullW + sx]!;
    }
  }
  return out;
}

/** 1:1 native-resolution center window (up to 1024×1024) for measuring true pixel-level grain and chroma blotches at 24 MP. */
function cropNativeWindow(img: RgbaImage, margin: number, maxSide = 1024): RgbaImage {
  const availW = Math.max(32, img.width - 2 * margin);
  const availH = Math.max(32, img.height - 2 * margin);
  const w = Math.min(maxSide, availW), h = Math.min(maxSide, availH);
  const x0 = margin + ((availW - w) >> 1), y0 = margin + ((availH - h) >> 1);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const src = ((y0 + y) * img.width + x0) * 4;
    data.set(img.data.subarray(src, src + w * 4), y * w * 4);
  }
  return { width: w, height: h, data };
}

function soft(plane: Float32Array, width: number, height: number, sigma: number): Float32Array {
  return gaussianBlurPlane({ width, height, data: plane }, sigma).data;
}

function planesOf(img: RgbaImage): readonly [tone: Float32Array, warm: Float32Array, green: Float32Array] {
  const n = img.width * img.height;
  const tone = new Float32Array(n), warm = new Float32Array(n), green = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const r = d[p]!, g = d[p + 1]!, b = d[p + 2]!;
    tone[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    warm[i] = (r - b) * 0.5;
    green[i] = (2 * g - r - b) * 0.25;
  }
  return [tone, warm, green];
}

function steepness(tone: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(tone.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x, u = i - width, d = i + width;
      const gx = (tone[u + 1]! + tone[i + 1]! + tone[d + 1]! - tone[u - 1]! - tone[i - 1]! - tone[d - 1]!) / 3;
      const gy = (tone[d - 1]! + tone[d]! + tone[d + 1]! - tone[u - 1]! - tone[u]! - tone[u + 1]!) / 3;
      out[i] = Math.hypot(gx, gy);
    }
  }
  return out;
}

function quantile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  arr.sort((a, b) => a - b);
  return arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * q)))]!;
}

/** Finds which shot pose `(0..N-1)` best aligns `now` to `truth` (by subsampled L1 difference), avoiding false failures when the app picks a different sharp reference shot. */
function bestPoseIndex(truth: RgbaImage, now: RgbaImage, poses: readonly Homography[], margin: number): number {
  if (poses.length <= 1) return 0;
  const { width, height } = truth;
  const x0 = margin, x1 = width - margin, y0 = margin, y1 = height - margin;
  const step = Math.max(4, Math.floor(Math.max(width, height) / 90));
  let best = 0, bestErr = Infinity;
  for (let k = 0; k < poses.length; k += 1) {
    const H = poses[k]!;
    let sum = 0, cnt = 0;
    for (let y = y0; y < y1; y += step) {
      for (let x = x0; x < x1; x += step) {
        const u = Math.round(H[0] * x + H[1] * y + H[2]);
        const v = Math.round(H[3] * x + H[4] * y + H[5]);
        if (u < 0 || v < 0 || u >= width || v >= height) continue;
        const pt = (y * width + x) * 4, pn = (v * width + u) * 4;
        sum += Math.abs(truth.data[pt]! - now.data[pn]!) + Math.abs(truth.data[pt + 1]! - now.data[pn + 1]!) + Math.abs(truth.data[pt + 2]! - now.data[pn + 2]!);
        cnt += 1;
      }
    }
    const err = cnt > 0 ? sum / cnt : Infinity;
    if (err < bestErr) { bestErr = err; best = k; }
  }
  return best;
}

export function measureStack(
  truthFull: RgbaImage,
  nowFull: RgbaImage,
  opts: {
    readonly poses: readonly Homography[];
    readonly margin: number;
    readonly moveMask: Uint8Array | null;
    readonly depthEdgeMask: Uint8Array | null;
  },
): StackReading {
  const matchedPose = bestPoseIndex(truthFull, nowFull, opts.poses, opts.margin);
  const pose = opts.poses[matchedPose]!;
  const isId = Math.abs(pose[0] - 1) < 1e-4 && Math.abs(pose[4] - 1) < 1e-4 && Math.abs(pose[1]) < 1e-4 && Math.abs(pose[2]) < 0.05 && Math.abs(pose[5]) < 0.05;
  // Pull `now` back to truth's exact grid via the chosen shot's known forward pose (since `pose` maps truth -> frame k).
  const alignedNow = isId ? nowFull : warpRgbaHomography(nowFull, truthFull.width, truthFull.height, pose);

  // Whole shared interior at ~1400 px long edge catches halos, flat skies, depth rims, and moving ghosts anywhere in the frame.
  const { view: truth, x0, y0, srcW, srcH } = viewInteriorScaled(truthFull, opts.margin, 1400);
  const { view: now } = viewInteriorScaled(alignedNow, opts.margin, 1400);
  const move = scaleMask(opts.moveMask, truthFull.width, x0, y0, srcW, srcH, truth.width, truth.height);
  const depthEdge = scaleMask(opts.depthEdgeMask, truthFull.width, x0, y0, srcW, srcH, truth.width, truth.height);

  const { width, height } = truth;
  const n = width * height;
  const [tTone, tWarm, tGreen] = planesOf(truth);
  const [nTone, nWarm, nGreen] = planesOf(now);

  const tFine = new Float32Array(n);
  const nFine = new Float32Array(n);
  const tSoft16 = soft(tTone, width, height, 1.6);
  const nSoft16 = soft(nTone, width, height, 1.6);
  for (let i = 0; i < n; i += 1) { tFine[i] = tTone[i]! - tSoft16[i]!; nFine[i] = nTone[i]! - nSoft16[i]!; }

  const tSoft5 = soft(tTone, width, height, 5);
  const sqDiff = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const d = tTone[i]! - tSoft5[i]!; sqDiff[i] = d * d; }
  const spread = soft(sqDiff, width, height, 5);
  for (let i = 0; i < n; i += 1) spread[i] = Math.sqrt(Math.max(0, spread[i]!));

  const tSteep = steepness(tTone, width, height);
  const nSteep = steepness(nTone, width, height);
  // Adapt edge threshold slightly for dark night scenes so strong night edges still classify as EDGE.
  const tSamples: number[] = [];
  const nSamples: number[] = [];
  for (let i = 0; i < n; i += 11) { tSamples.push(tTone[i]!); nSamples.push(nTone[i]!); }
  const tSpan = Math.max(12, quantile(tSamples, 0.95) - quantile(tSamples, 0.05));
  const nSpan = quantile(nSamples, 0.95) - quantile(nSamples, 0.05);
  const contrast = nSpan / tSpan;
  const edgeThr = Math.max(14, Math.min(42, tSpan * 0.24));

  const strongFlag = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (tSteep[i]! > edgeThr) strongFlag[i] = 1;
  const nearStrong = soft(strongFlag, width, height, 3.5);
  const place = new Uint8Array(n);
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      place[i] = tSteep[i]! > edgeThr ? EDGE
        : nearStrong[i]! > 0.025 ? BESIDE
          : spread[i]! < Math.max(1.2, tSpan * 0.012) ? FLAT
            : spread[i]! > 3.2 && spread[i]! < 26 ? TEXTURE : 0;
    }
  }

  // Edge/texture sharpness share and flat grain.
  let eCross = 0, eOwn = 0, eN = 0;
  let fCross = 0, fOwn = 0, fNow = 0, fN = 0;
  let besideExtraSq = 0, besideN = 0;
  for (let i = 0; i < n; i += 1) {
    const p = place[i]!;
    if (p === EDGE) {
      eCross += tFine[i]! * nFine[i]!;
      eOwn += tFine[i]! * tFine[i]!;
      eN += 1;
    } else if (p === FLAT) {
      fCross += tFine[i]! * nFine[i]!;
      fOwn += tFine[i]! * tFine[i]!;
      fNow += nFine[i]! * nFine[i]!;
      fN += 1;
    } else if (p === BESIDE) {
      // Doubled edge puts a false steep gradient in the calm strip beside a true edge.
      const excess = Math.max(0, nSteep[i]! - Math.max(tSteep[i]! * 1.25, 6));
      besideExtraSq += excess * excess;
      besideN += 1;
    }
  }
  const edges = eN > 200 && eOwn > 1 ? eCross / eOwn : 1;
  let grain = fN > 300 ? Math.sqrt(Math.max(0, fNow - 2 * fCross + fOwn) / fN) : 0;
  const doubleEdge = besideN > 200 ? Math.sqrt(besideExtraSq / besideN) : 0;

  // Worst detailed patch (catches any local soft patch where one shot was sharp).
  const tile = Math.max(48, Math.min(96, Math.round(Math.min(width, height) * 0.06)));
  const stride = tile >> 1;
  const patchShares: number[] = [];
  const minDetailSq = Math.max(4, (tSpan * 0.022) ** 2);
  for (let ty = 16; ty + tile <= height - 16; ty += stride) {
    for (let tx = 16; tx + tile <= width - 16; tx += stride) {
      let c = 0, o = 0, cnt = 0;
      for (let y = ty; y < ty + tile; y += 2) {
        const row = y * width;
        for (let x = tx; x < tx + tile; x += 2) {
          const i = row + x;
          c += tFine[i]! * nFine[i]!;
          o += tFine[i]! * tFine[i]!;
          cnt += 1;
        }
      }
      if (cnt > 100 && o / cnt >= minDetailSq) patchShares.push(c / o);
    }
  }
  const worstPatch = patchShares.length >= 6 ? quantile(patchShares, 0.05) : edges;

  // Color drift, chroma blotches, saturation ratio, wide luminance drift, and wide halo beside edges.
  const dTone = new Float32Array(n), dWarm = new Float32Array(n), dGreen = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { dTone[i] = nTone[i]! - tTone[i]!; dWarm[i] = nWarm[i]! - tWarm[i]!; dGreen[i] = nGreen[i]! - tGreen[i]!; }
  const wTone = soft(dTone, width, height, 12);
  const wWarm = soft(dWarm, width, height, 12);
  const wGreen = soft(dGreen, width, height, 12);
  const nearWarm = soft(dWarm, width, height, 1.2);
  const nearGreen = soft(dGreen, width, height, 1.2);
  const veryWideTone = soft(dTone, width, height, 28);
  const midToneDiff = soft(dTone, width, height, 2.2);

  let blotchSum = 0, blotchN = 0, chromaSum = 0, lightSum = 0, driftN = 0;
  let tSatSum = 0, nSatSum = 0;
  for (let i = 0; i < n; i += 1) {
    if (place[i] === FLAT) {
      const bw = nearWarm[i]! - wWarm[i]!, bg = nearGreen[i]! - wGreen[i]!;
      blotchSum += bw * bw + bg * bg;
      blotchN += 1;
    }
    if (i % 7 === 0) {
      chromaSum += Math.hypot(wWarm[i]!, wGreen[i]!);
      lightSum += Math.abs(wTone[i]!);
      tSatSum += Math.hypot(tWarm[i]!, tGreen[i]!);
      nSatSum += Math.hypot(nWarm[i]!, nGreen[i]!);
      driftN += 1;
    }
  }
  let blotches = blotchN > 300 ? Math.sqrt(blotchSum / blotchN) : 0;
  const chroma = driftN > 0 ? chromaSum / driftN : 0;
  const light = driftN > 0 ? lightSum / driftN : 0;
  const satRatio = tSatSum > 1e-3 ? nSatSum / tSatSum : 1;

  // At 24 MP, box downsampling averages away native pixel grain; measure grain & blotches at true 1:1 native pixels too.
  if (Math.max(srcW, srcH) > 1600) {
    const nt = cropNativeWindow(truthFull, opts.margin, 1024);
    const nn = cropNativeWindow(alignedNow, opts.margin, 1024);
    const nw = nt.width, nh = nt.height, np = nw * nh;
    const [ntTone, ntWarm, ntGreen] = planesOf(nt);
    const [nnTone, nnWarm, nnGreen] = planesOf(nn);
    const ntSoft = soft(ntTone, nw, nh, 1.6), nnSoft = soft(nnTone, nw, nh, 1.6);
    const ntS5 = soft(ntTone, nw, nh, 5), sq = new Float32Array(np);
    for (let i = 0; i < np; i += 1) { const d = ntTone[i]! - ntS5[i]!; sq[i] = d * d; }
    const sp = soft(sq, nw, nh, 5);
    const dw = new Float32Array(np), dg = new Float32Array(np);
    for (let i = 0; i < np; i += 1) { dw[i] = nnWarm[i]! - ntWarm[i]!; dg[i] = nnGreen[i]! - ntGreen[i]!; }
    const ww = soft(dw, nw, nh, 12), wg = soft(dg, nw, nh, 12), nw1 = soft(dw, nw, nh, 1.2), ng1 = soft(dg, nw, nh, 1.2);
    let gSum = 0, bSum = 0, cnt = 0;
    const flatLim = Math.max(1.2, tSpan * 0.012);
    for (let y = 16; y < nh - 16; y += 1) for (let x = 16; x < nw - 16; x += 1) {
      const i = y * nw + x;
      if (Math.sqrt(Math.max(0, sp[i]!)) >= flatLim) continue;
      const df = (nnTone[i]! - nnSoft[i]!) - (ntTone[i]! - ntSoft[i]!);
      gSum += df * df;
      const bw = nw1[i]! - ww[i]!, bg = ng1[i]! - wg[i]!;
      bSum += bw * bw + bg * bg;
      cnt += 1;
    }
    if (cnt > 300) {
      grain = Math.max(grain, Math.sqrt(gSum / cnt));
      blotches = Math.max(blotches, Math.sqrt(bSum / cnt));
    }
  }

  // Narrow halo (overshoot past local truth [min, max]) + wide halo beside strong or depth edges.
  const rim = soft(nTone, width, height, 1);
  const overshoots: number[] = [];
  const wideRims: number[] = [];
  const depthRims: number[] = [];
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      const onDepth = depthEdge !== null && depthEdge[i] === 1;
      const isBand = place[i] === BESIDE || place[i] === EDGE || onDepth;
      if (!isBand) continue;
      let low = 255, high = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
        const v = tTone[i + dy * width + dx]!;
        if (v < low) low = v;
        if (v > high) high = v;
      }
      overshoots.push(Math.max(0, rim[i]! - high, low - rim[i]!));
      if (place[i] === BESIDE) wideRims.push(Math.abs(midToneDiff[i]! - veryWideTone[i]!));
      if (onDepth && place[i] !== EDGE) depthRims.push(Math.abs(midToneDiff[i]! - veryWideTone[i]!));
    }
  }
  const halo = overshoots.length > 200 ? quantile(overshoots, 0.98) : 0;
  const rimWide = Math.max(
    wideRims.length > 200 ? quantile(wideRims, 0.98) : 0,
    depthRims.length > 200 ? quantile(depthRims, 0.98) : 0,
  );

  // Moving-object ghost residual (only where a moving object stood in non-reference shots).
  let ghostMove = 0;
  if (move) {
    const diffs: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (!move[i]) continue;
      // Compare after removing smooth global light shift so exposure-fusion tone mapping doesn't look like a ghost.
      const dr = Math.abs((now.data[i * 4]! - truth.data[i * 4]!) - veryWideTone[i]!);
      const dg = Math.abs((now.data[i * 4 + 1]! - truth.data[i * 4 + 1]!) - veryWideTone[i]!);
      const db = Math.abs((now.data[i * 4 + 2]! - truth.data[i * 4 + 2]!) - veryWideTone[i]!);
      diffs.push(Math.max(dr, dg, db));
    }
    if (diffs.length > 50) ghostMove = quantile(diffs, 0.95);
  }

  // Overall gradient-magnitude similarity (Xue et al. 2014 GMSD, same formula as detailMeasure.ts).
  const calm = 170;
  let gmSum = 0, gmSq = 0;
  for (let i = 0; i < n; i += 1) {
    const a = tSteep[i]!, b = nSteep[i]!;
    const alike = (2 * a * b + calm) / (a * a + b * b + calm);
    gmSum += alike;
    gmSq += alike * alike;
  }
  const gmMean = gmSum / n;
  const apart = 100 * Math.sqrt(Math.max(0, gmSq / n - gmMean * gmMean) + (1 - gmMean) ** 2);

  return { halo, rimWide, contrast, doubleEdge, ghostMove, edges, worstPatch, grain, blotches, chroma, satRatio, light, apart, matchedPose };
}

/** Builds a side-by-side contact strip `(truth | ref single shot | result | 4x amplified error)` centered on the liveliest 480×480 region (or moving/depth region). */
export function buildInspectionStrip(
  truthFull: RgbaImage,
  refFull: RgbaImage,
  nowFull: RgbaImage,
  opts: {
    readonly poses: readonly Homography[];
    readonly margin: number;
    readonly moveMask: Uint8Array | null;
    readonly depthEdgeMask: Uint8Array | null;
  },
): RgbaImage {
  const matchedPose = bestPoseIndex(truthFull, nowFull, opts.poses, opts.margin);
  const pose = opts.poses[matchedPose]!;
  const isId = Math.abs(pose[0] - 1) < 1e-4 && Math.abs(pose[4] - 1) < 1e-4 && Math.abs(pose[1]) < 1e-4 && Math.abs(pose[2]) < 0.05 && Math.abs(pose[5]) < 0.05;
  const alignedNow = isId ? nowFull : warpRgbaHomography(nowFull, truthFull.width, truthFull.height, pose);

  const { width, height } = truthFull;
  const edge = Math.min(480, width - 2 * opts.margin, height - 2 * opts.margin);
  let bestX = opts.margin + ((width - 2 * opts.margin - edge) >> 1);
  let bestY = opts.margin + ((height - 2 * opts.margin - edge) >> 1);

  // Pick a crop that highlights moving object or depth boundary if present, else highest-contrast area.
  const interest = opts.moveMask ?? opts.depthEdgeMask;
  if (interest) {
    let bestScore = -1;
    const step = Math.max(32, edge >> 2);
    for (let y = opts.margin; y + edge <= height - opts.margin; y += step) {
      for (let x = opts.margin; x + edge <= width - opts.margin; x += step) {
        let s = 0;
        for (let yy = y; yy < y + edge; yy += 4) for (let xx = x; xx < x + edge; xx += 4) s += interest[yy * width + xx]!;
        if (s > bestScore) { bestScore = s; bestX = x; bestY = y; }
      }
    }
  } else {
    let bestScore = -1;
    const step = Math.max(64, edge >> 2);
    for (let y = opts.margin; y + edge <= height - opts.margin; y += step) {
      for (let x = opts.margin; x + edge <= width - opts.margin; x += step) {
        let s = 0;
        for (let yy = y + 4; yy < y + edge - 4; yy += 8) for (let xx = x + 4; xx < x + edge - 4; xx += 8) {
          const p = (yy * width + xx) * 4;
          s += Math.abs(truthFull.data[p + 1]! - truthFull.data[p + 5]!) + Math.abs(truthFull.data[p + 1]! - truthFull.data[p + width * 4 + 1]!);
        }
        if (s > bestScore) { bestScore = s; bestX = x; bestY = y; }
      }
    }
  }

  // Row 1: full frame thumbnails (truth, ref, now); Row 2: 1:1 native crops (truth, ref, now, 3x diff).
  const panels = 4;
  const gap = 6;
  const outW = panels * edge + (panels - 1) * gap;
  const thumbH = Math.max(120, Math.round((edge * height) / width));
  const outH = thumbH + gap + edge;
  const data = new Uint8ClampedArray(outW * outH * 4).fill(24);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  const imgs = [truthFull, refFull, alignedNow] as const;
  // Top row: full-frame thumbnails.
  for (let k = 0; k < 3; k += 1) {
    const src = imgs[k]!;
    const ox = k * (edge + gap);
    for (let y = 0; y < thumbH; y += 1) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / thumbH));
      for (let x = 0; x < edge; x += 1) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / edge));
        const sp = (sy * width + sx) * 4, dp = (y * outW + ox + x) * 4;
        data[dp] = src.data[sp]!; data[dp + 1] = src.data[sp + 1]!; data[dp + 2] = src.data[sp + 2]!;
      }
    }
  }
  // Bottom row: 1:1 native crops of truth, ref, now, and 3x error map.
  const yOff = thumbH + gap;
  for (let k = 0; k < 3; k += 1) {
    const src = imgs[k]!;
    const ox = k * (edge + gap);
    for (let y = 0; y < edge; y += 1) {
      const sRow = ((bestY + y) * width + bestX) * 4;
      const dRow = ((yOff + y) * outW + ox) * 4;
      data.set(src.data.subarray(sRow, sRow + edge * 4), dRow);
    }
  }
  const diffOx = 3 * (edge + gap);
  for (let y = 0; y < edge; y += 1) {
    for (let x = 0; x < edge; x += 1) {
      const sp = ((bestY + y) * width + bestX + x) * 4;
      const dp = ((yOff + y) * outW + diffOx + x) * 4;
      for (let c = 0; c < 3; c += 1) data[dp + c] = Math.min(255, Math.abs(alignedNow.data[sp + c]! - truthFull.data[sp + c]!) * 3);
    }
  }
  return { width: outW, height: outH, data };
}
