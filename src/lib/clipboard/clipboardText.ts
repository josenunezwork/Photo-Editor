import { normalizeHexColor } from '@/lib/color/color';

export interface TextClipboard {
  writeText: (text: string) => Promise<void>;
}

export interface TextClipboardReader {
  readText: () => Promise<string>;
}

export function clipboardErrorMessage(error: unknown, fallback: string): string {
  const fallbackMessage = fallback.trim() || 'Clipboard action failed.';

  if (error instanceof Error) {
    const message = error.message.trim();

    if (/document is not focused/i.test(message)) {
      return fallbackMessage + ' Click inside the editor and try again.';
    }

    if (message.length > 0) {
      return message;
    }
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

  throw new Error('Copying text to the clipboard is not supported in this browser.');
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
    throw new Error('Clipboard text cannot be empty.');
  }

  await writeClipboardText(text, clipboard);
}

export async function copyHexColorToClipboard(color: string, clipboard: TextClipboard | null = browserClipboard()): Promise<string> {
  const text = hexColorClipboardText(color);

  if (!text) {
    throw new Error('Color is not a valid HEX value.');
  }

  await writeClipboardText(text, clipboard);
  return text;
}

export async function copyPaletteToClipboard(colors: readonly string[], clipboard: TextClipboard | null = browserClipboard()): Promise<number> {
  const text = paletteClipboardText(colors);

  if (!text) {
    throw new Error('Palette does not contain any valid HEX colors.');
  }

  await writeClipboardText(text, clipboard);
  return text.split('\n').length;
}

export async function readPaletteFromClipboard(clipboard: TextClipboardReader | null = browserClipboardReader()): Promise<string[]> {
  if (!clipboard) {
    throw new Error('Reading text from the clipboard is not supported in this browser.');
  }

  const colors = parsePaletteClipboardText(await clipboard.readText());

  if (colors.length === 0) {
    throw new Error('Clipboard does not contain any valid HEX colors.');
  }

  return colors;
}

export async function readHexColorFromClipboard(clipboard: TextClipboardReader | null = browserClipboardReader()): Promise<string> {
  const colors = await readPaletteFromClipboard(clipboard);
  const color = colors[0];

  if (!color) {
    throw new Error('Clipboard does not contain any valid HEX colors.');
  }

  return color;
}
