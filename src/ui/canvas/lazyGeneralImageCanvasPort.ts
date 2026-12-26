import type { GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';

/** The lazy facade forwards the same task grant and refuses captures superseded during import. */
export function createLazyGeneralImageCanvasPort(
  load: () => Promise<GeneralImageCanvasPort>,
  captureWitness: () => () => boolean,
): Required<GeneralImageCanvasPort> {
  let port: Promise<GeneralImageCanvasPort> | null = null;
  const resolvePort = () => port ??= load();
  return Object.freeze({
    capture: async (signal, options) => {
      if (signal.aborted) return null;
      const isCurrent = captureWitness();
      const resolved = await resolvePort();
      if (signal.aborted || !isCurrent()) return null;
      return resolved.capture(signal, options);
    },
    publish: async (input, mutation) => (await resolvePort()).publish(input, mutation),
    readOperationCrop: async (binding, crop, signal) => signal.aborted ? null : (await resolvePort()).readOperationCrop?.(binding, crop, signal) ?? null,
    readAreaWriteScope: async (binding, signal) => signal.aborted ? null : (await resolvePort()).readAreaWriteScope?.(binding, signal) ?? null,
    isMarkedNow: async (region) => await (await resolvePort()).isMarkedNow?.(region) ?? false,
    registerCanonicalRegion: async (input) => (await resolvePort()).registerCanonicalRegion?.(input) ?? null,
    deferCanonicalRegion: async (binding, key) => (await resolvePort()).deferCanonicalRegion?.(binding, key) ?? null,
    stageNativeAdjustmentStep: async (input) => input.signal.aborted ? null : (await resolvePort()).stageNativeAdjustmentStep?.(input) ?? null,
    stageComposition: async (input) => (await resolvePort()).stageComposition?.(input) ?? null,
    deferComposition: async (stagedId, signal) => signal.aborted ? null : (await resolvePort()).deferComposition?.(stagedId, signal) ?? null,
    publishComposition: async (input, mutation) => (await resolvePort()).publishComposition?.(input, mutation) ?? { status: 'unavailable' as const },
    releaseComposition: async (stagedId) => { if (port) await (await port).releaseComposition?.(stagedId); },
  });
}
