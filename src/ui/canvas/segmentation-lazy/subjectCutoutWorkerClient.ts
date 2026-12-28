import type { HairMap } from '@/lib/selection/hairMap';
import workerUrl from './subjectCutout.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';
import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { SubjectBackgroundCutoutResult } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import type { CutoutEdgeJob, CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import type { ObjectOutline } from '@/lib/selection/objectMark';
import type { FoundSubject, SubjectFinishPorts, ThingCutOut } from '@/lib/selection/subjectFinish';
import type { PhotoPart } from '@/lib/selection/thingFromCloseLook';
import type {
  SubjectObjectCutoutResolveInput,
  SubjectObjectCutoutResolveResult,
} from '@/ui/canvas/cutout-finder/subjectObjectCutoutChoice';
import {
  type SubjectCutoutRefusalReason,
  type SubjectCutoutSource,
  type computeSubjectCutout,
} from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
import type { PointObjectJobInput, PointObjectJobResult, PointObjectSample } from './pointObjectWorkerJob';
type SubjectCutoutResult = Awaited<ReturnType<typeof computeSubjectCutout>>;

/**
 * What is known of a thing before it is looked for: the `ring` drawn round it, 1 inside at the preview's size; its `outline`
 * by the object finder, drawn for the wait and for the join; or the looks at it, to be made one (`joinLooks`), each 0 to 255
 * on a grid of its own over the whole photo.
 */
export type ToldThing = { readonly ring: Uint8Array } | { readonly outline: ObjectOutline }
  | { readonly marked: ObjectOutline; readonly own: ObjectOutline | null; readonly close: ObjectOutline; readonly isDrawn?: true };

export type SubjectCutoutWorkerRequest = { id: number; wasmUrl: string } & (
  | { kind: 'warm' }
  | { kind: 'cutout'; source: SubjectCutoutSource; reportBusyScene?: true; reportPersonMatte?: true; litBackdrop?: true }
  | { kind: 'point-object'; job: PointObjectJobInput }
  | { kind: 'point-object-prepare'; job: Pick<PointObjectJobInput, 'sampleKey' | 'sample' | 'documentId'> }
  | { kind: 'people-check'; frame: { width: number; height: number; rgba: Uint8Array } }
  | { kind: 'people-classes'; rgba256: Uint8Array }
  | { kind: 'find-faces'; frame: { width: number; height: number; rgba: Uint8Array }; docWidth: number; docHeight: number }
  | { kind: 'smooth-skin'; photo: { width: number; height: number; data: Uint8Array }; document: { id: string; revision: number }; areaSize?: { width: number; height: number } }
  | { kind: 'finish'; width: number; height: number; preview: PointObjectSample; found: FoundSubject | null }
  | { kind: 'thing'; width: number; height: number; preview: PointObjectSample; x: number; y: number; withLarger: boolean; told?: ToldThing }
  | { kind: 'edge'; job: CutoutEdgeJob }
  | { kind: 'strands'; mask: Uint8Array; photo: PointObjectSample; hair: HairMap | null }
  | { kind: 'resolve-object-cutout'; payload: SubjectObjectCutoutResolveInput }
);
export type SubjectCutoutWorkerResponse = { id: number } & (
  | { ok: true; result: SubjectCutoutResult; faceGrid?: FaceConfidenceGridV1 | null; faceUnchecked?: true; refusalReason?: SubjectCutoutRefusalReason | null; busyScene?: BusySubjectSceneEvidence; personMatte?: Uint8Array | null }
  | { ok: true; kind: 'point-object'; pick: PointObjectJobResult | 'sample-missing' }
  | { ok: true; kind: 'point-object-prepare'; prepared: boolean }
  | { ok: true; kind: 'people-check'; verdict: 'detected' | 'clear' }
  | { ok: true; kind: 'people-classes'; logits: Float32Array }
  | { ok: true; kind: 'find-faces'; faces: readonly DetectedFaceCandidate[] }
  | { ok: true; kind: 'find-faces-progress'; fraction: number }
  | { ok: true; kind: 'smooth-skin'; skin: { coverage: Float32Array; face: number; width?: number; height?: number; blotches?: readonly number[] } | null }
  | { ok: true; kind: 'finish'; found: FoundSubject | null }
  | { ok: true; kind: 'thing'; thing: ThingCutOut | null }
  | { ok: true; kind: 'edge'; tiles: CutoutEdgeTile[] }
  | { ok: true; kind: 'strands'; mask: Uint8Array }
  | { ok: true; kind: 'resolve-object-cutout'; result: SubjectObjectCutoutResolveResult }
  | ({ ok: true; kind: 'finish-ask' } & SubjectFinishAsk)
  | { ok: false; error: string }
);

/** What a last look in the worker wants of the page, which alone has the photo and its GPU: `seed` fitted at full size, or, without one, the photo at its own size, all of it or a `part`. */
export interface SubjectFinishAsk { readonly ask: number; readonly seed: Uint8Array | null; readonly width: number; readonly height: number; readonly part?: PhotoPart }
export interface SubjectFinishAnswer { readonly kind: 'finish-answer'; readonly ask: number; readonly photo: PointObjectSample | null; readonly alpha: Uint8Array | null }

/**
 * A fresh instance of the subject-cutout worker. Project photo measurements post their own
 * `photo-measurement` messages to one, so they ship no second copy of the segmentation code.
 */
export function createSubjectCutoutWorker(): Worker {
  return createLiteRtWorker(workerUrl);
}

/**
 * One worker and its requests. Subject cutouts (photo preparation, starter previews, Select Subject) run in one; Ask
 * Point picks in their own, so a click is never queued behind a full-size cutout that cannot yield (a pick measured
 * 1.4-3.3 s while starter previews ran in a shared worker, about 0.2 s once its matte is ready).
 */
export const SUBJECT_CUTOUT_IDLE_MS = 120_000;
export const SUBJECT_CUTOUT_HIDDEN_IDLE_MS = 15_000;

interface WorkerLane {
  worker: Worker | null;
  /** The `sampleKey` of the pixels the live worker holds for Point picks; cleared whenever that worker goes. */
  residentSampleKey: string | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  readonly pending: Map<number, {
    settle: (data: SubjectCutoutWorkerResponse) => void;
    /** Answers a question the worker has on the way. */
    asked?: ((ask: SubjectFinishAsk) => void) | undefined;
    onProgress?: ((fraction: number) => void) | undefined;
    reject: (error: Error) => void;
    cleanup: () => void;
  }>;
}

const cutoutLane: WorkerLane = { worker: null, residentSampleKey: null, idleTimer: null, pending: new Map() };
const pointLane: WorkerLane = { worker: null, residentSampleKey: null, idleTimer: null, pending: new Map() };
const allLanes: readonly WorkerLane[] = [cutoutLane, pointLane];
let serial = 0;
let lifecycleAttached = false;

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function clearLaneIdleTimer(lane: WorkerLane): void {
  if (lane.idleTimer !== null) {
    clearTimeout(lane.idleTimer);
    lane.idleTimer = null;
  }
}

function scheduleLaneIdleTimer(lane: WorkerLane): void {
  clearLaneIdleTimer(lane);
  if (!lane.worker || lane.pending.size > 0) return;
  const target = lane.worker;
  const delay = isDocumentHidden() ? SUBJECT_CUTOUT_HIDDEN_IDLE_MS : SUBJECT_CUTOUT_IDLE_MS;
  lane.idleTimer = setTimeout(() => {
    lane.idleTimer = null;
    if (lane.worker === target && lane.pending.size === 0) dropWorker(lane, target);
  }, delay);
}

function onVisibilityChange(): void {
  for (const lane of allLanes) {
    if (lane.worker && lane.pending.size === 0) scheduleLaneIdleTimer(lane);
  }
}

function onPageHide(): void {
  for (const lane of allLanes) {
    if (lane.worker && lane.pending.size === 0) dropWorker(lane, lane.worker);
  }
}

function syncLifecycleListeners(): void {
  const anyLive = allLanes.some(lane => lane.worker !== null);
  if (anyLive && !lifecycleAttached) {
    lifecycleAttached = true;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide);
  } else if (!anyLive && lifecycleAttached) {
    lifecycleAttached = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
  }
}

