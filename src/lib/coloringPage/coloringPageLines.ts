import { srgbToLinear } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { boxBlurSeparable, fitGuidedField } from '@/lib/pixelOps/scalarFieldFilter';
import type { VectorContent, VectorStroke, VectorSubpath } from '@/model/VectorContent';

import { fitCalmCurve, polylineLength, resamplePolyline, type CurvePt } from './coloringPageCurves';
import {
  ColoringPageCancelledError,
  type ColoringPageOptions,
  type ColoringPageResult,
  type ColoringPageSubjectGuide,
} from './coloringPageTypes';

const MAX_LONG_EDGE = 1400;
const SRGB_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const r2 = (v: number): number => Math.round(v * 100) / 100 || 0;

interface LabPlane {
  readonly width: number;
  readonly height: number;
  readonly L: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

interface TracedChain {
  pts: CurvePt[];
  closed: boolean;
  length: number;
  meanStrength: number;
  maxStrength: number;
  macroContrast: number;
  structureScore: number;
  isOutline: boolean;
  inFace: boolean;
}

/**
 * Light edge-preserving guided filter that removes sensor grain, fine knit dots, linen threads
 * and skin pores without blurring away shoe laces, handles, facial features or crisp edges.
 */
function gentleGuidedOklab(
  src: LabPlane,
  rad: number,
  eps: number,
  faceMask: Uint8Array | null,
): LabPlane {
  const { width: w, height: h, L, a, b } = src;
  const n = w * h;
  const box = (f: Float32Array) => boxBlurSeparable(f, w, h, rad);
  const step = (guide: Float32Array, input: Float32Array, e: number): Float32Array => {
    const { slopes, bases } = fitGuidedField(guide, input, e, box);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) out[i] = slopes[i]! * guide[i]! + bases[i]!;
    return out;
  };
  let gL = step(L, L, eps);
  let gA = step(a, a, eps * 0.25);
  let gB = step(b, b, eps * 0.25);
  gL = step(gL, L, eps * 0.8);
  gA = step(gA, a, eps * 0.2);
  gB = step(gB, b, eps * 0.2);

  if (faceMask) {
    const fBox = (f: Float32Array) => boxBlurSeparable(f, w, h, 1);
    const fL = fBox(L);
    const fA = fBox(a);
    const fB = fBox(b);
    for (let i = 0; i < n; i += 1) {
      if (faceMask[i]) {
        gL[i] = fL[i]!;
        gA[i] = fA[i]!;
        gB[i] = fB[i]!;
      }
    }
  }
  return { width: w, height: h, L: gL, a: gA, b: gB };
}

/**
 * Relative Total Variation (Xu et al., SIGGRAPH Asia 2012) structure-vs-texture ratio:
 * compares windowed net signed gradient |Box(grad)| against windowed total gradient Box(|grad|).
 * Real edges point coherently in one direction (~0.65..1.0); periodic textures like wicker, knit,
 * hair tangles, wood grain and woven rugs oscillate and cancel (~0.05..0.30).
 */
function computeStructureMap(lab: LabPlane, winRad: number): {
  readonly structure: Float32Array;
  readonly localEnergy: Float32Array;
} {
  const { width: w, height: h, L, a, b } = lab;
  const n = w * h;
  const gLx = new Float32Array(n);
  const gLy = new Float32Array(n);
  const gAx = new Float32Array(n);
  const gAy = new Float32Array(n);
  const gBx = new Float32Array(n);
  const gBy = new Float32Array(n);
  const mag = new Float32Array(n);
  const cw = 2.1;

  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      const lx = (L[p + 1]! - L[p - 1]!) * 0.5;
      const ly = (L[p + w]! - L[p - w]!) * 0.5;
      const ax = (a[p + 1]! - a[p - 1]!) * (0.5 * cw);
      const ay = (a[p + w]! - a[p - w]!) * (0.5 * cw);
      const bx = (b[p + 1]! - b[p - 1]!) * (0.5 * cw);
      const by = (b[p + w]! - b[p - w]!) * (0.5 * cw);
      gLx[p] = lx; gLy[p] = ly;
      gAx[p] = ax; gAy[p] = ay;
      gBx[p] = bx; gBy[p] = by;
      mag[p] = Math.sqrt(lx * lx + ly * ly + ax * ax + ay * ay + bx * bx + by * by);
    }
  }

  const bLx = boxBlurSeparable(gLx, w, h, winRad);
  const bLy = boxBlurSeparable(gLy, w, h, winRad);
  const bAx = boxBlurSeparable(gAx, w, h, winRad);
  const bAy = boxBlurSeparable(gAy, w, h, winRad);
  const bBx = boxBlurSeparable(gBx, w, h, winRad);
  const bBy = boxBlurSeparable(gBy, w, h, winRad);
  const localEnergy = boxBlurSeparable(mag, w, h, winRad);

  const structure = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const net = Math.sqrt(
      bLx[i]! * bLx[i]! + bLy[i]! * bLy[i]!
      + bAx[i]! * bAx[i]! + bAy[i]! * bAy[i]!
      + bBx[i]! * bBx[i]! + bBy[i]! * bBy[i]!,
    );
    structure[i] = Math.min(1, net / (localEnergy[i]! + 0.004));
  }
  return { structure, localEnergy };
}

/**
 * Multi-channel OKLab structure tensor + 3-round Kang-Lee-Chui (2007) Edge Tangent Flow (ETF),
 * computed at half resolution for speed and flow smoothness, then upsampled cleanly to full resolution.
 */
