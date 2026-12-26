/**
 * Linear-light CPU reference & async cancellable fallback for depth-aware circular lens blur.
 *
 * Uses the exact same optical math as `backgroundBlurShaders.ts` (sRGB<->linear, local-contrast
 * point-light expansion & shoulder rolloff, full-depth premultiplied background & foreground
 * pull-push pyramids, depth-gated Vogel circular disc gather, bounded linear-light foreground
 * decontamination, and mipmapped premultiplied subject+matte defocus when Focus leaves Subject).
 *
 * `renderBackgroundBlurCpuAsync` yields between horizontal strips so Cancel messages arriving on
 * the Web Worker interrupt immediately, and finishes 24 MP renders comfortably under 8 seconds
 * even when Focus moves off the subject.
 */

import {
  MAX_INV_Z,
  apertureToMaxRadiusPx,
  focusToInvZ,
  type BackgroundBlurParams,
  type DepthMapField,
} from './backgroundBlurDepth';

const GOLDEN_ANGLE = 2.39996323;
const MAX_PYRAMID_LEVELS = 12;

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

// Fast 4096-entry LUT for linear -> sRGB byte encoding (~10x faster than Math.pow per pixel).
const LIN_TO_SRGB_LUT_SIZE = 4096;
const LIN_TO_SRGB_LUT = Uint8Array.from({ length: LIN_TO_SRGB_LUT_SIZE + 1 }, (_, i) => {
  const c = i / LIN_TO_SRGB_LUT_SIZE;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
});

function linToSrgbByte(lin: number): number {
  if (lin <= 0) return 0;
  if (lin >= 1) return 255;
  return LIN_TO_SRGB_LUT[Math.round(lin * LIN_TO_SRGB_LUT_SIZE)]!;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function peakLinear(r: number, g: number, b: number): number {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return Math.max(lum, Math.max(r, g, b) * 0.88);
}

function liftLumFactor(r: number, g: number, b: number, surroundPeak: number): number {
  const peak = peakLinear(r, g, b);
  const brightGate = smoothstep(0.56, 0.92, peak);
  if (brightGate <= 0) return 1;
  const isolation = smoothstep(0.14, 0.52, peak - surroundPeak);
  return 1 + 5.5 * brightGate * isolation;
}

function rolloffRgb(r: number, g: number, b: number, out: [number, number, number]): void {
  const pr = r > 0 ? r : 0;
  const pg = g > 0 ? g : 0;
  const pb = b > 0 ? b : 0;
  const peak = peakLinear(pr, pg, pb);
  if (peak <= 0.94) {
    out[0] = pr;
    out[1] = pg;
    out[2] = pb;
    return;
  }
  const y = peak - 0.94;
  const mappedPeak = 0.94 + 0.06 * (1 - Math.exp(-y / 0.06));
  const scale = mappedPeak / Math.max(peak, 1e-5);
  out[0] = Math.min(1, pr * scale);
  out[1] = Math.min(1, pg * scale);
  out[2] = Math.min(1, pb * scale);
}

interface PyramidLevel {
  readonly w: number;
  readonly h: number;
  /** Premultiplied linear RGBA float buffer (`r*w, g*w, b*w, w`). */
  readonly data: Float32Array;
}

function downsampleLevel(src: PyramidLevel): PyramidLevel {
  const w = Math.max(1, Math.ceil(src.w / 2));
  const h = Math.max(1, Math.ceil(src.h / 2));
  const data = new Float32Array(w * h * 4);
  const sd = src.data;
  const sw = src.w;
  const sh = src.h;
  for (let y = 0; y < h; y += 1) {
    const sy0 = Math.min(sh - 1, y * 2);
    const sy1 = Math.min(sh - 1, sy0 + 1);
    const row0 = sy0 * sw;
    const row1 = sy1 * sw;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const sx0 = Math.min(sw - 1, x * 2);
      const sx1 = Math.min(sw - 1, sx0 + 1);
      const p00 = (row0 + sx0) * 4;
      const p10 = (row0 + sx1) * 4;
      const p01 = (row1 + sx0) * 4;
      const p11 = (row1 + sx1) * 4;
      const dst = (dstRow + x) * 4;
      data[dst] = 0.25 * (sd[p00]! + sd[p10]! + sd[p01]! + sd[p11]!);
      data[dst + 1] = 0.25 * (sd[p00 + 1]! + sd[p10 + 1]! + sd[p01 + 1]! + sd[p11 + 1]!);
      data[dst + 2] = 0.25 * (sd[p00 + 2]! + sd[p10 + 2]! + sd[p01 + 2]! + sd[p11 + 2]!);
      data[dst + 3] = 0.25 * (sd[p00 + 3]! + sd[p10 + 3]! + sd[p01 + 3]! + sd[p11 + 3]!);
    }
  }
  return { w, h, data };
}

