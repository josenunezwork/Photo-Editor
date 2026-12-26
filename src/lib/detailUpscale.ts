import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

/**
 * Tiled, model-free detail-preserving image enlargement for Image Size:
 * 1) Directional Cubic Convolution Interpolation (DCCI, Zhou–Shen–Dong 2012) in linear light to follow edges
 *    along 0°/90°/45°/135° without stair-stepping, colour shift, or invented texture.
 * 2) Exact Lanczos-3 Iterative Back-Projection (IBP) with smooth C2 B-spline residual updates so shrinking
 *    the result back matches the original without 4×4 block boundaries or ringing halos.
 * 3) Halo-free Contrast-Adaptive Sharpening (CAS), cored to leave sky, skin and film grain untouched and
 *    strictly clamped to each pixel's 3×3 local luminance range so halos cannot form.
 */

export const DETAIL_UPSCALE_DEFAULT_CRISPNESS = 0.5;
export const DETAIL_UPSCALE_TILE_CORE = 512;
const SOURCE_OVERLAP_PAD = 18;
const MAX_DEST_OVERLAP_PAD = 64;
const SOURCE_GUARD_PAD = 6;
const DCCI_AXIS_THRESHOLD = 1.35;
const DCCI_DOUBLE2_THRESHOLD = 2.7;
const MAX_IBP_SCALE = 8;
const LIN_LUT_SIZE = 65_536;

let srgbToLinLut: Float32Array | null = null;
let linToSrgbLut: Uint8Array | null = null;
let linToSqrtLut: Float32Array | null = null;

