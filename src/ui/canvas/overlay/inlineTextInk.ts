import { colorContrastRatio } from '@/lib/color/colorContrast';

const DARK_CASING = 'rgba(14,14,16,0.85)';
const LIGHT_CASING = 'rgba(255,255,255,0.9)';

/** The caret wears the text's own color, so its casing is whichever end that color is far from: one of the two shows on any photo. */
export function inlineTextCaretCasing(textColor: string): string {
  return colorContrastRatio(textColor, '#ffffff') >= colorContrastRatio(textColor, '#0e0e10') ? LIGHT_CASING : DARK_CASING;
}
