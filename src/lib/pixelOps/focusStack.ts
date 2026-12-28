/**
 * Focus Stacking — combine a focus bracket into one frame that is sharp everywhere.
 *
 * Macro and product photography routinely cannot get the whole subject inside one depth of
 * field, so the shot is taken as a series with the focal plane stepped through the subject.
 * Focus stacking asks, per pixel, *which frame is in focus here*, and assembles the answer.
 *
 * To avoid the wide bokeh halos that Laplacian-pyramid blending creates around depth edges
 * (where an out-of-focus foreground bleeds across a sharp background), `focusStack` scores
 * fine local sharpness (`sqrt(G_{1.1}(LoG_{1.0}^2))`), filters the binary winner map with an
 * edge-preserving guided filter in streaming memory, composites in linear light, and peels
 * depth-ordered foreground bokeh veils from background layers using matched-scale frame
 * differences (GIMP_ALGORITHMS.md §8.2, amended by ADR draft-neon193).
 *
 * Pure, deterministic, no GPU.
 *
 * This module is heavy and MUST stay dynamically imported at its call site — it is not part
 * of the entry chunk and `scripts/check-bundle-budget.ts` enforces that.
 */

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import {
  assertMergeInputs,
  gaussianBlurPlane,
  laplacian3x3,
  visibleLumaPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

/** Pre-blur that turns the Laplacian into a Laplacian-of-Gaussian (noise rejection). */
export const FOCUS_SHARPNESS_SIGMA = 2;

/** Smoothing applied to the binary winner map for soft pyramid weights (`focusStackWeights`). */
export const FOCUS_DECISION_SIGMA = 4;

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));
const LIN_LUT_SIZE = 8192;
const LIN_TO_SRGB = Uint8Array.from({ length: LIN_LUT_SIZE + 1 }, (_, i) =>
  Math.round(linearToSrgbChannel(i / LIN_LUT_SIZE) * 255));

const FINE_LOG_SIGMA = 1.0;
const FINE_POOL_SIGMA = 1.1;
const GUIDED_RADIUS = 2;
const GUIDED_EPS = 0.00025;
/** Tie-breaking margin larger than WASM-vs-JS float32 rounding so identical pixels stay deterministic. */
const SHARPNESS_TIE_EPS = 1e-5;

function linToSrgbByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return LIN_TO_SRGB[(v * LIN_LUT_SIZE + 0.5) | 0]!;
}

/** `|LoG(gray)|` — the per-pixel sharpness response of one frame (GIMP_ALGORITHMS.md §8.2). */
export function focusSharpness(image: RgbaImage): Float32Array {
  const response = laplacian3x3(gaussianBlurPlane(visibleLumaPlane(image), FOCUS_SHARPNESS_SIGMA)).data;

  for (let p = 0; p < response.length; p += 1) {
    response[p] = Math.abs(response[p]!);
  }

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
  // `1` where at least two frames have a pixel (a real vote), `0` where one or none does.
  const contested = new Float32Array(pixelCount);
  let anyForced = false;

  const datas = images.map((image) => image.data);
  const count = images.length;

  for (let p = 0, iAlpha = 3; p < pixelCount; p += 1, iAlpha += 4) {
    let winner = -1;
    let best = -Infinity;
    let candidates = 0;

    for (let k = 0; k < count; k += 1) {
      // A transparent pixel has no detail to contribute and cannot win the argmax.
      if (datas[k]![iAlpha] === 0) {
        continue;
      }

      candidates += 1;
      const score = sharpness[k]![p]!;

      if (score > best) {
        best = score;
        winner = k;
      }
    }

    if (winner >= 0) {
      decisions[winner]![p] = 1;
    }

    if (candidates >= 2) contested[p] = 1;
    else if (candidates === 1) anyForced = true;
  }

  // Where only one frame has pixels (an alignment hole in the others) the choice is forced,
  // not a sharpness vote. Smoothing it like a vote would spread that frame's weight several
  // pixels into the contested area and soften the frame that is in focus there, so the
  // decision blur is normalized over contested pixels only and forced pixels keep their
  // hard choice. Without forced pixels this is skipped and the plain blur is unchanged.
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

    // §8.4: alpha multiplies the weight. Re-applied after smoothing so a soft winner map
    // cannot bleed one frame's weight into a region where that frame has no pixels.
    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      smoothed[p] = smoothed[p]! * (source[i]! / 255);
    }

    return smoothed;
  });
}