function dropWorker(lane: WorkerLane, target: Worker): void {
  if (lane.worker === target) {
    clearLaneIdleTimer(lane);
    lane.worker = null;
    lane.residentSampleKey = null;
    syncLifecycleListeners();
  }
  target.terminate();
}

function stop(lane: WorkerLane, error: Error): void {
  clearLaneIdleTimer(lane);
  lane.worker?.terminate(); lane.worker = null; lane.residentSampleKey = null;
  syncLifecycleListeners();
  for (const request of lane.pending.values()) { request.cleanup(); request.reject(error); }
  lane.pending.clear();
}

function liveWorker(lane: WorkerLane): Worker {
  if (lane.worker) return lane.worker;
  const created = createSubjectCutoutWorker();
  lane.worker = created;
  lane.residentSampleKey = null;
  syncLifecycleListeners();
  created.onmessage = ({ data }: MessageEvent<SubjectCutoutWorkerResponse>) => {
    const request = lane.pending.get(data.id);
    if (!request) return;
    if (data.ok && 'kind' in data && data.kind === 'finish-ask') { request.asked?.(data); return; }
    if (data.ok && 'kind' in data && data.kind === 'find-faces-progress') { request.onProgress?.(data.fraction); return; }
    lane.pending.delete(data.id); request.cleanup();
    request.settle(data);
    if (lane.worker === created && lane.pending.size === 0) scheduleLaneIdleTimer(lane);
  };
  // A start that failed or timed out says so, and callers show it as such; a crash stays a plain failure.
  created.onerror = (event?: ErrorEvent) => {
    const message = event?.message;
    if (lane.worker === created) stop(lane, new Error(isModelStartFailure(message) ? message! : 'subject-cutout-unavailable'));
  };
  return created;
}

