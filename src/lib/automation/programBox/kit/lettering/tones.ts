/** Few colors, all from the photo: a dark and a light one with a breath of its own hue, and the color of the thing. */
import type { Box, Picture, Rgb } from '@/lib/automation/programBox/kit/pictures';

const part = (value: number): number => { const one = value / 255; return one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4; };
export const lightOf = ([r, g, b]: readonly number[]): number => 0.2126 * part(r!) + 0.7152 * part(g!) + 0.0722 * part(b!);
/** 1 to 21, as the rules for readable text count it. */
export const between = (one: number, other: number): number => (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);

/** How well letters read on a ground, as eyes see it: on middle tones light letters win, though the rule above prefers dark ones. 0.45 is enough for large words, 0.55 for small ones. */
export const reads = (letters: number, ground: number): number => 1.14 * (ground > letters ? ground ** 0.56 - letters ** 0.57 : letters ** 0.62 - ground ** 0.65);

export function toHsl([r, g, b]: readonly number[]): [number, number, number] {
  const [x, y, z] = [r! / 255, g! / 255, b! / 255], most = Math.max(x, y, z), least = Math.min(x, y, z), l = (most + least) / 2, d = most - least;
  if (!d) return [0, 0, l];
  return [(most === x ? (y - z) / d + 6 : most === y ? (z - x) / d + 2 : (x - y) / d + 4) % 6 * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
export function fromHsl(h: number, s: number, l: number): Rgb {
  const one = (n: number): number => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [one(0), one(8), one(4)];
}

/** Colors at up to about 4000 places of a box. */
export function samples({ data, height, width }: Picture, box: Box): Rgb[] {
  const left = Math.max(0, Math.floor(box.left)), top = Math.max(0, Math.floor(box.top)), right = Math.min(width, Math.ceil(box.right)), bottom = Math.min(height, Math.ceil(box.bottom)), step = Math.max(1, Math.sqrt(Math.max(0, (right - left) * (bottom - top)) / 4000)), out: Rgb[] = [];
  for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) { const at = (Math.floor(y) * width + Math.floor(x)) * 4; if (data[at + 3]! > 127) out.push([data[at]!, data[at + 1]!, data[at + 2]!]); }
  return out;
}
export const mean = (all: readonly Rgb[]): Rgb => [0, 1, 2].map((n) => all.reduce((sum, one) => sum + one[n]!, 0) / Math.max(1, all.length)) as unknown as Rgb;

export interface Tones { readonly dark: Rgb; readonly light: Rgb; /** The strongest color of the thing itself; null when it has none to speak of. */ readonly accent: Rgb | null }
export function tonesOf(photo: Picture, keep: readonly Box[]): Tones {
  const all = samples(photo, { left: 0, top: 0, right: photo.width, bottom: photo.height }).sort((one, other) => lightOf(one) - lightOf(other)), some = Math.ceil(all.length / 5);
  const [dh, ds] = toHsl(mean(all.slice(0, some))), [lh, ls] = toHsl(mean(all.slice(-some)));
  const bins = Array.from({ length: 18 }, (): Rgb[] => []), things = keep.flatMap((box) => { const x = (box.right - box.left) * 0.15, y = (box.bottom - box.top) * 0.15; return samples(photo, { left: box.left + x, top: box.top + y, right: box.right - x, bottom: box.bottom - y }); });
  for (const one of things) { const [h, s, l] = toHsl(one); if (s > 0.3 && l > 0.12 && l < 0.9) bins[Math.floor(h / 20) % 18]!.push(one); }
  const [most] = bins.sort((one, other) => other.length - one.length);
  return { dark: fromHsl(dh, Math.min(ds, 0.3), 0.12), light: fromHsl(lh, Math.min(ls, 0.35), 0.975), accent: most!.length > things.length * 0.2 ? mean(most!) : null };
}
/** The same color, as much darker or lighter as reads on that ground; null when little of it would be left. */
export function readable(color: Rgb, ground: number, least: number): Rgb | null {
  const [h, s, l] = toHsl(color), way = ground > 0.2 ? -0.02 : 0.02;
  for (let now = l, n = 0; n < 20 && now > 0.12 && now < 0.92; now += way, n += 1) { const one = fromHsl(h, s, now); if (between(lightOf(one), ground) >= least) return one; }
  return null;
}
