/** What the light of a room did to a thing, read off the ground it stands on: a tint that both have is the lamp's, and one that only the ground has is the paper's own color. */
import type { Pixels } from '@/lib/automation/askChain/types';

type Rgb = readonly [number, number, number];

export const luma = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export function tintOf([r, g, b]: Rgb): { readonly warm: number; readonly green: number } {
  const top = Math.max(r, g, b, 64);
  return { warm: (r - b) / top, green: (g - (r + b) / 2) / top };
}

/** The lightest a light or white paper gets in the set, and how far one photo may be moved for it. */
const PAPER = 238, MOST = 1.35, LEAST = 0.8;
/** More tint than this and the paper itself is colored: its photo may be right as it is. */
const COLORED = 0.17;
/** A ground as dark as this is dark on purpose; a little above it only a little light is added, so that two photos of one ground stay alike. */
const DARK = 95;
/** Less tint than this is taken away without asking where it comes from. */
const FAINT = 0.03;
/** Light tints the product too. When the lightest of the product has not half of the tint around it, the paper itself has that color, and the product is right as it is. */
export function isColoredPaper(backdrop: Rgb, lights: Rgb): boolean {
  const { green, warm } = tintOf(backdrop), own = tintOf(lights), size = Math.hypot(warm, green * 2);
  return size > FAINT && own.warm * warm + own.green * green * 4 < size * size / 2;
}
/** What each channel is multiplied by so that the light is neutral, and a light paper as light as the others'; nothing of the product gets lost in white. */
export function evenLightOf(backdrop: Rgb, isPlain: boolean, lights: Rgb): Rgb {
  if (!isPlain || Math.min(...backdrop) < DARK) return [1, 1, 1];
  const { green, warm } = tintOf(backdrop);
  if (Math.hypot(warm, green * 2) > COLORED) return [1, 1, 1];
  const level = luma(backdrop), least = Math.min(...backdrop), most = 1 + (MOST - 1) * Math.min(1, (least - DARK) / (PAPER / MOST - DARK)), wanted = Math.min(Math.max(level, Math.min(PAPER, least * most)), least * MOST), isPaper = isColoredPaper(backdrop, lights);
  const by = backdrop.map((v) => Math.min(MOST, Math.max(LEAST, wanted / (isPaper ? level : v)))), room = Math.min(1, ...by.map((k, c) => 252 / Math.max(1, lights[c]! * k)));
  // All three by the same share less, so that the tint stays gone.
  const out = by.map((k) => Math.round(Math.max(k * Math.max(room, 1 / Math.max(...by)), LEAST) * 1000) / 1000) as unknown as Rgb;
  return out.every((k) => Math.abs(k - 1) < 0.012) ? [1, 1, 1] : out;
}

/** For each channel the level that no more than 0.3 % of the product passes. */
export function lightestOf({ data }: Pixels, cover: Uint8Array): Rgb {
  const levels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let seen = 0;
  for (let p = 0; p < cover.length; p += 3) if (cover[p]! >= 250) { seen += 1; for (let c = 0; c < 3; c += 1) levels[c]![data[p * 4 + c]!]! += 1; }
  return levels.map((counts) => { let level = 255; for (let past = counts[255]!; level > 0 && past <= seen * 0.003; past += counts[level]!) level -= 1; return level; }) as unknown as Rgb;
}
