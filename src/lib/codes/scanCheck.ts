/**
 * On-device QR and 1D barcode pixel reader + scanability self-check.
 * Reads finished pixels back as they stand on the photo, with blur and at a
 * slant, and reports plain-word issues with one-click fixes.
 */
import { hexToRgba, linearLuma709, normalizeHexColor, srgbToLinearChannel } from '@/lib/color/color';
import { colorContrastRatio } from '@/lib/color/colorContrast';
import type { QrEcLevel, VectorCodeSpec } from '@/model/VectorContent';

import {
  CODE128_PATTERNS,
  EAN_G,
  EAN_L,
  EAN_PARITY,
  EAN_R,
  ean13CheckDigit,
  upcaCheckDigit,
} from './barcodes';
import type { BuiltCodeResult, CodeBox } from './codeVector';
import {
  GF_EXP,
  QR_ALNUM_CHARS,
  QR_EC_LEVELS,
  QR_MAX_VERSION,
  QR_MIN_VERSION,
  gfInv,
  gfMul,
  qrAlignmentCenters,
  qrBlockInfo,
  qrFormatBits,
  qrFunctionLayout,
  qrMaskBit,
} from './qrEncode';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

// ── Image utilities: grayscale, integral threshold, blur, perspective slant ──

function toLuma(img: RgbaImage): Float32Array {
  const { width, height, data } = img;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    const a = data[p + 3]! / 255;
    // Composite against neutral white if translucent pixels exist in isolation.
    const r = data[p]! * a + 255 * (1 - a);
    const g = data[p + 1]! * a + 255 * (1 - a);
    const b = data[p + 2]! * a + 255 * (1 - a);
    out[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return out;
}

/** Alpha-composite foreground RGBA onto background RGBA (same dimensions). */
export function compositeOverPhoto(fg: RgbaImage, bg: RgbaImage): RgbaImage {
  const { width, height } = fg;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < out.length; p += 4) {
    const a = fg.data[p + 3]! / 255;
    const inv = 1 - a;
    out[p] = Math.round(fg.data[p]! * a + bg.data[p]! * inv);
    out[p + 1] = Math.round(fg.data[p + 1]! * a + bg.data[p + 1]! * inv);
    out[p + 2] = Math.round(fg.data[p + 2]! * a + bg.data[p + 2]! * inv);
    out[p + 3] = 255;
  }
  return { width, height, data: out };
}

/** Separable 3-tap blur [0.25, 0.5, 0.25] simulating soft focus / print ink spread. */
export function applyMildBlur(img: RgbaImage): RgbaImage {
  const { width, height, data } = img;
  const tmp = new Uint8ClampedArray(data.length);
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      const i = (y * width + x) * 4;
      const il = (y * width + xm) * 4;
      const ir = (y * width + xp) * 4;
      for (let c = 0; c < 3; c += 1) {
        tmp[i + c] = (data[il + c]! + 2 * data[i + c]! + data[ir + c]! + 2) >> 2;
      }
      tmp[i + 3] = 255;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < height ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const it = (ym * width + x) * 4;
      const ib = (yp * width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        out[i + c] = (tmp[it + c]! + 2 * tmp[i + c]! + tmp[ib + c]! + 2) >> 2;
      }
      out[i + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/** Mild 3D perspective slant (rotation + pinhole keystone tilt) via bilinear resampling. */
export function applySlant(img: RgbaImage, skew = 0.14): RgbaImage {
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(width * height * 4);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const cos = Math.cos(skew * 0.55);
  const sin = Math.sin(skew * 0.55);
  for (let y = 0; y < height; y += 1) {
    const ny = (y - cy) / Math.max(1, cy);
    const invDenom = 1 / (1 + skew * 0.24 * ny);
    for (let x = 0; x < width; x += 1) {
      const dx = (x - cx) * invDenom;
      const dy = (y - cy) * invDenom;
      const sx = cx + dx * cos + dy * sin;
      const sy = cy - dx * sin + dy * cos;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));
      const dst = (y * width + x) * 4;
      const p00 = (y0 * width + x0) * 4;
      const p10 = (y0 * width + x1) * 4;
      const p01 = (y1 * width + x0) * 4;
      const p11 = (y1 * width + x1) * 4;
      for (let c = 0; c < 3; c += 1) {
        const top = data[p00 + c]! * (1 - fx) + data[p10 + c]! * fx;
        const bot = data[p01 + c]! * (1 - fx) + data[p11 + c]! * fx;
        out[dst + c] = Math.round(top * (1 - fy) + bot * fy);
      }
      out[dst + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/** Adaptive Sauvola/local-mean binarization (1 = dark, 0 = light) via integral image. */
function binarizeLuma(luma: Float32Array, width: number, height: number): Uint8Array {
  const integ = new Float64Array((width + 1) * (height + 1));
  let minL = 255;
  let maxL = 0;
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      const v = luma[y * width + x]!;
      if (v < minL) minL = v;
      if (v > maxL) maxL = v;
      rowSum += v;
      integ[(y + 1) * (width + 1) + (x + 1)] = integ[y * (width + 1) + (x + 1)]! + rowSum;
    }
  }
  const bits = new Uint8Array(width * height);
  // If image contrast is almost flat, leave everything light so low-contrast codes don't false-pass.
  if (maxL - minL < 22) return bits;
  const globalMid = (minL + maxL) * 0.5;
  const half = Math.max(8, Math.min(36, Math.round(Math.min(width, height) / 8)));
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const sum = integ[y1 * (width + 1) + x1]!
        - integ[y0 * (width + 1) + x1]!
        - integ[y1 * (width + 1) + x0]!
        + integ[y0 * (width + 1) + x0]!;
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const thresh = mean * 0.65 + globalMid * 0.35 - 4;
      bits[y * width + x] = luma[y * width + x]! < thresh ? 1 : 0;
    }
  }
  return bits;
}

// ── Reed-Solomon error correction (Berlekamp-Massey + Chien + Forney) ──

