export type LengthUnit = 'cm' | 'mm' | 'm' | 'in' | 'ft';
export interface RealLength { readonly value: number; readonly unit: LengthUnit }

const UNIT_WORDS: Readonly<Record<string, LengthUnit>> = {
  cm: 'cm', centimeter: 'cm', centimeters: 'cm', centimetre: 'cm', centimetres: 'cm', zentimeter: 'cm',
  mm: 'mm', millimeter: 'mm', millimeters: 'mm', millimetre: 'mm', millimetres: 'mm',
  m: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm',
  in: 'in', inch: 'in', inches: 'in', '"': 'in', '″': 'in', zoll: 'in',
  ft: 'ft', foot: 'ft', feet: 'ft', "'": 'ft', '′': 'ft', fuss: 'ft', fuß: 'ft',
};
const VULGAR: Readonly<Record<string, number>> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅓': 1 / 3, '⅔': 2 / 3 };

function parseFraction(part: string): number | null {
  if (VULGAR[part] !== undefined) return VULGAR[part]!;
  const m = /^(\d+)\/(\d+)$/u.exec(part);
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}

function parseNumber(text: string, allowZero = false): number | null {
  const parts = text.trim().replace(/(\d)-(\d+\/\d+)/gu, '$1 $2').replace(/(\d)\s*([½¼¾⅛⅜⅝⅞⅓⅔])/gu, '$1 $2').split(/\s+/u).filter(Boolean);
  let value: number | null = null;
  if (parts.length === 1) value = parseFraction(parts[0]!) ?? (/^\d+(?:[.,]\d+)?$|^[.,]\d+$/u.test(parts[0]!) ? Number(parts[0]!.replace(',', '.')) : null);
  else if (parts.length === 2 && /^\d+$/u.test(parts[0]!)) { const f = parseFraction(parts[1]!); if (f !== null) value = Number(parts[0]) + f; }
  return value !== null && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0) ? value : null;
}

/** Parses real lengths as people type them ("60 cm", "61,5 cm", "24 1/2 in", "24½\"", "7' 0\""). */
export function parseRealLength(text: string, fallbackUnit: LengthUnit): RealLength | null {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  const ftIn = /^(\d+(?:[.,]\d+)?)\s*(?:ft|feet|foot|'|′)\.?\s*(.+?)\s*(?:in|inch|inches|"|″|zoll)?\.?$/u.exec(s);
  if (ftIn && /[0-9½¼¾⅛⅜⅝⅞⅓⅔]/u.test(ftIn[2]!)) {
    const feet = Number(ftIn[1]!.replace(',', '.')), inches = parseNumber(ftIn[2]!, true);
    if (Number.isFinite(feet) && feet >= 0 && inches !== null && feet + inches / 12 > 0) return { value: feet + inches / 12, unit: 'ft' };
  }
  const u = /\s*([a-zß]+|["″'′])\.?$/u.exec(s);
  const unit = u ? UNIT_WORDS[u[1]!] : fallbackUnit;
  const value = unit ? parseNumber(u ? s.slice(0, u.index) : s) : null;
  return unit && value !== null ? { value, unit } : null;
}

const decimals = (v: number, p: number, locale?: string) => {
  const f = v.toFixed(p), clean = f.includes('.') ? f.replace(/\.?0+$/u, '') : f;
  return (1.5).toLocaleString(locale).includes(',') ? clean.replace('.', ',') : clean;
};

function inchesText(inches: number): string {
  const e = Math.round(inches * 8);
  if (e === 0 && inches > 0) return '1/8';
  const whole = Math.floor(e / 8);
  let part = e % 8, below = 8;
  while (part > 0 && part % 2 === 0) { part /= 2; below /= 2; }
  return part === 0 ? `${whole}` : whole === 0 ? `${part}/${below}` : `${whole} ${part}/${below}`;
}

export function formatRealLength({ unit, value }: RealLength, locale?: string): string {
  if (unit === 'in') return `${inchesText(value)} in`;
  if (unit === 'ft') {
    const e = Math.round(value * 96);
    if (e === 0 && value > 0) return '1/8 in';
    const inches = e / 8, ft = Math.floor(inches / 12), left = inches - ft * 12;
    return left === 0 ? `${ft} ft` : ft === 0 ? `${inchesText(left)} in` : `${ft} ft ${inchesText(left)} in`;
  }
  if (unit === 'mm') return value < 10 ? `${decimals(value, 1, locale)} mm` : `${Math.round(value)} mm`;
  return unit === 'm' ? `${decimals(value, 2, locale)} m` : `${decimals(value, value >= 100 ? 0 : 1, locale)} cm`;
}

export const formatPixelLength = (pixels: number, locale?: string) => `${Math.round(pixels).toLocaleString(locale)} px`;
export const isPixelLengthLabel = (label: string) => /^[\d\s.,\u00a0\u202f]+\s*px$/iu.test(label.trim());
export function lineLengthAndAngle(start: { x: number; y: number }, end: { x: number; y: number }): { pixels: number; degrees: number } {
  const dx = end.x - start.x, dy = end.y - start.y, deg = Math.round((-Math.atan2(dy, dx) * 1800) / Math.PI) / 10;
  return { pixels: Math.hypot(dx, dy), degrees: deg === -180 ? 180 : deg || 0 };
}
