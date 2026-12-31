/**
 * Mends a flaw where the cure is certain: old color along an edge, a color that ran over it, a small scrap, a filled place without grain,
 * a place far off that nobody named. The tools are the ones that mend a place that somebody named. A mend is kept only when the same
 * check no longer finds the flaw there and finds nothing new; else the picture stays as it was, and the place is only told.
 */
import { cut, within, wider } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { grainBack } from '@/lib/automation/askRoad/grainBack';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';

import { flaws, STOPS, type Flaw, type FlawKind, type Wanted } from './flaws';
import type { FaultKind } from './look';
import { mendsOf } from './mendPlace';

/** Which tools of a named place mend it, the likeliest first. */
const BY: Readonly<Partial<Record<FlawKind, FaultKind>>> = { halo: 'rim', spill: 'color', scrap: 'rest' };
/** So much around a flaw goes along, at least and in shares of its own length: the tools read both sides of the edge there. */
const ROOM = 72, SHARE = 0.5;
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

/** Ground nearby lends its grain to all that was filled in the part. */
function withGrain(was: Pixels, now: Pixels): Pixels {
  const out = { width: now.width, height: now.height, data: now.data.slice() }, roles = new Uint8Array(now.width * now.height).fill(FILL_KNOWN);
  for (let p = 0; p < roles.length; p += 1) for (let c = 0; c < 3; c += 1) if (was.data[p * 4 + c] !== now.data[p * 4 + c]) { roles[p] = FILL_HOLE; break; }
  grainBack(now, out.data, roles);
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
  const kind = BY[flaw.kind], tries = flaw.kind === 'grain' ? [withGrain(was, now)] : kind ? [kind, ...(flaw.kind === 'scrap' ? ['rim' as const] : [])].flatMap((one) => mendsOf({ now, before: was, given: [was], box: within(wider(own, 12), now), kind: one })).map(({ pixels }) => pixels) : [];
  for (const made of tries) if (isBetter(here, old, flaws(was, made))) return laidBack(after, made, area);
  return null;
}

export interface MendedPicture { readonly pixels: Pixels; readonly mended: readonly Flaw[]; /** What is still to be told, or looked at. */ readonly left: readonly Flaw[] }
/** One after the other, the surest first; and once more over the whole at the end. */
export function mendFlaws(before: Pixels, after: Pixels, found: readonly Flaw[], wanted: Wanted = {}): MendedPicture {
  let pixels = after;
  const mended: Flaw[] = [];
  for (const flaw of found) { const made = mendFlaw(before, pixels, flaw); if (made) { pixels = made; mended.push(flaw); } }
  return { pixels, mended, left: mended.length ? flaws(before, pixels, wanted) : found };
}