function rsDecodeBlock(received: Uint8Array, eccLen: number): Uint8Array | null {
  const n = received.length;
  const syndromes = new Uint8Array(eccLen);
  let hasError = false;
  for (let j = 0; j < eccLen; j += 1) {
    const alpha = GF_EXP[j]!;
    let s = 0;
    for (let i = 0; i < n; i += 1) s = gfMul(s, alpha) ^ received[i]!;
    syndromes[j] = s;
    if (s !== 0) hasError = true;
  }
  const dataLen = n - eccLen;
  if (!hasError) return received.slice(0, dataLen);

  // Berlekamp-Massey algorithm for error locator polynomial Λ(x).
  let C = new Uint8Array([1]);
  let B = new Uint8Array([1]);
  let L = 0;
  let m = 1;
  let b = 1;
  for (let step = 0; step < eccLen; step += 1) {
    let d = syndromes[step]!;
    for (let i = 1; i <= L; i += 1) {
      d ^= gfMul(C[i]!, syndromes[step - i]!);
    }
    if (d === 0) {
      m += 1;
    } else {
      const T = C.slice();
      const coef = gfMul(d, gfInv(b));
      const needed = Math.max(C.length, B.length + m);
      if (C.length < needed) {
        const grown = new Uint8Array(needed);
        grown.set(C);
        C = grown;
      }
      for (let i = 0; i < B.length; i += 1) {
        C[i + m] ^= gfMul(coef, B[i]!);
      }
      if (2 * L <= step) {
        L = step + 1 - L;
        B = T;
        b = d;
        m = 1;
      } else {
        m += 1;
      }
    }
  }
  if (L > (eccLen >> 1)) return null;

  // Chien search for roots X_k^{-1} of Λ(x).
  const errPos: number[] = [];
  const errXInv: number[] = [];
  for (let p = 0; p < n; p += 1) {
    const xInv = GF_EXP[(255 - p) % 255]!;
    let evalVal = C[0]!;
    let pow = xInv;
    for (let i = 1; i <= L; i += 1) {
      evalVal ^= gfMul(C[i]!, pow);
      pow = gfMul(pow, xInv);
    }
    if (evalVal === 0) {
      errPos.push(n - 1 - p);
      errXInv.push(xInv);
    }
  }
  if (errPos.length !== L) return null;

  // Error evaluator Ω(x) = (S(x) * Λ(x)) mod x^eccLen.
  const omega = new Uint8Array(eccLen);
  for (let i = 0; i < eccLen; i += 1) {
    let acc = 0;
    for (let j = 0; j <= Math.min(i, L); j += 1) {
      acc ^= gfMul(syndromes[i - j]!, C[j]!);
    }
    omega[i] = acc;
  }

  // Forney algorithm (FCR = 0): e_k = X_k * Ω(X_k^{-1}) / Λ'(X_k^{-1}).
  const corrected = received.slice();
  for (let k = 0; k < L; k += 1) {
    const xInv = errXInv[k]!;
    const x = gfInv(xInv);
    let num = 0;
    let pow = 1;
    for (let i = 0; i < eccLen; i += 1) {
      num ^= gfMul(omega[i]!, pow);
      pow = gfMul(pow, xInv);
    }
    let den = 0;
    let dPow = 1;
    const xInv2 = gfMul(xInv, xInv);
    for (let i = 1; i <= L; i += 2) {
      den ^= gfMul(C[i]!, dPow);
      dPow = gfMul(dPow, xInv2);
    }
    if (den === 0) return null;
    corrected[errPos[k]!] ^= gfMul(x, gfMul(num, gfInv(den)));
  }

  // Re-verify syndromes are all zero.
  for (let j = 0; j < eccLen; j += 1) {
    const alpha = GF_EXP[j]!;
    let s = 0;
    for (let i = 0; i < n; i += 1) s = gfMul(s, alpha) ^ corrected[i]!;
    if (s !== 0) return null;
  }
  return corrected.slice(0, dataLen);
}

// ── QR pixel decoder ──

interface FinderCandidate {
  x: number;
  y: number;
  mod: number;
  count: number;
}

function matchesFinderRatio(counts: readonly number[]): number {
  const total = counts[0]! + counts[1]! + counts[2]! + counts[3]! + counts[4]!;
  if (total < 7) return 0;
  const mod = total / 7;
  const tol = mod * 0.62;
  if (Math.abs(counts[0]! - mod) > tol) return 0;
  if (Math.abs(counts[1]! - mod) > tol) return 0;
  if (Math.abs(counts[2]! - 3 * mod) > tol * 2.2) return 0;
  if (Math.abs(counts[3]! - mod) > tol) return 0;
  if (Math.abs(counts[4]! - mod) > tol) return 0;
  return mod;
}

function crossCheckAxis(
  bits: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  estMod: number,
): { center: number; mod: number } | null {
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  if (ix < 0 || ix >= w || iy < 0 || iy >= h || bits[iy * w + ix] !== 1) return null;

  const stepCount = (sx: number, sy: number, val: number, limit: number): number => {
    let n = 0;
    let x = sx;
    let y = sy;
    while (x >= 0 && x < w && y >= 0 && y < h && bits[y * w + x] === val && n < limit) {
      n += 1;
      x += dx;
      y += dy;
    }
    return n;
  };
  const stepBack = (sx: number, sy: number, val: number, limit: number): number => {
    let n = 0;
    let x = sx;
    let y = sy;
    while (x >= 0 && x < w && y >= 0 && y < h && bits[y * w + x] === val && n < limit) {
      n += 1;
      x -= dx;
      y -= dy;
    }
    return n;
  };

  const limit = Math.ceil(estMod * 6);
  const c2Neg = stepBack(ix, iy, 1, limit);
  const c2Pos = stepCount(ix + dx, iy + dy, 1, limit);
  const c2 = c2Neg + c2Pos;
  const c1 = stepBack(ix - dx * c2Neg, iy - dy * c2Neg, 0, limit);
  const c0 = stepBack(ix - dx * (c2Neg + c1), iy - dy * (c2Neg + c1), 1, limit);
  const c3 = stepCount(ix + dx * (c2Pos + 1), iy + dy * (c2Pos + 1), 0, limit);
  const c4 = stepCount(ix + dx * (c2Pos + 1 + c3), iy + dy * (c2Pos + 1 + c3), 1, limit);

  const mod = matchesFinderRatio([c0, c1, c2, c3, c4]);
  if (!mod) return null;
  const startCoord = (dx !== 0 ? ix : iy) - c2Neg + 0.5;
  return { center: startCoord + c2 * 0.5, mod };
}