function ensureLuts(): {
  readonly srgbToLin: Float32Array;
  readonly linToSrgb: Uint8Array;
  readonly linToSqrt: Float32Array;
} {
  if (!srgbToLinLut || !linToSrgbLut || !linToSqrtLut) {
    const toLin = new Float32Array(256);
    for (let i = 0; i < 256; i += 1) toLin[i] = srgbToLinearChannel(i / 255);
    const toSrgb = new Uint8Array(LIN_LUT_SIZE + 1);
    const toSqrt = new Float32Array(LIN_LUT_SIZE + 1);
    for (let i = 0; i <= LIN_LUT_SIZE; i += 1) {
      const v = i / LIN_LUT_SIZE;
      toSrgb[i] = Math.round(Math.max(0, Math.min(1, linearToSrgbChannel(v))) * 255);
      toSqrt[i] = Math.sqrt(v);
    }
    srgbToLinLut = toLin;
    linToSrgbLut = toSrgb;
    linToSqrtLut = toSqrt;
  }
  return { srgbToLin: srgbToLinLut, linToSrgb: linToSrgbLut, linToSqrt: linToSqrtLut };
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function cubicCatmullRom(t: number): number {
  const x = t < 0 ? -t : t;
  if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
  if (x < 2) return ((-0.5 * x + 2.5) * x - 4) * x + 2;
  return 0;
}

function cubicBSpline(t: number): number {
  const x = t < 0 ? -t : t;
  if (x < 1) return (0.5 * x - 1) * x * x + 2 / 3;
  if (x < 2) {
    const u = 2 - x;
    return (u * u * u) / 6;
  }
  return 0;
}

function fastLuma(r: number, g: number, b: number, sqrtLut: Float32Array): number {
  const ri = r <= 0 ? 0 : r >= 1 ? LIN_LUT_SIZE : (r * LIN_LUT_SIZE + 0.5) | 0;
  const gi = g <= 0 ? 0 : g >= 1 ? LIN_LUT_SIZE : (g * LIN_LUT_SIZE + 0.5) | 0;
  const bi = b <= 0 ? 0 : b >= 1 ? LIN_LUT_SIZE : (b * LIN_LUT_SIZE + 0.5) | 0;
  return 0.299 * sqrtLut[ri]! + 0.587 * sqrtLut[gi]! + 0.114 * sqrtLut[bi]!;
}

function dcciDouble2x(
  src: Float32Array,
  sw: number,
  sh: number,
  channels: 3 | 4,
  sqrtLut: Float32Array,
): { readonly data: Float32Array; readonly width: number; readonly height: number } {
  const dw = sw * 2 - 1;
  const dh = sh * 2 - 1;
  const out = new Float32Array(dw * dh * channels);
  const Y = new Float32Array(dw * dh);

  for (let y = 0; y < sh; y += 1) {
    const sRow = y * sw * channels;
    const dRow = y * 2 * dw;
    for (let x = 0; x < sw; x += 1) {
      const si = sRow + x * channels;
      const di = (dRow + x * 2) * channels;
      const r = src[si]!;
      const g = src[si + 1]!;
      const b = src[si + 2]!;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      if (channels === 4) out[di + 3] = src[si + 3]!;
      Y[dRow + x * 2] = fastLuma(r, g, b, sqrtLut);
    }
  }

  const maxX = dw - 1;
  const maxY = dh - 1;
  const eps = 1e-4;
  const getY = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x > maxX ? maxX : x;
    const cy = y < 0 ? 0 : y > maxY ? maxY : y;
    return Y[cy * dw + cx]!;
  };
  const getOff = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x > maxX ? maxX : x;
    const cy = y < 0 ? 0 : y > maxY ? maxY : y;
    return (cy * dw + cx) * channels;
  };

  // Pass 1: diagonal centers (2x+1, 2y+1) using 45° vs 135° 4-tap cubic convolution.
  for (let y = 1; y < dh; y += 2) {
    for (let x = 1; x < dw; x += 2) {
      let d45 = 0;
      let d135 = 0;
      for (let oy = -2; oy <= 2; oy += 2) {
        const ym = y + oy - 1;
        const yp = y + oy + 1;
        for (let ox = -2; ox <= 2; ox += 2) {
          const xm = x + ox - 1;
          const xp = x + ox + 1;
          const g135 = getY(xm, ym) - getY(xp, yp);
          const g45 = getY(xp, ym) - getY(xm, yp);
          d135 += g135 < 0 ? -g135 : g135;
          d45 += g45 < 0 ? -g45 : g45;
        }
      }
      const p45 = d45 + eps;
      const p45_2 = p45 * p45;
      const w45 = 1 / (p45_2 * p45_2);
      const p135 = d135 + eps;
      const p135_2 = p135 * p135;
      const w135 = 1 / (p135_2 * p135_2);
      const invW = 1 / (w45 + w135);
      const a45 = w45 * invW;
      const a135 = w135 * invW;

      const i135_0 = getOff(x - 3, y - 3);
      const i135_1 = getOff(x - 1, y - 1);
      const i135_2 = getOff(x + 1, y + 1);
      const i135_3 = getOff(x + 3, y + 3);
      const i45_0 = getOff(x + 3, y - 3);
      const i45_1 = getOff(x + 1, y - 1);
      const i45_2 = getOff(x - 1, y + 1);
      const i45_3 = getOff(x - 3, y + 3);
      const di = (y * dw + x) * channels;
      for (let c = 0; c < channels; c += 1) {
        const n0 = out[i135_1 + c]!;
        const n1 = out[i135_2 + c]!;
        const n2 = out[i45_1 + c]!;
        const n3 = out[i45_2 + c]!;
        const v135 = (-out[i135_0 + c]! + 9 * (n0 + n1) - out[i135_3 + c]!) * 0.0625;
        const v45 = (-out[i45_0 + c]! + 9 * (n2 + n3) - out[i45_3 + c]!) * 0.0625;
        const v = a45 * v45 + a135 * v135;
        let lo = n0 < n1 ? n0 : n1;
        let hi = n0 > n1 ? n0 : n1;
        if (n2 < lo) lo = n2; else if (n2 > hi) hi = n2;
        if (n3 < lo) lo = n3; else if (n3 > hi) hi = n3;
        // Clamp strictly to the 4 nearest neighbors in linear light: a linear overshoot near black expands into a dark sRGB halo.
        const bounded = v < lo ? lo : v > hi ? hi : v;
        out[di + c] = clamp01(bounded);
      }
      Y[y * dw + x] = fastLuma(out[di]!, out[di + 1]!, out[di + 2]!, sqrtLut);
    }
  }

  // Pass 2: orthogonal midpoints (2x+1, 2y) and (2x, 2y+1) using 0° vs 90° 4-tap cubic convolution.
  for (let y = 0; y < dh; y += 1) {
    const startX = (y & 1) === 0 ? 1 : 0;
    for (let x = startX; x < dw; x += 2) {
      let dH = 0;
      let dV = 0;
      for (let oy = -2; oy <= 2; oy += 2) {
        const py = y + oy;
        for (let ox = -2; ox <= 2; ox += 2) {
          const px = x + ox;
          const gH = getY(px - 1, py) - getY(px + 1, py);
          const gV = getY(px, py - 1) - getY(px, py + 1);
          dH += gH < 0 ? -gH : gH;
          dV += gV < 0 ? -gV : gV;
        }
      }
      const pH = dH + eps;
      const pH2 = pH * pH;
      const wH = 1 / (pH2 * pH2);
      const pV = dV + eps;
      const pV2 = pV * pV;
      const wV = 1 / (pV2 * pV2);
      const invW = 1 / (wH + wV);
      const aH = wH * invW;
      const aV = wV * invW;

      const ih0 = getOff(x - 3, y);
      const ih1 = getOff(x - 1, y);
      const ih2 = getOff(x + 1, y);
      const ih3 = getOff(x + 3, y);
      const iv0 = getOff(x, y - 3);
      const iv1 = getOff(x, y - 1);
      const iv2 = getOff(x, y + 1);
      const iv3 = getOff(x, y + 3);
      const di = (y * dw + x) * channels;
      for (let c = 0; c < channels; c += 1) {
        const n0 = out[ih1 + c]!;
        const n1 = out[ih2 + c]!;
        const n2 = out[iv1 + c]!;
        const n3 = out[iv2 + c]!;
        const vH = (-out[ih0 + c]! + 9 * (n0 + n1) - out[ih3 + c]!) * 0.0625;
        const vV = (-out[iv0 + c]! + 9 * (n2 + n3) - out[iv3 + c]!) * 0.0625;
        const v = aH * vH + aV * vV;
        let lo = n0 < n1 ? n0 : n1;
        let hi = n0 > n1 ? n0 : n1;
        if (n2 < lo) lo = n2; else if (n2 > hi) hi = n2;
        if (n3 < lo) lo = n3; else if (n3 > hi) hi = n3;
        // Clamp strictly to the 4 nearest neighbors in linear light: a linear overshoot near black expands into a dark sRGB halo.
        const bounded = v < lo ? lo : v > hi ? hi : v;
        out[di + c] = clamp01(bounded);
      }
    }
  }
  return { data: out, width: dw, height: dh };
}

