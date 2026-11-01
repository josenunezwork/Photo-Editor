import { consumeCollectionLearningSourceRequest, isCollectionLearningDraftLifecycleCurrent } from '@/lib/automation/generalImage/collection/collectionLearningHandoff';
import type { CollectionLearningSourceRequest, OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import { openCheckedGeneralImageCollectionSource, type CheckedCollectionOpenPorts } from './openCheckedGeneralImageCollectionSource';

export type CollectionLearningOpenPorts = CheckedCollectionOpenPorts;

/** Only a privately issued draft request may supply the selected original to the shared checked opener. */
export async function openGeneralImageCollectionLearningSource(request: CollectionLearningSourceRequest, signal: AbortSignal, ports: CollectionLearningOpenPorts): Promise<OpenCollectionLearningSourceResult> {
  return openCheckedGeneralImageCollectionSource(async () => {
    const source = consumeCollectionLearningSourceRequest(request);
    if (!source) return null;
    const current = () => !signal.aborted && source.isCurrent() && source.sourceIsCurrent();
    const validateCurrent = async () => current() && await isCollectionLearningDraftLifecycleCurrent(source.lifecycle) && current();
    if (!await validateCurrent()) return null;
    const staged = await source.registry.stage(source.descriptor.memberId, source.descriptor, { signal, isCurrent: current });
    return Object.freeze({ get pngBlob() { return staged.pngBlob; }, name: source.name, ...source.descriptor.sourceIdentity, context: source.context,
      isCurrent: current, validateCurrent, release: () => staged.release() });
  }, signal, ports);
}
