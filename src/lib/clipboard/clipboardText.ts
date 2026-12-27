import { normalizeHexColor } from '@/lib/color/color';
import { parseColorText } from '@/lib/color/colorText';
import { CLIPBOARD_COPY } from './clipboardCopy';

export interface TextClipboard {
  writeText: (text: string) => Promise<void>;
}

export interface TextClipboardReader {
  readText: () => Promise<string>;
}

export function clipboardErrorMessage(error: unknown, fallback: string): string {
  const lead = fallback.trim();

  if (error instanceof Error) {
    if (/document is not focused/i.test(error.message)) {
      return lead ? lead + ' ' + CLIPBOARD_COPY.focus : CLIPBOARD_COPY.focus;
    }
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return lead ? lead + ' ' + CLIPBOARD_COPY.permission : CLIPBOARD_COPY.permission;
    }
    const authored = Object.values(CLIPBOARD_COPY).find((message) => message === error.message);
    if (authored) return authored;
  }

  return lead || CLIPBOARD_COPY.failed;
}

function browserClipboard(): TextClipboard | null {
  return typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function'
    ? navigator.clipboard
    : null;
}

function browserClipboardReader(): TextClipboardReader | null {
  return typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.readText === 'function'
    ? navigator.clipboard
    : null;
}

function legacyCopyText(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function' || !document.body) {
    return false;
  }

  // Selecting the textarea steals focus; hand it back so a copy fired from the
  // canvas or a field does not leave the next keystroke going nowhere.
  const previous = document.activeElement as { focus?: () => void } | null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  try {
    return document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
    previous?.focus?.();
  }
}

async function writeClipboardText(text: string, clipboard: TextClipboard | null): Promise<void> {
  let writeError: unknown = null;

  if (clipboard) {
    try {
      await clipboard.writeText(text);
      return;
    } catch (error) {
      writeError = error;
    }
  }

  if (legacyCopyText(text)) {
    return;
  }

  if (writeError instanceof Error) {
    throw writeError;
  }

  throw new Error(CLIPBOARD_COPY.writeUnavailable);
}

export function hexColorClipboardText(color: string): string | null {
  return normalizeHexColor(color)?.toUpperCase() ?? null;
}

// One left-to-right pass: a functional colour is consumed whole so its numbers are never
// re-read as hex, `#` hex needs a clean end, and a bare token inside longer text must be six
// digits with a numeral and not a property name (`bed:`), so words and page numbers are not guessed.
const CLIPBOARD_COLOR_TOKEN_RE = /\b(?:rgba?|hsla?)\([^()]*\)|#[\da-f]+(?![\w-])|(?<![\w#-])[\da-f]{6}(?![\w-]|\s*:)/gi;
const CSS_NUMBER_RE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(%|deg|turn)?$/i;

type ClipboardColor = { hex: string; alpha: number } | null;

function cssNumber(token: string): { value: number; unit: string } | null {
  const match = CSS_NUMBER_RE.exec(token.trim());
  return match ? { value: Number(match[1]), unit: (match[2] ?? '').toLowerCase() } : null;
}

function inRange(value: number, max: number): number | null {
  return Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

function rgbChannel(token: string): number | null {
  const n = cssNumber(token);
  if (!n || (n.unit !== '' && n.unit !== '%')) return null;
  if (n.unit === '') return inRange(n.value, 255);
  return inRange(n.value, 100) === null ? null : (n.value / 100) * 255;
}

function unitFraction(token: string): number | null {
  const n = cssNumber(token);
  if (!n || (n.unit !== '' && n.unit !== '%')) return null;
  return inRange(n.value, 100) === null ? null : n.value / 100;
}

function alphaValue(token: string | undefined): number | null {
  if (token === undefined) return 1;
  const n = cssNumber(token);
  if (!n) return null;
  if (n.unit === '%') return inRange(n.value, 100) === null ? null : n.value / 100;
  return n.unit === '' ? inRange(n.value, 1) : null;
}

function byteHex(value: number): string {
  return Math.round(value).toString(16).padStart(2, '0');
}

function parseFunctionalColor(token: string): ClipboardColor {
  const open = token.indexOf('(');
  const name = token.slice(0, open).toLowerCase();
  const body = token.slice(open + 1, -1).trim();
  let parts: string[];
  let alphaToken: string | undefined;
  if (body.includes(',')) {
    if (body.includes('/')) return null;
    parts = body.split(',').map((part) => part.trim());
    if (parts.length === 4) alphaToken = parts.pop();
  } else {
    const [main = '', alpha, extra] = body.split('/');
    if (extra !== undefined) return null;
    parts = main.trim().split(/\s+/);
    alphaToken = alpha?.trim();
  }
  if (parts.length !== 3) return null;
  const alpha = alphaValue(alphaToken);
  if (alpha === null) return null;

  let rgb: number[];
  if (name.startsWith('rgb')) {
    const channels = parts.map(rgbChannel);
    if (channels.some((c) => c === null)) return null;
    rgb = channels as number[];
  } else {
    const hue = cssNumber(parts[0] ?? '');
    const s = unitFraction(parts[1] ?? '');
    const l = unitFraction(parts[2] ?? '');
    if (!hue || hue.unit === '%' || s === null || l === null) return null;
    const degrees = hue.unit === 'turn' ? hue.value * 360 : hue.value;
    const h = (((degrees % 360) + 360) % 360) / 60;
    const chroma = (1 - Math.abs(2 * l - 1)) * s;
    const x = chroma * (1 - Math.abs((h % 2) - 1));
    const m = l - chroma / 2;
    const [r1, g1, b1] =
      h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0] : h < 3 ? [0, chroma, x] : h < 4 ? [0, x, chroma] : h < 5 ? [x, 0, chroma] : [chroma, 0, x];
    rgb = [r1, g1, b1].map((c) => (c + m) * 255);
  }
  return { hex: '#' + rgb.map(byteHex).join(''), alpha };
}