function computeEtf(lab: LabPlane, radiusHalf: number, rounds: number): {
  readonly tx: Float32Array;
  readonly ty: Float32Array;
  readonly mag: Float32Array;
} {
  const { width: w, height: h, L, a, b } = lab;
  const hw = Math.max(8, Math.round(w * 0.5));
  const hh = Math.max(8, Math.round(h * 0.5));
  const hn = hw * hh;

  // Box-downsample OKLab by 2x for clean isotropic gradients.
  const hL = new Float32Array(hn);
  const hA = new Float32Array(hn);
  const hB = new Float32Array(hn);
  for (let y = 0; y < hh; y += 1) {
    const sy0 = Math.min(h - 1, y * 2);
    const sy1 = Math.min(h - 1, sy0 + 1);
    const r0 = sy0 * w;
    const r1 = sy1 * w;
    for (let x = 0; x < hw; x += 1) {
      const sx0 = Math.min(w - 1, x * 2);
      const sx1 = Math.min(w - 1, sx0 + 1);
      const i = y * hw + x;
      hL[i] = 0.25 * (L[r0 + sx0]! + L[r0 + sx1]! + L[r1 + sx0]! + L[r1 + sx1]!);
      hA[i] = 0.25 * (a[r0 + sx0]! + a[r0 + sx1]! + a[r1 + sx0]! + a[r1 + sx1]!);
      hB[i] = 0.25 * (b[r0 + sx0]! + b[r0 + sx1]! + b[r1 + sx0]! + b[r1 + sx1]!);
    }
  }

  let htx = new Float32Array(hn);
  let hty = new Float32Array(hn);
  const hmag = new Float32Array(hn);
  const cw = 2.2;
  let maxMag = 1e-6;

  for (let y = 1; y < hh - 1; y += 1) {
    const row = y * hw;
    const prev = row - hw;
    const next = row + hw;
    for (let x = 1; x < hw - 1; x += 1) {
      const p = row + x;
      const gLx = (hL[prev + x + 1]! + 2 * hL[row + x + 1]! + hL[next + x + 1]!
        - (hL[prev + x - 1]! + 2 * hL[row + x - 1]! + hL[next + x - 1]!)) * 0.25;
      const gLy = (hL[next + x - 1]! + 2 * hL[next + x]! + hL[next + x + 1]!
        - (hL[prev + x - 1]! + 2 * hL[prev + x]! + hL[prev + x + 1]!)) * 0.25;
      const gAx = (hA[prev + x + 1]! + 2 * hA[row + x + 1]! + hA[next + x + 1]!
        - (hA[prev + x - 1]! + 2 * hA[row + x - 1]! + hA[next + x - 1]!)) * (0.25 * cw);
      const gAy = (hA[next + x - 1]! + 2 * hA[next + x]! + hA[next + x + 1]!
        - (hA[prev + x - 1]! + 2 * hA[prev + x]! + hA[prev + x + 1]!)) * (0.25 * cw);
      const gBx = (hB[prev + x + 1]! + 2 * hB[row + x + 1]! + hB[next + x + 1]!
        - (hB[prev + x - 1]! + 2 * hB[row + x - 1]! + hB[next + x - 1]!)) * (0.25 * cw);
      const gBy = (hB[next + x - 1]! + 2 * hB[next + x]! + hB[next + x + 1]!
        - (hB[prev + x - 1]! + 2 * hB[prev + x]! + hB[prev + x + 1]!)) * (0.25 * cw);

      const jxx = gLx * gLx + gAx * gAx + gBx * gBx;
      const jyy = gLy * gLy + gAy * gAy + gBy * gBy;
      const jxy = gLx * gLy + gAx * gAy + gBx * gBy;
      const diff = jxx - jyy;
      const lam1 = 0.5 * (jxx + jyy + Math.sqrt(diff * diff + 4 * jxy * jxy));
      const m = Math.sqrt(Math.max(0, lam1));
      hmag[p] = m;
      if (m > maxMag) maxMag = m;
      if (m > 1e-6) {
        const angle = 0.5 * Math.atan2(2 * jxy, diff);
        htx[p] = -Math.sin(angle);
        hty[p] = Math.cos(angle);
      } else {
        htx[p] = 1;
        hty[p] = 0;
      }
    }
  }

  const normMag = new Float32Array(hn);
  const invMax = 1 / Math.max(0.08, maxMag * 0.6);
  for (let i = 0; i < hn; i += 1) normMag[i] = Math.min(1, hmag[i]! * invMax);

  let nxtTx = new Float32Array(hn);
  let nxtTy = new Float32Array(hn);
  const r = Math.max(2, radiusHalf);
  const spW = new Float32Array(r * 2 + 1);
  for (let d = -r; d <= r; d += 1) spW[d + r] = Math.exp(-(d * d) / (2 * (r * 0.65) ** 2));

  // 3-round Kang-Lee-Chui ETF (separable H then V).
  for (let round = 0; round < rounds; round += 1) {
    for (let y = 0; y < hh; y += 1) {
      const row = y * hw;
      for (let x = 0; x < hw; x += 1) {
        const p = row + x;
        const tpx = htx[p]!;
        const tpy = hty[p]!;
        const mp = normMag[p]!;
        let sx = 0;
        let sy = 0;
        const x0 = x - r < 0 ? 0 : x - r;
        const x1 = x + r >= hw ? hw - 1 : x + r;
        for (let nx = x0; nx <= x1; nx += 1) {
          const q = row + nx;
          const tqx = htx[q]!;
          const tqy = hty[q]!;
          const dot = tpx * tqx + tpy * tqy;
          const phi = dot >= 0 ? 1 : -1;
          const wd = dot >= 0 ? dot : -dot;
          const wm = 0.5 * (normMag[q]! - mp + 1);
          const wt = spW[nx - x + r]! * wm * wd;
          sx += phi * tqx * wt;
          sy += phi * tqy * wt;
        }
        const len = Math.hypot(sx, sy);
        if (len > 1e-6) { nxtTx[p] = sx / len; nxtTy[p] = sy / len; }
        else { nxtTx[p] = tpx; nxtTy[p] = tpy; }
      }
    }
    [htx, nxtTx] = [nxtTx, htx];
    [hty, nxtTy] = [nxtTy, hty];

    for (let y = 0; y < hh; y += 1) {
      const row = y * hw;
      const y0 = y - r < 0 ? 0 : y - r;
      const y1 = y + r >= hh ? hh - 1 : y + r;
      for (let x = 0; x < hw; x += 1) {
        const p = row + x;
        const tpx = htx[p]!;
        const tpy = hty[p]!;
        const mp = normMag[p]!;
        let sx = 0;
        let sy = 0;
        for (let ny = y0; ny <= y1; ny += 1) {
          const q = ny * hw + x;
          const tqx = htx[q]!;
          const tqy = hty[q]!;
          const dot = tpx * tqx + tpy * tqy;
          const phi = dot >= 0 ? 1 : -1;
          const wd = dot >= 0 ? dot : -dot;
          const wm = 0.5 * (normMag[q]! - mp + 1);
          const wt = spW[ny - y + r]! * wm * wd;
          sx += phi * tqx * wt;
          sy += phi * tqy * wt;
        }
        const len = Math.hypot(sx, sy);
        if (len > 1e-6) { nxtTx[p] = sx / len; nxtTy[p] = sy / len; }
        else { nxtTx[p] = tpx; nxtTy[p] = tpy; }
      }
    }
    [htx, nxtTx] = [nxtTx, htx];
    [hty, nxtTy] = [nxtTy, hty];
  }

  // Upsample tangent field to full resolution with sign-consistent orientation interpolation.
  const n = w * h;
  const tx = new Float32Array(n);
  const ty = new Float32Array(n);
  const mag = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const fy = Math.max(0, Math.min(hh - 1, (y + 0.5) * (hh / h) - 0.5));
    const y0 = fy | 0;
    const y1 = y0 + 1 < hh ? y0 + 1 : y0;
    const dy = fy - y0;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const fx = Math.max(0, Math.min(hw - 1, (x + 0.5) * (hw / w) - 0.5));
      const x0 = fx | 0;
      const x1 = x0 + 1 < hw ? x0 + 1 : x0;
      const dx = fx - x0;
      const i00 = y0 * hw + x0;
      const i10 = y0 * hw + x1;
      const i01 = y1 * hw + x0;
      const i11 = y1 * hw + x1;
      const bx = htx[i00]!;
      const by = hty[i00]!;
      const s10 = htx[i10]! * bx + hty[i10]! * by >= 0 ? 1 : -1;
      const s01 = htx[i01]! * bx + hty[i01]! * by >= 0 ? 1 : -1;
      const s11 = htx[i11]! * bx + hty[i11]! * by >= 0 ? 1 : -1;
      const w00 = (1 - dx) * (1 - dy);
      const w10 = dx * (1 - dy) * s10;
      const w01 = (1 - dx) * dy * s01;
      const w11 = dx * dy * s11;
      const ux = bx * w00 + htx[i10]! * w10 + htx[i01]! * w01 + htx[i11]! * w11;
      const uy = by * w00 + hty[i10]! * w10 + hty[i01]! * w01 + hty[i11]! * w11;
      const len = Math.hypot(ux, uy);
      const p = row + x;
      if (len > 1e-6) { tx[p] = ux / len; ty[p] = uy / len; }
      else { tx[p] = bx; ty[p] = by; }
      mag[p] = (hmag[i00]! * (1 - dx) + hmag[i10]! * dx) * (1 - dy) + (hmag[i01]! * (1 - dx) + hmag[i11]! * dx) * dy;
    }
  }
  return { tx, ty, mag };
}

function sampleBilinear(field: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const cx = fx < 0 ? 0 : fx > w - 1 ? w - 1 : fx;
  const cy = fy < 0 ? 0 : fy > h - 1 ? h - 1 : fy;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const dx = cx - x0;
  const dy = cy - y0;
  const r0 = y0 * w;
  const r1 = y1 * w;
  return (field[r0 + x0]! * (1 - dx) + field[r0 + x1]! * dx) * (1 - dy)
    + (field[r1 + x0]! * (1 - dx) + field[r1 + x1]! * dx) * dy;
}

/**
 * Coherent Line Drawing edge response (Kang, Lee & Chui 2007 FDoG + coherent multi-channel step edge):
 * 1) Across ETF normal n = (-ty, tx): zero-bias DoG on L (catches dark creases like laces, eyes, lips,
 *    rims without double lines) + signed directional OKLab gradient (catches crisp light/color object
 *    boundaries like white sole vs mint wall or mug vs wood without brightness bias).
 * 2) Along ETF streamlines t: Gaussian accumulation reinforces long smooth contours while signed
 *    cancellation suppresses oscillating texture and noise.
 */
