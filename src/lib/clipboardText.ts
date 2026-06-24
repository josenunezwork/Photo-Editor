import { normalizeHexColor } from './color';

export interface TextClipboard {
  writeText: (text: string) => Promise<void>;
}

export interface TextClipboardReader {
  readText: () => Promise<string>;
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

export async function copyHexColorToClipboard(color: string, clipboard: TextClipboard | null = browserClipboard()): Promise<string> {
  const text = hexColorClipboardText(color);

  if (!text) {
    throw new Error('Color is not a valid HEX value.');
  }

  if (!clipboard) {
    throw new Error('Copying text to the clipboard is not supported in this browser.');
  }

  await clipboard.writeText(text);
  return text;
}

export async function copyPaletteToClipboard(colors: readonly string[], clipboard: TextClipboard | null = browserClipboard()): Promise<number> {
  const text = paletteClipboardText(colors);

  if (!text) {
    throw new Error('Palette does not contain any valid HEX colors.');
  }

  if (!clipboard) {
    throw new Error('Copying text to the clipboard is not supported in this browser.');
  }

  await clipboard.writeText(text);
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
