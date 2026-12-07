/**
 * Colour math for the compatibility corpus: sRGB transfer, RGB<->XYZ matrices for the wide-gamut
 * spaces the corpus embeds, CIELAB and CIEDE2000. Pure; shared by the generator (to encode the
 * procedural chart into each file's colour space) and by the scorer (to compare decoded samples).
 */

export type Rgb = readonly [number, number, number];
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export const D65: Rgb = [0.95047, 1, 1.08883];
export const D50: Rgb = [0.96422, 1, 0.82521];

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(v: number): number {
  const c = Math.min(1, Math.max(0, v));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function mul(m: Mat3, v: Rgb): Rgb {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function matMul(a: Mat3, b: Mat3): Mat3 {
  const r: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) r.push(a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!);
  }
  return r as unknown as Mat3;
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det,
  ];
}

/** RGB->XYZ matrix from xy chromaticities and a white point (XYZ, Y=1). */
export function rgbToXyzMatrix(primaries: readonly [number, number][], white: Rgb): Mat3 {
  const cols = primaries.map(([x, y]) => [x / y, 1, (1 - x - y) / y] as const);
  const P: Mat3 = [cols[0]![0], cols[1]![0], cols[2]![0], cols[0]![1], cols[1]![1], cols[2]![1], cols[0]![2], cols[1]![2], cols[2]![2]];
  const S = mul(invert(P), white);
  return [P[0] * S[0], P[1] * S[1], P[2] * S[2], P[3] * S[0], P[4] * S[1], P[5] * S[2], P[6] * S[0], P[7] * S[1], P[8] * S[2]];
}

const BRADFORD: Mat3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];

/** Bradford chromatic adaptation matrix from one white to another. */
export function adapt(from: Rgb, to: Rgb): Mat3 {
  const s = mul(BRADFORD, from);
  const d = mul(BRADFORD, to);
  const scale: Mat3 = [d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]];
  return matMul(invert(BRADFORD), matMul(scale, BRADFORD));
}

export interface RgbSpace {
  readonly id: 'srgb' | 'linear-srgb' | 'display-p3' | 'adobe-rgb-1998' | 'prophoto';
  readonly description: string;
  readonly primaries: readonly [number, number][];
  readonly white: Rgb;
  /** Pure gamma exponent, or 'srgb' for the piecewise sRGB curve. */
  readonly trc: number | 'srgb';
}

export const SPACES: Record<RgbSpace['id'], RgbSpace> = {
  srgb: { id: 'srgb', description: 'sRGB (corpus)', primaries: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], white: D65, trc: 'srgb' },
  'linear-srgb': { id: 'linear-srgb', description: 'Linear sRGB, gamma 1.0 (corpus)', primaries: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], white: D65, trc: 1 },
  'display-p3': { id: 'display-p3', description: 'Display P3 (corpus)', primaries: [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06]], white: D65, trc: 'srgb' },
  'adobe-rgb-1998': { id: 'adobe-rgb-1998', description: 'Adobe RGB 1998 compatible (corpus)', primaries: [[0.64, 0.33], [0.21, 0.71], [0.15, 0.06]], white: D65, trc: 563 / 256 },
  prophoto: { id: 'prophoto', description: 'ProPhoto RGB compatible (corpus)', primaries: [[0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001]], white: D50, trc: 1.8 },
};

function encodeTrc(space: RgbSpace, v: number): number {
  const c = Math.min(1, Math.max(0, v));
  return space.trc === 'srgb' ? linearToSrgb(c) : Math.pow(c, 1 / space.trc);
}

/** XYZ (D50 PCS) of the space's linear RGB, for writing an ICC profile's colorant tags. */
export function spaceToD50Matrix(space: RgbSpace): Mat3 {
  return matMul(adapt(space.white, D50), rgbToXyzMatrix(space.primaries, space.white));
}

/**
 * Re-expresses an sRGB-encoded colour (0..1) in `space`'s encoding, through a D50 PCS exactly as an
 * ICC matrix/TRC transform does, so a colour-managed decoder that honours the embedded profile
 * returns the original sRGB value.
 */
