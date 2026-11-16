import { encodeLinear } from '@/lib/marketplace/color';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';

export type IccInspectOutcome =
  | { readonly kind: 'untagged-or-srgb'; readonly profileName: string | null }
  | { readonly kind: 'rgb-matrix'; readonly profileName: string; readonly apply: (rgba: Uint8Array) => void }
  | { readonly kind: 'browser-required'; readonly profileName: string; readonly colorSpace: string };

const SRGB_D50_COLUMNS = [
  [0.4360747, 0.2225045, 0.0139322],
  [0.3850649, 0.7168786, 0.0971045],
  [0.1430804, 0.0606169, 0.7141733],
] as const;

// Standard Bradford-adapted ICC PCS (XYZ D50) to linear sRGB (D65) matrix.
const XYZ_D50_TO_LINEAR_SRGB = [
  [3.1338561, -1.6168667, -0.4906146],
  [-0.9787684, 1.9161415, 0.0334540],
  [0.0719453, -0.2289914, 1.4052427],
] as const;

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]!);
  }
  return out;
}

function parseTrcCurve(tag: Uint8Array): ((x: number) => number) | null {
  if (tag.byteLength < 12) return null;
  const view = new DataView(tag.buffer, tag.byteOffset, tag.byteLength);
  const type = readAscii(tag, 0, 4);
  if (type === 'curv') {
    const count = view.getUint32(8, false);
    if (12 + count * 2 > tag.byteLength || count > 65536) return null;
    if (count === 0) return x => x;
    if (count === 1) {
      const gamma = view.getUint16(12, false) / 256;
      if (!Number.isFinite(gamma) || gamma <= 0.05 || gamma > 10) return null;
      return x => (x <= 0 ? 0 : x ** gamma);
    }
    const samples = new Float64Array(count);
    for (let i = 0; i < count; i += 1) samples[i] = view.getUint16(12 + i * 2, false) / 65535;
    return x => {
      const clamped = Math.max(0, Math.min(1, x));
      const pos = clamped * (count - 1);
      const lo = Math.min(count - 2, Math.floor(pos));
      const frac = pos - lo;
      return samples[lo]! * (1 - frac) + samples[lo + 1]! * frac;
    };
  }
  if (type === 'para') {
    if (tag.byteLength < 16) return null;
    const funcType = view.getUint16(8, false);
    const paramCounts = [1, 3, 4, 5, 7];
    const needed = paramCounts[funcType];
    if (needed === undefined || 12 + needed * 4 > tag.byteLength) return null;
    const p = Array.from({ length: needed }, (_, i) => view.getInt32(12 + i * 4, false) / 65536);
    const g = p[0]!;
    if (!Number.isFinite(g) || g <= 0.05 || g > 10) return null;
    switch (funcType) {
      case 0: return x => (x <= 0 ? 0 : x ** g);
      case 1: {
        const a = p[1]!, b = p[2]!;
        return x => (a * x + b > 0 ? (a * x + b) ** g : 0);
      }
      case 2: {
        const a = p[1]!, b = p[2]!, c = p[3]!;
        return x => (a * x + b > 0 ? (a * x + b) ** g + c : c);
      }
      case 3: {
        const a = p[1]!, b = p[2]!, c = p[3]!, d = p[4]!;
        return x => (x >= d ? Math.max(0, a * x + b) ** g : c * x);
      }
      default: {
        const a = p[1]!, b = p[2]!, c = p[3]!, d = p[4]!, e = p[5]!, f = p[6]!;
        return x => (x >= d ? Math.max(0, a * x + b) ** g + e : c * x + f);
      }
    }
  }
  return null;
}

