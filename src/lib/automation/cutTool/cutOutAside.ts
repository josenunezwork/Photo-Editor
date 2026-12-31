/** `cutOut` in a worker of its own, so that the window never waits for a large photo; its memory goes with it. */
import { cutOut } from './cutOut';
import type { AskedBack, ToPage, ToWorker } from './cutOutCalls';

/** The part of `Worker` that is used here, so that a test can stand in for it. */
export type CutWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
const start = (): CutWorker | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./cutOut.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };

export const cutOutAside = (open: () => CutWorker | null = start): typeof cutOut => async (ask, signal) => {
  signal.throwIfAborted();
  const worker = open();
  if (!worker) return cutOut(ask, signal);
  const { box, exact, exactFor, eye, find, isClose, photo, sam, thing } = ask, hands: Partial<Record<AskedBack, (...given: never[]) => Promise<unknown>>> = { find, ...(find.small ? { findSmall: find.small } : {}), ...(sam ? { byName: sam.byName, inBox: sam.inBox } : {}), ...(eye ? { eye } : {}), ...(exact ? { exact } : {}) };
  const errors = new Map<number, unknown>(), send = (said: ToWorker): void => { worker.postMessage(said); };
  let stop = (): void => undefined;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => { reject(signal.reason as Error); };
      signal.addEventListener('abort', stop, { once: true });
      // One that does not start at all did nothing yet: the page does the work.
      worker.onerror = (event) => { event.preventDefault(); if (errors.size === 0) cutOut(ask, signal).then(resolve, reject); else reject(new Error('Cutting it out broke off.')); };
      worker.onmessage = ({ data }: MessageEvent<ToPage>) => {
        if ('done' in data) resolve(data.done);
        else if ('failed' in data) reject(data.failed !== null && errors.has(data.failed) ? errors.get(data.failed) as Error : new Error(data.why));
        else {
          const { call, given, what } = data;
          (hands[what] as (...all: unknown[]) => Promise<unknown>)(...given, signal).then((value) => { if (!signal.aborted) send({ answers: call, value }); }, (error: unknown) => { errors.set(call, error); send({ answers: call, isFailed: true }); });
        }
      };
      send({ start: { ask: { photo, thing, ...(box === undefined ? {} : { box }), ...(exactFor === undefined ? {} : { exactFor }), ...(isClose ? { isClose } : {}) }, has: Object.keys(hands) as AskedBack[] } });
    });
  } finally { signal.removeEventListener('abort', stop); worker.terminate(); }
};
