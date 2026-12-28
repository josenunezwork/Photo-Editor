/**
 * Focus Stacking — combine a focus bracket into one frame that is sharp everywhere.
 *
 * Macro and product photography routinely cannot get the whole subject inside one depth of
 * field, so the shot is taken as a series with the focal plane stepped through the subject.
 * Focus stacking asks, per pixel, *which frame is in focus here*, and assembles the answer.
 *
 * To avoid the wide bokeh halos that Laplacian-pyramid blending creates around depth edges
 * (where an out-of-focus foreground casts a premultiplied-alpha veil across a sharp
 * background), `focusStack` scores fine local sharpness (`sqrt(G(LoG^2))`), reclaims smooth
 * foreground interiors with a foreground-color-guided bilateral pass, filters the binary
 * winner map with an edge-preserving guided filter in streaming memory (<= 38 B/px),
 * composites in linear light, and inverts depth-ordered foreground bokeh veils from
 * background layers via fitted Gaussian optical un-compositing (GIMP_ALGORITHMS.md §8.2,
 * amended by ADR draft-neon193).
 *
 * Pure, deterministic, no GPU.
 *
 * This module is heavy and MUST stay dynamically imported at its call site — it is not part
 * of the entry chunk and `scripts/check-bundle-budget.ts` enforces that.
 */

import {
  assertMergeInputs,
  gaussianBlurPlane,
  laplacian3x3,
  linToSrgbByte,
  SRGB_TO_LIN,
  visibleLumaPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

/** Pre-blur that turns the Laplacian into a Laplacian-of-Gaussian (noise rejection). */
export const FOCUS_SHARPNESS_SIGMA = 2;

/** Smoothing applied to the binary winner map for soft pyramid weights (`focusStackWeights`). */
export const FOCUS_DECISION_SIGMA = 4;

const GUIDED_RADIUS = 2;
const GUIDED_EPS = 0.00025;
/** Tie-breaking margin larger than WASM-vs-JS float32 rounding so identical pixels stay deterministic. */
const SHARPNESS_TIE_EPS = 1e-5;
const INV_255 = 1 / 255;

/** `|LoG(gray)|` — the per-pixel sharpness response of one frame (GIMP_ALGORITHMS.md §8.2). */
export function focusSharpness(image: RgbaImage): Float32Array {
  const response = laplacian3x3(gaussianBlurPlane(visibleLumaPlane(image), FOCUS_SHARPNESS_SIGMA)).data;
  for (let p = 0; p < response.length; p += 1) response[p] = Math.abs(response[p]!);
  return response;
}

/**
 * Per-image weight maps: winner-take-all on sharpness, smoothed, alpha-gated. Not yet
 * normalized across the stack — `blendImagesByWeightMaps` does that.
 *
 * Ties resolve to the lowest image index, which is what makes a flat or synthetic region
 * deterministic instead of dependent on iteration order.
 */
export function focusStackWeights(images: readonly RgbaImage[]): Float32Array[] {
  assertMergeInputs(images);
  const { width, height } = images[0]!;
  const pixelCount = width * height;
  const sharpness = images.map((image) => focusSharpness(image));
  const decisions = images.map(() => new Float32Array(pixelCount));
  const contested = new Float32Array(pixelCount);
  let anyForced = false;
  const datas = images.map((image) => image.data);
  const count = images.length;

  for (let p = 0, iAlpha = 3; p < pixelCount; p += 1, iAlpha += 4) {
    let winner = -1;
    let best = -Infinity;
    let candidates = 0;
    for (let k = 0; k < count; k += 1) {
      if (datas[k]![iAlpha] === 0) continue;
      candidates += 1;
      const score = sharpness[k]![p]!;
      if (score > best) {
        best = score;
        winner = k;
      }
    }
    if (winner >= 0) decisions[winner]![p] = 1;
    if (candidates >= 2) contested[p] = 1;
    else if (candidates === 1) anyForced = true;
  }

  const contestedCover = anyForced
    ? gaussianBlurPlane({ width, height, data: contested }, FOCUS_DECISION_SIGMA).data
    : null;

  return decisions.map((decision, k) => {
    let smoothed: Float32Array;
    if (contestedCover === null) {
      smoothed = gaussianBlurPlane({ width, height, data: decision }, FOCUS_DECISION_SIGMA).data;
    } else {
      const votes = new Float32Array(pixelCount);
      for (let p = 0; p < pixelCount; p += 1) votes[p] = decision[p]! * contested[p]!;
      smoothed = gaussianBlurPlane({ width, height, data: votes }, FOCUS_DECISION_SIGMA).data;
      for (let p = 0; p < pixelCount; p += 1) {
        smoothed[p] = contested[p] === 1 ? smoothed[p]! / contestedCover[p]! : decision[p]!;
      }
    }
    const source = images[k]!.data;
    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      smoothed[p] = smoothed[p]! * (source[i]! * INV_255);
    }
    return smoothed;
  });
}

/** Separable O(N) in-place box filter using only a 1-D scanline scratch buffer (`max(w, h)`). */
function boxBlurInPlace(buf: Float32Array, line: Float32Array, w: number, h: number, r: number): void {
  if (r <= 0) return;
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) line[x] = buf[row + x]!;
    let acc = line[0]! * (r + 1);
    for (let x = 1; x <= r; x += 1) acc += line[x < w ? x : w - 1]!;
    for (let x = 0; x < w; x += 1) {
      buf[row + x] = acc * inv;
      acc += line[x + r + 1 < w ? x + r + 1 : w - 1]! - line[x - r > 0 ? x - r : 0]!;
    }
  }
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) line[y] = buf[y * w + x]!;
    let acc = line[0]! * (r + 1);
    for (let y = 1; y <= r; y += 1) acc += line[y < h ? y : h - 1]!;
    for (let y = 0; y < h; y += 1) {
      buf[y * w + x] = acc * inv;
      acc += line[y + r + 1 < h ? y + r + 1 : h - 1]! - line[y - r > 0 ? y - r : 0]!;
    }
  }
}

