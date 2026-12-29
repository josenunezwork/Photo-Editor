import { APP_SLUG } from '@/lib/brand';
import { hexToRgba, normalizeHexColor, rgbToHsv } from '@/lib/color/color';
import { listJsonKeepingUnreadable } from '@/lib/platform/storedList';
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

/**
 * `next` with the rows another window stored since this one last read or wrote the list (`seen`, by id). Each keeps its
 * place behind the row it is stored after, so it stays put however often this window saves.
 */
export function withRowsOfOtherWindows<Row>(next: readonly Row[], stored: readonly Row[], seen: readonly string[], idOf: (row: Row) => string): Row[] {
  const merged = [...next];
  let at = 0;
  for (const row of stored) {
    const id = idOf(row);
    const place = merged.findIndex((entry) => idOf(entry) === id);
    if (place >= 0) at = place + 1;
    else if (!seen.includes(id)) merged.splice(at++, 0, row);
  }
  return merged;
}

const readableColor = (entry: unknown): string | null => typeof entry === 'string' ? normalizeHexColor(entry) : null;

function storedColors(raw: string | null | undefined): string[] {
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  return Array.isArray(parsed) ? parsed.map(readableColor).filter((color) => color !== null) : [];
}

/** The palette as this window last read or stored it, which tells its own deletions from another window's additions. */
let seenColors: readonly string[] = [];

/** The `localStorage` getter itself throws when site data is blocked, so it is read inside the try. */
export function loadSavedColors(): string[] {
  let colors: string[] = [];
  try {
    colors = normalizeSavedColors(storedColors(readStorage()?.getItem(SAVED_COLORS_KEY)));
  } catch { /* Blocked or damaged storage reads as an empty palette. */ }
  seenColors = colors;
  return colors;
}

/**
 * Throws when storage refuses the write or holds something other than a list; callers report the save as unconfirmed
 * rather than lose it silently. Entries this version cannot read stay stored.
 */
export function persistSavedColors(colors: readonly string[]): void {
  const storage = readStorage();

  if (!storage) {
    return;
  }

  const raw = storage.getItem(SAVED_COLORS_KEY);
  const next = normalizeSavedColors(colors);
  const merged = normalizeSavedColors(withRowsOfOtherWindows(next, storedColors(raw), seenColors, String));
  storage.setItem(SAVED_COLORS_KEY, listJsonKeepingUnreadable(merged, raw, readableColor));
  seenColors = next;
}
