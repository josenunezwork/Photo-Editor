import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionManifest } from './collectionTypes';
import { parseGeneralImageCollectionRepairPolicy } from './collectionRepairProtocol';

export const GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING = 100_000_000;

/** The original admission holds both bounded reviews and the one proposal before any original work. */
export function collectionAttemptBudget(manifest: GeneralImageCollectionManifest, isCanary: boolean): GeneralImageCollectionBudgets {
  const c = manifest.routingPolicy.critic.maxCostMicrosPerCall;
  const e = manifest.routingPolicy['expert-critic'].maxCostMicrosPerCall;
  const p = manifest.routingPolicy.routine.maxCostMicrosPerCall;
  if (![c, e, p].every(value => Number.isSafeInteger(value) && value > 0 && value <= GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING)) throw new Error('Invalid collection review ceiling.');
  if (manifest.numericRepair !== undefined && !parseGeneralImageCollectionRepairPolicy(manifest.numericRepair, manifest.method.definition)) throw new Error('Invalid collection repair policy.');
  const inspections = GENERAL_IMAGE_LIMITS.maxInspections;
  const r = Math.max((inspections + 1) * c + e, inspections * c + 2 * e);
  const modelMicros = isCanary ? 2 * e : manifest.numericRepair ? 2 * r + p : r;
  if (modelMicros > GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING) throw new Error('Collection attempt hold exceeds the model request limit.');
  const imageMicros = manifest.method.definition.artifact.kind === 'image-service' ? manifest.imageService?.maxCostMicrosPerCall ?? 0 : 0;
  if (manifest.method.definition.artifact.kind === 'image-service' && (!manifest.imageService || imageMicros <= 0)) throw new Error('Missing collection image ceiling.');
  if (!Number.isSafeInteger(imageMicros) || imageMicros < 0 || !Number.isSafeInteger(modelMicros + imageMicros)) throw new Error('Invalid collection attempt hold.');
  return { modelMicros, imageMicros, totalMicros: modelMicros + imageMicros };
}

/** History parsing remains independent; only live admission requires every potential item hold to fit. */
export function supportsGeneralImageCollectionModelHolds(manifest: GeneralImageCollectionManifest): boolean {
  const eligible = manifest.members.filter(member => member.kind === 'image').length;
  if (eligible === 0) return false;
  try { collectionAttemptBudget(manifest, true); if (eligible > 1) collectionAttemptBudget(manifest, false); return true; } catch { return false; }
}
