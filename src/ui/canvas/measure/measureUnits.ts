/** The units a person may tell the Measure tool a real length in. */
export type LengthUnit = 'cm' | 'mm' | 'm' | 'in' | 'ft';

export const LENGTH_UNITS: readonly LengthUnit[] = ['cm', 'mm', 'm', 'in', 'ft'];

export interface RealLength {
  readonly value: number;
  readonly unit: LengthUnit;
}

const UNIT_WORDS: Readonly<Record<string, LengthUnit>> = {
  cm: 'cm', centimeter: 'cm', centimeters: 'cm', centimetre: 'cm', centimetres: 'cm', zentimeter: 'cm',
  mm: 'mm', millimeter: 'mm', millimeters: 'mm', millimetre: 'mm', millimetres: 'mm',
  m: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm',
  in: 'in', inch: 'in', inches: 'in', '"': 'in', '″': 'in', zoll: 'in',
  ft: 'ft', foot: 'ft', feet: 'ft', "'": 'ft', '′': 'ft', fuss: 'ft', fuß: 'ft',
};

const VULGAR: Readonly<Record<string, number>> = {
  '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅓': 1 / 3, '⅔': 2 / 3,
};

/** Parses one slash-fraction or vulgar-fraction token ("1/2", "½"), or null. */
function parseFractionToken(part: string): number | null {
  const vulgar = VULGAR[part];
  if (vulgar !== undefined) return vulgar;
  const fraction = /^(\d+)\/(\d+)$/u.exec(part);
  if (!fraction) return null;
  const below = Number(fraction[2]);
  return below > 0 ? Number(fraction[1]) / below : null;
}

/**
 * Parses one scalar length: a single number ("60", "61,5", ".5"), a single fraction ("3/8", "½"),
 * or one non-negative integer followed by one fraction ("24 1/2", "24-1/2", "24½").
 * Multi-number typos ("1 200", "24 30") and stacked fractions ("1/2 1/4") are refused.
 */
function parseNumericParts(text: string, allowZero = false): number | null {
  const normalized = text
    .trim()
    .replace(/(\d)-(\d+\/\d+)/gu, '$1 $2')
    .replace(/(\d)\s*([½¼¾⅛⅜⅝⅞⅓⅔])/gu, '$1 $2');
  if (!normalized) return null;
  const parts = normalized.split(/\s+/u);
  let value: number;
  if (parts.length === 1) {
    const only = parts[0]!;
    const frac = parseFractionToken(only);
    if (frac !== null) {
      value = frac;
    } else if (/^\d+(?:[.,]\d+)?$|^[.,]\d+$/u.test(only)) {
      value = Number(only.replace(',', '.'));
    } else {
      return null;
    }
  } else if (parts.length === 2) {
    const [wholePart, fracPart] = parts as [string, string];
    const frac = parseFractionToken(fracPart);
    if (!/^\d+$/u.test(wholePart) || frac === null) return null;
    value = Number(wholePart) + frac;
  } else {
    return null;
  }
  return Number.isFinite(value) && (allowZero ? value >= 0 : value > 0) ? value : null;
}

/**
 * A length as people type it: "60", "60 cm", "61,5 cm", "24 1/2 in", "24-1/2 in", "24½\"", "2 ft 6 in", "2' 6\"", "7' 0\"".
 * A comma is a decimal mark (nobody types thousands into a box that measures one edge).
 * Null for anything that is not one positive length.
 */