/**
 * Posts one request and settles it from the worker's reply. Cancelling the only request in flight terminates the
 * worker, which also stops WASM or JS work that cannot poll an AbortSignal; otherwise the worker is told to cancel.
 */
function post<T>(
  lane: WorkerLane,
  build: (id: number, wasmUrl: string) => { request: SubjectCutoutWorkerRequest; transfer?: Transferable[] },
  signal: AbortSignal,
  settle: (data: SubjectCutoutWorkerResponse, resolve: (value: T) => void, reject: (error: Error) => void) => void,
  answer?: (ask: SubjectFinishAsk) => Promise<{ answer: SubjectFinishAnswer; transfer: Transferable[] }>,
  onProgress?: (fraction: number) => void,
): Promise<T> {
  signal.throwIfAborted();
  clearLaneIdleTimer(lane);
  const target = liveWorker(lane), id = ++serial, { pending } = lane;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id); request.cleanup(); reject(new DOMException('Cancelled', 'AbortError'));
      if (pending.size === 0) dropWorker(lane, target);
      else target.postMessage({ kind: 'cancel', id });
    };
    const asked = answer && ((ask: SubjectFinishAsk) => { void answer(ask).then(made => { if (pending.has(id)) target.postMessage(made.answer, made.transfer); }); });
    pending.set(id, { settle: data => settle(data, resolve, reject), asked, onProgress, reject, cleanup: () => signal.removeEventListener('abort', abort) });
    signal.addEventListener('abort', abort, { once: true });
    const { request, transfer } = build(id, new URL('litert-wasm/', document.baseURI).toString());
    try { if (transfer?.length) target.postMessage(request, transfer); else target.postMessage(request); }
    catch { pending.delete(id); signal.removeEventListener('abort', abort); reject(new Error('subject-cutout-unavailable'));
      if (pending.size === 0) dropWorker(lane, target);
    }
  });
}

/** No pixels leave the page: the worker only loads bundled same-origin model assets. */
export function runSubjectCutoutWorker(
  source: SubjectCutoutSource | null,
  signal: AbortSignal,
  onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void,
  onRefusalReason?: (reason: SubjectCutoutRefusalReason | null) => void,
  onBusyScene?: (scene: BusySubjectSceneEvidence) => void,
  onPersonMatte?: (matte: Uint8Array | null) => void,
  litBackdrop?: boolean,
  onFaceUnchecked?: () => void,
): Promise<SubjectCutoutResult> {
  return post<SubjectCutoutResult>(cutoutLane, (id, wasmUrl) => ({
    request: source
      ? {
          id,
          wasmUrl,
          kind: 'cutout',
          ...(onBusyScene ? { reportBusyScene: true } : {}),
          ...(onPersonMatte ? { reportPersonMatte: true } : {}),
          ...(litBackdrop ? { litBackdrop: true } : {}),
          source: {
            width: source.width,
            height: source.height,
            rgba: source.rgba,
            documentId: source.documentId,
            ...(source.hint ? { hint: source.hint } : {}),
          },
        }
      : { id, wasmUrl, kind: 'warm' },
  }), signal, (data, resolve, reject) => {
    if (!data.ok) { reject(new Error(data.error)); return; }
    if ('kind' in data) { reject(new Error('subject-cutout-unavailable')); return; }
    const reported = data.result ? null : (data.refusalReason ?? null);
    onFaceGrid?.(data.faceGrid ?? data.result?.faceGrid ?? null);
    if (data.faceUnchecked) onFaceUnchecked?.();
    onRefusalReason?.(reported);
    if (data.busyScene) onBusyScene?.(data.busyScene);
    onPersonMatte?.(data.personMatte ?? null);
    resolve(data.result);
  });
}

