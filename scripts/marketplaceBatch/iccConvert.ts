import { encodeLinear } from '@/lib/marketplace/color';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { iccProfileForNclx } from '@/lib/image/nclxColorProfile';
import { adaptD65ToD50, buildMatrixTrcIccProfile } from '@/lib/export/srgbProfile';

export type IccInspectOutcome =
  | { readonly kind: 'untagged-or-srgb'; readonly profileName: string | null }
  | { readonly kind: 'rgb-matrix'; readonly profileName: string; readonly apply: (rgba: Uint8Array) => void }
  /** An RGB profile the JS matrix path cannot run (LUT tables, unreadable curves) or a grey profile: the colour WASM. */
  | { readonly kind: 'wasm-transform'; readonly profileName: string; readonly colorSpace: 'RGB' | 'GRAY'; readonly icc: Uint8Array }
  | { readonly kind: 'browser-required'; readonly profileName: string; readonly colorSpace: string };

export interface IccInspectOptions {
  /**
   * The legacy behaviour (GIMPSHOP_COLOUR_DECODER=legacy, or the colour WASM unavailable): LUT and grey profiles are
   * `browser-required`, a PNG described only by gAMA is read as sRGB, and `decodeSource` refuses one described only by a wide cICP.
   */
  readonly legacy?: boolean;
  /** The decoded pixels are one grey channel (1-component JPEG, PNG colour type 0/4); a grey profile applies only then. */
  readonly greySource?: boolean;
}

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

interface PngColourChunks {
  readonly srgb: boolean;
  readonly iccp: boolean;
  /** cICP colour primaries, transfer characteristics, matrix coefficients, full-range flag. */
  readonly cicp: readonly [number, number, number, number] | null;
  /** gAMA: the file (encoding) gamma times 100000. */
  readonly gama: number | null;
  /** cHRM: white x, y, red x, y, green x, y, blue x, y, each times 100000. */
  readonly chrm: readonly number[] | null;
}

/** The colour chunks before the first IDAT of a PNG, or null for anything else. */
function pngColourChunks(bytes: Uint8Array): PngColourChunks | null {
  if (bytes.length < 8 || bytes[0] !== 0x89 || readAscii(bytes, 1, 3) !== 'PNG') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let srgb = false, iccp = false;
  let cicp = null as PngColourChunks['cicp'];
  let gama = null as number | null;
  let chrm = null as number[] | null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at, false);
    const type = readAscii(bytes, at + 4, 4);
    if (type === 'IDAT' || type === 'IEND' || at + 12 + length > bytes.length) break;
    const data = at + 8;
    if (type === 'sRGB') srgb = true;
    else if (type === 'iCCP') iccp = true;
    else if (type === 'cICP' && length === 4) cicp = [bytes[data]!, bytes[data + 1]!, bytes[data + 2]!, bytes[data + 3]!];
    else if (type === 'gAMA' && length === 4) gama = view.getUint32(data, false);
    else if (type === 'cHRM' && length === 32) chrm = Array.from({ length: 8 }, (_, i) => view.getUint32(data + i * 4, false));
    at += 12 + length;
  }
  return { srgb, iccp, cicp, gama, chrm };
}

const BRADFORD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296] as const;
const D50_XYZ = [0.9642, 1, 0.8249] as const;
type Vec3 = [number, number, number];
const mul3 = (m: readonly number[], v: readonly number[]): Vec3 => [
  m[0]! * v[0]! + m[1]! * v[1]! + m[2]! * v[2]!, m[3]! * v[0]! + m[4]! * v[1]! + m[5]! * v[2]!, m[6]! * v[0]! + m[7]! * v[1]! + m[8]! * v[2]!,
];
function inverse3(m: readonly number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det,
    (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
}
const xyToXyz = (x: number, y: number): Vec3 => [x / y, 1, (1 - x - y) / y];

/** The D50-adapted XYZ of each primary from cHRM chromaticities (Bradford from the chunk's white), or null if degenerate. */
function chrmPrimariesD50(chrm: readonly number[]): [Vec3, Vec3, Vec3] | null {
  const xy = chrm.map(v => v / 100000);
  if (xy.some((v, i) => !(v > 0 && v < 1) || (i % 2 === 1 && v < 1e-4))) return null;
  const white = xyToXyz(xy[0]!, xy[1]!);
  const cols = [xyToXyz(xy[2]!, xy[3]!), xyToXyz(xy[4]!, xy[5]!), xyToXyz(xy[6]!, xy[7]!)];
  const m = [cols[0]![0], cols[1]![0], cols[2]![0], cols[0]![1], cols[1]![1], cols[2]![1], cols[0]![2], cols[1]![2], cols[2]![2]];
  const inv = inverse3(m);
  if (!inv) return null;
  const scale = mul3(inv, white);
  const src = mul3(BRADFORD, white), dst = mul3(BRADFORD, D50_XYZ);
  const bradInv = inverse3(BRADFORD);
  if (!bradInv) return null;
  const adapt = (v: Vec3): Vec3 => {
    const cone = mul3(BRADFORD, v);
    return mul3(bradInv, [cone[0] * dst[0] / src[0], cone[1] * dst[1] / src[1], cone[2] * dst[2] / src[2]]);
  };
  return [adapt(cols[0]!.map(v => v * scale[0]) as Vec3), adapt(cols[1]!.map(v => v * scale[1]) as Vec3), adapt(cols[2]!.map(v => v * scale[2]) as Vec3)];
}

/** The name of the profile made for a PNG that gives its primaries (cHRM) but neither a curve nor a profile. */
export const PNG_PRIMARIES_ONLY = 'PNG cHRM';

/** gAMA values read as sRGB, as before (1/2.2 is the common stand-in for the sRGB curve). */
const GAMA_SRGB_MIN = 44_000, GAMA_SRGB_MAX = 46_500;
const SRGB_PRIMARY_XYZ = [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]].map(([x, y]) => xyToXyz(x!, y!));
let srgbPrimariesD50 = null as [Vec3, Vec3, Vec3] | null;

