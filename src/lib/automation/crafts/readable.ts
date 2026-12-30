/**
 * Whether words on a finished picture can be read: held against the pixels right beside each letter, not against a mean
 * color or the color they were given. The letters are known from their own layer, so nothing is guessed from light and dark.
 */
import { isEmpty, wider, within } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import { srgbToLinear } from '@/lib/color/color';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

export interface Lettering {
  /** The words alone, as `words()` or a text layer gives them: straight alpha, whatever their color. */
  readonly letters: Pixels;
  /** Where they lie on the finished picture. */
  readonly left: number; readonly top: number;
  /** Height of the type, in pixels of the finished picture. */
  readonly size: number;
  readonly bold?: boolean;
}
/** `faint`: too like what is beside them. `busy`: a restless ground, and not strong enough for it. `small`: gone on a phone. */
export type Fault = 'faint' | 'busy' | 'small';
export interface Readable {
  /** WCAG contrast, 1 to 21, that a tenth of the outline stays under: one bad letter in ten is enough. */
  readonly contrast: number;
  readonly need: number;
  /** APCA lightness contrast without its sign, read the same way. */
  readonly light: number;
  /** What is left of the contrast when the whole picture is as wide as a phone. */
  readonly onPhone: number;
  readonly faults: readonly Fault[];
}

/** WCAG 2.2: 4.5 for words, 3 for large ones, from 24 pixels on or 18.66 when bold; under 3 nothing counts as seen. */
const WORDS = 4.5, LARGE = 3, LARGE_FROM = 24, LARGE_BOLD_FROM = 18.66;
/** APCA is a draft: under these it is no fault by itself, only on a busy ground. */
const LIGHT = 60, LIGHT_LARGE = 45;
/** Of linear light, over blocks of a sixth of the type: from here on a ground is busy. Taken over from the old design checks. */
const EDGES = 0.03, SPREAD = 0.15;
/** So much of the contrast must be left on a phone. By itself it would refuse black hairlines on white, which are still read. */
const LEFT = 0.4;
/** Widths at which a shop's picture is mostly seen, on a page and on a phone. */
const PAGE = 1000, PHONE = 360;
/** Alpha under which there is no letter; the share of the strongest alpha that is its core, for a thin stroke never gets full; and how far beside it one looks, as a share of the type. */
const NONE = 8, CORE = 0.8, BESIDE = 0.15;
const TENTH = 0.1, SAMPLES = 65_536;

/** Not the sRGB curve: APCA counts with the plain power of a screen, and gives wrong numbers near black with any other. */
const SCREEN = Float64Array.from({ length: 256 }, (_, value) => (value / 255) ** 2.4);

