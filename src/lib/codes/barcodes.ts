/**
 * 1D retail/shop barcode encoders (EAN-13, UPC-A, Code 128) and structured QR
 * payload builders (link, text, Wi-Fi, contact, email, phone).
 */
import type { QrContentType, VectorCodeSpec } from '@/model/VectorContent';

// EAN-13 / UPC-A digit encodings (ISO/IEC 15420): 7 modules per digit.
export const EAN_L: readonly string[] = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];
export const EAN_G: readonly string[] = [
  '0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111',
];
export const EAN_R: readonly string[] = [
  '1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100',
];
/** First-digit parity table for EAN-13 left 6 digits (0 = L, 1 = G). */
export const EAN_PARITY: readonly string[] = [
  '000000', '001011', '001101', '001110', '010011',
  '011001', '011100', '010101', '010110', '011010',
];

/**
 * ISO/IEC 15417 Code 128 bar/space width patterns (values 0..105 = 6 widths
 * summing to 11; 106 = Stop = 7 widths summing to 13).
 */
export const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

export interface EncodedBarcode {
  readonly kind: 'ean13' | 'upca' | 'code128';
  /** Module bits ('0' light, '1' dark), excluding quiet zones. */
  readonly bars: string;
  /** Standard quiet zone in modules on left and right. */
  readonly quietLeft: number;
  readonly quietRight: number;
  /** Module indices of guard bars (extended lower for EAN-13 / UPC-A). */
  readonly guardMask: Uint8Array;
  /** Full canonical text with check digit applied (EAN-13 = 13 digits, UPC-A = 12 digits). */
  readonly displayText: string;
  /** Computed check digit/character. */
  readonly checkDigit: string;
  /** Non-null when user entered a full code whose final check digit disagreed with standard. */
  readonly checkDigitWarning: string | null;
}

