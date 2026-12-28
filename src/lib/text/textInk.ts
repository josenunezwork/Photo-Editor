import { linearLuma709, linearToSrgb, rgbaToHex, srgbToLinear } from '@/lib/color/color';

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
/** CIE lightness, 0 to 100: equal steps look equal, where a contrast ratio calls black on dark blue readable. */
const lightness = (y: number) => (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);
const luminanceAt = (l: number) => (l > 8 ? ((l + 16) / 116) ** 3 : l / 903.3);

/** Lightness between letters and photo from which small letters read, and large ones. */
export const SMALL_LETTERS_GAP = 50;
export const LARGE_LETTERS_GAP = 40;
/** Dark ink needs this much more: black on a shadow looks closer than white on a mid grey the same step away. */
const DARK_INK_MORE = 10;
const NEARLY_ALL = 0.95;
/** Inks closer than this in what they miss are equally good. */
const SAME = 1;

export interface TextInkVerdict {
  /** Dark letters read better there. */
  readonly dark: boolean;
  /** How much lightness between letters and photo each ink lacks, on average over the photo there; 0 where it reads. */
  readonly missing: { readonly dark: number; readonly light: number };
  /** How dense a veil, 0 to 1, each ink needs behind it to stand out on nearly all of the photo there; 0 for none. */
  readonly veil: { readonly dark: number; readonly light: number };
  /** Deep dark or soft light shade derived from the photo's own colors under the text. */
  readonly shade?: { readonly dark: string; readonly light: string };
}

/** Derives a dark and a light soft-shade color from the mean linear RGB of the photo behind the text. */
function photoShadesFromLinear(r: number, g: number, b: number): { readonly dark: string; readonly light: string } {
  const meanY = Math.max(1e-4, linearLuma709(r, g, b));
  const tint = (targetY: number, chromaShare: number): string => {
    const scale = targetY / meanY;
    const mix = (channel: number) => Math.max(0, Math.min(1, targetY * (1 - chromaShare) + Math.min(1, channel * scale) * chromaShare));
    return rgbaToHex({ r: linearToSrgb(mix(r)), g: linearToSrgb(mix(g)), b: linearToSrgb(mix(b)), a: 1 }).slice(0, 7);
  };
  return { dark: tint(0.015, 0.55), light: tint(0.9, 0.28) };
}

/** `sorted` are the lightnesses behind the letters. The veil is black behind light ink and white behind dark ink. */
function veilNeeded(sorted: readonly number[], ink: number, gap: number): number {
  if (sorted.filter((under) => Math.abs(under - ink) >= gap).length >= sorted.length * NEARLY_ALL) return 0;
  const at = (share: number) => luminanceAt(sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!);
  const isDark = ink < 50;
  const hardest = at(isDark ? 1 - NEARLY_ALL : NEARLY_ALL);
  const wanted = luminanceAt(isDark ? Math.min(100, ink + gap) : Math.max(0, ink - gap));
  // Ends here for pure black behind light ink too, which must not reach the division.
  if (isDark ? hardest >= wanted : hardest <= wanted) return 0;
  return Math.max(0, Math.min(1, isDark ? (wanted - hardest) / (1 - hardest) : 1 - wanted / hardest));
}

/** Whether the dark ink is the better one of two: it misses less, or misses as little and stands further off. */
export function isDarkInkBetter(missing: TextInkVerdict['missing'], otherwise: boolean): boolean {
  return Math.abs(missing.dark - missing.light) <= SAME ? otherwise : missing.dark < missing.light;
}

/**
 * How two `#rrggbb` inks read on the photo under `box`. Null when nothing opaque is there or it cannot be read.
 */
export function judgeTextInk(box: TextInkRect, read: ReadPixels, light: string, dark: string, gap = SMALL_LETTERS_GAP): TextInkVerdict | null {
  const inks = { dark: lightness(luminance(dark)), light: lightness(luminance(light)) };
  const behind: number[] = [];
  let sumR = 0, sumG = 0, sumB = 0;
  for (const patch of textInkPatches(box)) {
    const pixels = read(patch);
    if (!pixels) return null;
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (pixels.data[i + 3]! < 128) continue;
      const lr = srgbToLinear(pixels.data[i]! / 255);
      const lg = srgbToLinear(pixels.data[i + 1]! / 255);
      const lb = srgbToLinear(pixels.data[i + 2]! / 255);
      sumR += lr; sumG += lg; sumB += lb;
      behind.push(lightness(linearLuma709(lr, lg, lb)));
    }
  }
  if (behind.length === 0) return null;
  const shade = photoShadesFromLinear(sumR / behind.length, sumG / behind.length, sumB / behind.length);
  behind.sort((a, b) => a - b);
  const mean = (of: (under: number) => number) => behind.reduce((sum, under) => sum + of(under), 0) / behind.length;
  const gapFor = (ink: number) => (ink < 50 ? gap + DARK_INK_MORE : gap);
  const missingFor = (ink: number) => mean((under) => Math.max(0, gapFor(ink) - Math.abs(under - ink)));
  const missing = { dark: missingFor(inks.dark), light: missingFor(inks.light) };
  return { dark: isDarkInkBetter(missing, mean((under) => Math.abs(under - inks.dark)) > mean((under) => Math.abs(under - inks.light))), missing,
    veil: { dark: veilNeeded(behind, inks.dark, gapFor(inks.dark)), light: veilNeeded(behind, inks.light, gapFor(inks.light)) }, shade };
}

export function readableTextInk(box: TextInkRect, read: ReadPixels, light: string, dark: string): string | null {
  const verdict = judgeTextInk(box, read, light, dark, LARGE_LETTERS_GAP);
  return verdict && (verdict.dark ? dark : light);
}

export interface TextInkSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Reads a sample-space rectangle out of an already-captured small composite sample, with zero GPU stalls. */
export function cropTextInkSample(sample: TextInkSample, rect: TextInkRect): { readonly data: Uint8Array } | null {
  if (sample.width <= 0 || sample.height <= 0) return null;
  const x = Math.max(0, Math.min(sample.width - 1, Math.round(rect.x)));
  const y = Math.max(0, Math.min(sample.height - 1, Math.round(rect.y)));
  const w = Math.min(sample.width - x, Math.max(1, Math.round(rect.w)));
  const h = Math.min(sample.height - y, Math.max(1, Math.round(rect.h)));
  const data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const from = ((y + row) * sample.width + x) * 4;
    data.set(sample.data.subarray(from, from + w * 4), row * w * 4);
  }
  return { data };
}

/**
 * Judges two `#rrggbb` inks against an already-captured small composite sample.
 * Scales the box into sample coordinates so `textInkPatches` samples full patches rather than single pixels.
 */
export function judgeTextInkInSample(
  sample: TextInkSample,
  docWidth: number,
  docHeight: number,
  box: TextInkRect,
  light: string,
  dark: string,
  gap = SMALL_LETTERS_GAP,
): TextInkVerdict | null {
  if (sample.width <= 0 || sample.height <= 0 || docWidth <= 0 || docHeight <= 0) return null;
  const scaleX = sample.width / docWidth;
  const scaleY = sample.height / docHeight;
  const scaled: TextInkRect = {
    x: Math.max(0, box.x) * scaleX,
    y: Math.max(0, box.y) * scaleY,
    w: Math.max(1, box.w * scaleX),
    h: Math.max(1, box.h * scaleY),
  };
  return judgeTextInk(scaled, (rect) => cropTextInkSample(sample, rect), light, dark, gap);
}
