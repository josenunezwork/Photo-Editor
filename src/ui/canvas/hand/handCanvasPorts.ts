import type { Compositor } from '@/engine/Compositor';
import type { HandFault, HandPlan } from '@/lib/hand/contract';
import { isDarkIdea } from '@/lib/fill/darkIdea';
import { lookAt, type HandLook } from '@/lib/hand/look';
import type { MatchedLight } from '@/lib/hand/matchLight';
import type { HandPatch } from '@/lib/hand/patch';
import type { OfferedPlace } from '@/lib/hand/placesStain';
import type { HandWork } from '@/lib/hand/play';
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { HairStroke } from '@/lib/selection/hairBand';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import ColorOldPhotoWorker from '@/ui/canvas/color-old-photo-lazy/colorOldPhoto.worker?worker';
import type { ColorOldPhotoWorkerRequest, ColorOldPhotoWorkerResponse } from '@/ui/canvas/color-old-photo-lazy/colorOldPhotoProtocol';
import { createSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import type { SelectionFillIdea, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';
import type { RefinementWorkerRequest, RefinementWorkerResponse } from '@/ui/canvas/selection-refinement-lazy/refinement.worker';
import HandWorker from './hand.worker?worker';
import HandFindWorker from './handFind.worker?worker';
import HandLightWorker from './handLight.worker?worker';
import HandLookWorker from './handLook.worker?worker';
import type { HandFindAsk, HandLightAsk, HandLookAnswer, HandLookAsk, HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

/** What the hand has done beside the page. The pixels of `photo` go along: afterwards it is empty. Null when it stopped or failed. */
export interface HandCanvasPorts {
  readonly look: (photo: HandPhoto, signal: AbortSignal) => Promise<HandLook | null>;
  /** What the strokes touch, for those that name a thing (`findHandThings`). */
  readonly find: (plan: HandPlan, photo: Document, renderer: Pick<Compositor, 'captureCompositeSampleAsync'>, signal: AbortSignal) => Promise<readonly (HandThing | null)[]>;
  readonly play: (photo: HandPhoto, plan: HandPlan, things: readonly (HandThing | null)[], signal: AbortSignal, onStroke?: (index: number) => void, onModelMissing?: () => void) => Promise<readonly HandWork[] | null>;
  /** The numbered places for what a wish names, found in the picture of the whole photo, in pixels of the photo; null when none could be looked for, and the wish goes on without. */
  readonly offer?: (what: HandFault, whole: HandLook, signal: AbortSignal) => Promise<readonly OfferedPlace[] | null>;
  readonly release?: () => void;
}

/** A close-up from so few pixels is made faster than a worker starts. */
const LOOK_HERE = 1_500_000;
/** Idle fill and hand workers are kept warm briefly so multi-piece cables and spots skip repeated WASM compilation. */
const IDLE_MS = 12_000;
const MAX_FILL_WORKERS = 8;

const ownBuffer = (view: ArrayBufferView): ArrayBuffer | null => (
  view.byteOffset === 0 && view.byteLength === view.buffer.byteLength && view.buffer instanceof ArrayBuffer ? view.buffer : null
);

interface PendingJob {
  readonly signal: AbortSignal;
  readonly over: AbortController;
  readonly onMessage: (msg: HandWorkerAnswer) => void;
  readonly settle: (failed: boolean) => void;
  readonly onModelMissing?: () => void;
}

let handWorker: Worker | null = null;
let handIdle: ReturnType<typeof setTimeout> | null = null;
let nextReq = 1;
const jobs = new Map<number, PendingJob>();

let lookWorker: Worker | null = null;
let lookIdle: ReturnType<typeof setTimeout> | null = null;
let nextLook = 1;
const looks = new Map<number, (answer: HandLookAnswer | null) => void>();

const idleFillWorkers: Worker[] = [];
const busyFillWorkers = new Set<Worker>();
let fillIdle: ReturnType<typeof setTimeout> | null = null;

function dropLookWorker(): void {
  if (lookIdle !== null) { clearTimeout(lookIdle); lookIdle = null; }
  lookWorker?.terminate();
  lookWorker = null;
  for (const settle of [...looks.values()]) settle(null);
}

/** One look in `handLook.worker`; the pixels go along. Null when it stopped or failed. */
function askLook(build: (id: number) => HandLookAsk, signal: AbortSignal): Promise<HandLookAnswer | null> {
  if (signal.aborted) return Promise.resolve(null);
  if (lookIdle !== null) { clearTimeout(lookIdle); lookIdle = null; }
  if (!lookWorker) {
    try { lookWorker = new HandLookWorker(); } catch { return Promise.resolve(null); }
    lookWorker.onmessage = ({ data }: MessageEvent<HandLookAnswer>) => looks.get(data.id)?.(data);
    lookWorker.onerror = lookWorker.onmessageerror = dropLookWorker;
  }
  const id = nextLook++, ask = build(id), worker = lookWorker;
  return new Promise((resolve) => {
    const settle = (answer: HandLookAnswer | null): void => {
      signal.removeEventListener('abort', onAbort);
      if (!looks.delete(id)) return;
      if (looks.size === 0 && lookWorker) lookIdle = setTimeout(dropLookWorker, IDLE_MS);
      resolve(answer);
    };
    const onAbort = (): void => settle(null);
    signal.addEventListener('abort', onAbort, { once: true });
    looks.set(id, settle);
    const views = ask.kind === 'traces' ? [ask.photo.data, ask.patch.data] : [ask.photo.data];
    try { worker.postMessage(ask, views.flatMap((view) => ownBuffer(view) ?? [])); } catch { settle(null); }
  });
}

function clearTimers(): void {
  if (handIdle !== null) { clearTimeout(handIdle); handIdle = null; }
  if (fillIdle !== null) { clearTimeout(fillIdle); fillIdle = null; }
}

function scheduleHandIdle(): void {
  if (handIdle !== null) clearTimeout(handIdle);
  if (jobs.size > 0 || !handWorker) return;
  handIdle = setTimeout(() => { handIdle = null; if (jobs.size === 0 && handWorker) { handWorker.terminate(); handWorker = null; } }, IDLE_MS);
}

function scheduleFillIdle(): void {
  if (fillIdle !== null) clearTimeout(fillIdle);
  if (busyFillWorkers.size > 0 || idleFillWorkers.length === 0) return;
  fillIdle = setTimeout(() => {
    fillIdle = null;
    if (busyFillWorkers.size === 0) while (idleFillWorkers.length) idleFillWorkers.pop()!.terminate();
  }, IDLE_MS);
}

function dropHandWorker(): void {
  if (handIdle !== null) { clearTimeout(handIdle); handIdle = null; }
  if (handWorker) { handWorker.onmessage = null; handWorker.onerror = null; handWorker.onmessageerror = null; handWorker.terminate(); handWorker = null; }
  const active = [...jobs.values()];
  jobs.clear();
  for (const job of active) job.settle(true);
}

function releaseAllWorkers(): void {
  clearTimers();
  if (jobs.size === 0 && handWorker) { handWorker.onmessage = null; handWorker.terminate(); handWorker = null; }
  if (looks.size === 0) dropLookWorker();
  while (idleFillWorkers.length) idleFillWorkers.pop()!.terminate();
}

/** Runs one fill in a pooled `selectionFill.worker`, transferring `pixels` and `state` without copying. Where a whole thing stood, the model for that helps if it is on this device. */
function runPooledFill({ pixels, state, width, height, isThing = false }: Extract<HandWorkerAnswer, { kind: 'fill' }>, signal: AbortSignal, onModelMissing?: () => void): Promise<Uint8ClampedArray | null> {
  if (signal.aborted) return Promise.resolve(null);
  if (fillIdle !== null) { clearTimeout(fillIdle); fillIdle = null; }
  let worker = idleFillWorkers.pop();
  if (!worker) {
    try { worker = createSelectionFillWorker(); } catch { return Promise.resolve(null); }
  }
  const activeWorker = worker;
  busyFillWorkers.add(activeWorker);
  return new Promise((resolve) => {
    let done = false;
    const finish = (out: Uint8ClampedArray | null, reusable: boolean): void => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', onAbort);
      activeWorker.onmessage = null;
      activeWorker.onerror = null;
      activeWorker.onmessageerror = null;
      busyFillWorkers.delete(activeWorker);
      if (reusable && idleFillWorkers.length < MAX_FILL_WORKERS) {
        idleFillWorkers.push(activeWorker);
        scheduleFillIdle();
      } else {
        activeWorker.terminate();
      }
      resolve(out);
    };
    const onAbort = (): void => finish(null, false);
    signal.addEventListener('abort', onAbort, { once: true });
    activeWorker.onerror = () => finish(null, false);
    activeWorker.onmessageerror = () => finish(null, false);
    activeWorker.onmessage = ({ data }: MessageEvent<SelectionFillWorkerResponse>) => {
      if (data.kind === 'progress') return;
      if (data.kind === 'view') {
        const seen = data.view.slice();
        void import('@/ui/canvas/pixelOps/fillIdea').then(({ fillIdea }) => fillIdea(data.view, 'if-here', signal, onModelMissing)).catch(() => null).then((made) => {
          // Where a whole thing stood, a picture that goes on with its shadow looks burnt.
          const picture = made && !isDarkIdea(seen, made) ? made : null;
          if (!done) activeWorker.postMessage({ kind: 'idea', picture } satisfies SelectionFillIdea, picture ? [picture.buffer] : []);
        });
        return;
      }
      if (data.kind === 'done' && data.pixels.byteLength === width * height * 4) finish(new Uint8ClampedArray(data.pixels), true);
      else finish(null, data.kind === 'no-surround');
    };
    const pBuf = ownBuffer(pixels) ?? pixels.slice().buffer;
    const sBuf = ownBuffer(state) ?? state.slice().buffer;
    const req: SelectionFillWorkerRequest = { kind: 'texture', width, height, pixels: pBuf, state: sBuf, takesIdea: isThing };
    try { activeWorker.postMessage(req, [pBuf, sBuf]); } catch { finish(null, false); }
  });
}

/** Runs one hair refinement pass in the existing lazy `refinement.worker` so `hand.worker` does not bundle `hairBand.ts`. */
function runHairRefine(
  mask: Float32Array,
  width: number,
  height: number,
  photo: HandPhoto,
  strokes: readonly HairStroke[],
  signal: AbortSignal,
): Promise<Float32Array | null> {
  if (signal.aborted) return Promise.resolve(null);
  let worker: Worker;
  try {
    worker = new Worker(new URL('../selection-refinement-lazy/refinement.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (out: Float32Array | null): void => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      resolve(out);
    };
    const onAbort = (): void => finish(null);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => finish(null);
    worker.onmessageerror = () => finish(null);
    worker.onmessage = ({ data }: MessageEvent<RefinementWorkerResponse>) => {
      if (data.type === 'result') finish(data.result?.data ?? null);
    };
    const source: Selection = { id: 'hand-hair', width, height, data: mask, bounds: { x: 0, y: 0, w: width, h: height }, feather: 0 };
    const req: RefinementWorkerRequest = {
      type: 'refine',
      requestId: 1,
      sourceId: 'hand-hair',
      source,
      kind: 'edge',
      radius: 0,
      photo: { width: photo.width, height: photo.height, data: photo.data },
      hair: strokes,
    };
    const transfer: Transferable[] = [];
    const mBuf = ownBuffer(mask), pBuf = ownBuffer(photo.data);
    if (mBuf) transfer.push(mBuf);
    if (pBuf && pBuf !== mBuf) transfer.push(pBuf);
    try { worker.postMessage(req, transfer); } catch { finish(null); }
  });
}

/** A natural color, in the worker of Color an Old Photo. Rejects when it stopped or failed. */
async function runNaturalColor({ photo, cover, options }: Extract<HandWorkerAnswer, { kind: 'natural' }>, signal: AbortSignal): Promise<HandPatch | null> {
  signal.throwIfAborted();
  const worker = new ColorOldPhotoWorker();
  return new Promise<HandPatch | null>((resolve, reject) => {
    const stop = (): void => reject(new Error('The coloring stopped.'));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.onmessage = ({ data }: MessageEvent<ColorOldPhotoWorkerResponse>) => { if (data.kind === 'rendered-thing') resolve(data.patch); else stop(); };
    worker.postMessage({ id: 0, kind: 'tint', photo, cover, options } satisfies ColorOldPhotoWorkerRequest, [photo.data.buffer]);
  }).finally(() => worker.terminate());
}

/** The shape of a shadow, a stain or a glare, in a worker of its own. Rejects when it stopped or failed. */
async function runMatch(ask: HandLightAsk, signal: AbortSignal): Promise<MatchedLight | null> {
  signal.throwIfAborted();
  return askOnce<MatchedLight | null>(new HandLightWorker(), ask, [ask.photo.data.buffer as ArrayBuffer], signal);
}

async function offerHandPlaces(what: HandFault, { seen, pixels }: HandLook, signal: AbortSignal): Promise<readonly OfferedPlace[] | null> {
  const [width, height] = seen.size, [, , w, h] = seen.box, photo = { width, height, data: pixels };
  try {
    const faces = what === 'dark face' ? await (await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient')).runFindPrivateFacesWorker({ width, height, rgba: new Uint8Array(pixels) }, width, height, signal) : [];
    signal.throwIfAborted();
    const places = await askOnce<readonly OfferedPlace[] | null>(new HandFindWorker(), { photo, what, faces } satisfies HandFindAsk, [], signal);
    return places && places.map((one) => ({ ...one, soft: one.soft * w / width, outline: one.outline.map((p) => ({ x: p.x * w / width, y: p.y * h / height })) }));
  } catch { return null; }
}

/** One question to a worker that then goes. */
function askOnce<Answer>(worker: Worker, ask: unknown, transfer: Transferable[], signal: AbortSignal): Promise<Answer> {
  return new Promise<Answer>((resolve, reject) => {
    const stop = (): void => reject(new Error('The light could not be measured.'));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = worker.onmessageerror = stop;
    worker.onmessage = ({ data }: MessageEvent<Answer>) => resolve(data);
    worker.postMessage(ask, transfer);
  }).finally(() => worker.terminate());
}

function ensureHandWorker(): Worker | null {
  if (handIdle !== null) { clearTimeout(handIdle); handIdle = null; }
  if (handWorker) return handWorker;
  try { handWorker = new HandWorker(); } catch { return null; }
  handWorker.onerror = dropHandWorker;
  handWorker.onmessageerror = dropHandWorker;
  handWorker.onmessage = ({ data }: MessageEvent<HandWorkerAnswer>) => {
    const job = jobs.get(data.req);
    if (!job) {
      if (data.kind === 'fill' && handWorker) handWorker.postMessage({ kind: 'filled', id: data.id, pixels: null } satisfies HandWorkerAsk);
      if (data.kind === 'natural' && handWorker) handWorker.postMessage({ kind: 'colored', id: data.id, patch: null } satisfies HandWorkerAsk);
      if (data.kind === 'match' && handWorker) handWorker.postMessage({ kind: 'matched', id: data.id, light: null } satisfies HandWorkerAsk);
      if (data.kind === 'hair' && handWorker) handWorker.postMessage({ kind: 'haired', id: data.id, mask: null } satisfies HandWorkerAsk);
      if (data.kind === 'fold' && handWorker) handWorker.postMessage({ kind: 'folded', id: data.id, fold: null } satisfies HandWorkerAsk);
      if (data.kind === 'exact' && handWorker) handWorker.postMessage({ kind: 'exacted', id: data.id, done: null } satisfies HandWorkerAsk);
      if (data.kind === 'judge' && handWorker) handWorker.postMessage({ kind: 'judged', id: data.id, shows: null } satisfies HandWorkerAsk);
      return;
    }
    if (data.kind === 'fill') {
      void runPooledFill(data, job.over.signal, job.onModelMissing).then((pixels) => {
        if (!handWorker) return;
        const buf = pixels ? ownBuffer(pixels) : null;
        handWorker.postMessage({ kind: 'filled', id: data.id, pixels } satisfies HandWorkerAsk, buf ? [buf] : []);
      });
      return;
    }
    if (data.kind === 'natural') {
      // A color that could not be worked out ends the whole plan: "nothing lay there" would be untrue.
      void runNaturalColor(data, job.over.signal).catch(() => { job.settle(true); return null; }).then((patch) => {
        handWorker?.postMessage({ kind: 'colored', id: data.id, patch } satisfies HandWorkerAsk, patch ? [patch.data.buffer] : []);
      });
      return;
    }
    if (data.kind === 'match') {
      // As with a color: "no shadow lies there" would be untrue.
      void runMatch(data.ask, job.over.signal).catch(() => { job.settle(true); return null; }).then((light) => {
        handWorker?.postMessage({ kind: 'matched', id: data.id, light } satisfies HandWorkerAsk, light ? light.gain.map((plane) => plane.buffer as ArrayBuffer) : []);
      });
      return;
    }
    if (data.kind === 'judge') {
      const { id: asked, photo, patch } = data;
      void askLook((id) => ({ kind: 'traces', id, photo, patch }), job.over.signal).then((answer) => handWorker?.postMessage({ kind: 'judged', id: asked, shows: answer?.shows ?? null } satisfies HandWorkerAsk));
      return;
    }
    if (data.kind === 'hair') {
      void runHairRefine(data.mask, data.width, data.height, data.photo, data.strokes, job.over.signal).then((mask) => {
        if (!handWorker) return;
        const buf = mask ? ownBuffer(mask) : null;
        handWorker.postMessage({ kind: 'haired', id: data.id, mask } satisfies HandWorkerAsk, buf ? [buf] : []);
      });
      return;
    }
    if (data.kind === 'fold') {
      const pixels = ownBuffer(data.pixels) ?? data.pixels.slice().buffer;
      void import('@/ui/canvas/restore-old-photo-lazy/restoreWorkerHost')
        .then(({ findFoldInWorker }) => findFoldInWorker({ kind: 'fold', width: data.width, height: data.height, pixels, way: data.way, radius: data.radius }, job.over.signal))
        .catch(() => null)
        .then((fold) => {
          if (!handWorker) return;
          const transfer: Transferable[] = [];
          const eBuf = fold?.evened ? ownBuffer(fold.evened.data) : null;
          const lBuf = fold?.line ? ownBuffer(fold.line.cover) : null;
          if (eBuf) transfer.push(eBuf);
          if (lBuf && lBuf !== eBuf) transfer.push(lBuf);
          handWorker.postMessage({ kind: 'folded', id: data.id, fold } satisfies HandWorkerAsk, transfer);
        });
      return;
    }
    if (data.kind === 'exact') {
      void import('./handExact').then(({ runExactHere }) => runExactHere(data.ask, job.over.signal)).catch(() => null).then((done) => {
        const buf = done?.patch ? ownBuffer(done.patch.data) : null;
        handWorker?.postMessage({ kind: 'exacted', id: data.id, done } satisfies HandWorkerAsk, buf ? [buf] : []);
      });
      return;
    }
    job.onMessage(data);
  };
  return handWorker;
}

function run<T>(
  build: (req: number) => Extract<HandWorkerAsk, { kind: 'play' }>,
  signal: AbortSignal,
  answer: (from: HandWorkerAnswer) => T | undefined,
  onModelMissing?: () => void,
): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  const worker = ensureHandWorker();
  if (!worker) return Promise.resolve(null);
  const req = nextReq++;
  const ask = build(req);
  const over = new AbortController();
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: T | null, killWorker = false): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      jobs.delete(req);
      over.abort();
      if (killWorker && jobs.size === 0) dropHandWorker();
      else scheduleHandIdle();
      resolve(value);
    };
    const onAbort = (): void => settle(null, true);
    signal.addEventListener('abort', onAbort, { once: true });
    jobs.set(req, {
      signal,
      over,
      settle: () => settle(null, false),
      onModelMissing,
      onMessage(data) {
        if (data.kind === 'failed') settle(null);
        else { const value = answer(data); if (value !== undefined) settle(value); }
      },
    });
    const transfer: Transferable[] = [];
    const seen = new Set<ArrayBufferLike>();
    const pushBuf = (view: ArrayBufferView) => { const b = ownBuffer(view); if (b && !seen.has(b)) { seen.add(b); transfer.push(b); } };
    pushBuf(ask.photo.data);
    for (const thing of ask.things) if (thing) {
      for (const c of thing.on) pushBuf(c.data);
      for (const c of thing.off) pushBuf(c.data);
    }
    try { worker.postMessage(ask, transfer); } catch { settle(null, true); }
  });
}

export const handCanvasPorts: HandCanvasPorts = {
  look: async (photo, signal) => (photo.width * photo.height <= LOOK_HERE ? lookAt(photo) : (await askLook((id) => ({ kind: 'look', id, photo }), signal))?.look ?? null),
  find: async (...asked) => (await import('./handThings')).findHandThings(...asked).catch(() => []),
  play: (photo, plan, things, signal, onStroke, onModelMissing) => run((req) => ({ kind: 'play', req, photo, plan, things }), signal, (from) => {
    if (from.kind === 'stroke') onStroke?.(from.index);
    return from.kind === 'played' ? from.works : undefined;
  }, onModelMissing),
  offer: offerHandPlaces,
  release: releaseAllWorkers,
};
