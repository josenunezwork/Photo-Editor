import { colorContrastRatio } from '@/lib/color/colorContrast';

const DARK_CASING = 'rgba(14,14,16,0.85)';
const LIGHT_CASING = 'rgba(255,255,255,0.9)';
/** Quiet neutral grays behind selected letters: darker behind light text, lighter behind dark text, readable on light and dark photos. */
const SELECTION_BAND_FOR_LIGHT_TEXT = '#58585e';
const SELECTION_BAND_FOR_DARK_TEXT = '#9898a0';

function isDarkText(textColor: string): boolean {
  return colorContrastRatio(textColor, '#ffffff') >= colorContrastRatio(textColor, '#0e0e10');
}

/** The caret wears the text's own color, so its casing is whichever end that color is far from: one of the two shows on any photo. */
export function inlineTextCaretCasing(textColor: string): string {
  return isDarkText(textColor) ? LIGHT_CASING : DARK_CASING;
}

/** Quiet neutral gray behind selected letters so they stay readable on light, mid-gray and dark photos alike. */
export function inlineTextSelectionBand(textColor: string, focused: boolean): { readonly backgroundColor: string; readonly opacity: number } {
  const dark = isDarkText(textColor);
  return {
    backgroundColor: dark ? SELECTION_BAND_FOR_DARK_TEXT : SELECTION_BAND_FOR_LIGHT_TEXT,
    opacity: (dark ? 0.48 : 0.54) * (focused ? 1 : 0.5),
  };
}
