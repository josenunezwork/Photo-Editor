/**
 * A file in Adobe RGB or Display P3 keeps its own numbers for its colors. Everything a program sees or saves as a picture is sRGB:
 * numbers change where pictures and colors leave a file or come into it, and nowhere else.
 */
import { createSrgbConverter, isSrgbEquivalent, parseIccProfile, srgbDecode, type ParsedIccProfile } from '@/lib/image/tiffIcc';

import type { Resource } from './container';
import { colorText, readColor, type Picture } from './pictures';

export interface FileColors { out(picture: Picture): Picture; into(picture: Picture): Picture; outColor(color: string): string; intoColor(color: string): string }
export const SAME: FileColors = { out: (one) => one, into: (one) => one, outColor: (one) => one, intoColor: (one) => one };

/** The other way round: linear sRGB to the numbers of the file. */
function backTo({ curves, toLinearSrgb: m }: ParsedIccProfile): (rgb: readonly number[]) => number[] {
  const [a, b, c, d, e, f, g, h, i] = m as number[] as [number, number, number, number, number, number, number, number, number], det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const back = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((one) => one / det), STEPS = 16_383;
  const levels = curves.map((curve) => {
    const light = Array.from({ length: 256 }, (_, level) => curve(level / 255)), table = new Uint8Array(STEPS + 1);
    // Steps are even in the root of the light, so that dark tones keep theirs.
    for (let step = 0, level = 0; step <= STEPS; step += 1) { const wanted = (step / STEPS) ** 2; while (level < 255 && (light[level]! + light[level + 1]!) / 2 < wanted) level += 1; table[step] = level; }
    return table;
  });
  const linear = Array.from({ length: 256 }, (_, level) => srgbDecode(level / 255));
  return ([red, green, blue]) => { const r = linear[red!]!, l = linear[green!]!, u = linear[blue!]!; return levels.map((table, at) => table[Math.round(Math.sqrt(Math.min(1, Math.max(0, back[at * 3]! * r + back[at * 3 + 1]! * l + back[at * 3 + 2]! * u))) * STEPS)]!); };
}

const profileOf = (resources: readonly Resource[]): Uint8Array | undefined => resources.find(({ id }) => id === 1039)?.data;
/** The numbers of both files mean the same colors. */
export function haveSameNumbers(one: readonly Resource[], other: readonly Resource[]): boolean {
  const a = profileOf(one), b = profileOf(other);
  return (colorsOf(one) === SAME && colorsOf(other) === SAME) || (a !== undefined && a.length === b?.length && a.every((byte, at) => byte === b[at]));
}
/** Every red, green and blue in the settings of effects, in their gradients, too, through `change`. */
export function withEffectColors<T>(value: T, change: (color: string) => string): T {
  if (Array.isArray(value)) return value.map((one: unknown) => withEffectColors(one, change)) as T;
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if ('r' in value && 'g' in value && 'b' in value) { const [r, g, b] = readColor(change(colorText([value.r, value.g, value.b] as number[]))); return { ...value, r, g, b }; }
  return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, withEffectColors(own as unknown, change)])) as T;
}

const known = new WeakMap<Uint8Array, FileColors | null>();
/** Null: it has colors of its own that cannot be read here, and its numbers are taken as they are. */
export function colorsOf(resources: readonly Resource[]): FileColors | null {
  const profile = profileOf(resources);
  if (!profile) return SAME;
  const before = known.get(profile);
  if (before !== undefined) return before;
  let made: FileColors | null = null;
  try {
    const parsed = parseIccProfile(profile);
    if (parsed.kind === 'rgb') {
      if (isSrgbEquivalent(parsed)) made = SAME;
      else {
        const to = createSrgbConverter(parsed, 255, false), back = backTo(parsed);
        const out = (picture: Picture): Picture => { const { data } = picture, next = new Uint8ClampedArray(data); to.convertRgba8(new Uint8Array(data.buffer, data.byteOffset, data.length), 0, 4, data.length / 4, new Uint8Array(next.buffer), 0); return { ...picture, data: next }; };
        const into = (picture: Picture): Picture => {
          const next = new Uint8ClampedArray(picture.data);
          let last = -1, color: number[] = [];
          for (let at = 0; at < next.length; at += 4) { const own = next[at]! << 16 | next[at + 1]! << 8 | next[at + 2]!; if (own !== last) { last = own; color = back([next[at]!, next[at + 1]!, next[at + 2]!]); } next.set(color, at); }
          return { ...picture, data: next };
        };
        made = {
          out, into, intoColor: (color) => { const [r, g, b] = back(readColor(color)); return colorText([r!, g!, b!]); },
          outColor: (color) => { const rgb = new Uint8Array(4); to.convert(...readColor(color) as [number, number, number], rgb, 0); return colorText([rgb[0]!, rgb[1]!, rgb[2]!]); },
        };
      }
    }
  } catch { /* A table in place of three curves, or a damaged one. */ }
  // Photoshop's own sRGB is named, also where its curves are a little different.
  if (!made && /sRGB/u.test(new TextDecoder('latin1').decode(profile).replaceAll('\0', ''))) made = SAME;
  known.set(profile, made);
  return made;
}
