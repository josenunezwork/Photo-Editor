/**
 * Embedded ICC profiles for the TIFF decoder (tag 34675): pure, synchronous, no DOM.
 *
 * Reads matrix/TRC ("matrix-shell") profiles, the kind every RGB working space ships as (sRGB,
 * Adobe RGB (1998), ProPhoto RGB, Display P3, linear sRGB) plus grey `kTRC` profiles, and converts
 * decoded samples to 8-bit sRGB with relative colorimetric intent: TRC to linear, the profile's
 * D50 colorants to PCS XYZ, the Bradford-adapted XYZ(D50) -> linear sRGB matrix, clip, sRGB encode.
 * That is what LittleCMS and skcms do for these profiles. A CMYK profile is a table and has its own
 * reader (`cmykIccTable.ts`). Other LUT-based (A2B*) data, Lab PCS and colour spaces are not converted:
 * the decoder keeps its untagged reading and reports a warning. Why a pure transform and not the browser's colour management: docs/adr/0243-draft-adr-tiff-colour-profiles-and-float-samples-in-the.md.
 *
 * A profile that is sRGB to within half an 8-bit level is reported as `srgb` and not applied, so
 * TIFFs tagged sRGB decode byte-identically to the untagged reading.
 */

export type TiffColourProfile =
  /** No profile tag (or an empty one). */
  | 'none'
  /** A matrix/TRC profile was applied. */
  | 'applied'
  /** The profile is sRGB-equivalent; samples are used as they are. */
  | 'srgb'
  /** The profile was unreadable or unsupported; sRGB was assumed (see warnings). */
  | 'ignored';

type Curve = (value: number) => number;

export interface ParsedIccProfile {
  readonly kind: 'rgb' | 'grey';
  /** One curve per channel (one for grey), device value 0..1 -> linear 0..1. */
  readonly curves: readonly Curve[];
  /** Row-major 3x3 from linear device RGB to linear sRGB (identity for grey). */
  readonly toLinearSrgb: readonly number[];
}

export class IccProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IccProfileError';
  }
}

/** Bradford-adapted XYZ (D50, the ICC PCS) to linear sRGB (D65). */
export const XYZ_D50_TO_LINEAR_SRGB = [
  3.1338561, -1.6168667, -0.4906146,
  -0.9787684, 1.9161415, 0.0334540,
  0.0719453, -0.2289914, 1.4052427,
] as const;

const MAX_TAGS = 256;

