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

const adaptationByDocument = new WeakMap<
  object,
  { readonly scope: object | null; readonly sourceKey: string; readonly value: LookPhotoAdaptation | null }
>();

export interface LookPhotoCacheKey {
  readonly document: { readonly layers: readonly { readonly id: string }[] };
  readonly scope?: { readonly getLayerSourceRevision?: (layerId: string) => number } | null;
}

function lookPhotoSourceKey(cacheKey: LookPhotoCacheKey): string {
  const getRev = cacheKey.scope?.getLayerSourceRevision;
  if (!getRev) return '';
  let key = '';
  for (const layer of cacheKey.document.layers) {
    key += `${layer.id}:${getRev(layer.id)};`;
  }
  return key;
}

/**
 * Applying and previewing a look are synchronous publications, so they measure
 * with the already loaded analysis and never wait. Until it has loaded (or when
 * its fetch failed) the look applies as authored, and another load is started.
 */
export function measureLookPhoto(
  capture: () => Sample | null | undefined,
  cacheKey?: LookPhotoCacheKey,
): LookPhotoAdaptation | null {
  if (!loaded) {
    void loadLookPhotoAdaptation().catch(() => undefined);
    return null;
  }
  if (cacheKey) {
    const scope = cacheKey.scope ?? null;
    const sourceKey = lookPhotoSourceKey(cacheKey);
    const hit = adaptationByDocument.get(cacheKey.document);
    if (hit && hit.scope === scope && hit.sourceKey === sourceKey) return hit.value;
    const sample = capture();
    const value = sample ? loaded.lookPhotoAdaptation(sample) : null;
    if (sample) adaptationByDocument.set(cacheKey.document, { scope, sourceKey, value });
    return value;
  }
  const sample = capture();
  return sample ? loaded.lookPhotoAdaptation(sample) : null;
}
