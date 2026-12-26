import type { LookPhotoAdaptation } from '@/engine/ops/presets';

type AdaptationModule = typeof import('./lookPhotoAdaptation');
type Sample = Parameters<AdaptationModule['lookPhotoAdaptation']>[0];

let loaded: AdaptationModule | null = null;
let pending: Promise<AdaptationModule> | null = null;

/**
 * Loads the photo analysis that fits built-in looks to a photograph. The canvas
 * calls this when a document opens, so the analysis is ready before a look can
 * be chosen; a failed fetch is forgotten so the next call retries.
 */
export function loadLookPhotoAdaptation(): Promise<AdaptationModule> {
  return pending ??= import('./lookPhotoAdaptation').then(
    (module) => { loaded = module; return module; },
    (error: unknown) => { pending = null; throw error; },
  );
}

/**
 * Applying and previewing a look are synchronous publications, so they measure
 * with the already loaded analysis and never wait. Until it has loaded (or when
 * its fetch failed) the look applies as authored, and another load is started.
 */
export function measureLookPhoto(capture: () => Sample | null | undefined): LookPhotoAdaptation | null {
  if (!loaded) {
    void loadLookPhotoAdaptation().catch(() => undefined);
    return null;
  }
  const sample = capture();
  return sample ? loaded.lookPhotoAdaptation(sample) : null;
}