function ascii(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

/** The color space, connection space and tags of a profile. Throws IccProfileError when it is not one or is damaged. */
export function readIccTags(bytes: Uint8Array): { space: string; pcs: string; tag: (sig: string) => Uint8Array | undefined } {
  if (bytes.length < 132) throw new IccProfileError('The embedded color profile is too short.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(bytes, 36) !== 'acsp') throw new IccProfileError('The embedded color profile is not an ICC profile.');
  const count = view.getUint32(128);
  if (count > MAX_TAGS || 132 + count * 12 > bytes.length) throw new IccProfileError('The embedded color profile tag table is malformed.');
  const tags = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index += 1) {
    const at = 132 + index * 12;
    const offset = view.getUint32(at + 4);
    const size = view.getUint32(at + 8);
    if (offset + size > bytes.length || size < 8) throw new IccProfileError('An embedded color profile tag lies outside the profile.');
    tags.set(ascii(bytes, at), bytes.subarray(offset, offset + size));
  }
  return { space: ascii(bytes, 16), pcs: ascii(bytes, 20), tag: (sig) => tags.get(sig) };
}

/** Parses an embedded profile. Throws IccProfileError for anything it cannot convert. */
export function parseIccProfile(bytes: Uint8Array): ParsedIccProfile {
  const { space, pcs, tag: find } = readIccTags(bytes);
  if (space !== 'RGB ' && space !== 'GRAY') throw new IccProfileError(`Color profiles for '${space.trim()}' data are not applied.`);
  if (pcs !== 'XYZ ') throw new IccProfileError(`Color profiles with a '${pcs.trim()}' connection space (only XYZ) are not supported.`);
  const tag = (sig: string): Uint8Array => {
    const data = find(sig);
    if (!data) throw new IccProfileError(`The embedded color profile has no '${sig}' tag (only matrix/TRC profiles are applied).`);
    return data;
  };
  if (space === 'GRAY') return { kind: 'grey', curves: [readCurve(tag('kTRC'))], toLinearSrgb: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  const [r, g, b] = ['rXYZ', 'gXYZ', 'bXYZ'].map((sig) => readXyz(tag(sig)));
  const colorants = [r![0], g![0], b![0], r![1], g![1], b![1], r![2], g![2], b![2]];
  return {
    kind: 'rgb',
    curves: ['rTRC', 'gTRC', 'bTRC'].map((sig) => readCurve(tag(sig))),
    toLinearSrgb: multiply(XYZ_D50_TO_LINEAR_SRGB, colorants),
  };
}

function readXyz(data: Uint8Array): [number, number, number] {
  if (data.length < 20 || ascii(data, 0) !== 'XYZ ') throw new IccProfileError('An embedded color profile colorant is malformed.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const xyz = [8, 12, 16].map((at) => view.getInt32(at) / 65536) as [number, number, number];
  if (xyz.some((v) => !Number.isFinite(v))) throw new IccProfileError('An embedded color profile colorant is malformed.');
  return xyz;
}

const clamp01 = (value: number) => (value > 0 ? (value < 1 ? value : 1) : 0);

function readCurve(data: Uint8Array): Curve {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const type = data.length >= 12 ? ascii(data, 0) : '';
  if (type === 'curv') {
    const entries = view.getUint32(8);
    if (12 + entries * 2 > data.length) throw new IccProfileError('An embedded color profile curve is truncated.');
    if (entries === 0) return (v) => v;
    if (entries === 1) {
      const gamma = view.getUint16(12) / 256;
      if (gamma <= 0) throw new IccProfileError('An embedded color profile gamma is not positive.');
      return gamma === 1 ? (v) => v : (v) => Math.pow(clamp01(v), gamma);
    }
    const table = Float64Array.from({ length: entries }, (_, index) => view.getUint16(12 + index * 2) / 65535);
    const last = entries - 1;
    return (v) => {
      const position = clamp01(v) * last;
      const low = Math.floor(position);
      if (low >= last) return table[last]!;
      const t = position - low;
      return table[low]! * (1 - t) + table[low + 1]! * t;
    };
  }
  if (type === 'para') {
    const fn = view.getUint16(8);
    const needed = [1, 3, 4, 5, 7][fn];
    if (needed === undefined || 12 + needed * 4 > data.length) throw new IccProfileError('An embedded color profile curve is malformed.');
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: needed }, (_, index) => view.getInt32(12 + index * 4) / 65536);
    if (!(g! > 0)) throw new IccProfileError('An embedded color profile gamma is not positive.');
    const pow = (x: number) => (x > 0 ? Math.pow(x, g!) : 0);
    switch (fn) {
      case 0: return g === 1 ? (v) => v : (v) => pow(clamp01(v));
      case 1: return (v) => { const x = clamp01(v); return x >= -b / a ? pow(a * x + b) : 0; };
      case 2: return (v) => { const x = clamp01(v); return x >= -b / a ? pow(a * x + b) + c : c; };
      case 3: return (v) => { const x = clamp01(v); return x >= d ? pow(a * x + b) : c * x; };
      default: return (v) => { const x = clamp01(v); return x >= d ? pow(a * x + b) + e : c * x + f; };
    }
  }
  throw new IccProfileError('Color profile curves other than curv and para are not supported.');
}

function multiply(left: readonly number[], right: readonly number[]): number[] {
  const out: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      out.push(left[row * 3]! * right[column]! + left[row * 3 + 1]! * right[3 + column]! + left[row * 3 + 2]! * right[6 + column]!);
    }
  }
  return out;
}

