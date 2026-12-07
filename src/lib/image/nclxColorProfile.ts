/**
 * HEIC files may describe their colour with an `nclx` box (code points from ITU-T H.273) instead
 * of an ICC profile. The decoder returns pixels still in that space, so a wide-gamut `nclx` is
 * turned into an equivalent ICC profile here and then handled exactly like an embedded one.
 *
 * Only the standard-dynamic-range wide gamuts are mapped: Display P3 and BT.2020 primaries with the
 * sRGB or BT.709 transfer curve. Everything else (sRGB/BT.709 primaries, unspecified values, PQ and
 * HLG) returns null and is read as before.
 */
import { srgbToLinearChannel } from '@/lib/color/color';
import { adaptD65ToD50, buildMatrixTrcIccProfile } from '@/lib/export/srgbProfile';

export interface NclxColor {
  colorPrimaries: number;
  transferCharacteristics: number;
}

type Chromaticities = readonly [rx: number, ry: number, gx: number, gy: number, bx: number, by: number];

/** H.273 colour primaries. Both use the D65 white point. */
const PRIMARIES: Readonly<Record<number, { name: string; xy: Chromaticities }>> = {
  9: { name: 'BT.2020', xy: [0.708, 0.292, 0.17, 0.797, 0.131, 0.046] },
  12: { name: 'Display P3', xy: [0.68, 0.32, 0.265, 0.69, 0.15, 0.06] },
};
const D65_XY = [0.3127, 0.329] as const;

/** BT.709 / BT.601 / BT.2020 share this camera curve. */
function bt709ToLinear(encoded: number): number {
  return encoded < 0.081 ? encoded / 4.5 : ((encoded + 0.099) / 1.099) ** (1 / 0.45);
}

/** H.273 transfer characteristics that are ordinary SDR curves. */
function transferFor(code: number): { suffix: string; toLinear: (encoded: number) => number } | null {
  if (code === 13) return { suffix: '', toLinear: srgbToLinearChannel };
  if (code === 1 || code === 6 || code === 14 || code === 15) return { suffix: ' (BT.709 curve)', toLinear: bt709ToLinear };
  return null;
}

function xyToXyz(x: number, y: number): [number, number, number] {
  return [x / y, 1, (1 - x - y) / y];
}

/** The XYZ (D65) of each primary, scaled so that equal RGB makes the D65 white. */
function primariesToXyz(xy: Chromaticities): [number, number, number][] {
  const columns = [xyToXyz(xy[0], xy[1]), xyToXyz(xy[2], xy[3]), xyToXyz(xy[4], xy[5])] as const;
  const [r, g, b] = columns;
  const white = xyToXyz(D65_XY[0], D65_XY[1]);
  // Solve columns · scale = white (Cramer's rule on the 3×3 whose columns are the primaries).
  const det = (a: readonly number[], c: readonly number[], d: readonly number[]) =>
    a[0]! * (c[1]! * d[2]! - c[2]! * d[1]!) - c[0]! * (a[1]! * d[2]! - a[2]! * d[1]!) + d[0]! * (a[1]! * c[2]! - a[2]! * c[1]!);
  const whole = det(r, g, b);
  const scale = [det(white, g, b) / whole, det(r, white, b) / whole, det(r, g, white) / whole];
  return columns.map((column, index) => column.map(value => value * scale[index]!) as [number, number, number]);
}

const cache = new Map<string, Uint8Array>();

/** An ICC profile equal to a wide-gamut SDR `nclx`, or null when the pixels are read as sRGB. Callers must not mutate it. */
export function iccProfileForNclx(nclx: NclxColor): Uint8Array | null {
  const primaries = PRIMARIES[nclx.colorPrimaries];
  const transfer = transferFor(nclx.transferCharacteristics);
  if (!primaries || !transfer) return null;
  const key = `${String(nclx.colorPrimaries)}/${transfer.suffix}`;
  let profile = cache.get(key);
  if (!profile) {
    const [red, green, blue] = primariesToXyz(primaries.xy).map(adaptD65ToD50);
    profile = buildMatrixTrcIccProfile({
      description: primaries.name + transfer.suffix, red: red!, green: green!, blue: blue!, toLinear: transfer.toLinear,
    });
    cache.set(key, profile);
  }
  return profile;
}
