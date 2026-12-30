/** How far two colors lie apart as a person sees them, and how much of each a pixel holds that both share. */
export type Tone = readonly [number, number, number];

/** The light a color may lie in and still be the same: from deep shade to a gleam. */
export const SHADE = [0.35, 1.4] as const;
export const apart = (one: Tone, other: Tone): number => { const [r, g, b] = [one[0] - other[0], one[1] - other[1], one[2] - other[2]]; return Math.hypot((r * 0.3 + g * 0.59 + b * 0.11) * 0.7, (r - g) * 0.8, (b - g) * 0.8); };
/** To a color in the shade or light that fits best. */
export const toShaded = (one: Tone, color: Tone, [least, most]: readonly [number, number] = SHADE): number => { const long = color.reduce((sum, value) => sum + value * value, 0) || 1, by = Math.min(most, Math.max(least, one.reduce((sum, value, c) => sum + value * color[c]!, 0) / long)); return apart(one, [color[0] * by, color[1] * by, color[2] * by]); };

/** White, gray and black are colors of their own, and not one in more or less light. */
const GRAY = 26, NEAR_GRAY = [0.8, 1.2] as const;
export const toSame = (one: Tone, color: Tone): number => toShaded(one, color, Math.max(...color) - Math.min(...color) < GRAY ? NEAR_GRAY : SHADE);

/** A fine print and its thing share most pixels. So far off a mixture of both nothing else is meant; so much of the print or of the thing is noise; and so strongly a mixture is held to the light of both, where print and thing differ in light alone. */
export const MIXED = [10, 30] as const;
const NOISE = 0.12, HELD = 40 ** 2;
/** How much of a pixel is print, 0 to 1, in which light it lies, and how far it is off such a mixture. */
export function shareOf(one: Tone, print: Tone, main: Tone): { readonly share: number; readonly light: number; readonly off: number } {
  const dot = (a: Tone, b: Tone): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], pp = dot(print, print) + HELD, mm = dot(main, main) + HELD, pm = dot(print, main) + HELD, p1 = dot(print, one) + HELD, m1 = dot(main, one) + HELD, det = pp * mm - pm * pm;
  let p = det > 1 ? (p1 * mm - m1 * pm) / det : 0, m = det > 1 ? (m1 * pp - p1 * pm) / det : m1 / mm;
  if (p < 0) { p = 0; m = m1 / mm; } else if (m < 0) { m = 0; p = p1 / pp; }
  const light = p + m;
  return { light, off: apart(one, [print[0] * p + main[0] * m, print[1] * p + main[1] * m, print[2] * p + main[2] * m]), share: Math.min(1, Math.max(0, (p / Math.max(1e-6, light) - NOISE) / (1 - 2 * NOISE))) };
}