function findQrFinders(bits: Uint8Array, w: number, h: number): FinderCandidate[] {
  const candidates: FinderCandidate[] = [];
  const rowStep = Math.max(1, Math.floor(h / 240));
  for (let y = 0; y < h; y += rowStep) {
    const counts = [0, 0, 0, 0, 0];
    let state = 0;
    for (let x = 0; x < w; x += 1) {
      const dark = bits[y * w + x] === 1;
      if (dark) {
        if ((state & 1) === 1) state += 1;
        counts[state]! += 1;
      } else {
        if ((state & 1) === 0) {
          if (state === 4) {
            const modH = matchesFinderRatio(counts);
            if (modH > 0) {
              const cx = x - counts[4]! - counts[3]! - counts[2]! * 0.5;
              const v = crossCheckAxis(bits, w, h, cx, y, 0, 1, modH);
              const h2 = v ? crossCheckAxis(bits, w, h, cx, v.center, 1, 0, v.mod) : null;
              if (v && h2) {
                const mod = (modH + v.mod + h2.mod) / 3;
                const found = candidates.find(
                  (c) => Math.hypot(c.x - h2.center, c.y - v.center) < Math.max(mod * 2, 4),
                );
                if (found) {
                  const n = found.count + 1;
                  found.x = (found.x * found.count + h2.center) / n;
                  found.y = (found.y * found.count + v.center) / n;
                  found.mod = (found.mod * found.count + mod) / n;
                  found.count = n;
                } else {
                  candidates.push({ x: h2.center, y: v.center, mod, count: 1 });
                }
              }
            }
            counts[0] = counts[2]!;
            counts[1] = counts[3]!;
            counts[2] = counts[4]!;
            counts[3] = 1;
            counts[4] = 0;
            state = 3;
          } else {
            state += 1;
            counts[state]! += 1;
          }
        } else {
          counts[state]! += 1;
        }
      }
    }
  }
  candidates.sort((a, b) => b.count - a.count);
  return candidates;
}

/** Compute projective homography mapping 4 source points -> 4 destination points via 8x8 Gaussian elimination. */
function solveHomography(
  src: readonly (readonly [number, number])[],
  dst: readonly (readonly [number, number])[],
): Float64Array | null {
  const A: number[][] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = src[i]!;
    const [u, v] = dst[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < 8; r += 1) {
      if (Math.abs(A[r]![col]!) > Math.abs(A[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(A[pivot]![col]!) < 1e-10) return null;
    [A[col], A[pivot]] = [A[pivot]!, A[col]!];
    const div = A[col]![col]!;
    for (let c = col; c <= 8; c += 1) A[col]![c]! /= div;
    for (let r = 0; r < 8; r += 1) {
      if (r === col) continue;
      const factor = A[r]![col]!;
      for (let c = col; c <= 8; c += 1) A[r]![c]! -= factor * A[col]![c]!;
    }
  }
  const H = new Float64Array(9);
  for (let i = 0; i < 8; i += 1) H[i] = A[i]![8]!;
  H[8] = 1;
  return H;
}

function projectPoint(H: Float64Array, x: number, y: number): [number, number] {
  const d = H[6]! * x + H[7]! * y + H[8]!;
  return [(H[0]! * x + H[1]! * y + H[2]!) / d, (H[3]! * x + H[4]! * y + H[5]!) / d];
}

function findAlignmentNear(
  bits: Uint8Array,
  w: number,
  h: number,
  estX: number,
  estY: number,
  mod: number,
  radiusMods = 4,
): [number, number] | null {
  const rad = Math.ceil(mod * radiusMods);
  const x0 = Math.max(2, Math.floor(estX - rad));
  const x1 = Math.min(w - 3, Math.ceil(estX + rad));
  const y0 = Math.max(2, Math.floor(estY - rad));
  const y1 = Math.min(h - 3, Math.ceil(estY + rad));
  let bestScore = -1;
  let sumX = 0;
  let sumY = 0;
  let bestCount = 0;
  const m = Math.max(1, mod);
  const sample = (px: number, py: number) => {
    const ix = Math.round(px);
    const iy = Math.round(py);
    return ix >= 0 && ix < w && iy >= 0 && iy < h ? bits[iy * w + ix]! : 0;
  };
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (bits[y * w + x] !== 1) continue;
      // 5x5 alignment pattern: center dark, radius-1 ring light, radius-2 ring dark.
      let score = 0;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const expected = Math.max(Math.abs(dr), Math.abs(dc)) !== 1 ? 1 : 0;
          if (sample(x + dc * m, y + dr * m) === expected) score += 1;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        sumX = x;
        sumY = y;
        bestCount = 1;
      } else if (score === bestScore) {
        sumX += x;
        sumY += y;
        bestCount += 1;
      }
    }
  }
  return bestScore >= 20 && bestCount > 0 ? [sumX / bestCount, sumY / bestCount] : null;
}

