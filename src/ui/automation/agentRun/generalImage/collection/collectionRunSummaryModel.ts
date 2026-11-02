import type { GeneralImageCollectionPauseReason, GeneralImageCollectionView } from '@/automationRuntime/generalImage/generalImageCollectionController';
import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { collectionOutcomeSummary } from '@/lib/automation/generalImage/collection/collectionOutcomeSummary';

export type CollectionRunSummarySnapshot = Pick<GeneralImageCollectionSnapshot, 'counts' | 'stopped' | 'heldBudget' | 'remainingBudget'> & Readonly<{
  manifest: Pick<GeneralImageCollectionSnapshot['manifest'], 'budgets' | 'routingPolicy' | 'canaryPolicy' | 'numericRepair' | 'imageService'>;
}>;
export interface CollectionRunSummaryInput {
  readonly snapshot: CollectionRunSummarySnapshot;
  readonly phase: GeneralImageCollectionView['phase'] | null;
  readonly pauseReason: GeneralImageCollectionPauseReason | null;
  readonly readOnly: boolean;
}

/** Reads aggregate facts only; configured recipients never stand in for an observed live call. */
export function collectionRunSummary({ snapshot, phase, pauseReason, readOnly }: CollectionRunSummaryInput) {
  const { counts, manifest } = snapshot;
  const status = readOnly ? 'history' as const : snapshot.stopped ? 'stopped' as const : phase ?? 'idle';
  return {
    status,
    outcome: collectionOutcomeSummary(counts),
    pauseReason: !readOnly && !snapshot.stopped && phase === 'paused' ? pauseReason : null,
    imageEntries: counts.images,
    unsupported: counts.unsupported,
    duplicates: counts.duplicates,
    verified: counts.ready,
    active: status === 'history' || status === 'stopped' || status === 'complete' ? null : counts.active,
    unattempted: counts.unattempted,
    needsRepair: counts.needsRepair,
    unresolved: counts.unresolved,
    written: counts.written,
    awaitingDelivery: counts.awaitingDelivery,
    deliveryUncertain: counts.deliveryUncertain,
    handoffRequested: counts.handoffRequested,
    original: manifest.budgets,
    accounted: snapshot.heldBudget,
    remaining: snapshot.remainingBudget,
    configured: {
      provider: manifest.routingPolicy.plannerProvider,
      critic: manifest.routingPolicy.critic.model,
      expert: manifest.routingPolicy['expert-critic'].model,
      routine: manifest.canaryPolicy.kind === 'sample-trial' ? manifest.routingPolicy.routine.model : null,
      numericProposal: manifest.numericRepair ? manifest.routingPolicy.routine.model : null,
      imageService: manifest.imageService ? { provider: manifest.imageService.provider, model: manifest.imageService.model } : null,
    },
  };
}
