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
  let response: SubjectCutoutWorkerResponse;
  try {
    if (!configured) {
      environment.Module = { locateFile: path => new URL(path, data.wasmUrl).toString() };
      configured = true;
    }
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
