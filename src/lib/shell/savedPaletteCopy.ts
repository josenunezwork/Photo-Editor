import { normalizeHexColor } from '@/lib/color/color';
import { countNoun } from '@/lib/shell/copyFormat';
import {
  type GeneratedPaletteKind,
  type GeneratedPaletteSaveMeta,
  MAX_SAVED_COLORS,
  type SavedPaletteAction,
  type SavedPaletteActionMeta,
  type SavedPaletteCapacityMeta,
  type SavedPaletteCssTokensMeta,
} from '@/lib/shell/savedColors';

function boundedSavedColorCount(count: number): number {
  return Math.min(MAX_SAVED_COLORS, Math.max(0, Math.floor(Number.isFinite(count) ? count : 0)));
}

function savedColorCountLabel(count: number): string {
  return countNoun(boundedSavedColorCount(count), 'saved color');
}

function generatedPaletteName(kind: GeneratedPaletteKind): string {
  return kind === 'harmony' ? 'harmony' : 'tints and shades';
}

function activeColorLabel(activeColor: string): string | null {
  return normalizeHexColor(activeColor)?.toUpperCase() ?? null;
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
  activeSaved: boolean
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
  const paletteLabel = generatedPaletteName(kind);
  const colorLabel = countNoun(count, 'color');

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

export const SAVED_PALETTE_MOVE_COPY = {
  hint: 'Drag to reorder, or press Shift with an arrow key',
  moved: (color: string, position: number, count: number) => `${color.toUpperCase()} moved to ${position} of ${count}`,
} as const;

export const SAVED_PALETTE_EMPTY = 'No saved colors yet';
export const SAVED_PALETTE_UNDO_COPY = {
  action: 'Undo Palette Change',
  label: 'Undo last saved palette change',
  unavailable: 'No saved palette change to undo',
  available: 'Restore the saved palette before its latest change',
} as const;
