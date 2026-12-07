import { hexToRgba, normalizeHexColor, rgbToHsv } from '@/lib/color/color';
import { countNoun } from './copyFormat';

export const MAX_SAVED_COLORS = 24;
export const SAVED_PALETTE_SAVE_UNCONFIRMED_COPY = 'Could not confirm the color was saved. Check the Saved palette before trying again.';
export const SAVED_PALETTE_UNDO_COPY = {
  action: 'Undo Palette Change',
  label: 'Undo last saved palette change',
  unavailable: 'No saved palette change to undo',
  available: 'Restore the saved palette before its latest change',
} as const;
const SAVED_COLORS_KEY = 'gimpshop.savedColors.v1';

export interface SavedPaletteEmptyState {
  body: string;
  pasteLabel: string;
  previewColor: string;
  saveLabel: string;
  title: string;
}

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

function boundedSavedColorCount(count: number): number {
  return Math.min(MAX_SAVED_COLORS, Math.max(0, Math.floor(Number.isFinite(count) ? count : 0)));
}

function savedColorCountLabel(count: number): string {
  const boundedCount = boundedSavedColorCount(count);
  return boundedCount.toString() + ' saved ' + (boundedCount === 1 ? 'color' : 'colors');
}

function activeColorLabel(activeColor: string): string | null {
  return normalizeHexColor(activeColor)?.toUpperCase() ?? null;
}

export function savedPaletteEmptyState(activeColor: string): SavedPaletteEmptyState {
  const previewColor = normalizeHexColor(activeColor) ?? '#000000';

  return {
    body: 'Save your active color or paste copied HEX/CSS colors to build a reusable set of up to ' + MAX_SAVED_COLORS.toString() + ' colors.',
    pasteLabel: 'Paste HEX/CSS palette',
    previewColor,
    saveLabel: 'Save ' + previewColor.toUpperCase(),
    title: 'No saved colors yet',
  };
}

export function savedPaletteCapacityMeta(savedColorCount: number): SavedPaletteCapacityMeta {
  const count = boundedSavedColorCount(savedColorCount);
  const remaining = MAX_SAVED_COLORS - count;
  const label = count.toString() + '/' + MAX_SAVED_COLORS.toString();

  if (count === 0) {
    return {
      full: false,
      label,
      tooltip: 'No saved colors yet. Palette can hold up to ' + MAX_SAVED_COLORS.toString() + ' colors.',
    };
  }

  if (remaining <= 0) {
    return {
      full: true,
      label,
      tooltip: 'Saved palette full. Saving a new color removes the oldest saved color.',
    };
  }

  return {
    full: false,
    label,
    tooltip: remaining.toString() + ' saved color ' + (remaining === 1 ? 'slot' : 'slots') + ' remaining.',
  };
}

export function savedPaletteActionMeta(
  action: SavedPaletteAction,
  savedColorCount: number,
  activeColor: string,
  activeSaved: boolean,
): SavedPaletteActionMeta {
  const count = boundedSavedColorCount(savedColorCount);
  const countLabel = savedColorCountLabel(count);
  const colorLabel = activeColorLabel(activeColor);
  const capacity = savedPaletteCapacityMeta(count);

  if (action === 'paste') {
    return {
      label: 'Paste HEX/CSS palette from clipboard',
      tooltip: 'Paste copied HEX colors or CSS color tokens into saved colors; keeps newest ' + MAX_SAVED_COLORS.toString(),
    };
  }

  if (action === 'clear') {
    if (count <= 0) {
      return {
        label: 'No saved colors to clear',
        tooltip: 'No saved colors to clear',
      };
    }

    return {
      label: 'Clear ' + countLabel,
      tooltip: 'Clear ' + countLabel + ' from the palette',
    };
  }

  if (action === 'copy') {
    if (count <= 0) {
      return {
        label: 'No saved colors to copy',
        tooltip: 'No saved colors to copy',
      };
    }

    return {
      label: 'Copy ' + countLabel,
      tooltip: 'Copy ' + countLabel + ' as HEX values',
    };
  }

  if (action === 'sort') {
    if (count <= 1) {
      return {
        label: 'Need at least 2 saved colors to sort by hue',
        tooltip: 'Need at least 2 saved colors to sort by hue',
      };
    }

    return {
      label: 'Sort ' + countLabel + ' by hue',
      tooltip: 'Sort ' + countLabel + ' by hue, then neutrals light to dark',
    };
  }

  if (activeSaved) {
    const alreadySaved = colorLabel ? 'Active color ' + colorLabel + ' already saved' : 'Active color already saved';

    return {
      label: alreadySaved,
      tooltip: alreadySaved,
    };
  }

  return {
    label: 'Save active color' + (colorLabel ? ' ' + colorLabel : ''),
    tooltip: capacity.full
      ? 'Save active color' + (colorLabel ? ' ' + colorLabel : '') + '; palette is full, so the oldest saved color will be removed'
      : 'Save active color' + (colorLabel ? ' ' + colorLabel : '') + ' to the palette',
  };
}