function downsamplePullLevel(src: PyramidLevel): PyramidLevel {
  const w = Math.max(1, Math.ceil(src.w / 2));
  const h = Math.max(1, Math.ceil(src.h / 2));
  const data = new Float32Array(w * h * 4);
  const sd = src.data;
  const sw = src.w;
  const sh = src.h;
  for (let y = 0; y < h; y += 1) {
    const sy0 = Math.min(sh - 1, y * 2);
    const sy1 = Math.min(sh - 1, sy0 + 1);
    const row0 = sy0 * sw;
    const row1 = sy1 * sw;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const sx0 = Math.min(sw - 1, x * 2);
      const sx1 = Math.min(sw - 1, sx0 + 1);
      const p00 = (row0 + sx0) * 4;
      const p10 = (row0 + sx1) * 4;
      const p01 = (row1 + sx0) * 4;
      const p11 = (row1 + sx1) * 4;
      const dst = (dstRow + x) * 4;
      const wSum = Math.max(0, sd[p00 + 3]!) + Math.max(0, sd[p10 + 3]!) + Math.max(0, sd[p01 + 3]!) + Math.max(0, sd[p11 + 3]!);
      if (wSum > 0.004) {
        const inv = 1 / wSum;
        data[dst] = Math.min(12, Math.max(0, (sd[p00]! + sd[p10]! + sd[p01]! + sd[p11]!) * inv));
        data[dst + 1] = Math.min(12, Math.max(0, (sd[p00 + 1]! + sd[p10 + 1]! + sd[p01 + 1]! + sd[p11 + 1]!) * inv));
        data[dst + 2] = Math.min(12, Math.max(0, (sd[p00 + 2]! + sd[p10 + 2]! + sd[p01 + 2]! + sd[p11 + 2]!) * inv));
        data[dst + 3] = 1;
      }
    }
  }
  return { w, h, data };
}

function buildFullPullPyramid(base: PyramidLevel): PyramidLevel[] {
  const levels: PyramidLevel[] = [base];
  while (levels.length < MAX_PYRAMID_LEVELS) {
    const prev = levels[levels.length - 1]!;
    if (Math.max(prev.w, prev.h) <= 4) break;
    levels.push(downsamplePullLevel(prev));
  }
  return levels;
}

function buildBokehMips(base: PyramidLevel): PyramidLevel[] {
  const levels: PyramidLevel[] = [base];
  for (let k = 0; k < 3; k += 1) levels.push(downsampleLevel(levels[k]!));
  return levels;
}

