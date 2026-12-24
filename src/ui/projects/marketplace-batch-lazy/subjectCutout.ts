import { computeSubjectCutout as computeLocal, warmSubjectCutoutRuntime as warmLocal } from './subjectCutoutLocal';
import type { SubjectCutoutSource, ComputeSubjectCutoutOptions } from './subjectCutoutLocal';
export { resetRetainedSubjectCutoutRuntime } from './subjectCutoutLocal';
export type { SubjectCutoutSource, ComputeSubjectCutoutOptions, SubjectCutoutHint, SubjectCutoutRefusalReason } from './subjectCutoutLocal';

export async function warmSubjectCutoutRuntime(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return warmLocal(signal);
  const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  await runSubjectCutoutWorker(null, signal);
}

/** Retained on-device inference runs off the UI thread; batch callers keep their existing lifecycle. */
export async function computeSubjectCutout(
  pixels: SubjectCutoutSource,
  signal: AbortSignal,
  onInference: () => void = () => undefined,
  options?: ComputeSubjectCutoutOptions,
): ReturnType<typeof computeLocal> {
  signal.throwIfAborted();
  if (!options?.retainRuntime || typeof window === 'undefined' || typeof Worker === 'undefined') {
    return computeLocal(pixels, signal, onInference, options);
  }
  const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  onInference();
  return runSubjectCutoutWorker(pixels, signal, options?.onFaceGrid, options?.onRefusalReason, options?.onBusyScene, options?.onPersonMatte,
    options?.litBackdrop, options?.onFaceUnchecked);
}

/**
 * Whether the photo shows people, by the project run's people check on this device; null when it could not run. Null is
 * not "nobody": a caller that must leave people alone treats it as a yes.
 */
export async function photoShowsPeople(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>, signal: AbortSignal,
): Promise<boolean | null> {
  signal.throwIfAborted();
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  try {
    const [{ runPeopleCheckWorker }, { localMethodWorkingSource }] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient'),
      import('@/lib/automation/generalImage/methodLocalSubject'),
    ]);
    const { width, height, data } = localMethodWorkingSource({ width: photo.width, height: photo.height, rgba: photo.data });
    return await runPeopleCheckWorker({ width, height, rgba: new Uint8Array(data) }, signal) === 'detected';
  } catch {
    signal.throwIfAborted();
    return null;
  }
}
