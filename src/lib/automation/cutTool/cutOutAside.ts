/** `cutOut` in a worker of its own, so that the window never waits for a large photo; its memory goes with it. */
import { aside, type AsideWorker } from './aside';
import { cutOut, type Cut } from './cutOut';
import type { AskedBack, CutStart } from './cutOutCalls';

/** The part of `Worker` that is used here, so that a test can stand in for it. */
export type CutWorker = AsideWorker;
const start = (): CutWorker | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./cutOut.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };

export const cutOutAside = (open: () => CutWorker | null = start): typeof cutOut => async (ask, signal) => {
  signal.throwIfAborted();
  const { box, exact, exactFor, eye, find, isClose, photo, sam, thing } = ask, hands: Partial<Record<AskedBack, (...given: never[]) => Promise<unknown>>> = { find, ...(find.small ? { findSmall: find.small } : {}), ...(sam ? { byName: sam.byName, inBox: sam.inBox } : {}), ...(eye ? { eye } : {}), ...(exact ? { exact } : {}) };
  return aside<CutStart, Cut>({ worker: open(), start: { ask: { photo, thing, ...(box === undefined ? {} : { box }), ...(exactFor === undefined ? {} : { exactFor }), ...(isClose ? { isClose } : {}) }, has: Object.keys(hands) as AskedBack[] }, hands, here: () => cutOut(ask, signal), broke: 'Cutting it out broke off.' }, signal);
};