export function srgbToSpace(rgb: Rgb, space: RgbSpace): Rgb {
  if (space.id === 'srgb') return rgb;
  const lin: Rgb = [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
  const xyz50 = mul(spaceToD50Matrix(SPACES.srgb), lin);
  const target = mul(invert(spaceToD50Matrix(space)), xyz50);
  return [encodeTrc(space, target[0]), encodeTrc(space, target[1]), encodeTrc(space, target[2])];
}

/** CIELAB (D65 reference white) of an 8-bit sRGB colour. */
export function srgb8ToLab(rgb: Rgb): Rgb {
  const lin: Rgb = [srgbToLinear(rgb[0] / 255), srgbToLinear(rgb[1] / 255), srgbToLinear(rgb[2] / 255)];
  const xyz = mul(rgbToXyzMatrix(SPACES.srgb.primaries, D65), lin);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(xyz[0] / D65[0]);
  const fy = f(xyz[1] / D65[1]);
  const fz = f(xyz[2] / D65[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 colour difference between two CIELAB colours (kL = kC = kH = 1). */
export function deltaE2000(lab1: Rgb, lab2: Rgb): number {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h >= 0 ? h : h + 360;
  };
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hbp = (h1p + h2p) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad)
    + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

export function deltaE2000Srgb8(a: Rgb, b: Rgb): number {
  return deltaE2000(srgb8ToLab(a), srgb8ToLab(b));
}

type IccTag = { sig: string; data: Uint8Array };

const s15 = (v: number) => Math.round(v * 65536);

function iccText(version: 2 | 4, type: 'desc' | 'cprt', value: string): Uint8Array {
  if (version === 4) {
    // multiLocalizedUnicodeType with one en-US record (UTF-16BE).
    const out = new Uint8Array(28 + value.length * 2);
    const dv = new DataView(out.buffer);
    out.set([0x6d, 0x6c, 0x75, 0x63], 0);
    dv.setUint32(8, 1);
    dv.setUint32(12, 12);
    out.set([0x65, 0x6e, 0x55, 0x53], 16);
    dv.setUint32(20, value.length * 2);
    dv.setUint32(24, 28);
    for (let i = 0; i < value.length; i += 1) dv.setUint16(28 + i * 2, value.charCodeAt(i));
    return out;
  }
  if (type === 'cprt') {
    const out = new Uint8Array(8 + value.length + 1);
    out.set([0x74, 0x65, 0x78, 0x74], 0);
    for (let i = 0; i < value.length; i += 1) out[8 + i] = value.charCodeAt(i);
    return out;
  }
  // textDescriptionType: ASCII count+string, then empty Unicode and ScriptCode records.
  const ascii = value.length + 1;
  const out = new Uint8Array(12 + ascii + 4 + 4 + 2 + 1 + 67);
  const dv = new DataView(out.buffer);
  out.set([0x64, 0x65, 0x73, 0x63], 0);
  dv.setUint32(8, ascii);
  for (let i = 0; i < value.length; i += 1) out[12 + i] = value.charCodeAt(i);
  return out;
}

function iccXyz(v: Rgb): Uint8Array {
  const out = new Uint8Array(20);
  const dv = new DataView(out.buffer);
  out.set([0x58, 0x59, 0x5a, 0x20], 0);
  dv.setInt32(8, s15(v[0]));
  dv.setInt32(12, s15(v[1]));
  dv.setInt32(16, s15(v[2]));
  return out;
}

/** v2: curveType (a gamma, or a 1024-entry sRGB table). v4: parametricCurveType (function 0 or 3). */
function iccCurve(version: 2 | 4, trc: number | 'srgb'): Uint8Array {
  if (version === 4) {
    const params = trc === 'srgb' ? [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045] : [trc];
    const out = new Uint8Array(12 + params.length * 4);
    const dv = new DataView(out.buffer);
    out.set([0x70, 0x61, 0x72, 0x61], 0);
    dv.setUint16(8, trc === 'srgb' ? 3 : 0);
    params.forEach((p, i) => dv.setInt32(12 + i * 4, s15(p)));
    return out;
  }
  if (trc !== 'srgb') {
    const out = new Uint8Array(14);
    const dv = new DataView(out.buffer);
    out.set([0x63, 0x75, 0x72, 0x76], 0);
    dv.setUint32(8, 1);
    dv.setUint16(12, Math.round(trc * 256));
    return out;
  }
  const n = 1024;
  const out = new Uint8Array(12 + n * 2);
  const dv = new DataView(out.buffer);
  out.set([0x63, 0x75, 0x72, 0x76], 0);
  dv.setUint32(8, n);
  for (let i = 0; i < n; i += 1) dv.setUint16(12 + i * 2, Math.round(srgbToLinear(i / (n - 1)) * 65535));
  return out;
}

function assembleIcc(version: 2 | 4, colourSpace: 'RGB ' | 'GRAY', tags: readonly IccTag[]): Uint8Array {
  const tableSize = 4 + tags.length * 12;
  let offset = 128 + tableSize;
  const placed = tags.map((tag) => {
    const at = offset;
    offset += Math.ceil(tag.data.length / 4) * 4;
    return { ...tag, at };
  });
  const out = new Uint8Array(offset);
  const dv = new DataView(out.buffer);
  const ascii = (at: number, value: string) => { for (let i = 0; i < 4; i += 1) out[at + i] = value.charCodeAt(i); };
  dv.setUint32(0, offset);
  dv.setUint32(8, version === 4 ? 0x04300000 : 0x02100000);
  ascii(12, 'mntr');
  ascii(16, colourSpace);
  ascii(20, 'XYZ ');
  dv.setUint16(24, 2026);
  dv.setUint16(26, 1);
  dv.setUint16(28, 1);
  ascii(36, 'acsp');
  dv.setInt32(68, s15(D50[0]));
  dv.setInt32(72, s15(D50[1]));
  dv.setInt32(76, s15(D50[2]));
  dv.setUint32(128, tags.length);
  placed.forEach((tag, index) => {
    const at = 132 + index * 12;
    ascii(at, tag.sig);
    dv.setUint32(at + 4, tag.at);
    dv.setUint32(at + 8, tag.data.length);
    out.set(tag.data, tag.at);
  });
  return out;
}

/**
 * A minimal matrix/TRC display profile for `space`, written from the colour math above: ICC v2.1
 * (curveType, textDescriptionType) by default, or ICC v4.3 (parametricCurveType, mluc text and a
 * chad tag) with `{ version: 4 }`.
 */
export function buildIccProfile(space: RgbSpace, opts: { readonly version?: 2 | 4 } = {}): Uint8Array {
  const version = opts.version ?? 2;
  const m = spaceToD50Matrix(space);
  const trc = iccCurve(version, space.trc);
  const tags: IccTag[] = [
    { sig: 'desc', data: iccText(version, 'desc', space.description + (version === 4 ? ' v4' : '')) },
    { sig: 'cprt', data: iccText(version, 'cprt', 'No copyright, use freely') },
    { sig: 'wtpt', data: iccXyz(D50) },
  ];
  if (version === 4) {
    const chad = adapt(space.white, D50);
    const data = new Uint8Array(8 + 36);
    const dv = new DataView(data.buffer);
    data.set([0x73, 0x66, 0x33, 0x32], 0);
    chad.forEach((v, i) => dv.setInt32(8 + i * 4, s15(v)));
    tags.push({ sig: 'chad', data });
  }
  tags.push(
    { sig: 'rXYZ', data: iccXyz([m[0], m[3], m[6]]) },
    { sig: 'gXYZ', data: iccXyz([m[1], m[4], m[7]]) },
    { sig: 'bXYZ', data: iccXyz([m[2], m[5], m[8]]) },
    { sig: 'rTRC', data: trc },
    { sig: 'gTRC', data: trc },
    { sig: 'bTRC', data: trc },
  );
  return assembleIcc(version, 'RGB ', tags);
}

/** The u8Fixed8 gamma a v2 curveType stores for 2.2: what a decoder honouring a "gamma 2.2" grey profile applies. */
export const GREY_GAMMA_22 = 563 / 256;

/** A minimal ICC v2.1 grey display profile (kTRC = pure `gamma`, D50 white). */
export function buildGreyIccProfile(gamma: number, description: string): Uint8Array {
  return assembleIcc(2, 'GRAY', [
    { sig: 'desc', data: iccText(2, 'desc', description) },
    { sig: 'cprt', data: iccText(2, 'cprt', 'No copyright, use freely') },
    { sig: 'wtpt', data: iccXyz(D50) },
    { sig: 'kTRC', data: iccCurve(2, gamma) },
  ]);
}
