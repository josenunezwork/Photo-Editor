/** `sureCut` in a worker of its own: a large photo is a second of arithmetic, and the window does not wait for it. */
import type { CutWorker } from './cutOutAside';
import { sureCut } from './sureCut';
import type { FromSure, ToSure } from './sureCutCalls';

const start = (): CutWorker | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./sureCut.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };

export const sureCutAside = (open: () => CutWorker | null = start): typeof sureCut => async (ask, signal) => {
  signal.throwIfAborted();
  const worker = open();
  if (!worker) return sureCut(ask, signal);
  const { eye, one: { left, pixels, thing, top }, photo } = ask, send = (said: ToSure): void => { worker.postMessage(said); };
  let stop = (): void => undefined, hasSpoken = false;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => { reject(signal.reason as Error); };
      signal.addEventListener('abort', stop, { once: true });
      // One that does not start at all did nothing yet: the page does the work.
      worker.onerror = (event) => { event.preventDefault(); if (hasSpoken) reject(new Error('Checking the cut broke off.')); else sureCut(ask, signal).then(resolve, reject); };
      worker.onmessage = ({ data }: MessageEvent<FromSure>) => {
        hasSpoken = true;
        if ('done' in data) resolve(data.done); else if ('failed' in data) reject(new Error(data.failed)); else eye!(data.ask, signal).then((said) => { if (!signal.aborted) send({ said }); }, reject);
      };
      send({ photo, one: { left, pixels, thing, top }, hasEye: Boolean(eye) });
    });
  } finally { signal.removeEventListener('abort', stop); worker.terminate(); }
};
