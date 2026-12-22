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
    options?.litBackdrop);
}