interface AxisFilter {
  readonly starts: Int32Array;
  readonly counts: Int32Array;
  readonly offsets: Int32Array;
  readonly weights: Float32Array;
}

function sinc(v: number): number {
  if (v === 0) return 1;
  const r = Math.PI * v;
  return Math.sin(r) / r;
}

/**
 * Exact 1D resampling table mapping a padded tile axis to the exact global pixel grid.
 * Uses Catmull-Rom when enlarging (or matching) and Lanczos-3 when reducing (including IBP downsampling).
 */
function buildTileAxisFilter(
  inputSize: number,
  outputSize: number,
  coordForOutput: (outIdx: number) => number,
  radiusScale: number,
  kernel: 'catmull-rom' | 'bspline' | 'lanczos3',
): AxisFilter {
  const starts = new Int32Array(outputSize);
  const counts = new Int32Array(outputSize);
  const offsets = new Int32Array(outputSize);
  const baseRadius = kernel === 'lanczos3' ? 3 * radiusScale : 2 * radiusScale;
  const maxIdx = inputSize - 1;
  let totalWeights = 0;
  for (let i = 0; i < outputSize; i += 1) {
    const center = Math.max(0, Math.min(maxIdx, coordForOutput(i)));
    const start = Math.max(0, Math.ceil(center - baseRadius));
    const end = Math.min(maxIdx, Math.floor(center + baseRadius));
    const count = Math.max(1, end - start + 1);
    starts[i] = end >= start ? start : Math.max(0, Math.min(maxIdx, Math.round(center)));
    counts[i] = count;
    offsets[i] = totalWeights;
    totalWeights += count;
  }
  const weights = new Float32Array(totalWeights);
  for (let i = 0; i < outputSize; i += 1) {
    const center = Math.max(0, Math.min(maxIdx, coordForOutput(i)));
    const start = starts[i]!;
    const count = counts[i]!;
    const off = offsets[i]!;
    let sum = 0;
    for (let k = 0; k < count; k += 1) {
      const dist = Math.abs(start + k - center) / radiusScale;
      let w: number;
      if (kernel === 'lanczos3') w = dist < 3 ? sinc(dist) * sinc(dist / 3) : 0;
      else if (kernel === 'bspline') w = cubicBSpline(dist);
      else w = cubicCatmullRom(dist);
      weights[off + k] = w;
      sum += w;
    }
    if (Math.abs(sum) > 1e-7) {
      const inv = 1 / sum;
      for (let k = 0; k < count; k += 1) weights[off + k]! *= inv;
    } else {
      weights[off] = 1;
    }
  }
  return { starts, counts, offsets, weights };
}

function resampleSeparable(
  src: Float32Array,
  sw: number,
  dstW: number,
  dstH: number,
  channels: 3 | 4,
  xFilter: AxisFilter,
  yFilter: AxisFilter,
  clampOutput: boolean,
): Float32Array {
  const tmp = new Float32Array(sw * dstH * channels);
  const srcRowLen = sw * channels;
  for (let y = 0; y < dstH; y += 1) {
    const start = yFilter.starts[y]!;
    const count = yFilter.counts[y]!;
    const off = yFilter.offsets[y]!;
    const dstRow = y * srcRowLen;
    for (let k = 0; k < count; k += 1) {
      const w = yFilter.weights[off + k]!;
      const inRow = (start + k) * srcRowLen;
      for (let i = 0; i < srcRowLen; i += 1) {
        tmp[dstRow + i]! += src[inRow + i]! * w;
      }
    }
  }
  const out = new Float32Array(dstW * dstH * channels);
  for (let y = 0; y < dstH; y += 1) {
    const inRow = y * srcRowLen;
    const outRow = y * dstW * channels;
    for (let x = 0; x < dstW; x += 1) {
      const start = xFilter.starts[x]!;
      const count = xFilter.counts[x]!;
      const off = xFilter.offsets[x]!;
      const d = outRow + x * channels;
      for (let c = 0; c < channels; c += 1) {
        let acc = 0;
        for (let k = 0; k < count; k += 1) {
          acc += tmp[inRow + (start + k) * channels + c]! * xFilter.weights[off + k]!;
        }
        out[d + c] = clampOutput ? clamp01(acc) : acc;
      }
    }
  }
  return out;
}

