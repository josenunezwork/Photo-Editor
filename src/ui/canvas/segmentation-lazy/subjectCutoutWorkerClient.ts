import workerUrl from './subjectCutout.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import {
  type SubjectCutoutRefusalReason,
  type SubjectCutoutSource,
  type computeSubjectCutout,
} from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
import type { PointObjectJobInput, PointObjectJobResult, PointObjectSample } from './pointObjectWorkerJob';
type SubjectCutoutResult = Awaited<ReturnType<typeof computeSubjectCutout>>;

export type SubjectCutoutWorkerRequest = { id: number; wasmUrl: string } & (
  | { kind: 'warm' }
  | { kind: 'cutout'; source: SubjectCutoutSource; reportBusyScene?: true }
  | { kind: 'point-object'; job: PointObjectJobInput }
);
export type SubjectCutoutWorkerResponse = { id: number } & (
  | { ok: true; result: SubjectCutoutResult; faceGrid?: FaceConfidenceGridV1 | null; refusalReason?: SubjectCutoutRefusalReason | null; busyScene?: BusySubjectSceneEvidence }
  | { ok: true; kind: 'point-object'; pick: PointObjectJobResult | 'sample-missing' }
  | { ok: false; error: string }
);

/**
 * A fresh instance of the subject-cutout worker. Project photo measurements post their own
 * `photo-measurement` messages to one, so they ship no second copy of the segmentation code.
 */
export function createSubjectCutoutWorker(): Worker {
  return createLiteRtWorker(workerUrl);
}

let worker: Worker | null = null;
/** The `sampleKey` of the pixels the live worker holds for Point picks; cleared whenever that worker goes. */
let residentSampleKey: string | null = null;
let serial = 0;
const pending = new Map<number, {
  settle: (data: SubjectCutoutWorkerResponse) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}>();

function dropWorker(target: Worker): void {
  target.terminate();
  if (worker === target) { worker = null; residentSampleKey = null; }
}

function stop(error: Error): void {
  worker?.terminate(); worker = null; residentSampleKey = null;
  for (const request of pending.values()) { request.cleanup(); request.reject(error); }
  pending.clear();
}

function liveWorker(): Worker {
  if (worker) return worker;
  const created = createSubjectCutoutWorker();
  worker = created;
  residentSampleKey = null;
  created.onmessage = ({ data }: MessageEvent<SubjectCutoutWorkerResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id); request.cleanup();
    request.settle(data);
  };
  created.onerror = () => { if (worker === created) stop(new Error('subject-cutout-unavailable')); };
  return created;
}

/**
 * Posts one request and settles it from the worker's reply. Cancelling the only request in flight terminates the
 * worker, which also stops WASM or JS work that cannot poll an AbortSignal; otherwise the worker is told to cancel.
 */
function post<T>(
  build: (id: number, wasmUrl: string) => { request: SubjectCutoutWorkerRequest; transfer?: Transferable[] },
  signal: AbortSignal,
  settle: (data: SubjectCutoutWorkerResponse, resolve: (value: T) => void, reject: (error: Error) => void) => void,
): Promise<T> {
  signal.throwIfAborted();
  const target = liveWorker(), id = ++serial;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id); request.cleanup(); reject(new DOMException('Cancelled', 'AbortError'));
      if (pending.size === 0) dropWorker(target);
      else target.postMessage({ kind: 'cancel', id });
    };
    pending.set(id, { settle: data => settle(data, resolve, reject), reject, cleanup: () => signal.removeEventListener('abort', abort) });
    signal.addEventListener('abort', abort, { once: true });
    const { request, transfer } = build(id, new URL('litert-wasm/', document.baseURI).toString());
    try { if (transfer?.length) target.postMessage(request, transfer); else target.postMessage(request); }
    catch { pending.delete(id); signal.removeEventListener('abort', abort); reject(new Error('subject-cutout-unavailable'));
      if (pending.size === 0) dropWorker(target);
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
): Promise<SubjectCutoutResult> {
  return post<SubjectCutoutResult>((id, wasmUrl) => ({
    request: source
      ? {
          id,
          wasmUrl,
          kind: 'cutout',
          ...(onBusyScene ? { reportBusyScene: true } : {}),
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
    onRefusalReason?.(reported);
    if (data.busyScene) onBusyScene?.(data.busyScene);
    resolve(data.result);
  });
}

/** True when the live worker already holds the pixels named by `sampleKey`, so a pick need not read or send them. */
export function pointObjectSampleResident(sampleKey: string): boolean {
  return worker !== null && residentSampleKey === sampleKey;
}

function transferableSample(sample: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>): PointObjectSample {
  const { data } = sample;
  const whole = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer;
  // The readback is made for this pick, so its buffer moves to the worker; a view into a larger buffer is copied once.
  const bytes = whole ? new Uint8Array(data.buffer, 0, data.byteLength) : new Uint8Array(data);
  return { width: sample.width, height: sample.height, data: bytes };
}

/**
 * Runs an Ask Point pick in the subject-cutout worker, next to its retained subject model. The photo's pixels are
 * read (`readSample`) and transferred only when the worker does not already hold `sampleKey`. Resolves null when no
 * pixels could be read; rejects with an AbortError when `signal` aborts, and with an Error when the worker fails.
 */
export async function runPointObjectWorker(
  job: Omit<PointObjectJobInput, 'sample'>,
  readSample: () => Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }> | null,
  signal: AbortSignal,
): Promise<PointObjectJobResult | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resident = attempt === 0 && pointObjectSampleResident(job.sampleKey);
    const raw = resident ? null : readSample();
    if (!resident && !raw) return null;
    signal.throwIfAborted();
    const sample = raw ? transferableSample(raw) : null;
    const pick = await post<PointObjectJobResult | 'sample-missing'>((id, wasmUrl) => {
      if (sample) residentSampleKey = job.sampleKey;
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
    residentSampleKey = null;
  }
  throw new Error('subject-cutout-unavailable');
}
