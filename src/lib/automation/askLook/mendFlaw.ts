/**
 * Mends a flaw where the cure is certain: old color along an edge and a color that ran over it, by drawing the rim once more from the photo;
 * and a place that nobody named, by putting the photo back. A mend is kept only when the same check no longer finds the flaw there and
 * finds nothing new; else the picture stays as it was, and the place is only told. A scrap, a patch, a lost grain and a bumpy outline are
 * only told: no cure for them held on real pictures.
 */
import { cut, within, wider } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { changeOf, flaws, STOPS, type Flaw, type FlawKind, type Wanted } from './flaws';
import { rimRedrawn } from './rimRedrawn';

/** So much around a flaw goes along, at least and in shares of its own length: the tools read both sides of the edge there. */
const ROOM = 72, SHARE = 0.5;
/** So deep into the new color the rim is drawn once more: a color that ran over is new color, too. */
const LINE = 3, RAN = 8;
/** A larger part than this is no small place any more. */
const LARGEST = 4_000_000;

function laidBack(whole: Pixels, part: Pixels, { left, top }: Box): Pixels {
  const out = { width: whole.width, height: whole.height, data: whole.data.slice() };
  for (let y = 0; y < part.height; y += 1) out.data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), ((y + top) * whole.width + left) * 4);
  return out;
}

/** The part of a picture as it was given, where it lies in `of`. */
function photoBack(was: Pixels, now: Pixels, { bottom, left, right, top }: Box): Pixels {
  const out = { width: now.width, height: now.height, data: now.data.slice() };
  for (let y = top; y < bottom; y += 1) out.data.set(was.data.subarray((y * was.width + left) * 4, (y * was.width + right) * 4), (y * now.width + left) * 4);
  return out;
}

/** What each kind weighs in a part; stronger than any kind by itself is not worse as long as none of them grew. */
const weightOf = (all: readonly Flaw[]): Map<FlawKind, number> => { const out = new Map<FlawKind, number>(); for (const { kind, sure } of all) out.set(kind, (out.get(kind) ?? 0) + sure); return out; };
const touches = (one: Box, other: Box): boolean => one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom;
/** Of the flaw, so much may be left. */
const LEFT = 0.35;

function isBetter(flaw: Flaw, old: readonly Flaw[], fresh: readonly Flaw[]): boolean {
  const own = (all: readonly Flaw[]): number => all.filter(({ box, kind }) => kind === flaw.kind && touches(box, flaw.box)).reduce((sum, { sure }) => sum + sure, 0), was = weightOf(old), is = weightOf(fresh);
  if (own(fresh) > own(old) * LEFT) return false;
  if (fresh.some(({ kind, sure }) => sure >= STOPS && !old.some((one) => one.kind === kind && one.sure >= STOPS))) return false;
  return [...is].every(([kind, weight]) => weight <= (was.get(kind) ?? 0) + 0.15);
}

/** The mended picture, or null where no cure is certain. Outside of the place no pixel changes, and neither picture given is changed. */
export function mendFlaw(before: Pixels, after: Pixels, flaw: Flaw): Pixels | null {
  if (flaw.todo !== 'mend' || before.width !== after.width || before.height !== after.height) return null;
  if (flaw.kind === 'stray') return photoBack(before, after, flaw.box);
  const { box } = flaw, room = Math.max(ROOM, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * SHARE)), area = within(wider(box, room), after);
  if ((area.right - area.left) * (area.bottom - area.top) > LARGEST) return null;
  const was = cut(before, area), now = cut(after, area), own: Box = { left: box.left - area.left, top: box.top - area.top, right: box.right - area.left, bottom: box.bottom - area.top }, here = { ...flaw, box: own }, old = flaws(was, now);
  const made = rimRedrawn(was, now, changeOf(was, now).cover, own, flaw.kind === 'spill' ? RAN : LINE);
  if (made && isBetter(here, old, flaws(was, made))) return laidBack(after, made, area);
  return null;
}

export interface MendedPicture { readonly pixels: Pixels; readonly mended: readonly Flaw[]; /** What is still to be told, or looked at. */ readonly left: readonly Flaw[] }
/** One after the other, the surest first, and once more over the whole at the end. What is only a hint is never touched: it may be as it should. */
export function mendFlaws(before: Pixels, after: Pixels, found: readonly Flaw[], wanted: Wanted = {}): MendedPicture {
  let pixels = after;
  const mended: Flaw[] = [];
  for (const flaw of found) if (flaw.sure >= STOPS) { const made = mendFlaw(before, pixels, flaw); if (made) { pixels = made; mended.push(flaw); } }
  return { pixels, mended, left: mended.length ? flaws(before, pixels, wanted) : found };
}
