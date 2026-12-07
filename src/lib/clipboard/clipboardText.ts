import { normalizeHexColor } from '@/lib/color/color';
import { CLIPBOARD_COPY } from './clipboardCopy';

export interface TextClipboard {
  writeText: (text: string) => Promise<void>;
}

export interface TextClipboardReader {
  readText: () => Promise<string>;
}

export function clipboardErrorMessage(error: unknown, fallback: string): string {
  const fallbackMessage = fallback.trim() || CLIPBOARD_COPY.failed;

  if (error instanceof Error) {
    if (/document is not focused/i.test(error.message)) {
      return fallbackMessage + ' ' + CLIPBOARD_COPY.focus;
    }
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return fallbackMessage + ' ' + CLIPBOARD_COPY.permission;
    }
    const authored = Object.values(CLIPBOARD_COPY).find((message) => message === error.message);
    if (authored) return authored;
  }

  return fallbackMessage;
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

export function parsePaletteClipboardText(text: string): string[] {
  const colors: string[] = [];
  const tokenPattern = /(?:^|[^#\da-z])(#?(?:[\da-f]{6}|[\da-f]{3}))(?![\da-z])/gi;

  for (const match of text.matchAll(tokenPattern)) {
    const normalized = normalizeHexColor(match[1] ?? '');
    if (normalized && !colors.includes(normalized)) {
      colors.push(normalized);
    }
  }

  return colors;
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

  const colors = parsePaletteClipboardText(await clipboard.readText());

  if (colors.length === 0) {
    throw new Error(CLIPBOARD_COPY.noColors);
  }

  return colors;
}

export async function readHexColorFromClipboard(clipboard: TextClipboardReader | null = browserClipboardReader()): Promise<string> {
  const colors = await readPaletteFromClipboard(clipboard);
  const color = colors[0];

  if (!color) {
    throw new Error(CLIPBOARD_COPY.noColors);
  }

  return color;
}
