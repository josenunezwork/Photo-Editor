/**
 * Colors as the eye orders them (Björn Ottosson's Oklab): equal steps in these numbers look equally large. The numbers
 * are those of `marketplace/color.ts`, which sits some layers above this folder.
 */

/** Lightness 0 to 1, strength (0 is gray), and hue in degrees. */
export interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

/** Linear sRGB, 0 to 1, as lightness, green to red, and blue to yellow. */
export function oklabOf(red: number, green: number, blue: number): readonly [l: number, a: number, b: number] {
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklchOf(red: number, green: number, blue: number): Oklch {
  const [l, a, b] = oklabOf(red, green, blue);
  return { l, c: Math.hypot(a, b), h: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360 };
}

/** Back to linear sRGB; below 0 or above 1 where the screen cannot show the color. */
export function linearRgbOf({ c, h, l }: Oklch): readonly [red: number, green: number, blue: number] {
  return linearRgbOfLab(l, c * Math.cos(h * Math.PI / 180), c * Math.sin(h * Math.PI / 180));
}

export function linearRgbOfLab(l: number, a: number, b: number): readonly [red: number, green: number, blue: number] {
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}
