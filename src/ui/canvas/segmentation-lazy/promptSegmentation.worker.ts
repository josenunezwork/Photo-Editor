import { BehindHole } from './behindHole';
import { readBox } from './boxReading';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { lookForPhotoThings } from './photoThingsLook';
import { PromptSegmentationRuntime, promptUnavailableReason } from './promptSegmentationRuntime';
import type { PromptFrame, PromptSegmentationReply, PromptSegmentationRequest } from './promptSegmentationProtocol';
import { findSameThing, isSomebody, printMarkedThing, thingUnderPoint } from './sameThingLook';

// Ask's object selector worker. It is never terminated for a cancelled click: cancel aborts one request by id, so the
// compiled models (97 MB of weights) and the resident photo's embeddings survive rapid clicks.

let runtime: PromptSegmentationRuntime | null = null;
/** The bundled people model, started only by the first look for the photo's things or for people in a mark. */
let people: LocalSegmentationRuntime | null = null;
let behindHole: BehindHole | null = null;
const running = new Map<number, AbortController>();
/** Decodes waiting on the page's `source` answer, by request id. */
const sources = new Map<number, (frame: PromptFrame | null) => void>();
const post = (reply: PromptSegmentationReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

function runtimeFor(wasmUrl: string): PromptSegmentationRuntime {
  if (new URL(wasmUrl).origin !== self.location.origin) throw new Error('Local model assets must be on this device.');
  return runtime ??= new PromptSegmentationRuntime({ wasmUrl });
}

const peopleFor = (wasmUrl: string) => people ??= new LocalSegmentationRuntime({ wasmUrl });

/** Asks the page for the photo at most `maxEdge` long; an abort answers null so the decode can stop. */
function readSource(id: number, signal: AbortSignal, maxEdge: number): Promise<PromptFrame | null> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(null); return; }
    const settle = (frame: PromptFrame | null) => { sources.delete(id); signal.removeEventListener('abort', onAbort); resolve(frame); };
    const onAbort = () => settle(null);
    signal.addEventListener('abort', onAbort, { once: true });
    sources.set(id, settle);
    post({ id, kind: 'source-request', maxEdge });
  });
}

async function handle(request: Exclude<PromptSegmentationRequest, { kind: 'cancel' | 'source' }>, signal: AbortSignal): Promise<void> {
  const { id } = request;
  const onProgress = (progress: { loaded: number; total: number }) => { if (!signal.aborted) post({ id, kind: 'progress', progress }); };
  switch (request.kind) {
    case 'check-cached':
      post({ id, kind: 'cached', cached: await (runtime ?? new PromptSegmentationRuntime()).isCached() });
      return;
    case 'prepare':
      await runtimeFor(request.wasmUrl).prepare(signal, onProgress, request.download);
      post({ id, kind: 'ready' });
      return;
    case 'encode': {
      const result = await runtimeFor(request.wasmUrl).encode(request.sampleKey, request.frame, signal, onProgress, request.download);
      post({ id, kind: 'encoded', sampleKey: request.sampleKey, ...result });
      return;
    }
    case 'decode': {
      if (!runtime) { post({ id, kind: 'unavailable', reason: 'not-encoded' }); return; }
      const mask = await runtime.decode(request.sampleKey, request.points, request.mode, request.output, signal, request.source ? maxEdge => readSource(id, signal, maxEdge) : undefined);
      post({ id, kind: 'mask', mask }, [mask.alpha.buffer as ArrayBuffer]);
      return;
    }
    case 'refine': {
      if (!runtime) { post({ id, kind: 'unavailable', reason: 'not-encoded' }); return; }
      const mask = await runtime.refine(request.sampleKey, request.mask, request.points, signal, request.source ? maxEdge => readSource(id, signal, maxEdge) : undefined);
      post({ id, kind: 'refined', mask }, [mask.alpha.buffer as ArrayBuffer]);
      return;
    }
    case 'things': {
      if (!runtime) { post({ id, kind: 'unavailable', reason: 'not-encoded' }); return; }
      const found = await lookForPhotoThings(runtime, peopleFor(request.wasmUrl), request.sampleKey, request.words, signal);
      post({ id, kind: 'things', found }, found.things.flatMap(thing => [thing.alpha, thing.picture.rgba, ...thing.parts ?? []].map(pixels => pixels.buffer as ArrayBuffer)));
      return;
    }
    case 'somebody':
      post({ id, kind: 'somebody', isSomebody: await isSomebody(peopleFor(request.wasmUrl), request.frame, request.outline, signal) });
      return;
    case 'print':
      post({ id, kind: 'print', print: await printMarkedThing(runtimeFor(request.wasmUrl), peopleFor(request.wasmUrl), request.frame, request.outline, signal) });
      return;
    case 'same-thing': {
      const { at, frame, print, wasmUrl } = request, finder = runtimeFor(wasmUrl);
      const found = at ? await thingUnderPoint(finder, peopleFor(wasmUrl), print, frame, at, signal) : await findSameThing(finder, peopleFor(wasmUrl), print, frame, signal);
      post({ id, kind: 'same-thing', found });
      return;
    }
    case 'in-box': {
      const outlines = await readBox(runtimeFor(request.wasmUrl), request.frame, request.box, signal);
      post({ id, kind: 'in-box', outlines }, outlines.map(({ alpha }) => alpha.buffer as ArrayBuffer));
      return;
    }
    case 'behind-hole': {
      const picture = await (behindHole ??= new BehindHole(peopleFor(request.wasmUrl))).look(request.view, { signal, onProgress, mayDownload: request.download === true });
      post({ id, kind: 'behind-hole', picture }, picture ? [picture.buffer] : []);
      return;
    }
    case 'prepare-fill':
      await (behindHole ??= new BehindHole(peopleFor(request.wasmUrl))).prepare({ signal, onProgress, mayDownload: request.download === true });
      post({ id, kind: 'ready' });
      return;
    case 'release':
      await runtime?.release();
      post({ id, kind: 'ready' });
      return;
  }
}

self.onmessage = ({ data }: MessageEvent<PromptSegmentationRequest>) => {
  if (data.kind === 'cancel') { running.get(data.id)?.abort(); return; }
  if (data.kind === 'source') { sources.get(data.id)?.(data.frame); return; }
  const controller = new AbortController();
  running.set(data.id, controller);
  void handle(data, controller.signal).catch(error => {
    const reason = promptUnavailableReason(error, controller.signal);
    post({ id: data.id, kind: 'unavailable', reason, ...(reason === 'failed' && error instanceof Error ? { detail: error.message } : {}) });
  }).finally(() => running.delete(data.id));
};