function computeCoherentEdgeResponse(
  lab: LabPlane,
  tx: Float32Array,
  ty: Float32Array,
  structure: Float32Array,
  localEnergy: Float32Array,
  faceMask: Uint8Array | null,
  sigmaC: number,
  sigmaM: number,
  detailNorm: number,
): Float32Array {
  const { width: w, height: h, L, a, b } = lab;
  const n = w * h;
  const sigmaS = sigmaC * 1.65;
  const halfPerp = Math.max(2, Math.ceil(sigmaS * 2.1));
  const wC = new Float64Array(halfPerp * 2 + 1);
  const wS = new Float64Array(halfPerp * 2 + 1);
  const wD = new Float64Array(halfPerp * 2 + 1);
  let sumC = 0;
  let sumS = 0;
  let sumPosD = 0;
  for (let k = -halfPerp; k <= halfPerp; k += 1) {
    const gc = Math.exp(-(k * k) / (2 * sigmaC * sigmaC));
    const gs = Math.exp(-(k * k) / (2 * sigmaS * sigmaS));
    wC[k + halfPerp] = gc;
    wS[k + halfPerp] = gs;
    sumC += gc;
    sumS += gs;
    const d = (-k / (sigmaC * sigmaC)) * gc;
    wD[k + halfPerp] = d;
    if (d > 0) sumPosD += d;
  }
  // Zero-mean DoG kernel: (G_sigmaS - G_sigmaC) is positive on dark creases and dark side of step edges.
  const fDog = new Float64Array(halfPerp * 2 + 1);
  const invPosD = 1 / Math.max(1e-6, sumPosD);
  for (let i = 0; i < fDog.length; i += 1) {
    fDog[i] = wS[i]! / sumS - wC[i]! / sumC;
    wD[i] = wD[i]! * invPosD;
  }

  // Pass 1: perpendicular DoG and signed OKLab step derivative across normal n = (-ty, tx).
  const dog1 = new Float32Array(n);
  const stepL = new Float32Array(n);
  const stepA = new Float32Array(n);
  const stepB = new Float32Array(n);
  const cw = 2.15;
  const wMax = w - 1;
  const hMax = h - 1;

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = row + x;
      const nx = -ty[p]!;
      const ny = tx[p]!;
      let accDog = 0;
      let accDL = 0;
      let accDA = 0;
      let accDB = 0;
      for (let t = -halfPerp; t <= halfPerp; t += 1) {
        let fx = x + nx * t;
        let fy = y + ny * t;
        if (fx < 0) fx = 0; else if (fx > wMax) fx = wMax;
        if (fy < 0) fy = 0; else if (fy > hMax) fy = hMax;
        const x0 = fx | 0;
        const y0 = fy | 0;
        const x1 = x0 < wMax ? x0 + 1 : x0;
        const y1 = y0 < hMax ? y0 + 1 : y0;
        const dx = fx - x0;
        const dy = fy - y0;
        const r0 = y0 * w;
        const r1 = y1 * w;
        const w00 = (1 - dx) * (1 - dy);
        const w10 = dx * (1 - dy);
        const w01 = (1 - dx) * dy;
        const w11 = dx * dy;
        const lv = L[r0 + x0]! * w00 + L[r0 + x1]! * w10 + L[r1 + x0]! * w01 + L[r1 + x1]! * w11;
        const idx = t + halfPerp;
        accDog += lv * fDog[idx]!;
        const wd = wD[idx]!;
        if (wd !== 0) {
          accDL += lv * wd;
          const av = a[r0 + x0]! * w00 + a[r0 + x1]! * w10 + a[r1 + x0]! * w01 + a[r1 + x1]! * w11;
          const bv = b[r0 + x0]! * w00 + b[r0 + x1]! * w10 + b[r1 + x0]! * w01 + b[r1 + x1]! * w11;
          accDA += av * wd;
          accDB += bv * wd;
        }
      }
      dog1[p] = accDog;
      stepL[p] = accDL;
      stepA[p] = accDA * cw;
      stepB[p] = accDB * cw;
    }
  }

  // Pass 2: Gaussian integration along ETF streamlines with step size 1.5 px.
  const stepSize = 1.5;
  const maxSteps = Math.max(3, Math.ceil((sigmaM * 2.1) / stepSize));
  const wFlow = new Float64Array(maxSteps + 1);
  for (let s = 0; s <= maxSteps; s += 1) {
    const d = s * stepSize;
    wFlow[s] = Math.exp(-(d * d) / (2 * sigmaM * sigmaM));
  }

  const response = new Float32Array(n);
  // Periodic-texture suppression gain: strongly dampens low-RTV oscillating texture (wicker, knit, rug)
  // while leaving high-RTV object contours and protected face features untouched.
  const texMinKeep = 0.25 + detailNorm * 0.25;

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = row + x;
      const w0 = wFlow[0]!;
      let sumDog = dog1[p]! * w0;
      let sumSL = stepL[p]! * w0;
      let sumSA = stepA[p]! * w0;
      let sumSB = stepB[p]! * w0;
      let sumW = w0;
      const t0x = tx[p]!;
      const t0y = ty[p]!;

      for (const dir of [1, -1] as const) {
        let cx = x;
        let cy = y;
        let vx = t0x * dir;
        let vy = t0y * dir;
        for (let s = 1; s <= maxSteps; s += 1) {
          cx += vx * stepSize;
          cy += vy * stepSize;
          if (cx < 0 || cx > wMax || cy < 0 || cy > hMax) break;
          const ix = cx + 0.5 | 0;
          const iy = cy + 0.5 | 0;
          const qi = iy * w + ix;
          let qx = tx[qi]!;
          let qy = ty[qi]!;
          // Track sign flip of tangent AND corresponding sign flip of normal n = (-ty, tx).
          const align = qx * vx + qy * vy;
          let signN = dir;
          if (align < 0) {
            qx = -qx;
            qy = -qy;
            signN = -dir;
          }
          if (qx * vx + qy * vy < 0.55) break;
          vx = qx;
          vy = qy;
          const wt = wFlow[s]!;
          sumDog += dog1[qi]! * wt;
          const signedW = wt * signN;
          sumSL += stepL[qi]! * signedW;
          sumSA += stepA[qi]! * signedW;
          sumSB += stepB[qi]! * signedW;
          sumW += wt;
        }
      }

      const invW = 1 / sumW;
      const dogVal = Math.max(0, sumDog * invW);
      const stepVal = Math.hypot(sumSL * invW, sumSA * invW, sumSB * invW);
      // Unified single-peak edge energy: dark creases peak cleanly at dogVal; step edges peak cleanly at stepVal.
      let val = 2.4 * dogVal + 0.72 * stepVal;

      // Gently attenuate periodic oscillating texture regions (low RTV + high local energy), never faces.
      if (!faceMask?.[p] && localEnergy[p]! > 0.022 && structure[p]! < 0.44) {
        const ramp = Math.max(0, Math.min(1, (structure[p]! - 0.16) / 0.28));
        val *= texMinKeep + (1 - texMinKeep) * ramp;
      }
      response[p] = val;
    }
  }

  return response;
}

/**
 * Directional non-maximum suppression along the ETF normal + sub-pixel peak offsets + hysteresis
 * + Zhang-Suen topological thinning to guarantee strict 1-pixel skeletons.
 */
function thinResponseToSkeleton(
  response: Float32Array,
  tx: Float32Array,
  ty: Float32Array,
  w: number,
  h: number,
  highThr: number,
  lowThr: number,
  faceMask: Uint8Array | null,
  activeMask: Uint8Array | null,
): { readonly skel: Uint8Array; readonly subX: Float32Array; readonly subY: Float32Array } {
  const n = w * h;
  const nms = new Float32Array(n);
  const subX = new Float32Array(n);
  const subY = new Float32Array(n);

  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      if (activeMask && !activeMask[p]) continue;
      const v = response[p]!;
      const localLow = faceMask?.[p] ? lowThr * 0.68 : lowThr;
      if (v < localLow) continue;
      const nx = -ty[p]!;
      const ny = tx[p]!;
      const vp = sampleBilinear(response, w, h, x + nx, y + ny);
      const vm = sampleBilinear(response, w, h, x - nx, y - ny);
      if (v >= vp && v >= vm) {
        nms[p] = v;
        const denom = vm - 2 * v + vp;
        const delta = Math.abs(denom) > 1e-6 ? Math.max(-0.48, Math.min(0.48, 0.5 * (vm - vp) / denom)) : 0;
        subX[p] = x + 0.5 + delta * nx;
        subY[p] = y + 0.5 + delta * ny;
      }
    }
  }

  const state = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      const v = nms[p]!;
      const localHigh = faceMask?.[p] ? highThr * 0.68 : highThr;
      const localLow = faceMask?.[p] ? lowThr * 0.68 : lowThr;
      if (v >= localHigh) {
        state[p] = 2;
        stack[sp++] = p;
      } else if (v >= localLow) {
        state[p] = 1;
      }
    }
  }
  while (sp > 0) {
    const p = stack[--sp]!;
    const x = p % w;
    const y = (p - x) / w;
    if (x <= 1 || x >= w - 2 || y <= 1 || y >= h - 2) continue;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const q = (y + dy) * w + x + dx;
        if (state[q] === 1) {
          state[q] = 2;
          stack[sp++] = q;
        }
      }
    }
  }

  const skel = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (state[i] === 2) skel[i] = 1;

  // Zhang-Suen thinning to guarantee strict 1-pixel width without 2x2 stairs.
  const del = new Uint8Array(n);
  for (let iter = 0; iter < 6; iter += 1) {
    let changed = false;
    for (let step = 0; step < 2; step += 1) {
      del.fill(0);
      for (let y = 1; y < h - 1; y += 1) {
        const row = y * w;
        for (let x = 1; x < w - 1; x += 1) {
          const p = row + x;
          if (!skel[p]) continue;
          const p2 = skel[p - w]!;
          const p3 = skel[p - w + 1]!;
          const p4 = skel[p + 1]!;
          const p5 = skel[p + w + 1]!;
          const p6 = skel[p + w]!;
          const p7 = skel[p + w - 1]!;
          const p8 = skel[p - 1]!;
          const p9 = skel[p - w - 1]!;
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const a = (p2 === 0 && p3 === 1 ? 1 : 0) + (p3 === 0 && p4 === 1 ? 1 : 0)
            + (p4 === 0 && p5 === 1 ? 1 : 0) + (p5 === 0 && p6 === 1 ? 1 : 0)
            + (p6 === 0 && p7 === 1 ? 1 : 0) + (p7 === 0 && p8 === 1 ? 1 : 0)
            + (p8 === 0 && p9 === 1 ? 1 : 0) + (p9 === 0 && p2 === 1 ? 1 : 0);
          if (a !== 1) continue;
          if (step === 0) {
            if (p2 * p4 * p6 === 0 && p4 * p6 * p8 === 0) { del[p] = 1; changed = true; }
          } else if (p2 * p4 * p8 === 0 && p2 * p6 * p8 === 0) {
            del[p] = 1;
            changed = true;
          }
        }
      }
      for (let i = 0; i < n; i += 1) if (del[i]) skel[i] = 0;
    }
    if (!changed) break;
  }

  return { skel, subX, subY };
}

/**
 * Extracts closed outer boundary loops from a binary foreground mask (keeping large handle holes too).
 */