function processTile(
  source: Uint8Array,
  sw: number,
  sh: number,
  dstW: number,
  dstH: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  crispness: number,
  output: Uint8Array,
): void {
  const { srgbToLin, linToSrgb, linToSqrt } = ensureLuts();
  const scaleX = dstW / sw;
  const scaleY = dstH / sh;
  const invScaleX = sw / dstW;
  const invScaleY = sh / dstH;

  // Skip 2D DCCI doubling below 1.35x (where doubling + downsampling adds cost with no visible gain)
  // and double only as many times as both axes exceed the threshold so slight or single-axis stretches stay fast.
  const doublingsX = scaleX > DCCI_DOUBLE2_THRESHOLD ? 2 : scaleX > DCCI_AXIS_THRESHOLD ? 1 : 0;
  const doublingsY = scaleY > DCCI_DOUBLE2_THRESHOLD ? 2 : scaleY > DCCI_AXIS_THRESHOLD ? 1 : 0;
  const doublings = Math.min(doublingsX, doublingsY);
  const runIbp = scaleX >= 1 && scaleY >= 1 && scaleX <= MAX_IBP_SCALE && scaleY <= MAX_IBP_SCALE;

  // Cap tile overlap in destination pixels so high enlargement ratios (20x-250x) keep per-tile scratch bounded.
  const padSource = doublings > 0 ? SOURCE_OVERLAP_PAD : 12;
  const destPadX = Math.min(MAX_DEST_OVERLAP_PAD, runIbp ? Math.ceil(padSource * Math.max(1, scaleX)) : 4);
  const destPadY = Math.min(MAX_DEST_OVERLAP_PAD, runIbp ? Math.ceil(padSource * Math.max(1, scaleY)) : 4);

  const pdx0 = Math.max(0, dx0 - destPadX);
  const pdx1 = Math.min(dstW, dx1 + destPadX);
  const pdy0 = Math.max(0, dy0 - destPadY);
  const pdy1 = Math.min(dstH, dy1 + destPadY);
  const tdw = pdx1 - pdx0;
  const tdh = pdy1 - pdy0;

  // Source sub-rect covered by [pdx0, pdx1) x [pdy0, pdy1) for exact IBP alignment without out-of-tile clamping.
  const pgxMin = (pdx0 + 0.5) * invScaleX - 0.5;
  const pgxMax = (pdx1 - 0.5) * invScaleX - 0.5;
  const pgyMin = (pdy0 + 0.5) * invScaleY - 0.5;
  const pgyMax = (pdy1 - 0.5) * invScaleY - 0.5;
  const ibpSx0 = Math.max(0, Math.floor(pgxMin));
  const ibpSx1 = Math.min(sw, Math.ceil(pgxMax) + 1);
  const ibpSy0 = Math.max(0, Math.floor(pgyMin));
  const ibpSy1 = Math.min(sh, Math.ceil(pgyMax) + 1);

  // Small source guard outside [ibpSx0, ibpSx1) supplies full DCCI and Catmull-Rom taps without blowing up memory.
  const sx0 = Math.max(0, ibpSx0 - SOURCE_GUARD_PAD);
  const sx1 = Math.min(sw, ibpSx1 + SOURCE_GUARD_PAD);
  const sy0 = Math.max(0, ibpSy0 - SOURCE_GUARD_PAD);
  const sy1 = Math.min(sh, ibpSy1 + SOURCE_GUARD_PAD);
  const tsw = sx1 - sx0;
  const tsh = sy1 - sy0;

  // Check opacity across this tile so opaque photos stay on the faster 3-channel path.
  let allOpaque = true;
  for (let y = sy0; y < sy1 && allOpaque; y += 1) {
    let p = (y * sw + sx0) * 4 + 3;
    for (let x = sx0; x < sx1; x += 1, p += 4) {
      if (source[p] !== 255) {
        allOpaque = false;
        break;
      }
    }
  }

  const channels: 3 | 4 = allOpaque ? 3 : 4;
  const srcLin = new Float32Array(tsw * tsh * channels);
  for (let ty = 0; ty < tsh; ty += 1) {
    let sp = ((sy0 + ty) * sw + sx0) * 4;
    let dp = ty * tsw * channels;
    if (allOpaque) {
      for (let tx = 0; tx < tsw; tx += 1, sp += 4, dp += 3) {
        srcLin[dp] = srgbToLin[source[sp]!]!;
        srcLin[dp + 1] = srgbToLin[source[sp + 1]!]!;
        srcLin[dp + 2] = srgbToLin[source[sp + 2]!]!;
      }
    } else {
      for (let tx = 0; tx < tsw; tx += 1, sp += 4, dp += 4) {
        const a = source[sp + 3]! / 255;
        srcLin[dp] = srgbToLin[source[sp]!]! * a;
        srcLin[dp + 1] = srgbToLin[source[sp + 1]!]! * a;
        srcLin[dp + 2] = srgbToLin[source[sp + 2]!]! * a;
        srcLin[dp + 3] = a;
      }
    }
  }

  // Stage 1: Iterative 2x DCCI in linear light (1 doubling for 1.35x-2.7x, 2 doublings above 2.7x).
  let curData: Float32Array = srcLin;
  let curW = tsw;
  let curH = tsh;
  for (let d = 0; d < doublings; d += 1) {
    if (curW < 2 || curH < 2) break;
    const next = dcciDouble2x(curData, curW, curH, channels, linToSqrt);
    curData = next.data;
    curW = next.width;
    curH = next.height;
  }
  const dcciStepX = (curW > 1 && tsw > 1) ? (curW - 1) / (tsw - 1) : 1;
  const dcciStepY = (curH > 1 && tsh > 1) ? (curH - 1) / (tsh - 1) : 1;

  // Map DCCI grid onto exact global half-pixel-aligned padded destination grid with interpolatory Catmull-Rom
  // (or Lanczos-3 when downsampling), then clamp to the continuous source envelope so no dark halos form.
  const xToDcci = (lx: number) => (((pdx0 + lx + 0.5) * invScaleX - 0.5) - sx0) * dcciStepX;
  const yToDcci = (ly: number) => (((pdy0 + ly + 0.5) * invScaleY - 0.5) - sy0) * dcciStepY;
  const dcciRatioX = (dcciStepX * sw) / dstW;
  const dcciRatioY = (dcciStepY * sh) / dstH;
  const xMapFilter = buildTileAxisFilter(curW, tdw, xToDcci, dcciRatioX > 1 ? dcciRatioX : 1, dcciRatioX > 1.25 ? 'lanczos3' : 'catmull-rom');
  const yMapFilter = buildTileAxisFilter(curH, tdh, yToDcci, dcciRatioY > 1 ? dcciRatioY : 1, dcciRatioY > 1.25 ? 'lanczos3' : 'catmull-rom');
  const hrLin = resampleSeparable(curData, curW, tdw, tdh, channels, xMapFilter, yMapFilter, true);

  // Stage 2: Smooth Iterative Back-Projection (IBP) using strictly positive PSF kernels (no negative lobes => no halos).
  // Clamp each IBP update to a continuous envelope of the source's local 3x3 min/max so edges never ring.
  const srcMin3 = new Float32Array(tsw * tsh * channels);
  const srcMax3 = new Float32Array(tsw * tsh * channels);
  for (let y = 0; y < tsh; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < tsh - 1 ? y + 1 : tsh - 1;
    for (let x = 0; x < tsw; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < tsw - 1 ? x + 1 : tsw - 1;
      const d = (y * tsw + x) * channels;
      for (let c = 0; c < channels; c += 1) {
        let lo = 1;
        let hi = 0;
        for (const ry of [ym, y, yp]) {
          const rb = ry * tsw;
          for (const rx of [xm, x, xp]) {
            const v = srcLin[(rb + rx) * channels + c]!;
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        }
        srcMin3[d + c] = lo;
        srcMax3[d + c] = hi;
      }
    }
  }

  // Fast continuous bilinear lookup tables for the local 3x3 min/max envelope (zero block edges, no extra scratch passes).
  const maxSx = tsw - 1;
  const maxSy = tsh - 1;
  const bx0 = new Int32Array(tdw);
  const bx1 = new Int32Array(tdw);
  const bfx = new Float32Array(tdw);
  for (let lx = 0; lx < tdw; lx += 1) {
    const cx = Math.max(0, Math.min(maxSx, (pdx0 + lx + 0.5) * invScaleX - 0.5 - sx0));
    const ix = Math.floor(cx);
    bx0[lx] = ix * channels;
    bx1[lx] = (ix < maxSx ? ix + 1 : maxSx) * channels;
    bfx[lx] = cx - ix;
  }

  const clampToEnvelope = (target: Float32Array) => {
    for (let ly = 0; ly < tdh; ly += 1) {
      const cy = Math.max(0, Math.min(maxSy, (pdy0 + ly + 0.5) * invScaleY - 0.5 - sy0));
      const iy = Math.floor(cy);
      const fy = cy - iy;
      const omfy = 1 - fy;
      const r0 = iy * tsw * channels;
      const r1 = (iy < maxSy ? iy + 1 : maxSy) * tsw * channels;
      const outRow = ly * tdw * channels;
      for (let lx = 0; lx < tdw; lx += 1) {
        const fx = bfx[lx]!;
        const omfx = 1 - fx;
        const w00 = omfx * omfy;
        const w01 = fx * omfy;
        const w10 = omfx * fy;
        const w11 = fx * fy;
        const o0 = bx0[lx]!;
        const o1 = bx1[lx]!;
        const i00 = r0 + o0;
        const i01 = r0 + o1;
        const i10 = r1 + o0;
        const i11 = r1 + o1;
        const d = outRow + lx * channels;
        for (let c = 0; c < channels; c += 1) {
          const lo = srcMin3[i00 + c]! * w00 + srcMin3[i01 + c]! * w01 + srcMin3[i10 + c]! * w10 + srcMin3[i11 + c]! * w11;
          const hi = srcMax3[i00 + c]! * w00 + srcMax3[i01 + c]! * w01 + srcMax3[i10 + c]! * w10 + srcMax3[i11 + c]! * w11;
          const v = target[d + c]!;
          target[d + c] = v < lo ? lo : v > hi ? hi : v;
        }
      }
    }
  };
  clampToEnvelope(hrLin);

  if (runIbp) {
    const ibpSw = ibpSx1 - ibpSx0;
    const ibpSh = ibpSy1 - ibpSy0;
    const ibpIters = doublings === 0
      ? (crispness < 0.2 ? 1 : 2)
      : (crispness < 0.2 ? 2 : crispness > 0.75 ? 4 : 3);
    const ibpAlpha = 0.55 + 0.30 * crispness;
    const downX = buildTileAxisFilter(tdw, ibpSw, (lx) => (ibpSx0 + lx + 0.5) * scaleX - 0.5 - pdx0, Math.max(1, scaleX) * 0.5, 'bspline');
    const downY = buildTileAxisFilter(tdh, ibpSh, (ly) => (ibpSy0 + ly + 0.5) * scaleY - 0.5 - pdy0, Math.max(1, scaleY) * 0.5, 'bspline');
    const upX = buildTileAxisFilter(ibpSw, tdw, (lx) => (pdx0 + lx + 0.5) * invScaleX - 0.5 - ibpSx0, 1, 'bspline');
    const upY = buildTileAxisFilter(ibpSh, tdh, (ly) => (pdy0 + ly + 0.5) * invScaleY - 0.5 - ibpSy0, 1, 'bspline');

    let ibpSrc: Float32Array;
    if (ibpSx0 === sx0 && ibpSx1 === sx1 && ibpSy0 === sy0 && ibpSy1 === sy1) {
      ibpSrc = srcLin;
    } else {
      ibpSrc = new Float32Array(ibpSw * ibpSh * channels);
      const ox = ibpSx0 - sx0;
      const oy = ibpSy0 - sy0;
      const rowFloats = ibpSw * channels;
      for (let ry = 0; ry < ibpSh; ry += 1) {
        const srcOff = ((oy + ry) * tsw + ox) * channels;
        ibpSrc.set(srcLin.subarray(srcOff, srcOff + rowFloats), ry * rowFloats);
      }
    }

    const errSrc = new Float32Array(ibpSw * ibpSh * channels);
    for (let iter = 0; iter < ibpIters; iter += 1) {
      const down = resampleSeparable(hrLin, tdw, ibpSw, ibpSh, channels, downX, downY, false);
      for (let i = 0; i < errSrc.length; i += 1) {
        errSrc[i] = ibpSrc[i]! - down[i]!;
      }
      const upErr = resampleSeparable(errSrc, ibpSw, tdw, tdh, channels, upX, upY, false);
      for (let i = 0; i < hrLin.length; i += 1) {
        hrLin[i] = hrLin[i]! + ibpAlpha * upErr[i]!;
      }
      clampToEnvelope(hrLin);
    }
  }

  // Un-premultiply linear RGB for alpha tiles before perceptual CAS sharpening.
  if (!allOpaque) {
    for (let i = 0; i < hrLin.length; i += 4) {
      const a = hrLin[i + 3]!;
      if (a > 1e-4) {
        const invA = 1 / a;
        hrLin[i] = clamp01(hrLin[i]! * invA);
        hrLin[i + 1] = clamp01(hrLin[i + 1]! * invA);
        hrLin[i + 2] = clamp01(hrLin[i + 2]! * invA);
      } else {
        hrLin[i] = 0;
        hrLin[i + 1] = 0;
        hrLin[i + 2] = 0;
      }
    }
  }

  // Stage 3: Halo-Free Contrast-Adaptive Sharpening (CAS), strictly clamped to 3x3 local [minY, maxY].
  const hrY = new Float32Array(tdw * tdh);
  for (let i = 0, q = 0; i < tdw * tdh; i += 1, q += channels) {
    hrY[i] = fastLuma(hrLin[q]!, hrLin[q + 1]!, hrLin[q + 2]!, linToSqrt);
  }
  const sharpGain = 0.06 + 0.74 * crispness;
  const coring = 0.012 - 0.005 * crispness;

  const coreLx0 = dx0 - pdx0;
  const coreLx1 = dx1 - pdx0;
  const coreLy0 = dy0 - pdy0;
  const coreLy1 = dy1 - pdy0;

  for (let ly = coreLy0; ly < coreLy1; ly += 1) {
    const rM = (ly > 0 ? ly - 1 : 0) * tdw;
    const r0 = ly * tdw;
    const rP = (ly < tdh - 1 ? ly + 1 : tdh - 1) * tdw;
    const gy = pdy0 + ly;
    let outP = (gy * dstW + dx0) * 4;
    for (let lx = coreLx0; lx < coreLx1; lx += 1, outP += 4) {
      const xm = lx > 0 ? lx - 1 : 0;
      const xp = lx < tdw - 1 ? lx + 1 : tdw - 1;
      const idx = r0 + lx;
      const c = hrY[idx]!;
      const n = hrY[rM + lx]!;
      const s = hrY[rP + lx]!;
      const w = hrY[r0 + xm]!;
      const e = hrY[r0 + xp]!;
      const nw = hrY[rM + xm]!;
      const ne = hrY[rM + xp]!;
      const swY = hrY[rP + xm]!;
      const se = hrY[rP + xp]!;
      const minY = Math.min(c, n, s, w, e, nw, ne, swY, se);
      const maxY = Math.max(c, n, s, w, e, nw, ne, swY, se);
      const meanY = (4 * c + 2 * (n + s + w + e) + (nw + ne + swY + se)) * 0.0625;
      const detail = c - meanY;
      const absD = detail < 0 ? -detail : detail;
      const q = idx * channels;
      let r = hrLin[q]!;
      let g = hrLin[q + 1]!;
      let b = hrLin[q + 2]!;
      const alpha = allOpaque ? 1 : hrLin[q + 3]!;
      if (absD > coring && maxY - minY > 0.015 && c > 1e-4 && alpha > 0.5) {
        const cored = (absD - coring) * (detail > 0 ? 1 : -1);
        const alphaGate = alpha >= 0.95 ? 1 : (alpha - 0.5) / 0.45;
        const amp = sharpGain * alphaGate * (1 - 0.3 * (maxY - minY));
        const cand = c + amp * cored * 2.4;
        const targetY = cand < minY ? minY : cand > maxY ? maxY : cand;
        const ratio = targetY / c;
        const linScale = ratio * ratio;
        r *= linScale;
        g *= linScale;
        b *= linScale;
      }
      const ri = r <= 0 ? 0 : r >= 1 ? LIN_LUT_SIZE : (r * LIN_LUT_SIZE + 0.5) | 0;
      const gi = g <= 0 ? 0 : g >= 1 ? LIN_LUT_SIZE : (g * LIN_LUT_SIZE + 0.5) | 0;
      const bi = b <= 0 ? 0 : b >= 1 ? LIN_LUT_SIZE : (b * LIN_LUT_SIZE + 0.5) | 0;
      output[outP] = linToSrgb[ri]!;
      output[outP + 1] = linToSrgb[gi]!;
      output[outP + 2] = linToSrgb[bi]!;
      output[outP + 3] = allOpaque ? 255 : Math.round(clamp01(alpha) * 255);
    }
  }
}

export interface DetailUpscaleInput {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface DetailUpscaleOptions {
  /** 0 = natural, 1 = crisp. Defaults to 0.5. */
  readonly crispness?: number;
  /** Output tile core size in pixels. Defaults to 512. */
  readonly tileCore?: number;
  readonly onProgress?: (fraction: number) => void;
  readonly shouldCancel?: () => boolean;
}

/**
 * Enlarges an RGBA8 sRGB image with detail-preserving edge-directed interpolation, linear-light IBP,
 * and halo-free contrast-adaptive sharpening, tiled with overlap for bounded memory and zero seams.
 * Returns `null` when `shouldCancel()` becomes true before completion.
 */
export function detailUpscaleRgba(
  source: DetailUpscaleInput,
  targetWidth: number,
  targetHeight: number,
  options: DetailUpscaleOptions = {},
): Uint8Array | null {
  const { width: sw, height: sh, data } = source;
  if (
    !Number.isSafeInteger(sw) || !Number.isSafeInteger(sh) || sw < 1 || sh < 1
    || !Number.isSafeInteger(targetWidth) || !Number.isSafeInteger(targetHeight) || targetWidth < 1 || targetHeight < 1
    || data.byteLength !== sw * sh * 4
  ) {
    throw new Error('Invalid dimensions for detail upscale.');
  }
  const crispness = clamp01(options.crispness ?? DETAIL_UPSCALE_DEFAULT_CRISPNESS);
  const tileCore = Math.max(64, Math.round(options.tileCore ?? DETAIL_UPSCALE_TILE_CORE));

  // Degenerate 1px sources, reductions, or mixed-axis shrinks use exact anti-aliased linear-light resampling.
  if (sw < 2 || sh < 2 || targetWidth < sw || targetHeight < sh || (targetWidth <= sw && targetHeight <= sh)) {
    return fallbackLinearResample(source, targetWidth, targetHeight);
  }

  const output = new Uint8Array(targetWidth * targetHeight * 4);
  const tilesX = Math.ceil(targetWidth / tileCore);
  const tilesY = Math.ceil(targetHeight / tileCore);
  const totalTiles = tilesX * tilesY;
  let completed = 0;

  for (let ty = 0; ty < tilesY; ty += 1) {
    const dy0 = ty * tileCore;
    const dy1 = Math.min(targetHeight, dy0 + tileCore);
    for (let tx = 0; tx < tilesX; tx += 1) {
      if (options.shouldCancel?.()) return null;
      const dx0 = tx * tileCore;
      const dx1 = Math.min(targetWidth, dx0 + tileCore);
      processTile(data, sw, sh, targetWidth, targetHeight, dx0, dy0, dx1, dy1, crispness, output);
      completed += 1;
      options.onProgress?.(completed / totalTiles);
    }
  }
  return output;
}

/**
 * Cooperative async sibling of {@link detailUpscaleRgba}: yields between tiles when running on the main thread
 * (used only when Web Workers cannot start so the window stays responsive and Cancel remains immediate).
 */
export async function detailUpscaleRgbaCooperative(
  source: DetailUpscaleInput,
  targetWidth: number,
  targetHeight: number,
  options: DetailUpscaleOptions = {},
): Promise<Uint8Array | null> {
  const { width: sw, height: sh, data } = source;
  if (
    !Number.isSafeInteger(sw) || !Number.isSafeInteger(sh) || sw < 1 || sh < 1
    || !Number.isSafeInteger(targetWidth) || !Number.isSafeInteger(targetHeight) || targetWidth < 1 || targetHeight < 1
    || data.byteLength !== sw * sh * 4
  ) {
    throw new Error('Invalid dimensions for detail upscale.');
  }
  const crispness = clamp01(options.crispness ?? DETAIL_UPSCALE_DEFAULT_CRISPNESS);
  const tileCore = Math.max(64, Math.round(options.tileCore ?? DETAIL_UPSCALE_TILE_CORE));
  if (sw < 2 || sh < 2 || targetWidth < sw || targetHeight < sh || (targetWidth <= sw && targetHeight <= sh)) {
    return fallbackLinearResample(source, targetWidth, targetHeight);
  }
  const output = new Uint8Array(targetWidth * targetHeight * 4);
  const tilesX = Math.ceil(targetWidth / tileCore);
  const tilesY = Math.ceil(targetHeight / tileCore);
  const totalTiles = tilesX * tilesY;
  let completed = 0;
  for (let ty = 0; ty < tilesY; ty += 1) {
    const dy0 = ty * tileCore;
    const dy1 = Math.min(targetHeight, dy0 + tileCore);
    for (let tx = 0; tx < tilesX; tx += 1) {
      if (options.shouldCancel?.()) return null;
      const dx0 = tx * tileCore;
      const dx1 = Math.min(targetWidth, dx0 + tileCore);
      processTile(data, sw, sh, targetWidth, targetHeight, dx0, dy0, dx1, dy1, crispness, output);
      completed += 1;
      options.onProgress?.(completed / totalTiles);
      if (completed < totalTiles) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
  }
  return options.shouldCancel?.() ? null : output;
}

function fallbackLinearResample(source: DetailUpscaleInput, dstW: number, dstH: number): Uint8Array {
  const { srgbToLin, linToSrgb } = ensureLuts();
  const { width: sw, height: sh, data } = source;
  const srcLin = new Float32Array(sw * sh * 4);
  for (let i = 0; i < sw * sh * 4; i += 4) {
    const a = data[i + 3]! / 255;
    srcLin[i] = srgbToLin[data[i]!]! * a;
    srcLin[i + 1] = srgbToLin[data[i + 1]!]! * a;
    srcLin[i + 2] = srgbToLin[data[i + 2]!]! * a;
    srcLin[i + 3] = a;
  }
  const rx = sw / dstW;
  const ry = sh / dstH;
  const xFilter = buildTileAxisFilter(sw, dstW, (x) => (x + 0.5) * rx - 0.5, rx > 1 ? rx : 1, rx > 1 ? 'lanczos3' : 'catmull-rom');
  const yFilter = buildTileAxisFilter(sh, dstH, (y) => (y + 0.5) * ry - 0.5, ry > 1 ? ry : 1, ry > 1 ? 'lanczos3' : 'catmull-rom');
  const resampled = resampleSeparable(srcLin, sw, dstW, dstH, 4, xFilter, yFilter, true);
  const out = new Uint8Array(dstW * dstH * 4);
  for (let i = 0; i < out.length; i += 4) {
    const ca = clamp01(resampled[i + 3]!);
    const invA = ca > 1e-4 ? 1 / ca : 0;
    const rr = clamp01(resampled[i]! * invA);
    const gg = clamp01(resampled[i + 1]! * invA);
    const bb = clamp01(resampled[i + 2]! * invA);
    out[i] = linToSrgb[(rr * LIN_LUT_SIZE + 0.5) | 0]!;
    out[i + 1] = linToSrgb[(gg * LIN_LUT_SIZE + 0.5) | 0]!;
    out[i + 2] = linToSrgb[(bb * LIN_LUT_SIZE + 0.5) | 0]!;
    out[i + 3] = Math.round(ca * 255);
  }
  return out;
}
