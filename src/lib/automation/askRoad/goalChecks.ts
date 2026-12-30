/** Ticks goals off by script, on finished files as well as on what a turn saved: what a script can say for certain, nobody is asked. */
import { cut, sized } from '@/lib/automation/askChain/picture';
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
  if (shape && Math.abs((width / height) / (shape[0] / shape[1]) - 1) > SHAPE + 1 / Math.min(width, height)) return `“${one.name}” is ${dimensionText(width, height)}, and that is not ${shape.join(':')}`;
  if (ground && !one.packed && !hasGround(one as Shown, ground)) return ground === 'clear' ? `the ground of “${one.name}” is not clear` : `the ground of “${one.name}” is not ${ground} at its edges`;
  return null;
}

/** What is wrong with the finished files, or null: one of them must have all that is asked for. Of several the one that comes nearest is told: it has the name, or is at least a picture. */
export function wrongOf(results: ProgramBoxOutcome['results'], check: GoalCheck): string | null {
  const { ground, name, shape, size } = check;
  if (!(size ?? shape ?? name ?? ground) || !results.length) return null;
  const wrong = results.map((one) => wrongIn(one, check));
  return wrong.includes(null) ? null : wrong.find((one) => one && !one.startsWith('there is no file')) ?? wrong[0]!;
}

/** For each goal that a script finds not true: its number, and why, in words for the person. */
export function missedByScript(goals: readonly Draft[], numbers: readonly number[], results: ProgramBoxOutcome['results']): { readonly goal: number; readonly why: string }[] {
  return numbers.flatMap((goal) => {
    const { check, what } = goals[goal]!, wrong = wrongOf(results, check);
    return wrong === null ? [] : [{ goal, why: `${what} But in the finished files ${wrong}.` }];
  });
}

/** A thing that was to be set straight and still leans, in what a turn saved. A program may save the thing as it was cut out beside the straight one: then nothing is wrong. */
export function stillLeans(goals: readonly Draft[], numbers: readonly number[], results: ProgramBoxOutcome['results']): { readonly goal: number; readonly why: string }[] {
  const level = numbers.filter((goal) => goals[goal]!.check.isLevel);
  if (!level.length) return [];
  const seen = results.flatMap((one) => { const angle = one.kind === 'picture' && !one.packed ? outlineAngle({ width: one.width, height: one.height, data: one.bytes }) : null; return angle === null ? [] : [{ angle, name: one.name }]; });
  if (!seen.length || seen.some(({ angle }) => Math.abs(angle) < LEANS)) return [];
  const { angle, name } = seen.reduce((least, one) => (Math.abs(one.angle) < Math.abs(least.angle) ? one : least));
  return level.map((goal) => ({ goal, why: `“${name}” still leans: by its outline it is to be turned by ${Math.round(angle).toString()} degrees more, clockwise, to lie level.` }));
}

/** Pictures that the answer speaks of and nobody saved. A program that is mended easily makes only the part that failed and counts on the pictures of the one before it, which are gone with it. */
export function namedOnly(say: string, results: ProgramBoxOutcome['results'], known: readonly string[]): string[] {
  const there = [...results.map(({ name }) => baseName(name)), ...known.map(baseName)];
  return [...new Set(say.match(/[\p{L}\p{N}_][\p{L}\p{N}_.-]*\.(?:png|jpe?g|webp)(?![\p{L}\p{N}])/giu) ?? [])].filter((name) => !there.some((one) => one.endsWith(name.toLowerCase())));
}

/** Both are looked at in so many cells each way. Within `OFF` of 255 a cell is the same; of the thing so much may be under a word or a badge, and so much in one piece may be otherwise. */
const CELLS = 64, OFF = 45, COVERED = 0.06, OTHERWISE = 0.025;
/** The cover of a thing: the box around what is not clear. */
function coverOf({ data, height, width }: Pixels): Box | null {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at]! >= 32) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1; }
  return right > left ? { left, top, right, bottom } : null;
}
/** Cells of the largest piece that hangs together. */
function largestOf(isIn: Uint8Array): number {
  const left = isIn.slice();
  let most = 0;
  for (let from = 0; from < left.length; from += 1) {
    if (!left[from]) continue;
    const todo = [from];
    let size = 0;
    left[from] = 0;
    for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
      size += 1;
      const x = at % CELLS, y = Math.floor(at / CELLS);
      for (let v = Math.max(0, y - 1); v <= Math.min(CELLS - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(CELLS - 1, x + 1); u += 1) if (left[v * CELLS + u]) { left[v * CELLS + u] = 0; todo.push(v * CELLS + u); }
    }
    most = Math.max(most, size);
  }
  return most;
}
/** What is wrong with a saved thing where it was laid in a finished picture: squeezed, covered, or a part of it is not as it was saved. Null when it is as it was, or when nobody knows where it lies. */
export function spoiledIn(thing: Pixels, now: Pixels, laid: readonly Box[]): 'squeezed' | 'covered' | 'changed' | null {
  const cover = coverOf(thing);
  if (!cover) return null;
  const own = sized(cut(thing, cover), { width: CELLS, height: CELLS }).data, shape = (cover.right - cover.left) / (cover.bottom - cover.top);
  let best: { readonly mean: number; readonly by: number; readonly box: Box; readonly isOff: Uint8Array; readonly all: number } | null = null;
  for (const place of laid) {
    const box = { left: Math.round(place.left), top: Math.round(place.top), right: Math.round(place.right), bottom: Math.round(place.bottom) }, wide = box.right - box.left, high = box.bottom - box.top, by = wide / high / shape;
    if (wide < 24 || high < 24 || Math.abs(by - 1) > 0.3 || box.left < 0 || box.top < 0 || box.right > now.width || box.bottom > now.height) continue;
    const seen = sized(cut(now, box), { width: CELLS, height: CELLS }).data, isOff = new Uint8Array(CELLS * CELLS);
    let sum = 0, all = 0;
    for (let cell = 0, at = 0; cell < CELLS * CELLS; cell += 1, at += 4) {
      if (own[at + 3]! < 250) continue;
      const off = Math.max(...[0, 1, 2].map((c) => Math.abs(own[at + c]! - seen[at + c]!)));
      sum += Math.min(off, 60); all += 1; if (off > OFF) isOff[cell] = 1;
    }
    if (all && (!best || sum / all < best.mean)) best = { mean: sum / all, by, box, isOff, all };
  }
  // Another light or color was asked for, or it is another thing: that is for eyes.
  if (!best || best.mean > OFF * 0.6) return null;
  if (Math.abs(best.by - 1) > 0.03) return 'squeezed';
  const { all, box, isOff } = best, wide = box.right - box.left, high = box.bottom - box.top;
  // What lies under a word or a badge is covered, and what is otherwise without one was changed.
  const under = isOff.map((one, cell) => { const x = box.left + (cell % CELLS + 0.5) / CELLS * wide, y = box.top + (Math.floor(cell / CELLS) + 0.5) / CELLS * high; return one && laid.some((other) => (other.right - other.left) * (other.bottom - other.top) < wide * high * 0.9 && x >= other.left && x < other.right && y >= other.top && y < other.bottom) ? 1 : 0; });
  if (under.reduce((sum, one) => sum + one, 0) > all * COVERED) return 'covered';
  return largestOf(isOff.map((one, cell) => (one && !under[cell] ? 1 : 0))) > all * OTHERWISE ? 'changed' : null;
}
