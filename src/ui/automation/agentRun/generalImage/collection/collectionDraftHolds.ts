import { supportsGeneralImageCollectionDraftModelHolds } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { createGeneralImageCollectionRepairPolicy } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import type { GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export function supportsCollectionDraftHolds(method: GeneralImageMethodVersion | null, status: GeneralImageWorkerStatus | null, census: readonly CollectionCensusEntry[], numericRepair: boolean, sampleTrial: boolean, budgets?: GeneralImageCollectionBudgets): boolean {
  if (!method || !status) return false;
  const numericPolicy = numericRepair ? createGeneralImageCollectionRepairPolicy(method.definition) : null;
  if (numericRepair && !numericPolicy) return false;
  try {
    return supportsGeneralImageCollectionDraftModelHolds({ method, routingPolicy: status.modelRouting,
      imageService: method.definition.artifact.kind === 'image-service' ? status.imageService : null,
      ...(numericPolicy ? { numericRepair: numericPolicy } : {}),
    }, { eligibleImageCount: census.filter(entry => entry.status !== 'failed').length,
      ...(sampleTrial ? { sampleModelCeilingMicros: status.modelRouting.routine.maxCostMicrosPerCall, ...(budgets ? { budgets } : {}) } : {}),
    });
  } catch { return false; }
}
