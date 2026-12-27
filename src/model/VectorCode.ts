import { normalizeHexColor } from '@/lib/color/color';
import { isRecord } from '@/lib/guards';

export type VectorCodeKind = 'qr' | 'ean13' | 'upca' | 'code128';
export type QrContentType = 'url' | 'text' | 'wifi' | 'contact' | 'email' | 'phone';
export type QrDotStyle = 'square' | 'round';
export type QrEyeStyle = 'square' | 'rounded' | 'circle';

/** The picture in the middle of a QR code. */
export interface VectorCodeLogo {
  dataUrl: string;
  /** Width over height. */
  ratio: number;
}

/** What a QR code or barcode holds and how it looks. It is kept with the shapes, so that it can be changed later. */
export interface VectorCodeSpec {
  kind: VectorCodeKind;
  /** The words by the name of their field: `url`, `ssid`, `password`; a barcode has only `value`. */
  fields: Record<string, string>;
  foreground: string;
  background: string;
  /** Off: the photo shows between the dots. */
  backgroundEnabled: boolean;
  /** These four are a QR code's own. */
  qrType?: QrContentType;
  dotStyle?: QrDotStyle;
  eyeStyle?: QrEyeStyle;
  logo?: VectorCodeLogo;
}

/** The shape behind a code, and the one that shows where it stands: the corner marks of a QR code, the bars of a barcode. */
export const CODE_BACK = 'code-back';
export const CODE_FRAME = 'code-frame';

/** Keeps project files small; a logo is made to fit (`readCodeLogo`). */
export const CODE_LOGO_MAX_LENGTH = 260_000;
const MAX_FIELDS = 12;
const MAX_FIELD_LENGTH = 2048;

function oneOf<T extends string>(value: unknown, choices: readonly T[]): T | null {
  return choices.find((choice) => choice === value) ?? null;
}

/** The value, undefined where there is none, or null where it is not one of the choices. */
function optional<T extends string>(value: unknown, choices: readonly T[]): T | null | undefined {
  return value === undefined || value === null ? undefined : oneOf(value, choices);
}

function parseLogo(value: unknown): VectorCodeLogo | null {
  if (!isRecord(value) || typeof value.dataUrl !== 'string' || typeof value.ratio !== 'number') return null;
  const { dataUrl, ratio } = value;
  return dataUrl.startsWith('data:image/png;') && dataUrl.length <= CODE_LOGO_MAX_LENGTH && ratio >= 0.1 && ratio <= 10
    ? { dataUrl, ratio } : null;
}

/** A stored code, or null when any part of it is not as it should be: nothing is guessed or repaired. */
export function parseVectorCode(value: unknown): VectorCodeSpec | null {
  if (!isRecord(value) || !isRecord(value.fields) || typeof value.backgroundEnabled !== 'boolean') return null;
  const kind = oneOf(value.kind, ['qr', 'ean13', 'upca', 'code128']);
  const foreground = typeof value.foreground === 'string' ? normalizeHexColor(value.foreground) : null;
  const background = typeof value.background === 'string' ? normalizeHexColor(value.background) : null;
  const fields = Object.entries(value.fields);
  if (!kind || !foreground || !background || fields.length > MAX_FIELDS) return null;
  if (!fields.every((field): field is [string, string] => typeof field[1] === 'string' && field[1].length <= MAX_FIELD_LENGTH)) return null;

  const qrType = optional(value.qrType, ['url', 'text', 'wifi', 'contact', 'email', 'phone']);
  const dotStyle = optional(value.dotStyle, ['square', 'round']);
  const eyeStyle = optional(value.eyeStyle, ['square', 'rounded', 'circle']);
  const logo = value.logo === undefined || value.logo === null ? undefined : parseLogo(value.logo);
  if (qrType === null || dotStyle === null || eyeStyle === null || logo === null) return null;
  return {
    kind, fields: Object.fromEntries(fields), foreground, background, backgroundEnabled: value.backgroundEnabled,
    ...(qrType ? { qrType } : {}), ...(dotStyle ? { dotStyle } : {}), ...(eyeStyle ? { eyeStyle } : {}), ...(logo ? { logo } : {}),
  };
}

export function cloneVectorCode(code: VectorCodeSpec): VectorCodeSpec {
  return { ...code, fields: { ...code.fields }, ...(code.logo ? { logo: { ...code.logo } } : {}) };
}

/** What a code that a program added is called: it says what the code holds, so that a person sees where it leads. */
export function codeLayerName({ fields }: VectorCodeSpec): string {
  return `QR Code: ${(Object.values(fields)[0] ?? '').trim()}`;
}

/** A layer still named by what its code held follows it; any other name stays. */
export function codeLayerNameAfterEdit(name: string, before: VectorCodeSpec | undefined, after: VectorCodeSpec | undefined): string {
  return before && after?.kind === 'qr' && name === codeLayerName(before) ? codeLayerName(after) : name;
}