/** True when the live worker already holds the pixels named by `sampleKey`, so a pick need not read or send them. */
export function pointObjectSampleResident(sampleKey: string): boolean {
  return pointLane.worker !== null && pointLane.residentSampleKey === sampleKey;
}

/** The photo's pixels as a pick reads them. */
type PointObjectPhoto = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

function transferableSample(sample: PointObjectPhoto): PointObjectSample {
  const { data } = sample;
  const whole = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer;
  // The readback is made for this pick, so its buffer moves to the worker; a view into a larger buffer is copied once.
  const bytes = whole ? new Uint8Array(data.buffer, 0, data.byteLength) : new Uint8Array(data);
  return { width: sample.width, height: sample.height, data: bytes };
}

/** Answers from the page: the photo as it lies there, or an outline fitted to it on the GPU. What it cannot give is null. */
function answerFrom({ full, part: readPart, refine }: SubjectFinishPorts) {
  return async ({ ask, height, part, seed, width }: SubjectFinishAsk): Promise<{ answer: SubjectFinishAnswer; transfer: Transferable[] }> => {
    const alpha = seed && await refine(seed, { width, height }).catch(() => null), read = seed ? null : await (part ? readPart?.(part) ?? Promise.resolve(null) : full()).catch(() => null), photo = read && transferableSample(read);
    return { answer: { kind: 'finish-answer', ask, photo, alpha }, transfer: photo ? [photo.data.buffer] : [] };
  };
}

/** `finishFoundSubject` in the worker, so that the page goes on moving; it only reads the photo and lends its GPU (`ports`). */
export async function runSubjectFinishWorker(found: FoundSubject | null, width: number, height: number, ports: SubjectFinishPorts, signal: AbortSignal): Promise<FoundSubject | null> {
  const small = await ports.preview();
  if (!small) return found;
  const preview = transferableSample(small);
  return post<FoundSubject | null>(cutoutLane, (id, wasmUrl) => ({ request: { id, wasmUrl, kind: 'finish', width, height, preview, found }, transfer: [preview.data.buffer] }), signal, (data, resolve, reject) => {
    if (data.ok && 'kind' in data && data.kind === 'finish') resolve(data.found);
    else reject(new Error(data.ok ? 'subject-cutout-unavailable' : data.error));
  }, answerFrom(ports));
}

/** The same for a finder that works out of sight, with the page taking the last look where no worker runs. */
export async function finishSubject(found: FoundSubject | null, width: number, height: number, ports: SubjectFinishPorts, signal: AbortSignal): Promise<FoundSubject | null> {
  if (typeof Worker !== 'undefined') {
    try { return await runSubjectFinishWorker(found, width, height, ports, signal); } catch { if (signal.aborted) return found; }
  }
  const { finishFoundSubject } = await import('@/lib/selection/subjectFinish');
  return finishFoundSubject(found, width, height, ports);
}

/**
 * What the finder found in the open photo by contrast alone, as the whole thing where the last look tells one by its edges.
 * Contrast lets go of a dog's face for the sand at its feet, and Ask would blur the face with the background.
 * A pale product on pale paper gets the outline Select Subject gives it, so that both cut out the same thing.
 */
