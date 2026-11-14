import type { Document } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { COPY } from './marketplaceBatchCopy';
import { MAX_LOCAL_PIXELS, type MarketplaceInputItem } from './marketplaceRun';

export type MarketplaceCanvasActions = Pick<CanvasActions, 'snapshotComposite' | 'openFileByMode' | 'canAddDocumentTab'> & Partial<Pick<CanvasActions, 'openSamSelection'>>;

export async function openDocumentResult(blob: Blob, name: string, actions: MarketplaceCanvasActions): Promise<void> {
  if (!actions.canAddDocumentTab) throw new Error(COPY.tabLimit);
  const result = await actions.openFileByMode(new File([blob], name, { type: 'image/png' }), 'open');
  if (!result.opened) throw new Error(COPY.openFailed);
}

export function openDocumentItem(
  source: Document,
  currentDocument: () => Document | null,
  snapshotComposite: CanvasActions['snapshotComposite'],
): MarketplaceInputItem {
  return {
    id: `document-${source.id}`, name: source.name, path: `open-document/${source.id}/${source.name}`, origin: 'document',
    async load(signal) {
      const current = currentDocument();
      if (signal.aborted || !current || current.id !== source.id) throw new Error(COPY.sourceUnavailable);
      if (current.width * current.height > MAX_LOCAL_PIXELS) throw new Error(COPY.sourceTooLarge);
      const snapshot = await snapshotComposite({
        background: 'transparent', scope: 'document', documentId: current.id,
        expectedDocument: current, expectedRevision: current.revision,
        maxEdge: Math.max(current.width, current.height), includeDataUrl: false,
      });
      if (signal.aborted || !snapshot || snapshot.width !== current.width || snapshot.height !== current.height) throw new Error(COPY.sourceUnavailable);
      return { kind: 'bytes', bytes: new Uint8Array(await snapshot.blob.arrayBuffer()) };
    },
  };
}