function srgbEotf(x: number): number {
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

/**
 * Inspects an image container's embedded ICC profile. Matrix/shaper RGB profiles (Adobe RGB,
 * Display P3, ProPhoto RGB) run in-place via precomputed LUTs; CMYK and LUT-based profiles
 * delegate to Chromium's colour-managed `skcms` pipeline.
 */
export function inspectEmbeddedColorTransform(containerBytes: Uint8Array): IccInspectOutcome {
  const extracted = extractColorProfileFromBytes(containerBytes);
  if (!extracted.data) {
    return { kind: 'untagged-or-srgb', profileName: extracted.summary.source === 'declared-srgb' ? extracted.summary.name : null };
  }
  const icc = extracted.data;
  const profileName = extracted.summary.name;
  if (icc.byteLength < 132 || readAscii(icc, 36, 4) !== 'acsp') {
    return { kind: 'untagged-or-srgb', profileName: null };
  }
  const colorSpace = readAscii(icc, 16, 4).trim();
  const pcs = readAscii(icc, 20, 4).trim();
  const view = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
  const tagCount = Math.min(view.getUint32(128, false), Math.floor((icc.byteLength - 132) / 12));
  const tags = new Map<string, Uint8Array>();
  for (let i = 0; i < tagCount; i += 1) {
    const entry = 132 + i * 12;
    const sig = readAscii(icc, entry, 4);
    const offset = view.getUint32(entry + 4, false);
    const size = view.getUint32(entry + 8, false);
    if (offset + size <= icc.byteLength && size >= 8) {
      tags.set(sig, icc.subarray(offset, offset + size));
    }
  }

  if (colorSpace === 'RGB' && pcs === 'XYZ' && !tags.has('A2B0')) {
    const xyzColumn = (sig: string): [number, number, number] | null => {
      const t = tags.get(sig);
      if (!t || t.byteLength < 20 || readAscii(t, 0, 4) !== 'XYZ ') return null;
      const tv = new DataView(t.buffer, t.byteOffset, t.byteLength);
      return [tv.getInt32(8, false) / 65536, tv.getInt32(12, false) / 65536, tv.getInt32(16, false) / 65536];
    };
    const rCol = xyzColumn('rXYZ'), gCol = xyzColumn('gXYZ'), bCol = xyzColumn('bXYZ');
    const rCurve = tags.get('rTRC') ? parseTrcCurve(tags.get('rTRC')!) : null;
    const gCurve = tags.get('gTRC') ? parseTrcCurve(tags.get('gTRC')!) : null;
    const bCurve = tags.get('bTRC') ? parseTrcCurve(tags.get('bTRC')!) : null;
    if (rCol && gCol && bCol && rCurve && gCurve && bCurve) {
      const cols = [rCol, gCol, bCol];
      const curves = [rCurve, gCurve, bCurve];
      const matrixMatchesSrgb = cols.every((col, ci) =>
        col.every((val, ri) => Math.abs(val - SRGB_D50_COLUMNS[ci]![ri]!) <= 0.004));
      const curvesMatchSrgb = curves.every(curve => {
        for (let code = 0; code <= 255; code += 15) {
          const x = code / 255;
          if (Math.abs(curve(x) - srgbEotf(x)) > 0.005) return false;
        }
        return true;
      });
      if (matrixMatchesSrgb && curvesMatchSrgb) {
        return { kind: 'untagged-or-srgb', profileName };
      }

      const rLut = new Float32Array(256), gLut = new Float32Array(256), bLut = new Float32Array(256);
      for (let i = 0; i < 256; i += 1) {
        const x = i / 255;
        rLut[i] = Math.max(0, Math.min(1, rCurve(x)));
        gLut[i] = Math.max(0, Math.min(1, gCurve(x)));
        bLut[i] = Math.max(0, Math.min(1, bCurve(x)));
      }
      // Compose M = XYZ_D50_TO_LINEAR_SRGB * [rCol, gCol, bCol].
      const m = new Float64Array(9);
      for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          m[row * 3 + col] =
            XYZ_D50_TO_LINEAR_SRGB[row]![0]! * cols[col]![0]!
            + XYZ_D50_TO_LINEAR_SRGB[row]![1]! * cols[col]![1]!
            + XYZ_D50_TO_LINEAR_SRGB[row]![2]! * cols[col]![2]!;
        }
      }
      const m00 = m[0]!, m01 = m[1]!, m02 = m[2]!;
      const m10 = m[3]!, m11 = m[4]!, m12 = m[5]!;
      const m20 = m[6]!, m21 = m[7]!, m22 = m[8]!;
      return {
        kind: 'rgb-matrix',
        profileName,
        apply(rgba: Uint8Array): void {
          for (let p = 0; p < rgba.length; p += 4) {
            const rl = rLut[rgba[p]!]!, gl = gLut[rgba[p + 1]!]!, bl = bLut[rgba[p + 2]!]!;
            rgba[p] = encodeLinear(m00 * rl + m01 * gl + m02 * bl);
            rgba[p + 1] = encodeLinear(m10 * rl + m11 * gl + m12 * bl);
            rgba[p + 2] = encodeLinear(m20 * rl + m21 * gl + m22 * bl);
          }
        },
      };
    }
  }

  return { kind: 'browser-required', profileName, colorSpace: colorSpace || 'unknown' };
}
