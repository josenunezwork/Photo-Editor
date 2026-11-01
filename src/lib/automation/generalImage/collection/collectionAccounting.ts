import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { imageCollectionUsage } from '@/lib/library/imageCollectionSchema';
import type { CollectionStoreState } from './collectionStoreInternals';
import { collectionRowsFor, ZERO_COLLECTION_BUDGET } from './collectionStoredRecords';
import type { GeneralImageCollectionManifest, GeneralImageCollectionBudgets } from './collectionTypes';
import type { GeneralImageCollectionSnapshot } from './collectionStoreTypes';

export function addCollectionBudgets(a: GeneralImageCollectionBudgets, b: GeneralImageCollectionBudgets): GeneralImageCollectionBudgets {
  const value = { modelMicros: a.modelMicros + b.modelMicros, imageMicros: a.imageMicros + b.imageMicros, totalMicros: a.totalMicros + b.totalMicros };
  if (Object.values(value).some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('Collection budget overflow.');
  return value;
}
export function collectionBudgetWithin(value: GeneralImageCollectionBudgets, ceiling: GeneralImageCollectionBudgets): boolean {
  return value.modelMicros <= ceiling.modelMicros && value.imageMicros <= ceiling.imageMicros && value.totalMicros <= ceiling.totalMicros;
}
/** A newer aggregate already contains acknowledged holds; locally unacknowledged admissions remain conservative. */
export function collectionHeldBudget(state: CollectionStoreState, includeUnacknowledged = true, throughLedgerRevision = Number.MAX_SAFE_INTEGER): GeneralImageCollectionBudgets {
  const { header } = state; const parent = header.parentReceipt;
  return state.items.reduce((sum, item) => {
    const attempt = item.attempts.find(attempt => attempt.attemptId === item.attemptId);
    if (!attempt || !includeUnacknowledged && (!item.admission || item.admission.ledgerRevision > throughLedgerRevision) || item.terminal || parent?.stopped || attempt.executionEpoch !== parent?.executionEpoch
      || item.admission && item.admission.ledgerRevision <= header.balanceRevision) return sum;
    return addCollectionBudgets(sum, item.budget);
  }, header.retainedBudget);
}
export function collectionSnapshot(state: CollectionStoreState): GeneralImageCollectionSnapshot {
  const { header, items } = state; const held = collectionHeldBudget(state); const ceiling = header.manifest.budgets;
  const own = imageCollectionUsage(collectionRowsFor(state.rows, header.fence.projectId, header.fence.collectionId));
  const remainingBudget = { modelMicros: Math.max(0, ceiling.modelMicros - held.modelMicros), imageMicros: Math.max(0, ceiling.imageMicros - held.imageMicros), totalMicros: Math.max(0, ceiling.totalMicros - held.totalMicros) };
  const members = header.manifest.members;
  return { fence: header.fence, revision: header.revision, manifest: header.manifest, manifestDigest: header.manifestDigest, createdAt: header.createdAt,
    stopped: header.stopped, parentReceipt: header.parentReceipt, retainedBudget: header.retainedBudget, ledgerRevision: header.ledgerRevision,
    heldBudget: held, remainingBudget, committedBytes: own.committedBytes, reservedBytes: own.reservedBytes, metadataBytes: own.metadataBytes,
    counts: { total: items.length, images: members.filter(m => m.kind === 'image').length, unsupported: members.filter(m => m.kind === 'unsupported').length,
      duplicates: members.filter(m => m.kind === 'image' && m.duplicateOfMemberId !== undefined).length, unattempted: items.filter(i => i.executionState === 'unattempted').length,
      active: items.filter(i => i.active).length, ready: items.filter(i => i.executionState === 'ready').length, needsRepair: items.filter(i => i.executionState === 'needs-repair').length,
      unresolved: items.filter(i => i.executionState === 'unresolved').length, awaitingDelivery: items.filter(i => i.deliveryState === 'awaiting-destination').length,
      written: items.filter(i => i.deliveryState === 'written').length, deliveryUncertain: items.filter(i => i.deliveryState === 'delivery-uncertain').length,
      handoffRequested: items.filter(i => i.deliveryState === 'handoff-requested').length, sourceRequired: items.filter(i => i.sourceRequired).length } };
}
export const emptyCollectionBudget = () => ({ ...ZERO_COLLECTION_BUDGET });

/** The finite runner permits a bounded inspection pass and at most one expert escalation. */
export function collectionAttemptBudget(manifest: GeneralImageCollectionManifest, isCanary: boolean): GeneralImageCollectionBudgets {
  const expert = manifest.routingPolicy['expert-critic'].maxCostMicrosPerCall;
  const critic = manifest.routingPolicy.critic.maxCostMicrosPerCall;
  const inspections = GENERAL_IMAGE_LIMITS.maxInspections;
  const modelMicros = isCanary ? 2 * expert : Math.max((inspections + 1) * critic + expert, inspections * critic + 2 * expert);
  const imageMicros = manifest.method.definition.artifact.kind === 'image-service' ? manifest.imageService?.maxCostMicrosPerCall ?? 0 : 0;
  const result = { modelMicros, imageMicros, totalMicros: modelMicros + imageMicros };
  if (Object.values(result).some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error('Invalid collection attempt ceiling.');
  return result;
}