function sampleBilinear4(level: PyramidLevel, u: number, v: number, out: [number, number, number, number]): void {
  const lw = level.w;
  const lh = level.h;
  const fx = Math.max(0, Math.min(lw - 1, u * lw - 0.5));
  const fy = Math.max(0, Math.min(lh - 1, v * lh - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = x0 + 1 < lw ? x0 + 1 : lw - 1;
  const y1 = y0 + 1 < lh ? y0 + 1 : lh - 1;
  const tx = fx - x0;
  const ty = fy - y0;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const p00 = (y0 * lw + x0) * 4;
  const p10 = (y0 * lw + x1) * 4;
  const p01 = (y1 * lw + x0) * 4;
  const p11 = (y1 * lw + x1) * 4;
  const d = level.data;
  out[0] = d[p00]! * w00 + d[p10]! * w10 + d[p01]! * w01 + d[p11]! * w11;
  out[1] = d[p00 + 1]! * w00 + d[p10 + 1]! * w10 + d[p01 + 1]! * w01 + d[p11 + 1]! * w11;
  out[2] = d[p00 + 2]! * w00 + d[p10 + 2]! * w10 + d[p01 + 2]! * w01 + d[p11 + 2]! * w11;
  out[3] = d[p00 + 3]! * w00 + d[p10 + 3]! * w10 + d[p01 + 3]! * w01 + d[p11 + 3]! * w11;
}

function buildPullPushFill(levels: readonly PyramidLevel[]): Float32Array {
  let coarse = levels[levels.length - 1]!;
  const tmp: [number, number, number, number] = [0, 0, 0, 0];
  for (let k = levels.length - 2; k >= 0; k -= 1) {
    const fine = levels[k]!;
    const fw = fine.w;
    const fh = fine.h;
    const fd = fine.data;
    const out = new Float32Array(fw * fh * 4);
    for (let y = 0; y < fh; y += 1) {
      const v = (y + 0.5) / fh;
      const rowOff = y * fw;
      for (let x = 0; x < fw; x += 1) {
        const p = (rowOff + x) * 4;
        const fa = fd[p + 3]!;
        if (fa >= 0.999) {
          out[p] = fd[p]!;
          out[p + 1] = fd[p + 1]!;
          out[p + 2] = fd[p + 2]!;
          out[p + 3] = fa;
        } else {
          const u = (x + 0.5) / fw;
          sampleBilinear4(coarse, u, v, tmp);
          if (tmp[3] > 1e-5) {
            const invA = (1 - fa) / tmp[3];
            out[p] = fd[p]! + tmp[0] * invA;
            out[p + 1] = fd[p + 1]! + tmp[1] * invA;
            out[p + 2] = fd[p + 2]! + tmp[2] * invA;
            out[p + 3] = 1;
          } else {
            out[p] = fd[p]!;
            out[p + 1] = fd[p + 1]!;
            out[p + 2] = fd[p + 2]!;
            out[p + 3] = fa;
          }
        }
      }
    }
    coarse = { w: fw, h: fh, data: out };
  }
  return coarse.data;
}

function sampleDepthBilinear(depth: DepthMapField, u: number, v: number): number {
  const dw = depth.width;
  const dh = depth.height;
  const fx = Math.max(0, Math.min(dw - 1, u * dw - 0.5));
  const fy = Math.max(0, Math.min(dh - 1, v * dh - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = x0 + 1 < dw ? x0 + 1 : dw - 1;
  const y1 = y0 + 1 < dh ? y0 + 1 : dh - 1;
  const tx = fx - x0;
  const ty = fy - y0;
  const d = depth.invZ;
  const row0 = y0 * dw;
  const row1 = y1 * dw;
  return (
    d[row0 + x0]! * (1 - tx) * (1 - ty)
    + d[row0 + x1]! * tx * (1 - ty)
    + d[row1 + x0]! * (1 - tx) * ty
    + d[row1 + x1]! * tx * ty
  );
}

export interface CpuBlurOptions {
  readonly taps?: number;
  readonly onProgress?: (fraction: number) => void;
  readonly isCancelled?: () => boolean;
}

interface PreparedCpuState {
  readonly width: number;
  readonly height: number;
  readonly bw: number;
  readonly bh: number;
  readonly maxRadiusFull: number;
  readonly maxRadiusWork: number;
  readonly focusInvZ: number;
  readonly matteScale: number;
  readonly cocSubjFull: number;
  readonly cocSubjWork: number;
  readonly subjMix: number;
  readonly l0Hdr: Float32Array;
  readonly hdrPyr: PyramidLevel[];
  readonly hdrFill: Float32Array;
  readonly cleanFill: Float32Array;
  readonly fgFill: Float32Array | null;
  readonly subjPyr: PyramidLevel[] | null;
  readonly subjBox: readonly [number, number, number, number] | null;
  readonly workDepth: Float32Array | null;
}

function prepareCpuState(
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Uint8Array | Float32Array | null,
  width: number,
  height: number,
  depth: DepthMapField,
  params: BackgroundBlurParams,
): PreparedCpuState {
  const maxRadiusFull = apertureToMaxRadiusPx(params.aperture, width, height);
  const focusInvZ = focusToInvZ(params.focus, params.hasGround);
  const isByteMatte = matte instanceof Uint8Array;
  const matteScale = isByteMatte ? 1 / 255 : 1;
  const pixels = width * height;
  // Bokeh field has no high-frequency content; capping the gather grid keeps 24 MP CPU well under 8 s
  // while native sharp floor, sharp subject, and fine hair edges composite at full resolution.
  const workScale = pixels > 12_000_000
    ? Math.min(0.45, 1600 / Math.max(width, height))
    : pixels > 4_000_000
      ? Math.min(0.5, 1800 / Math.max(width, height))
      : 1;
  const bw = Math.max(1, Math.round(width * workScale));
  const bh = Math.max(1, Math.round(height * workScale));
  const maxRadiusWork = maxRadiusFull * (bw / width);
  const cocSubjFull = matte ? Math.abs(1 - focusInvZ) * maxRadiusFull : 0;
  const cocSubjWork = cocSubjFull * (bw / width);
  const subjMix = matte ? smoothstep(0.55, 2.0, cocSubjFull) : 0;

  const l0Hdr = new Float32Array(bw * bh * 4);
  const l0Clean = new Float32Array(bw * bh * 4);
  const l0Fg = matte ? new Float32Array(bw * bh * 4) : null;
  const dilateStep = Math.max(1, Math.round(1.6 / workScale));
  const erodeStep = Math.max(1, Math.round(1.1 / workScale));
  const ringX = Math.max(6, Math.round(Math.max(16, width * 0.022)));
  const ringY = Math.max(6, Math.round(Math.max(16, height * 0.022)));
  const ringOffsets: readonly (readonly [number, number])[] = [
    [ringX, 0], [-ringX, 0], [0, ringY], [0, -ringY],
    [Math.round(ringX * 0.707), Math.round(ringY * 0.707)],
    [-Math.round(ringX * 0.707), -Math.round(ringY * 0.707)],
    [Math.round(ringX * 0.707), -Math.round(ringY * 0.707)],
    [-Math.round(ringX * 0.707), Math.round(ringY * 0.707)],
  ];

  let subjMinX = bw;
  let subjMinY = bh;
  let subjMaxX = -1;
  let subjMaxY = -1;

  for (let y = 0; y < bh; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / bh));
    const syUp = Math.max(0, sy - dilateStep);
    const syDn = Math.min(height - 1, sy + dilateStep);
    const syEUp = Math.max(0, sy - erodeStep);
    const syEDn = Math.min(height - 1, sy + erodeStep);
    const dstRow = y * bw;
    for (let x = 0; x < bw; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / bw));
      const p = (sy * width + sx) * 4;
      const r = SRGB_TO_LIN[rgba[p]!]!;
      const g = SRGB_TO_LIN[rgba[p + 1]!]!;
      const b = SRGB_TO_LIN[rgba[p + 2]!]!;
      let mDilated = 0;
      let mCenter = 0;
      let mEroded = 0;
      if (matte) {
        const sxLt = Math.max(0, sx - dilateStep);
        const sxRt = Math.min(width - 1, sx + dilateStep);
        const rawCenter = matte[sy * width + sx]!;
        mCenter = rawCenter * matteScale;
        if (mCenter > 0.002) {
          if (x < subjMinX) subjMinX = x;
          if (x > subjMaxX) subjMaxX = x;
          if (y < subjMinY) subjMinY = y;
          if (y > subjMaxY) subjMaxY = y;
        }
        mDilated = Math.max(
          rawCenter,
          matte[sy * width + sxLt]!,
          matte[sy * width + sxRt]!,
          matte[syUp * width + sx]!,
          matte[syDn * width + sx]!,
          matte[syUp * width + sxLt]!,
          matte[syUp * width + sxRt]!,
          matte[syDn * width + sxLt]!,
          matte[syDn * width + sxRt]!,
        ) * matteScale;
        const sxELt = Math.max(0, sx - erodeStep);
        const sxERt = Math.min(width - 1, sx + erodeStep);
        mEroded = Math.min(
          rawCenter,
          matte[sy * width + sxELt]!,
          matte[sy * width + sxERt]!,
          matte[syEUp * width + sx]!,
          matte[syEDn * width + sx]!,
        ) * matteScale;
      }
      const bgW = 1 - smoothstep(0.01, 0.16, mDilated);
      const cleanW = 1 - smoothstep(0.01, 0.14, mDilated);
      let lift = 1;
      if (bgW > 0.001 && peakLinear(r, g, b) > 0.56) {
        let max1 = 0;
        let max2 = 0;
        let valid = 0;
        for (let k = 0; k < 8; k += 1) {
          const [ox, oy] = ringOffsets[k]!;
          const nx = Math.max(0, Math.min(width - 1, sx + ox));
          const ny = Math.max(0, Math.min(height - 1, sy + oy));
          if (matte && matte[ny * width + nx]! * matteScale > 0.12) continue;
          const sp = (ny * width + nx) * 4;
          const pk = peakLinear(SRGB_TO_LIN[rgba[sp]!]!, SRGB_TO_LIN[rgba[sp + 1]!]!, SRGB_TO_LIN[rgba[sp + 2]!]!);
          if (pk >= max1) {
            max2 = max1;
            max1 = pk;
          } else if (pk > max2) {
            max2 = pk;
          }
          valid += 1;
        }
        const surroundPeak = valid >= 2 ? max2 : valid === 1 ? max1 : 1;
        lift = liftLumFactor(r, g, b, surroundPeak);
      }
      const dst = (dstRow + x) * 4;
      l0Hdr[dst] = r * lift * bgW;
      l0Hdr[dst + 1] = g * lift * bgW;
      l0Hdr[dst + 2] = b * lift * bgW;
      l0Hdr[dst + 3] = bgW;
      l0Clean[dst] = r * cleanW;
      l0Clean[dst + 1] = g * cleanW;
      l0Clean[dst + 2] = b * cleanW;
      l0Clean[dst + 3] = cleanW;
      if (l0Fg) {
        const fgW = smoothstep(0.78, 0.96, mEroded);
        l0Fg[dst] = r * fgW;
        l0Fg[dst + 1] = g * fgW;
        l0Fg[dst + 2] = b * fgW;
        l0Fg[dst + 3] = fgW;
      }
    }
  }

  const l0HdrLvl: PyramidLevel = { w: bw, h: bh, data: l0Hdr };
  const hdrPyr = buildBokehMips(l0HdrLvl);
  const hdrFill = buildPullPushFill(buildFullPullPyramid(l0HdrLvl));
  const cleanFill = buildPullPushFill(buildFullPullPyramid({ w: bw, h: bh, data: l0Clean }));
  const fgFill = l0Fg ? buildPullPushFill(buildFullPullPyramid({ w: bw, h: bh, data: l0Fg })) : null;

  // Pre-sample depth at working resolution once so bokeh inner loops avoid repeated bilinear math.
  let workDepth: Float32Array | null = null;
  if (params.hasGround) {
    workDepth = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y += 1) {
      const v = (y + 0.5) / bh;
      const rowOff = y * bw;
      for (let x = 0; x < bw; x += 1) {
        workDepth[rowOff + x] = sampleDepthBilinear(depth, (x + 0.5) / bw, v);
      }
    }
  }

  // Only build the subject mipmap pyramid when Focus moved off Subject.
  let subjPyr: PyramidLevel[] | null = null;
  let subjBox: readonly [number, number, number, number] | null = null;
  if (matte && fgFill && subjMix > 0.001 && subjMaxX >= subjMinX) {
    const l0Subj = new Float32Array(bw * bh * 4);
    for (let y = subjMinY; y <= subjMaxY; y += 1) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / bh));
      const dstRow = y * bw;
      for (let x = subjMinX; x <= subjMaxX; x += 1) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / bw));
        const mVal = matte[sy * width + sx]! * matteScale;
        if (mVal <= 0.002) continue;
        const p = (sy * width + sx) * 4;
        const origR = SRGB_TO_LIN[rgba[p]!]!;
        const origG = SRGB_TO_LIN[rgba[p + 1]!]!;
        const origB = SRGB_TO_LIN[rgba[p + 2]!]!;
        const dst = (dstRow + x) * 4;
        const fa = fgFill[dst + 3]!;
        const coreR = fa > 1e-4 ? fgFill[dst]! / fa : origR;
        const coreG = fa > 1e-4 ? fgFill[dst + 1]! / fa : origG;
        const coreB = fa > 1e-4 ? fgFill[dst + 2]! / fa : origB;
        const keepOrig = smoothstep(0.45, 0.92, mVal);
        l0Subj[dst] = (coreR + (origR - coreR) * keepOrig) * mVal;
        l0Subj[dst + 1] = (coreG + (origG - coreG) * keepOrig) * mVal;
        l0Subj[dst + 2] = (coreB + (origB - coreB) * keepOrig) * mVal;
        l0Subj[dst + 3] = mVal;
      }
    }
    const levels: PyramidLevel[] = [{ w: bw, h: bh, data: l0Subj }];
    for (let k = 0; k < 3; k += 1) levels.push(downsampleLevel(levels[k]!));
    subjPyr = levels;
    const pad = Math.ceil(cocSubjWork) + 2;
    subjBox = [
      Math.max(0, subjMinX - pad),
      Math.max(0, subjMinY - pad),
      Math.min(bw - 1, subjMaxX + pad),
      Math.min(bh - 1, subjMaxY + pad),
    ];
  }

  return {
    width,
    height,
    bw,
    bh,
    maxRadiusFull,
    maxRadiusWork,
    focusInvZ,
    matteScale,
    cocSubjFull,
    cocSubjWork,
    subjMix,
    l0Hdr,
    hdrPyr,
    hdrFill,
    cleanFill,
    fgFill,
    subjPyr,
    subjBox,
    workDepth,
  };
}