function parseHexToken(token: string): ClipboardColor {
  const digits = token.replace(/^#/, '').toLowerCase();
  if (![3, 4, 6, 8].includes(digits.length)) return null;
  const full = digits.length <= 4 ? [...digits].map((d) => d + d).join('') : digits;
  const alpha = full.length === 8 ? Number.parseInt(full.slice(6), 16) / 255 : 1;
  return { hex: '#' + full.slice(0, 6), alpha };
}

function scanClipboardColors(text: string): { colors: string[]; translucent: number } {
  const colors: string[] = [];
  let translucent = 0;
  const whole = text.trim();
  const tokens = /^#?(?:[\da-f]{3}|[\da-f]{6})$/i.test(whole)
    ? [whole]
    : [...text.matchAll(CLIPBOARD_COLOR_TOKEN_RE)]
        .map((match) => match[0])
        .filter((token) => token.startsWith('#') || token.includes('(') || /\d/.test(token));

  for (const token of tokens) {
    const color = token.includes('(') ? parseFunctionalColor(token) : parseHexToken(token);
    if (!color) continue;
    if (color.alpha < 1) {
      translucent += 1;
    } else if (!colors.includes(color.hex)) {
      colors.push(color.hex);
    }
  }

  return { colors, translucent };
}

/** Opaque colours in the order pasted, as `#rrggbb`. Text that is not a colour, or a translucent colour, is skipped. */
export function parsePaletteClipboardText(text: string): string[] {
  return scanClipboardColors(text).colors;
}

export function paletteClipboardText(colors: readonly string[]): string | null {
  const normalizedColors: string[] = [];

  for (const color of colors) {
    const normalized = hexColorClipboardText(color);
    if (normalized && !normalizedColors.includes(normalized)) {
      normalizedColors.push(normalized);
    }
  }

  return normalizedColors.length > 0 ? normalizedColors.join('\n') : null;
}

export async function copyTextToClipboard(text: string, clipboard: TextClipboard | null = browserClipboard()): Promise<void> {
  if (!text.trim()) {
    throw new Error(CLIPBOARD_COPY.empty);
  }

  await writeClipboardText(text, clipboard);
}

export async function copyHexColorToClipboard(color: string, clipboard: TextClipboard | null = browserClipboard()): Promise<string> {
  const text = hexColorClipboardText(color);

  if (!text) {
    throw new Error(CLIPBOARD_COPY.invalidColor);
  }

  await writeClipboardText(text, clipboard);
  return text;
}

export async function copyPaletteToClipboard(colors: readonly string[], clipboard: TextClipboard | null = browserClipboard()): Promise<number> {
  const text = paletteClipboardText(colors);

  if (!text) {
    throw new Error(CLIPBOARD_COPY.invalidPalette);
  }

  await writeClipboardText(text, clipboard);
  return text.split('\n').length;
}

export async function readPaletteFromClipboard(clipboard: TextClipboardReader | null = browserClipboardReader()): Promise<string[]> {
  if (!clipboard) {
    throw new Error(CLIPBOARD_COPY.readUnavailable);
  }

  return colorsFromClipboardText(await clipboard.readText());
}

function colorsFromClipboardText(text: string): string[] {
  const { colors, translucent } = scanClipboardColors(text);

  if (colors.length === 0) {
    throw new Error(translucent > 0 ? CLIPBOARD_COPY.translucentColor : CLIPBOARD_COPY.noColors);
  }

  return colors;
}

export async function readHexColorFromClipboard(clipboard: TextClipboardReader | null = browserClipboardReader()): Promise<string> {
  if (!clipboard) {
    throw new Error(CLIPBOARD_COPY.readUnavailable);
  }

  const text = await clipboard.readText();
  // The whole text as one color in any CSS format; else the first color found in it.
  const color = parseColorText(text) ?? colorsFromClipboardText(text)[0];

  if (!color) {
    throw new Error(CLIPBOARD_COPY.noColors);
  }

  return color;
}
