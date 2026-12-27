import type { LookPhotoAdaptation, OpPreset } from '@/engine/ops/presets';

type AdaptationModule = typeof import('./lookPhotoAdaptation');
type Sample = Parameters<AdaptationModule['lookPhotoAdaptation']>[0];

let loaded: AdaptationModule | null = null;
let pending: Promise<AdaptationModule> | null = null;
const cachedByDocument = new WeakMap<object, Map<string, LookPhotoAdaptation>>();

export type LookPhotoCacheOwner = Readonly<{ document: object; layerId: string }>;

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

/** The app's Looks as they were set before; none until the analysis has loaded, which starts when a photo opens. */
export function loadedFormerLooks(): readonly OpPreset[] {
  if (!loaded) void loadLookPhotoAdaptation().catch(() => undefined);
  return loaded?.FORMER_LOOKS ?? [];
}

/**
 * Applying and previewing a look are synchronous publications, so they measure
 * with the already loaded analysis and never wait. Until it has loaded (or when
 * its fetch failed) the look applies as authored, and another load is started.
 * When `cacheOwner` is given, an earlier measurement for the same immutable
 * document and layer is reused without another synchronous GPU readback.
 */
export function measureLookPhoto(
  capture: () => Sample | null | undefined,
  cacheOwner?: LookPhotoCacheOwner,
): LookPhotoAdaptation | null {
  if (cacheOwner) {
    const cached = cachedByDocument.get(cacheOwner.document)?.get(cacheOwner.layerId);
    if (cached) return cached;
  }
  if (!loaded) {
    void loadLookPhotoAdaptation().catch(() => undefined);
    return null;
  }
  const sample = capture();
  const adaptation = sample ? loaded.lookPhotoAdaptation(sample) : null;
  if (cacheOwner && adaptation) {
    let byLayer = cachedByDocument.get(cacheOwner.document);
    if (!byLayer) cachedByDocument.set(cacheOwner.document, byLayer = new Map());
    byLayer.set(cacheOwner.layerId, adaptation);
  }
  return adaptation;
}