export async function surelyWhole(found: SubjectCutoutResult, { height, width }: { readonly width: number; readonly height: number }, rgba: Uint8Array, signal: AbortSignal): Promise<SubjectBackgroundCutoutResult | null> {
  if (!found?.alpha || found.method === 'portrait' || found.faceGrid || found.guidedByRegion) return found;
  const photo = async () => ({ width, height, data: rgba.slice() });
  if (found.method !== 'contrast') {
    const onPaper = await finishSubject({ alpha: found.alpha, unsure: true, byContrast: false, onPaper: true }, width, height, { preview: photo, full: photo, refine: async () => null }, signal).catch(() => null);
    if (!onPaper?.onPaper) return found;
    // Ask shows no draft of an outline it cannot vouch for; the one it had is better than none.
    const { leastProduct } = await import('@/lib/automation/agent/creativePartner/regions/backdropReach');
    return leastProduct(width, height, rgba, onPaper.alpha) === 'unsure' ? found : { ...found, alpha: onPaper.alpha, seedAlpha: onPaper.alpha };
  }
  const whole = await finishSubject({ alpha: found.alpha, unsure: true, byContrast: true }, width, height, { preview: photo, full: photo, refine: async () => null }, signal).catch(() => null);
  // Told in a second way, it is no longer by contrast alone.
  return whole?.byEdges && !whole.unsure ? { ...found, alpha: whole.alpha, seedAlpha: whole.alpha, method: 'plain-background', byEdges: true } : found;
}

/**
 * Strips distant finder leftovers, chooses between quick and object-finder masks, and cleans trapped ring backdrops
 * off the page thread inside the already-warm subject-cutout worker. Falls back in-process when Worker is absent.
 */
export async function runResolveObjectCutoutWorker(
  payload: SubjectObjectCutoutResolveInput,
  signal: AbortSignal,
): Promise<SubjectObjectCutoutResolveResult | null> {
  signal.throwIfAborted();
  if (typeof Worker !== 'undefined') {
    const canTransfer = payload.finderAlpha.buffer instanceof ArrayBuffer
      && payload.finderAlpha.byteOffset === 0
      && payload.finderAlpha.byteLength === payload.finderAlpha.buffer.byteLength;
    return post<SubjectObjectCutoutResolveResult>(
      cutoutLane,
      (id, wasmUrl) => ({
        request: { id, wasmUrl, kind: 'resolve-object-cutout', payload },
        ...(canTransfer ? { transfer: [payload.finderAlpha.buffer] } : {}),
      }),
      signal,
      (data, resolve, reject) => {
        if (data.ok && 'kind' in data && data.kind === 'resolve-object-cutout') resolve(data.result);
        else reject(new Error(data.ok ? 'subject-cutout-unavailable' : data.error));
      },
    );
  }
  if (payload.finderAlpha.length === 0) return null;
  const { resolveSubjectObjectCutout } = await import('@/ui/canvas/cutout-finder/subjectObjectCutoutChoice');
  return signal.aborted ? null : resolveSubjectObjectCutout(payload);
}

/**
 * `cutoutEdge` in the worker. The job's pixels go there for good; its selection, which the document holds, is copied.
 * Nothing cancels it: ending the worker for a panel that was closed would cost the model it has loaded.
 */
export function runCutoutEdgeWorker({ kept, photo, ...rest }: CutoutEdgeJob): Promise<CutoutEdgeTile[]> {
  const pixels = transferableSample(photo), mask = 'mask' in kept ? transferableSample(kept.mask) : null;
  return post<CutoutEdgeTile[]>(cutoutLane, (id, wasmUrl) => ({
    request: { id, wasmUrl, kind: 'edge', job: { ...rest, photo: pixels, kept: mask ? { mask } : kept } },
    transfer: mask ? [pixels.data.buffer, mask.data.buffer] : [pixels.data.buffer],
  }), new AbortController().signal, (data, resolve, reject) => {
    if (data.ok && 'kind' in data && data.kind === 'edge') resolve(data.tiles);
    else reject(new Error(data.ok ? 'subject-cutout-unavailable' : data.error));
  });
}

/** `keepStrands` in the worker. The photo's pixels go there for good; the mask is copied, so that the caller has it still if this fails. */
export function runStrandsWorker(mask: Uint8Array, photo: PointObjectSample, hair: HairMap | null, signal: AbortSignal): Promise<Uint8Array> {
  const pixels = transferableSample(photo);
  return post<Uint8Array>(cutoutLane, (id, wasmUrl) => ({ request: { id, wasmUrl, kind: 'strands', mask, photo: pixels, hair }, transfer: [pixels.data.buffer] }), signal, (data, resolve, reject) => {
    if (data.ok && 'kind' in data && data.kind === 'strands') resolve(data.mask);
    else reject(new Error(data.ok ? 'subject-cutout-unavailable' : data.error));
  });
}

