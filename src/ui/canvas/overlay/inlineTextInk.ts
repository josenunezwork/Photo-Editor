import { colorContrastRatio } from '@/lib/color/colorContrast';

const DARK_CASING = 'rgba(14,14,16,0.85)';
const LIGHT_CASING = 'rgba(255,255,255,0.9)';

/** The caret wears the text's own color, so its casing is whichever end that color is far from: one of the two shows on any photo. */
export function inlineTextCaretCasing(textColor: string): string {
  return colorContrastRatio(textColor, '#ffffff') >= colorContrastRatio(textColor, '#0e0e10') ? LIGHT_CASING : DARK_CASING;
}

/** A light ring, then a dark one, around the accent frame: over a photo, one of them always separates it. `px` is one screen pixel. */
export function inlineTextFrameCasing(px: number): string {
  return `0 0 0 ${(2 * px).toString()}px rgba(255,255,255,0.6), 0 0 0 ${(3 * px).toString()}px rgba(14,14,16,0.35)`;
}
