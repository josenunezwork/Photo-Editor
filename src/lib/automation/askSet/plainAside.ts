/** `cutOnPlainGround` in a worker of its own: it takes seconds, and few photos need it, so the worker that cuts out does not carry it. */
import type { PlainCut } from './plainCut';
import type { Pixels } from './types';

export type PlainCutter = (photo: Pixels, seen: Uint8Array) => Promise<PlainCut | null>;
/** Null as well where no worker starts: then there is no second cut, and the person is asked. */
export const plainAside: PlainCutter = async (photo, seen) => {
  if (typeof Worker !== 'function') return null;
  const worker = new Worker(new URL('./plainCut.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<PlainCut | null>((resolve) => {
      worker.onerror = (event) => { event.preventDefault(); resolve(null); };
      worker.onmessage = ({ data }: MessageEvent<PlainCut | null>) => { resolve(data); };
      worker.postMessage([photo, seen]);
    });
  } finally { worker.terminate(); }
};
