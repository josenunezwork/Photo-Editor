import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import {
  computeSubjectCutout,
  warmSubjectCutoutRuntime,
  configureSubjectCutoutRuntime,
  type SubjectCutoutRefusalReason,
} from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
import type { SubjectCutoutWorkerRequest, SubjectCutoutWorkerResponse } from './subjectCutoutWorkerClient';
import { measurePhotoMessage, type PhotoMeasurementWorkerRequest } from '@/lib/library/photoMeasurementWorker';
import { analyzeProjectPhotoSubject } from './projectPhotoSubjectAnalyzer';

let configured = false;
const environment = self as typeof self & { Module?: { locateFile(path: string): string } };
const jobs = new Map<number, AbortController>();

function configure(wasmUrl: string): void {
  if (configured) return;
  environment.Module = { locateFile: path => new URL(path, wasmUrl).toString() };
  configured = true;
}

/** One Ask Point pick, next to the retained subject model. The resulting mask is transferred, not copied. */
async function runPointObject(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'point-object' }>,
  signal: AbortSignal,
): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    // Loaded on the first pick. The pixels are taken before any other await, so picks posted back to back find each
    // other's pixels in order.
    const job = await import('./pointObjectWorkerJob');
    const sample = job.admitPointObjectSample(data.job);
    if (!sample) return { response: { id: data.id, ok: true, kind: 'point-object', pick: 'sample-missing' }, transfer: [] };
    configure(data.wasmUrl);
    await configureSubjectCutoutRuntime(data.wasmUrl);
    // The same subject model a page-side pick loads, kept warm here between clicks.
    const pick = await job.isolatePointForAsk({ ...data.job, sample }, signal,
      (source, cutoutSignal) => computeSubjectCutout(source, cutoutSignal, undefined, { retainRuntime: true }));
    const buffer = pick.mask?.buffer;
    return { response: { id: data.id, ok: true, kind: 'point-object', pick }, transfer: buffer instanceof ArrayBuffer ? [buffer] : [] };
  } catch (error) {
    return { response: { id: data.id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' }, transfer: [] };
  }
}
self.onmessage = async ({ data }: MessageEvent<SubjectCutoutWorkerRequest | PhotoMeasurementWorkerRequest | { kind: 'cancel'; id: number }>) => {
  if (data.kind === 'cancel') {
    jobs.get(data.id)?.abort();
    return;
  }
  // Project photo measurements share this worker's segmentation code instead of shipping a second copy.
  if (data.kind === 'photo-measurement') {
    self.postMessage(await measurePhotoMessage(data, data.subject ? analyzeProjectPhotoSubject : undefined));
    return;
  }
  const controller = new AbortController();
  jobs.set(data.id, controller);
  if (data.kind === 'point-object') {
    const { response, transfer } = await runPointObject(data, controller.signal);
    jobs.delete(data.id);
    self.postMessage(response, { transfer });
    return;
  }
  let response: SubjectCutoutWorkerResponse;
  try {
    configure(data.wasmUrl);
    await configureSubjectCutoutRuntime(data.wasmUrl);
    let faceGrid: FaceConfidenceGridV1 | null = null;
    let refusalReason: SubjectCutoutRefusalReason | null = null;
    let busyScene = null as BusySubjectSceneEvidence | null;
    const result = data.kind === 'warm'
      ? (await warmSubjectCutoutRuntime(controller.signal), null)
      : await computeSubjectCutout(data.source, controller.signal, undefined, {
          retainRuntime: true,
          onFaceGrid: face => { faceGrid = face; },
          onRefusalReason: reason => { refusalReason = reason; },
          ...(data.reportBusyScene ? { onBusyScene: scene => { busyScene = scene; } } : {}),
        });
    response = {
      id: data.id,
      ok: true,
      result,
      ...(faceGrid ? { faceGrid } : {}),
      ...(refusalReason ? { refusalReason } : {}),
      ...(busyScene ? { busyScene } : {}),
    };
  } catch (error) {
    response = { id: data.id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' };
  } finally {
    jobs.delete(data.id);
  }
  self.postMessage(response);
};
