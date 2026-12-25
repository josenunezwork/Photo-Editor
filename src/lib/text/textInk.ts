import { linearLuma709, srgbToLinear } from '@/lib/color/color';

export interface TextInkRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
type ReadPixels = (rect: TextInkRect) => { readonly data: ArrayLike<number> } | null;

const COLUMNS = 5;
const ROWS = 3;
const PATCH = 16;
/** The WCAG floor for large type. */
const CLEAR_CONTRAST = 3;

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

/**
 * Whichever of two `#rrggbb` inks reads better on most of the photo under `box`. Each pixel votes, so one dark label on
 * a white page does not flip the caption as an average would. `clash` is the share of pixels the chosen ink hardly
 * stands out from, `agree` the share that voted for it. Null when nothing opaque is there or it cannot be read.
 */
export function judgeTextInk(box: TextInkRect, read: ReadPixels, light: string, dark: string): { readonly agree: number; readonly clash: number; readonly dark: boolean } | null {
  const lightLuminance = luminance(light);
  const darkLuminance = luminance(dark);
  let votes = 0;
  let forDark = 0;
  let closeToDark = 0;
  let closeToLight = 0;
  for (const patch of textInkPatches(box)) {
    const pixels = read(patch);
    if (!pixels) return null;
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (pixels.data[i + 3]! < 128) continue;
      const under = linearLuma709(srgbToLinear(pixels.data[i]! / 255), srgbToLinear(pixels.data[i + 1]! / 255), srgbToLinear(pixels.data[i + 2]! / 255));
      votes += 1;
      const [onDark, onLight] = [contrast(darkLuminance, under), contrast(lightLuminance, under)];
      if (onDark > onLight) forDark += 1;
      if (onDark < CLEAR_CONTRAST) closeToDark += 1;
      if (onLight < CLEAR_CONTRAST) closeToLight += 1;
    }
  }
  if (votes === 0) return null;
  const isDark = forDark * 2 > votes;
  return { agree: (isDark ? forDark : votes - forDark) / votes, clash: (isDark ? closeToDark : closeToLight) / votes, dark: isDark };
}

export function readableTextInk(box: TextInkRect, read: ReadPixels, light: string, dark: string): string | null {
  const verdict = judgeTextInk(box, read, light, dark);
  return verdict && (verdict.dark ? dark : light);
}
