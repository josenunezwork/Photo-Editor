/**
 * Physical pixel-density helpers shared by the flat export writers (PDF, TIFF,
 * BMP, PNG, JPEG) and the import-side density probe.
 *
 * One inch is exactly 0.0254 m, so every conversion here is derived from that
 * constant rather than from a rounded 39.37 pixels-per-inch approximation.
 * `Document.dpi` is the single authoring value; each container then spells the
 * same density in its own units.
 */

/** The density assumed when a document or file declares none: 1 px = 1 pt. */
export const DEFAULT_EXPORT_DPI = 72;

/**
 * Accepted authoring range. The lower bound keeps a page from growing past any
 * sane media size; the upper bound keeps drum-scanner densities usable while
 * still fitting a TIFF RATIONAL numerator after the fixed-point scale below.
 */
export const MIN_IMAGE_DPI = 1;
export const MAX_IMAGE_DPI = 30_000;

const METERS_PER_INCH = 0.0254;
const CENTIMETERS_PER_INCH = 2.54;

/**
 * Fixed-point scale used when a density is not a whole number of dots per inch
 * (`96.25` becomes `962500 / 10000`). Four decimal places outlive every density
 * a scanner or camera reports and keep `MAX_IMAGE_DPI * SCALE` inside uint32.
 */
const RATIONAL_SCALE = 10_000;

/**
 * Narrow an untrusted density to a usable dots-per-inch value. Anything absent,
 * non-finite, or outside the supported range yields `null` so callers fall back
 * to their documented default instead of writing a nonsense tag.
 */
export function normalizeImageDpi(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }

  if (value < MIN_IMAGE_DPI || value > MAX_IMAGE_DPI) {
    return null;
  }

  return value;
}

/** BMP `biXPelsPerMeter` / PNG `pHYs` unit 1. Rounds to the nearest whole pixel. */
export function pixelsPerMeterFromDpi(dpi: number): number {
  return Math.round(dpi / METERS_PER_INCH);
}

/**
 * Inverse of {@link pixelsPerMeterFromDpi}, narrowed through
 * {@link normalizeImageDpi}. Whole pixels-per-metre cannot represent the common
 * densities exactly (72 dpi is 2834.65 px/m), so a value within half a pixel per
 * metre of a whole dpi is reported as that whole dpi — otherwise every BMP/PNG
 * round trip would drift a document from 72 to 72.009 dpi.
 */
export function dpiFromPixelsPerMeter(pixelsPerMeter: number): number | null {
  if (!Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0) {
    return null;
  }

  const dpi = pixelsPerMeter * METERS_PER_INCH;
  const whole = Math.round(dpi);
  if (whole >= MIN_IMAGE_DPI && pixelsPerMeterFromDpi(whole) === Math.round(pixelsPerMeter)) {
    return normalizeImageDpi(whole);
  }

  return normalizeImageDpi(roundDensity(dpi));
}

/** JFIF density unit 2 (dots per centimetre) and TIFF `ResolutionUnit` 3. */
export function dpiFromPixelsPerCentimeter(pixelsPerCentimeter: number): number | null {
  if (!Number.isFinite(pixelsPerCentimeter) || pixelsPerCentimeter <= 0) {
    return null;
  }

  return normalizeImageDpi(roundDensity(pixelsPerCentimeter * CENTIMETERS_PER_INCH));
}

/**
 * Exact numerator/denominator for a TIFF `XResolution`/`YResolution` RATIONAL.
 * Whole densities stay `n / 1` so the common 72/300/600 cases read cleanly in a
 * tag dump.
 */
export function imageDpiRational(dpi: number): { denominator: number; numerator: number } {
  if (Number.isInteger(dpi)) {
    return { denominator: 1, numerator: dpi };
  }

  return { denominator: RATIONAL_SCALE, numerator: Math.round(dpi * RATIONAL_SCALE) };
}

/**
 * Collapse floating-point conversion noise (a 2835 px/m BMP is 72.0090 dpi, not
 * 72.00900000000001) to the same four decimals the RATIONAL scale can express.
 */
function roundDensity(dpi: number): number {
  return Math.round(dpi * RATIONAL_SCALE) / RATIONAL_SCALE;
}

/** At every quality: lossy encoders crop past it without saying so, and lossless files past it do not open everywhere. */
export const MAX_WEBP_DIMENSION = 16_383;

/** Accepted export scale bounds shared by quick presets and the export dialog workspace. */
export const MIN_EXPORT_SCALE = 0.01;
export const MAX_EXPORT_SCALE = 8;

export function clampExportScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    return 1;
  }

  return Math.min(MAX_EXPORT_SCALE, Math.max(MIN_EXPORT_SCALE, Math.round(scale * 10_000) / 10_000));
}
