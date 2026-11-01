import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { CollectionRunSummarySnapshot } from './collectionRunSummaryModel';

export function summarySnapshot(): CollectionRunSummarySnapshot {
  return { stopped: false,
    counts: { total: 500, images: 498, unsupported: 2, duplicates: 3, unattempted: 478, active: 2, ready: 15, needsRepair: 1, unresolved: 2, awaitingDelivery: 3, written: 10, deliveryUncertain: 1, handoffRequested: 1, sourceRequired: 3 },
    heldBudget: { modelMicros: 4_000_000, imageMicros: 2_000_000, totalMicros: 6_000_000 },
    remainingBudget: { modelMicros: 6_000_000, imageMicros: 3_000_000, totalMicros: 9_000_000 },
    manifest: { budgets: { modelMicros: 10_000_000, imageMicros: 5_000_000, totalMicros: 15_000_000 }, routingPolicy: GENERAL_IMAGE_TEST_POLICY, canaryPolicy: { kind: 'first-eligible' }, imageService: null },
  };
}