function buildSpiral(taps: number): { readonly tapR: Float32Array; readonly tapCos: Float32Array; readonly tapSin: Float32Array } {
  const tapR = new Float32Array(taps);
  const tapCos = new Float32Array(taps);
  const tapSin = new Float32Array(taps);
  for (let i = 0; i < taps; i += 1) {
    tapR[i] = Math.sqrt((i + 0.5) / taps);
    const theta = i * GOLDEN_ANGLE;
    tapCos[i] = Math.cos(theta);
    tapSin[i] = Math.sin(theta);
  }
  return { tapR, tapCos, tapSin };
}

function gatherBokehRows(
  state: PreparedCpuState,
  params: BackgroundBlurParams,
  bokeh: Float32Array,
  taps: number,
  spiral: { readonly tapR: Float32Array; readonly tapCos: Float32Array; readonly tapSin: Float32Array },
  yStart: number,
  yEnd: number,
): void {
  const { bw, bh, focusInvZ, hdrFill, hdrPyr, l0Hdr, maxRadiusWork, workDepth } = state;
  const maxPyrIdx = Math.min(3, hdrPyr.length - 1);
  const tapSpread = 1.42 / Math.sqrt(taps);
  const invBw = 1 / bw;
  const invBh = 1 / bh;
  const { tapR, tapCos, tapSin } = spiral;
  const sA: [number, number, number, number] = [0, 0, 0, 0];
  const sB: [number, number, number, number] = [0, 0, 0, 0];

  for (let y = yStart; y < yEnd; y += 1) {
    const v = (y + 0.5) * invBh;
    const rowOff = y * bw;
    for (let x = 0; x < bw; x += 1) {
      const u = (x + 0.5) * invBw;
      const invZ = workDepth ? workDepth[rowOff + x]! : 0;
      const coc = Math.abs(invZ - focusInvZ) * maxRadiusWork;
      const dst3 = (rowOff + x) * 3;
      const dst4 = (rowOff + x) * 4;

      if (coc < 0.55) {
        const wa = l0Hdr[dst4 + 3]!;
        if (wa > 0.01) {
          const invWa = 1 / wa;
          bokeh[dst3] = l0Hdr[dst4]! * invWa;
          bokeh[dst3 + 1] = l0Hdr[dst4 + 1]! * invWa;
          bokeh[dst3 + 2] = l0Hdr[dst4 + 2]! * invWa;
        } else {
          const invFa = 1 / Math.max(1e-5, hdrFill[dst4 + 3]!);
          bokeh[dst3] = hdrFill[dst4]! * invFa;
          bokeh[dst3 + 1] = hdrFill[dst4 + 1]! * invFa;
          bokeh[dst3 + 2] = hdrFill[dst4 + 2]! * invFa;
        }
        continue;
      }

      const lod = Math.max(0, Math.min(maxPyrIdx, Math.log2(Math.max(1, coc * tapSpread))));
      const loIdx = Math.floor(lod);
      const hiIdx = Math.min(maxPyrIdx, loIdx + 1);
      const frac = lod - loIdx;
      const loLvl = hdrPyr[loIdx]!;
      const hiLvl = hdrPyr[hiIdx]!;
      const useInterp = frac > 0.01 && hiIdx !== loIdx;

      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accW = 0;

      for (let i = 0; i < taps; i += 1) {
        const distPx = tapR[i]! * coc;
        const tu = Math.max(0.0005, Math.min(0.9995, u + tapCos[i]! * distPx * invBw));
        const tv = Math.max(0.0005, Math.min(0.9995, v + tapSin[i]! * distPx * invBh));
        let reach = 1;
        if (workDepth) {
          const tx = Math.min(bw - 1, Math.floor(tu * bw));
          const ty = Math.min(bh - 1, Math.floor(tv * bh));
          const tapCoc = Math.abs(workDepth[ty * bw + tx]! - focusInvZ) * maxRadiusWork;
          if (tapCoc < coc) {
            reach = 1 - smoothstep(Math.max(0, tapCoc - 0.75), tapCoc + 1.5, distPx);
          }
        }
        if (reach <= 0.001) continue;
        sampleBilinear4(loLvl, tu, tv, sA);
        if (useInterp) {
          sampleBilinear4(hiLvl, tu, tv, sB);
          const oneMinus = 1 - frac;
          accR += (sA[0] * oneMinus + sB[0] * frac) * reach;
          accG += (sA[1] * oneMinus + sB[1] * frac) * reach;
          accB += (sA[2] * oneMinus + sB[2] * frac) * reach;
          accW += (sA[3] * oneMinus + sB[3] * frac) * reach;
        } else {
          accR += sA[0] * reach;
          accG += sA[1] * reach;
          accB += sA[2] * reach;
          accW += sA[3] * reach;
        }
      }

      if (accW > 1e-4) {
        const invW = 1 / accW;
        bokeh[dst3] = accR * invW;
        bokeh[dst3 + 1] = accG * invW;
        bokeh[dst3 + 2] = accB * invW;
      } else {
        const invFa = 1 / Math.max(1e-5, hdrFill[dst4 + 3]!);
        bokeh[dst3] = hdrFill[dst4]! * invFa;
        bokeh[dst3 + 1] = hdrFill[dst4 + 1]! * invFa;
        bokeh[dst3 + 2] = hdrFill[dst4 + 2]! * invFa;
      }
    }
  }
  void params;
}