export function ean13CheckDigit(twelveDigits: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(twelveDigits[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

export function upcaCheckDigit(elevenDigits: string): number {
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    sum += Number(elevenDigits[i]) * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function encodeEan13(raw: string): EncodedBarcode | null {
  const digits = raw.replace(/[\s-]+/g, '');
  if (!/^\d{12,13}$/.test(digits)) return null;
  const body = digits.slice(0, 12);
  const expected = ean13CheckDigit(body);
  const enteredCheck = digits.length === 13 ? Number(digits[12]) : null;
  const checkDigitWarning = enteredCheck !== null && enteredCheck !== expected
    ? `The check digit should be ${expected}, not ${enteredCheck}.`
    : null;
  const full = `${body}${expected}`;
  const parity = EAN_PARITY[Number(full[0])]!;

  let bars = '101';
  for (let i = 0; i < 6; i += 1) {
    const d = Number(full[i + 1]);
    bars += parity[i] === '0' ? EAN_L[d]! : EAN_G[d]!;
  }
  bars += '01010';
  for (let i = 7; i < 13; i += 1) {
    bars += EAN_R[Number(full[i])]!;
  }
  bars += '101';

  const guardMask = new Uint8Array(bars.length);
  for (let i = 0; i < 3; i += 1) guardMask[i] = 1;
  for (let i = 45; i < 50; i += 1) guardMask[i] = 1;
  for (let i = 92; i < 95; i += 1) guardMask[i] = 1;

  return {
    kind: 'ean13',
    bars,
    quietLeft: 11,
    quietRight: 7,
    guardMask,
    displayText: full,
    checkDigit: String(expected),
    checkDigitWarning,
  };
}

export function encodeUpca(raw: string): EncodedBarcode | null {
  const digits = raw.replace(/[\s-]+/g, '');
  if (!/^\d{11,12}$/.test(digits)) return null;
  const body = digits.slice(0, 11);
  const expected = upcaCheckDigit(body);
  const enteredCheck = digits.length === 12 ? Number(digits[11]) : null;
  const checkDigitWarning = enteredCheck !== null && enteredCheck !== expected
    ? `The check digit should be ${expected}, not ${enteredCheck}.`
    : null;
  const full = `${body}${expected}`;

  let bars = '101';
  for (let i = 0; i < 6; i += 1) bars += EAN_L[Number(full[i])]!;
  bars += '01010';
  for (let i = 6; i < 12; i += 1) bars += EAN_R[Number(full[i])]!;
  bars += '101';

  const guardMask = new Uint8Array(bars.length);
  // Start guard + first digit bars, center guard, last digit + end guard extend downward.
  for (let i = 0; i < 10; i += 1) guardMask[i] = 1;
  for (let i = 45; i < 50; i += 1) guardMask[i] = 1;
  for (let i = 85; i < 95; i += 1) guardMask[i] = 1;

  return {
    kind: 'upca',
    bars,
    quietLeft: 9,
    quietRight: 9,
    guardMask,
    displayText: full,
    checkDigit: String(expected),
    checkDigitWarning,
  };
}

function widthsToBars(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    out += (i % 2 === 0 ? '1' : '0').repeat(Number(pattern[i]));
  }
  return out;
}

function digitRunLength(text: string, start: number): number {
  let len = 0;
  while (start + len < text.length) {
    const ch = text.charCodeAt(start + len);
    if (ch < 48 || ch > 57) break;
    len += 1;
  }
  return len;
}

/**
 * Encode printable ASCII (32..126) in Code 128, automatically switching between
 * Code Set B and Code Set C for dense numeric runs.
 */
export function encodeCode128(text: string): EncodedBarcode | null {
  if (text.length === 0 || text.length > 80) return null;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code > 126) return null;
  }

  const values: number[] = [];
  const startDigits = digitRunLength(text, 0);
  let modeC = startDigits >= 4 || (startDigits === text.length && startDigits >= 2 && startDigits % 2 === 0);
  values.push(modeC ? 105 : 104); // Start C or Start B

  let i = 0;
  while (i < text.length) {
    if (modeC) {
      const rem = digitRunLength(text, i);
      if (rem >= 2) {
        values.push(Number(text.slice(i, i + 2)));
        i += 2;
      } else {
        values.push(100); // Switch to Code B
        modeC = false;
      }
    } else {
      const run = digitRunLength(text, i);
      if (run >= 4 && (run % 2 === 0 || i + run < text.length)) {
        if (run % 2 === 1) {
          values.push(text.charCodeAt(i) - 32);
          i += 1;
        }
        values.push(99); // Switch to Code C
        modeC = true;
      } else {
        values.push(text.charCodeAt(i) - 32);
        i += 1;
      }
    }
  }

  let checksum = values[0]!;
  for (let k = 1; k < values.length; k += 1) {
    checksum += k * values[k]!;
  }
  const checkValue = checksum % 103;
  values.push(checkValue, 106); // Check char + Stop

  let bars = '';
  for (const v of values) bars += widthsToBars(CODE128_PATTERNS[v]!);

  return {
    kind: 'code128',
    bars,
    quietLeft: 10,
    quietRight: 10,
    guardMask: new Uint8Array(bars.length),
    displayText: text,
    checkDigit: String(checkValue),
    checkDigitWarning: null,
  };
}

export function encodeBarcode(kind: 'ean13' | 'upca' | 'code128', value: string): EncodedBarcode | null {
  if (kind === 'ean13') return encodeEan13(value);
  if (kind === 'upca') return encodeUpca(value);
  return encodeCode128(value);
}

function escapeWifi(value: string): string {
  return value.replace(/([\\;,"':])/g, '\\$1');
}

function escapeVcard(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

/** Build the standard QR string for any of the six structured QR content kinds. */
export function formatQrPayload(type: QrContentType, fields: Readonly<Record<string, string>>): string {
  const f = (key: string) => (fields[key] ?? '').trim();
  switch (type) {
    case 'url': {
      const raw = f('url');
      if (!raw) return '';
      return /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    }
    case 'text':
      return (fields.text ?? '').trim();
    case 'wifi': {
      const ssid = f('ssid');
      if (!ssid) return '';
      const sec = f('security') || 'WPA';
      const pass = fields.password ?? '';
      const hidden = f('hidden') === 'true';
      const parts = [`WIFI:T:${sec}`, `S:${escapeWifi(ssid)}`];
      if (sec !== 'nopass' && pass.length > 0) parts.push(`P:${escapeWifi(pass)}`);
      if (hidden) parts.push('H:true');
      return `${parts.join(';')};;`;
    }
    case 'contact': {
      const name = f('name');
      const phone = f('phone');
      const email = f('email');
      const org = f('org');
      const url = f('url');
      if (!name && !phone && !email && !org) return '';
      const words = name.split(/\s+/).filter(Boolean);
      const last = words.length > 1 ? words[words.length - 1]! : '';
      const first = words.length > 1 ? words.slice(0, -1).join(' ') : (words[0] ?? '');
      const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
      if (name) {
        lines.push(`N:${escapeVcard(last)};${escapeVcard(first)};;;`);
        lines.push(`FN:${escapeVcard(name)}`);
      }
      if (org) lines.push(`ORG:${escapeVcard(org)}`);
      if (phone) lines.push(`TEL:${phone}`);
      if (email) lines.push(`EMAIL:${email}`);
      if (url) lines.push(`URL:${/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`}`);
      lines.push('END:VCARD');
      return lines.join('\n');
    }
    case 'email': {
      const to = f('to');
      if (!to) return '';
      const subject = f('subject');
      const body = (fields.body ?? '').trim();
      const params: string[] = [];
      if (subject) params.push(`subject=${encodeURIComponent(subject)}`);
      if (body) params.push(`body=${encodeURIComponent(body)}`);
      return params.length > 0 ? `mailto:${to}?${params.join('&')}` : `mailto:${to}`;
    }
    case 'phone': {
      const phone = f('phone').replace(/[^\d+*#,;()-]/g, '');
      return phone ? `tel:${phone}` : '';
    }
  }
}

/** Human-readable default layer name for a code layer. */
export function defaultCodeLayerName(spec: VectorCodeSpec): string {
  if (spec.kind === 'qr') {
    const type = spec.qrType ?? 'url';
    const labelMap: Record<QrContentType, string> = {
      url: 'QR Link',
      text: 'QR Text',
      wifi: 'Wi-Fi QR',
      contact: 'Contact QR',
      email: 'Email QR',
      phone: 'Phone QR',
    };
    const hint = (spec.fields.url || spec.fields.ssid || spec.fields.name || spec.fields.to || spec.fields.phone || spec.fields.text || '').trim();
    const short = hint.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').slice(0, 24);
    return short ? `${labelMap[type]} · ${short}` : labelMap[type];
  }
  const names = { ean13: 'EAN-13', upca: 'UPC-A', code128: 'Code 128' } as const;
  const val = (spec.fields.value ?? '').trim().slice(0, 20);
  return val ? `${names[spec.kind]} · ${val}` : names[spec.kind];
}