export function extractMaskOutlines(
  mask: Uint8Array,
  w: number,
  h: number,
  includeHandleHoles: boolean,
): { readonly outerLoops: CurvePt[][]; readonly holeLoops: CurvePt[][] } {
  const n = w * h;
  const bin = new Uint8Array(n);
  let fg = 0;
  for (let i = 0; i < n; i += 1) if (mask[i]! >= 128) { bin[i] = 1; fg += 1; }
  if (fg < 32) return { outerLoops: [], holeLoops: [] };

  const vis = new Uint8Array(n);
  const q = new Int32Array(n);
  const minIsland = Math.max(24, Math.round(fg * 0.015));
  for (let s = 0; s < n; s += 1) {
    if (!bin[s] || vis[s]) continue;
    let hd = 0;
    let tl = 0;
    q[tl++] = s;
    vis[s] = 1;
    while (hd < tl) {
      const p = q[hd++]!;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && bin[p - 1] && !vis[p - 1]) { vis[p - 1] = 1; q[tl++] = p - 1; }
      if (x + 1 < w && bin[p + 1] && !vis[p + 1]) { vis[p + 1] = 1; q[tl++] = p + 1; }
      if (y > 0 && bin[p - w] && !vis[p - w]) { vis[p - w] = 1; q[tl++] = p - w; }
      if (y + 1 < h && bin[p + w] && !vis[p + w]) { vis[p + w] = 1; q[tl++] = p + w; }
    }
    if (tl < minIsland) for (let k = 0; k < tl; k += 1) bin[q[k]!] = 0;
  }

  const extBg = new Uint8Array(n);
  let hd = 0;
  let tl = 0;
  const pushBg = (p: number) => { if (!bin[p] && !extBg[p]) { extBg[p] = 1; q[tl++] = p; } };
  for (let x = 0; x < w; x += 1) { pushBg(x); pushBg((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { pushBg(y * w); pushBg(y * w + w - 1); }
  while (hd < tl) {
    const p = q[hd++]!;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) pushBg(p - 1);
    if (x + 1 < w) pushBg(p + 1);
    if (y > 0) pushBg(p - w);
    if (y + 1 < h) pushBg(p + w);
  }

  const minHole = Math.max(40, Math.round(fg * 0.002));
  const holeVis = new Uint8Array(n);
  for (let s = 0; s < n; s += 1) {
    if (bin[s] || extBg[s] || holeVis[s]) continue;
    let hHd = 0;
    let hTl = 0;
    q[hTl++] = s;
    holeVis[s] = 1;
    while (hHd < hTl) {
      const p = q[hHd++]!;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && !bin[p - 1] && !extBg[p - 1] && !holeVis[p - 1]) { holeVis[p - 1] = 1; q[hTl++] = p - 1; }
      if (x + 1 < w && !bin[p + 1] && !extBg[p + 1] && !holeVis[p + 1]) { holeVis[p + 1] = 1; q[hTl++] = p + 1; }
      if (y > 0 && !bin[p - w] && !extBg[p - w] && !holeVis[p - w]) { holeVis[p - w] = 1; q[hTl++] = p - w; }
      if (y + 1 < h && !bin[p + w] && !extBg[p + w] && !holeVis[p + w]) { holeVis[p + w] = 1; q[hTl++] = p + w; }
    }
    if (!includeHandleHoles || hTl < minHole) {
      for (let k = 0; k < hTl; k += 1) bin[q[k]!] = 1;
    }
  }

  const sv = w + 1;
  const nv = sv * (h + 1);
  const at = (x: number, y: number) => (x < 0 || x >= w || y < 0 || y >= h ? 0 : bin[y * w + x]!);
  const adjOut = new Map<number, number[]>();
  const addEdge = (u: number, v: number) => {
    const list = adjOut.get(u);
    if (list) list.push(v);
    else adjOut.set(u, [v]);
  };
  for (let y = 0; y <= h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const top = at(x, y - 1);
      const bot = at(x, y);
      if (top === 1 && bot === 0) addEdge(y * sv + x, y * sv + x + 1);
      else if (top === 0 && bot === 1) addEdge(y * sv + x + 1, y * sv + x);
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x <= w; x += 1) {
      const left = at(x - 1, y);
      const right = at(x, y);
      if (right === 1 && left === 0) addEdge(y * sv + x, (y + 1) * sv + x);
      else if (right === 0 && left === 1) addEdge((y + 1) * sv + x, y * sv + x);
    }
  }

  const outerLoops: CurvePt[][] = [];
  const holeLoops: CurvePt[][] = [];
  const used = new Set<number>();
  const edgeKey = (u: number, v: number) => u * nv + v;

  for (const [startU, targets] of adjOut) {
    for (const firstV of targets) {
      if (used.has(edgeKey(startU, firstV))) continue;
      const loop: CurvePt[] = [];
      let prev = startU;
      let cur = firstV;
      used.add(edgeKey(prev, cur));
      loop.push({ x: startU % sv, y: (startU - (startU % sv)) / sv });
      let guard = nv + 4;
      while (cur !== startU && guard-- > 0) {
        const cx = cur % sv;
        const cy = (cur - cx) / sv;
        loop.push({ x: cx, y: cy });
        const outs = adjOut.get(cur);
        if (!outs || outs.length === 0) break;
        let picked = -1;
        if (outs.length === 1) {
          picked = outs[0]!;
        } else {
          const dx = cx - (prev % sv);
          const dy = cy - ((prev - (prev % sv)) / sv);
          let bestScore = -1e9;
          for (const cand of outs) {
            if (used.has(edgeKey(cur, cand))) continue;
            const nx = (cand % sv) - cx;
            const ny = ((cand - (cand % sv)) / sv) - cy;
            const cross = dx * ny - dy * nx;
            const dot = dx * nx + dy * ny;
            const sc = cross < 0 ? 3 : dot > 0 ? 2 : 1;
            if (sc > bestScore) { bestScore = sc; picked = cand; }
          }
        }
        if (picked < 0 || used.has(edgeKey(cur, picked))) break;
        used.add(edgeKey(cur, picked));
        prev = cur;
        cur = picked;
      }
      if (loop.length < 8) continue;
      let area2 = 0;
      for (let i = 0; i < loop.length; i += 1) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        area2 += a.x * b.y - b.x * a.y;
      }
      if (area2 < 0) outerLoops.push(loop);
      else holeLoops.push(loop);
    }
  }

  return { outerLoops, holeLoops };
}

/**
 * Validates that a candidate thing/subject outline actually follows real edges in the photo
 * (rejecting broken classical fallback cuts across flat sky, shadows, or mid-object textures).
 */
export function isReliableThingOutline(
  loop: readonly CurvePt[],
  macroLab: LabPlane,
  edgeField: Float32Array,
  w: number,
  h: number,
  highConfidence: boolean,
): boolean {
  if (loop.length < 16) return false;
  const step = Math.max(1, Math.floor(loop.length / 96));
  const samples: CurvePt[] = [];
  for (let i = 0; i < loop.length; i += step) samples.push(loop[i]!);
  const m = samples.length;
  if (m < 12) return false;

  const interior: boolean[] = [];
  let interiorCount = 0;
  let alignedCount = 0;
  const searchR = 4;

  for (let i = 0; i < m; i += 1) {
    const p = samples[i]!;
    if (p.x <= 3 || p.x >= w - 4 || p.y <= 3 || p.y >= h - 4) {
      interior.push(true);
      continue;
    }
    interiorCount += 1;
    const prev = samples[(i - 1 + m) % m]!;
    const next = samples[(i + 1) % m]!;
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    const nx = tLen > 1e-4 ? -ty / tLen : 0;
    const ny = tLen > 1e-4 ? tx / tLen : 1;

    const inX = p.x - nx * 7;
    const inY = p.y - ny * 7;
    const outX = p.x + nx * 7;
    const outY = p.y + ny * 7;
    const dL = sampleBilinear(macroLab.L, w, h, inX, inY) - sampleBilinear(macroLab.L, w, h, outX, outY);
    const dA = (sampleBilinear(macroLab.a, w, h, inX, inY) - sampleBilinear(macroLab.a, w, h, outX, outY)) * 2.3;
    const dB = (sampleBilinear(macroLab.b, w, h, inX, inY) - sampleBilinear(macroLab.b, w, h, outX, outY)) * 2.3;
    const macroJump = Math.hypot(dL, dA, dB);

    const px = Math.round(p.x);
    const py = Math.round(p.y);
    let maxEdge = 0;
    for (let dy = -searchR; dy <= searchR; dy += 2) {
      const yy = py + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -searchR; dx <= searchR; dx += 2) {
        const xx = px + dx;
        if (xx < 0 || xx >= w) continue;
        const ev = edgeField[yy * w + xx]!;
        if (ev > maxEdge) maxEdge = ev;
      }
    }

    const ok = macroJump >= 0.06 || (maxEdge >= 0.055 && macroJump >= 0.03);
    interior.push(ok);
    if (ok) alignedCount += 1;
  }

  if (interiorCount < 8) return highConfidence;
  const globalRatio = alignedCount / interiorCount;
  if (highConfidence) return globalRatio >= 0.35;

  let maxBadRun = 0;
  let curBad = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < m; i += 1) {
      if (!interior[i]) {
        curBad += 1;
        if (curBad > maxBadRun) maxBadRun = curBad;
      } else {
        curBad = 0;
      }
    }
  }
  return globalRatio >= 0.72 && maxBadRun < m * 0.16;
}

/**
 * Traces 8-connected 1-px skeleton pixels into clean polylines, stitching collinear branches at
 * T-junctions and measuring each chain's RTV structure score and macro-scale cross-edge contrast.
 */
