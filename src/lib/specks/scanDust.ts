/**
 * Whether the whole photo is dusty. One bold mark may be a lock, a switch or an eye, and is left alone. Many of them, no
 * two alike, gray, ragged and lying wherever there is room, are what a scanner leaves on a print or a slide.
 */
import { alike, ramp, type Mark } from './mark';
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

/** Whether the light marks on the dark are stars or far lamps: many points of light, all of about one size. */
export function isStarry(lone: readonly LoneMark[]): boolean {
  const onDark = lone.filter(({ mark, background }) => !mark.dark && !mark.long && background < 110 && mark.peak >= 6 * mark.floor);
  const points = onDark.filter(({ look }) => look.glow > 0.5).map(({ look }) => look.across).sort((a, b) => a - b);
  const plain = onDark.filter(({ look }) => look.glow < 0.35 && look.across >= 3).length;
  return points.length >= 8 && points.length >= 2 * plain && points[Math.floor(points.length * 0.8)]! < 2.4 * points[Math.floor(points.length * 0.2)]!;
}
