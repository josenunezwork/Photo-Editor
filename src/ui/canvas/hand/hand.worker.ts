import { lookAt } from '@/lib/hand/look';
import { playHand } from '@/lib/hand/play';
import type { HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

/** Plays strokes and makes close-ups beside the page, which goes on meanwhile. Fills go back to it: several run at once. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HandWorkerAsk>) => void) | null;
  postMessage: (message: HandWorkerAnswer, transfer?: Transferable[]) => void;
};
const waiting = new Map<number, (pixels: Uint8ClampedArray | null) => void>();
let fills = 0;

const fill = (pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number, _signal: AbortSignal, thing?: number) => new Promise<Uint8ClampedArray | null>((resolve) => {
  const id = fills++;
  waiting.set(id, resolve);
  // A line still needs its `state` afterwards.
  scope.postMessage({ kind: 'fill', id, pixels, state, width, height, ...(thing ? { thing } : {}) }, thing ? [pixels.buffer, state.buffer] : [pixels.buffer]);
});

scope.onmessage = async ({ data }) => {
  if (data.kind === 'filled') { waiting.get(data.id)?.(data.pixels); waiting.delete(data.id); return; }
  try {
    if (data.kind === 'look') {
      const look = lookAt(data.photo);
      scope.postMessage({ kind: 'looked', look }, [look.pixels.buffer]);
      return;
    }
    const { works } = await playHand(data.photo, data.plan, { fill }, { things: data.things, onStroke: (_, index) => scope.postMessage({ kind: 'stroke', index }) });
    scope.postMessage({ kind: 'played', works }, works.flatMap(({ patch }) => (patch ? [patch.data.buffer] : [])));
  } catch { scope.postMessage({ kind: 'failed' }); }
};