function traceSkeletonChains(
  skel: Uint8Array,
  subX: Float32Array,
  subY: Float32Array,
  response: Float32Array,
  structure: Float32Array,
  macroLab: LabPlane,
  faceMask: Uint8Array | null,
  w: number,
  h: number,
): TracedChain[] {
  const n = w * h;
  const dirs: readonly (readonly [number, number])[] = [
    [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
  ];

  const deg = new Uint8Array(n);
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      if (!skel[p]) continue;
      let d = 0;
      for (const [dx, dy] of dirs) if (skel[(y + dy) * w + x + dx]) d += 1;
      deg[p] = d;
    }
  }

  const visitedEdge = new Set<number>();
  const edgeId = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  const rawChains: { pts: CurvePt[]; closed: boolean; strengthSum: number; strengthMax: number; structSum: number; faceHits: number; pixIds: number[] }[] = [];

  const ptOf = (p: number): CurvePt => {
    const sx = subX[p]!;
    const sy = subY[p]!;
    if (sx > 0 || sy > 0) return { x: sx, y: sy };
    const x = p % w;
    return { x: x + 0.5, y: (p - x) / w + 0.5 };
  };

  const traceFrom = (start: number, firstNext: number) => {
    const eid0 = edgeId(start, firstNext);
    if (visitedEdge.has(eid0)) return;
    visitedEdge.add(eid0);
    const pixIds = [start, firstNext];
    let prev = start;
    let cur = firstNext;
    while (deg[cur] === 2) {
      const cx = cur % w;
      const cy = (cur - cx) / w;
      let nxt = -1;
      for (const [dx, dy] of dirs) {
        const q = (cy + dy) * w + cx + dx;
        if (skel[q] && q !== prev) { nxt = q; break; }
      }
      if (nxt < 0) break;
      const eid = edgeId(cur, nxt);
      if (visitedEdge.has(eid)) break;
      visitedEdge.add(eid);
      pixIds.push(nxt);
      prev = cur;
      cur = nxt;
      if (cur === start) break;
    }
    const closed = pixIds.length > 3 && pixIds[pixIds.length - 1] === pixIds[0];
    if (closed) pixIds.pop();
    const pts = pixIds.map(ptOf);
    let strengthSum = 0;
    let strengthMax = 0;
    let structSum = 0;
    let faceHits = 0;
    for (const p of pixIds) {
      const r = response[p]!;
      strengthSum += r;
      if (r > strengthMax) strengthMax = r;
      structSum += structure[p]!;
      if (faceMask?.[p]) faceHits += 1;
    }
    rawChains.push({ pts, closed, strengthSum, strengthMax, structSum, faceHits, pixIds });
  };

  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      if (!skel[p] || deg[p] === 0 || deg[p] === 2) continue;
      for (const [dx, dy] of dirs) {
        const q = (y + dy) * w + x + dx;
        if (skel[q]) traceFrom(p, q);
      }
    }
  }
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const p = row + x;
      if (!skel[p] || deg[p] !== 2) continue;
      for (const [dx, dy] of dirs) {
        const q = (y + dy) * w + x + dx;
        if (skel[q]) { traceFrom(p, q); break; }
      }
    }
  }

  // Stitch collinear branches meeting at the exact same junction pixel.
  const byEndpoint = new Map<number, Array<{ idx: number; isStart: boolean }>>();
  const addEnd = (pix: number, idx: number, isStart: boolean) => {
    const list = byEndpoint.get(pix);
    if (list) list.push({ idx, isStart });
    else byEndpoint.set(pix, [{ idx, isStart }]);
  };
  rawChains.forEach((c, idx) => {
    if (!c.closed && c.pixIds.length >= 2) {
      addEnd(c.pixIds[0]!, idx, true);
      addEnd(c.pixIds[c.pixIds.length - 1]!, idx, false);
    }
  });

  const merged = new Uint8Array(rawChains.length);
  const endDir = (pts: readonly CurvePt[], isStart: boolean): CurvePt => {
    const k = Math.min(pts.length - 1, 5);
    const a = isStart ? pts[0]! : pts[pts.length - 1]!;
    const b = isStart ? pts[k]! : pts[pts.length - 1 - k]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    return len > 1e-5 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
  };

  for (const [, list] of byEndpoint) {
    if (list.length < 2) continue;
    let bestPair: [typeof list[number], typeof list[number]] | null = null;
    let bestDot = -0.65;
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i]!;
      if (merged[a.idx]) continue;
      const dA = endDir(rawChains[a.idx]!.pts, a.isStart);
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j]!;
        if (merged[b.idx] || a.idx === b.idx) continue;
        const dB = endDir(rawChains[b.idx]!.pts, b.isStart);
        const dot = dA.x * dB.x + dA.y * dB.y;
        if (dot < bestDot) { bestDot = dot; bestPair = [a, b]; }
      }
    }
    if (bestPair) {
      const [a, b] = bestPair;
      const ca = rawChains[a.idx]!;
      const cb = rawChains[b.idx]!;
      const ptsA = a.isStart ? [...ca.pts].reverse() : [...ca.pts];
      const ptsB = b.isStart ? [...cb.pts] : [...cb.pts].reverse();
      const pixA = a.isStart ? [...ca.pixIds].reverse() : [...ca.pixIds];
      const pixB = b.isStart ? [...cb.pixIds] : [...cb.pixIds].reverse();
      ca.pts = [...ptsA, ...ptsB.slice(1)];
      ca.pixIds = [...pixA, ...pixB.slice(1)];
      ca.strengthSum += cb.strengthSum;
      ca.strengthMax = Math.max(ca.strengthMax, cb.strengthMax);
      ca.structSum += cb.structSum;
      ca.faceHits += cb.faceHits;
      merged[b.idx] = 1;
      const farPix = pixB[pixB.length - 1]!;
      const farList = byEndpoint.get(farPix);
      if (farList) {
        for (const item of farList) {
          if (item.idx === b.idx) { item.idx = a.idx; item.isStart = false; }
        }
      }
      if (ca.pixIds[0] === ca.pixIds[ca.pixIds.length - 1] && ca.pts.length > 4) {
        ca.closed = true;
        ca.pts.pop();
        ca.pixIds.pop();
      }
    }
  }

  const chains: TracedChain[] = [];
  for (let idx = 0; idx < rawChains.length; idx += 1) {
    if (merged[idx]) continue;
    const c = rawChains[idx]!;
    if (c.pts.length < 3) continue;
    const len = polylineLength(c.pts, c.closed);
    let macroSum = 0;
    let macroSamples = 0;
    const stride = Math.max(1, Math.floor(c.pts.length / 24));
    for (let i = stride; i < c.pts.length - stride; i += stride) {
      const prev = c.pts[i - stride]!;
      const cur = c.pts[i]!;
      const next = c.pts[i + stride]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const l = Math.hypot(dx, dy);
      if (l < 1e-4) continue;
      const nx = -dy / l;
      const ny = dx / l;
      const ax = cur.x + nx * 8;
      const ay = cur.y + ny * 8;
      const bx = cur.x - nx * 8;
      const by = cur.y - ny * 8;
      const dL = sampleBilinear(macroLab.L, w, h, ax, ay) - sampleBilinear(macroLab.L, w, h, bx, by);
      const dA = (sampleBilinear(macroLab.a, w, h, ax, ay) - sampleBilinear(macroLab.a, w, h, bx, by)) * 2.2;
      const dB = (sampleBilinear(macroLab.b, w, h, ax, ay) - sampleBilinear(macroLab.b, w, h, bx, by)) * 2.2;
      macroSum += Math.hypot(dL, dA, dB);
      macroSamples += 1;
    }
    const pxCount = Math.max(1, c.pixIds.length);
    chains.push({
      pts: c.pts,
      closed: c.closed,
      length: len,
      meanStrength: c.strengthSum / pxCount,
      maxStrength: c.strengthMax,
      macroContrast: macroSamples > 0 ? macroSum / macroSamples : 0,
      structureScore: c.structSum / pxCount,
      isOutline: false,
      inFace: c.faceHits / pxCount >= 0.45,
    });
  }
  return chains;
}

/**
 * Removes Step-1 curve portions running parallel closer than `clearDist` (1.5 line widths) beside
 * any accepted thing outline, while keeping transverse interior lines and snapping their cut ends onto the outline.
 */