/**
 * Fine-scale local energy sharpness: squaring `LoG` and pooling bridges the 1-px edge
 * zero-crossing while suppressing wide out-of-focus bokeh skirts. Scaling slightly above
 * 2800 px keeps 24 MP sensor grain from flipping winners on smooth surfaces.
 */
function fineLocalSharpness(image: RgbaImage): Float32Array {
  const { width: w, height: h } = image;
  const sc = Math.max(1, Math.min(1.8, Math.max(w, h) / 2800));
  const luma = visibleLumaPlane(image);
  const lap = laplacian3x3(gaussianBlurPlane(luma, 1.0 * sc)).data;
  for (let i = 0; i < lap.length; i += 1) {
    const v = lap[i]!;
    lap[i] = v * v;
  }
  const pooled = gaussianBlurPlane({ width: w, height: h, data: lap }, 1.1 * sc).data;
  for (let i = 0; i < pooled.length; i += 1) {
    pooled[i] = Math.sqrt(pooled[i]! > 0 ? pooled[i]! : 0);
  }
  return pooled;
}

interface OcclusionOrder {
  readonly isFront: (k1: number, k0: number) => boolean;
  /** Frame indices sorted deterministically from nearest (in front) to farthest. */
  readonly frontToBack: readonly number[];
}

/**
 * Infers near-to-far occlusion order directly from local contrast asymmetry across `dom`
 * transitions, independent of whether the stack was captured near-first or far-first.
 */
function inferOcclusionOrder(
  datas: readonly Uint8ClampedArray[],
  dom: Int8Array,
  w: number,
  h: number,
): OcclusionOrder {
  const count = datas.length;
  const identityOrder = Array.from({ length: count }, (_, i) => i);
  const pad = Math.max(6, Math.round(Math.max(w, h) * 0.004));
  if (w <= pad * 2 + 4 || h <= pad * 2 + 4) {
    return { isFront: () => false, frontToBack: identityOrder };
  }

  const votes = new Float32Array(count * count);
  const totals = new Float32Array(count * count);
  const edgeSpan = Math.max(1, Math.min(3, Math.round(Math.max(w, h) / 1400)));

  const linLuma = (data: Uint8ClampedArray, p: number): number => {
    const i = p * 4;
    return 0.2126 * SRGB_TO_LIN[data[i]!]! + 0.7152 * SRGB_TO_LIN[data[i + 1]!]! + 0.0722 * SRGB_TO_LIN[data[i + 2]!]!;
  };

  const voteAt = (a: number, b: number, pPadA: number, pPadB: number, p1: number, p2: number): void => {
    const dA = datas[a]!;
    const dB = datas[b]!;
    if (
      dA[pPadA * 4 + 3] === 0 || dB[pPadB * 4 + 3] === 0
      || dA[p1 * 4 + 3] === 0 || dA[p2 * 4 + 3] === 0
      || dB[p1 * 4 + 3] === 0 || dB[p2 * 4 + 3] === 0
    ) {
      return;
    }
    const contrast = Math.abs(linLuma(dA, pPadA) - linLuma(dB, pPadB));
    if (contrast < 0.04) return;
    const da = Math.abs(linLuma(dA, p1) - linLuma(dA, p2));
    const db = Math.abs(linLuma(dB, p1) - linLuma(dB, p2));
    const v = (db - da) / (da + db + 0.005);
    votes[a * count + b] = votes[a * count + b]! + v * contrast;
    votes[b * count + a] = votes[b * count + a]! - v * contrast;
    totals[a * count + b] = totals[a * count + b]! + contrast;
    totals[b * count + a] = totals[b * count + a]! + contrast;
  };

  const rowStep = Math.max(2, Math.floor(h / 450));
  for (let y = pad + 2; y < h - pad - 2; y += rowStep) {
    const row = y * w;
    for (let x = pad + 2; x < w - pad - 2; x += 1) {
      const a = dom[row + x - 1]!;
      const b = dom[row + x]!;
      if (a < 0 || b < 0 || a === b) continue;
      if (dom[row + x - pad] !== a || dom[row + x + pad] !== b) continue;
      voteAt(a, b, row + x - pad, row + x + pad, row + x - edgeSpan, row + x + edgeSpan);
    }
  }

  const colStep = Math.max(2, Math.floor(w / 450));
  for (let x = pad + 2; x < w - pad - 2; x += colStep) {
    for (let y = pad + 2; y < h - pad - 2; y += 1) {
      const a = dom[(y - 1) * w + x]!;
      const b = dom[y * w + x]!;
      if (a < 0 || b < 0 || a === b) continue;
      if (dom[(y - pad) * w + x] !== a || dom[(y + pad) * w + x] !== b) continue;
      voteAt(a, b, (y - pad) * w + x, (y + pad) * w + x, (y - edgeSpan) * w + x, (y + edgeSpan) * w + x);
    }
  }

  let monoNum = 0;
  let monoDen = 0;
  for (let a = 0; a < count; a += 1) {
    for (let b = a + 1; b < count; b += 1) {
      monoNum += votes[a * count + b]!;
      monoDen += totals[a * count + b]!;
    }
  }
  const monoScore = monoDen > 0.1 ? monoNum / monoDen : 0;

  const ranks = new Float32Array(count);
  for (let a = 0; a < count; a += 1) {
    let s = 0;
    let t = 0;
    for (let b = 0; b < count; b += 1) {
      if (b !== a && totals[a * count + b]! > 0.1) {
        s += votes[a * count + b]! / totals[a * count + b]!;
        t += 1;
      }
    }
    ranks[a] = t > 0 ? s / t : 0;
  }

  const isFront = (k1: number, k0: number): boolean => {
    if (monoScore > 0.06) return k1 < k0;
    if (monoScore < -0.06) return k1 > k0;
    const t = totals[k1 * count + k0]!;
    if (t > 0.1 && Math.abs(votes[k1 * count + k0]! / t) > 0.08) return votes[k1 * count + k0]! > 0;
    return ranks[k1]! > ranks[k0]! + 0.05;
  };

  const frontToBack = identityOrder.slice().sort((a, b) => (
    isFront(a, b) ? -1 : isFront(b, a) ? 1 : ranks[b]! - ranks[a]!
  ));
  return { isFront, frontToBack };
}