function popcount15(n: number): number {
  let x = n;
  let c = 0;
  while (x !== 0) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

function decodeFormatBits(raw1: number, raw2: number): { ecLevel: QrEcLevel; mask: number } | null {
  let bestDist = 4;
  let best: { ecLevel: QrEcLevel; mask: number } | null = null;
  for (const ecLevel of QR_EC_LEVELS) {
    for (let mask = 0; mask < 8; mask += 1) {
      const target = qrFormatBits(ecLevel, mask);
      const d = Math.min(popcount15(raw1 ^ target), popcount15(raw2 ^ target));
      if (d < bestDist) {
        bestDist = d;
        best = { ecLevel, mask };
      }
    }
  }
  return best;
}

function decodeQrPayloadBits(dataBytes: Uint8Array, version: number): string | null {
  let bitPos = 0;
  const totalBits = dataBytes.length * 8;
  const readBits = (n: number): number => {
    if (bitPos + n > totalBits) return -1;
    let v = 0;
    for (let i = 0; i < n; i += 1) {
      v = (v << 1) | ((dataBytes[bitPos >> 3]! >>> (7 - (bitPos & 7))) & 1);
      bitPos += 1;
    }
    return v;
  };

  const parts: string[] = [];
  const rawBytes: number[] = [];
  const flushBytes = () => {
    if (rawBytes.length > 0) {
      parts.push(new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(rawBytes)));
      rawBytes.length = 0;
    }
  };
  const high = version >= 10;

  while (bitPos + 4 <= totalBits) {
    const mode = readBits(4);
    if (mode === 0) break;
    if (mode === 1) {
      flushBytes();
      let count = readBits(high ? 12 : 10);
      if (count < 0) return null;
      while (count >= 3) {
        const v = readBits(10);
        if (v < 0 || v > 999) return null;
        parts.push(String(v).padStart(3, '0'));
        count -= 3;
      }
      if (count === 2) {
        const v = readBits(7);
        if (v < 0 || v > 99) return null;
        parts.push(String(v).padStart(2, '0'));
      } else if (count === 1) {
        const v = readBits(4);
        if (v < 0 || v > 9) return null;
        parts.push(String(v));
      }
    } else if (mode === 2) {
      flushBytes();
      let count = readBits(high ? 11 : 9);
      if (count < 0) return null;
      while (count >= 2) {
        const v = readBits(11);
        if (v < 0 || v >= 45 * 45) return null;
        parts.push(QR_ALNUM_CHARS[Math.floor(v / 45)]! + QR_ALNUM_CHARS[v % 45]!);
        count -= 2;
      }
      if (count === 1) {
        const v = readBits(6);
        if (v < 0 || v >= 45) return null;
        parts.push(QR_ALNUM_CHARS[v]!);
      }
    } else if (mode === 4) {
      const count = readBits(high ? 16 : 8);
      if (count < 0) return null;
      for (let i = 0; i < count; i += 1) {
        const b = readBits(8);
        if (b < 0) return null;
        rawBytes.push(b);
      }
    } else if (mode === 7) {
      // ECI assignment header: skip 1..3 bytes.
      const first = readBits(8);
      if (first < 0) return null;
      if ((first & 0x80) !== 0) {
        if ((first & 0x40) === 0) readBits(8);
        else readBits(16);
      }
    } else {
      return null;
    }
  }
  flushBytes();
  return parts.join('');
}

function decodeQrMatrix(modules: Uint8Array, version: number): string | null {
  const size = 17 + 4 * version;
  // Read both 15-bit format info copies.
  const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
  const tlRows = [7, 5, 4, 3, 2, 1, 0];
  let fmt1 = 0;
  for (const c of tlCols) fmt1 = (fmt1 << 1) | modules[8 * size + c]!;
  for (const r of tlRows) fmt1 = (fmt1 << 1) | modules[r * size + 8]!;
  let fmt2 = 0;
  for (let i = 0; i < 7; i += 1) fmt2 = (fmt2 << 1) | modules[(size - 1 - i) * size + 8]!;
  for (let i = 0; i < 8; i += 1) fmt2 = (fmt2 << 1) | modules[8 * size + (size - 8 + i)]!;

  const fmt = decodeFormatBits(fmt1, fmt2);
  if (!fmt) return null;

  const info = qrBlockInfo(version, fmt.ecLevel);
  const { isFunction } = qrFunctionLayout(version);
  const raw = new Uint8Array(info.totalCodewords);
  let bitIdx = 0;
  const maxBits = info.totalCodewords * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = rightCol - dx;
        const idx = r * size + c;
        if (isFunction[idx]) continue;
        if (bitIdx < maxBits) {
          const bit = modules[idx]! ^ (qrMaskBit(fmt.mask, r, c) ? 1 : 0);
          raw[bitIdx >> 3] = (raw[bitIdx >> 3]! << 1) | bit;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  // De-interleave blocks and apply Reed-Solomon error correction.
  const blocks: Uint8Array[] = [];
  for (let b = 0; b < info.numBlocks; b += 1) {
    const dataLen = info.shortDataLen + (b >= info.shortBlocks ? 1 : 0);
    blocks.push(new Uint8Array(dataLen + info.eccPerBlock));
  }
  let pos = 0;
  const maxDataLen = info.shortDataLen + (info.shortBlocks < info.numBlocks ? 1 : 0);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of blocks) {
      const dataLen = blk.length - info.eccPerBlock;
      if (i < dataLen) blk[i] = raw[pos++]!;
    }
  }
  for (let i = 0; i < info.eccPerBlock; i += 1) {
    for (const blk of blocks) {
      blk[blk.length - info.eccPerBlock + i] = raw[pos++]!;
    }
  }

  const outData = new Uint8Array(info.dataCodewords);
  let outPos = 0;
  for (const blk of blocks) {
    const decoded = rsDecodeBlock(blk, info.eccPerBlock);
    if (!decoded) return null;
    outData.set(decoded, outPos);
    outPos += decoded.length;
  }
  return decodeQrPayloadBits(outData, version);
}