function deduplicateNearOutlines(
  chains: readonly TracedChain[],
  outlines: readonly CurvePt[][],
  clearDist: number,
  w: number,
  h: number,
): TracedChain[] {
  if (outlines.length === 0) return [...chains];
  const cell = Math.max(4, Math.ceil(clearDist));
  const gw = Math.ceil(w / cell) + 1;
  const grid = new Map<number, Array<{ x: number; y: number; tx: number; ty: number }>>();
  for (const loop of outlines) {
    const res = resamplePolyline(loop, true, Math.max(2, clearDist * 0.35));
    const m = res.length;
    for (let i = 0; i < m; i += 1) {
      const p = res[i]!;
      const prev = res[(i - 1 + m) % m]!;
      const next = res[(i + 1) % m]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy);
      const tx = len > 1e-5 ? dx / len : 1;
      const ty = len > 1e-5 ? dy / len : 0;
      const key = Math.floor(p.y / cell) * gw + Math.floor(p.x / cell);
      const bucket = grid.get(key);
      if (bucket) bucket.push({ x: p.x, y: p.y, tx, ty });
      else grid.set(key, [{ x: p.x, y: p.y, tx, ty }]);
    }
  }

  const clearSq = clearDist * clearDist;
  const nearestOutline = (p: CurvePt) => {
    const gx = Math.floor(p.x / cell);
    const gy = Math.floor(p.y / cell);
    let bestD2 = clearSq;
    let best: { x: number; y: number; tx: number; ty: number } | null = null;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const bucket = grid.get((gy + dy) * gw + (gx + dx));
        if (!bucket) continue;
        for (const item of bucket) {
          const d2 = (item.x - p.x) ** 2 + (item.y - p.y) ** 2;
          if (d2 < bestD2) { bestD2 = d2; best = item; }
        }
      }
    }
    return best;
  };

  const out: TracedChain[] = [];
  for (const ch of chains) {
    const pts = ch.pts;
    const m = pts.length;
    const drop = new Uint8Array(m);
    let droppedCount = 0;
    for (let i = 0; i < m; i += 1) {
      const p = pts[i]!;
      const hit = nearestOutline(p);
      if (!hit) continue;
      const prev = pts[Math.max(0, i - 2)]!;
      const next = pts[Math.min(m - 1, i + 2)]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy);
      const parallel = len > 1e-5 ? Math.abs((dx * hit.tx + dy * hit.ty) / len) : 1;
      if (parallel >= 0.68) {
        drop[i] = 1;
        droppedCount += 1;
      }
    }
    if (droppedCount === 0) { out.push(ch); continue; }
    if (droppedCount >= m * 0.72) continue;

    let seg: CurvePt[] = [];
    const flush = (snappedStart: CurvePt | null, snappedEnd: CurvePt | null) => {
      if (seg.length < 3) { seg = []; return; }
      const full = [...(snappedStart ? [snappedStart] : []), ...seg, ...(snappedEnd ? [snappedEnd] : [])];
      out.push({ ...ch, pts: full, closed: false, length: polylineLength(full, false) });
      seg = [];
    };
    let startSnap: CurvePt | null = null;
    for (let i = 0; i < m; i += 1) {
      if (!drop[i]) {
        if (seg.length === 0 && i > 0 && drop[i - 1]) {
          const hit = nearestOutline(pts[i - 1]!);
          startSnap = hit ? { x: hit.x, y: hit.y } : null;
        }
        seg.push(pts[i]!);
      } else if (seg.length > 0) {
        const hit = nearestOutline(pts[i]!);
        flush(startSnap, hit ? { x: hit.x, y: hit.y } : null);
        startSnap = null;
      }
    }
    if (seg.length > 0) flush(startSnap, null);
  }
  return out;
}

/**
 * Step 3 — Texture out:
 * Uses RTV structure score + local line density to clear crowded periodic textures (wicker weave,
 * knit mesh, dense curly hair, wood grain, woven rugs, pine needles) while strictly protecting
 * strong structural silhouettes, handles, laces, and facial features.
 */
function suppressDenseTexture(
  chains: readonly TracedChain[],
  skel: Uint8Array,
  w: number,
  h: number,
  detailNorm: number,
): TracedChain[] {
  const n = w * h;
  const longSide = Math.max(w, h);
  const binF = new Float32Array(n);
  for (let i = 0; i < n; i += 1) binF[i] = skel[i]!;
  const densRad = Math.max(10, Math.round(longSide * 0.015));
  const density = boxBlurSeparable(binF, w, h, densRad);

  const scored = chains.map((ch) => {
    let dSum = 0;
    const stride = Math.max(1, Math.floor(ch.pts.length / 20));
    let cnt = 0;
    for (let i = 0; i < ch.pts.length; i += stride) {
      const x = Math.max(0, Math.min(w - 1, Math.round(ch.pts[i]!.x)));
      const y = Math.max(0, Math.min(h - 1, Math.round(ch.pts[i]!.y)));
      dSum += density[y * w + x]!;
      cnt += 1;
    }
    const localDens = cnt > 0 ? dSum / cnt : 0;
    // True object edges have high RTV structureScore OR high macro OKLab contrast.
    const isRealStructure = ch.structureScore >= 0.46 || ch.macroContrast >= 0.145 - detailNorm * 0.03;
    const score = ch.length * (0.4 + ch.meanStrength * 6) * (0.5 + ch.structureScore * 2.5 + ch.macroContrast * 4);
    return { ch, localDens, isRealStructure, score };
  });

  scored.sort((u, v) => v.score - u.score);

  // Clearance band between surviving texture strokes: wide & calm for children/default, finer for grown-ups.
  const clearPx = Math.max(14, Math.round(longSide * (0.044 - detailNorm * 0.024)));
  const gw = Math.ceil(w / clearPx) + 1;
  const gh = Math.ceil(h / clearPx) + 1;
  const occ = new Uint8Array(gw * gh);

  const denseThr = 0.036 + detailNorm * 0.022;
  const minTexLen = longSide * (0.065 - detailNorm * 0.032);
  const kept: TracedChain[] = [];

  for (const item of scored) {
    const { ch, localDens, isRealStructure } = item;
    const protectedLine = ch.isOutline || ch.inFace || isRealStructure;

    if (!protectedLine) {
      // Pure periodic texture (low RTV structure & low macro contrast) in a busy patch:
      // for small children / default, prefer an empty calm face over crowded wicker/knit/wood scribbles!
      const veryTextured = ch.structureScore < 0.30 && ch.macroContrast < 0.095;
      if (veryTextured && (detailNorm < 0.35 || localDens > denseThr * 0.85)) {
        if (detailNorm < 0.45) continue;
        if (ch.length < minTexLen) continue;
      }
      if (localDens > denseThr || veryTextured) {
        if (ch.length < minTexLen && ch.meanStrength < 0.14) continue;
        let blocked = 0;
        let checked = 0;
        const stride = Math.max(1, Math.floor(ch.pts.length / 16));
        for (let i = 0; i < ch.pts.length; i += stride) {
          const gx = Math.min(gw - 1, Math.max(0, Math.floor(ch.pts[i]!.x / clearPx)));
          const gy = Math.min(gh - 1, Math.max(0, Math.floor(ch.pts[i]!.y / clearPx)));
          if (occ[gy * gw + gx]) blocked += 1;
          checked += 1;
        }
        if (checked > 0 && blocked / checked > 0.32) continue;
      }
    }

    kept.push(ch);
    // Mark clearance grid around kept lines so texture strokes never pile up next to them or each other.
    for (let i = 0; i < ch.pts.length; i += 4) {
      const gx = Math.min(gw - 1, Math.max(0, Math.floor(ch.pts[i]!.x / clearPx)));
      const gy = Math.min(gh - 1, Math.max(0, Math.floor(ch.pts[i]!.y / clearPx)));
      occ[gy * gw + gx] = 1;
    }
  }

  return kept;
}

/**
 * Joins open ends that nearly meet (endpoint-to-endpoint or T-snap onto a nearby curve/outline/frame)
 * so regions close cleanly and a crayon stays inside.
 */