/**
 * Separable O(N) in-place box filter using only a 1-D scanline scratch buffer (`max(w, h)`).
 * Eliminates the extra full-frame temp plane (96 MB at 24 MP) and keeps passes cache-hot.
 */
function boxBlurInPlace(
  buf: Float32Array,
  line: Float32Array,
  w: number,
  h: number,
  r: number,
): void {
  if (r <= 0) return;
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) line[x] = buf[row + x]!;
    let acc = line[0]! * (r + 1);
    for (let x = 1; x <= r; x += 1) acc += line[x < w ? x : w - 1]!;
    for (let x = 0; x < w; x += 1) {
      buf[row + x] = acc * inv;
      const xAdd = x + r + 1 < w ? x + r + 1 : w - 1;
      const xSub = x - r > 0 ? x - r : 0;
      acc += line[xAdd]! - line[xSub]!;
    }
  }
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) line[y] = buf[y * w + x]!;
    let acc = line[0]! * (r + 1);
    for (let y = 1; y <= r; y += 1) acc += line[y < h ? y : h - 1]!;
    for (let y = 0; y < h; y += 1) {
      buf[y * w + x] = acc * inv;
      const yAdd = y + r + 1 < h ? y + r + 1 : h - 1;
      const ySub = y - r > 0 ? y - r : 0;
      acc += line[yAdd]! - line[ySub]!;
    }
  }
}

function boxBlurAlloc(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const dst = src.slice();
  boxBlurInPlace(dst, new Float32Array(Math.max(w, h)), w, h, r);
  return dst;
}

/**
 * Fine-scale local energy sharpness: squaring `LoG(sigma=1.0)` and pooling with `sigma=1.1`
 * bridges the 1-px LoG zero-crossing on crisp edges while suppressing wide out-of-focus
 * bokeh skirts by ~8–10x relative to sharp background texture.
 */
function fineLocalSharpness(image: RgbaImage): Float32Array {
  const luma = visibleLumaPlane(image);
  const lap = laplacian3x3(gaussianBlurPlane(luma, FINE_LOG_SIGMA)).data;
  for (let i = 0; i < lap.length; i += 1) {
    const v = lap[i]!;
    lap[i] = v * v;
  }
  const pooled = gaussianBlurPlane({ width: luma.width, height: luma.height, data: lap }, FINE_POOL_SIGMA).data;
  for (let i = 0; i < pooled.length; i += 1) {
    pooled[i] = Math.sqrt(pooled[i]! > 0 ? pooled[i]! : 0);
  }
  return pooled;
}

/**
 * Infers which focus frames are optically in front of others directly from `dom` transitions.
 *
 * Sharpness pooling extends a high-contrast foreground silhouette 2–3 px onto its background
 * side, so at the exact `dom` transition between foreground `a` and background `b`, the
 * foreground frame is already sitting in defocused background (small local step `da`) while
 * the background frame holds sharp background detail + bokeh slope (larger local step `db`).
 * Aggregating `(db - da) / (da + db + 0.005)` across verified transitions robustly recovers
 * the near-to-far order without assuming whether the stack was shot near-first or far-first.
 */