/** Read a QR code directly from RGBA pixels (handles square/round dots, all 3 eye styles, blur, and slant). */
export function decodeQrFromPixels(img: RgbaImage): string | null {
  const { width, height } = img;
  if (width < 21 || height < 21) return null;
  const bits = binarizeLuma(toLuma(img), width, height);
  const found = findQrFinders(bits, width, height);
  if (found.length < 3) return null;

  // Try top finder combinations (handles noisy photos where a background patch mimics a finder).
  const top = found.slice(0, Math.min(6, found.length));
  for (let a = 0; a < top.length; a += 1) {
    for (let b = a + 1; b < top.length; b += 1) {
      for (let c = b + 1; c < top.length; c += 1) {
        const pts = [top[a]!, top[b]!, top[c]!];
        // The hypotenuse is the longest edge; its opposite point is Top-Left.
        const d01 = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        const d12 = Math.hypot(pts[1]!.x - pts[2]!.x, pts[1]!.y - pts[2]!.y);
        const d02 = Math.hypot(pts[0]!.x - pts[2]!.x, pts[0]!.y - pts[2]!.y);
        let tl: FinderCandidate;
        let p1: FinderCandidate;
        let p2: FinderCandidate;
        if (d12 >= d01 && d12 >= d02) {
          tl = pts[0]!; p1 = pts[1]!; p2 = pts[2]!;
        } else if (d02 >= d01 && d02 >= d12) {
          tl = pts[1]!; p1 = pts[0]!; p2 = pts[2]!;
        } else {
          tl = pts[2]!; p1 = pts[0]!; p2 = pts[1]!;
        }
        // Cross product (p1 - tl) x (p2 - tl) > 0 => p1 is TR, p2 is BL in screen y-down coords.
        const cross = (p1.x - tl.x) * (p2.y - tl.y) - (p1.y - tl.y) * (p2.x - tl.x);
        const tr = cross > 0 ? p1 : p2;
        const bl = cross > 0 ? p2 : p1;

        const avgMod = (tl.mod + tr.mod + bl.mod) / 3;
        const spanTop = Math.hypot(tr.x - tl.x, tr.y - tl.y);
        const spanLeft = Math.hypot(bl.x - tl.x, bl.y - tl.y);
        const estDim = Math.round(((spanTop + spanLeft) * 0.5) / avgMod) + 7;
        const baseVer = Math.max(QR_MIN_VERSION, Math.min(QR_MAX_VERSION, Math.round((estDim - 17) / 4)));

        for (const dv of [0, -1, 1, -2, 2]) {
          const version = baseVer + dv;
          if (version < QR_MIN_VERSION || version > QR_MAX_VERSION) continue;
          const size = 17 + 4 * version;
          const align = qrAlignmentCenters(version);
          const brMod = align.length >= 2 ? align[align.length - 1]! : size - 4;
          const frac = (brMod + 0.5 - 3.5) / (size - 7);
          const estBrX = tl.x + (tr.x - tl.x) * frac + (bl.x - tl.x) * frac;
          const estBrY = tl.y + (tr.y - tl.y) * frac + (bl.y - tl.y) * frac;

          const alignedBr = version >= 2
            ? findAlignmentNear(bits, width, height, estBrX, estBrY, avgMod, Math.max(4, size * 0.08))
            : null;
          const attempts: Array<{ src4: [number, number]; dst4: [number, number] }> = [];
          if (alignedBr) attempts.push({ src4: [brMod + 0.5, brMod + 0.5], dst4: alignedBr });
          attempts.push({ src4: [size - 3.5, size - 3.5], dst4: [tr.x + bl.x - tl.x, tr.y + bl.y - tl.y] });

          for (const attempt of attempts) {
            const H = solveHomography(
              [[3.5, 3.5], [size - 3.5, 3.5], [3.5, size - 3.5], attempt.src4],
              [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], attempt.dst4],
            );
            if (!H) continue;

            const modules = new Uint8Array(size * size);
            for (let r = 0; r < size; r += 1) {
              for (let col = 0; col < size; col += 1) {
                const [px, py] = projectPoint(H, col + 0.5, r + 0.5);
                const ix = Math.round(px);
                const iy = Math.round(py);
                if (ix >= 0 && ix < width && iy >= 0 && iy < height) {
                  modules[r * size + col] = bits[iy * width + ix]!;
                }
              }
            }
            const decoded = decodeQrMatrix(modules, version);
            if (decoded !== null) return decoded;
          }
        }
      }
    }
  }
  return null;
}

// ── 1D Barcode pixel decoder (EAN-13, UPC-A, Code 128) ──

function scanlineRuns(luma: Float32Array, w: number, h: number, yStart: number, yEnd: number): { dark: boolean; len: number }[] {
  const samples = new Float32Array(w);
  let minL = 255;
  let maxL = 0;
  for (let x = 0; x < w; x += 1) {
    const t = w > 1 ? x / (w - 1) : 0;
    const y = Math.max(0, Math.min(h - 1, Math.round(yStart + (yEnd - yStart) * t)));
    const v = luma[y * w + x]!;
    samples[x] = v;
    if (v < minL) minL = v;
    if (v > maxL) maxL = v;
  }
  if (maxL - minL < 24) return [];
  const thresh = (minL + maxL) * 0.5;
  const runs: { dark: boolean; len: number }[] = [];
  let curDark = samples[0]! < thresh;
  let runStart = 0;
  for (let x = 1; x < w; x += 1) {
    const prev = samples[x - 1]!;
    const v = samples[x]!;
    const d = v < thresh;
    if (d !== curDark) {
      const denom = v - prev;
      const cross = Math.abs(denom) > 1e-6 ? (x - 1) + (thresh - prev) / denom : x;
      runs.push({ dark: curDark, len: Math.max(0.25, cross - runStart) });
      runStart = cross;
      curDark = d;
    }
  }
  runs.push({ dark: curDark, len: Math.max(0.25, w - runStart) });
  return runs;
}

function matchEanDigit(runs: readonly { len: number }[], start: number, patterns: readonly string[]): { digit: number; err: number } {
  const total = runs[start]!.len + runs[start + 1]!.len + runs[start + 2]!.len + runs[start + 3]!.len;
  const norm = [
    (runs[start]!.len * 7) / total,
    (runs[start + 1]!.len * 7) / total,
    (runs[start + 2]!.len * 7) / total,
    (runs[start + 3]!.len * 7) / total,
  ];
  let bestDigit = -1;
  let bestErr = Infinity;
  for (let d = 0; d < 10; d += 1) {
    const pat = patterns[d]!;
    // Convert 7-bit string into its 4 run widths.
    const w4: number[] = [];
    let c = 1;
    for (let i = 1; i < 7; i += 1) {
      if (pat[i] === pat[i - 1]) c += 1;
      else { w4.push(c); c = 1; }
    }
    w4.push(c);
    let err = 0;
    for (let k = 0; k < 4; k += 1) err += Math.abs(norm[k]! - w4[k]!);
    if (err < bestErr) {
      bestErr = err;
      bestDigit = d;
    }
  }
  return { digit: bestDigit, err: bestErr };
}