export function generatedPaletteSaveMeta(kind: GeneratedPaletteKind, colorCount: number): GeneratedPaletteSaveMeta {
  const count = boundedSavedColorCount(colorCount);
  const paletteLabel = kind === 'harmony' ? 'harmony' : 'tints and shades';
  const colorLabel = count.toString() + ' ' + (count === 1 ? 'color' : 'colors');

  if (count <= 0) {
    return {
      label: 'No ' + paletteLabel + ' colors to save',
      tooltip: 'No ' + paletteLabel + ' colors to save',
    };
  }

  return {
    label: 'Save ' + colorLabel + ' from ' + paletteLabel,
    tooltip: 'Save all ' + colorLabel + ' from ' + paletteLabel + ' to saved colors; keeps newest ' + MAX_SAVED_COLORS.toString(),
  };
}

export function generatedPaletteCopyMeta(kind: GeneratedPaletteKind, colorCount: number): GeneratedPaletteSaveMeta {
  const count = boundedSavedColorCount(colorCount);
  const paletteLabel = kind === 'harmony' ? 'harmony' : 'tints and shades';
  const colorLabel = count.toString() + ' ' + (count === 1 ? 'color' : 'colors');

  if (count <= 0) {
    return {
      label: 'No ' + paletteLabel + ' colors to copy',
      tooltip: 'No ' + paletteLabel + ' colors to copy',
    };
  }

  return {
    label: 'Copy ' + colorLabel + ' from ' + paletteLabel,
    tooltip: 'Copy all ' + colorLabel + ' from ' + paletteLabel + ' as HEX values',
  };
}

export function generatedPaletteCssTokensMeta(kind: GeneratedPaletteKind, colorCount: number): GeneratedPaletteSaveMeta {
  const count = boundedSavedColorCount(colorCount);
  const paletteLabel = kind === 'harmony' ? 'harmony' : 'tints and shades';

  if (count <= 0) {
    return {
      label: 'No ' + paletteLabel + ' colors for CSS tokens',
      tooltip: 'No ' + paletteLabel + ' colors for CSS tokens',
    };
  }

  return {
    label: 'Copy ' + count.toString() + ' ' + (count === 1 ? 'color' : 'colors') + ' from ' + paletteLabel + ' as CSS tokens',
    tooltip: 'Copy all ' + count.toString() + ' ' + (count === 1 ? 'color' : 'colors') + ' from ' + paletteLabel + ' as numbered CSS variables',
  };
}

export function savedPaletteCssTokensMeta(savedColorCount: number): SavedPaletteCssTokensMeta {
  const count = boundedSavedColorCount(savedColorCount);

  if (count <= 0) {
    return {
      label: 'No saved colors for CSS tokens',
      tooltip: 'No saved colors for CSS tokens',
    };
  }

  return {
    label: 'Copy ' + savedColorCountLabel(count) + ' as CSS tokens',
    tooltip: 'Copy ' + savedColorCountLabel(count) + ' as numbered CSS variables',
  };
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
    return '  --gimpshop-palette-' + tokenIndex + ': ' + color.toUpperCase() + ';';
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