export function parseRealLength(text: string, fallbackUnit: LengthUnit): RealLength | null {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return null;

  // Compound feet and inches: "2' 6\"", "2'6\"", "2 ft 6 1/2 in", "2 ft 0 in", "7' 0\"".
  const feetInches = /^(\d+(?:[.,]\d+)?)\s*(?:ft|feet|foot|'|′)\.?\s*(.+?)\s*(?:in|inch|inches|"|″|zoll)?\.?$/u.exec(trimmed);
  if (feetInches && /[0-9½¼¾⅛⅜⅝⅞⅓⅔]/u.test(feetInches[2]!)) {
    const feet = Number(feetInches[1]!.replace(',', '.'));
    const inches = parseNumericParts(feetInches[2]!, true);
    if (Number.isFinite(feet) && feet >= 0 && inches !== null) {
      const totalFeet = feet + inches / 12;
      if (totalFeet > 0) return { value: totalFeet, unit: 'ft' };
    }
  }

  let rest = trimmed;
  const unitMatch = /\s*([a-zß]+|["″'′])\.?$/u.exec(rest);
  let unit = fallbackUnit;
  if (unitMatch) {
    const named = UNIT_WORDS[unitMatch[1]!];
    if (!named) return null;
    unit = named;
    rest = rest.slice(0, unitMatch.index).trim();
  }
  const value = parseNumericParts(rest);
  return value !== null ? { value, unit } : null;
}

/** The decimal mark of the person's language: "61,5 cm" in German, "61.5 cm" in English. */
function decimalMark(locale: string | undefined): string {
  return (1.5).toLocaleString(locale).includes(',') ? ',' : '.';
}

function decimals(value: number, places: number, locale: string | undefined): string {
  // Only the zeros after the decimal mark go: 210 stays 210, 61.50 becomes 61.5.
  const fixed = value.toFixed(places);
  const rounded = fixed.includes('.') ? fixed.replace(/\.?0+$/u, '') : fixed;
  return rounded.replace('.', decimalMark(locale));
}

/** Inches as people write them: whole inches and the nearest eighth, "24 1/2 in"; 1/8 is as fine as a tape reads. */
function inchesText(inches: number): string {
  const eighths = Math.round(inches * 8);
  if (eighths === 0 && inches > 0) return '1/8';
  const whole = Math.floor(eighths / 8);
  let part = eighths % 8, below = 8;
  while (part > 0 && part % 2 === 0) { part /= 2; below /= 2; }
  if (part === 0) return `${whole}`;
  return whole === 0 ? `${part}/${below}` : `${whole} ${part}/${below}`;
}

/** A length for the screen and for a size line, in the unit it was given in. */
export function formatRealLength({ unit, value }: RealLength, locale?: string): string {
  switch (unit) {
    case 'in': return `${inchesText(value)} in`;
    case 'ft': {
      const rawInches = value * 12;
      const eighths = Math.round(rawInches * 8);
      if (eighths === 0 && rawInches > 0) return '1/8 in';
      const inches = eighths / 8;
      const feet = Math.floor(inches / 12);
      const left = inches - feet * 12;
      return left === 0 ? `${feet} ft` : feet === 0 ? `${inchesText(left)} in` : `${feet} ft ${inchesText(left)} in`;
    }
    case 'mm': return value < 10 ? `${decimals(value, 1, locale)} mm` : `${Math.round(value)} mm`;
    case 'm': return `${decimals(value, 2, locale)} m`;
    case 'cm': return `${decimals(value, value >= 100 ? 0 : 1, locale)} cm`;
  }
}

export function formatPixelLength(pixels: number, locale?: string): string {
  return `${Math.round(pixels).toLocaleString(locale)} px`;
}

export function isPixelLengthLabel(label: string): boolean {
  return /^[\d\s.,\u00a0\u202f]+\s*px$/iu.test(label.trim());
}

/** How long a line is in pixels, and its angle in degrees as a person reads it: 0 is level, up is positive. */
export function lineLengthAndAngle(start: { x: number; y: number }, end: { x: number; y: number }): { pixels: number; degrees: number } {
  const dx = end.x - start.x, dy = end.y - start.y;
  const degrees = Math.round(-Math.atan2(dy, dx) * 1800 / Math.PI) / 10;
  return { pixels: Math.hypot(dx, dy), degrees: degrees === -180 ? 180 : degrees || 0 };
}
