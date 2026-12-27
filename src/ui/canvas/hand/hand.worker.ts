import { lookAt } from '@/lib/hand/look';
import type { HandPatch } from '@/lib/hand/patch';
import { playHand, type HandPorts } from '@/lib/hand/play';
import type { HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

/** Plays strokes and makes close-ups beside the page, which goes on meanwhile. Fills and natural colors go back to it: they have workers of their own. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HandWorkerAsk>) => void) | null;
  postMessage: (message: HandWorkerAnswer, transfer?: Transferable[]) => void;
};
const waiting = new Map<number, (pixels: Uint8ClampedArray | null) => void>();
const coloring = new Map<number, (patch: HandPatch | null) => void>();
let asked = 0;

const fill = (pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number) => new Promise<Uint8ClampedArray | null>((resolve) => {
  const id = asked++;
  waiting.set(id, resolve);
  scope.postMessage({ kind: 'fill', id, pixels, state, width, height });
});

const natural: HandPorts['natural'] = (photo, cover, options) => new Promise((resolve) => {
  const id = asked++, copy = { ...photo, data: photo.data.slice() };
  coloring.set(id, resolve);
  scope.postMessage({ kind: 'natural', id, photo: copy, cover, options }, [copy.data.buffer]);
});

scope.onmessage = async ({ data }) => {
  if (data.kind === 'filled') { waiting.get(data.id)?.(data.pixels); waiting.delete(data.id); return; }
  if (data.kind === 'colored') { coloring.get(data.id)?.(data.patch); coloring.delete(data.id); return; }
  try {
    if (data.kind === 'look') {
      const look = lookAt(data.photo);
      scope.postMessage({ kind: 'looked', look }, [look.pixels.buffer]);
      return;
    }
    const { works } = await playHand(data.photo, data.plan, { fill, natural }, { things: data.things, onStroke: (_, index) => scope.postMessage({ kind: 'stroke', index }) });
    scope.postMessage({ kind: 'played', works }, works.flatMap(({ patch }) => (patch ? [patch.data.buffer] : [])));
  } catch { scope.postMessage({ kind: 'failed' }); }
};
