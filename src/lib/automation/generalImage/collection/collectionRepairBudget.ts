import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionManifest } from './collectionTypes';
import { parseGeneralImageCollectionRepairPolicy } from './collectionRepairProtocol';

export const GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING = 100_000_000;

/** The original admission holds both bounded reviews and the one proposal before any original work. */
export type GeneralImageCollectionBudgetDraft = Pick<GeneralImageCollectionManifest, 'routingPolicy' | 'method' | 'imageService' | 'numericRepair'>;
export function collectionAttemptBudget(manifest: GeneralImageCollectionBudgetDraft, isCanary: boolean): GeneralImageCollectionBudgets {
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
export function supportsGeneralImageCollectionDraftModelHolds(context: GeneralImageCollectionBudgetDraft, options: Readonly<{ eligibleImageCount: number; sampleModelCeilingMicros?: number; budgets?: GeneralImageCollectionBudgets }>): boolean {
  const eligible = options.eligibleImageCount;
  if (!Number.isSafeInteger(eligible) || eligible < 1 || eligible > 500) return false;
  if (options.sampleModelCeilingMicros !== undefined && (eligible < 2 || !Number.isSafeInteger(options.sampleModelCeilingMicros) || options.sampleModelCeilingMicros < 1 || options.sampleModelCeilingMicros > GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING)) return false;
  try {
    const canary = collectionAttemptBudget(context, true);
    if (eligible > 1) collectionAttemptBudget(context, false);
    if (options.sampleModelCeilingMicros !== undefined) {
      const budgets = options.budgets;
      if (!budgets || ![budgets.modelMicros, budgets.imageMicros, budgets.totalMicros].every(value => Number.isSafeInteger(value) && value >= 0)
        || budgets.modelMicros < options.sampleModelCeilingMicros + canary.modelMicros || budgets.imageMicros < canary.imageMicros || budgets.totalMicros < options.sampleModelCeilingMicros + canary.totalMicros) return false;
    }
    return true;
  } catch { return false; }
}
export function collectionSelectionBudget(manifest: GeneralImageCollectionManifest): GeneralImageCollectionBudgets {
  const cost = manifest.canaryPolicy.kind === 'sample-trial' ? manifest.canaryPolicy.modelCeilingMicros : 0;
  if (!Number.isSafeInteger(cost) || cost < 0 || cost > GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING) throw new Error('Invalid collection sample ceiling.');
  return { modelMicros: cost, imageMicros: 0, totalMicros: cost };
}
export function supportsGeneralImageCollectionModelHolds(manifest: GeneralImageCollectionManifest): boolean {
  return supportsGeneralImageCollectionDraftModelHolds(manifest, { eligibleImageCount: manifest.members.filter(member => member.kind === 'image').length,
    ...(manifest.canaryPolicy.kind === 'sample-trial' ? { sampleModelCeilingMicros: manifest.canaryPolicy.modelCeilingMicros, budgets: manifest.budgets } : {}) });
}

/** Retained charges exclude this selection's own hold when the caller has already reserved it. */
export function supportsGeneralImageCollectionSampleTrialBudget(manifest: GeneralImageCollectionManifest, retainedBeforeSelection: GeneralImageCollectionBudgets = { modelMicros: 0, imageMicros: 0, totalMicros: 0 }): boolean {
  if (manifest.canaryPolicy.kind !== 'sample-trial' || ![retainedBeforeSelection.modelMicros, retainedBeforeSelection.imageMicros, retainedBeforeSelection.totalMicros].every(value => Number.isSafeInteger(value) && value >= 0)) return false;
  return supportsGeneralImageCollectionDraftModelHolds(manifest, { eligibleImageCount: manifest.members.filter(member => member.kind === 'image').length,
    sampleModelCeilingMicros: manifest.canaryPolicy.modelCeilingMicros, budgets: { modelMicros: manifest.budgets.modelMicros - retainedBeforeSelection.modelMicros, imageMicros: manifest.budgets.imageMicros - retainedBeforeSelection.imageMicros, totalMicros: manifest.budgets.totalMicros - retainedBeforeSelection.totalMicros } });
}