/**
 * A matrix/TRC profile equal to a PNG's cICP (wide-gamut SDR, via the HEIC nclx mapping) or gAMA (+cHRM), when the
 * PNG has no iCCP or sRGB chunk. PNG precedence puts cICP first, then gAMA/cHRM. Null when the PNG reads as sRGB.
 */
function pngChunkProfile(chunks: PngColourChunks): { icc: Uint8Array; name: string } | null {
  if (chunks.iccp || chunks.srgb) return null;
  if (chunks.cicp) {
    const [primaries, transfer, matrix, fullRange] = chunks.cicp;
    if (matrix !== 0 || fullRange !== 1) return null;
    const icc = iccProfileForNclx({ colorPrimaries: primaries, transferCharacteristics: transfer });
    return icc ? { icc, name: `PNG cICP ${String(primaries)}/${String(transfer)}` } : null;
  }
  if (chunks.gama === null) {
    // Primaries without a curve: sRGB's curve is assumed. Primaries near sRGB's come out as no conversion.
    const primaries = chunks.chrm && chrmPrimariesD50(chunks.chrm);
    return primaries && { icc: buildMatrixTrcIccProfile({
      description: PNG_PRIMARIES_ONLY, red: primaries[0], green: primaries[1], blue: primaries[2], toLinear: srgbEotf,
    }), name: PNG_PRIMARIES_ONLY };
  }
  if (chunks.gama <= 0) return null;
  if (!chunks.chrm && chunks.gama >= GAMA_SRGB_MIN && chunks.gama <= GAMA_SRGB_MAX) return null;
  const decodeExponent = 100000 / chunks.gama;
  if (!(decodeExponent > 0.1 && decodeExponent < 10)) return null;
  let primaries = chunks.chrm ? chrmPrimariesD50(chunks.chrm) : null;
  if (!primaries) {
    // sRGB primaries, D65 white, adapted to D50 exactly as the sRGB profile does.
    if (!srgbPrimariesD50) {
      const m = [SRGB_PRIMARY_XYZ[0]![0], SRGB_PRIMARY_XYZ[1]![0], SRGB_PRIMARY_XYZ[2]![0], SRGB_PRIMARY_XYZ[0]![1], SRGB_PRIMARY_XYZ[1]![1], SRGB_PRIMARY_XYZ[2]![1], SRGB_PRIMARY_XYZ[0]![2], SRGB_PRIMARY_XYZ[1]![2], SRGB_PRIMARY_XYZ[2]![2]];
      const scale = mul3(inverse3(m)!, xyToXyz(0.3127, 0.329));
      srgbPrimariesD50 = SRGB_PRIMARY_XYZ.map((col, i) => adaptD65ToD50(col.map(v => v * scale[i]!))) as [Vec3, Vec3, Vec3];
    }
    primaries = srgbPrimariesD50;
  }
  const name = `PNG gAMA ${(chunks.gama / 100000).toFixed(5)}${chunks.chrm ? ' + cHRM' : ''}`;
  const icc = buildMatrixTrcIccProfile({
    description: name, red: primaries[0], green: primaries[1], blue: primaries[2],
    toLinear: encoded => (encoded <= 0 ? 0 : encoded ** decodeExponent),
  });
  return { icc, name };
}

