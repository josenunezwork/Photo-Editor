import type { Document } from '@/model/Document';

import { bindHistoryRecipeMintWitnessPlanV1, createExactHistoryRecipeMintWitnessV1 } from './historyRecipeMintWitness';

/** Lets saved steps repeat a Look a person put on. A second Look on the same layer takes the place of the first. */
export function lookStepWitness(presetId: string, layerId: string, before: Document, after: Document) {
  return bindHistoryRecipeMintWitnessPlanV1(createExactHistoryRecipeMintWitnessV1(
    { type: 'apply-look-preset', presetId },
    { producer: 'operator-apply-look', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null, supersedesKey: 'look:' + layerId }, before,
  ), before, after) ?? undefined;
}
