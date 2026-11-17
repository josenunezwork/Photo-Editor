import workerUrl from './subjectCutout.worker?worker&url';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import {
  recordSubjectCutoutRefusalReason,
  type SubjectCutoutRefusalReason,
  type SubjectCutoutSource,
  type computeSubjectCutout,
} from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
type SubjectCutoutResult = Awaited<ReturnType<typeof computeSubjectCutout>>;

export type SubjectCutoutWorkerRequest = { id: number; wasmUrl: string } & ({ kind: 'warm' } | { kind: 'cutout'; source: SubjectCutoutSource });
export type SubjectCutoutWorkerResponse = { id: number } & (
  | { ok: true; result: SubjectCutoutResult; faceGrid?: FaceConfidenceGridV1 | null; refusalReason?: SubjectCutoutRefusalReason | null }
  | { ok: false; error: string }
);

/**
 * A fresh instance of the subject-cutout worker. Project photo measurements post their own
 * `photo-measurement` messages to one, so they ship no second copy of the segmentation code.
 */
export function createSubjectCutoutWorker(): Worker {
  // LiteRT uses importScripts; import the shared ESM graph inside a classic worker in both build modes.
  if (typeof URL.createObjectURL !== 'function') return new Worker(workerUrl, { type: 'module' });
  const url = new URL(workerUrl, globalThis.location.href).toString();
  const bootstrap = URL.createObjectURL(new Blob([
    `const queued = []; self.onmessage = event => queued.push(event); import(${JSON.stringify(url)}).then(() => { const handle = self.onmessage; for (const event of queued) handle(event); }).catch(error => { throw error; });`,
  ], { type: 'text/javascript' }));
  try { return new Worker(bootstrap); }
  finally { URL.revokeObjectURL(bootstrap); }
}

let worker: Worker | null = null;
let serial = 0;
const pending = new Map<number, {
  documentId: string | null;
  resolve: (result: SubjectCutoutResult) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
  onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void;
  onRefusalReason?: (reason: SubjectCutoutRefusalReason | null) => void;
}>();

function stop(error: Error): void {
  worker?.terminate(); worker = null;
  for (const request of pending.values()) { request.cleanup(); request.reject(error); }
  pending.clear();
}

/** No pixels leave the page: the worker only loads bundled same-origin model assets. */
export function runSubjectCutoutWorker(
  source: SubjectCutoutSource | null,
  signal: AbortSignal,
  onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void,
  onRefusalReason?: (reason: SubjectCutoutRefusalReason | null) => void,
): Promise<SubjectCutoutResult> {
  signal.throwIfAborted();
  if (!worker) {
    worker = createSubjectCutoutWorker();
    worker.onmessage = ({ data }: MessageEvent<SubjectCutoutWorkerResponse>) => {
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id); request.cleanup();
      if (data.ok) {
        const reported = data.result ? null : (data.refusalReason ?? null);
        if (request.documentId) recordSubjectCutoutRefusalReason(request.documentId, reported);
        request.onFaceGrid?.(data.faceGrid ?? data.result?.faceGrid ?? null);
        request.onRefusalReason?.(reported);
        request.resolve(data.result);
      }
      else request.reject(new Error(data.error));
    };
    const created = worker;
    worker.onerror = () => { if (worker === created) stop(new Error('subject-cutout-unavailable')); };
  }
  const target = worker, id = ++serial;
  return new Promise((resolve, reject) => {
    const abort = () => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id); request.cleanup(); reject(new DOMException('Cancelled', 'AbortError'));
      // Terminating an unobserved compile also stops WASM work that cannot poll an AbortSignal.
      if (pending.size === 0) { target.terminate(); if (worker === target) worker = null; }
      else target.postMessage({ kind: 'cancel', id });
    };
    pending.set(id, { documentId: source?.documentId ?? null, resolve, reject, cleanup: () => signal.removeEventListener('abort', abort), onFaceGrid, onRefusalReason });
    signal.addEventListener('abort', abort, { once: true });
    const wasmUrl = new URL('litert-wasm/', document.baseURI).toString();
    const request: SubjectCutoutWorkerRequest = source
      ? {
          id,
          wasmUrl,
          kind: 'cutout',
          source: {
            width: source.width,
            height: source.height,
            rgba: source.rgba,
            documentId: source.documentId,
            ...(source.hint ? { hint: source.hint } : {}),
          },
        }
      : { id, wasmUrl, kind: 'warm' };
    try { target.postMessage(request); }
    catch { pending.delete(id); signal.removeEventListener('abort', abort); reject(new Error('subject-cutout-unavailable'));
      if (pending.size === 0) { target.terminate(); if (worker === target) worker = null; }
    }
  });
}
