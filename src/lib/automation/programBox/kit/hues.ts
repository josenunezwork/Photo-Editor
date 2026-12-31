/** Colors as the eye weighs them, and what is left of one when the light is taken out: by that a beige cloth is told from a green sofa, in sun and in shade. */
/** Light says less than color: the same stuff lies in sun and in shade. */
export const LIGHT = 0.7;
const COLOR = 2.4;
/** Light, red to green, yellow to blue, in OKLab, weighed. */
export type Tone = readonly [number, number, number];
/** How far a color goes toward red, and toward yellow, for the light it has. */
export type Hue = readonly [number, number];
const LINE = Float32Array.from({ length: 256 }, (_, n) => { const one = n / 255; return one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4; });
export function toneOf(r: number, g: number, b: number): Tone {
  const x = LINE[r]!, y = LINE[g]!, z = LINE[b]!, l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z), m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z), s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return [LIGHT * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), COLOR * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s), COLOR * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)];
}
/** In the dark there is only noise in a hue: it goes toward gray. And sun and sky move a color between yellow and blue, hardly between red and green: that says more. */
const DARK = 0.12, WARM = 0.35;
export const hueOf = ([light, a, b]: Tone): Hue => { const by = light / LIGHT + DARK; return [a / COLOR / by, b / COLOR / by]; };
export const offHue = (one: Hue, other: Hue): number => Math.hypot(one[0] - other[0], (one[1] - other[1]) * WARM);
