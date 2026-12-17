/**
 * Test-only writer of small synthetic DNGs: one uncompressed 16-bit little-endian CFA image in IFD0 (RGGB Bayer),
 * with `CFAPattern`, `BlackLevel`, `WhiteLevel`, `AsShotNeutral` and a `ColorMatrix1` equal to XYZ -> linear sRGB,
 * so the camera space is linear sRGB and a decoder that applies the matrix and the as-shot white balance gives back
 * the patch colours written. Used by the RAW tests in the browser and CLI routes; never imported by product code.
 */

/** XYZ (D65) to linear sRGB: the inverse of the sRGB primaries matrix the decoder uses. */
const XYZ_TO_SRGB = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
];

export interface SyntheticDngOptions {
  /** Patches as sRGB 8-bit colours, laid out in a grid of `columns` across. */
  readonly patches: readonly (readonly [number, number, number])[];
  readonly columns: number;
  /** Side of one square patch in sensor pixels (even, so each patch holds whole Bayer quads). */
  readonly patchSize: number;
  /** EXIF orientation 1-8 (default 1). */
  readonly orientation?: number;
  /** As-shot neutral (camera RGB of a white object), green 1. Default [0.5, 1, 0.8]. */
  readonly asShotNeutral?: readonly [number, number, number];
  readonly blackLevel?: number;
  readonly whiteLevel?: number;
  /** DNG ActiveArea [top, left, bottom, right] in sensor pixels; the decoded image is that rectangle. */
  readonly activeArea?: readonly [number, number, number, number];
}

export const srgbToLinear = (value: number): number => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

interface Entry { tag: number; type: number; count: number; value: Uint8Array }

const SHORT = 3, LONG = 4, BYTE = 1, ASCII = 2, RATIONAL = 5, SRATIONAL = 10;

function le(type: number, values: readonly number[]): Uint8Array {
  const size = type === SHORT ? 2 : type === LONG ? 4 : type === RATIONAL || type === SRATIONAL ? 8 : 1;
  const out = new Uint8Array(values.length * size);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => {
    if (type === SHORT) view.setUint16(i * 2, value, true);
    else if (type === LONG) view.setUint32(i * 4, value, true);
    else if (type === RATIONAL || type === SRATIONAL) {
      const denominator = 1_000_000;
      const numerator = Math.round(value * denominator);
      if (type === SRATIONAL) view.setInt32(i * 8, numerator, true); else view.setUint32(i * 8, numerator, true);
      view.setUint32(i * 8 + 4, denominator, true);
    } else out[i] = value;
  });
  return out;
}

const entry = (tag: number, type: number, values: readonly number[]): Entry => ({ tag, type, count: values.length, value: le(type, values) });
const ascii = (tag: number, text: string): Entry => {
  const value = new TextEncoder().encode(text + '\0');
  return { tag, type: ASCII, count: value.length, value };
};

/** The DNG bytes and the sensor size (before orientation). */
export function writeSyntheticDng(options: SyntheticDngOptions): { bytes: Uint8Array; width: number; height: number } {
  const { patches, columns, patchSize } = options;
  const rows = Math.ceil(patches.length / columns);
  const width = columns * patchSize;
  const height = rows * patchSize;
  const black = options.blackLevel ?? 256;
  const white = options.whiteLevel ?? 16_383;
  const neutral = options.asShotNeutral ?? [0.5, 1, 0.8];
  const pixels = new Uint8Array(width * height * 2);
  const pixelView = new DataView(pixels.buffer);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const patch = patches[Math.floor(y / patchSize) * columns + Math.floor(x / patchSize)] ?? [0, 0, 0];
      // RGGB: even row R G, odd row G B.
      const colour = (y & 1) === 0 ? ((x & 1) === 0 ? 0 : 1) : ((x & 1) === 0 ? 1 : 2);
      const camera = srgbToLinear(patch[colour]!) * neutral[colour]!;
      pixelView.setUint16((y * width + x) * 2, Math.round(black + Math.min(1, camera) * (white - black)), true);
    }
  }
  const entries: Entry[] = [
    entry(254, LONG, [0]),
    entry(256, LONG, [width]),
    entry(257, LONG, [height]),
    entry(258, SHORT, [16]),
    entry(259, SHORT, [1]),
    entry(262, SHORT, [32803]),
    ascii(271, 'Synthetic'),
    ascii(272, 'Patch DNG'),
    entry(273, LONG, [0]), // patched below
    entry(274, SHORT, [options.orientation ?? 1]),
    entry(277, SHORT, [1]),
    entry(278, LONG, [height]),
    entry(279, LONG, [pixels.length]),
    entry(33421, SHORT, [2, 2]),
    entry(33422, BYTE, [0, 1, 1, 2]),
    entry(50706, BYTE, [1, 4, 0, 0]),
    ascii(50708, 'Synthetic Patch DNG'),
    entry(50714, LONG, [black]),
    entry(50717, LONG, [white]),
    entry(50721, SRATIONAL, XYZ_TO_SRGB.flat()),
    entry(50728, RATIONAL, [...neutral]),
    ...(options.activeArea ? [entry(50829, LONG, [...options.activeArea])] : []),
  ];
  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = 8 + ifdSize;
  const placed = entries.map(item => {
    if (item.value.length <= 4) return { item, at: -1 };
    const at = extra;
    extra += item.value.length + (item.value.length & 1);
    return { item, at };
  });
  const dataAt = extra;
  const out = new Uint8Array(dataAt + pixels.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  placed.forEach(({ item, at }, index) => {
    const base = 10 + index * 12;
    view.setUint16(base, item.tag, true);
    view.setUint16(base + 2, item.type, true);
    view.setUint32(base + 4, item.count, true);
    if (item.tag === 273) view.setUint32(base + 8, dataAt, true);
    else if (at < 0) out.set(item.value, base + 8);
    else { view.setUint32(base + 8, at, true); out.set(item.value, at); }
  });
  out.set(pixels, dataAt);
  return { bytes: out, width, height };
}