/**
 * Reclaims smooth foreground moats just inside a sharp silhouette where a defocused frame's
 * blurred edge curvature briefly outscores a flat foreground interior.
 *
 * Uses a foreground-owned (`winner === k1`) coarse color model so cells straddling a high-contrast
 * boundary keep the foreground's true rim color rather than blending with the background, then
 * bilinearly upsamples both the reclaimed confidence and foreground color to avoid grid notches.
 */
function cleanWinnerMoat(
  datas: readonly Uint8ClampedArray[],
  winner: Int8Array,
  cand: Uint8Array,
  w: number,
  h: number,
  ord: OcclusionOrder,
): void {
  const count = datas.length;
  const scale = Math.max(1, Math.round(Math.max(w, h) / 360));
  const cw = Math.max(4, Math.ceil(w / scale));
  const ch = Math.max(4, Math.ceil(h / scale));
  if (cw < 16 || ch < 16) return;
  const cn = cw * ch;

  const maskC: Float32Array[] = [];
  const rgbC: [Float32Array, Float32Array, Float32Array][] = [];
  for (let k = 0; k < count; k += 1) {
    const m = new Float32Array(cn);
    const cr = new Float32Array(cn);
    const cg = new Float32Array(cn);
    const cb = new Float32Array(cn);
    const d = datas[k]!;
    for (let cy = 0; cy < ch; cy += 1) {
      const y0 = cy * scale;
      const y1 = Math.min(h, y0 + scale);
      for (let cx = 0; cx < cw; cx += 1) {
        const x0 = cx * scale;
        const x1 = Math.min(w, x0 + scale);
        let sw = 0;
        let rr = 0;
        let gg = 0;
        let bb = 0;
        let ac = 0;
        for (let y = y0; y < y1; y += 1) {
          const row = y * w;
          for (let x = x0; x < x1; x += 1) {
            const p = row + x;
            const i = p * 4;
            if (d[i + 3]! === 0) continue;
            if (winner[p] === k) sw += 1;
            rr += d[i]!;
            gg += d[i + 1]!;
            bb += d[i + 2]!;
            ac += 1;
          }
        }
        const ci = cy * cw + cx;
        if (ac > 0) {
          m[ci] = sw / ac;
          const inv = INV_255 / ac;
          cr[ci] = rr * inv;
          cg[ci] = gg * inv;
          cb[ci] = bb * inv;
        }
      }
    }
    maskC.push(m);
    rgbC.push([cr, cg, cb]);
  }

  const rRad = Math.max(4, Math.min(12, Math.round(Math.max(cw, ch) * 0.025)));
  const invSig2 = 1 / (2 * 0.055 * 0.055);
  const reclaimed: Float32Array[] = Array.from({ length: count }, () => new Float32Array(cn));
  const tmp = new Float32Array(cn);

  const bilateral1D = (
    src: Float32Array, dst: Float32Array,
    cr: Float32Array, cg: Float32Array, cb: Float32Array, horiz: boolean,
  ): void => {
    for (let cy = 0; cy < ch; cy += 1) {
      const row = cy * cw;
      const y0 = Math.max(0, cy - rRad);
      const y1 = Math.min(ch - 1, cy + rRad);
      for (let cx = 0; cx < cw; cx += 1) {
        const ci = row + cx;
        const r0 = cr[ci]!;
        const g0 = cg[ci]!;
        const b0 = cb[ci]!;
        let ws = 0;
        let ms = 0;
        const lo = horiz ? Math.max(0, cx - rRad) : y0;
        const hi = horiz ? Math.min(cw - 1, cx + rRad) : y1;
        for (let t = lo; t <= hi; t += 1) {
          const ni = horiz ? row + t : t * cw + cx;
          const dr = cr[ni]! - r0;
          const dg = cg[ni]! - g0;
          const db = cb[ni]! - b0;
          const d2 = dr * dr + dg * dg + db * db;
          if (d2 > 0.04) continue;
          const wt = Math.exp(-d2 * invSig2);
          ws += wt;
          ms += wt * src[ni]!;
        }
        dst[ci] = ws > 1e-6 ? ms / ws : src[ci]!;
      }
    }
  };

  const activeFronts: number[] = [];
  for (const k1 of ord.frontToBack) {
    let hasBehind = false;
    for (let k0 = 0; k0 < count; k0 += 1) if (k0 !== k1 && ord.isFront(k1, k0)) hasBehind = true;
    if (!hasBehind) continue;
    activeFronts.push(k1);
    const [cr, cg, cb] = rgbC[k1]!;
    const out = reclaimed[k1]!;
    out.set(maskC[k1]!);
    for (let pass = 0; pass < 2; pass += 1) {
      bilateral1D(out, tmp, cr, cg, cb, true);
      bilateral1D(tmp, out, cr, cg, cb, false);
    }
  }
  if (activeFronts.length === 0) return;

  for (let y = 0; y < h; y += 1) {
    const fy0 = (y + 0.5) / scale - 0.5;
    const cy0 = Math.max(0, Math.min(ch - 1, Math.floor(fy0)));
    const cy1 = Math.min(ch - 1, cy0 + 1);
    const fy = Math.max(0, Math.min(1, fy0 - cy0));
    const r0 = cy0 * cw;
    const r1 = cy1 * cw;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = row + x;
      if (cand[p]! < 2) continue;
      const k0 = winner[p]!;
      if (k0 < 0) continue;
      const fx0 = (x + 0.5) / scale - 0.5;
      const cx0 = Math.max(0, Math.min(cw - 1, Math.floor(fx0)));
      const cx1 = Math.min(cw - 1, cx0 + 1);
      const fx = Math.max(0, Math.min(1, fx0 - cx0));
      const c00 = r0 + cx0;
      const c10 = r0 + cx1;
      const c01 = r1 + cx0;
      const c11 = r1 + cx1;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      for (const k1 of activeFronts) {
        if (k1 === k0) break;
        if (!ord.isFront(k1, k0)) continue;
        const rm = reclaimed[k1]!;
        if (rm[c00]! * w00 + rm[c10]! * w10 + rm[c01]! * w01 + rm[c11]! * w11 < 0.65) continue;
        const d1 = datas[k1]!;
        const i = p * 4;
        if (d1[i + 3]! === 0) continue;
        const [cr, cg, cb] = rgbC[k1]!;
        const pr = cr[c00]! * w00 + cr[c10]! * w10 + cr[c01]! * w01 + cr[c11]! * w11;
        const pg = cg[c00]! * w00 + cg[c10]! * w10 + cg[c01]! * w01 + cg[c11]! * w11;
        const pb = cb[c00]! * w00 + cb[c10]! * w10 + cb[c01]! * w01 + cb[c11]! * w11;
        const dr = d1[i]! * INV_255 - pr;
        const dg = d1[i + 1]! * INV_255 - pg;
        const db = d1[i + 2]! * INV_255 - pb;
        if (dr * dr + dg * dg + db * db < 0.055 * 0.055) {
          winner[p] = k1;
          break;
        }
      }
    }
  }
}

