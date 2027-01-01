/** Whether a finished picture has the size or the shape that a wish gives in numbers; and what a program can measure of it, for whoever looks: a ground is asked for in words, and words are not read here. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { dimensionText } from '@/lib/shell/copyFormat';

/** A pixel is as it was within so many of 255. */
const SAME = 4;
/** A picture may be off by a pixel, and a shape by this share. */
const SHAPE = 0.01;

type Results = ProgramBoxOutcome['results'];
export interface Named {
  readonly size?: readonly [number, number];
  /** Width to height, where no size was named. */
  readonly shape?: readonly [number, number];
}

/** What is wrong with it, or null. */
function wrongIn(one: Results[number], { shape, size }: Named): string | null {
  if (one.kind !== 'picture') return null;
  const { height, width } = one;
  if (size && (width !== size[0] || height !== size[1])) return `“${one.name}” is ${dimensionText(width, height)} and not ${dimensionText(...size)}`;
  if (shape && Math.abs((width / height) / (shape[0] / shape[1]) - 1) > SHAPE + 1 / Math.min(width, height)) return `“${one.name}” is ${dimensionText(width, height)}, and that is not ${shape.join(' to ')}`;
  return null;
}
/** In words for whoever made them; null when one finished file has all that was named. */
export function notAsNamed(named: Named, results: Results): string | null {
  if (!(named.size ?? named.shape) || !results.length) return null;
  const wrong = results.map((one) => wrongIn(one, named));
  return wrong.includes(null) ? null : wrong[0]!;
}

/** Colors along the edges that are so near to each other are told as one; what is less than this share of the edges is not told. */
const NEAR = 6, LEAST_TOLD = 0.04, MOST_TOLD = 4;
const shareOf = (part: number, all: number): string => `${Math.round(part / all * 100).toString()} %`;
const MEASURED = 'Measured by a program in the finished picture:';
/** Whether a sentence is one of these, and no fault. */
export const isMeasured = (words: string): boolean => words.startsWith(MEASURED);
/** What a program can measure of a finished picture and no eye can: its sides, the colors along its edges, and how much of it is see-through. Measures, and no word on whether they are right. */
export function measuredIn({ data, height, width }: Pixels, before: Pixels | null): string {
  const each = new Map<number, number>(), isSame = before !== null && before.width === width && before.height === height;
  let all = 0, clear = 0, old = 0;
  const see = (x: number, y: number): void => {
    const at = (y * width + x) * 4, color = (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!;
    all += 1;
    if (isSame && [0, 1, 2, 3].every((c) => Math.abs(before.data[at + c]! - data[at + c]!) <= SAME)) old += 1;
    if (data[at + 3]! < 8) { clear += 1; return; }
    each.set(color, (each.get(color) ?? 0) + 1);
  };
  for (let x = 0; x < width; x += 3) { see(x, 0); see(x, height - 1); }
  for (let y = 0; y < height; y += 3) { see(0, y); see(width - 1, y); }
  let through = 0, whole = 0;
  for (let at = 3; at < data.length; at += 4 * 7) { whole += 1; if (data[at]! < 8) through += 1; }
  const colors: { readonly of: number; many: number }[] = [], isNear = (one: number, other: number): boolean => [16, 8, 0].every((by) => Math.abs(((one >> by) & 255) - ((other >> by) & 255)) <= NEAR);
  // The one that most pixels have to the last digit stands for those near it: a speck of another white does not make white off white.
  for (const [of, many] of [...each].sort(([, one], [, other]) => other - one)) { const near = colors.find((one) => isNear(one.of, of)); if (near) near.many += many; else if (colors.length < 60) colors.push({ of, many }); }
  const told = colors.sort((one, other) => other.many - one.many).slice(0, MOST_TOLD).filter(({ many }) => many >= all * LEAST_TOLD).map(({ many, of }) => `${shareOf(many, all)} ${many === each.get(of) ? 'exactly' : 'about'} #${of.toString(16).padStart(6, '0')}`);
  const shape = width === height ? 'exactly square' : `${(Math.max(width, height) / Math.min(width, height)).toFixed(2)} times as ${width > height ? 'wide as high' : 'high as wide'}`, edges = [...(clear ? [`${shareOf(clear, all)} see-through`] : []), ...told].join(', ') || 'many colors, none of them much';
  return [`${MEASURED} it is ${dimensionText(width, height)}, ${shape}.`, `Along its four edges: ${edges}.`, through ? `${through / whole < 0.005 ? 'Less than 1 %' : shareOf(through, whole)} of the picture is see-through.` : 'No part of it is see-through.', ...(isSame ? [`${shareOf(old, all)} of its edges are as they were in the photo.`] : [])].join(' ');
}
/** The same for whoever looks. */
export const measuredOf = (now: Pixels, before: Pixels | null): string => `${measuredIn(now, before)} These are measures. Whether they are what was asked for is yours to say, by the wish.`;