/** The thing under a click at `x`, `y` (0 to 1), and what it stands on (`cutThingUnderClick`), in the worker as well; with `told`, by what is known of it already (`cutThingInRing`, `draftOutlined`, `joinLooks`). */
export async function runThingUnderClickWorker(x: number, y: number, withLarger: boolean, width: number, height: number, ports: SubjectFinishPorts, signal: AbortSignal, told?: ToldThing): Promise<ThingCutOut | null> {
  const small = await ports.preview();
  if (!small) return null;
  const preview = transferableSample(small);
  return post<ThingCutOut | null>(pointLane, (id, wasmUrl) => ({ request: { id, wasmUrl, kind: 'thing', width, height, preview, x, y, withLarger, ...(told ? { told } : {}) }, transfer: [preview.data.buffer] }), signal, (data, resolve, reject) => {
    if (data.ok && 'kind' in data && data.kind === 'thing') resolve(data.thing);
    else reject(new Error(data.ok ? 'subject-cutout-unavailable' : data.error));
  }, answerFrom(ports));
}

/** Loads the subject model in the Point pick worker ahead of the first click. Never rejects. */
export async function warmPointObjectWorker(): Promise<void> {
  try {
    await post<void>(pointLane, (id, wasmUrl) => ({ request: { id, wasmUrl, kind: 'warm' } }), new AbortController().signal,
      (data, resolve, reject) => { if (data.ok) resolve(); else reject(new Error(data.error)); });
  } catch {
    // The first pick loads the model itself.
  }
}

/**
 * Sends the photo's pixels to the worker and starts their subject matte, so the first Point click (or Brush stroke)
 * on this revision skips it: the matte is about a second of a pick's time and does not depend on the click. Reads
 * and sends the pixels only when the worker does not hold `sampleKey` already; does nothing when it does (a prepare
 * or a pick on the same photo already started the matte). False when no pixels could be read. Never throws.
 */
export function preparePointObjectWorker(
  job: Readonly<{ sampleKey: string; documentId: string }>,
  readSample: () => Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }> | null,
): boolean {
  if (pointObjectSampleResident(job.sampleKey)) return true;
  try {
    const raw = readSample();
    if (!raw || raw.width <= 0 || raw.height <= 0) return false;
    const sample = transferableSample(raw);
    void post<boolean>(pointLane, (id, wasmUrl) => {
      pointLane.residentSampleKey = job.sampleKey;
      return {
        request: { id, wasmUrl, kind: 'point-object-prepare', job: { sampleKey: job.sampleKey, documentId: job.documentId, sample } },
        transfer: [sample.data.buffer],
      };
    }, new AbortController().signal, (data, resolve) => {
      resolve(data.ok && 'kind' in data && data.kind === 'point-object-prepare' && data.prepared);
    }).catch(() => false);
    return true;
  } catch {
    // A prepare is only a head start; the click reads and sends the pixels itself.
    return false;
  }
}

/**
 * Runs an Ask Point pick in the subject-cutout worker, next to its retained subject model. The photo's pixels are
 * read (`readSample`) and transferred only when the worker does not already hold `sampleKey`. Resolves null when no
 * pixels could be read; rejects with an AbortError when `signal` aborts, and with an Error when the worker fails.
 */
export async function runPointObjectWorker(
  job: Omit<PointObjectJobInput, 'sample'>,
  readSample: () => PointObjectPhoto | null | Promise<PointObjectPhoto | null>,
  signal: AbortSignal,
): Promise<PointObjectJobResult | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resident = attempt === 0 && pointObjectSampleResident(job.sampleKey);
    const reading = resident ? null : readSample();
    const raw = reading instanceof Promise ? await reading : reading;
    if (!resident && !raw) return null;
    signal.throwIfAborted();
    // A prepare may have sent the same pixels while these were read; its matte is already on the way.
    const sample = raw && !(attempt === 0 && pointObjectSampleResident(job.sampleKey)) ? transferableSample(raw) : null;
    const pick = await post<PointObjectJobResult | 'sample-missing'>(pointLane, (id, wasmUrl) => {
      if (sample) pointLane.residentSampleKey = job.sampleKey;
      return {
        request: { id, wasmUrl, kind: 'point-object', job: { ...job, sample } },
        ...(sample ? { transfer: [sample.data.buffer] } : {}),
      };
    }, signal, (data, resolve, reject) => {
      if (!data.ok) reject(new Error(data.error));
      else if (!('kind' in data) || data.kind !== 'point-object') reject(new Error('subject-cutout-unavailable'));
      else resolve(data.pick);
    });
    if (pick !== 'sample-missing') return pick;
    pointLane.residentSampleKey = null;
  }
  throw new Error('subject-cutout-unavailable');
}