/**
 * True for a JPEG whose EXIF says Adobe RGB: colour space 2, or the camera (DCF) form, "uncalibrated" with
 * interoperability index R03. "Uncalibrated" alone says nothing, so such a file still reads as sRGB.
 */
function exifSaysAdobeRgb(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xda || marker === 0xd9) return false;
    const end = at + 2 + view.getUint16(at + 2, false);
    if (marker !== 0xe1 || readAscii(bytes, at + 4, 6) !== 'Exif\0\0') { at = Math.max(end, at + 4); continue; }
    const tiff = at + 10, limit = Math.min(end, bytes.length), little = readAscii(bytes, tiff, 2) === 'II';
    /** Offset of the value field of `tag` in the directory at `ifd` (from the TIFF header), or -1. */
    const field = (ifd: number, tag: number): number => {
      if (ifd < 8 || tiff + ifd + 2 > limit) return -1;
      const count = view.getUint16(tiff + ifd, little);
      for (let i = 0, entry = tiff + ifd + 2; i < count && entry + 12 <= limit; i += 1, entry += 12) {
        if (view.getUint16(entry, little) === tag) return entry + 8;
      }
      return -1;
    };
    const pointer = (ifd: number, tag: number): number => { const value = field(ifd, tag); return value < 0 ? 0 : view.getUint32(value, little); };
    if (tiff + 8 > limit) return false;
    const exif = pointer(view.getUint32(tiff + 4, little), 0x8769), space = field(exif, 0xa001);
    if (space < 0) return false;
    const value = view.getUint16(space, little);
    if (value === 2) return true;
    const index = field(pointer(exif, 0xa005), 1);
    return value === 0xffff && index >= 0 && readAscii(bytes, index, 3) === 'R03';
  }
  return false;
}

const EXIF_ADOBE_RGB = 'Adobe RGB (from EXIF)';
let adobeRgbProfile = null as Uint8Array | null;
/** Adobe RGB (1998): its primaries on a D65 white and a 563/256 gamma. */
function adobeRgb(): Uint8Array {
  if (adobeRgbProfile) return adobeRgbProfile;
  const [red, green, blue] = chrmPrimariesD50([31270, 32900, 64000, 33000, 21000, 71000, 15000, 6000])!;
  return adobeRgbProfile = buildMatrixTrcIccProfile({ description: EXIF_ADOBE_RGB, red, green, blue, toLinear: v => (v <= 0 ? 0 : v ** (563 / 256)) });
}

/**
 * Inspects an image container's colour description. Matrix/shaper RGB profiles (Adobe RGB, Display P3, ProPhoto RGB)
 * run in-place via precomputed LUTs, and so do PNGs described only by cICP or gAMA/cHRM (a profile is synthesised
 * for them). LUT-based RGB and grey profiles go to the colour WASM (`wasm-transform`); other colour spaces (and, with
 * `legacy`, LUT and grey profiles too) delegate to Chromium's colour-managed `skcms` pipeline.
 */
export function inspectEmbeddedColorTransform(containerBytes: Uint8Array, options: IccInspectOptions = {}): IccInspectOutcome {
  const extracted = extractColorProfileFromBytes(containerBytes);
  if (!extracted.data) {
    const chunks = pngColourChunks(containerBytes);
    // Primaries alone, and EXIF, need no WASM and no legacy route reads them, so `legacy` converts them too.
    const synthesised = chunks
      ? options.greySource && chunks.gama === null && !chunks.cicp || options.legacy && (chunks.cicp || chunks.gama !== null) ? null : pngChunkProfile(chunks)
      : exifSaysAdobeRgb(containerBytes) ? { icc: adobeRgb(), name: EXIF_ADOBE_RGB } : null;
    if (synthesised) {
      const outcome = inspectIccProfile(synthesised.icc, synthesised.name, options);
      if (outcome.kind === 'rgb-matrix' || outcome.kind === 'untagged-or-srgb') return outcome;
    }
    return { kind: 'untagged-or-srgb', profileName: extracted.summary.source === 'declared-srgb' ? extracted.summary.name : null };
  }
  return inspectIccProfile(extracted.data, extracted.summary.name, options);
}

function inspectIccProfile(icc: Uint8Array, profileName: string, options: IccInspectOptions): IccInspectOutcome {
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

  if (!options.legacy && colorSpace === 'GRAY' && !options.greySource) {
    // A grey profile on colour pixels does not describe them; Chromium ignores it too.
    return { kind: 'untagged-or-srgb', profileName: null };
  }
  if (!options.legacy && (colorSpace === 'RGB' || colorSpace === 'GRAY')) {
    return { kind: 'wasm-transform', profileName, colorSpace, icc };
  }
  return { kind: 'browser-required', profileName, colorSpace: colorSpace || 'unknown' };
}