function decodeEanScanline(runs: readonly { dark: boolean; len: number }[], kind: 'ean13' | 'upca'): string | null {
  // 59 runs total: 3 start + 24 left + 5 center + 24 right + 3 end.
  for (let s = 0; s + 59 <= runs.length; s += 1) {
    if (!runs[s]!.dark) continue;
    const mod = (runs[s]!.len + runs[s + 1]!.len + runs[s + 2]!.len) / 3;
    if (mod < 0.7) continue;
    if (Math.abs(runs[s]!.len - mod) > mod * 0.65 || Math.abs(runs[s + 1]!.len - mod) > mod * 0.65 || Math.abs(runs[s + 2]!.len - mod) > mod * 0.65) {
      continue;
    }
    let parity = '';
    const digits: number[] = [];
    let ok = true;
    for (let i = 0; i < 6; i += 1) {
      const idx = s + 3 + i * 4;
      const mL = matchEanDigit(runs, idx, EAN_L);
      const mG = matchEanDigit(runs, idx, EAN_G);
      if (Math.min(mL.err, mG.err) > 1.35) { ok = false; break; }
      if (mL.err <= mG.err) { parity += '0'; digits.push(mL.digit); }
      else { parity += '1'; digits.push(mG.digit); }
    }
    if (!ok) continue;
    const first = EAN_PARITY.indexOf(parity);
    if (first < 0) continue;
    for (let i = 0; i < 6; i += 1) {
      const idx = s + 3 + 24 + 5 + i * 4;
      const mR = matchEanDigit(runs, idx, EAN_R);
      if (mR.err > 1.35) { ok = false; break; }
      digits.push(mR.digit);
    }
    if (!ok) continue;
    const full13 = `${first}${digits.join('')}`;
    if (ean13CheckDigit(full13.slice(0, 12)) !== Number(full13[12])) continue;
    if (kind === 'upca') {
      if (first !== 0) continue;
      const upc = full13.slice(1);
      if (upcaCheckDigit(upc.slice(0, 11)) === Number(upc[11])) return upc;
    } else {
      return full13;
    }
  }
  return null;
}

function matchCode128Symbol(runs: readonly { len: number }[], start: number): { value: number; err: number } {
  let sum = 0;
  for (let k = 0; k < 6; k += 1) sum += runs[start + k]!.len;
  let bestVal = -1;
  let bestErr = Infinity;
  for (let v = 0; v < 106; v += 1) {
    const pat = CODE128_PATTERNS[v]!;
    let err = 0;
    for (let k = 0; k < 6; k += 1) {
      err += Math.abs((runs[start + k]!.len * 11) / sum - Number(pat[k]));
    }
    if (err < bestErr) {
      bestErr = err;
      bestVal = v;
    }
  }
  return { value: bestVal, err: bestErr };
}

function decodeCode128Scanline(runs: readonly { dark: boolean; len: number }[]): string | null {
  for (let s = 0; s + 19 <= runs.length; s += 1) {
    if (!runs[s]!.dark) continue;
    const startMatch = matchCode128Symbol(runs, s);
    if ((startMatch.value !== 104 && startMatch.value !== 105) || startMatch.err > 1.45) continue;

    const values = [startMatch.value];
    let pos = s + 6;
    let stopped = false;
    while (pos + 7 <= runs.length) {
      // Check Stop pattern (7 runs summing to 13: 2331112).
      let stopSum = 0;
      for (let k = 0; k < 7; k += 1) stopSum += runs[pos + k]!.len;
      const stopPat = CODE128_PATTERNS[106]!;
      let stopErr = 0;
      for (let k = 0; k < 7; k += 1) stopErr += Math.abs((runs[pos + k]!.len * 13) / stopSum - Number(stopPat[k]));
      if (stopErr < 1.65 && values.length >= 2) {
        stopped = true;
        break;
      }
      if (pos + 6 > runs.length) break;
      const sym = matchCode128Symbol(runs, pos);
      if (sym.err > 1.65) break;
      values.push(sym.value);
      pos += 6;
    }
    if (!stopped || values.length < 2) continue;

    const check = values.pop()!;
    let sum = values[0]!;
    for (let i = 1; i < values.length; i += 1) sum += i * values[i]!;
    if (sum % 103 !== check) continue;

    let modeC = values[0] === 105;
    let text = '';
    for (let i = 1; i < values.length; i += 1) {
      const v = values[i]!;
      if (modeC) {
        if (v === 100) modeC = false;
        else if (v >= 0 && v <= 99) text += String(v).padStart(2, '0');
      } else {
        if (v === 99) modeC = true;
        else if (v >= 0 && v <= 94) text += String.fromCharCode(v + 32);
      }
    }
    if (text.length > 0) return text;
  }
  return null;
}

/** Read a 1D barcode (EAN-13, UPC-A, or Code 128) from RGBA pixels across horizontal & slanted scanlines. */
export function decodeBarcodeFromPixels(img: RgbaImage, kind: 'ean13' | 'upca' | 'code128'): string | null {
  const { width, height } = img;
  if (width < 40 || height < 12) return null;
  const luma = toLuma(img);
  const scanLines: readonly [number, number][] = [
    [height * 0.36, height * 0.36],
    [height * 0.44, height * 0.44],
    [height * 0.52, height * 0.52],
    [height * 0.34, height * 0.48],
    [height * 0.48, height * 0.34],
  ];
  for (const [y0, y1] of scanLines) {
    const runs = scanlineRuns(luma, width, height, y0, y1);
    const decoded = kind === 'code128' ? decodeCode128Scanline(runs) : decodeEanScanline(runs, kind);
    if (decoded !== null) return decoded;
  }
  return null;
}

// ── Scanability analysis, diagnostics & one-click fixes ──

const SCAN_RENDER_MIN_PX_PER_MOD = 4;
const SCAN_RENDER_BASE = 360;
const SCAN_RENDER_CAP = 1600;
const SCAN_BARCODE_HEIGHT_CAP = 280;

/**
 * Choose scan-check rasterization dimensions from the code's module count so
 * dense QR codes and long Code 128 labels on 24 MP photos keep enough pixels
 * per module to verify truthfully without stalling the window.
 */
