/** Linear light as it is shown, 0 to 255 with its fractions, by a table; dark values have a finer one. For whatever paints millions of pixels. */
import { linearToSrgbChannel } from '@/lib/color/color';

const FINE = 4096, DIM = 1 / 32, SHOWN = Float32Array.from({ length: FINE + 2 }, (_, n) => linearToSrgbChannel(Math.min(1, n / FINE)) * 255), DIMLY = Float32Array.from({ length: FINE + 2 }, (_, n) => linearToSrgbChannel(n / FINE * DIM) * 255);
export const shownOf = (light: number): number => (light >= 1 ? 255 : light >= DIM ? SHOWN[(light * FINE + 0.5) | 0]! : light > 0 ? DIMLY[(light / DIM * FINE + 0.5) | 0]! : 0);
/** A photo has grain, and without it an even slope shows its steps: two throws of a die, -1 to 1, the same for the same place. */
export const grainAt = (n: number): number => { const one = Math.imul(n ^ (n >>> 13), 0x9e3779b1) ^ (n * 0x85ebca6b); return ((one >>> 24) - (one >>> 8 & 255)) / 255; };