/** Removes isolated 1-px noise flips in `winner` where >= 6 of 8 neighbors agree on another frame. */
function despikeWinner(datas: readonly Uint8ClampedArray[], winner: Int8Array, cand: Uint8Array, w: number, h: number): void {
  if (w < 3 || h < 3) return;
  const prevRow = new Int8Array(w);
  const currRow = new Int8Array(w);
  currRow.set(winner.subarray(0, w));
  for (let y = 1; y < h - 1; y += 1) {
    prevRow.set(currRow);
    const row = y * w;
    currRow.set(winner.subarray(row, row + w));
    const next = row + w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      if (cand[p]! < 2) continue;
      const cur = currRow[x]!;
      const n0 = prevRow[x - 1]!;
      const n1 = prevRow[x]!;
      const n2 = prevRow[x + 1]!;
      const n3 = currRow[x - 1]!;
      const n4 = currRow[x + 1]!;
      const n5 = winner[next + x - 1]!;
      const n6 = winner[next + x]!;
      const n7 = winner[next + x + 1]!;
      // Fast Boyer-Moore candidate: if >= 6 of 8 agree, at least one of n0, n1, n2 must equal it.
      const maj = n0 === n1 || n0 === n2 ? n0 : n1;
      if (maj < 0 || maj === cur) continue;
      const agree = (n0 === maj ? 1 : 0) + (n1 === maj ? 1 : 0) + (n2 === maj ? 1 : 0) + (n3 === maj ? 1 : 0)
        + (n4 === maj ? 1 : 0) + (n5 === maj ? 1 : 0) + (n6 === maj ? 1 : 0) + (n7 === maj ? 1 : 0);
      if (agree >= 6 && datas[maj]![p * 4 + 3]! > 0) winner[p] = maj;
    }
  }
}

/**
 * Inverts out-of-focus foreground bokeh veils from sharp background regions in linear light.
 *
 * Optically, an out-of-focus foreground `j` blends over a sharp background `k0` as
 * `I_{k0} = (1 - a) * BG + FG_blur`, where `a = G_sigma(M_j)` and `FG_blur = G_sigma(I_j * M_j)`.
 * Meanwhile `I_j` carries no veil from `j` outside its sharp silhouette. Fitting `(sigma, strength)`
 * globally per `(k0, j)` pair on uncontaminated cells recovers the exact optical PSF and inverts
 * `BG = (I_{k0} - strength * FG_blur) / (1 - strength * a)` in front-to-back depth order.
 */