export function scanCheckRenderSize(
  built: Pick<BuiltCodeResult, 'totalModulesX' | 'totalModulesY' | 'barcode'>,
  displayW: number,
  displayH: number,
): { readonly width: number; readonly height: number } {
  const safeW = Math.max(1, displayW);
  const safeH = Math.max(1, displayH);
  const maxMods = built.barcode ? built.totalModulesX : Math.max(built.totalModulesX, built.totalModulesY);
  const desiredMajor = Math.min(SCAN_RENDER_CAP, Math.max(SCAN_RENDER_BASE, Math.ceil(maxMods * SCAN_RENDER_MIN_PX_PER_MOD)));
  const scale = Math.min(1, desiredMajor / Math.max(safeW, safeH));
  const width = Math.max(48, Math.round(safeW * scale));
  let height = Math.max(48, Math.round(safeH * scale));
  if (built.barcode && width > 600 && height > SCAN_BARCODE_HEIGHT_CAP) {
    height = SCAN_BARCODE_HEIGHT_CAP;
  }
  return { width, height };
}

function byteLuminance(r: number, g: number, b: number): number {
  return linearLuma709(srgbToLinearChannel(r / 255), srgbToLinearChannel(g / 255), srgbToLinearChannel(b / 255));
}

function hexLuminance(hex: string): number {
  const normalized = normalizeHexColor(hex);
  const c = hexToRgba(normalized ?? '#000000');
  return linearLuma709(srgbToLinearChannel(c.r), srgbToLinearChannel(c.g), srgbToLinearChannel(c.b));
}

function contrastFromLuminance(lumA: number, lumB: number): number {
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

export type ScanIssueKind = 'inverted' | 'low-contrast' | 'quiet-zone' | 'too-small' | 'unreadable';

export interface ScanFixPatch {
  readonly spec?: Partial<VectorCodeSpec>;
  readonly box?: Partial<CodeBox>;
}

export interface ScanIssue {
  readonly kind: ScanIssueKind;
  readonly message: string;
  readonly fixLabel: string;
  readonly patch: ScanFixPatch;
}

export interface ScanCheckResult {
  readonly ok: boolean;
  readonly decodedDirect: string | null;
  readonly decodedStressed: string | null;
  readonly issues: readonly ScanIssue[];
  readonly printWidthMm: number;
  readonly printHeightMm: number;
  readonly moduleMm: number;
  readonly contrast: number;
}

export interface ScanCheckInput {
  readonly spec: VectorCodeSpec;
  readonly built: BuiltCodeResult;
  readonly box: CodeBox;
  readonly documentSize: { readonly width: number; readonly height: number };
  readonly dpi: number;
  /** Rendered code pixels (straight-alpha RGBA) covering `box`. */
  readonly codePixels: RgbaImage;
  /** Optional photo background pixels covering the same `box` region (before the code is placed). */
  readonly photoUnder?: RgbaImage | null;
  /** Optional override when the layer is rotated or flipped and edge clipping was checked from its 4 transformed corners. */
  readonly clippedAtEdge?: boolean;
}

function sampleQuietZonePhoto(photo: RgbaImage, fgLum: number, borderPx: number): { meanLum: number; maxDev: number; darkShare: number } {
  const { width, height, data } = photo;
  const b = Math.max(2, Math.min(Math.floor(Math.min(width, height) * 0.2), Math.round(borderPx)));
  let sum = 0;
  let sumSq = 0;
  let dark = 0;
  let count = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (x >= b && x < width - b && y >= b && y < height - b) continue;
      const p = (y * width + x) * 4;
      const lum = byteLuminance(data[p]!, data[p + 1]!, data[p + 2]!);
      sum += lum;
      sumSq += lum * lum;
      if (Math.abs(lum - fgLum) < 0.28) dark += 1;
      count += 1;
    }
  }
  if (count === 0) return { meanLum: 1, maxDev: 0, darkShare: 0 };
  const meanLum = sum / count;
  const std = Math.sqrt(Math.max(0, sumSq / count - meanLum * meanLum));
  return { meanLum, maxDev: std, darkShare: dark / count };
}

/**
 * Verify a rendered QR code or barcode over the finished pixels as they stand
 * on the photo, including blur + slant stress, and explain any scan problem in
 * plain words with a concrete fix.
 */