function closeNearGaps(
  chains: TracedChain[],
  outlines: readonly CurvePt[][],
  maxGapPx: number,
  w: number,
  h: number,
  includeFrame: boolean,
): TracedChain[] {
  const work = chains.map((c) => ({ ...c, pts: [...c.pts] }));
  const gapSq = maxGapPx * maxGapPx;

  const endTangent = (pts: readonly CurvePt[], isStart: boolean): CurvePt => {
    const k = Math.min(pts.length - 1, 6);
    const tip = isStart ? pts[0]! : pts[pts.length - 1]!;
    const back = isStart ? pts[k]! : pts[pts.length - 1 - k]!;
    const dx = tip.x - back.x;
    const dy = tip.y - back.y;
    const l = Math.hypot(dx, dy);
    return l > 1e-5 ? { x: dx / l, y: dy / l } : { x: 1, y: 0 };
  };

  const dead = new Uint8Array(work.length);
  for (let i = 0; i < work.length; i += 1) {
    if (dead[i] || work[i]!.closed || work[i]!.pts.length < 4) continue;
    const a = work[i]!.pts[0]!;
    const b = work[i]!.pts[work[i]!.pts.length - 1]!;
    if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= gapSq && work[i]!.length >= maxGapPx * 2.0) {
      work[i]!.closed = true;
      work[i]!.length = polylineLength(work[i]!.pts, true);
    }
  }

  for (let i = 0; i < work.length; i += 1) {
    if (dead[i] || work[i]!.closed) continue;
    for (const endA of [false, true] as const) {
      if (work[i]!.closed) break;
      const tipA = endA ? work[i]!.pts[0]! : work[i]!.pts[work[i]!.pts.length - 1]!;
      const tanA = endTangent(work[i]!.pts, endA);
      let bestJ = -1;
      let bestEndB = false;
      let bestScore = Infinity;

      for (let j = i + 1; j < work.length; j += 1) {
        if (dead[j] || work[j]!.closed) continue;
        for (const endB of [false, true] as const) {
          const tipB = endB ? work[j]!.pts[0]! : work[j]!.pts[work[j]!.pts.length - 1]!;
          const dx = tipB.x - tipA.x;
          const dy = tipB.y - tipA.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > gapSq || d2 < 1e-4) continue;
          const d = Math.sqrt(d2);
          const alignA = (dx * tanA.x + dy * tanA.y) / d;
          const tanB = endTangent(work[j]!.pts, endB);
          const alignB = (-dx * tanB.x - dy * tanB.y) / d;
          if (alignA < 0.25 || alignB < 0.25) continue;
          const score = d / (0.35 + 0.325 * alignA + 0.325 * alignB);
          if (score < bestScore) { bestScore = score; bestJ = j; bestEndB = endB; }
        }
      }

      if (bestJ >= 0) {
        const ptsA = endA ? [...work[i]!.pts].reverse() : [...work[i]!.pts];
        const ptsB = bestEndB ? [...work[bestJ]!.pts] : [...work[bestJ]!.pts].reverse();
        work[i]!.pts = [...ptsA, ...ptsB];
        work[i]!.length = polylineLength(work[i]!.pts, false);
        work[i]!.meanStrength = (work[i]!.meanStrength + work[bestJ]!.meanStrength) * 0.5;
        work[i]!.macroContrast = Math.max(work[i]!.macroContrast, work[bestJ]!.macroContrast);
        work[i]!.structureScore = Math.max(work[i]!.structureScore, work[bestJ]!.structureScore);
        dead[bestJ] = 1;
      }
    }
  }

  const alive = work.filter((_, i) => !dead[i]);

  // Pass 2: T-snap open endpoints to nearby curves, thing outlines, or the page border.
  const cell = Math.max(8, Math.ceil(maxGapPx));
  const gw = Math.ceil(w / cell) + 1;
  const targets = new Map<number, Array<{ x: number; y: number; owner: number }>>();
  const addTarget = (p: CurvePt, owner: number) => {
    const key = Math.floor(p.y / cell) * gw + Math.floor(p.x / cell);
    const list = targets.get(key);
    if (list) list.push({ x: p.x, y: p.y, owner });
    else targets.set(key, [{ x: p.x, y: p.y, owner }]);
  };
  outlines.forEach((loop, k) => {
    for (let i = 0; i < loop.length; i += 2) addTarget(loop[i]!, -10 - k);
  });
  alive.forEach((ch, idx) => {
    for (let i = 0; i < ch.pts.length; i += 2) addTarget(ch.pts[i]!, idx);
  });

  for (let idx = 0; idx < alive.length; idx += 1) {
    const ch = alive[idx]!;
    if (ch.closed || ch.pts.length < 3) continue;
    for (const isStart of [true, false] as const) {
      const tip = isStart ? ch.pts[0]! : ch.pts[ch.pts.length - 1]!;
      const tan = endTangent(ch.pts, isStart);
      let snapPt: CurvePt | null = null;
      let bestD = maxGapPx;

      if (includeFrame) {
        if (tip.x < bestD && tan.x < -0.3) { bestD = tip.x; snapPt = { x: 0, y: tip.y }; }
        if (w - tip.x < bestD && tan.x > 0.3) { bestD = w - tip.x; snapPt = { x: w, y: tip.y }; }
        if (tip.y < bestD && tan.y < -0.3) { bestD = tip.y; snapPt = { x: tip.x, y: 0 }; }
        if (h - tip.y < bestD && tan.y > 0.3) { bestD = h - tip.y; snapPt = { x: tip.x, y: h }; }
      }

      const gx = Math.floor(tip.x / cell);
      const gy = Math.floor(tip.y / cell);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const bucket = targets.get((gy + dy) * gw + (gx + dx));
          if (!bucket) continue;
          for (const cand of bucket) {
            if (cand.owner === idx) continue;
            const vx = cand.x - tip.x;
            const vy = cand.y - tip.y;
            const d = Math.hypot(vx, vy);
            if (d < 0.5 || d >= bestD) continue;
            if ((vx * tan.x + vy * tan.y) / d < 0.35) continue;
            bestD = d;
            snapPt = { x: cand.x, y: cand.y };
          }
        }
      }

      if (snapPt) {
        if (isStart) ch.pts.unshift(snapPt);
        else ch.pts.push(snapPt);
        ch.length = polylineLength(ch.pts, false);
      }
    }
  }

  return alive;
}

function resampleGuideMask(src: Uint8Array, sw: number, sh: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / h));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / w));
      out[y * w + x] = src[sy * sw + sx]!;
    }
  }
  return out;
}

/**
 * Builds a clean hand-drawn Coloring Page using Coherent Line Drawing (Kang, Lee & Chui 2007),
 * subject/thing outlines from the finder, RTV texture suppression, gap closing, and smooth curves.
 */