function uncompositeBokehVeils(
  datas: readonly Uint8ClampedArray[],
  dom: Int8Array,
  linR: Float32Array,
  linG: Float32Array,
  linB: Float32Array,
  w: number,
  h: number,
): void {
  const count = datas.length;
  const ord = inferOcclusionOrder(datas, dom, w, h);
  const scale = Math.max(1, Math.round(Math.max(w, h) / 560));
  const cw = Math.max(8, Math.ceil(w / scale));
  const ch = Math.max(8, Math.ceil(h / scale));
  if (cw < 8 || ch < 8) return;
  const cn = cw * ch;

  const maskEroded: Float32Array[] = [];
  const maskRaw: Float32Array[] = [];
  const premulR: Float32Array[] = [];
  const premulG: Float32Array[] = [];
  const premulB: Float32Array[] = [];
  const frameR: Float32Array[] = [];
  const frameG: Float32Array[] = [];
  const frameB: Float32Array[] = [];
  const frameCov: Float32Array[] = [];

  // Strip the ~2 px LoG pooling skirt outside the true foreground silhouette before fitting PSF.
  const eStep = Math.max(2, Math.min(4, Math.round(Math.max(w, h) / 1200) + 1));

  for (let k = 0; k < count; k += 1) {
    const mE = new Float32Array(cn);
    const mR = new Float32Array(cn);
    const pr = new Float32Array(cn);
    const pg = new Float32Array(cn);
    const pb = new Float32Array(cn);
    const fr = new Float32Array(cn);
    const fg = new Float32Array(cn);
    const fb = new Float32Array(cn);
    const fc = new Float32Array(cn);
    const d = datas[k]!;
    for (let cy = 0; cy < ch; cy += 1) {
      const y0 = cy * scale;
      const y1 = Math.min(h, y0 + scale);
      for (let cx = 0; cx < cw; cx += 1) {
        const x0 = cx * scale;
        const x1 = Math.min(w, x0 + scale);
        const area = (y1 - y0) * (x1 - x0);
        let swRaw = 0;
        let sw = 0;
        let mr = 0;
        let mg = 0;
        let mb = 0;
        let ac = 0;
        let ar = 0;
        let ag = 0;
        let ab = 0;
        for (let y = y0; y < y1; y += 1) {
          const row = y * w;
          const yUp = Math.max(0, y - eStep) * w;
          const yDn = Math.min(h - 1, y + eStep) * w;
          for (let x = x0; x < x1; x += 1) {
            const p = row + x;
            const isDom = dom[p] === k;
            if (isDom) swRaw += 1;
            const i = p * 4;
            if (d[i + 3]! === 0) continue;
            const r = SRGB_TO_LIN[d[i]!]!;
            const g = SRGB_TO_LIN[d[i + 1]!]!;
            const b = SRGB_TO_LIN[d[i + 2]!]!;
            ar += r;
            ag += g;
            ab += b;
            ac += 1;
            if (isDom) {
              const xL = x >= eStep ? x - eStep : 0;
              const xR = x + eStep < w ? x + eStep : w - 1;
              if (dom[row + xL] === k && dom[row + xR] === k && dom[yUp + x] === k && dom[yDn + x] === k) {
                sw += 1;
                mr += r;
                mg += g;
                mb += b;
              }
            }
          }
        }
        const ci = cy * cw + cx;
        const invArea = 1 / area;
        mR[ci] = swRaw * invArea;
        mE[ci] = sw * invArea;
        pr[ci] = mr * invArea;
        pg[ci] = mg * invArea;
        pb[ci] = mb * invArea;
        fc[ci] = ac * invArea;
        if (ac > 0) {
          const invAc = 1 / ac;
          fr[ci] = ar * invAc;
          fg[ci] = ag * invAc;
          fb[ci] = ab * invAc;
        }
      }
    }
    maskEroded.push(mE);
    maskRaw.push(mR);
    premulR.push(pr);
    premulG.push(pg);
    premulB.push(pb);
    frameR.push(fr);
    frameG.push(fg);
    frameB.push(fb);
    frameCov.push(fc);
  }

  const longC = Math.max(cw, ch);
  const candidateSigmas = [0.6, 1.0, 1.6, 2.5, 4.0, 6.0, 9.0, 13.0, 19.0, 27.0, 38.0]
    .filter((s) => s <= longC * 0.14);

  const blurCache = new Map<string, { a: Float32Array; r: Float32Array; g: Float32Array; b: Float32Array }>();
  const getBlurred = (j: number, sigma: number) => {
    const key = `${j}:${sigma.toFixed(2)}`;
    const hit = blurCache.get(key);
    if (hit) return hit;
    const val = {
      a: gaussianBlurPlane({ width: cw, height: ch, data: maskEroded[j]! }, sigma).data,
      r: gaussianBlurPlane({ width: cw, height: ch, data: premulR[j]! }, sigma).data,
      g: gaussianBlurPlane({ width: cw, height: ch, data: premulG[j]! }, sigma).data,
      b: gaussianBlurPlane({ width: cw, height: ch, data: premulB[j]! }, sigma).data,
    };
    blurCache.set(key, val);
    return val;
  };

  const proxCache = maskEroded.map((m) => (
    gaussianBlurPlane({ width: cw, height: ch, data: m }, Math.max(5, longC * 0.035)).data
  ));

  const invGain: Float32Array[] = Array.from({ length: count }, () => new Float32Array(cn).fill(1));
  const invOffR: Float32Array[] = Array.from({ length: count }, () => new Float32Array(cn));
  const invOffG: Float32Array[] = Array.from({ length: count }, () => new Float32Array(cn));
  const invOffB: Float32Array[] = Array.from({ length: count }, () => new Float32Array(cn));
  // Mark cells strictly inside an in-front object's eroded interior so stray interior noise never inverts to black.
  const frontInterior: Uint8Array[] = Array.from({ length: count }, () => new Uint8Array(cn));

  for (let k0 = 0; k0 < count; k0 += 1) {
    const fronts = ord.frontToBack.filter((j) => j !== k0 && ord.isFront(j, k0));
    if (fronts.length === 0) continue;
    const fInt = frontInterior[k0]!;
    for (const j of fronts) {
      const mJ = maskEroded[j]!;
      for (let ci = 0; ci < cn; ci += 1) if (mJ[ci]! > 0.5) fInt[ci] = 1;
    }

    const curR = frameR[k0]!.slice();
    const curG = frameG[k0]!.slice();
    const curB = frameB[k0]!.slice();
    const m0 = maskRaw[k0]!;
    const cov0 = frameCov[k0]!;
    const gArr = invGain[k0]!;
    const oR = invOffR[k0]!;
    const oG = invOffG[k0]!;
    const oB = invOffB[k0]!;

    for (const j of fronts) {
      const refR = frameR[j]!;
      const refG = frameG[j]!;
      const refB = frameB[j]!;
      const refCov = frameCov[j]!;
      const otherFronts = fronts.filter((o) => o !== j);

      const evalSigma = (sigma: number) => {
        const bl = getBlurred(j, sigma);
        let baseErr = 0;
        let num = 0;
        let den = 0;
        let countN = 0;
        for (let ci = 0; ci < cn; ci += 1) {
          if (m0[ci]! < 0.7 || cov0[ci]! < 0.85 || refCov[ci]! < 0.85) continue;
          const a = bl.a[ci]!;
          if (a < 0.02 || a > 0.58) continue;
          let otherNear = false;
          for (const o of otherFronts) {
            if (proxCache[o]![ci]! > 0.12) {
              otherNear = true;
              break;
            }
          }
          if (otherNear) continue;

          const dr = curR[ci]! - refR[ci]!;
          const dg = curG[ci]! - refG[ci]!;
          const db = curB[ci]! - refB[ci]!;
          const pr = bl.r[ci]! - a * refR[ci]!;
          const pg = bl.g[ci]! - a * refG[ci]!;
          const pb = bl.b[ci]! - a * refB[ci]!;
          baseErr += dr * dr + dg * dg + db * db;
          num += dr * pr + dg * pg + db * pb;
          den += pr * pr + pg * pg + pb * pb;
          countN += 1;
        }
        if (countN < 16 || den < 1e-4) return { err: Infinity, baseErr, gainS: 0 };
        const gainS = Math.max(0, Math.min(1.05, num / den));
        return { err: baseErr - 2 * gainS * num + gainS * gainS * den, baseErr, gainS };
      };

      let bestSig = 0;
      let bestRatio = 1.0;
      let bestGain = 0;
      for (const sig of candidateSigmas) {
        const res = evalSigma(sig);
        if (res.baseErr > 1e-4 && res.gainS > 0.35) {
          const ratio = res.err / res.baseErr;
          if (ratio < bestRatio) {
            bestRatio = ratio;
            bestSig = sig;
            bestGain = res.gainS;
          }
        }
      }
      if (bestSig === 0 || bestRatio > 0.82) continue;

      for (const mult of [0.78, 0.90, 1.10, 1.25]) {
        const sig = bestSig * mult;
        if (sig < 0.45 || sig > longC * 0.16) continue;
        const res = evalSigma(sig);
        if (res.baseErr > 1e-4 && res.gainS > 0.35) {
          const ratio = res.err / res.baseErr;
          if (ratio < bestRatio) {
            bestRatio = ratio;
            bestSig = sig;
            bestGain = res.gainS;
          }
        }
      }

      const strength = Math.max(0, Math.min(1.0, bestGain));
      const bl = getBlurred(j, bestSig);
      for (let ci = 0; ci < cn; ci += 1) {
        const a = Math.min(0.66, bl.a[ci]! * strength);
        if (a <= 1e-4) continue;
        const fr = bl.r[ci]! * strength;
        const fg = bl.g[ci]! * strength;
        const fb = bl.b[ci]! * strength;
        const inv = 1 / (1 - a);
        curR[ci] = (curR[ci]! - fr) * inv;
        curG[ci] = (curG[ci]! - fg) * inv;
        curB[ci] = (curB[ci]! - fb) * inv;
        gArr[ci] = gArr[ci]! * inv;
        oR[ci] = (oR[ci]! + fr) * inv;
        oG[ci] = (oG[ci]! + fg) * inv;
        oB[ci] = (oB[ci]! + fb) * inv;
      }
    }
  }

  for (let y = 0; y < h; y += 1) {
    const fy0 = (y + 0.5) / scale - 0.5;
    const cy0 = Math.max(0, Math.min(ch - 1, Math.floor(fy0)));
    const cy1 = Math.min(ch - 1, cy0 + 1);
    const fy = Math.max(0, Math.min(1, fy0 - cy0));
    const r0 = cy0 * cw;
    const r1 = cy1 * cw;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = row + x;
      const k0 = dom[p]!;
      if (k0 < 0) continue;
      const gArr = invGain[k0]!;
      const fx0 = (x + 0.5) / scale - 0.5;
      const cx0 = Math.max(0, Math.min(cw - 1, Math.floor(fx0)));
      const cx1 = Math.min(cw - 1, cx0 + 1);
      const fx = Math.max(0, Math.min(1, fx0 - cx0));
      const c00 = r0 + cx0;
      const c10 = r0 + cx1;
      const c01 = r1 + cx0;
      const c11 = r1 + cx1;
      // Skip stray `dom = k0` pixels sitting strictly inside an in-front object's eroded interior.
      const fInt = frontInterior[k0]!;
      if (fInt[Math.min(ch - 1, Math.floor((y + 0.5) / scale)) * cw + Math.min(cw - 1, Math.floor((x + 0.5) / scale))]) continue;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const g = gArr[c00]! * w00 + gArr[c10]! * w10 + gArr[c01]! * w01 + gArr[c11]! * w11;
      if (g <= 1.0005) continue;
      const oR = invOffR[k0]!;
      const oG = invOffG[k0]!;
      const oB = invOffB[k0]!;
      const offR = oR[c00]! * w00 + oR[c10]! * w10 + oR[c01]! * w01 + oR[c11]! * w11;
      const offG = oG[c00]! * w00 + oG[c10]! * w10 + oG[c01]! * w01 + oG[c11]! * w11;
      const offB = oB[c00]! * w00 + oB[c10]! * w10 + oB[c01]! * w01 + oB[c11]! * w11;
      linR[p] = Math.max(0, Math.min(1, g * linR[p]! - offR));
      linG[p] = Math.max(0, Math.min(1, g * linG[p]! - offG));
      linB[p] = Math.max(0, Math.min(1, g * linB[p]! - offB));
    }
  }
}