export function verifyRenderedCode(input: ScanCheckInput): ScanCheckResult {
  const { spec, built, box, documentSize, dpi, codePixels, photoUnder } = input;
  const safeDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 300;
  const printWidthMm = (box.w / safeDpi) * 25.4;
  const printHeightMm = (box.h / safeDpi) * 25.4;
  const moduleMm = (built.modulePx / safeDpi) * 25.4;

  const fgLum = hexLuminance(spec.foreground);
  const bgColorLum = hexLuminance(spec.background);

  // Measure actual background luminance when border is transparent over a photo;
  // scale quiet-zone border width into photoUnder's own pixel grid.
  const photoScale = photoUnder ? photoUnder.width / Math.max(1, box.w) : 1;
  const quietStats = !spec.backgroundEnabled && photoUnder
    ? sampleQuietZonePhoto(photoUnder, fgLum, Math.max(2, built.modulePx * 3 * photoScale))
    : null;
  const effectiveBgLum = quietStats ? quietStats.meanLum : bgColorLum;
  const ratio = quietStats
    ? contrastFromLuminance(fgLum, effectiveBgLum)
    : colorContrastRatio(spec.foreground, spec.background);

  const issues: ScanIssue[] = [];

  // 1. Light on dark (inverted).
  const isInverted = fgLum > effectiveBgLum + 0.04;
  if (isInverted) {
    issues.push({
      kind: 'inverted',
      message: spec.kind === 'qr'
        ? 'Light dots on a dark background often fail to scan.'
        : 'Light bars on a dark background often fail to scan.',
      fixLabel: 'Swap colors',
      patch: {
        spec: spec.backgroundEnabled
          ? { foreground: spec.background, background: spec.foreground }
          : { foreground: '#000000', background: '#ffffff', backgroundEnabled: true },
      },
    });
  }

  // 2. Too little contrast.
  if (ratio < 4.5) {
    issues.push({
      kind: 'low-contrast',
      message: 'Too little contrast between the code and its background.',
      fixLabel: 'Use dark on white',
      patch: {
        spec: { foreground: '#000000', background: '#ffffff', backgroundEnabled: true },
      },
    });
  }

  // 3. Quiet zone covered or missing.
  const minQuiet = spec.kind === 'qr' ? 4 : spec.kind === 'ean13' ? 7 : spec.kind === 'upca' ? 9 : 10;
  const clippedAtEdge = input.clippedAtEdge ?? (box.x < 0 || box.y < 0 || box.x + box.w > documentSize.width || box.y + box.h > documentSize.height);
  const narrowQuiet = built.quietModulesLeft < minQuiet || built.quietModulesRight < minQuiet;
  const photoCoversQuiet = !spec.backgroundEnabled && (
    !quietStats || quietStats.darkShare > 0.12 || quietStats.maxDev > 0.12 || quietStats.meanLum < 0.55
  );
  if (clippedAtEdge || narrowQuiet || photoCoversQuiet) {
    const clampedX = Math.max(0, Math.min(documentSize.width - box.w, box.x));
    const clampedY = Math.max(0, Math.min(documentSize.height - box.h, box.y));
    issues.push({
      kind: 'quiet-zone',
      message: clippedAtEdge
        ? 'The clear border around the code is cut off at the edge.'
        : 'The clear border around the code is covered by the photo.',
      fixLabel: clippedAtEdge ? 'Keep inside photo' : 'Add white border',
      patch: {
        spec: {
          backgroundEnabled: true,
          background: bgColorLum < 0.7 ? '#ffffff' : spec.background,
          quietZone: spec.kind === 'qr' ? 4 : undefined,
        },
        ...(clippedAtEdge ? { box: { x: clampedX, y: clampedY } } : {}),
      },
    });
  }

  // 4. Too small for printed size or screen modules.
  const minModPx = spec.kind === 'qr' ? (spec.dotStyle === 'round' || spec.logo ? 4 : 3) : 2;
  const minModMm = spec.kind === 'qr' ? 0.42 : 0.25;
  const minPrintMm = spec.kind === 'qr' ? 16 : 24;
  const tooSmallPx = built.modulePx < minModPx;
  const tooSmallPrint = moduleMm < minModMm || printWidthMm < minPrintMm;
  if (tooSmallPx || tooSmallPrint) {
    const neededModPx = Math.max(minModPx + (spec.kind === 'qr' ? 2 : 0.5), (minModMm / 25.4) * safeDpi);
    const neededW = Math.max(
      Math.ceil(neededModPx * built.totalModulesX),
      Math.ceil((minPrintMm / 25.4) * safeDpi),
    );
    const maxW = Math.max(64, Math.min(documentSize.width, Math.max(Math.floor(documentSize.width * 0.96), Math.min(neededW, documentSize.width))));
    const maxH = Math.max(64, Math.min(documentSize.height, Math.floor(documentSize.height * 0.96)));
    const targetW = Math.min(neededW, spec.kind === 'qr' ? Math.min(maxW, maxH) : maxW);
    const targetH = spec.kind === 'qr' ? targetW : Math.min(maxH, Math.round(targetW * (box.h / Math.max(1, box.w))));
    const canGrow = targetW > Math.round(box.w) + 2;
    const nextX = Math.max(0, Math.min(documentSize.width - targetW, Math.round(box.x + (box.w - targetW) / 2)));
    const nextY = Math.max(0, Math.min(documentSize.height - targetH, Math.round(box.y + (box.h - targetH) / 2)));
    issues.push({
      kind: 'too-small',
      message: !canGrow
        ? 'This photo is too small for the code to scan cleanly.'
        : tooSmallPx
          ? `Too small to scan cleanly (${Math.round(box.w)} px wide).`
          : `Too small to scan cleanly in print (${Math.round(printWidthMm)} mm wide at ${Math.round(safeDpi)} ppi).`,
      fixLabel: canGrow ? 'Make it larger' : '',
      patch: canGrow ? { box: { x: nextX, y: nextY, w: targetW, h: targetH } } : {},
    });
  }

  // 5. Real pixel self-read over finished composited pixels (direct + blurred & slanted).
  const finished = photoUnder ? compositeOverPhoto(codePixels, photoUnder) : codePixels;
  const stressed = applySlant(applyMildBlur(finished), spec.kind === 'qr' ? 0.14 : 0.06);

  const readPixels = (img: RgbaImage): string | null =>
    spec.kind === 'qr' ? decodeQrFromPixels(img) : decodeBarcodeFromPixels(img, spec.kind);

  const decodedDirect = readPixels(finished);
  const decodedStressed = readPixels(stressed);
  const directMatches = decodedDirect === built.payload;
  const stressedMatches = decodedStressed === built.payload;

  if ((!directMatches || !stressedMatches) && issues.length === 0) {
    const nextW = Math.min(documentSize.width, Math.round(box.w * 1.25));
    const nextH = spec.kind === 'qr'
      ? Math.min(documentSize.width, documentSize.height, nextW)
      : Math.min(documentSize.height, Math.round(box.h * 1.25));
    const clampedW = spec.kind === 'qr' ? nextH : nextW;
    const nextX = Math.max(0, Math.min(documentSize.width - clampedW, Math.round(box.x + (box.w - clampedW) / 2)));
    const nextY = Math.max(0, Math.min(documentSize.height - nextH, Math.round(box.y + (box.h - nextH) / 2)));
    issues.push({
      kind: 'unreadable',
      message: directMatches
        ? 'Does not read cleanly when slightly blurred or tilted.'
        : 'Could not read the finished code back from the pixels.',
      fixLabel: 'Make it easier to scan',
      patch: {
        spec: {
          foreground: '#000000',
          background: '#ffffff',
          backgroundEnabled: true,
          ...(spec.kind === 'qr' ? { dotStyle: 'square', eyeStyle: 'square', quietZone: 4 } : {}),
        },
        box: {
          x: nextX,
          y: nextY,
          w: clampedW,
          h: nextH,
        },
      },
    });
  }

  return {
    ok: issues.length === 0 && directMatches && stressedMatches,
    decodedDirect,
    decodedStressed,
    issues,
    printWidthMm,
    printHeightMm,
    moduleMm,
    contrast: ratio,
  };
}
