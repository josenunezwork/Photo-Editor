/**
 * What an image model really changed. It draws every pixel anew, so nothing is the same to the byte; a change is what
 * stands out from how much this picture differs everywhere: another color over a few pixels, or a faint one over many
 * (light, a shadow). Lines that lie a hair beside their place are no change.
 */
import { made, soft, softer, lightOf, under, type Plane, type Planes } from './plane';

const FINE = { least: 9, most: 24 }, FAINT = { least: 3.5, most: 9 }, TIMES = 6;
/** An edge drawn this many pixels beside its place is the same edge. */
const HAIR = 0.8;

export interface Change {
  /** 1 and more where it changed, for each pixel. */
  readonly much: Plane;
  /** By how many steps of 255, over a few pixels without the lines that are a hair off, and over many. */
  readonly near: Plane; readonly wide: Plane;
  /** What of `near` is no slow light: another form, which would show twice under a fade. */
  readonly odd: Plane;
  /** So much of a difference is only a line that lies a hair beside its place. */
  readonly hair: Plane;
  /** From here on it counts. */
  readonly nearLimit: number; readonly wideLimit: number;
}
export function changeOf(was: Planes, now: Planes): Change {
  const { height, width } = was[0], long = Math.max(width, height), fine = Math.max(1, Math.round(long / 800)), faint = Math.max(5, Math.round(long / 110));
  const steep = [was, now].map((of) => { const light = lightOf(of), out = made(light, (p) => { const x = p % width, l = light.of; return Math.max(Math.abs((l[x < width - 1 ? p + 1 : p]! - l[x ? p - 1 : p]!) / 2), Math.abs((l[p + width < l.length ? p + width : p]! - l[p >= width ? p - width : p]!) / 2)); }); return soft(out, fine); }) as [Plane, Plane];
  const near = made(was[0], () => 0), wide = made(was[0], () => 0), odd = made(was[0], () => 0);
  was.forEach((of, c) => { const off = made(of, (p) => now[c]!.of[p]! - of.of[p]!), a = soft(off, fine), b = softer(off, faint); for (let p = 0; p < off.of.length; p += 1) { near.of[p] = Math.max(near.of[p]!, Math.abs(a.of[p]!)); wide.of[p] = Math.max(wide.of[p]!, Math.abs(b.of[p]!)); odd.of[p] = Math.max(odd.of[p]!, Math.abs(a.of[p]! - b.of[p]!)); } });
  const hair = made(near, (p) => HAIR * 2 * Math.min(steep[0].of[p]!, steep[1].of[p]!));
  for (let p = 0; p < near.of.length; p += 1) { near.of[p] = Math.max(0, near.of[p]! - hair.of[p]!); odd.of[p] = Math.max(0, odd.of[p]! - hair.of[p]!); }
  const limit = (of: Plane, { least, most }: typeof FINE): number => Math.min(most, Math.max(least, TIMES * under(of.of, 0.3))), nearLimit = limit(near, FINE), wideLimit = limit(wide, FAINT);
  return { near, wide, odd, hair, nearLimit, wideLimit, much: made(near, (p) => Math.max(near.of[p]! / nearLimit, wide.of[p]! / wideLimit)) };
}
