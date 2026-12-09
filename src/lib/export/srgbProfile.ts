import { srgbToLinearChannel } from '@/lib/color/color';

/**
 * Build the sRGB ICC profile that tags flat exports (TIFF tag 34675, PDF
 * `/ICCBased`). The editor's documented output boundary is sRGB, so an export
 * that carries no profile is not "untagged, therefore safe" — it is a file every
 * downstream tool has to guess about. Rather than shipping a licensed binary
 * blob, the profile is assembled here from first principles.
 *
 * Shape: a minimal but fully conformant ICC v2.1 `mntr`/`RGB `/`XYZ ` matrix-TRC
 * profile — D50-adapted sRGB primaries, the Bradford chromatic-adaptation
 * matrix, and a 1024-entry sampled tone curve taken from the exact sRGB transfer
 * function (not a 2.2 gamma approximation). Every field is fixed, so the bytes
 * are byte-identical on every run: no creation timestamp, no machine identity,
 * and nothing derived from the image being exported.
 */

/** ICC v2 fixed-point: s15Fixed16Number has 16 fractional bits. */
const FIXED_16_SCALE = 65_536;
const HEADER_BYTES = 128;
const TAG_ENTRY_BYTES = 12;
const TRC_SAMPLE_COUNT = 1_024;
const TRC_SAMPLE_MAX = 65_535;

const PROFILE_DESCRIPTION = 'sRGB IEC61966-2.1';
const PROFILE_COPYRIGHT = 'Public Domain';

/**
 * The profile connection space illuminant, fixed by the ICC specification at
 * D50. `0.9642 / 1.0 / 0.8249` are the exact decimals whose s15Fixed16 encoding
 * is the canonical `F6D6 / 10000 / D32D`.
 */
const D50_WHITE_POINT = [0.9642, 1.0, 0.8249] as const;

/**
 * sRGB primaries already chromatically adapted from D65 to the D50 connection
 * space, matching the reference sRGB IEC61966-2.1 profile's rXYZ/gXYZ/bXYZ.
 */
const RED_PRIMARY = [0.43607, 0.22249, 0.01392] as const;
const GREEN_PRIMARY = [0.38515, 0.71687, 0.09708] as const;
const BLUE_PRIMARY = [0.14307, 0.06061, 0.71410] as const;

/** Bradford chromatic-adaptation matrix, D65 → D50, in row-major order. */
const BRADFORD_D65_TO_D50 = [
  1.04788, 0.02292, -0.05022,
  0.02959, 0.99048, -0.01707,
  -0.00925, 0.01508, 0.75168,
] as const;

const textEncoder = new TextEncoder();

interface ProfileTag {
  data: Uint8Array;
  signature: string;
}

function ascii(value: string): Uint8Array {
  return textEncoder.encode(value);
}

function writeSignature(view: DataView, offset: number, signature: string): void {
  const bytes = ascii(signature);
  if (bytes.byteLength !== 4) {
    throw new Error('ICC signatures are exactly four bytes.');
  }
  for (let index = 0; index < 4; index += 1) {
    view.setUint8(offset + index, bytes[index] ?? 0);
  }
}

function setFixed16(view: DataView, offset: number, value: number): void {
  view.setInt32(offset, Math.round(value * FIXED_16_SCALE), false);
}

/** `XYZType`: signature, four reserved bytes, then three s15Fixed16 components. */
function xyzTag(xyz: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(20);
  const view = new DataView(bytes.buffer);
  writeSignature(view, 0, 'XYZ ');
  for (let index = 0; index < 3; index += 1) {
    setFixed16(view, 8 + index * 4, xyz[index] ?? 0);
  }
  return bytes;
}

/** `s15Fixed16ArrayType`, used for the chromatic-adaptation (`chad`) matrix. */
function fixed16ArrayTag(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(8 + values.length * 4);
  const view = new DataView(bytes.buffer);
  writeSignature(view, 0, 'sf32');
  values.forEach((value, index) => setFixed16(view, 8 + index * 4, value));
  return bytes;
}

/**
 * `curveType` sampled from the exact sRGB transfer function. An ICC tone curve
 * maps a device value to linear light, so the samples are the sRGB→linear
 * direction; the three channels share one identical curve.
 */
function toneCurveTag(toLinear: (encoded: number) => number): Uint8Array {
  const bytes = new Uint8Array(12 + TRC_SAMPLE_COUNT * 2);
  const view = new DataView(bytes.buffer);
  writeSignature(view, 0, 'curv');
  view.setUint32(8, TRC_SAMPLE_COUNT, false);

  for (let index = 0; index < TRC_SAMPLE_COUNT; index += 1) {
    const linear = Math.min(1, Math.max(0, toLinear(index / (TRC_SAMPLE_COUNT - 1))));
    view.setUint16(12 + index * 2, Math.round(linear * TRC_SAMPLE_MAX), false);
  }

  return bytes;
}

/**
 * `textDescriptionType` — the ICC v2 spelling of a profile name. The Unicode and
 * ScriptCode blocks are present but empty, which readers treat as "ASCII only".
 */
function textDescriptionTag(value: string): Uint8Array {
  const text = ascii(value);
  const asciiCount = text.byteLength + 1;
  const bytes = new Uint8Array(12 + asciiCount + 4 + 4 + 2 + 1 + 67);
  const view = new DataView(bytes.buffer);
  writeSignature(view, 0, 'desc');
  view.setUint32(8, asciiCount, false);
  bytes.set(text, 12);
  return bytes;
}

