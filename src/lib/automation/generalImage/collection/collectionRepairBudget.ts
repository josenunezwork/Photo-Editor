import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionManifest } from './collectionTypes';
import { parseGeneralImageCollectionRepairPolicy } from './collectionRepairProtocol';

/** The original admission holds both bounded reviews and the one proposal before any original work. */
export function collectionAttemptBudget(manifest: GeneralImageCollectionManifest, isCanary: boolean): GeneralImageCollectionBudgets {
  const c = manifest.routingPolicy.critic.maxCostMicrosPerCall;
  const e = manifest.routingPolicy['expert-critic'].maxCostMicrosPerCall;
  const p = manifest.routingPolicy.routine.maxCostMicrosPerCall;
  if (![c, e, p].every(value => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000)) throw new Error('Invalid collection review ceiling.');
  if (manifest.numericRepair !== undefined && !parseGeneralImageCollectionRepairPolicy(manifest.numericRepair, manifest.method.definition)) throw new Error('Invalid collection repair policy.');
  const inspections = GENERAL_IMAGE_LIMITS.maxInspections;
  const r = Math.max((inspections + 1) * c + e, inspections * c + 2 * e);
  const modelMicros = isCanary ? 2 * e : manifest.numericRepair ? 2 * r + p : r;
  const imageMicros = manifest.method.definition.artifact.kind === 'image-service' ? manifest.imageService?.maxCostMicrosPerCall ?? 0 : 0;
  if (manifest.method.definition.artifact.kind === 'image-service' && (!manifest.imageService || imageMicros <= 0)) throw new Error('Missing collection image ceiling.');
  if (!Number.isSafeInteger(imageMicros) || imageMicros < 0 || !Number.isSafeInteger(modelMicros + imageMicros)) throw new Error('Invalid collection attempt hold.');
  return { modelMicros, imageMicros, totalMicros: modelMicros + imageMicros };
}
