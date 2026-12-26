/**
 * Whether the whole photo is dusty. One bold mark may be a lock, a switch or an eye, and is left alone. Many of them, no
 * two alike, gray, ragged and lying wherever there is room, are what a scanner leaves on a print or a slide.
 *
 * On the plain backdrop of a shop photo even one is dust: locks and switches sit on a thing, and nothing holds them there.
 */
import { alike, LEVEL, ramp, type Mark } from './mark';
import type { MarkLook } from './markLook';

/** A mark that passed every test of its own place. */
export interface LoneMark {
  readonly mark: Mark;
  readonly look: MarkLook;
  /** Brightness of what it lies on, in levels. */
  readonly background: number;
  /** How calm its place is, 0 to 1. */
  readonly calm: number;
}

const COLUMNS = 4, ROWS = 3;

/** Whether two marks could come from one mould: dust never repeats itself, locks and stars do. */
function alikeInAll(a: Mark, b: Mark): boolean {
  if (a.dark !== b.dark || !alike(a.pixels.length, b.pixels.length, 1.5) || !alike(a.peak, b.peak, 1.2)) return false;
  const slim = a.halfWidth / a.halfLength;
  return Math.abs(slim - b.halfWidth / b.halfLength) < 0.15 && (slim > 0.8 || Math.abs(Math.sin(a.angle - b.angle)) < 0.35);
}

/** How much of each block's pixels stand out, and how grainy the rest is. */
export interface Ground {
  readonly block: number;
  readonly across: number;
  readonly down: number;
  readonly clear: Uint16Array;
  readonly grain: Float32Array;
}

/** Whether a mark's own look fits scan dust. Too faint to tell counts as no. */
export const looksLikeScanDust = ({ mark, look }: Pick<LoneMark, 'mark' | 'look'>) => mark.contrast >= 30 && look.across >= 3
  && look.glow < 0.45 && !look.disc && !look.colored && !look.freckle;

/** The marks nothing else in the photo looks like, but for `spare` others. By chance a few of the many of one size are twins. */
export function withoutTwins<T extends { readonly mark: Mark }>(some: readonly T[], marks: readonly Mark[], spare = 1): T[] {
  const others = marks.filter((mark) => mark.peak >= 40);
  return some.filter(({ mark }) => {
    const size = others.filter((other) => other !== mark && other.dark === mark.dark && alike(other.pixels.length, mark.pixels.length, 1.5));
    return size.filter((other) => alikeInAll(mark, other)).length <= spare + 0.1 * size.length;
  });
}

/** How surely dust lies all over the photo, 0 to 1, and how far it usually stands out, in levels. */
export function dustAllOver(lone: readonly LoneMark[], marks: readonly Mark[], ground: Ground): { readonly sure: number; readonly bold: number } {
  const { block, across, down, clear, grain } = ground;
  const found = withoutTwins(lone.filter((one) => one.calm >= 0.5 && !one.mark.long && looksLikeScanDust(one)), marks);
  if (found.length < 3) return { sure: 0, bold: 0 };
  const blockOf = ({ mark }: LoneMark) => Math.min(down - 1, Math.floor(mark.y / block)) * across + Math.min(across - 1, Math.floor(mark.x / block));
  const cellOf = (at: number) => Math.floor((Math.floor(at / across) * ROWS) / down) * COLUMNS + Math.floor(((at % across) * COLUMNS) / across);
  const blocks = found.map(blockOf);
  // Dust shows wherever the photo is as calm as where these marks lie.
  const calm = 1.25 * blocks.map((at) => grain[at]!).sort((a, b) => a - b)[Math.floor(blocks.length * 0.8)]!;
  const space = new Float64Array(COLUMNS * ROWS);
  let all = 0;
  grain.forEach((value, at) => {
    if (value > calm || clear[at]! > 0.02 * block * block) return;
    space[cellOf(at)] = space[cellOf(at)]! + 1; all += 1;
  });
  // How many twelfths of the photo as many marks would reach by chance. Pepper stays on its plate, birds in their sky.
  let byChance = 0;
  for (const share of space) byChance += 1 - Math.exp((-found.length * share) / Math.max(1, all));
  return {
    sure: ramp(found.length, 2, 4.5) * ramp(new Set(blocks.map(cellOf)).size / Math.max(1, byChance), 0.55, 0.75),
    bold: found.map(({ mark }) => mark.contrast).sort((a, b) => a - b)[found.length >> 1]!,
  };
}

/**
 * The plain backdrop of a shop photo, 1 for each of its blocks: a sweep of paper, or a wall and a table, that together hold
 * two thirds of the photo's rim. A sky holds less, a plate or a door nothing. `toneOf` is a block's brightness, in levels,
 * below 0 for none.
 */
export function plainBackdrop({ block, across, down, clear, grain }: Ground, toneOf: (at: number) => number): Uint8Array {
  const on = new Uint8Array(across * down), tone = Float32Array.from(on, (_, at) => toneOf(at)), tried = new Uint8Array(on.length);
  const plain = (at: number) => tone[at]! >= 0 && clear[at]! <= 0.02 * block * block && grain[at]! <= 4 * LEVEL;
  const atRim = (at: number) => at < across || at >= on.length - across || at % across === 0 || at % across === across - 1;
  const whole = 2 * (across + down) - 4, grounds: number[][] = [];
  let share = 0;
  for (let from = 0; from < on.length; from += 1) {
    if (tried[from] || !atRim(from) || !plain(from)) continue;
    const held = [from];
    let rim = 0;
    tried[from] = 1;
    // The list grows while it is walked.
    for (const at of held) {
      if (atRim(at)) rim += 1;
      for (const [next, there] of [[at - 1, at % across > 0], [at + 1, at % across < across - 1], [at - across, at >= across], [at + across, at < on.length - across]] as const) {
        if (!there || tried[next] || !plain(next) || Math.abs(tone[next]! - tone[at]!) > 2.5) continue;
        tried[next] = 1;
        held.push(next);
      }
    }
    if (rim < whole / 10) continue;
    share += rim / whole;
    grounds.push(held);
  }
  if (share > 2 / 3) for (const held of grounds) for (const at of held) on[at] = 1;
  return on;
}

/** How surely nothing but the backdrop lies round a mark, 0 to 1, for a good stretch on every side. */
export function outOnBackdrop(mark: Mark, on: Uint8Array, { block, across, down }: Ground): number {
  const reach = Math.max(3, Math.round(0.025 * Math.max(across, down))), x = Math.floor(mark.x / block), y = Math.floor(mark.y / block);
  let held = 0, all = 0;
  for (let v = Math.max(0, y - reach); v <= Math.min(down - 1, y + reach); v += 1) for (let u = Math.max(0, x - reach); u <= Math.min(across - 1, x + reach); u += 1) {
    held += on[v * across + u]!; all += 1;
  }
  return ramp(held / all, 0.85, 0.95);
}

/** Whether the light marks on the dark are stars or far lamps: many points of light, all of about one size. */
export function isStarry(lone: readonly LoneMark[]): boolean {
  const onDark = lone.filter(({ mark, background }) => !mark.dark && !mark.long && background < 110 && mark.peak >= 6 * mark.floor);
  const points = onDark.filter(({ look }) => look.glow > 0.5).map(({ look }) => look.across).sort((a, b) => a - b);
  const plain = onDark.filter(({ look }) => look.glow < 0.35 && look.across >= 3).length;
  return points.length >= 8 && points.length >= 2 * plain && points[Math.floor(points.length * 0.8)]! < 2.4 * points[Math.floor(points.length * 0.2)]!;
}