function inferOcclusionOrder(
  datas: readonly Uint8ClampedArray[],
  dom: Int8Array,
  w: number,
  h: number,
): (k1: number, k0: number) => boolean {
  const count = datas.length;
  const votes = new Float32Array(count * count);
  const totals = new Float32Array(count * count);
  const edgeSpan = Math.max(1, Math.min(3, Math.round(Math.max(w, h) / 1400)));
  const pad = Math.max(6, Math.round(Math.max(w, h) * 0.004));
  if (w <= pad * 2 + 4 || h <= pad * 2 + 4) return () => false;

  const linLuma = (data: Uint8ClampedArray, p: number): number => {
    const i = p * 4;
    return 0.2126 * SRGB_TO_LIN[data[i]!]! + 0.7152 * SRGB_TO_LIN[data[i + 1]!]! + 0.0722 * SRGB_TO_LIN[data[i + 2]!]!;
  };

  const voteAt = (a: number, b: number, pPadA: number, pPadB: number, p1: number, p2: number): void => {
    const dA = datas[a]!;
    const dB = datas[b]!;
    // Never inspect RGB of transparent pixels (alignment holes).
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

  return (k1: number, k0: number): boolean => {
    if (monoScore > 0.06) return k1 < k0;
    if (monoScore < -0.06) return k1 > k0;
    const t = totals[k1 * count + k0]!;
    if (t > 0.1 && Math.abs(votes[k1 * count + k0]! / t) > 0.08) return votes[k1 * count + k0]! > 0;
    return ranks[k1]! > ranks[k0]! + 0.05;
  };
}

/**
 * Peels out-of-focus foreground bokeh veils from sharp background layers in linear light.
 *
 * When a foreground object sharp in `k1` lies in front of a background sharp in `k0`, `k0`
 * carries an optical premultiplied-alpha veil `alpha * (FG - BG)` over the background near
 * `k1`'s silhouette, whereas `k1` has `alpha = 0` outside its sharp edge and holds clean
 * low-frequency background color. Measuring `M_{k0}(I_{k0}) - M_{k0}(I_{k1})` strictly inside
 * `dom === k0` at a matched coarse scale, projecting onto `k1`'s local rim contrast, and
 * subtracting only the verified smooth veil leaves all foregrounds untouched and preserves
 * fine background texture.
 */
function subtractBokehVeils(
  datas: readonly Uint8ClampedArray[],
  dom: Int8Array,
  linR: Float32Array,
  linG: Float32Array,
  linB: Float32Array,
  w: number,
  h: number,
): void {
  const count = datas.length;
  const isFront = inferOcclusionOrder(datas, dom, w, h);

  const scale = Math.max(1, Math.round(Math.max(w, h) / 640));
  const cw = Math.max(4, Math.ceil(w / scale));
  const ch = Math.max(4, Math.ceil(h / scale));
  if (cw < 8 || ch < 8) return;
  const cn = cw * ch;

  const rBokeh = Math.max(12, Math.min(26, Math.round(Math.max(cw, ch) * 0.036)));
  const rEdge = Math.max(7, Math.min(10, Math.round(Math.max(cw, ch) * 0.011)));
  const rMatch = 1;

  const maskC: Float32Array[] = [];
  const nearW: Float32Array[] = [];
  const edgeR: Float32Array[] = [];
  const edgeG: Float32Array[] = [];
  const edgeB: Float32Array[] = [];

  for (let k = 0; k < count; k += 1) {
    const m = new Float32Array(cn);
    const sr = new Float32Array(cn);
    const sg = new Float32Array(cn);
    const sb = new Float32Array(cn);
    const d = datas[k]!;
    for (let cy = 0; cy < ch; cy += 1) {
      const y0 = cy * scale;
      const y1 = Math.min(h, y0 + scale);
      for (let cx = 0; cx < cw; cx += 1) {
        const x0 = cx * scale;
        const x1 = Math.min(w, x0 + scale);
        let sw = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let y = y0; y < y1; y += 1) {
          const row = y * w;
          for (let x = x0; x < x1; x += 1) {
            const p = row + x;
            if (dom[p] !== k) continue;
            const i = p * 4;
            if (d[i + 3] === 0) continue;
            sw += 1;
            r += SRGB_TO_LIN[d[i]!]!;
            g += SRGB_TO_LIN[d[i + 1]!]!;
            b += SRGB_TO_LIN[d[i + 2]!]!;
          }
        }
        const inv = 1 / ((y1 - y0) * (x1 - x0));
        const ci = cy * cw + cx;
        m[ci] = sw * inv;
        sr[ci] = r * inv;
        sg[ci] = g * inv;
        sb[ci] = b * inv;
      }
    }
    maskC.push(m);
    const nw = boxBlurAlloc(boxBlurAlloc(m, cw, ch, rBokeh), cw, ch, rBokeh);
    nearW.push(nw);
    const ew = boxBlurAlloc(boxBlurAlloc(m, cw, ch, rEdge), cw, ch, rEdge);
    const er = boxBlurAlloc(boxBlurAlloc(sr, cw, ch, rEdge), cw, ch, rEdge);
    const eg = boxBlurAlloc(boxBlurAlloc(sg, cw, ch, rEdge), cw, ch, rEdge);
    const eb = boxBlurAlloc(boxBlurAlloc(sb, cw, ch, rEdge), cw, ch, rEdge);
    const br = boxBlurAlloc(boxBlurAlloc(sr, cw, ch, rBokeh), cw, ch, rBokeh);
    const bg = boxBlurAlloc(boxBlurAlloc(sg, cw, ch, rBokeh), cw, ch, rBokeh);
    const bb = boxBlurAlloc(boxBlurAlloc(sb, cw, ch, rBokeh), cw, ch, rBokeh);
    for (let i = 0; i < cn; i += 1) {
      if (ew[i]! > 1e-4) {
        const inv = 1 / ew[i]!;
        er[i] = er[i]! * inv;
        eg[i] = eg[i]! * inv;
        eb[i] = eb[i]! * inv;
      } else if (nw[i]! > 1e-4) {
        // Beyond the tight local rim radius, fall back to the wider bokeh-skirt foreground color.
        const inv = 1 / nw[i]!;
        er[i] = br[i]! * inv;
        eg[i] = bg[i]! * inv;
        eb[i] = bb[i]! * inv;
      } else {
        er[i] = 0;
        eg[i] = 0;
        eb[i] = 0;
      }
    }
    edgeR.push(er);
    edgeG.push(eg);
    edgeB.push(eb);
  }

  const veilR = Array.from({ length: count }, () => new Float32Array(cn));
  const veilG = Array.from({ length: count }, () => new Float32Array(cn));
  const veilB = Array.from({ length: count }, () => new Float32Array(cn));
  const veilValid = Array.from({ length: count }, () => new Float32Array(cn));

  for (let k0 = 0; k0 < count; k0 += 1) {
    const frontFrames: number[] = [];
    for (let k1 = 0; k1 < count; k1 += 1) {
      if (k1 !== k0 && isFront(k1, k0)) frontFrames.push(k1);
    }
    if (frontFrames.length === 0) continue;

    const m0 = maskC[k0]!;
    const sm0 = boxBlurAlloc(m0, cw, ch, rMatch);
    veilValid[k0]!.set(sm0);

    const needed = [k0, ...frontFrames];
    const avgR = new Map<number, Float32Array>();
    const avgG = new Map<number, Float32Array>();
    const avgB = new Map<number, Float32Array>();
    const avgCov = new Map<number, Float32Array>();

    for (const k of needed) {
      const pm = new Float32Array(cn);
      const pr = new Float32Array(cn);
      const pg = new Float32Array(cn);
      const pb = new Float32Array(cn);
      const d = datas[k]!;
      for (let cy = 0; cy < ch; cy += 1) {
        const y0 = cy * scale;
        const y1 = Math.min(h, y0 + scale);
        for (let cx = 0; cx < cw; cx += 1) {
          const ci = cy * cw + cx;
          if (m0[ci]! <= 0) continue;
          const x0 = cx * scale;
          const x1 = Math.min(w, x0 + scale);
          let sw = 0;
          let r = 0;
          let g = 0;
          let b = 0;
          for (let y = y0; y < y1; y += 1) {
            const row = y * w;
            for (let x = x0; x < x1; x += 1) {
              const p = row + x;
              if (dom[p] !== k0) continue;
              const i = p * 4;
              // Never sample RGB from transparent holes in `k`.
              if (d[i + 3] === 0) continue;
              sw += 1;
              r += SRGB_TO_LIN[d[i]!]!;
              g += SRGB_TO_LIN[d[i + 1]!]!;
              b += SRGB_TO_LIN[d[i + 2]!]!;
            }
          }
          const inv = 1 / ((y1 - y0) * (x1 - x0));
          pm[ci] = sw * inv;
          pr[ci] = r * inv;
          pg[ci] = g * inv;
          pb[ci] = b * inv;
        }
      }
      const sm = boxBlurAlloc(pm, cw, ch, rMatch);
      const sr = boxBlurAlloc(pr, cw, ch, rMatch);
      const sg = boxBlurAlloc(pg, cw, ch, rMatch);
      const sb = boxBlurAlloc(pb, cw, ch, rMatch);
      for (let i = 0; i < cn; i += 1) {
        const inv = sm[i]! > 1e-4 ? 1 / sm[i]! : 0;
        sr[i] = sr[i]! * inv;
        sg[i] = sg[i]! * inv;
        sb[i] = sb[i]! * inv;
      }
      avgR.set(k, sr);
      avgG.set(k, sg);
      avgB.set(k, sb);
      avgCov.set(k, sm);
    }

    const vR = veilR[k0]!;
    const vG = veilG[k0]!;
    const vB = veilB[k0]!;
    const a0r = avgR.get(k0)!;
    const a0g = avgG.get(k0)!;
    const a0b = avgB.get(k0)!;

    for (let ci = 0; ci < cn; ci += 1) {
      if (sm0[ci]! < 1e-3) continue;
      let curR = a0r[ci]!;
      let curG = a0g[ci]!;
      let curB = a0b[ci]!;
      let totR = 0;
      let totG = 0;
      let totB = 0;

      // Peel independent foreground veils along each nearby occluder's local rim direction.
      for (const k1 of frontFrames) {
        const prox = nearW[k1]![ci]!;
        if (prox < 0.004) continue;
        // Require frame `k1` to be genuinely opaque over this cell before comparing colors.
        if (avgCov.get(k1)![ci]! < sm0[ci]! * 0.85) continue;
        const m1r = avgR.get(k1)![ci]!;
        const m1g = avgG.get(k1)![ci]!;
        const m1b = avgB.get(k1)![ci]!;
        const dr = curR - m1r;
        const dg = curG - m1g;
        const db = curB - m1b;
        const ur = edgeR[k1]![ci]! - m1r;
        const ug = edgeG[k1]![ci]! - m1g;
        const ub = edgeB[k1]![ci]! - m1b;
        const v2 = dr * dr + dg * dg + db * db;
        const u2 = ur * ur + ug * ug + ub * ub;
        if (v2 < 1e-5 || u2 < 0.0005) continue;
        const dot = dr * ur + dg * ug + db * ub;
        if (dot <= 0) continue;
        const alpha = dot / u2;
        if (alpha >= 0.90) continue;
        const cos2 = (dot * dot) / (v2 * u2);
        const angGate = Math.max(0, Math.min(1, (cos2 - 0.18) / 0.34));
        const proxGate = Math.min(1, (prox - 0.004) / 0.028);
        const gamma = angGate * proxGate;
        if (gamma <= 0) continue;
        const pr = gamma * alpha * ur;
        const pg = gamma * alpha * ug;
        const pb = gamma * alpha * ub;
        totR += pr;
        totG += pg;
        totB += pb;
        curR -= pr;
        curG -= pg;
        curB -= pb;
      }

      vR[ci] = totR;
      vG[ci] = totG;
      vB[ci] = totB;
    }

    // Masked 1-cell smoothing strictly inside `sm0 > 1e-3` so silhouette edges never dilute.
    const vm = new Float32Array(cn);
    for (let i = 0; i < cn; i += 1) if (sm0[i]! > 1e-3) vm[i] = 1;
    const vms = boxBlurAlloc(vm, cw, ch, 1);
    const sVr = boxBlurAlloc(vR, cw, ch, 1);
    const sVg = boxBlurAlloc(vG, cw, ch, 1);
    const sVb = boxBlurAlloc(vB, cw, ch, 1);
    for (let i = 0; i < cn; i += 1) {
      if (sm0[i]! > 1e-3 && vms[i]! > 1e-4) {
        const inv = 1 / vms[i]!;
        vR[i] = sVr[i]! * inv;
        vG[i] = sVg[i]! * inv;
        vB[i] = sVb[i]! * inv;
      } else {
        vR[i] = 0;
        vG[i] = 0;
        vB[i] = 0;
      }
    }
  }

  for (let y = 0; y < h; y += 1) {
    const fy0 = (y + 0.5) / scale - 0.5;
    const cy0 = Math.max(0, Math.min(ch - 1, Math.floor(fy0)));
    const cy1 = Math.min(ch - 1, cy0 + 1);
    const fy = Math.max(0, Math.min(1, fy0 - cy0));
    const cRow0 = cy0 * cw;
    const cRow1 = cy1 * cw;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = row + x;
      const k0 = dom[p]!;
      if (k0 < 0) continue;
      const fx0 = (x + 0.5) / scale - 0.5;
      const cx0 = Math.max(0, Math.min(cw - 1, Math.floor(fx0)));
      const cx1 = Math.min(cw - 1, cx0 + 1);
      const fx = Math.max(0, Math.min(1, fx0 - cx0));
      const c00 = cRow0 + cx0;
      const c10 = cRow0 + cx1;
      const c01 = cRow1 + cx0;
      const c11 = cRow1 + cx1;
      const vv = veilValid[k0]!;
      const m00 = (1 - fx) * (1 - fy) * (vv[c00]! > 1e-3 ? 1 : 0);
      const m10 = fx * (1 - fy) * (vv[c10]! > 1e-3 ? 1 : 0);
      const m01 = (1 - fx) * fy * (vv[c01]! > 1e-3 ? 1 : 0);
      const m11 = fx * fy * (vv[c11]! > 1e-3 ? 1 : 0);
      const ms = m00 + m10 + m01 + m11;
      if (ms <= 0) continue;
      const invM = 1 / ms;
      const vr = veilR[k0]!;
      const vg = veilG[k0]!;
      const vb = veilB[k0]!;
      linR[p] = linR[p]! - (vr[c00]! * m00 + vr[c10]! * m10 + vr[c01]! * m01 + vr[c11]! * m11) * invM;
      linG[p] = linG[p]! - (vg[c00]! * m00 + vg[c10]! * m10 + vg[c01]! * m01 + vg[c11]! * m11) * invM;
      linB[p] = linB[p]! - (vb[c00]! * m00 + vb[c10]! * m10 + vb[c01]! * m01 + vb[c11]! * m11) * invM;
    }
  }
}

