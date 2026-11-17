import { getProjectPhotoMeasurements } from '@/lib/library/projectPhotoMeasurements';

/** Ask and automation use the same worker, including the bundled face-presence signal. */
export async function readProjectPhotoEvidence(projectId: string, options: Omit<Parameters<typeof getProjectPhotoMeasurements>[1], 'workerFactory' | 'subject'> = {}) {
  // The subject-cutout worker hosts the measurements, so its client owns the one worker URL.
  const { createSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  return getProjectPhotoMeasurements(projectId, { ...options, workerFactory: createSubjectCutoutWorker, subject: true, wasmUrl: new URL('litert-wasm/', document.baseURI).href });
}
