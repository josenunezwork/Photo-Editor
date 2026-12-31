/** A named fault is mended at its place by the tool that owns it. The mended place is taken only when the tool's own number and the look both say that it got better; else the picture stays as it was, and the doubt is told. */
import { within } from '@/lib/automation/askChain/picture';
import { view } from '@/lib/automation/askChain/shown';
import type { Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';

import type { Doubt, Finished, Looked } from './look';
import { mendsOf, type Mended } from './mendPlace';
import { onGround } from './pairs';
import { isPartlyClear } from './signs';

export const MENDED_PAGE = `One place of a finished picture has a fault, and a tool tried to mend it. The picture goes to print for a small shop, large. You made neither. You see what the person gave, small, then the same place twice, enlarged: A and B; then the part of it where the two differ most, A and B again, closer still. One of them is before the mend, the other after it; you are not told which.

Compare them slowly, all of the place, not only the fault that was named:
- which one shows less of it, or none
- what one of them lost: a piece, an edge, a highlight, print, texture or the shadow of the thing; a hole in it; a new hard edge, crumb, smear or line; a color that does not belong there
- a thing that stood on its shadow and now floats, or a shadow that does not fit the thing

"better" is the one that the person would print. When one has less of the named fault, but lost or gained anything of the second kind, the other one is better. When you see no difference, or are not sure, it is "same".

Answer with one JSON object and nothing else:
{"A": "what is wrong in A, in a few words, or nothing", "B": "the same for B", "better": "A", "B" or "same", "named": "gone" when the better one shows nothing more of the fault that was named, else "left"}`;

type Asker = (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;
export interface AfterMends { readonly now: Pixels; /** What stays in doubt. */ readonly looked: Looked; /** `isGone`: nothing is left of the fault; else it got better and is told all the same. */ readonly mended: readonly MendedDoubt[] }
interface MendedDoubt { readonly doubt: Doubt; readonly tool: Mended['tool']; readonly isGone: boolean }

/** Tools tried for one doubt, and doubts of one picture that are mended. */
const TRIED = 2, DOUBTS = 3;
const EDGE = 640, CLOSER = 480, GIVEN = 480, HALF = 480;
/** Of a side of the place, the closer part. */
const PART = 0.18;

/** Where two pictures differ most, inside of a place. */
function mostApart(one: Pixels, other: Pixels, box: Box): Box {
  const side = Math.max(40, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * PART)), step = Math.max(1, side >> 2);
  let best = -1, at = box;
  for (let top = box.top; top < Math.max(box.top + 1, box.bottom - side + step); top += step) for (let left = box.left; left < Math.max(box.left + 1, box.right - side + step); left += step) {
    const part = within({ left, top, right: left + side, bottom: top + side }, one);
    let many = 0;
    for (let y = part.top; y < part.bottom; y += 2) for (let x = part.left; x < part.right; x += 2) { const p = (y * one.width + x) * 4; if (Math.abs(one.data[p]! - other.data[p]!) + Math.abs(one.data[p + 1]! - other.data[p + 1]!) + Math.abs(one.data[p + 2]! - other.data[p + 2]!) + Math.abs(one.data[p + 3]! - other.data[p + 3]!) > 24) many += 1; }
    if (many > best) { best = many; at = part; }
  }
  return at;
}

const shown = (of: Pixels, box: Box, ground: number | null, edge = EDGE): Pixels => { const { pixels } = view(of, '', box, edge); return ground === null ? pixels : onGround(pixels, ground); };
const readIn = (answer: string | null, isTurned: boolean): { readonly isBetter: boolean; readonly isGone: boolean } => {
  try { const raw: unknown = JSON.parse(answer!.slice(answer!.indexOf('{'), answer!.lastIndexOf('}') + 1)); return isRecord(raw) ? { isBetter: raw.better === (isTurned ? 'A' : 'B'), isGone: raw.named === 'gone' } : { isBetter: false, isGone: false }; } catch { return { isBetter: false, isGone: false }; }
};
/** The place, and all that the mend changed: a shadow is drawn anew for the whole of its thing. */
function boxOf(was: Pixels, is: Pixels, place: Box): Box {
  let { bottom, left, right, top } = place;
  for (let p = 0; p < was.width * was.height; p += 1) if ([0, 1, 2, 3].some((c) => was.data[p * 4 + c] !== is.data[p * 4 + c])) { const x = p % was.width, y = (p - x) / was.width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return { left, top, right, bottom };
}
/** In whichever order the two are shown, the mended one must be the better one; else null. */
async function seenBetter(wish: string, { before, given }: Finished, was: Pixels, is: Pixels, { place, why }: Doubt, ask: Asker): Promise<{ readonly isGone: boolean } | null> {
  const from = before ?? given, first = from ? [view(from, '', undefined, GIVEN).pixels] : [], box = boxOf(was, is, place!.box);
  // On a clear ground a rim shows only against one that is unlike it.
  const closer = mostApart(was, is, box), grounds = isPartlyClear(was) ? [40, 245] : [null], inTurn = (both: Pixels[], isTurned: boolean): Pixels[] => (isTurned ? both.reverse() : both);
  const pictures = (isTurned: boolean): Pixels[] => grounds.flatMap((ground) => [...inTurn([shown(was, box, ground), shown(is, box, ground)], isTurned), ...inTurn([shown(was, closer, ground, CLOSER), shown(is, closer, ground, CLOSER)], isTurned)]);
  const said = async (isTurned: boolean): Promise<ReturnType<typeof readIn>> => readIn(await ask({ for: 'result', page: MENDED_PAGE, pictures: [...first, ...pictures(isTurned)], words: `The person said: ${quoted(wish)}\n\n${first.length ? 'First what they gave. ' : ''}Then A, B, and closer A, B${grounds.length > 1 ? ', on a dark ground; then all four again on a light one. The ground is only there so that the edge can be seen: the picture is see-through there' : ''}. The fault that was named: ${why}` }), isTurned);
  // Most mends fall at the first order, and then nobody has to be asked in the other.
  const one = await said(false);
  if (!one.isBetter) return null;
  const other = await said(true);
  return other.isBetter ? { isGone: one.isGone && other.isGone } : null;
}

/** Every doubt that a tool can mend. All are tried on the picture as it is; where two mends would change the same pixels, the first stands. */
export async function mendedAt(wish: string, finished: Finished, looked: Looked, given: readonly Pixels[], ask: Asker): Promise<AfterMends> {
  const { before, now } = finished, isSame = before !== null && before.width === now.width && before.height === now.height, doubts = (looked.doubts ?? []).filter(({ isFaint, kind, place }) => kind && place && !isFaint).slice(0, DOUBTS);
  const made = await Promise.all(doubts.map(async (doubt) => {
    for (const one of mendsOf({ now, before: isSame ? before : null, given, box: doubt.place!.box, kind: doubt.kind! }).slice(0, TRIED)) { const seen = await seenBetter(wish, finished, now, one.pixels, doubt, ask); if (seen) return { doubt, ...one, ...seen }; }
    return null;
  }));
  const data = now.data.slice(), mended: MendedDoubt[] = [], differs = (one: Uint8ClampedArray, at: number): boolean => one[at] !== now.data[at] || one[at + 1] !== now.data[at + 1] || one[at + 2] !== now.data[at + 2] || one[at + 3] !== now.data[at + 3];
  for (const one of made) {
    if (!one) continue;
    const { data: fresh } = one.pixels, at: number[] = [];
    let isFree = true;
    for (let p = 0; isFree && p < fresh.length; p += 4) if (differs(fresh, p)) { isFree = !differs(data, p); at.push(p); }
    if (!isFree) continue;
    for (const p of at) data.set(fresh.subarray(p, p + 4), p);
    mended.push({ doubt: one.doubt, tool: one.tool, isGone: one.isGone });
  }
  if (!mended.length) return { now, mended, looked };
  const after: Pixels = { width: now.width, height: now.height, data };
  // What is not gone is told, with the place as it is now.
  return { now: after, mended, looked: { ...looked, doubts: looked.doubts!.filter((doubt) => !mended.some((one) => one.doubt === doubt && one.isGone)).map((doubt) => (doubt.place ? { ...doubt, place: { ...doubt.place, now: view(after, '', doubt.place.box, HALF).pixels } } : doubt)) } };
}