/**
 * Pass 1: streaming sharpness argmax + foreground moat reclamation. Scoped so `best` (4 B/px)
 * is eligible for GC before allocating Pass 2's guided-filter planes (keeping peak <= 38 B/px).
 */
function selectFocusWinners(
  images: readonly RgbaImage[],
  datas: readonly Uint8ClampedArray[],
): {
  readonly winner: Int8Array;
  readonly cand: Uint8Array;
  readonly guide: Uint8Array;
  readonly anyForced: boolean;
  readonly anyPartialAlpha: boolean;
} {
  const { width: w, height: h } = images[0]!;
  const n = w * h;
  const count = images.length;

  const best = new Float32Array(n).fill(-Infinity);
  const winner = new Int8Array(n).fill(-1);
  const cand = new Uint8Array(n);
  let anyPartialAlpha = false;

  for (let k = 0; k < count; k += 1) {
    const sharp = fineLocalSharpness(images[k]!);
    const d = datas[k]!;
    for (let p = 0, a = 3; p < n; p += 1, a += 4) {
      const ak = d[a]!;
      if (ak === 0) continue;
      if (ak < 255) anyPartialAlpha = true;
      cand[p] = cand[p]! + 1;
      const s = sharp[p]!;
      if (best[p] === -Infinity || s > best[p]! + SHARPNESS_TIE_EPS) {
        best[p] = s;
        winner[p] = k;
      }
    }
  }

  const ord = inferOcclusionOrder(datas, winner, w, h);
  cleanWinnerMoat(datas, winner, cand, w, h, ord);
  despikeWinner(datas, winner, cand, w, h);

  const guide = new Uint8Array(n);
  let anyForced = false;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (cand[p] === 1) anyForced = true;
    const k = winner[p]!;
    if (k < 0) continue;
    const d = datas[k]!;
    guide[p] = (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]! + 0.5) | 0;
  }

  return { winner, cand, guide, anyForced, anyPartialAlpha };
}