function gatherSubjectBokehRows(
  state: PreparedCpuState,
  subjBokeh: Float32Array,
  taps: number,
  spiral: { readonly tapR: Float32Array; readonly tapCos: Float32Array; readonly tapSin: Float32Array },
  yStart: number,
  yEnd: number,
): void {
  const { bw, bh, cocSubjWork, subjBox, subjPyr } = state;
  if (!subjPyr || !subjBox) return;
  const [minX, , maxX] = subjBox;
  const maxPyrIdx = Math.min(3, subjPyr.length - 1);
  const lod = Math.max(0, Math.min(maxPyrIdx, Math.log2(Math.max(1, cocSubjWork * (1.42 / Math.sqrt(taps))))));
  const loIdx = Math.floor(lod);
  const hiIdx = Math.min(maxPyrIdx, loIdx + 1);
  const frac = lod - loIdx;
  const loLvl = subjPyr[loIdx]!;
  const hiLvl = subjPyr[hiIdx]!;
  const useInterp = frac > 0.01 && hiIdx !== loIdx;
  const oneMinus = 1 - frac;
  const invBw = 1 / bw;
  const invBh = 1 / bh;
  const invN = 1 / taps;
  const { tapR, tapCos, tapSin } = spiral;
  const sA: [number, number, number, number] = [0, 0, 0, 0];
  const sB: [number, number, number, number] = [0, 0, 0, 0];

  for (let y = yStart; y < yEnd; y += 1) {
    const v = (y + 0.5) * invBh;
    const rowOff = y * bw;
    for (let x = minX; x <= maxX; x += 1) {
      const u = (x + 0.5) * invBw;
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;
      for (let i = 0; i < taps; i += 1) {
        const distPx = tapR[i]! * cocSubjWork;
        const tu = Math.max(0.0005, Math.min(0.9995, u + tapCos[i]! * distPx * invBw));
        const tv = Math.max(0.0005, Math.min(0.9995, v + tapSin[i]! * distPx * invBh));
        sampleBilinear4(loLvl, tu, tv, sA);
        if (useInterp) {
          sampleBilinear4(hiLvl, tu, tv, sB);
          accR += sA[0] * oneMinus + sB[0] * frac;
          accG += sA[1] * oneMinus + sB[1] * frac;
          accB += sA[2] * oneMinus + sB[2] * frac;
          accA += sA[3] * oneMinus + sB[3] * frac;
        } else {
          accR += sA[0];
          accG += sA[1];
          accB += sA[2];
          accA += sA[3];
        }
      }
      const dst = (rowOff + x) * 4;
      subjBokeh[dst] = accR * invN;
      subjBokeh[dst + 1] = accG * invN;
      subjBokeh[dst + 2] = accB * invN;
      subjBokeh[dst + 3] = accA * invN;
    }
  }
}