/**
 * Runs the project run's people check (`detectProjectPhotoPeople`) inside the subject-cutout worker
 * so LiteRT selfie inference stays off the page main thread. Copies the bounded working frame before
 * transferring its buffer so caller-owned and memoized rasters are never detached.
 */
export function runPeopleCheckWorker(
  frame: Readonly<{ width: number; height: number; rgba: Uint8Array }>,
  signal: AbortSignal,
): Promise<'detected' | 'clear'> {
  const bytes = new Uint8Array(frame.rgba);
  return post<'detected' | 'clear'>(cutoutLane, (id, wasmUrl) => ({
    request: { id, wasmUrl, kind: 'people-check', frame: { width: frame.width, height: frame.height, rgba: bytes } },
    transfer: [bytes.buffer],
  }), signal, (data, resolve, reject) => {
    if (!data.ok) reject(new Error(data.error));
    else if (!('kind' in data) || data.kind !== 'people-check') reject(new Error('subject-cutout-unavailable'));
    else resolve(data.verdict);
  });
}

/**
 * Runs one 256×256 multiclass people inference pass in the point worker lane (so it never queues behind
 * a full-photo background cutout) and returns the raw 256×256×6 logits.
 */
export function runPeopleClassesWorker(
  rgba256: Uint8Array,
  signal: AbortSignal,
): Promise<Float32Array> {
  const bytes = new Uint8Array(rgba256);
  return post<Float32Array>(pointLane, (id, wasmUrl) => ({
    request: { id, wasmUrl, kind: 'people-classes', rgba256: bytes },
    transfer: [bytes.buffer],
  }), signal, (data, resolve, reject) => {
    if (!data.ok) reject(new Error(data.error));
    else if (!('kind' in data) || data.kind !== 'people-classes') reject(new Error('people-classes-unavailable'));
    else resolve(data.logits);
  });
}

/**
 * Runs overlapping-tile face detection for Edit ▸ Hide Private Details… inside the LiteRT subject-cutout worker,
 * keeping all inference off the main UI thread with immediate cancel and automatic idle worker retirement.
 */
export function runFindPrivateFacesWorker(
  frame: Readonly<{ width: number; height: number; rgba: Uint8Array }>,
  docWidth: number,
  docHeight: number,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<readonly DetectedFaceCandidate[]> {
  const bytes = new Uint8Array(frame.rgba);
  return post<readonly DetectedFaceCandidate[]>(cutoutLane, (id, wasmUrl) => ({
    request: {
      id,
      wasmUrl,
      kind: 'find-faces',
      frame: { width: frame.width, height: frame.height, rgba: bytes },
      docWidth,
      docHeight,
    },
    transfer: [bytes.buffer],
  }), signal, (data, resolve, reject) => {
    if (!data.ok) reject(new Error(data.error));
    else if (!('kind' in data) || data.kind !== 'find-faces') reject(new Error('face-finder-unavailable'));
    else resolve(data.faces);
  }, undefined, onProgress);
}

/** Runs Smooth Skin detection and refinement in the subject-cutout worker so LiteRT stays off the main thread. */
export function runSmoothSkinWorker(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>,
  document: Readonly<{ id: string; revision: number }>,
  signal: AbortSignal,
  areaSize?: Readonly<{ width: number; height: number }>,
): Promise<{ coverage: Float32Array; face: number; width?: number; height?: number; blotches?: readonly number[] } | null> {
  const bytes = new Uint8Array(photo.data);
  return post<{ coverage: Float32Array; face: number; width?: number; height?: number; blotches?: readonly number[] } | null>(cutoutLane, (id, wasmUrl) => ({
    request: { id, wasmUrl, kind: 'smooth-skin', photo: { width: photo.width, height: photo.height, data: bytes }, document, ...(areaSize ? { areaSize } : {}) },
    transfer: [bytes.buffer],
  }), signal, (data, resolve, reject) => {
    if (!data.ok) reject(new Error(data.error));
    else if (!('kind' in data) || data.kind !== 'smooth-skin') reject(new Error('subject-cutout-unavailable'));
    else resolve(data.skin);
  });
}