/**
 * Pass 2: streaming edge-preserving guided-filter composite in linear light (<= 38 B/px peak).
 * Excludes forced alignment-hole pixels (`cand < 2`) from both passes of the guided filter so
 * warped transparent borders never distort adjacent contested weights.
 */
function guidedComposite(images: readonly RgbaImage[], datas: readonly Uint8ClampedArray[]): {
  readonly linR: Float32Array;
  readonly linG: Float32Array;
  readonly linB: Float32Array;
  readonly outA: Float32Array | null;
  readonly dom: Int8Array;
} {
  const { width: w, height: h } = images[0]!;
  const n = w * h;
  const count = images.length;
  const { winner, cand, guide, anyForced, anyPartialAlpha } = selectFocusWinners(images, datas);

  const line = new Float32Array(Math.max(w, h));
  const meanI = new Float32Array(n);
  const invDen = new Float32Array(n);
  const s1 = new Float32Array(n);
  const s2 = new Float32Array(n);
  // Quantized exact window cover (`0..25` for `GUIDED_RADIUS = 2`), 1 B/px instead of 4 B/px.
  const winArea = (2 * GUIDED_RADIUS + 1) * (2 * GUIDED_RADIUS + 1);
  let contestedCover: Uint8Array | null = null;

  if (!anyForced) {
    for (let i = 0; i < n; i += 1) meanI[i] = guide[i]! * INV_255;
    boxBlurInPlace(meanI, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      const g = guide[i]! * INV_255;
      invDen[i] = g * g;
    }
    boxBlurInPlace(invDen, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      const variance = invDen[i]! - meanI[i]! * meanI[i]!;
      invDen[i] = 1 / ((variance > 0 ? variance : 0) + GUIDED_EPS);
    }
  } else {
    for (let i = 0; i < n; i += 1) s1[i] = cand[i]! >= 2 ? 1 : 0;
    boxBlurInPlace(s1, line, w, h, GUIDED_RADIUS);
    contestedCover = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) contestedCover[i] = Math.round(s1[i]! * winArea);

    for (let i = 0; i < n; i += 1) meanI[i] = cand[i]! >= 2 ? guide[i]! * INV_255 : 0;
    boxBlurInPlace(meanI, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      const c = contestedCover[i]!;
      meanI[i] = c > 0 ? (meanI[i]! * winArea) / c : guide[i]! * INV_255;
    }

    for (let i = 0; i < n; i += 1) {
      const g = guide[i]! * INV_255;
      invDen[i] = cand[i]! >= 2 ? g * g : 0;
    }
    boxBlurInPlace(invDen, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      const c = contestedCover[i]!;
      const g = guide[i]! * INV_255;
      const meanII = c > 0 ? (invDen[i]! * winArea) / c : g * g;
      const variance = meanII - meanI[i]! * meanI[i]!;
      invDen[i] = 1 / ((variance > 0 ? variance : 0) + GUIDED_EPS);
    }
  }

  const linR = new Float32Array(n);
  const linG = new Float32Array(n);
  const linB = new Float32Array(n);
  const outA = anyPartialAlpha ? new Float32Array(n) : null;
  const wSum = new Float32Array(n);
  const dom = new Int8Array(n).fill(-1);
  const domW = new Uint8Array(n);

  for (let k = 0; k < count; k += 1) {
    if (contestedCover === null) {
      for (let p = 0; p < n; p += 1) {
        if (winner[p] === k) {
          s1[p] = 1;
          s2[p] = guide[p]! * INV_255;
        } else {
          s1[p] = 0;
          s2[p] = 0;
        }
      }
      boxBlurInPlace(s1, line, w, h, GUIDED_RADIUS);
      boxBlurInPlace(s2, line, w, h, GUIDED_RADIUS);
      for (let i = 0; i < n; i += 1) {
        const mp = s1[i]!;
        const ai = (s2[i]! - meanI[i]! * mp) * invDen[i]!;
        s1[i] = ai;
        s2[i] = mp - ai * meanI[i]!;
      }
      boxBlurInPlace(s1, line, w, h, GUIDED_RADIUS);
      boxBlurInPlace(s2, line, w, h, GUIDED_RADIUS);
    } else {
      for (let p = 0; p < n; p += 1) {
        if (winner[p] === k && cand[p]! >= 2) {
          s1[p] = 1;
          s2[p] = guide[p]! * INV_255;
        } else {
          s1[p] = 0;
          s2[p] = 0;
        }
      }
      boxBlurInPlace(s1, line, w, h, GUIDED_RADIUS);
      boxBlurInPlace(s2, line, w, h, GUIDED_RADIUS);
      for (let i = 0; i < n; i += 1) {
        // Zero forced pixels (`cand < 2`) before the second blur so its support matches `contestedCover`.
        const c = contestedCover[i]!;
        if (cand[i]! >= 2 && c > 0) {
          const invC = winArea / c;
          const mp = s1[i]! * invC;
          const mIp = s2[i]! * invC;
          const ai = (mIp - meanI[i]! * mp) * invDen[i]!;
          s1[i] = ai;
          s2[i] = mp - ai * meanI[i]!;
        } else {
          s1[i] = 0;
          s2[i] = 0;
        }
      }
      boxBlurInPlace(s1, line, w, h, GUIDED_RADIUS);
      boxBlurInPlace(s2, line, w, h, GUIDED_RADIUS);
      for (let i = 0; i < n; i += 1) {
        const c = contestedCover[i]!;
        if (c > 0) {
          const invC = winArea / c;
          s1[i] = s1[i]! * invC;
          s2[i] = s2[i]! * invC;
        }
      }
    }

    const d = datas[k]!;
    for (let p = 0, i = 0; p < n; p += 1, i += 4) {
      const ak = d[i + 3]!;
      if (ak === 0) continue;
      let v: number;
      if (cand[p] === 1) {
        v = winner[p] === k ? 1 : 0;
      } else {
        const raw = s1[p]! * (guide[p]! * INV_255) + s2[p]!;
        v = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      }
      const wt = v * (ak * INV_255);
      if (wt <= 0) continue;
      wSum[p] = wSum[p]! + wt;
      const qW = (wt * 255 + 0.5) | 0;
      if (qW > domW[p]! || dom[p] === -1) {
        domW[p] = qW;
        dom[p] = k;
      }
      linR[p] = linR[p]! + wt * SRGB_TO_LIN[d[i]!]!;
      linG[p] = linG[p]! + wt * SRGB_TO_LIN[d[i + 1]!]!;
      linB[p] = linB[p]! + wt * SRGB_TO_LIN[d[i + 2]!]!;
      if (outA) outA[p] = outA[p]! + wt * ak;
    }
  }

  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const ws = wSum[p]!;
    if (ws > 1e-6) {
      const inv = 1 / ws;
      linR[p] = linR[p]! * inv;
      linG[p] = linG[p]! * inv;
      linB[p] = linB[p]! * inv;
      if (outA) outA[p] = outA[p]! * inv;
    } else if (winner[p]! >= 0) {
      const k = winner[p]!;
      const d = datas[k]!;
      dom[p] = k;
      linR[p] = SRGB_TO_LIN[d[i]!]!;
      linG[p] = SRGB_TO_LIN[d[i + 1]!]!;
      linB[p] = SRGB_TO_LIN[d[i + 2]!]!;
      if (outA) outA[p] = d[i + 3]!;
    }
  }

  return { linR, linG, linB, outA, dom };
}

/**
 * Stack 2–8 aligned, document-sized frames into one all-in-focus image.
 *
 * Inputs are assumed already aligned (see `alignFocusStackChained` for focus-breathing
 * registration). Throws `MergeInputError` on a bad input set.
 */
export function focusStack(images: readonly RgbaImage[]): RgbaImage {
  assertMergeInputs(images);

  const { width: w, height: h } = images[0]!;
  const n = w * h;
  const datas = images.map((im) => im.data);

  // Pass 1 & 2: fine local sharpness + moat cleanup + streaming edge-preserving guided composite.
  const { linR, linG, linB, outA, dom } = guidedComposite(images, datas);

  // Pass 3: invert depth-ordered foreground bokeh veils from sharp background regions.
  uncompositeBokehVeils(datas, dom, linR, linG, linB, w, h);

  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (dom[p]! < 0) continue;
    out[i] = linToSrgbByte(linR[p]!);
    out[i + 1] = linToSrgbByte(linG[p]!);
    out[i + 2] = linToSrgbByte(linB[p]!);
    out[i + 3] = outA ? Math.max(0, Math.min(255, (outA[p]! + 0.5) | 0)) : 255;
  }

  return { width: w, height: h, data: out };
}