function compositeRows(
  state: PreparedCpuState,
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Uint8Array | Float32Array | null,
  depth: DepthMapField,
  params: BackgroundBlurParams,
  bokeh: Float32Array,
  subjBokeh: Float32Array | null,
  out: Uint8Array,
  yStart: number,
  yEnd: number,
): void {
  const { width, height, bw, bh, cleanFill, fgFill, focusInvZ, matteScale, maxRadiusFull, subjMix } = state;
  const cleanLevel: PyramidLevel = { w: bw, h: bh, data: cleanFill };
  const fgLevel: PyramidLevel | null = fgFill ? { w: bw, h: bh, data: fgFill } : null;
  const subjLevel: PyramidLevel | null = subjBokeh ? { w: bw, h: bh, data: subjBokeh } : null;
  const mapped: [number, number, number] = [0, 0, 0];
  const cleanTmp: [number, number, number, number] = [0, 0, 0, 0];
  const fgTmp: [number, number, number, number] = [0, 0, 0, 0];
  const subjTmp: [number, number, number, number] = [0, 0, 0, 0];
  const invW = 1 / width;
  const invH = 1 / height;

  for (let y = yStart; y < yEnd; y += 1) {
    const v = (y + 0.5) * invH;
    const fy = Math.max(0, Math.min(bh - 1, v * bh - 0.5));
    const by0 = Math.floor(fy);
    const by1 = by0 + 1 < bh ? by0 + 1 : bh - 1;
    const ty = fy - by0;
    const oneMinusTy = 1 - ty;
    const bRow0 = by0 * bw;
    const bRow1 = by1 * bw;
    const rowOff = y * width;

    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) * invW;
      const p = (rowOff + x) * 4;
      const origR = SRGB_TO_LIN[rgba[p]!]!;
      const origG = SRGB_TO_LIN[rgba[p + 1]!]!;
      const origB = SRGB_TO_LIN[rgba[p + 2]!]!;
      const mVal = matte ? matte[rowOff + x]! * matteScale : 0;

      const invZ = params.hasGround ? sampleDepthBilinear(depth, u, v) : 0;
      const cocBg = Math.abs(invZ - focusInvZ) * maxRadiusFull;
      const blurMix = smoothstep(0.45, 2.25, cocBg);

      const fx = Math.max(0, Math.min(bw - 1, u * bw - 0.5));
      const bx0 = Math.floor(fx);
      const bx1 = bx0 + 1 < bw ? bx0 + 1 : bw - 1;
      const tx = fx - bx0;
      const oneMinusTx = 1 - tx;
      const w00 = oneMinusTx * oneMinusTy;
      const w10 = tx * oneMinusTy;
      const w01 = oneMinusTx * ty;
      const w11 = tx * ty;
      const b00 = (bRow0 + bx0) * 3;
      const b10 = (bRow0 + bx1) * 3;
      const b01 = (bRow1 + bx0) * 3;
      const b11 = (bRow1 + bx1) * 3;
      const rawR = bokeh[b00]! * w00 + bokeh[b10]! * w10 + bokeh[b01]! * w01 + bokeh[b11]! * w11;
      const rawG = bokeh[b00 + 1]! * w00 + bokeh[b10 + 1]! * w10 + bokeh[b01 + 1]! * w01 + bokeh[b11 + 1]! * w11;
      const rawB = bokeh[b00 + 2]! * w00 + bokeh[b10 + 2]! * w10 + bokeh[b01 + 2]! * w01 + bokeh[b11 + 2]! * w11;
      rolloffRgb(rawR, rawG, rawB, mapped);

      const bgR = origR + (mapped[0] - origR) * blurMix;
      const bgG = origG + (mapped[1] - origG) * blurMix;
      const bgB = origB + (mapped[2] - origB) * blurMix;

      if (!matte) {
        out[p] = linToSrgbByte(bgR);
        out[p + 1] = linToSrgbByte(bgG);
        out[p + 2] = linToSrgbByte(bgB);
        out[p + 3] = rgba[p + 3]!;
        continue;
      }

      let sharpR = bgR;
      let sharpG = bgG;
      let sharpB = bgB;
      if (subjMix < 0.999 && mVal > 0.004) {
        if (mVal >= 0.992 || blurMix <= 0.001) {
          sharpR = origR;
          sharpG = origG;
          sharpB = origB;
        } else {
          sampleBilinear4(cleanLevel, u, v, cleanTmp);
          const ca = cleanTmp[3] > 0.05 ? 1 / cleanTmp[3] : 0;
          const cleanR = ca > 0 ? Math.min(1, Math.max(0, cleanTmp[0] * ca)) : bgR;
          const cleanG = ca > 0 ? Math.min(1, Math.max(0, cleanTmp[1] * ca)) : bgG;
          const cleanB = ca > 0 ? Math.min(1, Math.max(0, cleanTmp[2] * ca)) : bgB;

          let coreR = origR;
          let coreG = origG;
          let coreB = origB;
          if (fgLevel) {
            sampleBilinear4(fgLevel, u, v, fgTmp);
            if (fgTmp[3] > 0.05) {
              const fa = 1 / fgTmp[3];
              coreR = Math.min(1, Math.max(0, fgTmp[0] * fa));
              coreG = Math.min(1, Math.max(0, fgTmp[1] * fa));
              coreB = Math.min(1, Math.max(0, fgTmp[2] * fa));
            }
          }

          const bgDelta = Math.hypot(bgR - cleanR, bgG - cleanG, bgB - cleanB);
          const changeWeight = smoothstep(0.015, 0.14, bgDelta);
          const denom = Math.max(mVal, 0.14);
          const oneMinusM = 1 - mVal;
          const rRaw = (origR - oneMinusM * cleanR) / denom;
          const gRaw = (origG - oneMinusM * cleanG) / denom;
          const bRaw = (origB - oneMinusM * cleanB) / denom;
          const rClamp = rRaw < 0 ? 0 : rRaw > 1 ? 1 : rRaw;
          const gClamp = gRaw < 0 ? 0 : gRaw > 1 ? 1 : gRaw;
          const bClamp = bRaw < 0 ? 0 : bRaw > 1 ? 1 : bRaw;
          const maxOver = Math.max(
            0,
            -rRaw, rRaw - 1,
            -gRaw, gRaw - 1,
            -bRaw, bRaw - 1,
          );
          const alphaTrust = smoothstep(0.08, 0.38, mVal);
          const gamutTrust = 1 / (1 + maxOver * 6);
          const origLum = 0.2126 * origR + 0.7152 * origG + 0.0722 * origB;
          const coreLum = 0.2126 * coreR + 0.7152 * coreG + 0.0722 * coreB;
          const clampLum = 0.2126 * rClamp + 0.7152 * gClamp + 0.0722 * bClamp;
          const darkDrop = Math.max(0, Math.min(origLum, coreLum) - clampLum);
          const darkTrust = 1 / (1 + darkDrop * 8);
          const trust = alphaTrust * gamutTrust * darkTrust;

          const decR = coreR + (rClamp - coreR) * trust;
          const decG = coreG + (gClamp - coreG) * trust;
          const decB = coreB + (bClamp - coreB) * trust;
          const recR = bgR + (decR - bgR) * mVal;
          const recG = bgG + (decG - bgG) * mVal;
          const recB = bgB + (decB - bgB) * mVal;
          const mixW = blurMix * changeWeight * (1 - smoothstep(0.88, 0.992, mVal));
          sharpR = origR + (recR - origR) * mixW;
          sharpG = origG + (recG - origG) * mixW;
          sharpB = origB + (recB - origB) * mixW;
        }
      }

      if (subjLevel && subjMix > 0.001) {
        sampleBilinear4(subjLevel, u, v, subjTmp);
        const sa = subjTmp[3] < 0 ? 0 : subjTmp[3] > 1 ? 1 : subjTmp[3];
        const invSa = 1 - sa;
        const defR = Math.min(1, Math.max(0, subjTmp[0] + bgR * invSa));
        const defG = Math.min(1, Math.max(0, subjTmp[1] + bgG * invSa));
        const defB = Math.min(1, Math.max(0, subjTmp[2] + bgB * invSa));
        out[p] = linToSrgbByte(sharpR + (defR - sharpR) * subjMix);
        out[p + 1] = linToSrgbByte(sharpG + (defG - sharpG) * subjMix);
        out[p + 2] = linToSrgbByte(sharpB + (defB - sharpB) * subjMix);
        out[p + 3] = rgba[p + 3]!;
        continue;
      }

      out[p] = linToSrgbByte(sharpR);
      out[p + 1] = linToSrgbByte(sharpG);
      out[p + 2] = linToSrgbByte(sharpB);
      out[p + 3] = rgba[p + 3]!;
    }
  }
}

