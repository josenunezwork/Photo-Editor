import { consumeCollectionIndividualSourceRequest } from '@/lib/automation/generalImage/collection/collectionIndividualEditSource';
import type { CollectionIndividualSourceRequest, OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';
import { openCheckedGeneralImageCollectionSource, type CheckedCollectionOpenPorts } from './openCheckedGeneralImageCollectionSource';

/** A failed member contributes its checked original and advisory context, never a collection execution grant. */
export async function openGeneralImageCollectionIndividualSource(request: CollectionIndividualSourceRequest, signal: AbortSignal, ports: CheckedCollectionOpenPorts): Promise<OpenCollectionIndividualSourceResult> {
  return openCheckedGeneralImageCollectionSource(() => consumeCollectionIndividualSourceRequest(request, signal), signal, ports);
}
