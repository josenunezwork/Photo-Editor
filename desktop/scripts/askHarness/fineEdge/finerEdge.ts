/**
 * The mask of a cut-out with a finer edge: two networks draw it where this Mac has them (bringEdgeNetworks.ts) and room for them now. Everywhere else the mask comes back as it
 * was. Either way the answer says who made the edge. What the networks may change and what not is ruled in desktop/python/finer_edge.py.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { CutThing } from '@/lib/automation/cutTool/cutOut';
import { withRimShared } from '@/lib/automation/cutTool/cutReport';

import { edgeRules, lacksRoom, NEEDS, thisMac, type Drawn, type EdgeHost } from './edgeHost';
import { edgeFolder } from './edgeNetworks';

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

/** Goes into the print of each call, or answers from before the networks came are given out for new ones. Null where they are not here. */
export function edgeName(host: Pick<EdgeHost, 'lacks'> = thisMac): string | null {
  return host.lacks() === null ? `fine edge ${createHash('sha256').update(edgeFolder()).update(readFileSync(edgeRules())).digest('hex').slice(0, 12)}` : null;
}

/** What may still speak against a cut after the networks drew its edge: what it is, and no longer how its old rim lay. `cg.cutout` looks at the new rim by itself. */
export const doubtsLeft = ({ report, thing }: Pick<CutThing, 'report' | 'thing'>): Pick<ReturnType<typeof withRimShared>, 'say' | 'use'> =>
  withRimShared({ ...report, rim: { bitten: 0, beyond: 0, open: 0, short: 0 }, soft: 0, ragged: 0 }, thing);

/** One photo after the other. */
let last: Promise<unknown> = Promise.resolve();
/** `mask`: 0 to 255 for each pixel of `photo`; it says what the thing is. `makeRoom`: see `lacksRoom`. It rejects only where `signal` says so. */
export async function finerEdge(photo: Pixels, mask: Uint8Array, signal: AbortSignal, { host = thisMac, makeRoom }: { readonly host?: EdgeHost; readonly makeRoom?: (() => void) | undefined } = {}): Promise<FinerEdge> {
  const asItWas = (why: keyof typeof WHY): FinerEdge => ({ mask, by: 'mask', why: WHY[why], isPassing: why === 'harmed' || why === 'busy' || why === 'full' || why === 'failed' }), missing = host.lacks();
  if (missing) return asItWas(missing);
  // Nothing was found, so nothing has an edge.
  if (!mask.some((value) => value >= 128)) return { mask, by: 'mask', why: '', isPassing: false };
  signal.throwIfAborted();
  const mine = last.then(async (): Promise<FinerEdge> => {
    signal.throwIfAborted();
    if (!host.isSound()) return asItWas('harmed');
    const lacks = await lacksRoom(mask.length, host, signal, makeRoom);
    if (lacks) return asItWas(lacks);
    const drawn = await host.draw(photo, mask, signal);
    if (!drawn) return asItWas('other');
    return isKept(mask, drawn) ? { mask: drawn.made, by: 'networks', why: 'Two networks on this Mac drew its edge, hair by hair.', isPassing: false } : asItWas('failed');
  }).catch(() => { signal.throwIfAborted(); return asItWas('failed'); });
  last = mine.catch(() => undefined);
  // Stop does not wait for the photos before this one.
  return new Promise((done, fail) => {
    const stop = (): void => { fail(signal.reason as Error); };
    signal.addEventListener('abort', stop, { once: true });
    void mine.then(done, fail).finally(() => { signal.removeEventListener('abort', stop); });
  });
}
