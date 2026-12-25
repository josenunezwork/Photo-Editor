import { linearLuma709, srgbToLinear } from '@/lib/color/color';

export interface TextInkRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
type ReadPixels = (rect: TextInkRect) => { readonly data: ArrayLike<number> } | null;

const COLUMNS = 5;
const ROWS = 3;
const PATCH = 16;

/** Small patches spread over the box: a caption on a 50 MP photo costs the same read as one on a thumbnail. */
export function textInkPatches({ x, y, w, h }: TextInkRect): TextInkRect[] {
  const patches = new Map<string, TextInkRect>();
  const pw = Math.min(PATCH, w);
  const ph = Math.min(PATCH, h);
  for (let row = 0; row < ROWS; row += 1) for (let column = 0; column < COLUMNS; column += 1) {
    const patch = { x: x + Math.round((w - pw) * column / (COLUMNS - 1)), y: y + Math.round((h - ph) * row / (ROWS - 1)), w: pw, h: ph };
    patches.set(`${patch.x.toString()},${patch.y.toString()}`, patch);
  }
  return [...patches.values()];
}

const luminance = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return linearLuma709(srgbToLinear((value >> 16 & 255) / 255), srgbToLinear((value >> 8 & 255) / 255), srgbToLinear((value & 255) / 255));
};
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Contrast that every letter needs, whatever its size, on this much of the photo behind it. */
const CLEAR_CONTRAST = 4.5;
const NEARLY_ALL = 0.95;

export interface TextInkVerdict {
  /** Dark letters read better on most of the photo there, and on what share of it. */
  readonly dark: boolean;
  readonly agree: number;
  /** How dense a veil, 0 to 1, each ink needs behind it to stand out on nearly all of the photo there; 0 for none. */
  readonly veil: { readonly dark: number; readonly light: number };
}

/** `sorted` are the luminances behind the letters. The veil is black behind light ink and white behind dark ink. */
function veilNeeded(sorted: readonly number[], ink: number): number {
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!;
  const isDark = contrast(ink, 1) > contrast(ink, 0);
  const hardest = at(isDark ? 1 - NEARLY_ALL : NEARLY_ALL);
  const wanted = isDark ? CLEAR_CONTRAST * (ink + 0.05) - 0.05 : (ink + 0.05) / CLEAR_CONTRAST - 0.05;
  // Enough contrast already; pure black behind light ink ends here too, and must not reach the division.
  if (isDark ? hardest >= Math.min(1, wanted) : hardest <= Math.max(0, wanted)) return 0;
  const veil = isDark ? (wanted - hardest) / (1 - hardest) : 1 - Math.max(0, wanted) / hardest;
  return Math.max(0, Math.min(1, veil));
}

/**
 * Whichever of two `#rrggbb` inks reads better on most of the photo under `box`. Each pixel votes, so one dark label on
 * a white page does not flip the caption as an average would. Null when nothing opaque is there or it cannot be read.
 */
export function judgeTextInk(box: TextInkRect, read: ReadPixels, light: string, dark: string): TextInkVerdict | null {
  const lightLuminance = luminance(light);
  const darkLuminance = luminance(dark);
  const behind: number[] = [];
  let forDark = 0;
  for (const patch of textInkPatches(box)) {
    const pixels = read(patch);
    if (!pixels) return null;
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (pixels.data[i + 3]! < 128) continue;
      const under = linearLuma709(srgbToLinear(pixels.data[i]! / 255), srgbToLinear(pixels.data[i + 1]! / 255), srgbToLinear(pixels.data[i + 2]! / 255));
      behind.push(under);
      if (contrast(darkLuminance, under) > contrast(lightLuminance, under)) forDark += 1;
    }
  }
  if (behind.length === 0) return null;
  behind.sort((a, b) => a - b);
  const isDark = forDark * 2 > behind.length;
  return { agree: (isDark ? forDark : behind.length - forDark) / behind.length, dark: isDark,
    veil: { dark: veilNeeded(behind, darkLuminance), light: veilNeeded(behind, lightLuminance) } };
}

export function readableTextInk(box: TextInkRect, read: ReadPixels, light: string, dark: string): string | null {
  const verdict = judgeTextInk(box, read, light, dark);
  return verdict && (verdict.dark ? dark : light);
}
