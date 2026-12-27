import { lookAt } from '@/lib/hand/look';
import { findTraces } from '@/lib/hand/traces';
import type { HandLookAnswer, HandLookAsk } from './handWorkerProtocol';

/** Looks for the hand, beside the page: close-ups for whoever plans the strokes, and how much a healed line still shows. */
const scope = self as unknown as { onmessage: ((event: MessageEvent<HandLookAsk>) => void) | null; postMessage: (message: HandLookAnswer, transfer?: Transferable[]) => void };

scope.onmessage = ({ data }) => {
  const { id, photo } = data;
  try {
    if (data.kind === 'traces') { scope.postMessage({ id, shows: findTraces(photo, data.patch, data.scale) }); return; }
    const look = lookAt(photo);
    scope.postMessage({ id, look }, [look.pixels.buffer]);
  } catch { scope.postMessage({ id }); }
};