const ratio = (one: number, other: number): number => (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
/** APCA 0.98G-4g; every number is the published one. Dark on light and light on dark have powers of their own. */
function lightness(words: number, ground: number): number {
  const lifted = (y: number): number => (y > 0.022 ? y : y + (0.022 - y) ** 1.414), w = lifted(words), g = lifted(ground);
  if (Math.abs(g - w) < 0.0005) return 0;
  const by = 1.14 * (g > w ? g ** 0.56 - w ** 0.57 : w ** 0.62 - g ** 0.65);
  return by < 0.1 ? 0 : (by - 0.027) * 100;
}
const tenth = (values: Float32Array): number => values.sort()[Math.floor(values.length * TENTH)]!;

interface Blocks { readonly across: number; readonly light: Float64Array; readonly cover: Float64Array; readonly count: Float64Array }

/** Null when no letter, or nothing beside one, lies on the picture. */
export function readable(shown: Pixels, { bold = false, left, letters, size, top }: Lettering): Readable | null {
  const { data } = shown, x0 = Math.round(left), y0 = Math.round(top), reach = Math.max(2, Math.round(size * BESIDE));
  const at = within(wider({ left: x0, top: y0, right: x0 + letters.width, bottom: y0 + letters.height }, reach), shown);
  let most = 0;
  for (let p = 3; p < letters.data.length; p += 4) most = Math.max(most, letters.data[p]!);
  if (isEmpty(at) || most < NONE) return null;

  const width = at.right - at.left, height = at.bottom - at.top, cover = new Float32Array(width * height), core = new Uint8Array(width * height);
  const pixel = (x: number, y: number): number => ((y + at.top) * shown.width + x + at.left) * 4;
  const cell = Math.max(8, Math.round(size)), cells = Math.ceil(width / cell), inks = new Float64Array(cells * Math.ceil(height / cell) * 3), ink = [0, 0, 0];
  const wcag = (q: number): number => 0.2126 * SRGB8_TO_LINEAR[data[q]!]! + 0.7152 * SRGB8_TO_LINEAR[data[q + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[data[q + 2]!]!;
  const screen = (q: number): number => 0.2126729 * SCREEN[data[q]!]! + 0.7151522 * SCREEN[data[q + 1]!]! + 0.072175 * SCREEN[data[q + 2]!]!;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x + at.left - x0, v = y + at.top - y0;
    if (u < 0 || v < 0 || u >= letters.width || v >= letters.height) continue;
    const alpha = letters.data[(v * letters.width + u) * 4 + 3]!, p = y * width + x;
    if (alpha < NONE) continue;
    cover[p] = alpha / most;
    if (cover[p]! < CORE) continue;
    core[p] = 1;
    const q = pixel(x, y), to = (Math.floor(y / cell) * cells + Math.floor(x / cell)) * 3, one = [wcag(q), screen(q), 1];
    for (let n = 0; n < 3; n += 1) { inks[to + n]! += one[n]!; ink[n]! += one[n]!; }
  }

  const near = grown(core, width, height, reach);
  let ring = 0;
  for (let p = 0; p < near.length; p += 1) { if (cover[p] || data[pixel(p % width, Math.floor(p / width)) + 3]! < 128) near[p] = 0; ring += near[p]!; }
  if (!ink[2] || !ring) return null;
  const step = Math.ceil(ring / SAMPLES), contrasts = new Float32Array(Math.ceil(ring / step)), lights = new Float32Array(contrasts.length);
  let ground = 0;
  for (let p = 0, seen = 0, n = 0; p < near.length; p += 1) {
    if (!near[p] || (seen++) % step) continue;
    const x = p % width, y = Math.floor(p / width), q = pixel(x, y), from = (Math.floor(y / cell) * cells + Math.floor(x / cell)) * 3, isOwn = inks[from + 2]! >= 4, count = isOwn ? inks[from + 2]! : ink[2];
    const beside = wcag(q);
    ground += beside;
    contrasts[n] = ratio((isOwn ? inks[from]! : ink[0]!) / count, beside);
    lights[n] = lightness((isOwn ? inks[from + 1]! : ink[1]!) / count, screen(q));
    n += 1;
  }

  /** Means of the stored values, as a browser makes a picture smaller; only then turned into light. */
  const inBlocks = (edge: number, isGround: boolean): Blocks => {
    const across = Math.ceil(width / edge), many = across * Math.ceil(height / edge), sums = new Float64Array(many * 3), covers = new Float64Array(many), count = new Float64Array(many);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const p = y * width + x, q = pixel(x, y), to = Math.floor(y / edge) * across + Math.floor(x / edge);
      if ((isGround && cover[p]) || data[q + 3]! < 128) continue;
      for (let c = 0; c < 3; c += 1) sums[to * 3 + c]! += data[q + c]!;
      covers[to]! += cover[p]!; count[to]! += 1;
    }
    const of = (k: number, c: number): number => srgbToLinear(sums[k * 3 + c]! / 255 / Math.max(1, count[k]!));
    return { across, cover: covers, count, light: Float64Array.from({ length: many }, (_, k) => 0.2126 * of(k, 0) + 0.7152 * of(k, 1) + 0.0722 * of(k, 2)) };
  };
  const seenSize = size * Math.min(1, PAGE / shown.width), isLarge = seenSize >= (bold ? LARGE_BOLD_FROM : LARGE_FROM), need = isLarge ? LARGE : WORDS;
  const contrast = tenth(contrasts), light = tenth(lights), full = ratio(ink[0]! / ink[2], ground / contrasts.length), smaller = shown.width / PHONE, onPhone = smaller > 1 ? leftOf(inBlocks(smaller, false)) : full;
  const faults: Fault[] = [];
  if (contrast < need) faults.push('faint');
  if (light < (isLarge ? LIGHT_LARGE : LIGHT)) { const edge = Math.max(4, Math.round(size / 6)); if (isBusy(inBlocks(edge, true), edge)) faults.push('busy'); }
  if (onPhone < LARGE && onPhone - 1 < (full - 1) * LEFT) faults.push('small');
  return { contrast, need, light, onPhone, faults };
}

/** The contrast between what is mostly letter and what is mostly not, once both share their pixels. */
function leftOf({ count, cover, light }: Blocks): number {
  let ink = 0, inks = 0, ground = 0, grounds = 0;
  for (let k = 0; k < light.length; k += 1) { const own = cover[k]!, rest = count[k]! - own; ink += light[k]! * own; inks += own; ground += light[k]! * rest; grounds += rest; }
  return inks > 0 && grounds > 0 ? ratio(ink / inks, ground / grounds) : 1;
}

function isBusy({ across, count, light }: Blocks, edge: number): boolean {
  const isFull = (k: number): boolean => k < count.length && count[k]! >= edge * edge / 2;
  let n = 0, sum = 0, square = 0, steps = 0, pairs = 0;
  for (let k = 0; k < light.length; k += 1) {
    if (!isFull(k)) continue;
    n += 1; sum += light[k]!; square += light[k]! ** 2;
    for (const next of [k % across < across - 1 ? k + 1 : light.length, k + across]) if (isFull(next)) { steps += Math.abs(light[next]! - light[k]!); pairs += 1; }
  }
  // Across and down together, as the limit was set.
  return n > 1 && ((pairs > 0 && 2 * steps / pairs >= EDGES) || Math.sqrt(Math.max(0, square / n - (sum / n) ** 2)) >= SPREAD);
}

/** For the writer: what is the matter first, then what helps. Null when all is well. */
export function readableInWords(called: string, { contrast, faults, need, onPhone }: Readable): string | null {
  if (!faults.length) return null;
  const isBesideBad = faults.includes('faint') || faults.includes('busy');
  const wrong = [
    faults.includes('faint') ? `in part they hardly stand out from what is beside them (contrast ${contrast.toFixed(1)}, needed ${need.toString()})` : '',
    faults.includes('busy') ? 'the ground behind them is restless' : '',
    faults.includes('small') ? `on a phone their strokes melt into the ground (contrast ${onPhone.toFixed(1)} is left)` : '',
  ].filter(Boolean).join('; ');
  return `the words “${called}” are hard to read: ${wrong}. ${[isBesideBad ? 'Lay an even plate behind them, or take a color far from the ground.' : '', faults.includes('small') ? 'Make them larger or bold.' : ''].filter(Boolean).join(' ')}`;
}