const yieldMacrotask = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Synchronous CPU renderer used by deterministic Node/Vitest unit tests.
 */
export function renderBackgroundBlurCpu(
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Uint8Array | Float32Array | null,
  width: number,
  height: number,
  depth: DepthMapField,
  params: BackgroundBlurParams,
  options: CpuBlurOptions = {},
): Uint8Array | null {
  const out = new Uint8Array(width * height * 4);
  const maxRadiusFull = apertureToMaxRadiusPx(params.aperture, width, height);
  if (maxRadiusFull < 0.35) {
    out.set(rgba);
    return out;
  }
  if (options.isCancelled?.()) return null;

  const state = prepareCpuState(rgba, matte, width, height, depth, params);
  if (options.isCancelled?.()) return null;

  const taps = options.taps ?? (width * height > 12_000_000 ? 40 : 64);
  const spiral = buildSpiral(taps);
  const bokeh = new Float32Array(state.bw * state.bh * 3);
  gatherBokehRows(state, params, bokeh, taps, spiral, 0, state.bh);
  if (options.isCancelled?.()) return null;

  let subjBokeh: Float32Array | null = null;
  if (state.subjPyr && state.subjBox && state.subjMix > 0.001) {
    const subjTaps = Math.min(taps, 36);
    const subjSpiral = subjTaps === taps ? spiral : buildSpiral(subjTaps);
    subjBokeh = new Float32Array(state.bw * state.bh * 4);
    gatherSubjectBokehRows(state, subjBokeh, subjTaps, subjSpiral, state.subjBox[1], state.subjBox[3] + 1);
  }
  if (options.isCancelled?.()) return null;

  compositeRows(state, rgba, matte, depth, params, bokeh, subjBokeh, out, 0, height);
  void MAX_INV_Z;
  return options.isCancelled?.() ? null : out;
}