export function buildCoherentColoringPage(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  options: ColoringPageOptions,
  guide: ColoringPageSubjectGuide | null,
  hooks: Readonly<{ signal?: AbortSignal; onProgress?: (p: number) => void }> = {},
): ColoringPageResult {
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();
  const down = downsamplePixelBuffer(
    {
      width: srcW,
      height: srcH,
      data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    },
    MAX_LONG_EDGE,
  );
  const { width: w, height: h, data } = down;
  const n = w * h;
  const longSide = Math.max(w, h);
  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50));
  const t = detail / 100;

  const L = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const al = data[o + 3]! / 255;
    const rb = Math.round(data[o]! * al + 255 * (1 - al));
    const gb = Math.round(data[o + 1]! * al + 255 * (1 - al));
    const bb = Math.round(data[o + 2]! * al + 255 * (1 - al));
    [L[i], a[i], b[i]] = oklabOf(SRGB_LIN[rb & 255]!, SRGB_LIN[gb & 255]!, SRGB_LIN[bb & 255]!);
  }
  const origLab: LabPlane = { width: w, height: h, L, a, b };

  const faceMask = guide?.faceBoxes?.length ? new Uint8Array(n) : null;
  if (faceMask && guide?.faceBoxes) {
    for (const bx of guide.faceBoxes) {
      const y0 = Math.max(0, Math.floor(bx.y * h));
      const y1 = Math.min(h - 1, Math.ceil((bx.y + bx.height) * h));
      const x0 = Math.max(0, Math.floor(bx.x * w));
      const x1 = Math.min(w - 1, Math.ceil((bx.x + bx.width) * w));
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) faceMask[y * w + x] = 1;
      }
    }
  }

  hooks.onProgress?.(0.12);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();

  // Gentle edge-preserving denoising (preserves laces, handles, eyes, nose, mouth, collars).
  const denoiseRad = Math.max(1, Math.round((longSide / 1400) * (2.4 - t * 1.0)));
  const cleanLab = gentleGuidedOklab(origLab, denoiseRad, 0.0018 - t * 0.0007, faceMask);

  // RTV structure-vs-texture field and macro smoothed OKLab for boundary validation.
  const rtvRad = Math.max(6, Math.round((longSide / 1400) * 13));
  const { structure, localEnergy } = computeStructureMap(cleanLab, rtvRad);
  const macroRad = Math.max(4, Math.round((longSide / 1400) * 8));
  const macroLab: LabPlane = {
    width: w,
    height: h,
    L: boxBlurSeparable(cleanLab.L, w, h, macroRad),
    a: boxBlurSeparable(cleanLab.a, w, h, macroRad),
    b: boxBlurSeparable(cleanLab.b, w, h, macroRad),
  };

  hooks.onProgress?.(0.32);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();

  // Step 1A: 3-round Edge Tangent Flow (ETF) from OKLab lightness + color gradients.
  const etfRadHalf = Math.max(2, Math.round((longSide / 1400) * 4));
  const { tx, ty, mag } = computeEtf(cleanLab, etfRadHalf, 3);

  hooks.onProgress?.(0.5);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();

  // Step 1B: Flow-based DoG + coherent multi-channel step edge across normal, summed along ETF streamlines.
  const sigmaC = Math.max(1.0, (longSide / 1400) * (1.75 - t * 0.55));
  const sigmaM = Math.max(2.4, (longSide / 1400) * (5.2 - t * 1.6));
  const response = computeCoherentEdgeResponse(cleanLab, tx, ty, structure, localEnergy, faceMask, sigmaC, sigmaM, t);

  hooks.onProgress?.(0.68);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();

  // Step 2: Validate and extract thing outlines from Select Subject and/or photoThings.ts.
  const candidateMasks: Array<{ mask: Uint8Array; highConfidence: boolean }> = [];
  if (guide?.thingAlphas?.length && guide.width > 0 && guide.height > 0) {
    for (const alpha of guide.thingAlphas) {
      if (alpha.length === guide.width * guide.height) {
        candidateMasks.push({ mask: resampleGuideMask(alpha, guide.width, guide.height, w, h), highConfidence: true });
      }
    }
  }
  if (guide?.subjectAlpha && guide.width > 0 && guide.height > 0 && guide.subjectAlpha.length === guide.width * guide.height) {
    const highConf = Boolean(guide.userPicked || guide.isPersonSubject || guide.faceBoxes?.length);
    candidateMasks.push({ mask: resampleGuideMask(guide.subjectAlpha, guide.width, guide.height, w, h), highConfidence: highConf });
  }

  const validOutlines: CurvePt[][] = [];
  const validHandleHoles: CurvePt[][] = [];
  let combinedSubjectMask: Uint8Array | null = null;
  for (const cand of candidateMasks) {
    let fg = 0;
    for (let i = 0; i < n; i += 1) if (cand.mask[i]! >= 128) fg += 1;
    const share = fg / n;
    if (share < 0.012 || share > 0.92) continue;
    const { outerLoops, holeLoops } = extractMaskOutlines(cand.mask, w, h, true);
    let anyAccepted = false;
    for (const loop of outerLoops) {
      if (isReliableThingOutline(loop, macroLab, response, w, h, cand.highConfidence)) {
        validOutlines.push(loop);
        anyAccepted = true;
      }
    }
    if (anyAccepted) {
      for (const hole of holeLoops) {
        if (isReliableThingOutline(hole, macroLab, response, w, h, cand.highConfidence)) {
          validHandleHoles.push(hole);
        }
      }
      if (!combinedSubjectMask) {
        combinedSubjectMask = cand.mask;
      } else {
        for (let i = 0; i < n; i += 1) if (cand.mask[i]! >= 128) combinedSubjectMask[i] = 255;
      }
    }
  }

  const hasSubject = combinedSubjectMask !== null;
  const subjectOnly = options.scope === 'subject' && hasSubject && combinedSubjectMask !== null;
  const activeMask = subjectOnly && combinedSubjectMask ? Uint8Array.from(combinedSubjectMask, (v) => (v >= 128 ? 1 : 0)) : null;

  // Line widths: bold for small children, finer for grown-ups; things outside clearly heavier than details inside.
  const outerW = r2(Math.max(1.6, longSide * (0.0044 - t * 0.0023)));
  const innerW = r2(Math.max(0.95, outerW * 0.54));

  // Perceptually calibrated OKLab edge threshold, gently adapted to low-contrast photos.
  const samples: number[] = [];
  for (let i = 0; i < n; i += 4) {
    if (activeMask && !activeMask[i]) continue;
    const v = response[i]!;
    if (v > 0.015) samples.push(v);
  }
  samples.sort((u, v) => u - v);
  const p92 = samples.length ? samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.92))]! : 0.2;
  const contrastScale = Math.max(0.55, Math.min(1.15, p92 / 0.24));
  const highThr = (0.115 - t * 0.056) * contrastScale;
  const lowThr = highThr * 0.42;

  // Step 4A: Thin to middle + hysteresis + trace skeleton chains.
  const { skel, subX, subY } = thinResponseToSkeleton(response, tx, ty, w, h, highThr, lowThr, faceMask, activeMask);
  let chains = traceSkeletonChains(skel, subX, subY, response, structure, macroLab, faceMask, w, h);

  // Step 2 deduplication: drop parallel Step-1 lines within 1.5 line widths of a thing outline.
  const allFinderLoops = [...validOutlines, ...validHandleHoles];
  chains = deduplicateNearOutlines(chains, allFinderLoops, outerW * 1.5, w, h);

  // Step 3: Texture out (clear crowded periodic wicker/knit/hair/wood/rug lines).
  chains = suppressDenseTexture(chains, skel, w, h, t);

  // Step 4B: Close near-meeting gaps so crayons stay in.
  const maxGapPx = Math.max(10, longSide * (0.016 - t * 0.003));
  chains = closeNearGaps(chains, allFinderLoops, maxGapPx, w, h, !subjectOnly);

  // Step 4C: Remove crumbs shorter than 2.5% of the long side (keep crisp small closed features / faces).
  const minCrumbLen = longSide * (0.025 + (1 - t) * 0.014);
  const minFaceLen = longSide * 0.009;
  chains = chains.filter((ch) => {
    if (ch.inFace && ch.length >= minFaceLen) return true;
    if (ch.closed && ch.length >= longSide * 0.014 && ch.macroContrast >= 0.08) return true;
    return ch.length >= minCrumbLen;
  });

  // Small children (detail < 28): keep thing outlines + only strongest, longest inner lines.
  if (t < 0.28) {
    const keepFrac = 0.38 + (t / 0.28) * 0.62;
    const sorted = [...chains].sort(
      (u, v) => (v.length * (v.meanStrength + v.macroContrast + v.structureScore * 0.5))
        - (u.length * (u.meanStrength + u.macroContrast + u.structureScore * 0.5)),
    );
    const cutoff = Math.max(validOutlines.length ? 6 : 14, Math.round(sorted.length * keepFrac));
    const allowed = new Set(sorted.slice(0, cutoff));
    chains = chains.filter((ch) => ch.inFace || allowed.has(ch));
  }

  hooks.onProgress?.(0.86);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();

  // Step 4D: Fit smooth curves (no bend smaller than 3 line widths, corners only where real).
  const outerSubs: VectorSubpath[] = [];
  const innerSubs: VectorSubpath[] = [];
  const bounds = { width: w, height: h };

  for (const loop of validOutlines) {
    let minX = w; let maxX = 0; let minY = h; let maxY = 0;
    for (const p of loop) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const thingSize = Math.hypot(maxX - minX, maxY - minY);
    const calmBend = Math.max(outerW * 3, Math.min(longSide * 0.012, thingSize * 0.011));
    const sub = fitCalmCurve(loop, true, { minBendPx: calmBend, fitTolPx: Math.max(1.1, calmBend * 0.2), cornerAngleRad: (56 * Math.PI) / 180, bounds });
    if (sub) outerSubs.push(sub);
  }
  for (const hole of validHandleHoles) {
    const sub = fitCalmCurve(hole, true, { minBendPx: outerW * 3, fitTolPx: Math.max(1.0, outerW * 0.45), cornerAngleRad: (54 * Math.PI) / 180, bounds });
    if (sub) outerSubs.push(sub);
  }

  // Classify Step-1 curves into strong outer silhouettes vs thinner interior details.
  const macroScores = chains.map((c) => c.macroContrast).sort((u, v) => u - v);
  const outerMacroThr = Math.max(0.14, macroScores.length > 6 ? macroScores[Math.floor(macroScores.length * 0.7)]! : 0.16);
  for (const ch of chains) {
    const isStrongOuter = !ch.inFace && ch.structureScore >= 0.42 && (
      (validOutlines.length === 0 && ch.macroContrast >= outerMacroThr && ch.length >= longSide * 0.045)
      || (ch.macroContrast >= outerMacroThr * 1.25 && ch.length >= longSide * 0.08)
    );
    const widthRef = isStrongOuter ? outerW : innerW;
    const minBend = Math.max(3 * widthRef, ch.inFace ? innerW * 2.4 : 3 * innerW);
    const sub = fitCalmCurve(ch.pts, ch.closed, {
      minBendPx: minBend,
      fitTolPx: Math.max(0.9, widthRef * 0.45),
      cornerAngleRad: (ch.inFace ? 46 : 54) * (Math.PI / 180),
      bounds,
    });
    if (!sub) continue;
    if (isStrongOuter) outerSubs.push(sub);
    else innerSubs.push(sub);
  }

  if (!subjectOnly) {
    const pad = r2(outerW * 0.5);
    outerSubs.push({
      closed: true,
      anchors: [
        { x: pad, y: pad },
        { x: r2(w - pad), y: pad },
        { x: r2(w - pad), y: r2(h - pad) },
        { x: pad, y: r2(h - pad) },
      ],
    });
  }

  let sL = 0; let sL2 = 0; let cnt = 0; let hiGrad = 0;
  for (let i = 0; i < n; i += 4) {
    if (activeMask && !activeMask[i]) continue;
    const lv = L[i]!;
    sL += lv;
    sL2 += lv * lv;
    if (mag[i]! > 0.07) hiGrad += 1;
    cnt += 1;
  }
  const meanL = sL / Math.max(1, cnt);
  const stdL = Math.sqrt(Math.max(0, sL2 / Math.max(1, cnt) - meanL * meanL));
  const totalLines = outerSubs.length + innerSubs.length - (subjectOnly ? 0 : 1);
  const msg = meanL < 0.16 && stdL < 0.11
    ? 'Too dark for clean outlines. Brighten the photo or use the subject alone.'
    : stdL < 0.055
      ? 'Very low contrast. Add contrast or draw the subject alone.'
      : totalLines < 3
        ? 'Few outlines stood out. Try raising Detail or drawing the subject alone.'
        : (hiGrad / Math.max(1, cnt) > 0.62 && !subjectOnly && hasSubject)
          ? 'Busy texture in this photo. Drawing the subject alone gives cleaner lines.'
          : null;

  const toContent = (subs: VectorSubpath[], pfx: string, width: number): VectorContent => ({
    shapes: subs.map((sub, i) => ({
      id: `${pfx}-${(i + 1).toString()}`,
      path: { subpaths: [sub] },
      fill: { color: '#000000', alpha: 0, enabled: false },
      stroke: { color: '#000000', alpha: 1, width, enabled: true, cap: 'round', join: 'round' } satisfies VectorStroke,
    })),
  });

  hooks.onProgress?.(1);
  return {
    kind: 'coloring',
    scope: subjectOnly ? 'subject' : 'whole',
    width: w,
    height: h,
    hasSubject,
    outerLines: toContent(outerSubs, 'coloring-out', outerW),
    innerLines: toContent(innerSubs, 'coloring-in', innerW),
    numberLines: { shapes: [] },
    palette: [],
    numbers: [],
    referenceImage: null,
    quality: {
      good: !msg,
      message: msg,
      offerSubjectAlone: Boolean(msg && hasSubject && !subjectOnly),
      regionCount: Math.max(0, totalLines),
    },
    outerStrokeWidth: outerW,
    innerStrokeWidth: innerW,
  };
}