/** `textType`: signature, four reserved bytes, then a null-terminated string. */
function textTag(value: string): Uint8Array {
  const text = ascii(value);
  const bytes = new Uint8Array(8 + text.byteLength + 1);
  const view = new DataView(bytes.buffer);
  writeSignature(view, 0, 'text');
  bytes.set(text, 8);
  return bytes;
}

function align4(offset: number): number {
  return offset % 4 === 0 ? offset : offset + (4 - (offset % 4));
}

/** What distinguishes one matrix-TRC RGB profile from another; everything else in the profile is fixed. */
export interface MatrixTrcProfileSpec {
  description: string;
  /** Primaries as XYZ, already adapted to the D50 connection space. */
  red: readonly number[];
  green: readonly number[];
  blue: readonly number[];
  /** The encoded-to-linear transfer function, on 0..1. */
  toLinear: (encoded: number) => number;
}

/** Adapts a D65 XYZ colour to the D50 connection space with the same Bradford matrix the profile declares. */
export function adaptD65ToD50(xyz: readonly number[]): [number, number, number] {
  const m = BRADFORD_D65_TO_D50;
  const [x = 0, y = 0, z = 0] = xyz;
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}

/** Builds a D65 RGB working-space profile in the same fixed, reproducible shape as the sRGB one. */
export function buildMatrixTrcIccProfile(spec: MatrixTrcProfileSpec): Uint8Array {
  const toneCurve = toneCurveTag(spec.toLinear);
  // rTRC/gTRC/bTRC are byte-identical, so they share a single tag element —
  // explicitly permitted by ICC and what every reference profile does.
  const tags: ProfileTag[] = [
    { data: toneCurve, signature: 'bTRC' },
    { data: xyzTag(spec.blue), signature: 'bXYZ' },
    { data: fixed16ArrayTag(BRADFORD_D65_TO_D50), signature: 'chad' },
    { data: textTag(PROFILE_COPYRIGHT), signature: 'cprt' },
    { data: textDescriptionTag(spec.description), signature: 'desc' },
    { data: toneCurve, signature: 'gTRC' },
    { data: xyzTag(spec.green), signature: 'gXYZ' },
    { data: toneCurve, signature: 'rTRC' },
    { data: xyzTag(spec.red), signature: 'rXYZ' },
    { data: xyzTag(D50_WHITE_POINT), signature: 'wtpt' },
  ].sort((left, right) => (left.signature < right.signature ? -1 : left.signature > right.signature ? 1 : 0));

  // Lay every distinct tag element out once, four-byte aligned, after the
  // header and tag table. Shared elements resolve to the same offset.
  const placements = new Map<Uint8Array, { offset: number; size: number }>();
  let dataOffset = align4(HEADER_BYTES + 4 + tags.length * TAG_ENTRY_BYTES);

  for (const tag of tags) {
    if (placements.has(tag.data)) {
      continue;
    }
    placements.set(tag.data, { offset: dataOffset, size: tag.data.byteLength });
    dataOffset = align4(dataOffset + tag.data.byteLength);
  }

  const profile = new Uint8Array(dataOffset);
  const view = new DataView(profile.buffer);

  // Header. Every unset field is deliberately zero: no CMM preference, no
  // platform, no device manufacturer/model, no creator, no profile ID hash.
  view.setUint32(0, profile.byteLength, false);
  view.setUint32(8, 0x0210_0000, false); // ICC version 2.1.0
  writeSignature(view, 12, 'mntr');
  writeSignature(view, 16, 'RGB ');
  writeSignature(view, 20, 'XYZ ');
  // Creation date/time, fixed so exports stay byte-reproducible.
  view.setUint16(24, 2026, false);
  view.setUint16(26, 1, false);
  view.setUint16(28, 1, false);
  writeSignature(view, 36, 'acsp');
  view.setUint32(64, 0, false); // Rendering intent: perceptual.
  for (let index = 0; index < 3; index += 1) {
    setFixed16(view, 68 + index * 4, D50_WHITE_POINT[index] ?? 0);
  }

  // Tag table.
  view.setUint32(HEADER_BYTES, tags.length, false);
  tags.forEach((tag, index) => {
    const entry = HEADER_BYTES + 4 + index * TAG_ENTRY_BYTES;
    const placement = placements.get(tag.data);
    if (!placement) {
      throw new Error('ICC tag element was not laid out.');
    }
    writeSignature(view, entry, tag.signature);
    view.setUint32(entry + 4, placement.offset, false);
    view.setUint32(entry + 8, placement.size, false);
  });

  for (const [data, placement] of placements) {
    profile.set(data, placement.offset);
  }

  return profile;
}

let cachedProfile: Uint8Array | null = null;

/**
 * The shared sRGB ICC profile bytes. Callers must not mutate the returned view;
 * writers copy it into their own output buffer.
 */
export function srgbIccProfile(): Uint8Array {
  cachedProfile ??= buildMatrixTrcIccProfile({
    description: PROFILE_DESCRIPTION, red: RED_PRIMARY, green: GREEN_PRIMARY, blue: BLUE_PRIMARY, toLinear: srgbToLinearChannel,
  });
  return cachedProfile;
}