/**
 * Async strip-yielding CPU fallback for the Web Worker so Cancel messages interrupt immediately
 * without waiting for a full-size render to complete.
 */
export async function renderBackgroundBlurCpuAsync(
  rgba: Uint8Array | Uint8ClampedArray,
  matte: Uint8Array | Float32Array | null,
  width: number,
  height: number,
  depth: DepthMapField,
  params: BackgroundBlurParams,
  options: CpuBlurOptions = {},
): Promise<Uint8Array | null> {
  const out = new Uint8Array(width * height * 4);
  const maxRadiusFull = apertureToMaxRadiusPx(params.aperture, width, height);
  if (maxRadiusFull < 0.35) {
    out.set(rgba);
    return out;
  }
  if (options.isCancelled?.()) return null;

  const state = prepareCpuState(rgba, matte, width, height, depth, params);
  options.onProgress?.(0.12);
  await yieldMacrotask();
  if (options.isCancelled?.()) return null;

  const taps = options.taps ?? (width * height > 12_000_000 ? 40 : 64);
  const spiral = buildSpiral(taps);
  const bokeh = new Float32Array(state.bw * state.bh * 3);
  const hasSubjDefocus = Boolean(state.subjPyr && state.subjBox && state.subjMix > 0.001);
  const bokehShare = hasSubjDefocus ? 0.52 : 0.64;
  const gatherStrip = Math.max(16, Math.min(64, Math.ceil(state.bh / 24)));

  let sliceStart = performance.now();
  for (let y = 0; y < state.bh; y += gatherStrip) {
    const yEnd = Math.min(state.bh, y + gatherStrip);
    gatherBokehRows(state, params, bokeh, taps, spiral, y, yEnd);
    options.onProgress?.(0.12 + (yEnd / state.bh) * bokehShare);
    if (yEnd < state.bh && performance.now() - sliceStart >= 14) {
      await yieldMacrotask();
      if (options.isCancelled?.()) return null;
      sliceStart = performance.now();
    }
  }
  if (options.isCancelled?.()) return null;

  let subjBokeh: Float32Array | null = null;
  if (hasSubjDefocus && state.subjBox) {
    const subjTaps = Math.min(taps, 36);
    const subjSpiral = subjTaps === taps ? spiral : buildSpiral(subjTaps);
    subjBokeh = new Float32Array(state.bw * state.bh * 4);
    const yMin = state.subjBox[1];
    const yMax = state.subjBox[3] + 1;
    const span = Math.max(1, yMax - yMin);
    sliceStart = performance.now();
    for (let y = yMin; y < yMax; y += gatherStrip) {
      const yEnd = Math.min(yMax, y + gatherStrip);
      gatherSubjectBokehRows(state, subjBokeh, subjTaps, subjSpiral, y, yEnd);
      options.onProgress?.(0.64 + ((yEnd - yMin) / span) * 0.12);
      if (yEnd < yMax && performance.now() - sliceStart >= 14) {
        await yieldMacrotask();
        if (options.isCancelled?.()) return null;
        sliceStart = performance.now();
      }
    }
  }
  if (options.isCancelled?.()) return null;

  const compStrip = Math.max(64, Math.min(256, Math.ceil(height / 24)));
  sliceStart = performance.now();
  for (let y = 0; y < height; y += compStrip) {
    const yEnd = Math.min(height, y + compStrip);
    compositeRows(state, rgba, matte, depth, params, bokeh, subjBokeh, out, y, yEnd);
    options.onProgress?.(0.76 + (yEnd / height) * 0.24);
    if (yEnd < height && performance.now() - sliceStart >= 14) {
      await yieldMacrotask();
      if (options.isCancelled?.()) return null;
      sliceStart = performance.now();
    }
  }

  return options.isCancelled?.() ? null : out;
}
