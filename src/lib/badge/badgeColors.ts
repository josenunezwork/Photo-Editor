import { hexToRgba } from '@/lib/color/color';
import { colorContrastRatio } from '@/lib/color/colorContrast';

/** A badge's two colors: what it is filled with, and the words on it. */
export interface BadgeColors { readonly fill: string; readonly ink: string }

const NEAR_BLACK = '#161616';
const WHITE = '#ffffff';
/** Small text needs this much (WCAG AA). */
const READABLE = 4.5;

function vividness(hex: string): number {
  const { r, g, b } = hexToRgba(hex);
  return Math.max(r, g, b) - Math.min(r, g, b);
}
function apart(a: string, b: string): number {
  const x = hexToRgba(a), y = hexToRgba(b);
  return Math.hypot(x.r - y.r, x.g - y.g, x.b - y.b);
}

/** Words that read on `fill`: `wished` when it does, else white or near black. */
function inkOn(fill: string, wished: string | undefined): string {
  if (wished && colorContrastRatio(fill, wished) >= READABLE) return wished;
  return colorContrastRatio(fill, WHITE) >= 3.6 ? WHITE : NEAR_BLACK;
}

/**
 * Pairs from the photo's own main colors (dark to light), the best one first: its two strongest colors, then its darkest
 * and its lightest. One that would sink into `under`, the photo below the badge, goes to the end.
 */
export function photoBadgeColors(photo: readonly string[], under: string | null): readonly BadgeColors[] {
  if (photo.length === 0) return [];
  const dark = photo[0]!, light = photo.at(-1)!;
  const strong = [...photo].sort((a, b) => vividness(b) - vividness(a));
  const second = strong.find((color) => apart(color, strong[0]!) > 0.3);
  const fills = [strong[0]!, second, dark, light].filter((color, index, all): color is string => color !== undefined
    && all.findIndex((other) => other !== undefined && apart(other, color) < 0.08) === index);
  const pairs = fills.map((fill): BadgeColors => ({ fill, ink: inkOn(fill, colorContrastRatio(fill, light) > colorContrastRatio(fill, dark) ? light : dark) }));
  const sinks = ({ fill }: BadgeColors) => under !== null && colorContrastRatio(fill, under) < 1.6 && apart(fill, under) < 0.35;
  return [...pairs.filter((pair) => !sinks(pair)), ...pairs.filter(sinks)];
}

/** The two colors in hand, with words that can be read. */
export const chosenBadgeColors = (foreground: string, background: string): BadgeColors => ({ fill: foreground, ink: colorContrastRatio(foreground, background) >= 3 ? background : inkOn(foreground, undefined) });

/** The one color of an outlined badge, which has the photo behind its words: whichever of the pair reads there. */
export function outlineColor({ fill, ink }: BadgeColors, under: string | null): string {
  if (under === null) return fill;
  const best = colorContrastRatio(fill, under) >= colorContrastRatio(ink, under) ? fill : ink;
  return colorContrastRatio(best, under) >= 3 ? best : inkOn(under, undefined);
}
