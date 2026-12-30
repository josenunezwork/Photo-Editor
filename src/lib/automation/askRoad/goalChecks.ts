/** Ticks goals off by script, on finished files as well as on what a turn saved: what a script can say for certain, nobody is asked. */
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { outlineAngle } from '@/lib/automation/programBox/kit/outlineAngle';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { dimensionText } from '@/lib/shell/copyFormat';

import type { Draft } from './goals';
import type { GoalCheck } from './record';

/** Of the rim of a picture, so much shows its ground, within so many of 255. A thing or a label may reach the edge. */
const RIM = 0.55, SAME = 4;
/** A picture may be off by a pixel, and a shape by this share. */
const SHAPE = 0.01;
/** From so many degrees on one sees that it leans. */
const LEANS = 3;

type Shown = Extract<ProgramBoxOutcome['results'][number], { kind: 'picture' }> & { readonly bytes: Uint8Array };
const baseName = (name: string): string => name.slice(name.lastIndexOf('/') + 1).toLowerCase();

/** Whether the ground at the rim is that color, or clear. */
function hasGround({ bytes: data, height, width }: Pick<Shown, 'bytes' | 'height' | 'width'>, ground: string): boolean {
  const to = ground === 'clear' ? null : [1, 3, 5].map((at) => parseInt(ground.slice(at, at + 2), 16));
  let all = 0, right = 0;
  const see = (x: number, y: number): void => { const at = (y * width + x) * 4; all += 1; if (to === null ? data[at + 3]! < 8 : data[at + 3]! > 250 && to.every((one, c) => Math.abs(data[at + c]! - one) <= SAME)) right += 1; };
  for (let x = 0; x < width; x += 3) { see(x, 0); see(x, height - 1); }
  for (let y = 0; y < height; y += 3) { see(0, y); see(width - 1, y); }
  return right >= all * RIM;
}

/** What is wrong with it, or null. */
function wrongIn(one: ProgramBoxOutcome['results'][number], { ground, name, shape, size }: GoalCheck): string | null {
  if (name !== undefined && baseName(one.name) !== name.toLowerCase()) return `there is no file called “${name}”`;
  if (one.kind !== 'picture') return null;
  const { height, width } = one;
  if (size && (width !== size[0] || height !== size[1])) return `“${one.name}” is ${dimensionText(width, height)} and not ${dimensionText(...size)}`;
  if (shape && Math.abs((width / height) / (shape[0] / shape[1]) - 1) > SHAPE + 1 / Math.min(width, height)) return `“${one.name}” is ${dimensionText(width, height)}, and that is not ${shape.join(' to ')}`;
  if (ground && !one.packed && !hasGround(one as Shown, ground)) return ground === 'clear' ? `the ground of “${one.name}” is not clear` : `the ground of “${one.name}” is not ${ground} at its edges`;
  return null;
}

/** For each goal that a script finds not true: its number, and why, in words for the person. One finished file must have all that a goal asks for. */
export function missedByScript(goals: readonly Draft[], numbers: readonly number[], results: ProgramBoxOutcome['results']): { readonly goal: number; readonly why: string }[] {
  return numbers.flatMap((goal) => {
    const { check, what } = goals[goal]!, { ground, name, shape, size } = check;
    if (!(size ?? shape ?? name ?? ground) || !results.length) return [];
    const wrong = results.map((one) => wrongIn(one, check));
    if (wrong.includes(null)) return [];
    // Of several files the one that comes nearest is told: it has the name, or is at least a picture.
    return [{ goal, why: `Not done: ${what} In the finished files ${wrong.find((one) => one && !one.startsWith('there is no file')) ?? wrong[0]!}.` }];
  });
}

/** A thing that was to be set straight and still leans, in what a turn saved. */
export function stillLeans(goals: readonly Draft[], numbers: readonly number[], results: ProgramBoxOutcome['results']): { readonly goal: number; readonly why: string }[] {
  return numbers.flatMap((goal) => (goals[goal]!.check.isLevel ? results.flatMap((one) => {
    const angle = one.kind === 'picture' && !one.packed ? outlineAngle({ width: one.width, height: one.height, data: one.bytes }) : null;
    return angle !== null && Math.abs(angle) >= LEANS ? [{ goal, why: `“${one.name}” still leans: by its outline it is to be turned by ${Math.round(angle).toString()} degrees more, clockwise, to lie level.` }] : [];
  }) : []));
}

/** So far may its light be off, of 255, when it was laid on another ground; and so much of it may be covered by a word or a badge. */
const OFF = 14, COVERED = 0.06, ROWS = 64;
/** What is wrong with a saved thing where it was laid in a finished picture: squeezed, or covered. Null when it is as it was saved, or when nobody knows where it lies. */
export function spoiledIn(thing: Pixels, now: Pixels, laid: readonly Box[]): 'squeezed' | 'covered' | null {
  let left = thing.width, top = thing.height, right = 0, bottom = 0;
  for (let y = 0, at = 3; y < thing.height; y += 1) for (let x = 0; x < thing.width; x += 1, at += 4) if (thing.data[at]! >= 32) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1; }
  if (right <= left) return null;
  const wide = right - left, high = bottom - top;
  let best: { readonly off: number; readonly covered: number; readonly by: number } | null = null;
  for (const box of laid) {
    const w = box.right - box.left, h = box.bottom - box.top, by = (w / h) / (wide / high);
    if (w < 24 || h < 24 || Math.abs(by - 1) > 0.3) continue;
    let sum = 0, all = 0, far = 0;
    for (let row = 0; row < ROWS; row += 1) for (let column = 0; column < ROWS; column += 1) {
      const u = (column + 0.5) / ROWS, v = (row + 0.5) / ROWS, x = Math.floor(box.left + u * w), y = Math.floor(box.top + v * h), from = ((top + Math.floor(v * high)) * thing.width + left + Math.floor(u * wide)) * 4;
      if (thing.data[from + 3]! < 250 || x < 0 || y < 0 || x >= now.width || y >= now.height) continue;
      const to = (y * now.width + x) * 4, off = Math.max(...[0, 1, 2].map((c) => Math.abs(thing.data[from + c]! - now.data[to + c]!)));
      sum += Math.min(off, 60); all += 1; if (off > 90) far += 1;
    }
    if (all && (!best || sum / all < best.off)) best = { off: sum / all, covered: far / all, by };
  }
  // Another light or color was asked for, or it is another thing: that is for eyes.
  if (!best || best.off > OFF * 2) return null;
  return Math.abs(best.by - 1) > 0.03 ? 'squeezed' : best.covered > COVERED ? 'covered' : null;
}