export function srgbDecode(value: number): number {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

export function srgbEncode(linear: number): number {
  return linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055;
}

/** True when converting through this profile moves no 8-bit sample by half a level or more. */
export function isSrgbEquivalent(profile: ParsedIccProfile): boolean {
  if (profile.kind === 'rgb' && profile.toLinearSrgb.some((v, index) => Math.abs(v - (index % 4 === 0 ? 1 : 0)) > 0.0015)) return false;
  for (const curve of profile.curves) {
    for (let level = 0; level <= 255; level += 1) {
      if (Math.abs(srgbEncode(clamp01(curve(level / 255))) * 255 - level) >= 0.5) return false;
    }
  }
  return true;
}

/** Converts colour samples (in units of 0..`max`; 0..1 for float) to straight 8-bit sRGB. */
export interface SrgbConverter {
  convert(r: number, g: number, b: number, out: Uint8Array, at: number): void;
  /**
   * Bulk `convert` of `count` integer pixels (8-bit samples; the converter's `max` must be 255): colour
   * samples start at `src[srcAt]` and advance `stride` samples per pixel; RGB lands in `out[outAt..]`
   * four bytes apart (alpha untouched). Grey converters read one sample, RGB converters three.
   */
  convertRgba8(src: Uint8Array, srcAt: number, stride: number, count: number, out: Uint8Array, outAt: number): void;
  /** As `convertRgba8` for 16-bit samples (the converter's `max` must be 65535). */
  convertRgba16(src: Uint16Array, srcAt: number, stride: number, count: number, out: Uint8Array, outAt: number): void;
}

/** Linear 0..1 -> 8-bit sRGB, indexed by round(linear * ENCODE_STEPS). */
const ENCODE_STEPS = 65535;
let encodeTable = null as Uint8Array | null;
function encodeLut(): Uint8Array {
  if (!encodeTable) {
    encodeTable = new Uint8Array(ENCODE_STEPS + 1);
    for (let index = 0; index <= ENCODE_STEPS; index += 1) encodeTable[index] = Math.round(srgbEncode(index / ENCODE_STEPS) * 255);
  }
  return encodeTable;
}

const LINEAR_SRGB: ParsedIccProfile = { kind: 'rgb', curves: [(v) => v, (v) => v, (v) => v], toLinearSrgb: [1, 0, 0, 0, 1, 0, 0, 0, 1] };

/**
 * A converter for `profile`, or for linear sRGB when `profile` is null (the reading GIMP gives an
 * untagged floating-point TIFF). Integer samples (`float` false) go through a per-level table;
 * float samples evaluate the curves directly. Results are clipped to 0..1 in linear light.
 */
export function createSrgbConverter(profile: ParsedIccProfile | null, max: number, float: boolean): SrgbConverter {
  const source = profile ?? LINEAR_SRGB;
  const encode = encodeLut();
  const toIndex = (linear: number) => encode[Math.round((linear > 0 ? (linear < 1 ? linear : 1) : 0) * ENCODE_STEPS)]!;
  const curves = source.kind === 'grey' ? [source.curves[0]!, source.curves[0]!, source.curves[0]!] : source.curves;
  let linearOf: (channel: number, value: number) => number;
  let lut = null as Float64Array[] | null;
  if (float) {
    linearOf = (channel, value) => (Number.isNaN(value) ? 0 : curves[channel]!(value));
  } else {
    const tables = curves.map((curve, channel) => {
      if (channel > 0 && curve === curves[0]) return null;
      return Float64Array.from({ length: max + 1 }, (_, level) => curve(level / max));
    });
    const built = tables.map((table) => table ?? tables[0]!) as Float64Array[];
    lut = built;
    linearOf = (channel, value) => built[channel]![value <= 0 ? 0 : value >= max ? max : Math.round(value)]!;
  }
  // Bulk integer conversion: the same table lookups and arithmetic as `convert`, with the tables and the
  // matrix hoisted out of the pixel loop. Samples are in range, so the level is the index.
  const isGrey = source.kind === 'grey';
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = source.toLinearSrgb as [number, number, number, number, number, number, number, number, number];
  const bulk8 = (src: Uint8Array, srcAt: number, stride: number, count: number, out: Uint8Array, outAt: number) => {
    if (!lut) throw new Error('Bulk conversion is for integer samples.');
    const [lutR, lutG, lutB] = lut as [Float64Array, Float64Array, Float64Array];
    if (isGrey) {
      for (let pixel = 0, s = srcAt, t = outAt; pixel < count; pixel += 1, s += stride, t += 4) {
        const v = toIndex(lutR[src[s]!]!);
        out[t] = v; out[t + 1] = v; out[t + 2] = v;
      }
      return;
    }
    for (let pixel = 0, s = srcAt, t = outAt; pixel < count; pixel += 1, s += stride, t += 4) {
      const lr = lutR[src[s]!]!;
      const lg = lutG[src[s + 1]!]!;
      const lb = lutB[src[s + 2]!]!;
      out[t] = toIndex(m0 * lr + m1 * lg + m2 * lb);
      out[t + 1] = toIndex(m3 * lr + m4 * lg + m5 * lb);
      out[t + 2] = toIndex(m6 * lr + m7 * lg + m8 * lb);
    }
  };
  const bulk16 = (src: Uint16Array, srcAt: number, stride: number, count: number, out: Uint8Array, outAt: number) => {
    if (!lut) throw new Error('Bulk conversion is for integer samples.');
    const [lutR, lutG, lutB] = lut as [Float64Array, Float64Array, Float64Array];
    if (isGrey) {
      for (let pixel = 0, s = srcAt, t = outAt; pixel < count; pixel += 1, s += stride, t += 4) {
        const v = toIndex(lutR[src[s]!]!);
        out[t] = v; out[t + 1] = v; out[t + 2] = v;
      }
      return;
    }
    for (let pixel = 0, s = srcAt, t = outAt; pixel < count; pixel += 1, s += stride, t += 4) {
      const lr = lutR[src[s]!]!;
      const lg = lutG[src[s + 1]!]!;
      const lb = lutB[src[s + 2]!]!;
      out[t] = toIndex(m0 * lr + m1 * lg + m2 * lb);
      out[t + 1] = toIndex(m3 * lr + m4 * lg + m5 * lb);
      out[t + 2] = toIndex(m6 * lr + m7 * lg + m8 * lb);
    }
  };
  if (source.kind === 'grey') {
    return {
      convert(r, _g, _b, out, at) {
        out[at] = out[at + 1] = out[at + 2] = toIndex(linearOf(0, r));
      },
      convertRgba8: bulk8,
      convertRgba16: bulk16,
    };
  }
  const m = source.toLinearSrgb;
  return {
    convertRgba8: bulk8,
    convertRgba16: bulk16,
    convert(r, g, b, out, at) {
      const lr = linearOf(0, r);
      const lg = linearOf(1, g);
      const lb = linearOf(2, b);
      out[at] = toIndex(m[0]! * lr + m[1]! * lg + m[2]! * lb);
      out[at + 1] = toIndex(m[3]! * lr + m[4]! * lg + m[5]! * lb);
      out[at + 2] = toIndex(m[6]! * lr + m[7]! * lg + m[8]! * lb);
    },
  };
}

/** The one wording of every profile fallback (the decoder's `warnings`). */
export function notAppliedWarning(reason: string): string {
  return `The embedded color profile was not applied; sRGB was assumed: ${reason}`;
}

/**
 * The ink table of a CMYK profile, checked to be one `cmykIccTable.ts` can read: here so that start-up code can say
 * whether a profile is applied without loading that reader. Throws IccProfileError.
 */
export function findCmykTable(icc: Uint8Array): { data: Uint8Array; wide: boolean; grid: number; inputs: number; outputs: number; start: number } {
  const { space, pcs, tag } = readIccTags(icc);
  if (space !== 'CMYK') throw new IccProfileError('It does not match the image\'s color channels.');
  const data = tag('A2B0') ?? tag('A2B1');
  const type = data && data.length >= 52 ? ascii(data, 0) : '';
  const wide = type === 'mft2';
  if (!data || !(wide || type === 'mft1') || pcs !== 'Lab ') throw new IccProfileError('This kind of CMYK color profile is not supported.');
  const word = (at: number) => (wide ? (data[at]! << 8) | data[at + 1]! : 256);
  const grid = data[10]!, inputs = word(48), outputs = word(50), start = wide ? 52 : 48;
  if (data[8] !== 4 || data[9] !== 3 || grid < 2 || inputs < 2 || outputs < 2
    || start + (inputs * 4 + grid ** 4 * 3 + outputs * 3) * (wide ? 2 : 1) > data.length) {
    throw new IccProfileError('The embedded color profile table is malformed.');
  }
  return { data, wide, grid, inputs, outputs, start };
}

/** The colour channels a TIFF's PhotometricInterpretation gives its profile. */
export function tiffProfileChannels(photometric: number): 'rgb' | 'grey' | 'cmyk' | 'other' {
  return photometric === 5 ? 'cmyk' : photometric === 2 || photometric === 3 ? 'rgb' : photometric === 0 || photometric === 1 ? 'grey' : 'other';
}

/**
 * Decides how a TIFF's embedded profile is used. Never throws: an unreadable or mismatched profile
 * yields `ignored` with a warning and no converter (sRGB assumed). An `applied` CMYK profile has no `profile`: it is a table.
 */
export function resolveTiffProfile(
  iccBytes: Uint8Array | null, channels: 'rgb' | 'grey' | 'cmyk' | 'other',
): { status: TiffColourProfile; profile: ParsedIccProfile | null; warning?: string } {
  if (!iccBytes || iccBytes.length === 0) return { status: 'none', profile: null };
  let profile: ParsedIccProfile;
  try {
    if (channels === 'cmyk') {
      findCmykTable(iccBytes);
      return { status: 'applied', profile: null };
    }
    profile = parseIccProfile(iccBytes);
  } catch (error) {
    const reason = error instanceof IccProfileError ? error.message : 'It could not be read.';
    return { status: 'ignored', profile: null, warning: notAppliedWarning(reason) };
  }
  if (channels === 'other' || profile.kind !== channels) {
    return { status: 'ignored', profile: null, warning: notAppliedWarning('It does not match the image\'s color channels.') };
  }
  if (isSrgbEquivalent(profile)) return { status: 'srgb', profile: null };
  return { status: 'applied', profile };
}
