/**
 * The mask of a cut-out with a finer edge: two networks draw it where this Mac has them (bringEdgeNetworks.ts) and room for them now. Everywhere else the mask comes back as it
 * was. Either way the answer says who made the edge. What the networks may change and what not is ruled in desktop/python/finer_edge.py.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { CutThing } from '@/lib/automation/cutTool/cutOut';
import { withRimShared } from '@/lib/automation/cutTool/cutReport';

import { inTurn, type LargeModel } from '../largeModels';
import { lacksRoom, NEEDS, thisMac, type Drawn, type EdgeHost } from './edgeHost';

export interface FinerEdge {
  readonly mask: Uint8Array;
  readonly by: 'networks' | 'mask';
  /** For whoever gets the cut-out. */
  readonly why: string;
  /** It hangs on this moment, and the same call may be answered better in a minute: it is not to be kept. */
  readonly isPassing: boolean;
}

const WHY = {
  // No command helps there, so none is named.
  mac: `The networks for hair and fur need ${NEEDS}, so the edge is that of the mask.`,
  desk: 'The networks for hair and fur need the Python of the desk, which is not on this Mac.',
  networks: 'The networks for hair and fur are not on this Mac, or not whole: `npm run desk:edges` brings them.',
  harmed: 'The networks for hair and fur are damaged on this Mac: `npm run desk:edges` mends them.',
  busy: 'The networks for hair and fur stayed out, for another large model is in memory on this Mac.',
  full: 'The networks for hair and fur stayed out, for this Mac has too little free memory now.',
  other: 'The networks for hair and fur saw something else in that place, so its edge is that of the mask.',
  failed: 'The networks for hair and fur gave no answer this time: `npm run desk:edges` says why.',
} as const;

/** Outside of the band it has to be the mask that was given, and something of the thing has to be left. */
function isKept(mask: Uint8Array, { band, made }: Drawn): boolean {
  if (made.length !== mask.length || band.length !== mask.length) return false;
  let own = 0;
  for (let p = 0; p < mask.length; p += 1) { if (!band[p] && made[p] !== mask[p]) return false; own += Number(made[p]! >= 128); }
  return own > 0;
}

/** What may still speak against a cut after the networks drew its edge: what it is, and no longer how its old rim lay. `cg.cutout` looks at the new rim by itself. */
export const doubtsLeft = ({ report, thing }: Pick<CutThing, 'report' | 'thing'>): Pick<ReturnType<typeof withRimShared>, 'say' | 'use'> =>
  withRimShared({ ...report, rim: { bitten: 0, beyond: 0, open: 0, short: 0 }, soft: 0, ragged: 0 }, thing);

/** They come and go with each photo, so there is never anything to put to rest; and `drawIn` hears of the Stop by itself. */
const NETWORKS: LargeModel = { rest: () => Promise.resolve(), end: () => undefined };
/** `mask`: 0 to 255 for each pixel of `photo`; it says what the thing is. `isOwn`: see `Undrawn`. It rejects only where `signal` says so. */
export async function finerEdge(photo: Pixels, mask: Uint8Array, signal: AbortSignal, { host = thisMac, isOwn = false }: { readonly host?: EdgeHost; readonly isOwn?: boolean } = {}): Promise<FinerEdge> {
  const asItWas = (why: keyof typeof WHY): FinerEdge => ({ mask, by: 'mask', why: WHY[why], isPassing: why === 'harmed' || why === 'busy' || why === 'full' || why === 'failed' }), missing = host.lacks();
  if (missing) return asItWas(missing);
  // Nothing was found, so nothing has an edge.
  if (!mask.some((value) => value >= 128)) return { mask, by: 'mask', why: '', isPassing: false };
  signal.throwIfAborted();
  if (!host.isSound()) return asItWas('harmed');
  try {
    return await inTurn(NETWORKS, async (): Promise<FinerEdge> => {
      const lacks = await lacksRoom(mask.length, host);
      if (lacks) return asItWas(lacks);
      const drawn = await host.draw({ photo, mask, isOwn }, signal);
      if (!drawn) return asItWas('other');
      return isKept(mask, drawn) ? { mask: drawn.made, by: 'networks', why: 'Two networks on this Mac drew its edge, hair by hair.', isPassing: false } : asItWas('failed');
    }, signal);
  } catch { signal.throwIfAborted(); return asItWas('failed'); }
}
