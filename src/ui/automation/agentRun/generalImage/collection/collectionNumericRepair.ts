import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export function hasCollectionNumericRepairCapability(status: GeneralImageWorkerStatus | null): boolean {
  return status?.runtime === 'ready' && status.providerReady && status.collectionRepair?.version === 'general-image-collection-numeric-repair-v1' && status.collectionRepair.ready;
}
