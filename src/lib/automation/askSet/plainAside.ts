/** `plainTry` in a worker of its own: it takes seconds, and few photos need it, so the worker that cuts out does not carry it. */
import type { PlainTry } from './plainCut';
import type { Pixels } from './types';

export type PlainCutter = (photo: Pixels, seen: Uint8Array) => Promise<PlainTry | null>;
/** Null as well where no worker starts: then there is no second cut, and the person is asked. */
export const plainAside: PlainCutter = (photo, seen) => new Promise((resolve) => {
  if (typeof Worker !== 'function') { resolve(null); return; }
  const worker = new Worker(new URL('./plainCut.worker.ts', import.meta.url), { type: 'module' }), end = (one: PlainTry | null): void => { worker.terminate(); resolve(one); };
  worker.onerror = (event) => { event.preventDefault(); end(null); };
  worker.onmessage = ({ data }: MessageEvent<PlainTry | null>) => { end(data); };
  worker.postMessage([photo, seen]);
});