/**
 * Computes streaming fine sharpness winners and guided-filter linear-light composite in a
 * scoped helper so all temporary guided-filter planes are eligible for GC before veil peeling
 * and final sRGB output allocation.
 */
function guidedComposite(images: readonly RgbaImage[], datas: readonly Uint8ClampedArray[]): {
  readonly linR: Float32Array;
  readonly linG: Float32Array;
  readonly linB: Float32Array;
  readonly outA: Float32Array | null;
  readonly hasPixel: Uint8Array;
  readonly dom: Int8Array;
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

  // Reuse `best` as the luma guidance plane to keep 24 MP peak memory bounded.
  const guide = best;
  let anyForced = false;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (cand[p] === 1) anyForced = true;
    const k = winner[p]!;
    if (k < 0) {
      guide[p] = 0;
      continue;
    }
    const d = datas[k]!;
    guide[p] = (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!) / 255;
  }

  const line = new Float32Array(Math.max(w, h));
  const meanI = new Float32Array(n);
  const invDen = new Float32Array(n);
  let contestedCover: Float32Array | null = null;

  if (!anyForced) {
    meanI.set(guide);
    boxBlurInPlace(meanI, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) invDen[i] = guide[i]! * guide[i]!;
    boxBlurInPlace(invDen, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      const variance = invDen[i]! - meanI[i]! * meanI[i]!;
      invDen[i] = 1 / ((variance > 0 ? variance : 0) + GUIDED_EPS);
    }
  } else {
    // Exclude forced single-frame pixels (alignment holes) from the guided filter statistics
    // so a hole's forced owner cannot bleed weight into adjacent contested sharp regions.
    contestedCover = new Float32Array(n);
    for (let i = 0; i < n; i += 1) contestedCover[i] = cand[i]! >= 2 ? 1 : 0;
    boxBlurInPlace(contestedCover, line, w, h, GUIDED_RADIUS);

    for (let i = 0; i < n; i += 1) meanI[i] = cand[i]! >= 2 ? guide[i]! : 0;
    boxBlurInPlace(meanI, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      meanI[i] = contestedCover[i]! > 1e-6 ? meanI[i]! / contestedCover[i]! : guide[i]!;
    }

    for (let i = 0; i < n; i += 1) invDen[i] = cand[i]! >= 2 ? guide[i]! * guide[i]! : 0;
    boxBlurInPlace(invDen, line, w, h, GUIDED_RADIUS);
    for (let i = 0; i < n; i += 1) {
      const meanII = contestedCover[i]! > 1e-6 ? invDen[i]! / contestedCover[i]! : guide[i]! * guide[i]!;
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
  const domW = new Uint16Array(n);
  const s1 = new Float32Array(n);
  const s2 = new Float32Array(n);

  for (let k = 0; k < count; k += 1) {
    if (contestedCover === null) {
      for (let p = 0; p < n; p += 1) {
        if (winner[p] === k) {
          s1[p] = 1;
          s2[p] = guide[p]!;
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
          s2[p] = guide[p]!;
        } else {
          s1[p] = 0;
          s2[p] = 0;
        }
      }
      boxBlurInPlace(s1, line, w, h, GUIDED_RADIUS);
      boxBlurInPlace(s2, line, w, h, GUIDED_RADIUS);
      for (let i = 0; i < n; i += 1) {
        const cov = contestedCover[i]!;
        if (cov > 1e-6) {
          const mp = s1[i]! / cov;
          const mIp = s2[i]! / cov;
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
        const cov = contestedCover[i]!;
        if (cov > 1e-6) {
          s1[i] = s1[i]! / cov;
          s2[i] = s2[i]! / cov;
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
        const raw = s1[p]! * guide[p]! + s2[p]!;
        v = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      }
      const wt = v * (ak / 255);
      if (wt <= 0) continue;
      wSum[p] = wSum[p]! + wt;
      const qW = (wt * 65535 + 0.5) | 0;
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

  const hasPixel = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const ws = wSum[p]!;
    if (ws > 1e-6) {
      const inv = 1 / ws;
      linR[p] = linR[p]! * inv;
      linG[p] = linG[p]! * inv;
      linB[p] = linB[p]! * inv;
      if (outA) outA[p] = outA[p]! * inv;
      hasPixel[p] = 1;
    } else if (winner[p]! >= 0) {
      const k = winner[p]!;
      const d = datas[k]!;
      dom[p] = k;
      linR[p] = SRGB_TO_LIN[d[i]!]!;
      linG[p] = SRGB_TO_LIN[d[i + 1]!]!;
      linB[p] = SRGB_TO_LIN[d[i + 2]!]!;
      if (outA) outA[p] = d[i + 3]!;
      hasPixel[p] = 1;
    }
  }

  return { linR, linG, linB, outA, hasPixel, dom };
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

  // Pass 1 & 2: fine local sharpness + streaming edge-preserving guided composite.
  const { linR, linG, linB, outA, hasPixel, dom } = guidedComposite(images, datas);

  // Pass 3: peel depth-ordered foreground bokeh veils from sharp background regions.
  subtractBokehVeils(datas, dom, linR, linG, linB, w, h);

  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (!hasPixel[p]) continue;
    out[i] = linToSrgbByte(linR[p]!);
    out[i + 1] = linToSrgbByte(linG[p]!);
    out[i + 2] = linToSrgbByte(linB[p]!);
    out[i + 3] = outA ? Math.max(0, Math.min(255, (outA[p]! + 0.5) | 0)) : 255;
  }

  return { width: w, height: h, data: out };
}
