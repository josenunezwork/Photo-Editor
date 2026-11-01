import { decodePngPixels } from '@/lib/image/pngDecoder';
import { buildGeneralImageCohortContactSheet } from '@/lib/automation/generalImage/cohortContactSheet';
import type { GeneralImageCohortBudgets } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { CohortPreparedSource } from './cohortAssetIntake';

export function canChooseCohortRepresentative(status: GeneralImageWorkerStatus | null, method: GeneralImageMethodVersion | null, visualSharing: boolean, budgets: GeneralImageCohortBudgets): boolean {
  if (!visualSharing || !method || status?.runtime !== 'ready' || !status.providerReady
    || status.cohortSelection?.version !== 'general-image-cohort-selection-v1' || !status.cohortSelection.ready) return false;
  const selection = status.modelRouting.routine.maxCostMicrosPerCall;
  const canary = 2 * status.modelRouting['expert-critic'].maxCostMicrosPerCall;
  const image = method.definition.artifact.kind === 'image-service' ? status.imageService?.maxCostMicrosPerCall : 0;
  return Number.isSafeInteger(selection) && selection > 0 && Number.isSafeInteger(canary) && canary > 0
    && image !== undefined && Number.isSafeInteger(image) && image >= 0
    && budgets.modelMicros >= selection + canary && budgets.totalMicros >= selection + canary + image
    && budgets.imageMicros >= image;
}

/** Reads only the canonical source PNGs frozen by intake, then transfers one fresh pixel buffer per cell. */
export async function prepareCohortRepresentativeSheet(sources: readonly CohortPreparedSource[], signal: AbortSignal | undefined, isCurrent: () => boolean) {
  return buildGeneralImageCohortContactSheet(sources.map(source => ({ width: source.width, height: source.height, sourcePixelDigest: source.sourcePixelDigest,
    readPixels: async () => {
      const encoded = new Uint8Array(await source.sourcePng.arrayBuffer());
      try {
        const pixels = await decodePngPixels(encoded);
        if (signal?.aborted || !isCurrent() || pixels.width !== source.width || pixels.height !== source.height) { pixels.data.fill(0); throw new Error('Frozen source is no longer current.'); }
        return pixels.data;
      } finally { encoded.fill(0); }
    },
  })), { signal, isCurrent });
}
