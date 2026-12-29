/**
 * The CMYK profile of a TIFF, read from its lookup table: ink in, linear sRGB out. Pure and synchronous, loaded with
 * the TIFF decoder. A CMYK profile has no curves-and-matrix form (`tiffIcc.ts`), only a table of measured colors
 * (`A2B0`, types `mft1` and `mft2`) that is read between its points: tetrahedral over C, M and Y, linear over K, as
 * LittleCMS does. The table is the perceptual one, without black point compensation, because that is how the browser
 * reads a CMYK JPEG with the same profile. Version 4 tables (`mAB `) are refused, and the caller then says so.
 */
import { IccProfileError, notAppliedWarning, readIccTags, XYZ_D50_TO_LINEAR_SRGB, type TiffColourProfile } from './tiffIcc';

/**
 * Writes the linear sRGB of the four ink samples at `values[at]` to `out`; outside 0..1 where sRGB cannot show the ink.
 * `scale` undoes associated alpha.
 */
export type CmykReader = (values: ArrayLike<number>, at: number, scale: number, out: number[]) => void;

/** Ink levels the input curves are worked out for when the samples are floating-point. */
const FLOAT_LEVELS = 65535;

/** A reader for samples of 0..`max` (0..1 when `float`). Throws IccProfileError for a profile it cannot use. */
export function createCmykReader(icc: Uint8Array, max: number, float: boolean): CmykReader {
  const { space, pcs, tag } = readIccTags(icc);
  if (space !== 'CMYK') throw new IccProfileError('It does not match the image\'s color channels.');
  const data = tag('A2B0') ?? tag('A2B1');
  if (!data || data.length < 52) throw new IccProfileError('The embedded color profile has no table for its inks.');
  const type = String.fromCharCode(...data.subarray(0, 4));
  const wide = type === 'mft2';
  if (!(wide || type === 'mft1') || pcs !== 'Lab ') throw new IccProfileError('This kind of CMYK color profile is not supported.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const grid = data[10]!;
  const inputs = wide ? view.getUint16(48) : 256;
  const outputs = wide ? view.getUint16(50) : 256;
  const start = wide ? 52 : 48;
  const nodes = grid ** 4 * 3;
  const count = inputs * 4 + nodes + outputs * 3;
  if (data[8] !== 4 || data[9] !== 3 || grid < 2 || inputs < 2 || outputs < 2 || start + count * (wide ? 2 : 1) > data.length) {
    throw new IccProfileError('The embedded color profile table is malformed.');
  }
  const numbers = Float32Array.from({ length: count }, (_, index) => (wide ? view.getUint16(start + index * 2) / 65535 : data[start + index]! / 255));
  const table = numbers.subarray(inputs * 4, inputs * 4 + nodes);
  const curves = numbers.subarray(inputs * 4 + nodes);

  // Where each ink level lies on the table's grid.
  const levels = float ? FLOAT_LEVELS : max;
  const places = [0, 1, 2, 3].map((ink) => Float32Array.from({ length: levels + 1 }, (_, level) => {
    const position = (level / levels) * (inputs - 1);
    const low = Math.min(inputs - 2, Math.floor(position));
    const from = numbers[ink * inputs + low]!;
    return (from + (numbers[ink * inputs + low + 1]! - from) * (position - low)) * (grid - 1);
  }));
  const [placesC, placesM, placesY, placesK] = places as [Float32Array, Float32Array, Float32Array, Float32Array];
  const K = 3, Y = K * grid, M = Y * grid, C = M * grid;
  const last = grid - 2;
  const toLevel = float ? FLOAT_LEVELS : 1;
  const levelOf = (value: number) => (value > 0 ? Math.min(levels, Math.round(value * toLevel)) : 0);

  // Lab as each table type writes it: 0..1 for L* 0..100 and a*, b* from -128.
  const [scaleL, scaleAB] = wide ? [(65535 / 65280) * 100, 65535 / 256] : [100, 255];
  const curve = (channel: number, value: number) => {
    const position = value * (outputs - 1);
    const low = Math.min(outputs - 2, Math.floor(position));
    const from = curves[channel * outputs + low]!;
    return from + (curves[channel * outputs + low + 1]! - from) * (position - low);
  };
  const cube = (t: number) => (t > 6 / 29 ? t * t * t : (t - 4 / 29) * (108 / 841));
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = XYZ_D50_TO_LINEAR_SRGB;

  const lab = new Float64Array(3);
  return (values, at, scale, out) => {
    const c = placesC[levelOf(values[at]! * scale)]!, m = placesM[levelOf(values[at + 1]! * scale)]!;
    const y = placesY[levelOf(values[at + 2]! * scale)]!, k = placesK[levelOf(values[at + 3]! * scale)]!;
    const ic = Math.min(last, Math.floor(c)), im = Math.min(last, Math.floor(m)), iy = Math.min(last, Math.floor(y)), ik = Math.min(last, Math.floor(k));
    // The three fractions from large to small, each with the step to its ink's next grid point.
    let f1 = c - ic, f2 = m - im, f3 = y - iy, s1 = C, s2 = M, s3 = Y;
    let f = 0, s = 0;
    if (f1 < f2) { f = f1; f1 = f2; f2 = f; s = s1; s1 = s2; s2 = s; }
    if (f2 < f3) { f = f2; f2 = f3; f3 = f; s = s2; s2 = s3; s3 = s; }
    if (f1 < f2) { f = f1; f1 = f2; f2 = f; s = s1; s1 = s2; s2 = s; }
    const w0 = 1 - f1, w1 = f1 - f2, w2 = f2 - f3, fk = k - ik;
    const p0 = ic * C + im * M + iy * Y + ik * K, p1 = p0 + s1, p2 = p1 + s2, p3 = p2 + s3;
    for (let channel = 0; channel < 3; channel += 1) {
      const light = table[p0 + channel]! * w0 + table[p1 + channel]! * w1 + table[p2 + channel]! * w2 + table[p3 + channel]! * f3;
      const dark = table[p0 + K + channel]! * w0 + table[p1 + K + channel]! * w1 + table[p2 + K + channel]! * w2 + table[p3 + K + channel]! * f3;
      lab[channel] = curve(channel, light + (dark - light) * fk);
    }
    const fy = (lab[0]! * scaleL + 16) / 116;
    const X = 0.9642 * cube(fy + (lab[1]! * scaleAB - 128) / 500), Yy = cube(fy), Z = 0.8249 * cube(fy - (lab[2]! * scaleAB - 128) / 200);
    out[0] = m0 * X + m1 * Yy + m2 * Z;
    out[1] = m3 * X + m4 * Yy + m5 * Z;
    out[2] = m6 * X + m7 * Yy + m8 * Z;
  };
}

/** How a CMYK TIFF's profile is used, as `resolveTiffProfile` decides it for the others. Never throws. */
export function resolveCmykProfile(icc: Uint8Array | null, max: number, float: boolean): { status: TiffColourProfile; profile: null; cmyk?: CmykReader; warning?: string } {
  if (!icc?.length) return { status: 'none', profile: null };
  try {
    return { status: 'applied', profile: null, cmyk: createCmykReader(icc, max, float) };
  } catch (error) {
    return { status: 'ignored', profile: null, warning: notAppliedWarning(error instanceof IccProfileError ? error.message : 'It could not be read.') };
  }
}
