import { APP_SLUG } from '@/lib/brand';
import { hexToRgba, normalizeHexColor, rgbToHsv } from '@/lib/color/color';
import { countNoun } from './copyFormat';

export const MAX_SAVED_COLORS = 24;
export const SAVED_PALETTE_SAVE_UNCONFIRMED_COPY = 'Could not confirm the color was saved. Check the Saved palette before trying again.';
const SAVED_COLORS_KEY = 'gimpshop.savedColors.v1';

export type SavedPaletteAction = 'clear' | 'copy' | 'paste' | 'save' | 'sort';
export type GeneratedPaletteKind = 'harmony' | 'tones';

export interface SavedPaletteActionMeta {
  label: string;
  tooltip: string;
}

export interface SavedPaletteCssTokensMeta {
  label: string;
  tooltip: string;
}

export interface GeneratedPaletteSaveMeta {
  label: string;
  tooltip: string;
}

export interface SavedPaletteCapacityMeta {
  full: boolean;
  label: string;
  tooltip: string;
}

export interface SavedPaletteReceiptCopy {
  added: readonly string[];
  evicted: readonly string[];
  retained: readonly string[];
}

export function savedPaletteReceiptMessage(receipt: SavedPaletteReceiptCopy): string {
  const added = countNoun(receipt.added.length, 'color');
  const finalCount = countNoun(receipt.retained.length, 'saved color') + ' now';
  return receipt.evicted.length
    ? 'Saved ' + added + '; replaced ' + receipt.evicted.map((color) => color.toUpperCase()).join(', ') + '; ' + finalCount + '.'
    : 'Saved ' + added + '; ' + finalCount + '.';
}

function readStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.localStorage;
}

export function normalizeSavedColors(colors: readonly string[]): string[] {
  const normalizedColors: string[] = [];

  for (const color of colors) {
    const normalized = normalizeHexColor(color);
    if (normalized && !normalizedColors.includes(normalized)) {
      normalizedColors.push(normalized);
    }
  }

  return normalizedColors.slice(0, MAX_SAVED_COLORS);
}

export function savedPaletteCssTokensText(colors: readonly string[]): string {
  const normalizedColors = normalizeSavedColors(colors);
  const lines = normalizedColors.map((color, index) => {
    const tokenIndex = (index + 1).toString().padStart(2, '0');
    return `  --${APP_SLUG}-palette-${tokenIndex}: ${color.toUpperCase()};`;
  });

  return [':root {', ...lines, '}'].join('\n');
}

export function savedColorsWith(colors: readonly string[], color: string): string[] {
  const normalized = normalizeHexColor(color);

  if (!normalized) {
    return [...colors];
  }

  return [normalized, ...colors.filter((entry) => entry !== normalized)].slice(0, MAX_SAVED_COLORS);
}

export function savedColorsWithMany(colors: readonly string[], additions: readonly string[]): string[] {
  const normalizedAdditions = normalizeSavedColors(additions);

  if (normalizedAdditions.length === 0) {
    return [...colors];
  }

  const importedColors = new Set(normalizedAdditions);

  return [
    ...normalizedAdditions,
    ...normalizeSavedColors(colors).filter((entry) => !importedColors.has(entry)),
  ].slice(0, MAX_SAVED_COLORS);
}

export function savedColorsWithout(colors: readonly string[], color: string): string[] {
  const normalized = normalizeHexColor(color);

  if (!normalized) {
    return [...colors];
  }

  return colors.filter((entry) => entry !== normalized);
}

/** Moves one saved color to `index`; the others keep their order around it. */
export function savedColorsMoved(colors: readonly string[], color: string, index: number): string[] {
  if (!colors.includes(color)) return [...colors];
  const next = colors.filter((entry) => entry !== color);
  next.splice(Math.min(next.length, Math.max(0, index)), 0, color);
  return next;
}

export function sortSavedColorsByHue(colors: readonly string[]): string[] {
  return normalizeSavedColors(colors).sort((left, right) => {
    const leftKey = savedColorSortKey(left);
    const rightKey = savedColorSortKey(right);

    return (
      leftKey.neutral - rightKey.neutral ||
      leftKey.primary - rightKey.primary ||
      leftKey.secondary - rightKey.secondary ||
      left.localeCompare(right)
    );
  });
}

function savedColorSortKey(color: string): { neutral: number; primary: number; secondary: number } {
  const rgba = hexToRgba(color);
  const hsv = rgbToHsv(rgba.r, rgba.g, rgba.b);
  const neutral = hsv.s < 0.08 ? 1 : 0;

  if (neutral) {
    return { neutral, primary: 1 - hsv.v, secondary: 0 };
  }

  return { neutral, primary: hsv.h, secondary: 1 - hsv.s };
}

/** The `localStorage` getter itself throws when site data is blocked, so it is read inside the try. */
export function loadSavedColors(): string[] {
  try {
    const raw = readStorage()?.getItem(SAVED_COLORS_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? normalizeSavedColors(parsed.filter((entry): entry is string => typeof entry === 'string')) : [];
  } catch {
    return [];
  }
}

/** Throws when storage refuses the write; callers report the save as unconfirmed rather than lose it silently. */
export function persistSavedColors(colors: readonly string[]): void {
  const storage = readStorage();

  if (!storage) {
    return;
  }

  storage.setItem(SAVED_COLORS_KEY, JSON.stringify(normalizeSavedColors(colors)));
}
