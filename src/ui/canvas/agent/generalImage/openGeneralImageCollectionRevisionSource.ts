import { consumeCollectionRevisionSourceRequest } from '@/lib/automation/generalImage/collection/collectionRevisionSource';
import type { CollectionRevisionSourceRequest, CollectionRevisionSourceLease, OpenCollectionRevisionSourceResult } from '@/lib/automation/generalImage/collection/collectionRevisionSourceTypes';
import { readBlobAiMark } from '@/lib/export/blobAiMark';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { AiMade } from '@/model/Layer';
import { bindGeneralImageCollectionRevisionSource } from '@/automationRuntime/generalImage/generalImageCollectionRevisionController';
import { openCheckedGeneralImageCollectionSource, type CheckedCollectionOpenPorts } from './openCheckedGeneralImageCollectionSource';

/** The selected artifact becomes a fresh document source; ancestral pixels and old task grants never cross this handoff. */
export async function openGeneralImageCollectionRevisionSource(request: CollectionRevisionSourceRequest, signal: AbortSignal, ports: CheckedCollectionOpenPorts): Promise<OpenCollectionRevisionSourceResult> {
  const retained: { lease: CollectionRevisionSourceLease | null; sourceAiMade: AiMade | undefined } = { lease: null, sourceAiMade: undefined };
  const result = await openCheckedGeneralImageCollectionSource(async () => {
    retained.lease = await consumeCollectionRevisionSourceRequest(request, signal);
    if (retained.lease) retained.sourceAiMade = await readBlobAiMark(retained.lease.pngBlob).catch(() => undefined);
    return retained.lease;
  }, signal, ports);
  const lease = retained.lease;
  if (result.status === 'ready' && lease && result.isCurrent()) {
    const openedDocument = result.owner.document?.deref();
    const sourceAiMade = (openedDocument ? aiMadeIn(openedDocument) : undefined) ?? retained.sourceAiMade;
    bindGeneralImageCollectionRevisionSource(result, {
      capture: result.capture, edition: lease.context.edition, memberId: lease.context.memberId, artifact: lease.context.artifact,
      sourceAiMade,
      isCurrent: result.isCurrent, validateCurrent: result.validateCurrent,
      selectionIsCurrent: lease.isCurrent, validateSelection: lease.validateCurrent,
      publicationIsCurrent: binding => {
        const document = result.owner.document?.deref();
        return !signal.aborted && ports.ownerIsCurrent(result.owner) && ports.generationIsCurrent(binding.generation)
          && binding.documentId === result.capture.binding.documentId && document?.id === binding.documentId && document.revision === binding.revision;
      },
    });
  }
  return result;
}
