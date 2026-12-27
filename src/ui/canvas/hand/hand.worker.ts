import { withChecks } from '@/lib/hand/lookAgain';
import { playHand, type HandPorts } from '@/lib/hand/play';
import type { HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

/** Plays strokes beside the page, which goes on meanwhile. Fills, natural colors, the shape of a shadow, hair, folds, the app's exact tools and looks at a healed line go back to it: they have workers of their own. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HandWorkerAsk>) => void) | null;
  postMessage: (message: HandWorkerAnswer, transfer?: Transferable[]) => void;
};
const waiting =new Map<number, (result: never) => void>();
let rpcId = 0;

const ownBuffers = (...views: (ArrayBufferView | null | undefined)[]): Transferable[] => {
  const seen = new Set<ArrayBufferLike>(), out: Transferable[] = [];
  for (const v of views) if (v && v.byteOffset === 0 && v.byteLength === v.buffer.byteLength && v.buffer instanceof ArrayBuffer && !seen.has(v.buffer)) { seen.add(v.buffer); out.push(v.buffer); }
  return out;
};

const askHost = <T>(msg: (id: number) => HandWorkerAnswer, views: ArrayBufferView[]): Promise<T | null> => new Promise((resolve) => {
  const id = rpcId++;
  waiting.set(id, resolve as (result: never) => void);
  scope.postMessage(msg(id), ownBuffers(...views));
});

const portsFor = (req: number, isLarge = false): HandPorts => ({
  isLarge,
  fill: (pixels, state, width, height, _signal, isThing) => askHost((id) => ({ kind: 'fill', id, req, pixels, state, width, height, isThing }), [pixels, state]),
  natural: (photo, cover, options) => { const data = photo.data.slice(); return askHost((id) => ({ kind: 'natural', id, req, photo: { ...photo, data }, cover, options }), [data]); },
  match: (photo, strokes, options) => { const data = photo.data.slice(); return askHost((id) => ({ kind: 'match', id, req, ask: { photo: { ...photo, data }, strokes, options } }), [data]); },
  hair: (mask, width, height, photo, strokes) => askHost((id) => ({ kind: 'hair', id, req, mask, width, height, photo, strokes }), [mask, photo.data]),
  fold: (photo, way, radius) => { const pixels = photo.data.slice(); return askHost((id) => ({ kind: 'fold', id, req, pixels, width: photo.width, height: photo.height, way, radius }), [pixels]); },
  exact: (ask) => { const data = ask.photo.data.slice(); return askHost((id) => ({ kind: 'exact', id, req, ask: { ...ask, photo: { ...ask.photo, data } } }), [data]); },
  push: (photo, stroke, scale) => { const data = photo.data.slice(); return askHost((id) => ({ kind: 'push', id, req, photo: { ...photo, data }, stroke, scale }), [data]); },
  traces: (photo, patch) => askHost((id) => ({ kind: 'judge', id, req, photo, patch }), [photo.data, patch.data]),
});

scope.onmessage = async ({ data }) => {
  if (data.kind === 'filled' || data.kind === 'colored' || data.kind === 'matched' || data.kind === 'haired' || data.kind === 'folded' || data.kind === 'exacted' || data.kind === 'pushed' || data.kind === 'judged') {
    const done = waiting.get(data.id) as ((v: unknown) => void) | undefined;
    waiting.delete(data.id);
    done?.(data.kind === 'filled' ? data.pixels : data.kind === 'colored' ? data.patch : data.kind === 'matched' ? data.light : data.kind === 'haired' ? data.mask : data.kind === 'folded' ? data.fold : data.kind === 'exacted' || data.kind === 'pushed' ? data.done : data.shows);
    return;
  }
  const { req } = data;
  try {
    const played = await playHand(data.photo, data.plan, portsFor(req, data.isLarge), {
      things: data.things,
      onStroke: (_, index) => scope.postMessage({ kind: 'stroke', req, index }),
    });
    const works = withChecks(data.photo, played, data.plan.strokes);
    scope.postMessage({ kind: 'played', req, works }, ownBuffers(...works.map((w) => w.patch?.data)));
  } catch { scope.postMessage({ kind: 'failed', req }); }
};
