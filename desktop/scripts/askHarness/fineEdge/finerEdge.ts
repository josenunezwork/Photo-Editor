/**
 * The mask of a cut-out with a finer edge: two networks draw it where this Mac has them (bringEdgeNetworks.ts) and room for them now. Everywhere else the mask comes back as it
 * was. Either way the answer says who made the edge. What the networks may change and what not is ruled in desktop/python/finer_edge.py.
 */
import { setTimeout as pause } from 'node:timers/promises';

import { boxOf, within } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { CutThing } from '@/lib/automation/cutTool/cutOut';
import { READ_EDGE, saidOfLine, withRimShared } from '@/lib/automation/cutTool/cutReport';
import { hairRim } from '@/lib/automation/cutTool/hairRim';
import { checkRim } from '@/lib/automation/cutTool/rimCheck';
import { shrunk, viewOf } from '@/lib/automation/cutTool/small';

import { inTurn, type LargeModel } from '../largeModels';
import { endEdgeWorker, lacksRoom, NEEDS, restEdgeWorker, thisMac, type Drawn, type EdgeHost } from './edgeHost';
import { isEdgeOffered } from './edgeOffer';

export interface FinerEdge {
  readonly mask: Uint8Array;
  readonly by: 'networks' | 'mask';
  /** For whoever gets the cut-out. */
  readonly why: string;
  /** It hangs on this moment, and the same call may be answered better in a minute: it is not to be kept. */
  readonly isPassing: boolean;
  /** See `Drawn`. */
  readonly isSame: boolean;
}

const WHY = {
  // No command helps there, so none is named.
  mac: `The networks that draw an edge hair by hair need ${NEEDS}, so the edge is that of the mask.`,
  desk: 'The networks that draw an edge hair by hair need the Python of the desk, which is not on this Mac.',
  networks: 'The networks that draw an edge hair by hair are not on this Mac, or not whole: `npm run desk:edges` brings them.',
  harmed: 'The networks that draw an edge hair by hair are damaged on this Mac: `npm run desk:edges` mends them.',
  busy: 'Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for another large model is in memory on this Mac.',
  full: 'Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for this Mac has too little free memory now.',
  other: 'The networks that draw an edge hair by hair saw something else in that place, so its edge is that of the mask.',
  failed: 'The networks that draw an edge hair by hair gave no answer this time: `npm run desk:edges` says why.',
} as const;
/** What is left of the time, in milliseconds, for which a desk may wait for room, for all its photos together. */
export interface Patience { left: number }
const ASKS_AGAIN_MS = 3000;

/** Outside of the band it has to be the mask that was given, and something of the thing has to be left. */
function isKept(mask: Uint8Array, { band, made }: Drawn): boolean {
  if (made.length !== mask.length || band.length !== mask.length) return false;
  let own = 0;
  for (let p = 0; p < mask.length; p += 1) { if (!band[p] && made[p] !== mask[p]) return false; own += Number(made[p]! >= 128); }
  return own > 0;
}

type Cut = Pick<CutThing, 'report' | 'thing'>;
type Judged = ReturnType<typeof withRimShared>;
/** A cut as it is judged once the networks drew its edge: by what it is, and no longer by how its old rim lay; what the new one earns as well is told beside it (`stillSaid`). `cg.cutout` looks at the new rim by itself, too. */
export const redrawn = ({ report, thing }: Cut): Judged => withRimShared({ ...report, rim: { bitten: 0, beyond: 0, open: 0, short: 0 }, soft: 0, ragged: 0, raggedAt: null }, thing);
/**
 * And where two cut-out models had their say, and the network that looks at the whole thing sees the same one (`Drawn.isSame`): then nobody has to look whether what is solid is a hole. That what is open
 * may be a pale part stays said, for the network takes such a part for the ground as well; and so does what is finer than it can tell apart, thin parts and the gaps that were filled between them.
 */
export const seenAlike = ({ report, thing }: Cut): Judged => redrawn({ report: { ...report, unclear: 0, unclearAt: [], refilled: [] }, thing });
/** So much room round the thing is on the copy on which its rim is read: a share of its longer side, and for a small thing so many pixels, for the check reads nothing within 16 of the end of its copy. */
const ROOM = 0.12, LEAST = 24;
/** What `words` say of the line of the old rim and holds for the finished one, too: there the networks left it where it lay, as round a strip of shade or the pale dots that the cutter had opened. Hair has no single line. */
export function stillSaid(words: string, photo: Pixels, made: Uint8Array): readonly string[] {
  const box = saidOfLine(words).length ? boxOf(made, photo.width) : null;
  if (!box) return [];
  const room = Math.max(LEAST, ROOM * Math.max(box.right - box.left, box.bottom - box.top)), area = within({ left: box.left - room, top: box.top - room, right: box.right + room, bottom: box.bottom + room }, photo), size = { width: area.right - area.left, height: area.bottom - area.top }, part = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y += 1) part.set(made.subarray((area.top + y) * photo.width + area.left, (area.top + y) * photo.width + area.right), y * size.width);
  const copy = viewOf(photo, area).small(READ_EDGE), cover = shrunk(part, size, READ_EDGE);
  return saidOfLine(words, checkRim(copy, cover, hairRim(cover, copy)));
}

/** Kept warm across consecutive photos of a run; rests immediately when another large model needs memory or on Stop. */
const NETWORKS: LargeModel = { rest: restEdgeWorker, end: endEdgeWorker };
/** `mask`: 0 to 255 for each pixel of `photo`; it says what the thing is. `isOwn`, `isSettled`: see `Undrawn`. Without `patience` it waits for no room. It rejects only where `signal` says so. */
export async function finerEdge(photo: Pixels, mask: Uint8Array, signal: AbortSignal, { host = thisMac, isOwn = false, isSettled = false, patience }: { readonly host?: EdgeHost; readonly isOwn?: boolean; readonly isSettled?: boolean; readonly patience?: Patience } = {}): Promise<FinerEdge> {
  const asItWas = (why: keyof typeof WHY): FinerEdge => ({ mask, by: 'mask', why: WHY[why], isPassing: why === 'harmed' || why === 'busy' || why === 'full' || why === 'failed', isSame: false }), missing = host.lacks();
  if (missing) return { ...asItWas(missing), ...(isEdgeOffered ? {} : { why: '' }) };
  // Nothing was found, so nothing has an edge.
  if (!mask.some((value) => value >= 128)) return { mask, by: 'mask', why: '', isPassing: false, isSame: false };
  signal.throwIfAborted();
  if (!host.isSound()) return asItWas('harmed');
  /** Or what it lacks. */
  const draw = async (): Promise<FinerEdge | 'busy' | 'full'> => {
    const lacks = await lacksRoom(mask.length, host);
    if (lacks) return lacks;
    const drawn = await host.draw({ photo, mask, isOwn, isSettled }, signal);
    if (!drawn) return asItWas('other');
    return isKept(mask, drawn) ? { mask: drawn.made, by: 'networks', why: 'Two networks on this Mac drew its edge, hair by hair.', isPassing: false, isSame: drawn.isSame } : asItWas('failed');
  };
  try {
    for (;;) {
      const made = await inTurn(NETWORKS, draw, signal);
      if (typeof made !== 'string') return made;
      if (!patience || patience.left <= 0) return asItWas(made);
      // Not in its turn, or the photo that is cut out beside it would wait as well.
      const now = Math.min(ASKS_AGAIN_MS, patience.left);
      patience.left -= now;
      await pause(now, undefined, { signal });
    }
  } catch { signal.throwIfAborted(); return asItWas('failed'); }
}
